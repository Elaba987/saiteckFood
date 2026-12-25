# Pruebas de SaiTeck Food

Prueban `firestore.rules` y los módulos reales del navegador (`public/js/modules`)
contra el **emulador de Firestore**, sin tocar la base de producción.

| Archivo | Qué prueba |
| --- | --- |
| `reglas.test.mjs` | Aislamiento entre cuentas, historial de solo agregar, permisos por NIP (claims), cortes de caja, contadores, devoluciones, ventas con importes negativos y clientes |
| `modulos.test.mjs` | Venta, reintento sin duplicar, existencias, devoluciones, corte de caja, fiado y abonos, códigos internos, venta sin conexión rechazada (A-02), productos a granel antiguos (A-09) |
| `v15.test.mjs` | Correcciones de la V 1.5: hallazgos B-01 a B-06 y A-11 a A-15, límites de captura, granel agrupado y clave repetida |
| `food.test.mjs` | Cuentas, mesas, cocina, división, pagos parciales, corte, concurrencia, trabajo sin conexión, menú, recetas, fotos y sus reglas |
| `panel.test.mjs` | Panel SaiTeck (V 1.7): clientes, pagos, plan, claves de licencia, solicitudes de la página de ventas y reglas de esas colecciones |
| `sincronizacion.test.mjs` | Sincronización incremental (costos): primera lectura completa, después caché + solo cambios, escrituras locales al instante, borrados de otro dispositivo por su marca en `eliminados`, reglas de las marcas y vuelta a lectura completa si el caché perdió datos |
| `navegador/` | Pruebas de pantalla con un navegador real (opcionales, ver abajo) |
| `entorno.mjs` | Prepara Node para cargar los módulos del navegador y los conecta al emulador |

## Cómo correrlas

Requisitos: Node 22 y Java 11–21 (el emulador de Firestore es Java; firebase-tools 13 lo descarga solo).

```bash
cd functions && npm install   # panel.test.mjs usa las funciones reales
cd ../pruebas
npm install
npm test
```

`npm test` levanta el emulador, corre todas las suites y lo apaga. Las pruebas de
las Cloud Functions siguen en `functions/` (`cd functions && npm test`).

Desde la raíz del proyecto, `npm test` hace todo lo anterior. Cierra antes `npm run demo`:
usan el mismo puerto.

## Pruebas de pantalla (opcionales)

Abren un navegador real contra la demostración. Playwright no viene como dependencia:

```bash
npm install --no-save playwright
npx playwright install chromium
npm run demo                # en una ventana
npm run test:navegador      # en otra
```

`restaurante.cjs` usa cinco sesiones a la vez (dos meseros, cocina, caja y administrador).
`administracion.cjs` revisa menú, recetas, configuración, usuarios, caja, reportes y una
cuenta nueva. Cada una reinicia los datos de la demostración.
