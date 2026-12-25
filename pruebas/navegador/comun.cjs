// comun.cjs - Lo que comparten las pruebas de pantalla (ver pruebas/README.md)
//
// Abren un navegador real contra `npm run demo`, que debe estar corriendo. Solo se
// permite tráfico a localhost.
const { chromium } = require('playwright');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

const RAIZ = path.join(__dirname, '..', '..');
const PROYECTO = 'demo-saiteck-food';
const URL_APP = `http://localhost:${process.env.PUERTO || 5173}`;
const errores = [];
async function navegador() {
    return chromium.launch();
}
async function entrar(b, nombre, nip, opts = {}) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
    await ctx.route(
        (u) => !/^(localhost|127\.0\.0\.1)$/.test(new URL(u).hostname) && !u.protocol?.startsWith('data'),
        (r) => r.abort(),
    );
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errores.push(nombre + ': ' + e.message));
    p.on('console', (m) => {
        if (m.type() === 'error' && !/ERR_FAILED|net::|Failed to load/.test(m.text()))
            errores.push(nombre + ' console: ' + m.text().slice(0, 300));
    });
    await p.goto(URL_APP);
    await p.fill('#loginEmail', 'demo@saiteckfood.test');
    await p.fill('#loginPassword', 'demo1234');
    await p.press('#loginPassword', 'Enter');
    await perfil(p, nombre, nip);
    return p;
}
async function perfil(p, nombre, nip) {
    await p.locator('.profile-card-item', { hasText: nombre }).click();
    await p.waitForSelector('#modalNIP:not(.hidden)');
    for (const d of nip) await p.click(`.nip-key[data-digit="${d}"]`);
    await p.waitForSelector('.menu-item.active', { state: 'attached' });
    await p.waitForFunction(() => window.appInstance?.datosInicializados);
}
const ir = (p, s) => p.evaluate((s) => window.appInstance._navegarA(s), s);

/** Borra lo que haya en los emuladores y vuelve a sembrar los datos de la demostración */
async function reiniciar() {
    Object.assign(process.env, {
        GCLOUD_PROJECT: PROYECTO,
        GOOGLE_CLOUD_PROJECT: PROYECTO,
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    });
    const borrar = (url) => fetch(url, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
    await borrar(`http://127.0.0.1:8080/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`);
    await borrar(`http://127.0.0.1:9099/emulator/v1/projects/${PROYECTO}/accounts`);
    const admin = createRequire(path.join(RAIZ, 'functions', 'index.js'))('firebase-admin');
    if (!admin.apps.length) admin.initializeApp({ projectId: PROYECTO });
    const { sembrar } = await import(pathToFileURL(path.join(RAIZ, 'herramientas', 'datos-demo.mjs')));
    await sembrar(admin);
    return admin;
}

let bien = 0,
    mal = 0;
let alFallar = async () => {};
const prueba = async (n, f) => {
    const i = Date.now();
    try {
        const r = await f();
        bien++;
        console.log('✓', n, r ?? '', `${Date.now() - i}ms`);
    } catch (e) {
        mal++;
        await alFallar();
        console.log('✗', n, '\n   ', e.message.split('\n').slice(0, 6).join(' | ').slice(0, 500));
    }
};
const igual = (a, b, m = '') => {
    if (JSON.stringify(a) !== JSON.stringify(b)) throw Error(`${m} esperado ${JSON.stringify(b)} obtuvo ${JSON.stringify(a)}`);
};
const enApp = (p, f, a) => p.evaluate(`(${f})(window.appInstance, ${JSON.stringify(a ?? null)})`);
const hasta = async (p, f, a, ms = 5000) => {
    await p.waitForFunction(`(${f})(window.appInstance, ${JSON.stringify(a ?? null)})`, null, { timeout: ms });
};

/** Resumen y código de salida: falla si algo falló o hubo errores en la consola */
function terminar() {
    const unicos = [...new Set(errores)];
    console.log(`${bien} bien, ${mal} mal, ${unicos.length} errores en consola`);
    unicos.forEach((e) => console.log('  ', e));
    process.exit(mal || unicos.length ? 1 : 0);
}
const siFalla = (fn) => {
    alFallar = fn;
};

module.exports = { URL_APP, navegador, entrar, perfil, ir, reiniciar, prueba, igual, enApp, hasta, terminar, siFalla };
