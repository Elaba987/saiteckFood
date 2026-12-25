// restaurante.js - Lo que distingue a un negocio de comida: mesas, categorías
// del menú y si usa pantalla de cocina. Un solo documento,
// users/{uid}/configuracion/restaurante, que solo cambia un administrador.

import { StorageManager } from './storage.js';
import { errorNegocio, resultadoError, sinAcentos, sinDuplicar } from './util.js';
import { LIMITES, exigirLargo } from './limites.js';

const COLECCION = 'configuracion';
const DOCUMENTO = 'restaurante';
export const MAXIMO_MESAS = 100;
export const MAXIMO_CATEGORIAS = 40;

export const CATEGORIAS_INICIALES = ['Comida', 'Antojitos', 'Bebidas', 'Postres', 'Extras'];

/** Modalidades de un pedido */
export const MODALIDADES = Object.freeze({
    mesa:      { nombre: 'En mesa',     icono: '🍽️' },
    llevar:    { nombre: 'Para llevar', icono: '🛍️' },
    domicilio: { nombre: 'A domicilio', icono: '🛵' }
});

// Imagen predeterminada de un platillo sin foto: un dibujo según su nombre o categoría
const ILUSTRACIONES = [
    ['🌮', 'taco pastor suadero carnitas barbacoa birria bistec'],
    ['🫓', 'quesadilla gordita sope tlacoyo huarache tortilla pan tostada'],
    ['🌯', 'burrito'], ['🥪', 'torta sandwich cuernito'], ['🍔', 'hamburguesa'], ['🌭', 'hot dog jocho'],
    ['🍕', 'pizza'], ['🍳', 'huevo chilaquil desayuno omelet'], ['🫔', 'tamal enchilada'],
    ['🍲', 'caldo sopa pozole consome crema menudo'], ['🍗', 'pollo milanesa alita'], ['🥩', 'carne res cecina arrachera'],
    ['🐟', 'pescado mojarra filete'], ['🍤', 'camaron marisco coctel'], ['🥗', 'ensalada nopales verdura'],
    ['🍚', 'arroz'], ['🫘', 'frijol'], ['🍟', 'papa'], ['🥑', 'guacamole aguacate'], ['🧀', 'queso'], ['🌶️', 'salsa chile'],
    ['☕', 'cafe capuchino latte americano espresso te chocolate'], ['🥤', 'refresco coca agua soda jugo licuado malteada horchata jamaica'],
    ['🍺', 'cerveza michelada'], ['🍮', 'flan gelatina'], ['🍰', 'pastel postre pay'], ['🍨', 'helado nieve'], ['🍓', 'fruta'],
    ['🍪', 'galleta'], ['🥤', 'bebidas'], ['🍽️', 'comida guisado menu corrida antojitos']
];

/** Dibujo para un producto sin fotografía */
export function ilustracionDe(producto) {
    for (const texto of [producto?.nombre, producto?.categoria]) {
        const palabras = sinAcentos(texto).split(/[^a-z0-9]+/).filter(p => p.length > 1);
        for (const [dibujo, claves] of ILUSTRACIONES) {
            if (claves.split(' ').some(c => palabras.some(p => p === c || p === `${c}s` || p === `${c}es`))) return dibujo;
        }
    }
    return '🍽️';
}

export class RestauranteManager {
    constructor() {
        this.mesas = [];
        this.categorias = [...CATEGORIAS_INICIALES];
        this.usarCocina = true;
        this._detener = null;
        this._auditoria = null;
        this._enCurso = new Set();
    }

    setAuditoriaManager(mgr) { this._auditoria = mgr; }

    /** Escucha los ajustes: una mesa nueva aparece en todos los equipos */
    iniciarEscucha(callback) {
        this.detenerEscucha();
        this._detener = StorageManager.escucharDocumento(COLECCION, DOCUMENTO, datos => {
            this._aplicar(datos);
            callback?.();
        });
    }

    detenerEscucha() { this._detener?.(); this._detener = null; }

    _aplicar(datos) {
        this.mesas = Array.isArray(datos?.mesas) ? datos.mesas.filter(m => m?.id && m?.nombre) : [];
        this.categorias = Array.isArray(datos?.categorias) ? datos.categorias.filter(c => typeof c === 'string' && c) : [...CATEGORIAS_INICIALES];
        this.usarCocina = datos?.usarCocina !== false;
    }

    obtenerMesas() { return this.mesas; }
    obtenerMesa(id) { return this.mesas.find(m => m.id === id) || null; }

    /** Categorías en el orden del dueño y, al final, las que solo existen en productos */
    obtenerCategorias(productos = []) {
        const usadas = productos.map(p => p.categoria).filter(Boolean);
        return [...new Set([...this.categorias, ...usadas])];
    }

    /** Aplica `cambiar(datos)` sobre lo guardado en el servidor, con su auditoría */
    async _guardar(cambiar, accion) {
        const auth = await window.appInstance?.usuariosManager?.asegurarAdministrador?.('cambiar los ajustes del restaurante');
        if (auth && !auth.ok) return { success: false, message: auth.message };
        return sinDuplicar(this._enCurso, 'guardar', async () => {
            try {
                const ref = StorageManager.getDocRef(COLECCION, DOCUMENTO);
                await StorageManager.runTransaction(async tx => {
                    const snap = await tx.get(ref);
                    const actual = snap.exists ? snap.data() : {};
                    const datos = {
                        mesas:      [...(actual.mesas || [])],
                        categorias: [...(actual.categorias || CATEGORIAS_INICIALES)],
                        usarCocina: actual.usarCocina !== false
                    };
                    cambiar(datos);
                    tx.set(ref, { ...datos, updatedAt: StorageManager.marcaServidor() });
                    this._auditoria?.registrarEn(tx, 'CONFIG_RESTAURANTE', { accion });
                });
                return { success: true };
            } catch (error) {
                return resultadoError(error, 'No se pudieron guardar los ajustes del restaurante', 'CFG-004');
            }
        });
    }

    /** Deja el negocio con `cantidad` mesas numeradas (agrega las que falten) */
    async agregarMesas(cantidad) {
        const n = Number(cantidad);
        if (!Number.isInteger(n) || n < 1 || n > MAXIMO_MESAS) return { success: false, message: `Escribe entre 1 y ${MAXIMO_MESAS} mesas` };
        return this._guardar(d => {
            if (d.mesas.length + n > MAXIMO_MESAS) throw errorNegocio(`El máximo son ${MAXIMO_MESAS} mesas`);
            const nombres = new Set(d.mesas.map(m => sinAcentos(m.nombre)));
            for (let i = 0, numero = 1; i < n; numero++) {
                const nombre = `Mesa ${numero}`;
                if (nombres.has(sinAcentos(nombre))) continue;
                d.mesas.push({ id: nuevoId('m'), nombre });
                i++;
            }
        }, `Agregó ${n} mesa${n === 1 ? '' : 's'}`);
    }

    async renombrarMesa(id, nombre) {
        const limpio = String(nombre ?? '').trim();
        try {
            if (!limpio) throw errorNegocio('Escribe el nombre de la mesa');
            exigirLargo(limpio, LIMITES.nombreMesa, 'El nombre de la mesa');
        } catch (error) { return { success: false, message: error.message }; }
        return this._guardar(d => {
            const mesa = d.mesas.find(m => m.id === id);
            if (!mesa) throw errorNegocio('Esa mesa ya no existe');
            if (d.mesas.some(m => m.id !== id && sinAcentos(m.nombre) === sinAcentos(limpio))) throw errorNegocio(`Ya hay una mesa «${limpio}»`);
            d.mesas = d.mesas.map(m => (m.id === id ? { ...m, nombre: limpio } : m));
        }, `Mesa renombrada a ${limpio}`);
    }

    async eliminarMesa(id) {
        const nombre = this.obtenerMesa(id)?.nombre || 'mesa';
        return this._guardar(d => { d.mesas = d.mesas.filter(m => m.id !== id); }, `Quitó ${nombre}`);
    }

    async agregarCategoria(nombre) {
        const limpio = String(nombre ?? '').trim();
        if (!limpio) return { success: false, message: 'Escribe el nombre de la categoría' };
        if (limpio.length > LIMITES.categoria) return { success: false, message: `La categoría no puede pasar de ${LIMITES.categoria} caracteres` };
        return this._guardar(d => {
            if (d.categorias.some(c => sinAcentos(c) === sinAcentos(limpio))) throw errorNegocio(`Ya existe la categoría «${limpio}»`);
            if (d.categorias.length >= MAXIMO_CATEGORIAS) throw errorNegocio(`El máximo son ${MAXIMO_CATEGORIAS} categorías`);
            d.categorias.push(limpio);
        }, `Agregó la categoría ${limpio}`);
    }

    async eliminarCategoria(nombre) {
        const enUso = (window.appInstance?.productosManager?.obtenerTodos() || []).filter(p => p.categoria === nombre).length;
        if (enUso > 0) return { success: false, message: `«${nombre}» tiene ${enUso} producto${enUso === 1 ? '' : 's'}. Cámbialos de categoría antes de quitarla.` };
        return this._guardar(d => { d.categorias = d.categorias.filter(c => c !== nombre); }, `Quitó la categoría ${nombre}`);
    }

    async guardarUsarCocina(activo) {
        const valor = activo === true;
        return this._guardar(d => { d.usarCocina = valor; }, valor ? 'Activó la pantalla de cocina' : 'Desactivó la pantalla de cocina');
    }
}

/** Identificador corto y único para mesas y renglones de un pedido */
export function nuevoId(prefijo = '') {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return prefijo + Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('');
}
