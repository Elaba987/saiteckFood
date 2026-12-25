// catalogoUI.js - Menú visual con fotografías
//
// El mismo catálogo se usa al tomar un pedido y en «Realizar Venta». También abre
// el cuadro para elegir presentación, opciones, cantidad y observaciones.

import { escaparHTML as esc, sinAcentos, leerNumero, stockVisible } from './util.js';
import { ilustracionDe } from './restaurante.js';
import { precioDesde, conVariante } from './productos.js';

const PRIMEROS = 60;      // tarjetas que se dibujan de una vez; el resto con «Mostrar más»
const dinero = n => `$${Number(n || 0).toFixed(2)}`;

/** Marco de la foto; FotosManager.hidratar pone la imagen cuando la tiene */
export function marcoFoto(producto, clase = '') {
    return `<span class="foto-producto ${clase}" data-foto="${esc(producto.id)}" aria-hidden="true">${ilustracionDe(producto)}</span>`;
}

/**
 * Cuánto se puede vender de un producto.
 * @returns {{agotado: boolean, motivo?: string, quedan: number|null}} quedan = null: sin límite
 */
export function disponibilidad(producto, { comprometidos, obtenerProducto, permiteSin }) {
    if (producto.disponible === false) return { agotado: true, motivo: 'Agotado', quedan: 0 };
    const libre = p => stockVisible(p) - (comprometidos.get(p.id) || 0);
    const topes = [];
    if (!producto.sinInventario) topes.push(libre(producto));
    for (const r of producto.receta || []) {
        const insumo = obtenerProducto(r.productoId);
        if (insumo && r.cantidad > 0) topes.push(Math.floor(libre(insumo) / r.cantidad + 1e-9));
    }
    if (topes.length === 0) return { agotado: false, quedan: null };
    const quedan = Math.max(0, Math.min(...topes));
    return { agotado: quedan <= 0 && !permiteSin, motivo: 'Sin existencias', quedan };
}

export class Catalogo {
    /**
     * @param {HTMLElement} contenedor
     * @param {{ app, alElegir: (producto) => void, conBuscador?: boolean, cantidadDe?: (id) => number }} cfg
     */
    constructor(contenedor, { app, alElegir, conBuscador = false, cantidadDe = () => 0 }) {
        this.el = contenedor;
        this.app = app;
        this.alElegir = alElegir;
        this.cantidadDe = cantidadDe;
        this.categoria = '';
        this.texto = '';
        this.visibles = PRIMEROS;
        contenedor.classList.add('catalogo');
        contenedor.innerHTML = `
            ${conBuscador ? '<div class="form-group"><input type="text" class="catalogo-buscar" placeholder="Buscar en el menú…" aria-label="Buscar en el menú" autocomplete="off"></div>' : ''}
            <div class="chips catalogo-categorias" role="group" aria-label="Categorías"></div>
            <div class="catalogo-rejilla"></div>`;
        contenedor.querySelector('.catalogo-buscar')?.addEventListener('input', e => {
            this.texto = e.target.value; this.visibles = PRIMEROS; this.pintar();
        });
        contenedor.addEventListener('click', e => {
            const chip = e.target.closest('[data-categoria]');
            if (chip) { this.categoria = chip.dataset.categoria; this.visibles = PRIMEROS; this.pintar(); return; }
            if (e.target.closest('[data-ver-mas]')) { this.visibles += PRIMEROS; this.pintar(); return; }
            const tarjeta = e.target.closest('[data-producto]');
            const producto = tarjeta && this.app.productosManager.obtenerPorId(tarjeta.dataset.producto);
            if (!producto) return;
            const d = this.app.disponibilidadDe(producto);
            if (d.agotado) { this.app.uiManager.advertencia(`${producto.nombre}: ${d.motivo.toLowerCase()}`); return; }
            this.alElegir(producto);
        });
    }

    reiniciar() {
        this.categoria = ''; this.texto = ''; this.visibles = PRIMEROS;
        const campo = this.el.querySelector('.catalogo-buscar');
        if (campo) campo.value = '';
        this.pintar();
    }

    pintar() {
        const menu = this.app.productosManager.obtenerMenu();
        const categorias = this.app.restauranteManager.obtenerCategorias(menu).filter(c => menu.some(p => p.categoria === c));
        if (this.categoria && !categorias.includes(this.categoria)) this.categoria = '';
        this.el.querySelector('.catalogo-categorias').innerHTML = categorias.length === 0 ? '' :
            [['', 'Todo'], ...categorias.map(c => [c, c])].map(([valor, texto]) =>
                `<button type="button" class="chip ${this.categoria === valor ? 'is-activo' : ''}" data-categoria="${esc(valor)}" aria-pressed="${this.categoria === valor}">${esc(texto)}</button>`).join('');

        const palabras = sinAcentos(this.texto).split(/\s+/).filter(Boolean);
        const orden = new Map(categorias.map((c, i) => [c, i]));
        const lista = menu
            .filter(p => (!this.categoria || p.categoria === this.categoria)
                && palabras.every(w => sinAcentos(`${p.nombre} ${p.categoria || ''}`).includes(w)))
            .sort((a, b) => (orden.get(a.categoria) ?? 99) - (orden.get(b.categoria) ?? 99) || String(a.nombre).localeCompare(String(b.nombre), 'es'));

        const rejilla = this.el.querySelector('.catalogo-rejilla');
        if (lista.length === 0) {
            rejilla.innerHTML = `<div class="empty-state">${menu.length === 0
                ? 'Tu menú está vacío. Agrega tus platillos en Productos.' : 'No hay productos que coincidan.'}</div>`;
            return;
        }
        rejilla.innerHTML = lista.slice(0, this.visibles).map(p => this._tarjeta(p)).join('')
            + (lista.length > this.visibles ? `<button type="button" class="btn btn-secondary catalogo-mas" data-ver-mas>Mostrar más (${lista.length - this.visibles})</button>` : '');
        this.app.fotosManager.hidratar(rejilla);
    }

    _tarjeta(p) {
        const d = this.app.disponibilidadDe(p);
        const n = this.cantidadDe(p.id);
        const precio = `${p.variantes?.length ? 'desde ' : ''}${dinero(precioDesde(p))}${p.esGranel ? '/kg' : ''}`;
        const quedan = !d.agotado && d.quedan !== null && d.quedan > 0 && d.quedan <= 5 && !p.esGranel ? `Quedan ${d.quedan}` : '';
        return `
            <button type="button" class="tarjeta-producto ${d.agotado ? 'is-agotado' : ''}" data-producto="${esc(p.id)}"
                    ${p.descripcion ? `title="${esc(p.descripcion)}"` : ''} aria-label="${esc(p.nombre)}, ${precio}${d.agotado ? `, ${d.motivo}` : ''}">
                ${marcoFoto(p)}
                ${n > 0 ? `<span class="tarjeta-cantidad">${n}</span>` : ''}
                ${d.agotado ? `<span class="tarjeta-aviso badge badge-danger">${d.motivo}</span>` : quedan ? `<span class="tarjeta-aviso badge badge-warning">${quedan}</span>` : ''}
                <span class="tarjeta-nombre">${esc(p.nombre)}</span>
                ${p.descripcion ? `<span class="tarjeta-descripcion">${esc(p.descripcion)}</span>` : ''}
                <span class="tarjeta-precio">${precio}</span>
            </button>`;
    }
}

/** ¿Hay algo que preguntar antes de agregarlo? */
export const necesitaEleccion = p => !!(p.variantes?.length || p.opciones?.length || p.esGranel);

/** Cuadro de presentación, opciones, cantidad y observaciones */
export class CuadroElegir {
    constructor(app) {
        this.app = app;
        this.form = document.getElementById('formElegir');
        this.form.addEventListener('submit', e => { e.preventDefault(); this._aceptar(); });
        this.form.addEventListener('change', () => this._precio());
        this.form.addEventListener('input', () => this._precio());
        this.form.addEventListener('click', e => {
            const paso = e.target.closest('[data-paso]');
            if (!paso) return;
            const campo = this.form.elements.cantidad;
            campo.value = Math.min(999, Math.max(1, (Math.floor(leerNumero(campo.value)) || 1) + Number(paso.dataset.paso)));
            this._precio();
        });
    }

    /**
     * @param {object} producto
     * @param {(eleccion: {variante, cantidad, gramos, opciones, nota}) => boolean|void} alAceptar  false = no cerrar
     * @param {{ conNota?: boolean, inicial?: object, textoAceptar?: string }} [opciones]
     */
    abrir(producto, alAceptar, { conNota = true, inicial = {}, textoAceptar = 'Agregar' } = {}) {
        this.producto = producto;
        this.alAceptar = alAceptar;
        document.getElementById('elegirTitulo').textContent = producto.nombre;
        const elegida = inicial.variante || producto.variantes?.[0]?.nombre;
        const marcadas = inicial.opciones || [];
        this.form.innerHTML = `
            ${producto.descripcion ? `<p class="section-desc">${esc(producto.descripcion)}</p>` : ''}
            ${producto.variantes?.length ? `
                <fieldset class="grupo-elegir"><legend>Presentación</legend><div class="opciones-elegir">
                    ${producto.variantes.map((v, i) => `
                        <label class="opcion-elegir"><input type="radio" name="variante" value="${i}" ${v.nombre === elegida ? 'checked' : ''}>
                        <span>${esc(v.nombre)} <strong>${dinero(v.precio)}</strong></span></label>`).join('')}
                </div></fieldset>` : ''}
            ${conNota && producto.opciones?.length ? `
                <fieldset class="grupo-elegir"><legend>¿Cómo lo quiere?</legend><div class="opciones-elegir">
                    ${producto.opciones.map((o, i) => `
                        <label class="opcion-elegir"><input type="checkbox" name="opcion" value="${i}" ${marcadas.includes(o) ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}
                </div></fieldset>` : ''}
            ${producto.esGranel ? `
                <div class="form-group"><label for="elegirGramos">Gramos (${dinero(producto.precioVenta)}/kg)</label>
                <input type="number" id="elegirGramos" data-campo="granelGramos" name="gramos" min="1" step="1" inputmode="numeric" value="${esc(inicial.gramos || '')}" placeholder="Ej: 250" required></div>` : `
                <div class="form-group"><label for="elegirCantidad">Cantidad</label>
                <div class="qty-control">
                    <button type="button" class="btn-cantidad" data-paso="-1" aria-label="Menos">−</button>
                    <input type="number" id="elegirCantidad" data-campo="cantidadVenta" name="cantidad" class="input-cantidad" min="1" max="999" step="1" inputmode="numeric" value="${esc(inicial.cantidad || 1)}">
                    <button type="button" class="btn-cantidad" data-paso="1" aria-label="Más">+</button>
                </div></div>`}
            ${conNota ? `
                <div class="form-group"><label for="elegirNota">Observaciones (opcional)</label>
                <input type="text" id="elegirNota" data-campo="notaRenglon" name="nota" value="${esc(inicial.nota || '')}" placeholder="Ej: sin cebolla, salsa aparte"></div>` : ''}
            <button type="submit" class="btn btn-primary btn-block">${esc(textoAceptar)} · <span data-importe></span></button>`;
        this._precio();
        this.app.abrirModal('modalElegir');
        this.form.elements.gramos?.focus();
    }

    _eleccion() {
        const f = this.form;
        const p = this.producto;
        const radio = f.querySelector('input[name="variante"]:checked');
        return {
            variante: radio ? p.variantes[Number(radio.value)].nombre : null,
            opciones: [...f.querySelectorAll('input[name="opcion"]:checked')].map(o => p.opciones[Number(o.value)]),
            cantidad: p.esGranel ? 1 : Math.floor(leerNumero(f.elements.cantidad?.value)),
            gramos: p.esGranel ? leerNumero(f.elements.gramos?.value) : null,
            nota: f.elements.nota?.value.trim() || ''
        };
    }

    _precio() {
        const e = this._eleccion();
        const precio = Number(conVariante(this.producto, e.variante).precioVenta) || 0;
        const importe = this.producto.esGranel ? precio * (e.gramos || 0) / 1000 : precio * (e.cantidad || 0);
        const el = this.form.querySelector('[data-importe]');
        if (el) el.textContent = dinero(importe);
    }

    _aceptar() {
        const e = this._eleccion();
        if (this.producto.esGranel ? !(e.gramos > 0) : !(e.cantidad >= 1 && e.cantidad <= 999)) {
            this.app.uiManager.advertencia(this.producto.esGranel ? 'Escribe los gramos' : 'La cantidad debe ir de 1 a 999');
            return;
        }
        if (this.alAceptar(e) !== false) this.app.cerrarModal('modalElegir');
    }
}

/** Lista para marcar en un toque lo que se acabó (sin eliminarlo) */
export class AgotadosUI {
    constructor(app) {
        this.app = app;
        this.lista = document.getElementById('listaAgotados');
        document.getElementById('buscarAgotados').addEventListener('input', () => this.pintar());
        this.lista.addEventListener('click', async e => {
            const btn = e.target.closest('[data-disponible]');
            if (!btn) return;
            btn.disabled = true;
            const r = await this.app.productosManager.cambiarDisponibilidad(btn.dataset.id, btn.dataset.disponible === 'si');
            if (!r.success) this.app.uiManager.error(r.message);
            this.pintar();
        });
    }

    abrir() {
        document.getElementById('buscarAgotados').value = '';
        this.pintar();
        this.app.abrirModal('modalAgotados');
    }

    pintar() {
        const q = sinAcentos(document.getElementById('buscarAgotados').value);
        const lista = this.app.productosManager.obtenerMenu()
            .filter(p => sinAcentos(p.nombre).includes(q))
            .sort((a, b) => (a.disponible === false ? 0 : 1) - (b.disponible === false ? 0 : 1) || String(a.nombre).localeCompare(String(b.nombre), 'es'))
            .slice(0, 100);
        this.lista.innerHTML = lista.length === 0 ? '<div class="empty-state">No hay productos que coincidan.</div>' : lista.map(p => {
            const agotado = p.disponible === false;
            return `<div class="fila-agotado">${marcoFoto(p, 'is-chica')}<strong>${esc(p.nombre)}</strong>
                <button type="button" class="btn btn-sm ${agotado ? 'btn-success' : 'btn-secondary'}" data-id="${esc(p.id)}" data-disponible="${agotado ? 'si' : 'no'}">
                    ${agotado ? '✅ Ya hay' : '🚫 Se acabó'}</button></div>`;
        }).join('');
        this.app.fotosManager.hidratar(this.lista);
    }
}
