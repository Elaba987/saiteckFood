// cocinaUI.js - Pantalla de cocina
//
// Tarjetas grandes, lo más antiguo primero, un solo botón por paso. Se actualiza
// sola. Solo se redibuja la tarjeta que cambió: un pedido que entra no mueve ni
// interrumpe el botón que alguien está tocando.

import { escaparHTML as esc } from './util.js';
import { MODALIDADES } from './restaurante.js';
import { ESTADOS_COMANDA, minutosDesde } from './cuentas.js';
import { horaDe, textoTiempo, detalleRenglon, insigniaEstado } from './mesasUI.js';

const BOTON = { pendiente: '🔥 Empezar', preparando: '✅ Está listo', listo: '🍽️ Entregado' };
const MINUTOS_ATENCION = 15, MINUTOS_TARDE = 25;
const CLAVE_SONIDO = 'saiteckfood.cocinaSonido';

export class CocinaUI {
    constructor(app) {
        this.app = app;
        this._html = new Map();
        this.sonido = true;
        try { this.sonido = localStorage.getItem(CLAVE_SONIDO) !== 'no'; } catch (_) { /* sin almacenamiento: con sonido */ }
    }

    get cuentas() { return this.app.cuentasManager; }

    inicializar() {
        this.tablero = document.getElementById('tableroCocina');
        this.tablero.addEventListener('click', e => this._clic(e));
        document.getElementById('btnCocinaSonido').addEventListener('click', () => {
            this.sonido = !this.sonido;
            try { localStorage.setItem(CLAVE_SONIDO, this.sonido ? 'si' : 'no'); } catch (_) { /* no crítico */ }
            this._pintarSonido();
            if (this.sonido) this.tocarAviso();
        });
        document.getElementById('btnCocinaPantalla').addEventListener('click', () => {
            const seccion = document.getElementById('cocina');
            if (document.fullscreenElement) document.exitFullscreen();
            else seccion.requestFullscreen?.().catch(() => this.app.uiManager.info('Este navegador no permite pantalla completa'));
        });
        this._pintarSonido();
        setInterval(() => { if (this._visible() && !document.hidden) this.actualizarTiempos(); }, 10000);
        for (const evento of ['online', 'offline']) window.addEventListener(evento, () => this._pintarConexion());
    }

    _visible() { return this.app.uiManager.currentSection === 'cocina'; }

    _pintarSonido() {
        const btn = document.getElementById('btnCocinaSonido');
        btn.textContent = this.sonido ? '🔔 Sonido' : '🔕 Sin sonido';
        btn.setAttribute('aria-pressed', String(this.sonido));
    }

    _pintarConexion() {
        document.getElementById('cocinaConexion').innerHTML = navigator.onLine === false
            ? '<div class="alert alert-warning"><strong>Sin internet.</strong> Puedes seguir marcando pedidos, pero los nuevos no llegarán a esta pantalla hasta que vuelva la conexión.</div>' : '';
    }

    pintar() {
        if (!this._visible()) return;
        this._pintarConexion();
        const pedidos = this.cuentas.pedidosDeCocina();
        this._pintadas = new Set(pedidos.map(k => k.id));
        // Quita las que ya salieron
        for (const el of [...this.tablero.children]) {
            if (!this._pintadas.has(el.dataset.comanda)) { this._html.delete(el.dataset.comanda); el.remove(); }
        }
        let anterior = null;
        for (const k of pedidos) {
            const html = this._tarjeta(k);
            let el = [...this.tablero.children].find(x => x.dataset.comanda === k.id);
            if (!el || this._html.get(k.id) !== html) {
                const nuevo = document.createElement('article');
                nuevo.dataset.comanda = k.id;
                nuevo.className = `pedido-cocina is-${k.estado}`;
                nuevo.innerHTML = html;
                if (el) el.replaceWith(nuevo);
                el = nuevo;
                this._html.set(k.id, html);
            }
            const lugar = anterior ? anterior.nextElementSibling : this.tablero.firstElementChild;
            if (lugar !== el) this.tablero.insertBefore(el, lugar);
            anterior = el;
        }
        if (pedidos.length === 0) this.tablero.innerHTML = '<div class="empty-state cocina-vacia"><span class="empty-state-icon">👨‍🍳</span><p>No hay pedidos pendientes. Los nuevos aparecen aquí solos.</p></div>';
        this.actualizarTiempos();
    }

    _tarjeta(k) {
        const destino = k.modalidad === 'mesa' ? esc(k.mesaNombre || 'Mesa') : `${MODALIDADES[k.modalidad]?.nombre || ''}${k.cliente ? ` · ${esc(k.cliente)}` : ''}`;
        const cancelada = k.estado === 'cancelada';
        return `
            <header class="pedido-cocina-cabeza">
                <div><strong class="pedido-cocina-destino">${MODALIDADES[k.modalidad]?.icono || ''} ${destino}</strong>
                    <span class="pedido-cocina-folio">Pedido #${esc(k.folio)}</span></div>
                <div class="pedido-cocina-tiempo"><strong data-tiempo></strong><span>Llegó ${horaDe(k.enviadaEn)}</span></div>
            </header>
            <div class="pedido-cocina-estado">${insigniaEstado(k.estado)}${k.modificadaEn && !cancelada ? ' <span class="badge badge-warning">✏️ Cambió</span>' : ''}${k.mesero?.nombre ? `<span class="pedido-cocina-mesero">${esc(k.mesero.nombre)}</span>` : ''}</div>
            <ul class="pedido-cocina-lista">
                ${k.renglones.filter(r => r.cocina !== false).map(r => {
                    if (r.cantidad === 0 || cancelada) return `<li class="is-cancelado">✕ ${r.cancelada || r.cantidad} ${esc(r.nombre)} <span class="badge badge-danger">Cancelado</span></li>`;
                    const listo = k.listos?.[r.id] === true;
                    return `<li><button type="button" class="renglon-cocina ${listo ? 'is-listo' : ''}" data-renglon="${esc(r.id)}" aria-pressed="${listo}">
                        <span class="marca">${listo ? '✓' : ''}</span>
                        <span class="cantidad">${r.esGranel ? `${esc(r.gramos)} g` : r.cantidad}</span>
                        <span class="texto">${esc(r.nombre)}${r.cancelada ? ` <span class="badge badge-danger">${r.cancelada} cancelado${r.cancelada === 1 ? '' : 's'}</span>` : ''}${detalleRenglon(r)}</span></button></li>`;
                }).join('')}
            </ul>
            ${k.observaciones ? `<div class="pedido-cocina-nota">📝 ${esc(k.observaciones)}</div>` : ''}
            <footer class="pedido-cocina-pie">
                ${cancelada ? '<button type="button" class="btn btn-danger" data-enterado>Enterado</button>' : `
                ${k.estado === 'listo' ? '<button type="button" class="btn btn-secondary" data-estado="preparando">↩ Aún no</button>' : ''}
                <button type="button" class="btn ${k.estado === 'preparando' ? 'btn-success' : 'btn-primary'}" data-estado="${ESTADOS_COMANDA[k.estado].siguiente}">${BOTON[k.estado]}</button>`}
            </footer>`;
    }

    /** Solo cambia los minutos y el color de demora */
    actualizarTiempos() {
        for (const el of this.tablero.querySelectorAll('[data-comanda]')) {
            const k = this.cuentas.comandas.find(x => x.id === el.dataset.comanda);
            if (!k) continue;
            const min = minutosDesde(k.enviadaEn);
            el.querySelector('[data-tiempo]').textContent = textoTiempo(min);
            const corre = ['pendiente', 'preparando'].includes(k.estado);
            el.classList.toggle('is-atencion', corre && min >= MINUTOS_ATENCION && min < MINUTOS_TARDE);
            el.classList.toggle('is-tarde', corre && min >= MINUTOS_TARDE);
        }
    }

    async _clic(e) {
        const id = e.target.closest('[data-comanda]')?.dataset.comanda;
        if (!id) return;
        const estado = e.target.closest('[data-estado]')?.dataset.estado;
        const renglon = e.target.closest('[data-renglon]')?.dataset.renglon;
        let r = null;
        if (estado) r = await this.cuentas.cambiarEstado(id, estado);
        else if (e.target.closest('[data-enterado]')) r = await this.cuentas.enterarCancelacion(id);
        else if (renglon) r = await this.cuentas.marcarRenglon(id, renglon);
        if (r && !r.success) this.app.uiManager.error(r.message);
    }

    /** Avisa de pedidos que acaban de entrar */
    alLlegar(antes, ahora) {
        const conocidos = new Set(antes.map(k => k.id));
        const nuevos = ahora.filter(k => k.estado === 'pendiente' && !conocidos.has(k.id));
        if (nuevos.length && this._visible()) this.tocarAviso();
    }

    /** Dos tonos cortos generados en el equipo (sin archivos de audio) */
    tocarAviso() {
        if (!this.sonido) return;
        try {
            this._audio = this._audio || new (window.AudioContext || window.webkitAudioContext)();
            this._audio.resume?.();
            [880, 1175].forEach((tono, i) => {
                const t = this._audio.currentTime + i * 0.18;
                const osc = this._audio.createOscillator(), vol = this._audio.createGain();
                osc.frequency.value = tono;
                vol.gain.setValueAtTime(0.0001, t);
                vol.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
                vol.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
                osc.connect(vol).connect(this._audio.destination);
                osc.start(t); osc.stop(t + 0.18);
            });
        } catch (_) { /* sin audio: el pedido igual aparece en pantalla */ }
    }
}
