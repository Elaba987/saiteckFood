// config-proyecto.js - ÚNICO archivo que hay que llenar para conectar SaiTeck Food
// con tu proyecto de Firebase (ver README.md, «Ponerla en internet»).
//
// Dónde se copian: consola de Firebase → Configuración del proyecto → Tus apps →
// app web → «Configuración del SDK». Estos datos identifican al proyecto; no son
// contraseñas. Las contraseñas y claves privadas NUNCA van aquí.
//
// SaiTeck Food usa un proyecto PROPIO. No pongas aquí el de SaiTeck POS: las reglas
// de seguridad se despliegan completas y una app reemplazaría las de la otra.

window.CONFIG_PROYECTO = {
  firebase: {
    apiKey:            'PEGA-AQUI-TU-API-KEY',
    authDomain:        'PEGA-AQUI-TU-PROYECTO.firebaseapp.com',
    projectId:         'PEGA-AQUI-TU-PROYECTO',
    storageBucket:     'PEGA-AQUI-TU-PROYECTO.firebasestorage.app',
    messagingSenderId: 'PEGA-AQUI-TU-SENDER-ID',
    appId:             'PEGA-AQUI-TU-APP-ID'
  },
  region: 'us-central1'      // región de las Cloud Functions (functions/index.js)
};

/** Dirección de una Cloud Function del proyecto configurado */
window.urlFuncion = (nombre) => {
  const c = window.CONFIG_PROYECTO;
  // demo: lo pone el servidor local de `npm run demo` (herramientas/demo.mjs)
  return c.demo ? `${window.location.origin}/__funciones/${nombre}`
                : `https://${c.region}-${c.firebase.projectId}.cloudfunctions.net/${nombre}`;
};

/** ¿Ya se llenaron los datos de arriba? */
window.proyectoConfigurado = () => window.CONFIG_PROYECTO.demo === true
  || !Object.values(window.CONFIG_PROYECTO.firebase).some(v => String(v).includes('PEGA-AQUI'));
