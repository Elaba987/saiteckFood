// restauranteUI.js - Configuración › «Mesas, cocina y menú» y puestos de usuario

import { escaparHTML as esc } from './util.js';
import { LIMITES } from './limites.js';

/** Permisos de los puestos comunes; el administrador puede ajustarlos después */
export const PUESTOS = Object.freeze({
    mesero: ['mesas'],
    cocina: ['cocina'],
    cajero: ['dashboard', 'mesas', 'ventas', 'caja', 'clientes', 'pedidos_cancelar']
});

export class RestauranteUI {
    constructor(app) { this.app = app; }

    get datos() { return this.app.restauranteManager; }

    inicializar() {
        const $ = id => document.getElementById(id);
        const agregarMesas = () => this._hacer($('btnAgregarMesas'), async () => {
            const r = await this.datos.agregarMesas($('inputCantidadMesas').value);
            if (r.success) $('inputCantidadMesas').value = '';
            return r;
        }, 'Mesas agregadas');
        const agregarCategoria = () => this._hacer($('btnAgregarCategoria'), async () => {
            const r = await this.datos.agregarCategoria($('inputNuevaCategoria').value);
            if (r.success) $('inputNuevaCategoria').value = '';
            return r;
        }, 'Categoría agregada');
        $('btnAgregarMesas').addEventListener('click', agregarMesas);
        $('btnAgregarCategoria').addEventListener('click', agregarCategoria);
        $('inputCantidadMesas').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); agregarMesas(); } });
        $('inputNuevaCategoria').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); agregarCategoria(); } });
        $('chkUsarCocina').addEventListener('change', async e => {
            const r = await this.datos.guardarUsarCocina(e.target.checked);
            if (!r.success) { this.app.uiManager.advertencia(r.message); this.pintar(); }
        });
        $('listaMesasConfig').addEventListener('click', e => {
            const chip = e.target.closest('[data-mesa]');
            if (chip) this._editarMesa(chip.dataset.mesa);
        });
        $('listaCategoriasConfig').addEventListener('click', e => {
            const chip = e.target.closest('[data-categoria]');
            if (chip) this._quitarCategoria(chip.dataset.categoria);
        });
        $('puestosUsuario').addEventListener('click', e => {
            const permisos = PUESTOS[e.target.closest('[data-puesto]')?.dataset.puesto];
            if (!permisos) return;
            document.querySelectorAll('#listadoPermisos input[name="permisos"]').forEach(cb => { cb.checked = !cb.disabled && permisos.includes(cb.value); });
        });
    }

    async _hacer(boton, tarea, exito) {
        boton.disabled = true;
        try {
            const r = await tarea();
            if (r.success) this.app.uiManager.exito(exito);
            else if (!r.enProceso) this.app.uiManager.advertencia(r.message);
        } finally { boton.disabled = false; }
    }

    async _editarMesa(id) {
        const mesa = this.datos.obtenerMesa(id);
        if (!mesa) return;
        const ocupada = this.app.cuentasManager.cuentasDeMesa(id).length > 0;
        const r = await this.app.uiManager.dialogo({
            tipo: 'pregunta', titulo: mesa.nombre, mensaje: ocupada ? 'Tiene una cuenta abierta: solo puedes cambiarle el nombre.' : 'Cambia el nombre o quita la mesa.',
            campo: { valor: mesa.nombre, etiqueta: 'Nombre de la mesa', maxLength: LIMITES.nombreMesa },
            botones: [
                { id: 'no', texto: 'Cancelar', variante: 'secondary', cancelar: true },
                ...(ocupada ? [] : [{ id: 'quitar', texto: '🗑️ Quitar mesa', variante: 'danger' }]),
                { id: 'guardar', texto: 'Guardar', variante: 'primary', predeterminado: true }
            ]
        });
        if (r.id === 'no') return;
        const res = r.id === 'quitar' ? await this.datos.eliminarMesa(id) : await this.datos.renombrarMesa(id, r.valor);
        if (!res.success && !res.enProceso) this.app.uiManager.advertencia(res.message);
    }

    async _quitarCategoria(nombre) {
        if (!await this.app.uiManager.confirmar(`¿Quitar la categoría «${nombre}»?`, { titulo: 'Quitar categoría', textoAceptar: 'Quitar' })) return;
        const r = await this.datos.eliminarCategoria(nombre);
        if (!r.success && !r.enProceso) this.app.uiManager.advertencia(r.message);
    }

    pintar() {
        document.getElementById('seccionRestaurante').classList.toggle('hidden', !this.app.usuariosManager.esAdministrador());
        document.getElementById('chkUsarCocina').checked = this.datos.usarCocina;
        const mesas = this.datos.obtenerMesas();
        document.getElementById('listaMesasConfig').innerHTML = mesas.length
            ? mesas.map(m => `<button type="button" class="chip" data-mesa="${esc(m.id)}">${esc(m.nombre)} ✏️</button>`).join('')
            : '<span class="field-hint">Todavía no hay mesas. Si solo vendes para llevar, no las necesitas.</span>';
        document.getElementById('listaCategoriasConfig').innerHTML = this.datos.categorias
            .map(c => `<button type="button" class="chip" data-categoria="${esc(c)}" aria-label="Quitar ${esc(c)}">${esc(c)} ✕</button>`).join('');
    }
}
