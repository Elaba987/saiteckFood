// fotos.js - Fotografías del catálogo
//
// Se guardan reducidas (480 px, ~30 KB) en users/{uid}/fotos/{productoId}, junto
// a los demás datos del negocio: no hace falta otro servicio y funcionan sin
// conexión con la misma caché. El producto solo lleva `fotoV` (la versión de su
// foto); así la lista de productos no carga con las imágenes y cada equipo
// descarga una foto UNA vez, hasta que cambie.

import { StorageManager, STORAGE_KEYS } from './storage.js';
import { errorNegocio, resultadoError } from './util.js';

const COLECCION = 'fotos';
export const LADO_MAXIMO = 480;
export const PESO_OBJETIVO = 60000;     // caracteres del data URL (~45 KB)
export const PESO_MAXIMO = 200000;      // igual que en firestore.rules
const ARCHIVO_MAXIMO = 25 * 1024 * 1024;
const ESPERA_MS = 8000;

/** Medidas reducidas conservando la proporción (nunca agranda) */
export function medidasReducidas(ancho, alto, lado = LADO_MAXIMO) {
    const escala = Math.min(1, lado / Math.max(ancho, alto));
    return { ancho: Math.max(1, Math.round(ancho * escala)), alto: Math.max(1, Math.round(alto * escala)) };
}

/** Archivo elegido por el usuario → data URL listo para guardar */
export async function prepararFoto(archivo) {
    if (!archivo || !/^image\//.test(archivo.type)) throw errorNegocio('Elige una imagen (JPG, PNG o WebP)');
    if (archivo.size > ARCHIVO_MAXIMO) throw errorNegocio('La imagen pesa demasiado (máximo 25 MB)');
    const url = URL.createObjectURL(archivo);
    try {
        const imagen = await new Promise((resolver, rechazar) => {
            const img = new Image();
            img.onload = () => resolver(img);
            img.onerror = () => rechazar(errorNegocio('No se pudo leer esa imagen. Prueba con otra (JPG, PNG o WebP).'));
            img.src = url;
        });
        for (const lado of [LADO_MAXIMO, 360, 280]) {
            const { ancho, alto } = medidasReducidas(imagen.naturalWidth, imagen.naturalHeight, lado);
            const lienzo = document.createElement('canvas');
            lienzo.width = ancho; lienzo.height = alto;
            const ctx = lienzo.getContext('2d');
            ctx.fillStyle = '#ffffff';            // un PNG transparente no debe quedar negro
            ctx.fillRect(0, 0, ancho, alto);
            ctx.drawImage(imagen, 0, 0, ancho, alto);
            for (const calidad of [0.8, 0.65, 0.5]) {
                let datos = lienzo.toDataURL('image/webp', calidad);
                if (!datos.startsWith('data:image/webp')) datos = lienzo.toDataURL('image/jpeg', calidad);   // Safari antiguo
                if (datos.length <= PESO_OBJETIVO) return datos;
            }
        }
        throw errorNegocio('No se pudo reducir esa imagen. Prueba con otra.');
    } finally {
        URL.revokeObjectURL(url);
    }
}

export class FotosManager {
    constructor(productosManager) {
        this._productos = productosManager;
        this._auditoria = null;
        this._memoria = new Map();    // productoId → { v, datos }
        this._pidiendo = new Map();   // productoId:v → promesa
    }

    setAuditoriaManager(mgr) { this._auditoria = mgr; }

    /** Al cambiar de cuenta no debe quedar nada de la anterior */
    limpiar() { this._memoria.clear(); this._pidiendo.clear(); }

    /** Foto ya cargada en memoria, o null */
    enMemoria(producto) {
        const f = producto?.fotoV ? this._memoria.get(producto.id) : null;
        return f && f.v === producto.fotoV ? f.datos : null;
    }

    /** Data URL de la foto (o null). Primero la caché del equipo; si no está, el servidor. */
    async obtener(producto) {
        if (!producto?.id || !producto.fotoV) return null;
        const lista = this.enMemoria(producto);
        if (lista) return lista;
        const llave = `${producto.id}:${producto.fotoV}`;
        if (!this._pidiendo.has(llave)) {
            this._pidiendo.set(llave, this._leer(producto.id, producto.fotoV).finally(() => this._pidiendo.delete(llave)));
        }
        return this._pidiendo.get(llave);
    }

    async _leer(id, v) {
        const ref = StorageManager.getDocRef(COLECCION, id);
        const guardar = (snap) => {
            const d = snap?.exists ? snap.data() : null;
            if (!esFotoSegura(d?.datos)) return null;
            this._memoria.set(id, { v: d.v, datos: d.datos });
            return d;
        };
        try {
            const enCache = guardar(await ref.get({ source: 'cache' }));
            if (enCache && enCache.v === v) return enCache.datos;
        } catch (_) { /* no está en este equipo: se pide al servidor */ }
        try {
            return guardar(await ref.get({ source: 'server' }))?.datos || null;
        } catch (_) {
            return this._memoria.get(id)?.datos || null;   // sin conexión: la anterior, si la hay
        }
    }

    /** Pone o sustituye la foto. Foto, producto y auditoría en la misma escritura. */
    async guardar(productoId, datos, nombre) {
        if (!esFotoSegura(datos) || datos.length > PESO_MAXIMO) return { success: false, message: 'Esa imagen no se puede usar' };
        return this._escribir(productoId, datos, 'Foto actualizada', nombre);
    }

    async eliminar(productoId, nombre) { return this._escribir(productoId, null, 'Foto eliminada', nombre); }

    // `nombre` es para la auditoría: un producto recién creado aún no llega por la escucha
    async _escribir(productoId, datos, accion, nombre = this._productos.obtenerPorId(productoId)?.nombre) {
        const usuarios = window.appInstance?.usuariosManager;
        if (usuarios?.tienePermiso && !usuarios.tienePermiso('productos_editar') && !usuarios.tienePermiso('productos_crear')) {
            return { success: false, message: 'Tu perfil no tiene permiso para cambiar fotografías' };
        }
        try {
            const v = Date.now();
            const lote = StorageManager.lote();
            const ref = StorageManager.getDocRef(COLECCION, productoId);
            if (datos) lote.set(ref, { datos, v, updatedAt: StorageManager.marcaServidor() });
            else lote.delete(ref);
            lote.update(StorageManager.getDocRef(STORAGE_KEYS.PRODUCTOS, productoId), {
                fotoV: datos ? v : 0, updatedAt: StorageManager.marcaServidor()
            });
            this._auditoria?.registrarEn(lote, 'PRODUCTO_FOTO', { nombre: nombre || productoId, accion });
            const { pendiente } = await StorageManager.confirmarLote(lote, ESPERA_MS);
            if (datos) this._memoria.set(productoId, { v, datos }); else this._memoria.delete(productoId);
            return { success: true, pendiente, message: accion };
        } catch (error) {
            return resultadoError(error, 'No se pudo guardar la fotografía', 'FOT-001');
        }
    }

    /**
     * Pinta las fotos de los `<span data-foto="productoId">` de un contenedor.
     * Solo pide las que se acercan a la pantalla.
     */
    hidratar(contenedor) {
        const marcos = [...(contenedor?.querySelectorAll('[data-foto]:not([data-foto-lista])') || [])];
        const pintar = async (marco) => {
            const producto = this._productos.obtenerPorId(marco.dataset.foto);
            const datos = await this.obtener(producto);
            if (!datos || !marco.isConnected) return;
            const img = document.createElement('img');
            img.alt = ''; img.src = datos; img.decoding = 'async';
            marco.replaceChildren(img);
            marco.classList.add('con-foto');
        };
        const pendientes = marcos.filter(m => {
            m.dataset.fotoLista = '1';
            const p = this._productos.obtenerPorId(m.dataset.foto);
            if (!p?.fotoV) return false;
            if (this.enMemoria(p)) { pintar(m); return false; }
            return true;
        });
        if (pendientes.length === 0) return;
        if (typeof IntersectionObserver === 'undefined') { pendientes.forEach(pintar); return; }
        const observador = new IntersectionObserver(entradas => {
            for (const e of entradas) if (e.isIntersecting) { observador.unobserve(e.target); pintar(e.target); }
        }, { rootMargin: '300px' });
        pendientes.forEach(m => observador.observe(m));
    }
}

/** Solo imágenes incrustadas: un documento alterado no puede cargar nada de fuera */
export function esFotoSegura(datos) {
    return typeof datos === 'string' && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(datos);
}
