// cuentas.js - Cuentas (mesa, para llevar, domicilio) y pedidos a cocina
//
// CÓMO SE GUARDA
//   cuentas/{id}      una cuenta abierta: a quién se le está sirviendo, lo ya
//                     cobrado y los pagos parciales. `abierta: true` hasta que se
//                     cobra, se une a otra o se cancela.
//   comandas/{id}     cada ENVÍO a cocina de una cuenta, con sus renglones. La
//                     cocina escucha las activas; ella solo cambia estado y tiempos.
//   mesasEstado/{id}  qué cuenta ocupa cada mesa. Se lee dentro de la transacción:
//                     si dos meseros abren la misma mesa a la vez, el segundo pedido
//                     entra en la cuenta del primero en lugar de crear otra.
//
// SIN DUPLICADOS NI PÉRDIDAS
//   · El id del envío se fija al empezar a tomar el pedido: reintentarlo tras un
//     corte de red escribe el mismo documento, nunca un segundo pedido.
//   · Sin conexión el envío se guarda en el equipo y sale solo al volver la red. Si
//     el servidor lo rechaza (la cuenta se cobró entretanto), el detalle se conserva
//     y se avisa.
//   · `movimientos` sube con cada cambio de contenido. Al cobrar debe ser el mismo
//     que se vio en pantalla: nadie cobra una cuenta a la que se le acaba de
//     agregar algo, ni la cobra dos veces.

import { StorageManager } from './storage.js';
import { Reloj } from './reloj.js';
import { serieDelDispositivo } from './ventas.js';
import { MODALIDADES, nuevoId } from './restaurante.js';
import { conVariante } from './productos.js';
import { LIMITES, exigirLargo } from './limites.js';
import {
    errorNegocio, resultadoError, sinDuplicar, exigirAutorizacion, esErrorDeRed, perfilActual,
    redondearMoneda, redondearCantidad, nombreMetodoPago, leerMonto
} from './util.js';

const CUENTAS = 'cuentas', COMANDAS = 'comandas', MESAS = 'mesasEstado';
export const MAXIMO_RENGLONES = 100;
const MAXIMO_PIEZAS = 999;
const METODOS_PARCIAL = ['efectivo', 'tarjeta', 'transferencia'];

export const ESTADOS_COMANDA = Object.freeze({
    pendiente:  { nombre: 'Pendiente',      icono: '🕐', siguiente: 'preparando' },
    preparando: { nombre: 'En preparación', icono: '🔥', siguiente: 'listo' },
    listo:      { nombre: 'Listo',          icono: '✅', siguiente: 'entregado' },
    entregado:  { nombre: 'Entregado',      icono: '🍽️', siguiente: null },
    cancelada:  { nombre: 'Cancelado',      icono: '🚫', siguiente: null }
});

// ─── CÁLCULOS (sin base de datos) ────────────────────────────────────────

/** Importe de `cantidad` unidades de un renglón */
export function importeRenglon(r, cantidad = r.cantidad) {
    return r.esGranel ? (cantidad > 0 ? redondearMoneda(r.precio * r.gramos / 1000) : 0) : redondearMoneda(r.precio * cantidad);
}

/** ¿La comanda ya terminó su camino? (cobrada y entregada, o cancelada) */
const terminada = (estado, cobrada) => cobrada && ['entregado', 'cancelada'].includes(estado);

/** Ícono y nombre de una cuenta: «Mesa 4», «Para llevar · Ana» */
export function etiquetaCuenta(c) {
    if (c.modalidad === 'mesa') return c.mesaNombre || 'Mesa';
    const nombre = MODALIDADES[c.modalidad]?.nombre || 'Pedido';
    return c.cliente ? `${nombre} · ${c.cliente}` : nombre;
}

/** Minutos completos desde una hora ISO, según el reloj del servidor */
export function minutosDesde(iso, ahora = Reloj.ahora()) {
    return Math.max(0, Math.floor((ahora - new Date(iso)) / 60000));
}

/** Reparte un total en `partes` pagos que suman exactamente lo mismo */
export function dividirEnPartes(total, partes) {
    const centavos = Math.round(total * 100);
    const base = Math.floor(centavos / partes);
    const sobran = centavos - base * partes;
    return Array.from({ length: partes }, (_, i) => (base + (i < sobran ? 1 : 0)) / 100);
}

/**
 * Renglón de pedido a partir de un producto del catálogo.
 * @param {{variante?, cantidad?, gramos?, nota?, opciones?}} eleccion
 */
export function crearRenglon(producto, { variante = null, cantidad = 1, gramos = null, nota = '', opciones = [] } = {}) {
    const p = conVariante(producto, variante);
    const esGranel = producto.esGranel === true;
    return {
        id: nuevoId('r'),
        productoId: producto.id,
        clave: producto.clave ?? null,
        nombre: p.nombre,
        ...(p.variante && { variante: p.variante }),
        precio: Number(p.precioVenta) || 0,
        costo: Number(producto.precioCompra) || 0,
        cantidad: esGranel ? 1 : cantidad,
        ...(esGranel && { esGranel: true, gramos }),
        nota: String(nota || '').trim(),
        opciones: [...opciones],
        cocina: producto.cocina !== false
    };
}

const mismoRenglon = (a, b) => !a.esGranel && !b.esGranel && a.productoId === b.productoId
    && (a.variante || null) === (b.variante || null) && a.precio === b.precio
    && a.nota === b.nota && a.opciones.join('|') === b.opciones.join('|');

/** Agrega un renglón a un borrador; el mismo platillo con lo mismo se suma */
export function agregarABorrador(renglones, nuevo) {
    const igual = renglones.find(r => mismoRenglon(r, nuevo));
    if (igual) { igual.cantidad = Math.min(MAXIMO_PIEZAS, igual.cantidad + nuevo.cantidad); return igual; }
    renglones.push(nuevo);
    return nuevo;
}

/** Valida lo que se va a enviar; lanza un error de negocio */
function validarEnvio({ modalidad, mesa, cliente, telefono, direccion, observaciones, renglones, cuentaId }) {
    if (!MODALIDADES[modalidad]) throw errorNegocio('Elige si es para mesa, para llevar o a domicilio');
    if (!cuentaId && modalidad === 'mesa' && !mesa?.id) throw errorNegocio('Elige la mesa');
    if (!cuentaId && modalidad === 'domicilio' && !String(direccion || '').trim()) throw errorNegocio('Escribe la dirección de entrega');
    if (!Array.isArray(renglones) || renglones.length === 0) throw errorNegocio('Agrega al menos un producto');
    if (renglones.length > MAXIMO_RENGLONES) throw errorNegocio(`Máximo ${MAXIMO_RENGLONES} productos distintos por envío`);
    exigirLargo(cliente, LIMITES.clientePedido, 'El nombre');
    exigirLargo(telefono, LIMITES.telefono, 'El teléfono');
    exigirLargo(direccion, LIMITES.direccion, 'La dirección');
    exigirLargo(observaciones, LIMITES.notaPedido, 'La observación');
    for (const r of renglones) {
        if (!Number.isInteger(r.cantidad) || r.cantidad < 1 || r.cantidad > MAXIMO_PIEZAS) throw errorNegocio(`Revisa la cantidad de ${r.nombre}`);
        if (r.esGranel && !(r.gramos > 0)) throw errorNegocio(`Indica los gramos de ${r.nombre}`);
        exigirLargo(r.nota, LIMITES.notaRenglon, 'La observación');
    }
}

/**
 * Transacción que se repite una vez si las reglas la rechazan: cuando dos equipos
 * tocan la misma cuenta a la vez, el que llega segundo es rechazado por escribir
 * sobre datos viejos. Al repetir lee los nuevos y sigue, o explica qué pasó.
 */
export async function transaccion(fn) {
    try {
        return await StorageManager.runTransaction(fn);
    } catch (error) {
        if (!/permission-denied/.test(String(error?.code))) throw error;
        return StorageManager.runTransaction(fn);
    }
}

const claveRechazadas = () => `saiteckfood.pedidosRechazados.${window.currentUser?.uid}`;

export class CuentasManager {
    constructor() {
        this.cuentas = [];
        this.comandas = [];
        this.pendientes = new Set();     // comandas que aún no llegan al servidor
        this._detener = [];
        this._enCurso = new Set();
        this._auditoria = null;
        this._ventas = null;
        this._restaurante = null;
        this.alRechazar = null;          // (pedido, error) → lo conecta app.js
    }

    setAuditoriaManager(mgr)   { this._auditoria = mgr; }
    setVentasManager(mgr)      { this._ventas = mgr; }
    setRestauranteManager(mgr) { this._restaurante = mgr; }

    // ─── ESCUCHAS ────────────────────────────────────────────────────────

    /**
     * Solo lo abierto: el costo no crece con el historial. Los filtros son de
     * igualdad y sin orden, así que no necesitan índices.
     */
    iniciarEscucha(callback) {
        this.detenerEscucha();
        const c = StorageManager.escuchar(CUENTAS, lista => {
            this.cuentas = lista;
            callback?.('cuentas');
        }, { donde: [['abierta', '==', true]], orden: null });
        const k = StorageManager.escuchar(COMANDAS, (lista, { idsPendientes }) => {
            const antes = this.comandas;
            this.pendientes = new Set(idsPendientes);
            this.comandas = lista;
            callback?.('comandas', { antes, ahora: lista });
        }, { donde: [['activa', '==', true]], orden: null, metadata: true });
        this._detener = [c.detener, k.detener];
        return Promise.all([c.primera, k.primera]);
    }

    detenerEscucha() {
        this._detener.forEach(d => d());
        this._detener = [];
        this.cuentas = []; this.comandas = []; this.pendientes = new Set();
    }

    // ─── CONSULTAS ───────────────────────────────────────────────────────

    obtenerAbiertas() { return this.cuentas; }
    obtenerCuenta(id) { return this.cuentas.find(c => c.id === id) || null; }

    /** Cuentas abiertas de una mesa (más de una solo si se abrieron sin conexión) */
    cuentasDeMesa(mesaId) {
        return this.cuentas.filter(c => c.modalidad === 'mesa' && c.mesaId === mesaId)
            .sort((a, b) => String(a.abiertaEn).localeCompare(String(b.abiertaEn)));
    }

    comandasDe(cuentaId) {
        return this.comandas.filter(k => k.cuentaId === cuentaId)
            .sort((a, b) => String(a.enviadaEn).localeCompare(String(b.enviadaEn)));
    }

    /** Lo que ve la cocina: solo lo que se prepara, lo más antiguo primero */
    pedidosDeCocina() {
        return this.comandas
            .filter(k => k.estado !== 'entregado' && !(k.estado === 'cancelada' && !k.avisarCancelacion))
            .filter(k => k.renglones.some(r => r.cocina !== false))
            .sort((a, b) => String(a.enviadaEn).localeCompare(String(b.enviadaEn)));
    }

    /** Renglones de una cuenta con lo que falta por cobrar */
    porCobrar(cuentaId) {
        const cobrado = this.obtenerCuenta(cuentaId)?.cobrado || {};
        return this.comandasDe(cuentaId).flatMap(k => k.renglones
            .map(r => ({ ...r, comandaId: k.id, estado: k.estado, restante: r.cantidad - (Number(cobrado[r.id]) || 0) }))
            .filter(r => r.restante > 0));
    }

    /** { total, pagado, falta } de lo que aún no se cobra */
    totales(cuentaId) {
        const total = redondearMoneda(this.porCobrar(cuentaId).reduce((s, r) => s + importeRenglon(r, r.restante), 0));
        const pagado = redondearMoneda((this.obtenerCuenta(cuentaId)?.pagos || []).reduce((s, p) => s + p.monto, 0));
        return { total, pagado, falta: redondearMoneda(total - pagado) };
    }

    /** Existencias ya pedidas pero sin cobrar, por producto (Map id → cantidad) */
    comprometidos() {
        const items = this.cuentas.flatMap(c => this.porCobrar(c.id)).map(r => aItemDeVenta(r, r.restante));
        const mapa = new Map();
        for (const c of this._ventas?._consumoPorProducto(items) || []) if (c.id) mapa.set(c.id, c.cantidad);
        return mapa;
    }

    // ─── ENVIAR UN PEDIDO ────────────────────────────────────────────────

    /** Id para un envío nuevo: se pide al empezar el borrador y se conserva hasta enviarlo */
    nuevoIdEnvio() { return StorageManager.getDocRef(COMANDAS).id; }

    /**
     * Envía un pedido. Abre la cuenta si hace falta.
     * @param {object} envio { id, cuentaId?, modalidad, mesa?, cliente?, telefono?, direccion?, observaciones?, renglones }
     * @returns {Promise<{success, cuentaId, folio, sinConexion?, unida?}>}
     */
    async enviar(envio) {
        let limpio;
        try {
            const recortar = v => String(v ?? '').trim();
            limpio = {
                ...envio, cliente: recortar(envio.cliente), telefono: recortar(envio.telefono),
                direccion: recortar(envio.direccion), observaciones: recortar(envio.observaciones),
                renglones: (envio.renglones || []).map(r => ({ ...r }))
            };
            validarEnvio(limpio);
            if (!limpio.id) throw errorNegocio('Falta el identificador del pedido');
        } catch (error) {
            return resultadoError(error, 'No se pudo enviar el pedido', 'CTA-001');
        }
        return sinDuplicar(this._enCurso, `enviar:${limpio.id}`, async () => {
            try {
                if (!StorageManager.hayRed()) return await this._enviarSinConexion(limpio);
                try {
                    return await this._enviarEnLinea(limpio);
                } catch (error) {
                    if (!esErrorDeRed(error)) throw error;
                    return await this._enviarSinConexion(limpio);   // mismo id: no se duplica
                }
            } catch (error) {
                return resultadoError(error, 'No se pudo enviar el pedido. Lo que capturaste sigue aquí', 'CTA-001');
            }
        });
    }

    _comanda(envio, cuentaId, folio, datosCuenta) {
        const conCocina = this._restaurante?.usarCocina !== false && envio.renglones.some(r => r.cocina !== false);
        const ahora = Reloj.ahora().toISOString();
        return {
            cuentaId, folio,
            modalidad: datosCuenta.modalidad,
            mesaNombre: datosCuenta.mesaNombre || null,
            cliente: datosCuenta.cliente || null,
            renglones: envio.renglones,
            listos: {},
            observaciones: envio.observaciones,
            // Lo que no pasa por cocina (o sin pantalla de cocina) ya se entregó
            estado: conCocina ? 'pendiente' : 'entregado',
            sinCocina: !conCocina,
            enviadaEn: ahora,
            mesero: perfilActual(),
            activa: true,
            cobrada: false,
            createdAt: StorageManager.marcaServidor(),
            updatedAt: StorageManager.marcaServidor()
        };
    }

    _cuentaNueva(envio, folio) {
        return {
            folio,
            modalidad: envio.modalidad,
            mesaId: envio.modalidad === 'mesa' ? envio.mesa.id : null,
            mesaNombre: envio.modalidad === 'mesa' ? envio.mesa.nombre : '',
            cliente: envio.cliente || '',
            telefono: envio.telefono || '',
            direccion: envio.direccion || '',
            estado: 'abierta',
            abierta: true,
            abiertaEn: Reloj.ahora().toISOString(),
            dia: Reloj.dia(),
            mesero: perfilActual(),
            envios: 1,
            vigentes: 1,      // envíos sin cancelar: en 0, la cuenta se puede cerrar sin cobro
            movimientos: 1,
            cobrado: {},
            pagos: [],
            ventas: [],
            createdAt: StorageManager.marcaServidor(),
            updatedAt: StorageManager.marcaServidor()
        };
    }

    _auditarEnvio(escritor, envio, cuenta, folio, extra = {}) {
        this._auditoria?.registrarEn(escritor, 'PEDIDO_COCINA_ENVIAR', {
            pedido: `#${folio}`, cuenta: etiquetaCuenta(cuenta),
            productos: envio.renglones.map(r => `${r.esGranel ? `${r.gramos} g` : r.cantidad} ${r.nombre}`).join(', '),
            ...extra
        });
    }

    async _enviarEnLinea(envio) {
        const comandaRef = StorageManager.getDocRef(COMANDAS, envio.id);
        const contadorRef = StorageManager.getDocRef('contadores', `pedidos-${Reloj.dia()}`);
        const idNuevaCuenta = `c${envio.id}`;      // ligado al envío: reintentar no abre otra cuenta
        return transaccion(async tx => {
            const previa = await tx.get(comandaRef);
            if (previa.exists) return { success: true, yaEnviado: true, cuentaId: previa.data().cuentaId, folio: previa.data().folio };

            let cuentaRef = envio.cuentaId ? StorageManager.getDocRef(CUENTAS, envio.cuentaId) : null;
            let cuenta = null, unida = false;
            const mesaRef = !cuentaRef && envio.modalidad === 'mesa' ? StorageManager.getDocRef(MESAS, envio.mesa.id) : null;
            if (cuentaRef) {
                const snap = await tx.get(cuentaRef);
                if (!snap.exists || !snap.data().abierta) throw errorNegocio('Esa cuenta ya se cerró. Vuelve a abrir la mesa para tomar un pedido nuevo.');
                cuenta = snap.data();
            } else if (mesaRef) {
                const ocupada = await tx.get(mesaRef);
                const id = ocupada.exists ? ocupada.data().cuentaId : null;
                const snap = id ? await tx.get(StorageManager.getDocRef(CUENTAS, id)) : null;
                const datos = snap?.exists ? snap.data() : null;
                if (datos?.abierta && datos.modalidad === 'mesa' && datos.mesaId === envio.mesa.id) {
                    // Otro mesero la abrió hace un momento: el pedido entra en su cuenta
                    cuenta = datos; cuentaRef = snap.ref; unida = true;
                }
            }
            const contador = await tx.get(contadorRef);
            const numero = Math.max(1, Number(contador.exists ? contador.data().siguiente : 1) || 1);
            const folio = String(numero);

            if (cuenta) {
                tx.update(cuentaRef, {
                    envios: StorageManager.incremento(1), vigentes: StorageManager.incremento(1), movimientos: StorageManager.incremento(1),
                    estado: 'abierta', updatedAt: StorageManager.marcaServidor()
                });
            } else {
                cuentaRef = StorageManager.getDocRef(CUENTAS, idNuevaCuenta);
                cuenta = this._cuentaNueva(envio, folio);
                tx.set(cuentaRef, cuenta);
                if (mesaRef) tx.set(mesaRef, { cuentaId: cuentaRef.id, updatedAt: StorageManager.marcaServidor() });
            }
            tx.set(contadorRef, { siguiente: numero + 1, updatedAt: StorageManager.marcaServidor() }, { merge: true });
            tx.set(comandaRef, this._comanda(envio, cuentaRef.id, folio, cuenta));
            this._auditarEnvio(tx, envio, cuenta, folio);
            return { success: true, cuentaId: cuentaRef.id, folio, unida };
        });
    }

    async _enviarSinConexion(envio) {
        if (!(await StorageManager.persistenciaActiva())) {
            throw errorNegocio('No hay conexión y este navegador no puede guardar pedidos en el equipo. Espera a que vuelva el internet: lo que capturaste sigue aquí.');
        }
        const existente = envio.cuentaId ? this.obtenerCuenta(envio.cuentaId)
            : envio.modalidad === 'mesa' ? this.cuentasDeMesa(envio.mesa.id)[0] : null;
        if (envio.cuentaId && !existente) throw errorNegocio('Esa cuenta ya se cerró. Vuelve a abrir la mesa para tomar un pedido nuevo.');
        const folio = this._siguienteFolioLocal();
        const cuentaId = existente?.id || `c${envio.id}`;
        const lote = StorageManager.lote();
        const cuenta = existente || this._cuentaNueva(envio, folio);
        const cuentaRef = StorageManager.getDocRef(CUENTAS, cuentaId);
        if (existente) {
            lote.update(cuentaRef, {
                envios: StorageManager.incremento(1), vigentes: StorageManager.incremento(1), movimientos: StorageManager.incremento(1),
                estado: 'abierta', updatedAt: StorageManager.marcaServidor()
            });
        } else {
            lote.set(cuentaRef, cuenta);
            if (envio.modalidad === 'mesa') lote.set(StorageManager.getDocRef(MESAS, envio.mesa.id), { cuentaId, updatedAt: StorageManager.marcaServidor() });
        }
        const comanda = this._comanda(envio, cuentaId, folio, cuenta);
        lote.set(StorageManager.getDocRef(COMANDAS, envio.id), comanda);
        this._auditarEnvio(lote, envio, cuenta, folio, { sinConexion: 'Sí' });
        // No se espera: la promesa solo se cumple cuando el servidor lo recibe
        lote.commit().catch(error => this._alFallarEnvio(envio, cuenta, folio, error));
        return { success: true, cuentaId, folio, sinConexion: true };
    }

    /** Folio provisional por equipo (K7F-3): dos equipos sin red no repiten número */
    _siguienteFolioLocal() {
        const clave = `saiteckfood.folioPedido.${window.currentUser?.uid}`;
        let guardado = null;
        try { guardado = JSON.parse(localStorage.getItem(clave) || 'null'); } catch (_) { /* se empieza de nuevo */ }
        const n = guardado?.dia === Reloj.dia() ? guardado.n + 1 : 1;
        try { localStorage.setItem(clave, JSON.stringify({ dia: Reloj.dia(), n })); } catch (_) { /* no crítico: el folio es solo visible */ }
        return `${serieDelDispositivo()}-${n}`;
    }

    /** El servidor rechazó un pedido hecho sin conexión: se conserva el detalle y se avisa */
    async _alFallarEnvio(envio, cuenta, folio, error) {
        try {
            const snap = await StorageManager.getDocRef(COMANDAS, envio.id).get({ source: 'server' });
            if (snap.exists) return;      // sí había llegado en un intento anterior
        } catch (_) { /* sin red otra vez: se avisa igual */ }
        const pedido = {
            id: envio.id, folio, cuenta: etiquetaCuenta(cuenta), modalidad: cuenta.modalidad,
            mesa: cuenta.mesaId ? { id: cuenta.mesaId, nombre: cuenta.mesaNombre } : null,
            cliente: cuenta.cliente, telefono: cuenta.telefono, direccion: cuenta.direccion,
            observaciones: envio.observaciones, renglones: envio.renglones, en: Reloj.ahora().toISOString()
        };
        const lista = [...this.obtenerRechazados().filter(p => p.id !== envio.id), pedido].slice(-20);
        try { localStorage.setItem(claveRechazadas(), JSON.stringify(lista)); } catch (_) { /* se avisa en pantalla */ }
        this.alRechazar?.(pedido, error);
    }

    obtenerRechazados() {
        try { return JSON.parse(localStorage.getItem(claveRechazadas()) || '[]'); } catch (_) { return []; }
    }

    descartarRechazado(id) {
        const lista = this.obtenerRechazados().filter(p => p.id !== id);
        try { localStorage.setItem(claveRechazadas(), JSON.stringify(lista)); } catch (_) { /* no crítico */ }
    }

    // ─── MODIFICAR O CANCELAR LO ENVIADO ─────────────────────────────────

    /**
     * Cambia cantidades (0 = quitar) u observaciones de un pedido ya enviado.
     * Mientras la cocina no empieza, quien toma pedidos puede hacerlo; después
     * exige el permiso de cancelar (también lo exigen las reglas). Necesita
     * conexión: hay que saber si la cocina ya empezó.
     * @param {Object<string, {cantidad?: number, nota?: string}>} cambios por id de renglón
     */
    async modificar(comandaId, cambios) {
        if (!StorageManager.hayRed()) return { success: false, message: 'Para cambiar un pedido ya enviado necesitas conexión. Avisa a la cocina y vuelve a intentarlo.' };
        const conocida = this.comandas.find(k => k.id === comandaId);
        if (!conocida) return { success: false, message: 'Ese pedido ya no está activo' };
        let autorizado = false;
        if (conocida.estado !== 'pendiente' && !conocida.sinCocina) {
            const denegado = await this._pedirCancelacion('cambiar un pedido que ya está en preparación');
            if (denegado) return denegado;
            autorizado = true;
        }
        return sinDuplicar(this._enCurso, `modificar:${comandaId}`, async () => {
            try {
                return await transaccion(async tx => {
                    const ref = StorageManager.getDocRef(COMANDAS, comandaId);
                    const snap = await tx.get(ref);
                    if (!snap.exists) throw errorNegocio('Ese pedido ya no existe');
                    const k = snap.data();
                    if (k.estado !== 'pendiente' && !k.sinCocina && !autorizado) throw errorNegocio('La cocina ya empezó este pedido. Vuelve a intentarlo: ahora se necesita permiso.');
                    if (k.cobrada || k.estado === 'cancelada') throw errorNegocio('Ese pedido ya se cerró');
                    const cuentaRef = StorageManager.getDocRef(CUENTAS, k.cuentaId);
                    const cuentaSnap = await tx.get(cuentaRef);
                    const cuenta = cuentaSnap.exists ? cuentaSnap.data() : null;
                    if (!cuenta?.abierta) throw errorNegocio('La cuenta ya se cerró');

                    const quitados = [], cambiados = [];
                    const renglones = k.renglones.map(r => {
                        const c = cambios[r.id];
                        if (!c) return r;
                        const nuevo = { ...r };
                        if (c.nota !== undefined) {
                            exigirLargo(c.nota, LIMITES.notaRenglon, 'La observación');
                            nuevo.nota = String(c.nota).trim();
                        }
                        if (c.cantidad !== undefined) {
                            if (!Number.isInteger(c.cantidad) || c.cantidad < 0 || c.cantidad > MAXIMO_PIEZAS) throw errorNegocio('Cantidad inválida');
                            if (r.esGranel && c.cantidad > 1) throw errorNegocio('Cambia los gramos quitando el producto y agregándolo de nuevo');
                            if (c.cantidad < (Number(cuenta.cobrado?.[r.id]) || 0)) throw errorNegocio(`«${r.nombre}» ya se cobró`);
                            nuevo.cantidad = c.cantidad;
                            if (c.cantidad < r.cantidad) {
                                // Queda a la vista de la cocina como cancelado
                                nuevo.cancelada = (Number(r.cancelada) || 0) + r.cantidad - c.cantidad;
                                quitados.push(`${r.cantidad - c.cantidad} ${r.nombre}`);
                            }
                        }
                        if (nuevo.nota !== r.nota || nuevo.cantidad !== r.cantidad) cambiados.push(nuevo.nombre);
                        return nuevo;
                    });
                    if (cambiados.length === 0) return { success: true, sinCambios: true };

                    const vacia = renglones.every(r => r.cantidad === 0);
                    const totalNuevo = this._totalCon(k.cuentaId, comandaId, renglones, cuenta);
                    const pagado = (cuenta.pagos || []).reduce((s, p) => s + p.monto, 0);
                    if (totalNuevo + 0.001 < pagado) throw errorNegocio('La cuenta tiene pagos por más de lo que quedaría. Quita primero un pago parcial.');

                    // Un pedido vacío deja de estar activo; si la cocina ya lo tenía, se le avisa
                    const avisar = vacia && ['preparando', 'listo'].includes(k.estado);
                    const sola = vacia && cuenta.vigentes === 1 && Object.keys(cuenta.cobrado || {}).length === 0;   // no queda nada: la cuenta se cierra
                    tx.update(ref, {
                        renglones, modificadaEn: Reloj.ahora().toISOString(),
                        ...(vacia && { estado: 'cancelada', avisarCancelacion: avisar, canceladaPor: perfilActual(), ...(sola && !avisar && { activa: false }) }),
                        updatedAt: StorageManager.marcaServidor()
                    });
                    tx.update(cuentaRef, {
                        movimientos: StorageManager.incremento(1),
                        ...(vacia && { vigentes: cuenta.vigentes - 1, ultimaCancelada: comandaId }),
                        ...(sola && { abierta: false, estado: 'cancelada', cerradaEn: Reloj.ahora().toISOString(), cerradaPor: perfilActual() }),
                        updatedAt: StorageManager.marcaServidor()
                    });
                    this._auditoria?.registrarEn(tx, quitados.length ? 'PEDIDO_COCINA_CANCELAR' : 'PEDIDO_COCINA_MODIFICAR', {
                        pedido: `#${k.folio}`, cuenta: etiquetaCuenta(cuenta), estado: ESTADOS_COMANDA[k.estado].nombre,
                        ...(quitados.length ? { cancelado: quitados.join(', ') } : { cambio: cambiados.join(', ') })
                    });
                    return { success: true, cuentaCerrada: sola };
                });
            } catch (error) {
                return resultadoError(error, 'No se pudo modificar el pedido', 'CTA-002');
            }
        });
    }

    /** Total por cobrar de la cuenta si una comanda quedara con esos renglones */
    _totalCon(cuentaId, comandaId, renglones, cuenta) {
        const todos = this.comandasDe(cuentaId).flatMap(k => (k.id === comandaId ? renglones : k.renglones));
        return redondearMoneda(todos.reduce((s, r) => s + importeRenglon(r, Math.max(0, r.cantidad - (Number(cuenta.cobrado?.[r.id]) || 0))), 0));
    }

    async _pedirCancelacion(accion) {
        const usuarios = window.appInstance?.usuariosManager;
        if (usuarios?.tienePermiso && !usuarios.tienePermiso('pedidos_cancelar')) {
            return { success: false, sinPermiso: true, message: 'La cocina ya lo tiene. Solo un perfil con permiso para cancelar puede cambiarlo.' };
        }
        return exigirAutorizacion('cancelarPedidos', accion);
    }

    /** Cancela una cuenta completa. Exige permiso y que no tenga nada cobrado. */
    async cancelarCuenta(cuentaId, motivo = '') {
        if (!StorageManager.hayRed()) return { success: false, message: 'Para cancelar una cuenta necesitas conexión' };
        const denegado = await this._pedirCancelacion('cancelar una cuenta');
        if (denegado) return denegado;
        return sinDuplicar(this._enCurso, `cancelar:${cuentaId}`, async () => {
            try {
                await transaccion(async tx => {
                    const { ref, cuenta, comandas } = await this._leerCuenta(tx, cuentaId);
                    if ((cuenta.pagos || []).length || Object.keys(cuenta.cobrado || {}).length) {
                        throw errorNegocio('Esta cuenta ya tiene pagos. Quita los pagos parciales antes de cancelarla.');
                    }
                    const ahora = Reloj.ahora().toISOString();
                    tx.update(ref, {
                        abierta: false, estado: 'cancelada', motivo: String(motivo).slice(0, LIMITES.notaPedido),
                        cerradaEn: ahora, cerradaPor: perfilActual(), movimientos: StorageManager.incremento(1),
                        updatedAt: StorageManager.marcaServidor()
                    });
                    for (const k of comandas) {
                        const avisar = ['preparando', 'listo'].includes(k.datos.estado);
                        tx.update(k.ref, {
                            estado: 'cancelada', avisarCancelacion: avisar, activa: avisar, canceladaPor: perfilActual(),
                            modificadaEn: ahora, updatedAt: StorageManager.marcaServidor()
                        });
                    }
                    this._auditoria?.registrarEn(tx, 'CUENTA_CANCELAR', {
                        cuenta: etiquetaCuenta(cuenta), pedido: `#${cuenta.folio}`, total: `$${this.totales(cuentaId).total.toFixed(2)}`,
                        ...(motivo && { motivo })
                    });
                });
                return { success: true, message: 'Cuenta cancelada' };
            } catch (error) {
                return resultadoError(error, 'No se pudo cancelar la cuenta', 'CTA-005');
            }
        });
    }

    /** Lee una cuenta abierta y todos sus pedidos vigentes dentro de la transacción */
    async _leerCuenta(tx, cuentaId) {
        const ref = StorageManager.getDocRef(CUENTAS, cuentaId);
        const snap = await tx.get(ref);
        if (!snap.exists || !snap.data().abierta) throw errorNegocio('Esa cuenta ya se cerró en otro equipo');
        const comandas = [];
        for (const k of this.comandasDe(cuentaId)) {
            const kRef = StorageManager.getDocRef(COMANDAS, k.id);
            const kSnap = await tx.get(kRef);
            if (kSnap.exists) comandas.push({ ref: kRef, datos: kSnap.data() });
        }
        // Un envío que aún no aparece en esta pantalla se quedaría fuera
        if (comandas.length !== snap.data().envios) {
            throw errorNegocio('Está llegando un pedido nuevo a esta cuenta. Espera un momento y vuelve a intentarlo.');
        }
        return { ref, cuenta: snap.data(), comandas };
    }

    /**
     * Cierra una cuenta que ya no debe nada (se cobró una parte y lo demás se
     * canceló). Exige permiso para cancelar.
     */
    async cerrarSinSaldo(cuentaId) {
        if (!StorageManager.hayRed()) return { success: false, message: 'Para cerrar la cuenta necesitas conexión' };
        const denegado = await this._pedirCancelacion('cerrar una cuenta sin saldo');
        if (denegado) return denegado;
        return sinDuplicar(this._enCurso, `cancelar:${cuentaId}`, async () => {
            try {
                await transaccion(async tx => {
                    const { ref, cuenta, comandas } = await this._leerCuenta(tx, cuentaId);
                    const debe = comandas.flatMap(k => k.datos.renglones).some(r => r.cantidad > (Number(cuenta.cobrado?.[r.id]) || 0));
                    if (debe) throw errorNegocio('Esta cuenta todavía tiene productos por cobrar');
                    tx.update(ref, {
                        abierta: false, estado: 'cobrada', cerradaEn: Reloj.ahora().toISOString(), cerradaPor: perfilActual(),
                        movimientos: cuenta.movimientos + 1, updatedAt: StorageManager.marcaServidor()
                    });
                    comandas.forEach(k => tx.update(k.ref, {
                        cobrada: true, ...(terminada(k.datos.estado, true) && !k.datos.avisarCancelacion && { activa: false }),
                        updatedAt: StorageManager.marcaServidor()
                    }));
                });
                return { success: true, message: 'Cuenta cerrada' };
            } catch (error) {
                return resultadoError(error, 'No se pudo cerrar la cuenta', 'CTA-005');
            }
        });
    }

    /**
     * Da por terminados los pedidos ya cobrados y entregados que quedaron activos
     * porque el cobro y la entrega ocurrieron a la vez. Se llama al abrir la app.
     */
    async limpiarTerminadas() {
        const sobrantes = this.comandas.filter(k => terminada(k.estado, k.cobrada) && !k.avisarCancelacion).slice(0, 200);
        if (sobrantes.length === 0 || !StorageManager.hayRed()) return 0;
        const lote = StorageManager.lote();
        sobrantes.forEach(k => lote.update(StorageManager.getDocRef(COMANDAS, k.id), { activa: false, updatedAt: StorageManager.marcaServidor() }));
        await StorageManager.confirmarLote(lote);
        return sobrantes.length;
    }

    // ─── MESAS ───────────────────────────────────────────────────────────

    /** «Ya pidieron la cuenta»: la mesa cambia de color para la caja */
    async solicitarCierre(cuentaId, pedir = true) {
        try {
            const lote = StorageManager.lote();
            lote.update(StorageManager.getDocRef(CUENTAS, cuentaId), {
                estado: pedir ? 'porCobrar' : 'abierta', updatedAt: StorageManager.marcaServidor()
            });
            await StorageManager.confirmarLote(lote);
            return { success: true };
        } catch (error) {
            return resultadoError(error, 'No se pudo pedir la cuenta', 'CTA-004');
        }
    }

    /**
     * Pasa una cuenta a otra mesa. Si la mesa está ocupada y `unir` es true, los
     * pedidos se suman a la cuenta de esa mesa.
     * @returns {Promise<{success, ocupada?, cuentaId?}>}
     */
    async cambiarMesa(cuentaId, mesa, { unir = false } = {}) {
        if (!StorageManager.hayRed()) return { success: false, message: 'Para cambiar de mesa necesitas conexión' };
        if (!mesa?.id) return { success: false, message: 'Elige la mesa' };
        return sinDuplicar(this._enCurso, `mover:${cuentaId}`, async () => {
            try {
                return await transaccion(async tx => {
                    const { ref, cuenta, comandas } = await this._leerCuenta(tx, cuentaId);
                    const mesaRef = StorageManager.getDocRef(MESAS, mesa.id);
                    const mesaSnap = await tx.get(mesaRef);
                    const otraId = mesaSnap.exists ? mesaSnap.data().cuentaId : null;
                    const otraSnap = otraId && otraId !== cuentaId ? await tx.get(StorageManager.getDocRef(CUENTAS, otraId)) : null;
                    const otra = otraSnap?.exists && otraSnap.data().abierta && otraSnap.data().mesaId === mesa.id ? otraSnap.data() : null;
                    if (otra && !unir) return { success: false, ocupada: true, message: `${mesa.nombre} ya tiene una cuenta abierta` };
                    if (otra) return this._unirEn(tx, { ref, cuenta, comandas }, { ref: otraSnap.ref, cuenta: otra });

                    tx.update(ref, {
                        modalidad: 'mesa', mesaId: mesa.id, mesaNombre: mesa.nombre,
                        movimientos: StorageManager.incremento(1), updatedAt: StorageManager.marcaServidor()
                    });
                    tx.set(mesaRef, { cuentaId, updatedAt: StorageManager.marcaServidor() });
                    comandas.forEach(k => tx.update(k.ref, { modalidad: 'mesa', mesaNombre: mesa.nombre, updatedAt: StorageManager.marcaServidor() }));
                    this._auditoria?.registrarEn(tx, 'CUENTA_MOVER', { pedido: `#${cuenta.folio}`, de: etiquetaCuenta(cuenta), a: mesa.nombre });
                    return { success: true, cuentaId };
                });
            } catch (error) {
                return resultadoError(error, 'No se pudo cambiar de mesa', 'CTA-004');
            }
        });
    }

    /** Une dos cuentas de la misma mesa (se abrieron a la vez sin conexión) */
    async unirCuentas(origenId, destinoId) {
        if (!StorageManager.hayRed()) return { success: false, message: 'Para unir cuentas necesitas conexión' };
        return sinDuplicar(this._enCurso, `mover:${origenId}`, async () => {
            try {
                return await transaccion(async tx => {
                    const origen = await this._leerCuenta(tx, origenId);
                    const ref = StorageManager.getDocRef(CUENTAS, destinoId);
                    const snap = await tx.get(ref);
                    if (!snap.exists || !snap.data().abierta) throw errorNegocio('La otra cuenta ya se cerró');
                    return this._unirEn(tx, origen, { ref, cuenta: snap.data() });
                });
            } catch (error) {
                return resultadoError(error, 'No se pudieron unir las cuentas', 'CTA-004');
            }
        });
    }

    _unirEn(tx, origen, destino) {
        tx.update(destino.ref, {
            envios: destino.cuenta.envios + origen.cuenta.envios,
            vigentes: destino.cuenta.vigentes + origen.cuenta.vigentes,
            unidaDe: origen.ref.id,
            movimientos: destino.cuenta.movimientos + origen.cuenta.movimientos + 1,
            cobrado: { ...(destino.cuenta.cobrado || {}), ...(origen.cuenta.cobrado || {}) },
            pagos: [...(destino.cuenta.pagos || []), ...(origen.cuenta.pagos || [])],
            ventas: [...(destino.cuenta.ventas || []), ...(origen.cuenta.ventas || [])],
            estado: 'abierta', updatedAt: StorageManager.marcaServidor()
        });
        tx.update(origen.ref, {
            abierta: false, estado: 'unida', unidaA: destino.ref.id, pagos: [], cerradaEn: Reloj.ahora().toISOString(),
            cerradaPor: perfilActual(), movimientos: StorageManager.incremento(1), updatedAt: StorageManager.marcaServidor()
        });
        origen.comandas.forEach(k => tx.update(k.ref, {
            cuentaId: destino.ref.id, modalidad: destino.cuenta.modalidad, mesaNombre: destino.cuenta.mesaNombre || null,
            cliente: destino.cuenta.cliente || null, updatedAt: StorageManager.marcaServidor()
        }));
        this._auditoria?.registrarEn(tx, 'CUENTA_UNIR', { de: etiquetaCuenta(origen.cuenta), a: etiquetaCuenta(destino.cuenta) });
        return { success: true, unida: true, cuentaId: destino.ref.id };
    }

    // ─── COCINA ──────────────────────────────────────────────────────────

    /**
     * Cambia el estado de un pedido. Es un lote (no una transacción): la cocina
     * sigue trabajando sin internet y el cambio sale al volver la red.
     */
    async cambiarEstado(comandaId, estado) {
        const k = this.comandas.find(x => x.id === comandaId);
        if (!k || !ESTADOS_COMANDA[estado]) return { success: false, message: 'Ese pedido ya no está activo' };
        if (k.estado === estado) return { success: true };
        if (k.estado === 'cancelada') return { success: false, message: 'Ese pedido se canceló' };
        const ahora = Reloj.ahora().toISOString();
        const enCocina = k.renglones.filter(r => r.cocina !== false && r.cantidad > 0);
        return this._escribirCocina(comandaId, {
            estado,
            [`${estado}En`]: ahora,
            ...(estado === 'listo' && { listos: Object.fromEntries(enCocina.map(r => [r.id, true])) }),
            ...(estado === 'preparando' && k.estado === 'listo' && { listos: {} }),
            ...(terminada(estado, k.cobrada) && { activa: false })
        });
    }

    /** Marca (o desmarca) un renglón listo; con el último, el pedido queda listo */
    async marcarRenglon(comandaId, renglonId) {
        const k = this.comandas.find(x => x.id === comandaId);
        if (!k || !['pendiente', 'preparando', 'listo'].includes(k.estado)) return { success: false, message: 'Ese pedido ya no está en preparación' };
        const listo = !k.listos?.[renglonId];
        const listos = { ...(k.listos || {}), [renglonId]: listo };
        const faltan = k.renglones.some(r => r.cocina !== false && r.cantidad > 0 && !listos[r.id]);
        const ahora = Reloj.ahora().toISOString();
        const estado = faltan ? 'preparando' : 'listo';
        // Solo ese renglón: dos personas marcan platillos distintos sin pisarse
        return this._escribirCocina(comandaId, {
            [`listos.${renglonId}`]: listo,
            ...(estado !== k.estado && { estado, [`${estado}En`]: ahora })
        });
    }

    /** La cocina vio que el pedido se canceló: deja de mostrarse */
    async enterarCancelacion(comandaId) {
        const k = this.comandas.find(x => x.id === comandaId);
        if (!k) return { success: true };
        const cuentaAbierta = !!this.obtenerCuenta(k.cuentaId);
        return this._escribirCocina(comandaId, { avisarCancelacion: false, ...(!cuentaAbierta && { activa: false }) });
    }

    async _escribirCocina(comandaId, campos) {
        try {
            const lote = StorageManager.lote();
            lote.update(StorageManager.getDocRef(COMANDAS, comandaId), { ...campos, updatedAt: StorageManager.marcaServidor() });
            const { pendiente } = await StorageManager.confirmarLote(lote);
            return { success: true, pendiente };
        } catch (error) {
            return resultadoError(error, 'No se pudo cambiar el estado del pedido', 'CTA-003');
        }
    }

    // ─── COBRO ───────────────────────────────────────────────────────────

    /**
     * Lo que recibe la caja para cobrar una cuenta (o parte de ella).
     * @param {Object<string, number>|null} seleccion renglón → cantidad; null = todo lo que falta
     * @returns {{success, message?} | object} contexto para VentasManager.cargarCuenta
     */
    contextoDeCobro(cuentaId, seleccion = null) {
        const cuenta = this.obtenerCuenta(cuentaId);
        if (!cuenta) return { success: false, message: 'Esa cuenta ya se cerró' };
        const faltan = this.porCobrar(cuentaId);
        if (faltan.length === 0) return { success: false, message: 'Esta cuenta no tiene nada por cobrar' };
        if (seleccion && (cuenta.pagos || []).length) return { success: false, message: 'Esta cuenta ya tiene pagos parciales: se cobra completa' };
        const renglones = {};
        const items = [];
        for (const r of faltan) {
            const n = seleccion ? Math.min(r.restante, Math.max(0, Math.floor(Number(seleccion[r.id]) || 0))) : r.restante;
            if (n <= 0) continue;
            renglones[r.id] = n;
            const nuevo = aItemDeVenta(r, n);
            const igual = items.find(i => !i.esGranel && !nuevo.esGranel && i.producto.id === nuevo.producto.id
                && (i.producto.variante || null) === (nuevo.producto.variante || null) && i.producto.precioVenta === nuevo.producto.precioVenta);
            if (igual) {
                igual.cantidad += n;
                igual.subtotal = redondearMoneda(igual.producto.precioVenta * igual.cantidad);
            } else items.push(nuevo);
        }
        if (items.length === 0) return { success: false, message: 'Elige qué se va a cobrar' };
        const completa = faltan.every(r => renglones[r.id] === r.restante);
        const etiqueta = `${etiquetaCuenta(cuenta)} · Pedido #${cuenta.folio}`;
        return {
            success: true, id: cuentaId, etiqueta, movimientos: cuenta.movimientos, renglones, completa,
            comandas: this.comandasDe(cuentaId).map(k => k.id), envios: cuenta.envios,
            resumen: {
                id: cuentaId, folio: cuenta.folio, etiqueta, modalidad: cuenta.modalidad,
                mesa: cuenta.mesaNombre || null, mesero: cuenta.mesero?.nombre || null, ...(!completa && { parcial: true })
            },
            items
        };
    }

    /**
     * Comprueba que la cuenta se puede cerrar y devuelve la función que escribe el
     * cierre. La usa VentasManager dentro de su transacción (`leer`) o de su lote
     * sin conexión (sin `leer`: el servidor valida al sincronizar).
     */
    async prepararCierre(contexto, venta, leer = null) {
        const ref = StorageManager.getDocRef(CUENTAS, contexto.id);
        const cambio = mensaje => errorNegocio(mensaje, { cuentaCambio: true });
        let cuenta = this.obtenerCuenta(contexto.id);
        if (leer) {
            const snap = await leer(ref);
            cuenta = snap.exists ? snap.data() : null;
        }
        if (!cuenta || !cuenta.abierta) throw cambio('Esta cuenta ya se cobró o se cerró en otro equipo. No la cobres de nuevo.');
        if (cuenta.movimientos !== contexto.movimientos || (contexto.completa && contexto.comandas.length !== cuenta.envios)) {
            throw cambio('La cuenta cambió mientras la cobrabas (se agregó o quitó algo). Vuelve a abrirla para cobrar el total correcto.');
        }
        const pagos = cuenta.pagos || [];
        if (pagos.length && venta.metodoPago !== 'mixto') throw cambio('Esta cuenta tiene pagos parciales. Termina de cobrarla desde «Dividir».');
        if (venta.metodoPago === 'mixto' && JSON.stringify(pagos.map(p => p.id)) !== JSON.stringify(venta.pagos.map(p => p.id))) {
            throw cambio('Los pagos de la cuenta cambiaron en otro equipo. Vuelve a abrirla.');
        }
        const comandas = [];
        if (contexto.completa) {
            for (const id of contexto.comandas) {
                const kRef = StorageManager.getDocRef(COMANDAS, id);
                const datos = leer ? (await leer(kRef)).data() : this.comandas.find(k => k.id === id);
                if (datos) comandas.push({ ref: kRef, estado: datos.estado, avisar: datos.avisarCancelacion === true });
            }
        }
        const cobrado = { ...(cuenta.cobrado || {}) };
        for (const [id, n] of Object.entries(contexto.renglones)) cobrado[id] = (Number(cobrado[id]) || 0) + n;

        return (escritor, ventaId) => {
            escritor.update(ref, {
                cobrado,
                ventas: [...(cuenta.ventas || []), ventaId],
                movimientos: contexto.movimientos + 1,
                ultimaVenta: ventaId,
                ...(contexto.completa && {
                    abierta: false, estado: 'cobrada', cerradaEn: venta.fecha, cerradaPor: venta.usuario
                }),
                updatedAt: StorageManager.marcaServidor()
            });
            comandas.forEach(k => escritor.update(k.ref, {
                cobrada: true, ...(terminada(k.estado, true) && !k.avisar && { activa: false }),
                updatedAt: StorageManager.marcaServidor()
            }));
        };
    }

    /**
     * Anota un pago parcial. Necesita conexión: dos cajas no pueden cobrar a la
     * vez la misma parte. Cuando cubre el total, la app cierra la cuenta.
     */
    async registrarPago(cuentaId, { metodo, monto, recibido = null, turnoId = null, id = nuevoId('p') }) {
        if (!StorageManager.hayRed()) return { success: false, message: 'Los pagos parciales necesitan conexión. Sin internet puedes cobrar la cuenta completa.' };
        if (!METODOS_PARCIAL.includes(metodo)) return { success: false, message: 'Elige el método de pago' };
        const importe = leerMonto(monto);
        if (importe === null) return { success: false, message: 'Escribe un monto válido' };
        let entregado = importe;
        if (metodo === 'efectivo' && recibido !== null && String(recibido).trim() !== '') {
            entregado = leerMonto(recibido);
            if (entregado === null || entregado < importe) return { success: false, message: 'Lo recibido es menor al pago' };
        }
        const { total } = this.totales(cuentaId);
        const vista = this.obtenerCuenta(cuentaId);
        if (!vista) return { success: false, message: 'Esa cuenta ya se cerró' };
        if (this.comandasDe(cuentaId).length !== vista.envios) return { success: false, message: 'Está llegando un pedido a esta cuenta. Espera un momento.' };
        return sinDuplicar(this._enCurso, `pago:${cuentaId}`, async () => {
            try {
                return await transaccion(async tx => {
                    const ref = StorageManager.getDocRef(CUENTAS, cuentaId);
                    const snap = await tx.get(ref);
                    const cuenta = snap.exists ? snap.data() : null;
                    if (!cuenta?.abierta) throw errorNegocio('Esa cuenta ya se cerró en otro equipo');
                    const pagos = cuenta.pagos || [];
                    if (pagos.some(p => p.id === id)) return { success: true, repetido: true };
                    if (cuenta.movimientos !== vista.movimientos) throw errorNegocio('La cuenta cambió en otro equipo. Revisa lo que falta y vuelve a intentarlo.');
                    const pagado = redondearMoneda(pagos.reduce((s, p) => s + p.monto, 0));
                    const falta = redondearMoneda(total - pagado);
                    if (importe > falta) throw errorNegocio(`Solo faltan $${falta.toFixed(2)} por pagar`);
                    const pago = {
                        id, metodo, monto: importe, recibido: entregado, cambio: redondearMoneda(entregado - importe),
                        turnoId, usuario: perfilActual(), en: Reloj.ahora().toISOString()
                    };
                    tx.update(ref, { pagos: [...pagos, pago], movimientos: cuenta.movimientos + 1, updatedAt: StorageManager.marcaServidor() });
                    this._auditoria?.registrarEn(tx, 'CUENTA_PAGO', {
                        cuenta: etiquetaCuenta(cuenta), pedido: `#${cuenta.folio}`, metodo: nombreMetodoPago(metodo),
                        monto: `$${importe.toFixed(2)}`, falta: `$${redondearMoneda(falta - importe).toFixed(2)}`
                    });
                    return { success: true, pago, falta: redondearMoneda(falta - importe) };
                });
            } catch (error) {
                return resultadoError(error, 'No se pudo registrar el pago', 'CTA-006');
            }
        });
    }

    /** Quita un pago parcial capturado por error (exige permiso para cancelar) */
    async quitarPago(cuentaId, pagoId) {
        if (!StorageManager.hayRed()) return { success: false, message: 'Para quitar un pago necesitas conexión' };
        const usuarios = window.appInstance?.usuariosManager;
        if (usuarios?.tienePermiso && !usuarios.tienePermiso('pedidos_cancelar')) return { success: false, message: 'Tu perfil no puede quitar pagos' };
        const denegado = await exigirAutorizacion('cancelarPedidos', 'quitar un pago');
        if (denegado) return denegado;
        return sinDuplicar(this._enCurso, `pago:${cuentaId}`, async () => {
            try {
                await transaccion(async tx => {
                    const ref = StorageManager.getDocRef(CUENTAS, cuentaId);
                    const snap = await tx.get(ref);
                    const cuenta = snap.exists ? snap.data() : null;
                    if (!cuenta?.abierta) throw errorNegocio('Esa cuenta ya se cerró');
                    const pago = (cuenta.pagos || []).find(p => p.id === pagoId);
                    if (!pago) throw errorNegocio('Ese pago ya no está');
                    tx.update(ref, {
                        pagos: cuenta.pagos.filter(p => p.id !== pagoId),
                        movimientos: cuenta.movimientos + 1, updatedAt: StorageManager.marcaServidor()
                    });
                    this._auditoria?.registrarEn(tx, 'CUENTA_PAGO_QUITAR', {
                        cuenta: etiquetaCuenta(cuenta), metodo: nombreMetodoPago(pago.metodo), monto: `$${pago.monto.toFixed(2)}`
                    });
                });
                return { success: true };
            } catch (error) {
                return resultadoError(error, 'No se pudo quitar el pago', 'CTA-006');
            }
        });
    }
}

/** Renglón de pedido → renglón de venta (mismo formato que ventas.js) */
function aItemDeVenta(r, cantidad) {
    const producto = {
        id: r.productoId, clave: r.clave, nombre: r.nombre, precioCompra: r.costo, precioVenta: r.precio,
        stock: 0, ...(r.variante && { variante: r.variante }), esGranel: !!r.esGranel
    };
    return r.esGranel
        ? { producto, cantidad: 1, gramos: redondearCantidad(r.gramos), subtotal: importeRenglon(r, 1),
            costoGranel: parseFloat((r.costo * r.gramos / 1000).toFixed(4)), esGranel: true }
        : { producto, cantidad, subtotal: importeRenglon(r, cantidad), esGranel: false };
}
