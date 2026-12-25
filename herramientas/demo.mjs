// demo.mjs - SaiTeck Food completo en tu computadora, con datos ficticios
//
//   npm run demo      abre http://localhost:5173
//
// Usa los emuladores oficiales de Firebase (sesión y base de datos), las reglas
// de seguridad reales y las mismas Cloud Functions de producción. No se conecta a
// ningún proyecto ni guarda nada al cerrar.
//
// `firebase emulators:exec` arranca los emuladores y define sus direcciones en
// FIRESTORE_EMULATOR_HOST y FIREBASE_AUTH_EMULATOR_HOST antes de llamar a este archivo.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sembrar, CUENTA, PERFILES } from './datos-demo.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLICO = path.join(RAIZ, 'public');
const PUERTO = Number(process.env.PUERTO) || 5173;
const { FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST, GCLOUD_PROJECT = 'demo-saiteck-food' } = process.env;

// Sin emuladores este programa hablaría con un proyecto real: no arranca
if (!FIRESTORE_EMULATOR_HOST || !FIREBASE_AUTH_EMULATOR_HOST || !GCLOUD_PROJECT.startsWith('demo-')) {
    console.error('Ejecuta la demostración con: npm run demo');
    process.exit(1);
}
process.env.GOOGLE_CLOUD_PROJECT = GCLOUD_PROJECT;

const requerir = createRequire(path.join(RAIZ, 'functions', 'index.js'));
const express = requerir('express');
const funciones = requerir('./index.js');
const admin = requerir('firebase-admin');

await sembrar(admin);

const app = express();
app.use('/__funciones/:nombre', express.json({ limit: '6mb' }), (req, res) => {
    const funcion = funciones[req.params.nombre];
    if (typeof funcion !== 'function') { res.status(404).json({ error: 'Función desconocida' }); return; }
    funcion(req, res);
});
// El mismo archivo de configuración, pero apuntando a los emuladores
app.get('/js/config-proyecto.js', (_req, res) => {
    const puerto = direccion => Number(direccion.split(':').pop());
    res.type('js').set('Cache-Control', 'no-store').send(
        fs.readFileSync(path.join(PUBLICO, 'js', 'config-proyecto.js'), 'utf8') + `
Object.assign(window.CONFIG_PROYECTO, {
  demo: true,
  puertos: { firestore: ${puerto(FIRESTORE_EMULATOR_HOST)}, auth: ${puerto(FIREBASE_AUTH_EMULATOR_HOST)} },
  firebase: { apiKey: 'demo', authDomain: 'localhost', projectId: '${GCLOUD_PROJECT}', appId: 'demo' }
});`);
});
app.use(express.static(PUBLICO, { setHeaders: res => res.set('Cache-Control', 'no-store') }));

const servidor = app.listen(PUERTO, '127.0.0.1', () => {
    console.log(`
  SaiTeck Food · demostración con datos ficticios

    Abre        http://localhost:${PUERTO}
    Correo      ${CUENTA.correo}
    Contraseña  ${CUENTA.contrasena}

    Perfiles y NIP:
${PERFILES.map(p => `      ${p.nombre.padEnd(26)} ${p.nip}`).join('\n')}

    Para ver mesero y cocina a la vez, abre otra ventana (cada una elige su perfil).
    Ctrl+C para terminar. Los datos se borran al cerrar.
`);
});
servidor.on('error', error => {
    console.error(error.code === 'EADDRINUSE'
        ? `El puerto ${PUERTO} está ocupado: cierra la otra demostración o usa otro, por ejemplo PUERTO=5174 npm run demo`
        : error);
    process.exit(1);
});
