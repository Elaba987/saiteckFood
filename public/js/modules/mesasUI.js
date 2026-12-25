// mesasUI.js - Pantalla «Mesas y Pedidos»: lo que usa el mesero
//
// Tocar una mesa libre abre el menú con fotos; tocar una ocupada, su cuenta. Lo que
// se va eligiendo se guarda en el equipo hasta enviarlo: recargar la página o que
// se acabe la pila no pierde el pedido, y cada mesa conserva el suyo.

import { escaparHTML as esc } from './util.js';
import { MODALIDADES } from './restaurante.js';
import {
    ESTADOS_COMANDA, crearRenglon, agregarABorrador, importeRenglon, etiquetaCuenta, minutosDesde
} from './cuentas.js';
import { Catalogo, CuadroElegir, necesitaEleccion } from './catalogoUI.js';
import { LIMITES } from './limites.js';

const dinero = n => `$${Number(n || 0).toFixed(2)}`;
const INSIGNIA = { pendiente: 'badge-warning', preparando: 'badge-primary', listo: 'badge-success', entregado: '', cancelada: 'badge-danger' };

export const textoTiempo = min => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);
export const insigniaEstado = estado => `<span class="badge ${INSIGNIA[estado] || ''}">${ESTADOS_COMANDA[estado].icono} ${ESTADOS_COMANDA[estado].nombre}</span>`;

export class MesasUI {
    constructor(app) {
        this.app = app;
        this.ui = app.uiManager;
        this.borrador = null;        // pedido abierto en pantalla
        this.cuentaId = null;        // cuenta abierta en pantalla
        this.elegir = new CuadroElegir(app);
    }

    get cuentas() { return this.app.cuentasManager; }

    inicializar() {
        const al = (id, evento, fn) => document.getElementById(id).addEventListener(evento, fn);
        al('btnPedidoLlevar', 'click', () => this.abrirPedido({ modalidad: 'llevar' }));
        al('btnPedidoDomicilio', 'click', () => this.abrirPedido({ modalidad: 'domicilio' }));
        al('rejillaMesas', 'click', e => {
            const mesa = e.target.closest('[data-mesa]');
            if (mesa) this.tocarMesa(mesa.dataset.mesa);
            if (e.target.closest('[data-ir-config]')) this.app.irAConfigurarMesas();
        });
        al('listaSinMesa', 'click', e => {
            const fila = e.target.closest('[data-cuenta]');
            if (fila) this.abrirCuenta(fila.dataset.cuenta);
        });
        al('avisoPedidos', 'click', e => this._clicRechazado(e));
        al('cuentaContenido', 'click', e => this._clicCuenta(e));

        // ── Tomar pedido ──
        this.catalogo = new Catalogo(document.getElementById('pedidoCatalogo'), {
            app: this.app, conBuscador: true,
            alElegir: p => this._elegido(p),
            cantidadDe: id => (this.borrador?.renglones || []).filter(r => r.productoId === id).reduce((s, r) => s + r.cantidad, 0)
        });
        al('pedidoRenglones', 'click', e => this._clicRenglon(e));
        al('pedidoDatos', 'input', e => {
            const campo = { clientePedido: 'cliente', telefonoPedido: 'telefono', direccionPedido: 'direccion' }[e.target.id];
            if (campo && this.borrador) { this.borrador[campo] = e.target.value; this._guardarBorradores(); }
        });
        al('notaPedido', 'input', e => { if (this.borrador) { this.borrador.observaciones = e.target.value; this._guardarBorradores(); } });
        al('btnEnviarPedido', 'click', () => this.enviar());

        // Los minutos avanzan solos
        setInterval(() => { if (this.ui.currentSection === 'mesas' && !document.hidden) this.pintar(); }, 30000);
    }

    // ─── MESAS ───────────────────────────────────────────────────────────

    /** Resumen de una cuenta para su tarjeta */
    _resumen(cuenta) {
        const comandas = this.cuentas.comandasDe(cuenta.id);
        const { total, falta, pagado } = this.cuentas.totales(cuenta.id);
        const listos = comandas.filter(k => k.estado === 'listo').length;
        const enCocina = comandas.filter(k => ['pendiente', 'preparando'].includes(k.estado)).length;
        const estado = listos ? { clase: 'is-lista', texto: '✅ Listo para servir' }
            : cuenta.estado === 'porCobrar' ? { clase: 'is-por-cobrar', texto: '🧾 Pidió la cuenta' }
            : enCocina ? { clase: 'is-ocupada', texto: '🔥 En cocina' }
            : { clase: 'is-ocupada', texto: '🍽️ Servida' };
        return { total: pagado ? falta : total, estado, minutos: minutosDesde(cuenta.abiertaEn),
            sinSubir: comandas.some(k => this.cuentas.pendientes.has(k.id)) };
    }

    pintar() {
        this._pintarRechazados();
        const mesas = this.app.restauranteManager.obtenerMesas();
        const borradores = this._leerBorradores();
        const abiertas = this.cuentas.obtenerAbiertas();
        const rejilla = document.getElementById('rejillaMesas');
        // Una mesa quitada de Configuración con cuenta abierta no debe desaparecer
        const huerfanas = abiertas.filter(c => c.modalidad === 'mesa' && !mesas.some(m => m.id === c.mesaId))
            .map(c => ({ id: c.mesaId, nombre: c.mesaNombre }))
            .filter((m, i, a) => a.findIndex(x => x.id === m.id) === i);
        const todas = [...mesas, ...huerfanas];
        rejilla.innerHTML = todas.length === 0 ? `
            <div class="empty-state empty-state-box"><span class="empty-state-icon">🍽️</span>
                <p>Aún no hay mesas. ${this.app.usuariosManager.esAdministrador()
                    ? 'Di cuántas tienes y empieza a tomar pedidos.' : 'Pide a un administrador que las agregue en Configuración.'}</p>
                ${this.app.usuariosManager.esAdministrador() ? '<button type="button" class="btn btn-primary" data-ir-config>Agregar mis mesas</button>' : ''}
            </div>` : todas.map(m => {
            const cuentas = this.cuentas.cuentasDeMesa(m.id);
            const pendiente = borradores[this._llave({ modalidad: 'mesa', mesa: m })] || cuentas.some(c => borradores[`c:${c.id}`]);
            if (cuentas.length === 0) {
                return `<button type="button" class="mesa-card" data-mesa="${esc(m.id)}">
                    <strong class="mesa-nombre">${esc(m.nombre)}</strong>
                    <span class="mesa-estado">${pendiente ? '✏️ Pedido sin enviar' : 'Libre'}</span></button>`;
            }
            const r = this._resumen(cuentas[0]);
            const total = cuentas.reduce((s, c) => s + this._resumen(c).total, 0);
            return `<button type="button" class="mesa-card ${r.estado.clase}" data-mesa="${esc(m.id)}">
                <strong class="mesa-nombre">${esc(m.nombre)}</strong>
                <span class="mesa-total">${dinero(total)}</span>
                <span class="mesa-estado">${pendiente ? '✏️ Pedido sin enviar' : r.estado.texto}</span>
                <span class="mesa-tiempo">⏱ ${textoTiempo(r.minutos)}${r.sinSubir ? ' · ⏳ por sincronizar' : ''}${cuentas.length > 1 ? ` · ${cuentas.length} cuentas` : ''}</span></button>`;
        }).join('');

        const otras = abiertas.filter(c => c.modalidad !== 'mesa').sort((a, b) => String(a.abiertaEn).localeCompare(String(b.abiertaEn)));
        document.getElementById('listaSinMesa').innerHTML = otras.length === 0
            ? '<div class="empty-state">No hay pedidos para llevar ni a domicilio abiertos.</div>'
            : `<div class="mesas-grid">${otras.map(c => {
                const r = this._resumen(c);
                return `<button type="button" class="mesa-card ${r.estado.clase}" data-cuenta="${esc(c.id)}">
                    <strong class="mesa-nombre">${MODALIDADES[c.modalidad]?.icono || ''} #${esc(c.folio)}${c.cliente ? ` ${esc(c.cliente)}` : ''}</strong>
                    <span class="mesa-total">${dinero(r.total)}</span>
                    <span class="mesa-estado">${r.estado.texto.replace('🍽️ Servida', '🍽️ Entregado')}</span>
                    <span class="mesa-tiempo">⏱ ${textoTiempo(r.minutos)}${r.sinSubir ? ' · ⏳ por sincronizar' : ''}</span></button>`;
            }).join('')}</div>`;
    }

    tocarMesa(mesaId) {
        const cuentas = this.cuentas.cuentasDeMesa(mesaId);
        if (cuentas.length) { this.abrirCuenta(cuentas[0].id); return; }
        const mesa = this.app.restauranteManager.obtenerMesa(mesaId);
        if (mesa) this.abrirPedido({ modalidad: 'mesa', mesa });
    }

    /** Llega un cambio de Firestore: redibuja solo lo que se ve */
    refrescar() {
        if (this.ui.currentSection === 'mesas') this.pintar();
        if (this._abierto('modalCuenta')) this._pintarCuenta();
        if (this._abierto('modalPedido')) this.catalogo.pintar();
    }

    _abierto(id) { return !document.getElementById(id).classList.contains('hidden'); }

    // ─── PEDIDOS RECHAZADOS ──────────────────────────────────────────────

    _pintarRechazados() {
        const lista = this.cuentas.obtenerRechazados();
        document.getElementById('avisoPedidos').innerHTML = lista.map(p => `
            <div class="alert alert-danger">
                <strong>El pedido #${esc(p.folio)} de ${esc(p.cuenta)} no llegó a la cocina.</strong><br>
                ${p.renglones.map(r => `${r.esGranel ? `${r.gramos} g` : r.cantidad} ${esc(r.nombre)}`).join(', ')}
                <div class="btn-row mt-sm">
                    <button type="button" class="btn btn-primary btn-sm" data-rechazado="${esc(p.id)}" data-hacer="repetir">Volver a tomarlo</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-rechazado="${esc(p.id)}" data-hacer="descartar">Descartar</button>
                </div>
            </div>`).join('');
    }

    _clicRechazado(e) {
        const btn = e.target.closest('[data-rechazado]');
        if (!btn) return;
        const p = this.cuentas.obtenerRechazados().find(x => x.id === btn.dataset.rechazado);
        this.cuentas.descartarRechazado(btn.dataset.rechazado);
        if (p && btn.dataset.hacer === 'repetir') {
            const cuenta = p.mesa ? this.cuentas.cuentasDeMesa(p.mesa.id)[0] : null;
            this.abrirPedido({ modalidad: p.modalidad, mesa: p.mesa, cuentaId: cuenta?.id }, {
                renglones: p.renglones, cliente: p.cliente, telefono: p.telefono, direccion: p.direccion, observaciones: p.observaciones
            });
        }
        this.pintar();
    }

    // ─── TOMAR PEDIDO ────────────────────────────────────────────────────

    _claveBorradores() { return `saiteckfood.borradores.${window.currentUser?.uid}`; }
    _leerBorradores() {
        try { return JSON.parse(localStorage.getItem(this._claveBorradores()) || '{}'); } catch (_) { return {}; }
    }
    _llave(b) { return b.cuentaId ? `c:${b.cuentaId}` : b.modalidad === 'mesa' ? `m:${b.mesa.id}` : b.modalidad; }

    _guardarBorradores() {
        const todos = this._leerBorradores();
        const b = this.borrador;
        if (!b) return;
        if (b.renglones.length) todos[this._llave(b)] = b; else delete todos[this._llave(b)];
        this._escribirBorradores(todos);
    }

    _escribirBorradores(todos) {
        try { localStorage.setItem(this._claveBorradores(), JSON.stringify(todos)); } catch (_) { /* sin espacio: el pedido sigue en pantalla */ }
    }

    /**
     * Abre el menú para un pedido nuevo o para agregar a una cuenta.
     * @param {{modalidad, mesa?, cuentaId?}} destino
     * @param {object} [contenido]  renglones y datos ya capturados (reintento)
     */
    abrirPedido(destino, contenido = null) {
        const guardado = this._leerBorradores()[this._llave(destino)];
        this.borrador = contenido
            ? { cliente: '', telefono: '', direccion: '', observaciones: '', ...contenido, ...destino, id: this.cuentas.nuevoIdEnvio() }
            : guardado || { cliente: '', telefono: '', direccion: '', observaciones: '', renglones: [], ...destino, id: this.cuentas.nuevoIdEnvio() };
        const b = this.borrador;
        const cuenta = b.cuentaId ? this.cuentas.obtenerCuenta(b.cuentaId) : null;
        const nombre = cuenta ? etiquetaCuenta(cuenta) : b.modalidad === 'mesa' ? b.mesa.nombre : MODALIDADES[b.modalidad].nombre;
        document.getElementById('pedidoTitulo').textContent = `${MODALIDADES[cuenta?.modalidad || b.modalidad].icono} ${nombre}`;
        const campo = (id, etiqueta, valor, extra) => `<div class="form-group"><label for="${id}">${etiqueta}</label><input id="${id}" value="${esc(valor)}" ${extra}></div>`;
        document.getElementById('pedidoDatos').innerHTML = cuenta || b.modalidad === 'mesa' ? '' :
            campo('clientePedido', b.modalidad === 'llevar' ? '¿A nombre de quién? (opcional)' : 'Nombre', b.cliente, 'type="text" autocomplete="off"')
            + (b.modalidad === 'domicilio' ? campo('telefonoPedido', 'Teléfono (opcional)', b.telefono, 'type="tel" autocomplete="off"')
                + campo('direccionPedido', 'Dirección de entrega *', b.direccion, 'type="text" autocomplete="off"') : '');
        document.getElementById('notaPedido').value = b.observaciones || '';
        this.catalogo.reiniciar();
        this._pintarBorrador();
        this.app.cerrarModal('modalCuenta');
        this.app.abrirModal('modalPedido');
    }

    _elegido(producto) {
        const agregar = eleccion => {
            agregarABorrador(this.borrador.renglones, crearRenglon(producto, eleccion));
            this._guardarBorradores();
            this._pintarBorrador();
            this.catalogo.pintar();
        };
        if (necesitaEleccion(producto)) this.elegir.abrir(producto, agregar);
        else agregar({});
    }

    _pintarBorrador() {
        const { renglones } = this.borrador;
        document.getElementById('pedidoRenglones').innerHTML = renglones.length === 0
            ? '<div class="empty-state">Toca los platillos para agregarlos.</div>'
            : renglones.map(r => `
                <div class="renglon-pedido" data-renglon="${esc(r.id)}">
                    <div class="renglon-principal">
                        <strong>${esc(r.nombre)}</strong>
                        <strong>${dinero(importeRenglon(r))}</strong>
                    </div>
                    ${detalleRenglon(r)}
                    <div class="renglon-acciones">
                        ${r.esGranel ? `<span>${esc(r.gramos)} g</span>` : `
                        <button type="button" class="btn-cantidad" data-cambio="-1" aria-label="Quitar uno de ${esc(r.nombre)}">−</button>
                        <strong class="qty-value">${r.cantidad}</strong>
                        <button type="button" class="btn-cantidad" data-cambio="1" aria-label="Agregar uno de ${esc(r.nombre)}">+</button>`}
                        <button type="button" class="btn btn-secondary btn-sm" data-nota>📝 Nota</button>
                        <button type="button" class="btn btn-danger btn-sm" data-quitar aria-label="Quitar ${esc(r.nombre)}">🗑️</button>
                    </div>
                </div>`).join('');
        document.getElementById('pedidoTotal').textContent = renglones.reduce((s, r) => s + importeRenglon(r), 0).toFixed(2);
        const boton = document.getElementById('btnEnviarPedido');
        boton.disabled = renglones.length === 0 || this._enviando === true;
        const aCocina = this.app.restauranteManager.usarCocina && (renglones.length === 0 || renglones.some(r => r.cocina !== false));
        boton.textContent = this._enviando ? 'Enviando…' : aCocina ? '👨‍🍳 Enviar a cocina' : '✅ Agregar a la cuenta';
    }

    async _clicRenglon(e) {
        const fila = e.target.closest('[data-renglon]');
        const r = fila && this.borrador.renglones.find(x => x.id === fila.dataset.renglon);
        if (!r || this._enviando) return;
        const cambio = e.target.closest('[data-cambio]');
        if (cambio) r.cantidad = Math.min(999, r.cantidad + Number(cambio.dataset.cambio));
        else if (e.target.closest('[data-quitar]')) r.cantidad = 0;
        else if (e.target.closest('[data-nota]')) {
            const nota = await this.ui.prompt(`¿Alguna observación para ${r.nombre}?`, r.nota, {
                titulo: 'Observación', placeholder: 'Ej: sin cebolla', maxLength: LIMITES.notaRenglon, textoAceptar: 'Guardar', requerido: false });
            if (nota === null) return;
            r.nota = nota.trim();
        } else return;
        this.borrador.renglones = this.borrador.renglones.filter(x => x.cantidad > 0);
        this._guardarBorradores();
        this._pintarBorrador();
        this.catalogo.pintar();
    }

    async enviar() {
        const b = this.borrador;
        if (!b || this._enviando) return;
        this._enviando = true;
        this._pintarBorrador();
        const llave = this._llave(b);
        let r;
        try { r = await this.cuentas.enviar(b); } finally { this._enviando = false; }
        if (!r.success) {
            this._pintarBorrador();
            if (!r.enProceso) this.ui.error(r.message);
            return;
        }
        const todos = this._leerBorradores();
        delete todos[llave];
        this._escribirBorradores(todos);
        this.borrador = null;
        this.app.cerrarModal('modalPedido');
        if (r.sinConexion) this.ui.advertencia(`Pedido #${r.folio} guardado en este equipo. Se envía solo al volver el internet: mientras, avisa a la cocina.`, { titulo: 'Sin conexión', duracion: 9000 });
        else this.ui.exito(`Pedido #${r.folio} enviado${r.unida ? '. Otro mesero ya había abierto la mesa: quedó en la misma cuenta' : ''}`);
        this.pintar();
    }

    // ─── CUENTA ──────────────────────────────────────────────────────────

    abrirCuenta(id) {
        this.cuentaId = id;
        this._pintarCuenta();
        this.app.abrirModal('modalCuenta');
    }

    _pintarCuenta() {
        const c = this.cuentas.obtenerCuenta(this.cuentaId);
        if (!c) { this.app.cerrarModal('modalCuenta'); return; }
        const comandas = this.cuentas.comandasDe(c.id);
        const { total, pagado, falta } = this.cuentas.totales(c.id);
        const cobra = this.app.usuariosManager.tienePermiso('ventas');
        const cancela = this.app.usuariosManager.tienePermiso('pedidos_cancelar');
        const otras = c.modalidad === 'mesa' ? this.cuentas.cuentasDeMesa(c.mesaId).filter(x => x.id !== c.id) : [];
        const porCobrar = this.cuentas.porCobrar(c.id).length > 0;
        document.getElementById('cuentaTitulo').textContent = `${MODALIDADES[c.modalidad].icono} ${etiquetaCuenta(c)}`;
        document.getElementById('cuentaContenido').innerHTML = `
            <p class="section-desc">Pedido #${esc(c.folio)} · ${textoTiempo(minutosDesde(c.abiertaEn))}${c.mesero?.nombre ? ` · Atiende ${esc(c.mesero.nombre)}` : ''}
                ${c.telefono ? `<br>📞 ${esc(c.telefono)}` : ''}${c.direccion ? `<br>📍 ${esc(c.direccion)}` : ''}</p>
            ${otras.length ? `<div class="alert alert-warning">Esta mesa tiene ${otras.length + 1} cuentas abiertas.
                ${otras.map(o => `<button type="button" class="btn btn-secondary btn-sm" data-accion="unir" data-otra="${esc(o.id)}">Unir con la #${esc(o.folio)}</button>
                <button type="button" class="btn btn-secondary btn-sm" data-accion="ver" data-otra="${esc(o.id)}">Ver la #${esc(o.folio)}</button>`).join(' ')}</div>` : ''}
            ${comandas.map(k => this._comanda(k, c, cancela)).join('')}
            <div class="cuenta-total">
                <span>Total</span><strong>${dinero(total)}</strong>
                ${pagado ? `<span>Pagado</span><strong>${dinero(pagado)}</strong><span>Falta</span><strong>${dinero(falta)}</strong>` : ''}
            </div>
            <div class="cuenta-acciones">
                <button type="button" class="btn btn-primary" data-accion="agregar">➕ Agregar productos</button>
                ${cobra && porCobrar ? `<button type="button" class="btn btn-success" data-accion="cobrar">💰 Cobrar</button>
                <button type="button" class="btn btn-secondary" data-accion="dividir">➗ Dividir</button>` : ''}
                ${!cobra && porCobrar ? (c.estado === 'porCobrar'
                    ? '<button type="button" class="btn btn-secondary" data-accion="nopedir">🧾 Ya no quieren la cuenta</button>'
                    : '<button type="button" class="btn btn-success" data-accion="pedir">🧾 Pedir la cuenta</button>') : ''}
                ${cobra && porCobrar && c.estado !== 'porCobrar' ? '<button type="button" class="btn btn-secondary" data-accion="pedir">🧾 Pidió la cuenta</button>' : ''}
                <button type="button" class="btn btn-secondary" data-accion="mover">🔀 ${c.modalidad === 'mesa' ? 'Cambiar de mesa' : 'Pasar a una mesa'}</button>
                ${cancela && !porCobrar ? '<button type="button" class="btn btn-secondary" data-accion="cerrar">Cerrar cuenta sin saldo</button>' : ''}
                ${cancela && porCobrar && !pagado && !Object.keys(c.cobrado || {}).length ? '<button type="button" class="btn btn-danger" data-accion="cancelar">🚫 Cancelar cuenta</button>' : ''}
            </div>`;
    }

    _comanda(k, cuenta, cancela) {
        const cobrado = cuenta.cobrado || {};
        const editable = k.estado !== 'cancelada' && !k.cobrada && (k.estado === 'pendiente' || k.sinCocina || cancela);
        return `
            <div class="comanda-cuenta" data-comanda="${esc(k.id)}">
                <div class="comanda-encabezado">
                    <span>#${esc(k.folio)} · ${horaDe(k.enviadaEn)}${k.mesero?.nombre ? ` · ${esc(k.mesero.nombre)}` : ''}</span>
                    ${this.cuentas.pendientes.has(k.id) ? '<span class="badge badge-warning">⏳ Por sincronizar</span>' : insigniaEstado(k.estado)}
                </div>
                ${k.renglones.map(r => {
                    const pagado = Number(cobrado[r.id]) || 0;
                    if (r.cantidad === 0) return `<div class="renglon-cuenta is-cancelado"><span>${esc(r.nombre)}</span><span>Cancelado</span></div>`;
                    return `<div class="renglon-cuenta" data-renglon="${esc(r.id)}">
                        <div><strong>${r.esGranel ? `${esc(r.gramos)} g` : r.cantidad}</strong> ${esc(r.nombre)}
                            ${k.listos?.[r.id] && k.estado === 'preparando' ? '<span class="badge badge-success">Listo</span>' : ''}
                            ${pagado ? `<span class="badge">${pagado >= r.cantidad ? 'Pagado' : `${pagado} pagado${pagado === 1 ? '' : 's'}`}</span>` : ''}
                            ${detalleRenglon(r)}</div>
                        <div class="renglon-lado"><span>${dinero(importeRenglon(r))}</span>
                            ${editable && pagado < r.cantidad ? `<button type="button" class="btn btn-secondary btn-sm" data-accion="editar" aria-label="Cambiar ${esc(r.nombre)}">✏️</button>` : ''}</div>
                    </div>`;
                }).join('')}
                ${k.observaciones ? `<div class="nota-renglon">📝 ${esc(k.observaciones)}</div>` : ''}
                ${k.estado === 'listo' ? '<button type="button" class="btn btn-success btn-sm" data-accion="entregar">🍽️ Ya lo entregué</button>' : ''}
            </div>`;
    }

    async _clicCuenta(e) {
        const btn = e.target.closest('[data-accion]');
        const c = this.cuentas.obtenerCuenta(this.cuentaId);
        if (!btn || !c || btn.disabled) return;
        const comandaId = btn.closest('[data-comanda]')?.dataset.comanda;
        const acciones = {
            agregar:  () => this.abrirPedido({ cuentaId: c.id, modalidad: c.modalidad, mesa: c.mesaId ? { id: c.mesaId, nombre: c.mesaNombre } : null }),
            cobrar:   () => this.app.cobrarCuenta(c.id),
            dividir:  () => this.app.dividirUI.abrir(c.id),
            pedir:    () => this.cuentas.solicitarCierre(c.id, true),
            nopedir:  () => this.cuentas.solicitarCierre(c.id, false),
            mover:    () => this._mover(c),
            ver:      () => this.abrirCuenta(btn.dataset.otra),
            unir:     () => this.cuentas.unirCuentas(btn.dataset.otra, c.id),
            cancelar: () => this._cancelar(c),
            cerrar:   () => this.cuentas.cerrarSinSaldo(c.id),
            entregar: () => this.cuentas.cambiarEstado(comandaId, 'entregado'),
            editar:   () => this._editar(comandaId, btn.closest('[data-renglon]').dataset.renglon)
        };
        btn.disabled = true;
        try {
            const r = await acciones[btn.dataset.accion]?.();
            if (r && !r.success && !r.enProceso && r.message) this.ui.advertencia(r.message);
            else if (r?.success && r.message) this.ui.exito(r.message);
        } finally {
            btn.disabled = false;
            if (this._abierto('modalCuenta')) this._pintarCuenta();
        }
    }

    /** Cambia cantidad u observación de algo ya enviado */
    async _editar(comandaId, renglonId) {
        const k = this.cuentas.comandas.find(x => x.id === comandaId);
        const r = k?.renglones.find(x => x.id === renglonId);
        if (!r) return null;
        const res = await this.ui.dialogo({
            tipo: 'pregunta', titulo: r.nombre,
            mensaje: k.estado === 'pendiente' || k.sinCocina ? '¿Qué quieres cambiar?' : 'La cocina ya empezó este pedido. El cambio le aparecerá en su pantalla.',
            botones: [
                { id: 'no', texto: 'Nada', variante: 'secondary', cancelar: true },
                { id: 'nota', texto: '📝 Observación', variante: 'secondary' },
                ...(r.esGranel ? [] : [{ id: 'cantidad', texto: '🔢 Cantidad', variante: 'primary', predeterminado: true }]),
                { id: 'quitar', texto: '🗑️ Quitar', variante: 'danger' }
            ]
        });
        if (res.id === 'quitar') return this.cuentas.modificar(comandaId, { [renglonId]: { cantidad: Number(this.cuentas.obtenerCuenta(k.cuentaId)?.cobrado?.[renglonId]) || 0 } });
        if (res.id === 'nota') {
            const nota = await this.ui.prompt('Observación para la cocina', r.nota, { titulo: r.nombre, maxLength: LIMITES.notaRenglon, textoAceptar: 'Guardar', requerido: false });
            return nota === null ? null : this.cuentas.modificar(comandaId, { [renglonId]: { nota } });
        }
        if (res.id === 'cantidad') {
            const texto = await this.ui.prompt('¿Cuántos en total?', String(r.cantidad), { titulo: r.nombre, maxLength: 3, textoAceptar: 'Guardar' });
            if (texto === null) return null;
            if (!/^\d+$/.test(texto.trim())) return { success: false, message: 'Escribe un número entero' };
            return this.cuentas.modificar(comandaId, { [renglonId]: { cantidad: Number(texto) } });
        }
        return null;
    }

    async _mover(c) {
        const mesas = this.app.restauranteManager.obtenerMesas().filter(m => m.id !== c.mesaId);
        if (mesas.length === 0) return { success: false, message: 'No hay otra mesa a donde pasarla' };
        const contenido = document.getElementById('cuentaContenido');
        const destino = await new Promise(resolver => {
            contenido.innerHTML = `<p class="section-desc">¿A qué mesa pasa?</p>
                <div class="mesas-grid">${mesas.map(m => {
                    const ocupada = this.cuentas.cuentasDeMesa(m.id).length > 0;
                    return `<button type="button" class="mesa-card ${ocupada ? 'is-ocupada' : ''}" data-destino="${esc(m.id)}"><strong class="mesa-nombre">${esc(m.nombre)}</strong><span class="mesa-estado">${ocupada ? 'Ocupada' : 'Libre'}</span></button>`;
                }).join('')}</div>
                <button type="button" class="btn btn-secondary mt-md" data-destino="">Regresar</button>`;
            contenido.querySelectorAll('[data-destino]').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); resolver(b.dataset.destino); }));
        });
        const mesa = destino && this.app.restauranteManager.obtenerMesa(destino);
        if (!mesa) return null;
        let r = await this.cuentas.cambiarMesa(c.id, mesa);
        if (r.ocupada) {
            const ok = await this.ui.confirmar(`${mesa.nombre} ya tiene una cuenta. ¿Juntar las dos en una sola?`, { titulo: 'Mesa ocupada', textoAceptar: 'Juntar cuentas' });
            if (!ok) return null;
            r = await this.cuentas.cambiarMesa(c.id, mesa, { unir: true });
        }
        if (r.success) { this.cuentaId = r.cuentaId || c.id; return { ...r, message: `Ahora está en ${mesa.nombre}` }; }
        return r;
    }

    async _cancelar(c) {
        const motivo = await this.ui.prompt(`Se cancela todo el pedido de ${etiquetaCuenta(c)} y se avisa a la cocina. ¿Por qué?`, '', {
            tipo: 'peligro', titulo: 'Cancelar cuenta', placeholder: 'Ej: el cliente se fue', maxLength: LIMITES.notaPedido, textoAceptar: 'Cancelar cuenta', textoCancelar: 'Regresar', requerido: false });
        return motivo === null ? null : this.cuentas.cancelarCuenta(c.id, motivo.trim());
    }
}

/** Opciones y observación de un renglón, como las lee la cocina */
export function detalleRenglon(r) {
    const partes = [...(r.opciones || []), ...(r.nota ? [r.nota] : [])];
    return partes.length ? `<div class="nota-renglon">📝 ${partes.map(esc).join(' · ')}</div>` : '';
}

export const horaDe = iso => new Date(iso).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' });
