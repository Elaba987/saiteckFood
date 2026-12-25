// camposMenuUI.js - Campos de restaurante en los formularios de producto
//
// Los mismos campos sirven para registrar y para editar. A la vista queda lo de
// siempre (foto, categoría y si se cuentan existencias); lo demás está en «Más
// opciones» para que dar de alta un platillo siga siendo cosa de segundos.

import { escaparHTML as esc, leerNumero } from './util.js';
import { prepararFoto } from './fotos.js';
import { ilustracionDe } from './restaurante.js';
import { precioDesde } from './productos.js';
import { LIMITES } from './limites.js';

export class CamposMenu {
    /**
     * @param {HTMLElement} contenedor
     * @param {{ app, ids: {categoria, descripcion, precioVenta, granel, stock, grupoPrecio, grupoStock, grupoMinimo}, alta?: boolean }} cfg
     */
    constructor(contenedor, { app, ids, alta = false }) {
        this.el = contenedor; this.app = app; this.ids = ids; this.alta = alta;
        const n = alta ? 'Alta' : 'Edicion';
        contenedor.innerHTML = `
            <div class="foto-editor">
                <span class="foto-producto foto-previa" data-previa aria-live="polite"></span>
                <div>
                    <div class="btn-row">
                        <label class="btn btn-secondary btn-sm" for="foto${n}"><span data-texto-foto>📷 Agregar foto</span></label>
                        <button type="button" class="btn btn-danger btn-sm hidden" data-quitar-foto>🗑️ Quitar foto</button>
                    </div>
                    <input type="file" id="foto${n}" accept="image/*" class="visually-hidden">
                    <small class="field-hint">Con foto es más fácil encontrarlo. Se reduce sola para que cargue rápido.</small>
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label for="${ids.categoria}">Categoría</label>
                    <input type="text" id="${ids.categoria}" list="lista${n}" placeholder="Ej: Bebidas" autocomplete="off">
                    <datalist id="lista${n}"></datalist>
                </div>
                <div class="form-group">
                    <label for="${ids.descripcion}">Descripción (opcional)</label>
                    <input type="text" id="${ids.descripcion}" placeholder="Ej: con arroz, frijoles y tortillas">
                </div>
            </div>
            <label class="check-label" for="existencias${n}">
                <input type="checkbox" id="existencias${n}" data-campo-menu="existencias"> 📦 Contar existencias (refrescos, postres, ingredientes)
            </label>
            <small class="field-hint">Déjalo apagado en los platillos que preparas al momento.</small>
            <details class="mas-opciones">
                <summary>Más opciones: tamaños, ingredientes, cocina…</summary>
                <div class="bloque-menu form-group">
                    <strong>Tamaños o presentaciones</strong>
                    <small class="field-hint">Cada una con su precio, por ejemplo Chico, Mediano y Grande.</small>
                    <div data-variantes></div>
                    <button type="button" class="btn btn-secondary btn-sm" data-agregar="variante">➕ Agregar presentación</button>
                </div>
                <div class="bloque-menu form-group">
                    <strong><label for="opciones${n}">Opciones que pide el cliente</label></strong>
                    <input type="text" id="opciones${n}" data-campo-menu="opciones" maxlength="600" placeholder="Separadas por coma: sin cebolla, con todo, término medio">
                </div>
                <div class="bloque-menu form-group">
                    <label class="check-label"><input type="checkbox" data-campo-menu="cocina" checked> 👨‍🍳 Se prepara en cocina</label>
                    <label class="check-label"><input type="checkbox" data-campo-menu="disponible" checked> ✅ Disponible hoy</label>
                    <label class="check-label"><input type="checkbox" data-campo-menu="esInsumo"> 🧂 Es un ingrediente (no aparece en el menú)</label>
                </div>
                <div class="bloque-menu form-group">
                    <strong>Receta (opcional)</strong>
                    <small class="field-hint">Al cobrar, estos ingredientes se descuentan solos. Primero regístralos como ingrediente.</small>
                    <div data-receta></div>
                    <button type="button" class="btn btn-secondary btn-sm" data-agregar="receta">➕ Agregar ingrediente</button>
                </div>
            </details>`;

        contenedor.querySelector('input[type="file"]').addEventListener('change', e => this._elegirFoto(e.target));
        contenedor.addEventListener('click', e => {
            if (e.target.closest('[data-quitar-foto]')) { this._foto = null; this._pintarFoto(); return; }
            const agregar = e.target.closest('[data-agregar]')?.dataset.agregar;
            if (agregar === 'variante') { this._filaVariante(); this._ajustar(); this._ultima('[data-variantes] [data-campo="varianteNombre"]')?.focus(); }
            if (agregar === 'receta') this._filaReceta();
            const quitar = e.target.closest('[data-quitar-fila]');
            if (quitar) { quitar.closest('.fila-menu').remove(); this._ajustar(); }
        });
        contenedor.addEventListener('change', e => {
            if (e.target.dataset.campoMenu === 'esInsumo' && e.target.checked) this._campo('existencias').checked = true;
            if (e.target.closest('[data-receta]')) this._unidades();
            this._ajustar();
        });
        document.getElementById(ids.granel)?.addEventListener('change', e => {
            if (e.target.checked && this.alta) this._campo('existencias').checked = true;
            this._ajustar();
        });
        this.cargar(null);
    }

    _campo(nombre) { return this.el.querySelector(`[data-campo-menu="${nombre}"]`); }
    _ultima(selector) { return [...this.el.querySelectorAll(selector)].pop(); }
    _valor(id) { return document.getElementById(id); }

    /** Llena los campos con un producto (null = formulario limpio) */
    cargar(producto) {
        this.producto = producto;
        this._foto = undefined;       // undefined = sin cambio, null = quitar, texto = foto nueva
        const menu = this.app.productosManager.obtenerMenu();
        this.el.querySelector('datalist').innerHTML = this.app.restauranteManager.obtenerCategorias(menu).map(c => `<option value="${esc(c)}">`).join('');
        this._valor(this.ids.categoria).value = producto?.categoria || '';
        this._valor(this.ids.descripcion).value = producto?.descripcion || '';
        this._campo('existencias').checked = producto ? !producto.sinInventario : false;
        this._campo('opciones').value = (producto?.opciones || []).join(', ');
        this._campo('cocina').checked = producto?.cocina !== false;
        this._campo('disponible').checked = producto?.disponible !== false;
        this._campo('esInsumo').checked = producto?.esInsumo === true;
        this.el.querySelector('[data-variantes]').innerHTML = '';
        this.el.querySelector('[data-receta]').innerHTML = '';
        (producto?.variantes || []).forEach(v => this._filaVariante(v));
        (producto?.receta || []).forEach(r => this._filaReceta(r));
        this.el.querySelector('details').open = !!(producto && (producto.variantes?.length || producto.receta?.length));
        this._pintarFoto();
        this._ajustar();
    }

    _filaVariante(v = { nombre: '', precio: '' }) {
        this.el.querySelector('[data-variantes]').insertAdjacentHTML('beforeend', `
            <div class="fila-menu form-group">
                <input type="text" data-campo="varianteNombre" maxlength="${LIMITES.opcion}" value="${esc(v.nombre)}" placeholder="Ej: Grande" aria-label="Nombre de la presentación">
                <input type="number" data-campo="variantePrecio" min="0" step="0.01" inputmode="decimal" value="${esc(v.precio)}" placeholder="Precio" aria-label="Precio de la presentación">
                <button type="button" class="btn btn-danger btn-sm" data-quitar-fila aria-label="Quitar">✕</button>
            </div>`);
    }

    _filaReceta(r = { productoId: '', cantidad: '' }) {
        const insumos = this.app.productosManager.obtenerTodos()
            .filter(p => p.id !== this.producto?.id && (p.esInsumo || p.id === r.productoId))
            .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
        if (insumos.length === 0) { this.app.uiManager.info('Primero registra tus ingredientes: un producto con «Es un ingrediente» marcado.'); return; }
        this.el.querySelector('[data-receta]').insertAdjacentHTML('beforeend', `
            <div class="fila-menu form-group">
                <select data-campo="recetaProducto" aria-label="Ingrediente"><option value="">Elige…</option>
                    ${insumos.map(p => `<option value="${esc(p.id)}" data-granel="${p.esGranel ? 1 : 0}" ${p.id === r.productoId ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select>
                <input type="number" data-campo="recetaCantidad" min="0" step="0.001" inputmode="decimal" value="${esc(r.cantidad)}" placeholder="Cantidad" aria-label="Cuánto lleva">
                <span class="unidad-receta"></span>
                <button type="button" class="btn btn-danger btn-sm" data-quitar-fila aria-label="Quitar">✕</button>
            </div>`);
        this._unidades();
    }

    _unidades() {
        this.el.querySelectorAll('[data-receta] .fila-menu').forEach(f => {
            const op = f.querySelector('select').selectedOptions[0];
            f.querySelector('.unidad-receta').textContent = !op?.value ? '' : op.dataset.granel === '1' ? 'kg' : 'pza';
        });
    }

    /** Muestra solo lo que aplica: el precio único sobra si hay presentaciones */
    _ajustar() {
        const granel = this._valor(this.ids.granel)?.checked;
        const conVariantes = !!this.el.querySelector('[data-variantes] .fila-menu');
        const insumo = this._campo('esInsumo').checked;
        const existencias = this._campo('existencias').checked;
        const ocultar = (id, oculto) => this._valor(id)?.classList.toggle('hidden', oculto);
        ocultar(this.ids.grupoPrecio, conVariantes || insumo);
        this._valor(this.ids.precioVenta).required = !(conVariantes || insumo);
        ocultar(this.ids.grupoStock, !existencias);
        ocultar(this.ids.grupoMinimo, !existencias);
        this._valor(this.ids.stock).required = !this.alta && existencias;
        this.el.querySelector('[data-variantes]').parentElement.classList.toggle('hidden', !!granel || insumo);
    }

    /**
     * Valores para ProductosManager. Lanza un mensaje legible si algo no cuadra.
     * Devuelve también precioVenta cuando lo fijan las presentaciones.
     */
    leer() {
        const filas = selector => [...this.el.querySelectorAll(`${selector} .fila-menu`)];
        const insumo = this._campo('esInsumo').checked;
        const granel = this._valor(this.ids.granel)?.checked;
        const variantes = granel || insumo ? [] : filas('[data-variantes]').map(f => ({
            nombre: f.querySelector('[data-campo="varianteNombre"]').value,
            precio: f.querySelector('[data-campo="variantePrecio"]').value
        })).filter(v => v.nombre.trim() || v.precio);
        const receta = filas('[data-receta]').map(f => {
            const op = f.querySelector('select').selectedOptions[0];
            const cantidad = leerNumero(f.querySelector('[data-campo="recetaCantidad"]').value);
            if (op?.value && op.dataset.granel !== '1' && !Number.isInteger(cantidad)) {
                throw new Error(`«${op.textContent}» se cuenta por pieza: escribe un número entero, o regístralo a granel para usar kilos`);
            }
            return { productoId: op?.value || '', cantidad };
        }).filter(r => r.productoId || r.cantidad);
        const existencias = this._campo('existencias').checked;
        const datos = {
            categoria:     this._valor(this.ids.categoria).value,
            descripcion:   this._valor(this.ids.descripcion).value,
            opciones:      this._campo('opciones').value.split(',').map(o => o.trim()).filter(Boolean),
            cocina:        this._campo('cocina').checked,
            disponible:    this._campo('disponible').checked,
            esInsumo:      insumo,
            sinInventario: !existencias,
            variantes, receta
        };
        if (variantes.length) datos.precioVenta = precioDesde({ variantes });
        else if (insumo && !this._valor(this.ids.precioVenta).value) datos.precioVenta = 0;
        return datos;
    }

    // ─── FOTO ────────────────────────────────────────────────────────────

    async _elegirFoto(campo) {
        const archivo = campo.files?.[0];
        campo.value = '';
        if (!archivo) return;
        try {
            this._foto = await prepararFoto(archivo);
            this._pintarFoto();
        } catch (error) {
            this.app.uiManager.advertencia(error.message);
        }
    }

    async _pintarFoto() {
        const previa = this.el.querySelector('[data-previa]');
        const producto = this.producto;
        const datos = this._foto !== undefined ? this._foto : await this.app.fotosManager.obtener(producto);
        if (producto !== this.producto) return;      // se abrió otro mientras cargaba
        if (datos) {
            const img = document.createElement('img');
            img.alt = 'Vista previa de la foto'; img.src = datos;
            previa.replaceChildren(img);
        } else {
            previa.textContent = ilustracionDe(producto || { categoria: this._valor(this.ids.categoria).value });
        }
        previa.classList.toggle('con-foto', !!datos);
        this.el.querySelector('[data-texto-foto]').textContent = datos ? '📷 Cambiar foto' : '📷 Agregar foto';
        this.el.querySelector('[data-quitar-foto]').classList.toggle('hidden', !datos);
    }

    /** Guarda la foto elegida (si cambió) en el producto ya guardado */
    async guardarFoto(productoId, nombre) {
        const foto = this._foto;
        if (foto === undefined || (foto === null && !this.producto?.fotoV)) return { success: true };
        return foto ? this.app.fotosManager.guardar(productoId, foto, nombre) : this.app.fotosManager.eliminar(productoId, nombre);
    }
}
