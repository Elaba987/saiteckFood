// configurar-firebase.mjs - Conecta esta app con SU PROPIO proyecto de Firebase y la publica.
//
//   npm run configurar                 configura y publica (en PowerShell: npm.cmd run configurar)
//   npm run configurar -- --revisar    solo revisa cómo está todo; no cambia nada
//
// Se puede repetir cuantas veces haga falta: revisa qué ya está hecho y sigue desde ahí.
// No borra datos ni proyectos. No usa gcloud ni guarda contraseñas.
//
// El archivo es el mismo en SaiTeck Food, Farma y Fix; la app se reconoce por package.json.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGION = 'us-central1';
const UBICACION_BASE = 'nam5';                       // la misma que SaiTeck POS; no se puede cambiar después
const PROYECTOS_PROHIBIDOS = ['saiteck-pos-db907'];  // SaiTeck POS en producción

const APPS = {
  'saiteck-food':  { nombre: 'SaiTeck Food',  sugerido: 'saiteck-food' },
  'saiteck-farma': { nombre: 'SaiTeck Farma', sugerido: 'saiteck-farma' },
  'saiteck-fix':   { nombre: 'SaiTeck Fix',   sugerido: 'saiteck-fix' }
};
// Nombres con los que se reconoce que un proyecto ya es de otra aplicación
const FAMILIA = ['SaiTeck', 'SaiTeck POS', ...Object.values(APPS).map(a => a.nombre)];

const RUTA_CONFIG = join(RAIZ, 'public', 'js', 'config-proyecto.js');
const RUTA_RC = join(RAIZ, '.firebaserc');
const RUTA_ENV = join(RAIZ, 'functions', '.env');
const RUTA_TOOLS = join(RAIZ, 'node_modules', 'firebase-tools');

// ─────────────────────────────── Pantalla ───────────────────────────────

const color = (n) => (t) => process.stdout.isTTY ? `\x1b[${n}m${t}\x1b[0m` : t;
const verde = color(32), rojo = color(31), amarillo = color(33), cian = color(36), negrita = color(1);
const decir = (t = '') => console.log(t);
const bien = (t) => decir(`  ${verde('[listo]')} ${t}`);
const aviso = (t) => decir(`  ${amarillo('[ojo]')} ${t}`);
const paso = (n, t) => decir(`\n${cian(negrita(`${n}. ${t}`))}`);
const esperar = (ms) => new Promise(r => setTimeout(r, ms));

/** Se detiene con una explicación; lo ya hecho se conserva */
class Alto extends Error {}

let lector = null;
const lineas = [];
const enEspera = [];
let entradaCerrada = false;

function abrirLector() {
  if (lector) return;
  const propio = lector = createInterface({ input: process.stdin, output: process.stdout });
  lector.on('line', (l) => { const r = enEspera.shift(); if (r) r(l); else lineas.push(l); });
  lector.on('SIGINT', () => { decir('\nCancelado. Lo que ya quedó listo se conserva.'); process.exit(130); });
  lector.on('close', () => {
    if (lector !== propio) return;           // lo cerramos nosotros
    entradaCerrada = true;
    while (enEspera.length) enEspera.shift()(null);
  });
}

function cerrarLector() {
  const anterior = lector;
  lector = null;
  anterior?.close();
}

async function preguntar(texto, omision = '') {
  abrirLector();
  if (!entradaCerrada) {
    lector.setPrompt(`  ${texto}${omision ? ` [${omision}]` : ''}: `);
    lector.prompt();
  }
  const linea = lineas.length ? lineas.shift()
    : entradaCerrada ? null : await new Promise(r => enEspera.push(r));
  if (linea === null) throw new Alto('No hay una terminal donde responder las preguntas.');
  return linea.trim() || omision;
}

async function confirmar(texto, omision = 's') {
  for (;;) {
    const r = (await preguntar(`${texto} (s/n)`, omision)).toLowerCase();
    if (/^(s|si|sí|y)$/.test(r)) return true;
    if (/^(n|no)$/.test(r)) return false;
  }
}

/** Muestra un enlace y lo abre en el navegador; si no se puede abrir, queda escrito */
function abrir(url) {
  decir(`  ${cian(url)}`);
  if (!process.stdout.isTTY) return;
  const [programa, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const p = spawn(programa, args, { stdio: 'ignore', detached: true });
    p.on('error', () => {});
    p.unref();
  } catch (_) { /* el enlace ya está en pantalla */ }
}

/** Paso que Firebase solo permite hacer en su página: abre el enlace, espera y comprueba */
async function pasoManual({ url, instrucciones, comprobar }) {
  instrucciones.forEach(i => decir(`  ${i}`));
  abrir(url);
  for (;;) {
    const r = await preguntar('Cuando termines presiona Enter para comprobarlo (o escribe «salir»)');
    if (/^salir$/i.test(r)) throw new Alto('Lo dejamos aquí. Vuelve a ejecutar el mismo comando para seguir.');
    const estado = await comprobar();
    if (estado === true) return;
    if (estado === null) {
      if (await confirmar('No pude comprobarlo desde aquí. ¿Seguro que ya quedó?', 'n')) return;
    } else {
      aviso('Todavía no aparece. A veces tarda un minuto en reflejarse.');
    }
  }
}

// ───────────────────────────── Firebase CLI ─────────────────────────────

/** Ejecuta el CLI instalado con la app, sin pasar por firebase.ps1 ni por la consola */
function ejecutarCli(args, { mostrar = false, interactivo = false } = {}) {
  if (interactivo) cerrarLector();
  // Sin esto el CLI lee .firebaserc, y mientras tenga el texto de ejemplo falla hasta para iniciar sesión
  if (!args.includes('--project')) args = [...args, '--project', leerRc() || 'sin-elegir'];
  return new Promise((resolver) => {
    const p = spawn(process.execPath, [join(RUTA_TOOLS, 'lib', 'bin', 'firebase.js'), ...args], {
      cwd: RAIZ, stdio: interactivo ? 'inherit' : ['ignore', 'pipe', 'pipe']
    });
    let salida = '';
    let errores = '';
    p.stdout?.setEncoding('utf8').on('data', d => { salida += d; if (mostrar) process.stdout.write(d); });
    p.stderr?.setEncoding('utf8').on('data', d => { errores += d; if (mostrar) process.stderr.write(d); });
    p.on('error', e => resolver({ ok: false, salida, texto: `${errores}\n${e.message}` }));
    p.on('close', c => resolver({ ok: c === 0, salida, texto: `${salida}\n${errores}` }));
  });
}

/** Igual, con respuesta en JSON: { ok, resultado, error } */
async function cliJson(...args) {
  const r = await ejecutarCli([...args, '--json', '--non-interactive']);
  // Algunas órdenes escriben el dato antes del sobre {status, result}: se toma el último
  const inicio = Math.max(r.salida.lastIndexOf('{\n  "status"'), r.salida.lastIndexOf('{"status"'));
  try {
    const d = JSON.parse(r.salida.slice(inicio < 0 ? 0 : inicio));
    if (d.status === 'success') return { ok: true, resultado: d.result };
    return { ok: false, error: String(d.error || r.texto) };
  } catch (_) {
    return { ok: false, error: r.texto.trim() || 'El CLI de Firebase no respondió' };
  }
}

/**
 * Dos consultas que el CLI hace por dentro pero no ofrece como orden: si el proyecto
 * tiene facturación y encender una API. Devuelve null si el CLI cambió por dentro;
 * quien llama tiene siempre otra salida.
 */
function consultaInterna(accion, proyecto) {
  const codigo = `
    const [tools, accion, project] = process.argv.slice(1);
    const lib = tools + '/lib/';
    (async () => {
      const options = { project, projectId: project, nonInteractive: true };
      const auth = require(lib + 'auth');
      const cuenta = auth.getGlobalDefaultAccount && auth.getGlobalDefaultAccount();
      if (cuenta) auth.setActiveAccount(options, cuenta);
      await require(lib + 'requireAuth').requireAuth(options);
      if (accion === 'facturacion') return !!(await require(lib + 'gcp/cloudbilling').checkBillingEnabled(project, true));
      await require(lib + 'ensureApiEnabled').ensure(project, 'firestore.googleapis.com', 'firestore', true);
      return true;
    })().then(v => { console.log('RESULTADO=' + v); process.exit(0); }, () => process.exit(1));`;
  const r = spawnSync(process.execPath, ['--input-type=commonjs', '-e', codigo, RUTA_TOOLS, accion, proyecto],
    { cwd: RAIZ, encoding: 'utf8', timeout: 120000 });
  const m = /RESULTADO=(true|false)/.exec(r.stdout || '');
  return m ? m[1] === 'true' : null;
}

function ejecutarNpm(args) {
  // npm_execpath evita npm.ps1, que la política de ejecución de PowerShell suele bloquear
  const cli = process.env.npm_execpath;
  const r = cli && /\.c?js$/.test(cli)
    ? spawnSync(process.execPath, [cli, ...args], { cwd: RAIZ, stdio: ['ignore', 'inherit', 'inherit'] })
    : spawnSync(`npm ${args.join(' ')}`, { cwd: RAIZ, stdio: ['ignore', 'inherit', 'inherit'], shell: true });
  if (r.status !== 0) throw new Alto('No se pudieron instalar las dependencias. Revisa tu internet y vuelve a intentar.');
}

// ─────────────────────────────── Archivos ───────────────────────────────

/** Datos de config-proyecto.js, o null si todavía tiene los textos de ejemplo */
function leerConfig() {
  const window = { location: { hostname: 'x', origin: 'https://x' } };
  vm.runInNewContext(readFileSync(RUTA_CONFIG, 'utf8'), { window });
  const f = window.CONFIG_PROYECTO.firebase;
  return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(f.projectId) ? f : null;
}

/** Cambia solo los valores de Firebase; comentarios y demás ajustes se conservan */
function escribirConfig(sdk) {
  let texto = readFileSync(RUTA_CONFIG, 'utf8');
  for (const clave of ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId']) {
    const linea = new RegExp(`^(\\s*${clave}:\\s*)(['"]).*?\\2`, 'm');
    if (linea.test(texto) && sdk[clave]) texto = texto.replace(linea, (_, antes) => `${antes}'${sdk[clave]}'`);
  }
  writeFileSync(RUTA_CONFIG, texto);
  const f = leerConfig();
  if (f?.projectId !== sdk.projectId || f.apiKey !== sdk.apiKey || f.appId !== sdk.appId) {
    throw new Alto('No se pudo llenar public/js/config-proyecto.js. Revisa que conserve su formato original.');
  }
}

function leerRc() {
  try {
    const id = JSON.parse(readFileSync(RUTA_RC, 'utf8')).projects?.default || '';
    return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id) ? id : '';   // vacío = textos de ejemplo
  } catch (_) { return ''; }
}

const leerAdmins = () => {
  try { return /^SAITECK_ADMIN_UIDS=(.*)$/m.exec(readFileSync(RUTA_ENV, 'utf8'))?.[1].trim() || ''; }
  catch (_) { return ''; }
};

function escribirAdmins(uids) {
  const base = existsSync(RUTA_ENV) ? RUTA_ENV : join(RAIZ, 'functions', '.env.example');
  let texto = existsSync(base) ? readFileSync(base, 'utf8') : '';
  const linea = `SAITECK_ADMIN_UIDS=${uids}`;
  texto = /^SAITECK_ADMIN_UIDS=.*$/m.test(texto) ? texto.replace(/^SAITECK_ADMIN_UIDS=.*$/m, linea)
    : `${texto.replace(/\s*$/, '')}\n${linea}\n`;
  writeFileSync(RUTA_ENV, texto);
}

// ─────────────────────────────── Internet ───────────────────────────────

async function pedir(url, opciones = {}) {
  try {
    const r = await fetch(url, { ...opciones, signal: AbortSignal.timeout(20000) });
    const texto = await r.text();
    let json = null;
    try { json = JSON.parse(texto); } catch (_) { /* no es JSON */ }
    return { estado: r.status, texto, json };
  } catch (_) { return null; }
}

/** ¿Está activo el acceso con correo y contraseña? Lo pregunta como lo haría la app */
async function correoActivo(apiKey) {
  const r = await pedir(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'comprobacion@example.com', password: 'no-existe', returnSecureToken: true })
  });
  const mensaje = r?.json?.error?.message || '';
  if (/CONFIGURATION_NOT_FOUND|OPERATION_NOT_ALLOWED|PASSWORD_LOGIN_DISABLED/.test(mensaje)) return false;
  if (/INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND|INVALID_PASSWORD/.test(mensaje)) return true;
  return null;
}

async function funcionResponde(proyecto) {
  const r = await pedir(`https://${REGION}-${proyecto}.cloudfunctions.net/nipPerfil`, { method: 'POST' });
  return r ? r.estado === 401 && !!r.json?.error : null;      // 401 propio = publicada y pide sesión
}

async function reglasCierran(proyecto) {
  const r = await pedir(`https://firestore.googleapis.com/v1/projects/${proyecto}/databases/(default)/documents/users/comprobacion`);
  return r ? r.estado === 403 : null;
}

async function paginaPublicada(url, proyecto) {
  const r = await pedir(`${url}/js/config-proyecto.js?v=${Date.now()}`);
  return r ? r.estado === 200 && r.texto.includes(`'${proyecto}'`) : null;
}

async function insistir(prueba, veces = 6, pausa = 10000) {
  let r;
  for (let i = 0; i < veces; i++) {
    if (i) await esperar(pausa);
    r = await prueba();
    if (r === true) return true;
  }
  return r;
}

// ─────────────────────────────── Proyecto ───────────────────────────────

/** true, o el motivo por el que ese identificador no se puede usar */
function idValido(id) {
  if (PROYECTOS_PROHIBIDOS.includes(id)) return 'Ese es el proyecto de SaiTeck POS en producción. Aquí no se puede usar.';
  if (id.startsWith('demo-')) return 'Los que empiezan con «demo-» son solo para pruebas locales.';
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id)) {
    return 'Usa de 6 a 30 caracteres: minúsculas sin acento, números y guiones. Empieza con letra.';
  }
  return true;
}

const normalizar = (t) => String(t || '').trim().toLowerCase();
const esDeOtraApp = (nombre, app) => normalizar(nombre) !== normalizar(app.nombre)
  && FAMILIA.some(f => normalizar(f) === normalizar(nombre));

async function listarProyectos() {
  let r = await cliJson('projects:list');
  if (!r.ok && /authenticat|credential|login|401/i.test(r.error)) {
    aviso('Tu sesión de Firebase venció. Inicia sesión otra vez.');
    await ejecutarCli(['login', '--reauth'], { interactivo: true });
    r = await cliJson('projects:list');
  }
  if (!r.ok) throw new Alto(`No se pudo leer tu lista de proyectos.\n${r.error}`);
  return r.resultado || [];
}

/** Lista las apps web y se niega si el proyecto ya pertenece a otra aplicación */
async function revisarDuenio(proyecto, app, preguntarSiHayDuda = true) {
  const negar = (motivo) => new Alto(`${motivo}\nCada aplicación necesita su propio proyecto: las reglas y funciones de una reemplazarían a las de la otra. No se cambió nada.`);
  if (esDeOtraApp(proyecto.displayName, app)) throw negar(`El proyecto ${proyecto.projectId} se llama «${proyecto.displayName}».`);

  const r = await cliJson('apps:list', 'WEB', '--project', proyecto.projectId);
  if (!r.ok) throw new Alto(`No se pudo revisar si ${proyecto.projectId} está libre, así que no se tocó.\n${r.error}`);
  const apps = r.resultado || [];
  const ajena = apps.find(a => esDeOtraApp(a.displayName, app));
  if (ajena) throw negar(`El proyecto ${proyecto.projectId} ya lo usa «${ajena.displayName}».`);

  const publicado = await pedir(`https://${proyecto.projectId}.web.app/manifest.webmanifest`);
  const nombreWeb = publicado?.json?.short_name;
  if (nombreWeb && esDeOtraApp(nombreWeb, app)) throw negar(`En ${proyecto.projectId}.web.app ya está publicado «${nombreWeb}».`);

  const propia = apps.find(a => normalizar(a.displayName) === normalizar(app.nombre));
  if (!propia && apps.length && preguntarSiHayDuda) {
    aviso(`Este proyecto ya tiene otras apps: ${apps.map(a => a.displayName || a.appId).join(', ')}.`);
    decir('  Si las usa otro sistema, publicar aquí reemplazaría sus reglas y su página.');
    const escrito = await preguntar(`Para usarlo de todos modos escribe ${proyecto.projectId}; para cancelar, solo Enter`);
    if (escrito !== proyecto.projectId) throw new Alto('Cancelado. No se cambió nada en ese proyecto.');
  }
  return propia || null;
}

async function elegirProyecto(app, anterior) {
  const proyectos = await listarProyectos();
  if (anterior) {
    const p = proyectos.find(x => x.projectId === anterior);
    if (p) { bien(`Se sigue con el proyecto ${negrita(anterior)}`); return p; }
    aviso(`Estaba elegido ${anterior}, pero tu cuenta no lo ve. ¿Entraste con otra cuenta?`);
  }
  decir(`  ${app.nombre} usa un proyecto solo para ella. Su identificador es único en todo el`);
  decir('  mundo, no se puede cambiar después y forma la dirección: identificador.web.app');
  let sugerido = proyectos.find(p => normalizar(p.displayName) === normalizar(app.nombre))?.projectId || app.sugerido;

  for (;;) {
    const id = (await preguntar('Identificador del proyecto', sugerido)).toLowerCase();
    const valido = idValido(id);
    if (valido !== true) { aviso(valido); continue; }

    const existente = proyectos.find(p => p.projectId === id);
    if (existente) {
      if (await confirmar(`Ya tienes el proyecto ${id} («${existente.displayName || id}»). ¿Lo uso para ${app.nombre}?`)) return existente;
      continue;
    }
    if (!await confirmar(`Voy a crear el proyecto ${negrita(id)}. ¿De acuerdo?`)) continue;

    decir('  Creando el proyecto; tarda cerca de un minuto...');
    let r = await cliJson('projects:create', id, '--display-name', app.nombre);
    if (r.ok) { bien(`Proyecto ${id} creado`); return { projectId: id, displayName: app.nombre, ...r.resultado }; }

    if (/already a project/i.test(r.error)) {
      aviso(`El identificador ${id} ya está ocupado.`);
      if (await confirmar('¿Es tuyo, de un intento anterior de esta misma app?', 'n')) {
        r = await cliJson('projects:addfirebase', id);
        if (r.ok) { bien(`Proyecto ${id} listo`); return { projectId: id, displayName: app.nombre }; }
        aviso(`No se pudo usar: ${r.error}`);
      }
      sugerido = `${app.sugerido}-${1000 + Math.floor(Math.random() * 9000)}`;
      continue;
    }

    // Cuenta sin términos aceptados, límite de proyectos, etc.: la página lo explica mejor
    aviso(`Firebase no dejó crearlo desde aquí: ${r.error.split('\n')[0]}`);
    decir('  Lo más común es que falte aceptar los términos de Firebase, o que tu cuenta llegó a su');
    decir(`  límite de proyectos. Créalo en la página con el nombre «${app.nombre}»:`);
    let encontrado = null;
    await pasoManual({
      url: 'https://console.firebase.google.com/?forceCheckTos=true',
      instrucciones: [`Debajo del nombre puedes cambiar el identificador; escribe ${id}.`, 'Google Analytics no hace falta.'],
      comprobar: async () => {
        const nuevos = await listarProyectos();
        encontrado = nuevos.find(p => p.projectId === id)
          || nuevos.find(p => normalizar(p.displayName) === normalizar(app.nombre)) || null;
        return !!encontrado;
      }
    });
    if (encontrado) return encontrado;
  }
}

// ─────────────────────────────── Publicar ───────────────────────────────

/** Publica una parte. Un proyecto recién creado puede tardar en activar servicios: reintenta */
async function publicar(parte, proyecto, { intentos = 3, pausa = 45000 } = {}) {
  for (let i = 1; ; i++) {
    const r = await ejecutarCli(['deploy', '--only', parte, '--project', proyecto, '--non-interactive'], { mostrar: true });
    if (r.ok) return;
    const t = r.texto;
    // Las funciones sí quedaron; solo faltó la limpieza de imágenes, que se configura aparte
    if (parte === 'functions' && /successfully deployed but could not set up cleanup policy/i.test(t)) return;

    if (/build service account|serviceAccounts\.actAs|Cloud Build Service Account/i.test(t)) {
      throw new Alto([
        'Google no dejó construir las funciones: a la cuenta de servicio del proyecto le falta permiso.',
        'Pasa en cuentas de empresa u organización; con una cuenta personal de Gmail no es lo normal.',
        `Se arregla una sola vez en https://console.cloud.google.com/iam-admin/iam?project=${proyecto}`,
        '  1. Busca la cuenta que termina en -compute@developer.gserviceaccount.com y pulsa el lápiz.',
        '     Si no aparece, pulsa «Otorgar acceso» y escribe su nombre completo:',
        '     NÚMERO-compute@developer.gserviceaccount.com (el número está en Configuración del proyecto).',
        '  2. Dale el rol Editor y guarda.',
        '  3. Vuelve a ejecutar este mismo comando.'
      ].join('\n'));
    }
    if (/Blaze|billing/i.test(t)) {
      throw new Alto(`Firebase todavía no ve el plan Blaze. Revísalo en https://console.firebase.google.com/project/${proyecto}/usage/details y vuelve a ejecutar este comando.`);
    }
    const pasajero = /has not been used|is disabled|propagat|try again|retry|timed? ?out|service (agent|identity)|service account .* does not exist|HTTP Error: (403|404|409|429|5\d\d)|ECONN|ENOTFOUND|failed to (create|update) function/i.test(t);
    if (!pasajero || i >= intentos) {
      throw new Alto(`No se pudo publicar «${parte}». El motivo está en el texto de arriba.`);
    }
    aviso(`No salió a la primera; es común en un proyecto nuevo. Reintento ${i} de ${intentos - 1} en ${pausa / 1000} segundos...`);
    await esperar(pausa);
  }
}

async function prepararBase(proyecto) {
  const leer = () => cliJson('firestore:databases:get', '(default)', '--project', proyecto);
  let r = await leer();
  if (!r.ok) {
    consultaInterna('api-firestore', proyecto);          // en un proyecto nuevo puede venir apagada
    let creada = { ok: false, error: '' };
    for (let i = 0; i < 4 && !creada.ok; i++) {
      if (i) await esperar(20000);
      creada = await cliJson('firestore:databases:create', '(default)', '--location', UBICACION_BASE,
        '--delete-protection', 'ENABLED', '--project', proyecto);
      if (!creada.ok && /already exists/i.test(creada.error)) break;
    }
    r = await leer();
    if (!r.ok) {
      aviso(`No se pudo crear desde aquí: ${creada.error.split('\n')[0]}`);
      await pasoManual({
        url: `https://console.firebase.google.com/project/${proyecto}/firestore`,
        instrucciones: [`Pulsa «Crear base de datos», deja (default), ubicación ${UBICACION_BASE} y modo producción.`],
        comprobar: async () => (r = await leer()).ok
      });
    }
  }
  const tipo = r.resultado?.type;
  if (tipo && tipo !== 'FIRESTORE_NATIVE') throw new Alto(`La base de datos de ${proyecto} es de tipo ${tipo}, que no sirve para esta app. Usa un proyecto nuevo.`);
  bien(`Base de datos creada (${r.resultado?.locationId || UBICACION_BASE})`);
}

async function prepararAcceso(proyecto, apiKey) {
  if (await correoActivo(apiKey) === true) { bien('El acceso con correo y contraseña ya está activo'); return; }

  await pasoManual({
    url: `https://console.firebase.google.com/project/${proyecto}/authentication/providers`,
    instrucciones: [
      'Esto se activa en la página de Firebase:',
      '  1. Si aparece «Comenzar», púlsalo.',
      '  2. Elige «Correo electrónico/contraseña», enciende el primer interruptor y guarda.',
      '     Deja apagado el del vínculo por correo.'
    ],
    comprobar: () => correoActivo(apiKey)
  });
  bien('Acceso con correo y contraseña activo');
}

async function prepararSitio(proyecto) {
  const leer = async () => {
    const r = await cliJson('hosting:sites:list', '--project', proyecto);
    if (!r.ok) throw new Alto(`No se pudo leer la dirección web del proyecto.\n${r.error}`);
    const sitios = r.resultado?.sites || [];
    return sitios.find(s => s.type === 'DEFAULT_SITE') || sitios[0] || null;
  };
  let sitio = await leer();
  let motivo = '';
  for (const id of [proyecto, `${proyecto}-app`]) {
    if (sitio) break;
    motivo = (await cliJson('hosting:sites:create', id, '--project', proyecto)).error || '';
    sitio = await leer();
  }
  if (!sitio) throw new Alto(`Firebase no creó la dirección web. Ábrela una vez en https://console.firebase.google.com/project/${proyecto}/hosting y vuelve a ejecutar este comando.\n${motivo}`);
  return sitio.defaultUrl || `https://${sitio.name.split('/').pop()}.web.app`;
}

async function elegirAdministrador(proyecto) {
  const actual = leerAdmins();
  if (actual) { bien('El Panel SaiTeck ya tiene cuenta de administración (functions/.env)'); return; }
  decir('  El Panel SaiTeck es donde TÚ das de alta clientes y licencias. Usa una cuenta tuya.');
  if (!await confirmar('¿Activarlo ahora? Si no, puedes repetir este comando después')) return;
  decir('  Pulsa «Agregar usuario», escribe tu correo y una contraseña, y copia el «UID de usuario».');
  abrir(`https://console.firebase.google.com/project/${proyecto}/authentication/users`);
  for (;;) {
    const uid = await preguntar('Pega aquí el UID (solo Enter para omitirlo)');
    if (!uid) return;
    if (/^[A-Za-z0-9]{20,128}$/.test(uid)) { escribirAdmins(uid); bien('Guardado en functions/.env'); return; }
    aviso('Eso no parece un UID: son unas 28 letras y números, sin espacios ni @.');
  }
}

// ─────────────────────────────── Revisión ───────────────────────────────

async function revisar(proyecto, app) {
  const base = await cliJson('firestore:databases:get', '(default)', '--project', proyecto);
  const sdk = leerConfig();
  const mio = sdk?.projectId === proyecto;
  let url = `https://${proyecto}.web.app`;
  const sitios = await cliJson('hosting:sites:list', '--project', proyecto);
  const sitio = sitios.ok && (sitios.resultado?.sites || []).find(s => s.type === 'DEFAULT_SITE');
  if (sitio?.defaultUrl) url = sitio.defaultUrl;

  const puntos = [
    ['config-proyecto.js apunta al proyecto', mio],
    ['Plan Blaze', consultaInterna('facturacion', proyecto)],
    ['Base de datos', base.ok],
    ['Reglas: sin sesión no se puede leer', await reglasCierran(proyecto)],
    ['Acceso con correo y contraseña', mio ? await correoActivo(sdk.apiKey) : false],
    ['Funciones del servidor', await funcionResponde(proyecto)],
    ['Página publicada', await paginaPublicada(url, proyecto)]
  ];
  decir(`\n  ${negrita(app.nombre)} en ${proyecto}`);
  for (const [nombre, r] of puntos) {
    decir(`  ${r === true ? verde('[listo]   ') : r === false ? rojo('[falta]   ') : amarillo('[no se sabe]')} ${nombre}`);
  }
  return { bien: puntos.every(p => p[1] === true), url };
}

// ─────────────────────────────── Principal ───────────────────────────────

async function principal() {
  const soloRevisar = process.argv.includes('--revisar');
  const paquete = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8')).name;
  const app = APPS[paquete];
  if (!app) throw new Alto(`Este asistente no conoce la app «${paquete}».`);
  decir(negrita(`\n${app.nombre}: ${soloRevisar ? 'revisión' : 'configuración'} de Firebase`));

  if (Number(process.versions.node.split('.')[0]) < 22) throw new Alto('Hace falta Node.js 22 o más nuevo: https://nodejs.org');

  const anterior = leerRc();
  const enConfig = leerConfig()?.projectId;
  for (const id of [anterior, enConfig]) {
    if (id && PROYECTOS_PROHIBIDOS.includes(id)) throw new Alto(`Esta carpeta apunta a ${id}, el proyecto de SaiTeck POS en producción. No se cambió nada.`);
  }

  if (soloRevisar) {
    if (!anterior) throw new Alto('Todavía no hay un proyecto elegido. Ejecuta primero: npm run configurar');
    if (!existsSync(RUTA_TOOLS)) throw new Alto('Faltan las dependencias. Ejecuta primero: npm run configurar');
    const { bien: todo } = await revisar(anterior, app);
    if (!todo) decir('\n  Para completar lo que falta: npm run configurar');
    return;
  }

  paso(1, 'Dependencias');
  if (!existsSync(RUTA_TOOLS)) ejecutarNpm(['install', '--no-audit', '--no-fund']);
  if (!existsSync(join(RAIZ, 'functions', 'node_modules', 'firebase-functions'))) {
    ejecutarNpm(['install', '--prefix', 'functions', '--no-audit', '--no-fund']);
  }
  bien('Instaladas');

  paso(2, 'Tu cuenta de Google');
  const cuenta = async () => {
    const r = await cliJson('login:list');
    return (r.ok && r.resultado?.[0]?.user?.email) || '';
  };
  let correo = await cuenta();
  if (!correo || !await confirmar(`Firebase está con la cuenta ${negrita(correo)}. ¿Es la correcta?`)) {
    decir('  Se abrirá el navegador para iniciar sesión.');
    await ejecutarCli(correo ? ['login', '--reauth'] : ['login'], { interactivo: true });
    correo = await cuenta();
    if (!correo) throw new Alto('No se completó el inicio de sesión.');
  }
  bien(correo);

  paso(3, 'Proyecto de Firebase');
  const proyecto = await elegirProyecto(app, anterior);
  const id = proyecto.projectId;
  if (idValido(id) !== true) throw new Alto(idValido(id));
  let web = await revisarDuenio(proyecto, app);
  if (enConfig && enConfig !== id && !await confirmar(`config-proyecto.js apunta a ${enConfig}. ¿Cambiarlo a ${id}?`, 'n')) {
    throw new Alto('Cancelado. No se cambió nada.');
  }
  writeFileSync(RUTA_RC, `${JSON.stringify({ projects: { default: id } }, null, 2)}\n`);
  bien(`${id} es solo de ${app.nombre} (guardado en .firebaserc)`);

  paso(4, 'Conectar la app');
  const url = await prepararSitio(id);
  if (!web) {
    const r = await cliJson('apps:create', 'WEB', app.nombre, '--project', id);
    if (!r.ok) throw new Alto(`No se pudo registrar la app web.\n${r.error}`);
    web = r.resultado;
  }
  const r = await cliJson('apps:sdkconfig', 'WEB', web.appId, '--project', id);
  const sdk = r.resultado?.sdkConfig;
  if (!r.ok || sdk?.projectId !== id || !sdk.apiKey) throw new Alto(`No se pudieron leer los datos de la app web.\n${r.error || ''}`);
  escribirConfig(sdk);
  bien('public/js/config-proyecto.js lleno');

  paso(5, 'Plan Blaze (pago por uso)');
  const blaze = async () => consultaInterna('facturacion', id);
  if (await blaze() !== true) {
    await pasoManual({
      url: `https://console.firebase.google.com/project/${id}/usage/details`,
      instrucciones: [
        'Firebase lo exige para publicar funciones, y solo se cambia en su página:',
        '  1. Pulsa «Modificar plan» y elige Blaze.',
        '  2. Usa la cuenta de facturación que ya tienes con SaiTeck POS.',
        '  3. Pon una alerta de presupuesto cuando la ofrezca. La alerta avisa, no detiene el gasto.'
      ],
      comprobar: blaze
    });
  }
  bien('Activo');

  paso(6, 'Base de datos y reglas de seguridad');
  await prepararBase(id);
  await publicar('firestore', id);

  paso(7, 'Inicio de sesión');
  await prepararAcceso(id, sdk.apiKey);

  paso(8, 'Cuenta de administración');
  await elegirAdministrador(id);

  paso(9, 'Funciones del servidor');
  decir('  La primera vez tarda varios minutos.');
  await publicar('functions', id);
  // Borra imágenes viejas de las funciones; si falla solo cuesta unos centavos de almacenamiento
  await cliJson('functions:artifacts:setpolicy', '--location', REGION, '--days', '3', '--force', '--project', id);

  paso(10, 'Página');
  await publicar('hosting', id);

  paso(11, 'Comprobación final');
  await insistir(() => funcionResponde(id), 4);
  await insistir(() => paginaPublicada(url, id), 3);
  const final = await revisar(id, app);
  if (final.bien) {
    decir(`\n${verde(negrita(`${app.nombre} está publicado:`))} ${cian(final.url)}`);
  } else {
    aviso('Algo no se pudo confirmar. Espera un par de minutos y ejecuta: npm run configurar -- --revisar');
  }
  decir('\n  Para dar de alta a tu primer cliente, crea su correo y contraseña en:');
  decir(`  ${cian(`https://console.firebase.google.com/project/${id}/authentication/users`)}`);
  decir('  Al entrar por primera vez, la app le muestra su NIP una sola vez.\n');
}

try {
  await principal();
  process.exit(0);
} catch (error) {
  if (!(error instanceof Alto)) throw error;
  decir(`\n${rojo('Se detuvo:')} ${error.message}\n`);
  process.exit(1);
}
