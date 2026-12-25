// dividirUI.js - Dividir una cuenta: por productos, en partes iguales o con abonos
//
//   Por productos   se cobra una parte como una venta normal (con su ticket) y lo
//                   demás sigue en la cuenta.
//   Partes iguales  y «Otro monto» anotan pagos en la cuenta. Cuando cubren el
//                   total, se genera UNA venta con todos los pagos y la mesa queda libre.

import { escaparHTML as esc, nombreMetodoPago, redondearMoneda } from './util.js';
import { dividirEnPartes, etiquetaCuenta, importeRenglon } from './cuentas.js';
import { detalleRenglon } from './mesasUI.js';

const dinero = n => `$${Number(n || 0).toFixed(2)}`;
const METODOS = [['efectivo', '💵 Efectivo'], ['tarjeta', '💳 Tarjeta'], ['transferencia', '📲 Transferencia']];

export class DividirUI {
    constructor(app) { this.app = app; this.cuentaId = null; }

    get cuentas() { return this.app.cuentasManager; }

    inicializar() {
        this.el = document.getElementById('dividirContenido');
        this.el.addEventListener('click', e => this._clic(e));
    }

    abrir(cuentaId) {
        this.cuentaId = cuentaId;
        this.personas = 2;
        this.eleccion = {};
        this.modo = (this.cuentas.obtenerCuenta(cuentaId)?.pagos || []).length ? 'monto' : 'productos';
        this.app.cerrarModal('modalCuenta');
        this.app.abrirModal('modalDividir');
        this.pintar();
    }

    refrescar() {
        if (document.getElementById('modalDividir').classList.contains('hidden') || this._ocupado) return;
        // No borrar lo que el cajero está escribiendo
        if (this.el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
        this.pintar();
    }

    pintar() {
        const c = this.cuentas.obtenerCuenta(this.cuentaId);
        if (!c) { this.app.cerrarModal('modalDividir'); return; }
        const { total, pagado, falta } = this.cuentas.totales(c.id);
        const pagos = c.pagos || [];
        if (pagos.length && this.modo === 'productos') this.modo = 'monto';
        const modos = [['productos', '🍽️ Por productos'], ['partes', '👥 Partes iguales'], ['monto', '✍️ Otro monto']];
        document.getElementById('dividirTitulo').textContent = `Dividir · ${etiquetaCuenta(c)}`;
        this.el.innerHTML = `
            <div class="cuenta-total"><span>Total</span><strong>${dinero(total)}</strong>
                ${pagos.length ? `<span>Pagado</span><strong>${dinero(pagado)}</strong><span>Falta</span><strong>${dinero(falta)}</strong>` : ''}</div>
            ${pagos.length ? `<div class="lista-pagos">${pagos.map(p => `
                <div class="renglon-cuenta"><span>✓ ${esc(nombreMetodoPago(p.metodo))} ${dinero(p.monto)}${p.cambio > 0 ? ` · cambio ${dinero(p.cambio)}` : ''}</span>
                ${this.app.usuariosManager.tienePermiso('pedidos_cancelar') ? `<button type="button" class="btn btn-secondary btn-sm" data-quitar-pago="${esc(p.id)}">Quitar</button>` : ''}</div>`).join('')}</div>` : ''}
            ${falta <= 0 && pagos.length ? `
                <p class="section-desc">La cuenta ya está pagada completa.</p>
                <button type="button" class="btn btn-primary btn-block" data-terminar>✅ Cerrar la cuenta</button>` : `
            <div class="chips" role="tablist">${modos.map(([id, texto]) => `
                <button type="button" role="tab" class="chip ${this.modo === id ? 'is-activo' : ''}" aria-selected="${this.modo === id}" data-modo="${id}"
                    ${id === 'productos' && pagos.length ? 'disabled title="Esta cuenta ya tiene pagos: termina de cobrarla con montos"' : ''}>${texto}</button>`).join('')}</div>
            ${this[`_${this.modo}`](c, falta)}`}`;
    }

    _productos() {
        const lista = this.cuentas.porCobrar(this.cuentaId);
        const elegido = lista.reduce((s, r) => s + importeRenglon(r, Math.min(r.restante, this.eleccion[r.id] || 0)), 0);
        return `
            <p class="section-desc">Elige lo que paga esta persona. Lo demás se queda en la cuenta.</p>
            ${lista.map(r => {
                const n = Math.min(r.restante, this.eleccion[r.id] || 0);
                return `<div class="renglon-cuenta" data-renglon="${esc(r.id)}">
                    <div><strong>${esc(r.nombre)}</strong>${detalleRenglon(r)}<small class="field-hint">${dinero(importeRenglon(r, 1))} c/u</small></div>
                    <div class="qty-control"><button type="button" class="btn-cantidad" data-paso="-1" aria-label="Uno menos de ${esc(r.nombre)}">−</button>
                    <strong class="qty-value">${n} de ${r.restante}</strong>
                    <button type="button" class="btn-cantidad" data-paso="1" aria-label="Uno más de ${esc(r.nombre)}">+</button></div></div>`;
            }).join('')}
            <button type="button" class="btn btn-primary btn-block" data-cobrar-parte ${elegido > 0 ? '' : 'disabled'}>💰 Cobrar esta parte · ${dinero(elegido)}</button>`;
    }

    _partes(c, falta) {
        const partes = dividirEnPartes(falta, this.personas);
        return `
            <div class="form-group"><label>¿Entre cuántos${(c.pagos || []).length ? ' falta pagar' : ''}?</label>
                <div class="qty-control"><button type="button" class="btn-cantidad" data-personas="-1" aria-label="Una persona menos">−</button>
                <strong class="qty-value">${this.personas}</strong>
                <button type="button" class="btn-cantidad" data-personas="1" aria-label="Una persona más">+</button></div></div>
            <p class="monto-parte">Cada quien paga <strong>${dinero(partes[0])}</strong></p>
            <p class="section-desc">Cobra a la primera persona y toca cómo pagó. Repite con las demás.</p>
            <div class="pago-btns-row">${METODOS.map(([id, texto]) => `<button type="button" class="btn ${id === 'efectivo' ? 'btn-primary' : 'btn-secondary'}" data-pagar-parte="${id}">${texto}</button>`).join('')}</div>`;
    }

    _monto(c, falta) {
        return `
            <div class="form-row">
                <div class="form-group"><label for="pagoParcialMonto">¿Cuánto paga?</label>
                    <input type="number" id="pagoParcialMonto" min="0.01" step="0.01" inputmode="decimal" placeholder="${falta.toFixed(2)}"></div>
                <div class="form-group"><label for="pagoParcialRecibido">Recibido en efectivo (opcional)</label>
                    <input type="number" id="pagoParcialRecibido" min="0" step="0.01" inputmode="decimal" placeholder="Para calcular el cambio"></div>
            </div>
            <div class="pago-btns-row">${METODOS.map(([id, texto]) => `<button type="button" class="btn ${id === 'efectivo' ? 'btn-primary' : 'btn-secondary'}" data-pagar-monto="${id}">${texto}</button>`).join('')}</div>`;
    }

    async _clic(e) {
        const btn = e.target.closest('button');
        if (!btn || this._ocupado) return;
        const d = btn.dataset;
        if (d.modo) { this.modo = d.modo; this.pintar(); return; }
        if (d.personas) { this.personas = Math.min(50, Math.max(1, this.personas + Number(d.personas))); this.pintar(); return; }
        if (d.paso) {
            const id = btn.closest('[data-renglon]').dataset.renglon;
            const r = this.cuentas.porCobrar(this.cuentaId).find(x => x.id === id);
            if (r) this.eleccion[id] = Math.min(r.restante, Math.max(0, (this.eleccion[id] || 0) + Number(d.paso)));
            this.pintar();
            return;
        }
        if (d.cobrarParte !== undefined) { this.app.cobrarCuenta(this.cuentaId, { ...this.eleccion }); return; }
        if (d.terminar !== undefined) { await this._conCandado(() => this._terminar()); return; }
        if (d.quitarPago) {
            await this._conCandado(async () => {
                const r = await this.cuentas.quitarPago(this.cuentaId, d.quitarPago);
                if (!r.success) this.app.uiManager.advertencia(r.message);
            });
            return;
        }
        if (d.pagarParte) {
            const { falta } = this.cuentas.totales(this.cuentaId);
            await this._conCandado(async () => {
                if (await this._pagar(d.pagarParte, dividirEnPartes(falta, this.personas)[0], null)) this.personas = Math.max(1, this.personas - 1);
            });
            return;
        }
        if (d.pagarMonto) {
            const monto = document.getElementById('pagoParcialMonto').value;
            const recibido = document.getElementById('pagoParcialRecibido').value;
            const { falta } = this.cuentas.totales(this.cuentaId);
            await this._conCandado(() => this._pagar(d.pagarMonto, monto || falta, recibido));
        }
    }

    async _conCandado(fn) {
        this._ocupado = true;
        this.el.querySelectorAll('button').forEach(b => { b.disabled = true; });
        try { await fn(); } finally { this._ocupado = false; this.pintar(); }
    }

    async _pagar(metodo, monto, recibido) {
        if (!this.app._cajaPermiteCobrar()) return false;
        const r = await this.cuentas.registrarPago(this.cuentaId, {
            metodo, monto, recibido, turnoId: this.app.cajaManager.turnoAbiertoActual()?.id ?? null
        });
        if (!r.success) { this.app.uiManager.advertencia(r.message); return false; }
        const cambio = r.pago?.cambio > 0 ? ` · Cambio ${dinero(r.pago.cambio)}` : '';
        this.app.uiManager.exito(`Pago de ${dinero(r.pago?.monto)} anotado${cambio}`, { duracion: cambio ? 9000 : 4000 });
        await this._esperarPagos(r.pago?.id);
        if (r.falta === 0) await this._terminar();
        return true;
    }

    /** La escucha tarda un instante en traer el pago que se acaba de guardar */
    async _esperarPagos(pagoId) {
        for (let i = 0; i < 40 && pagoId; i++) {
            const c = this.cuentas.obtenerCuenta(this.cuentaId);
            if (!c || c.pagos?.some(p => p.id === pagoId)) return;
            await new Promise(r => setTimeout(r, 100));
        }
    }

    /** Todos los pagos cubren el total: una sola venta con su desglose */
    async _terminar() {
        const c = this.cuentas.obtenerCuenta(this.cuentaId);
        if (!c) return;
        const suma = redondearMoneda((c.pagos || []).reduce((s, p) => s + p.monto, 0));
        const ok = await this.app.cobrarCuenta(this.cuentaId, null);
        if (!ok) return;
        const r = await this.app.finalizarVenta({ metodoPago: 'mixto', pagos: c.pagos });
        // Si algo falló, la cuenta sigue abierta con sus pagos: se puede reintentar
        if (!r.success) { this.app.soltarCuenta(); this.app.uiManager.info(`Los pagos (${dinero(suma)}) siguen guardados en la cuenta.`); }
    }
}
