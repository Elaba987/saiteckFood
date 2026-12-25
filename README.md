# SaiTeck Food

Pedidos, mesas, cocina, caja e inventario para fondas, taquerías, cafeterías y negocios
de comida pequeños. Es una aplicación aparte, construida sobre SaiTeck POS V 1.7.

Funciona en el navegador de computadora, tableta y celular, y se puede instalar como app.

## 1. Probarla en tu computadora

Necesitas:

- [Node.js 22](https://nodejs.org) o más nuevo
- [Java](https://adoptium.net) 11 a 21 (lo usa la base de datos de prueba)
- Internet la primera vez, para descargar las dependencias

Desde esta carpeta:

```bash
npm install
npm run demo
```

Abre **http://localhost:5173** y entra con:

| Dato | Valor |
| --- | --- |
| Correo | `demo@saiteckfood.test` |
| Contraseña | `demo1234` |

| Perfil | NIP | Qué ve |
| --- | --- | --- |
| Administrador Principal | 1111 | Todo |
| Ana (mesera) | 2222 | Mesas y Pedidos |
| Beto (mesero) | 3333 | Mesas y Pedidos |
| Lupe (cocina) | 4444 | Cocina |
| Carla (caja) | 5555 | Dashboard, Mesas, Venta |

Para ver a un mesero y a la cocina al mismo tiempo, abre dos ventanas: cada una elige su
perfil. Los datos son ficticios, viven solo en tu computadora y se borran al cerrar con
`Ctrl+C`. La demostración no se conecta a ningún proyecto real.

En la demostración puedes cortar la red con la app abierta y seguir trabajando. Abrirla desde
cero sin internet, e instalarla como app, solo funciona ya publicada.

Si el puerto está ocupado: `PUERTO=5174 npm run demo` (en Windows PowerShell:
`$env:PUERTO=5174; npm run demo`).

## 2. Ponerla en internet

SaiTeck Food necesita **su propio proyecto de Firebase**. No uses el de SaiTeck POS ni el de
otra app de la familia: las reglas y funciones de una reemplazarían a las de la otra.

Necesitas Node.js 22 o más nuevo y una cuenta de Google. Desde esta carpeta, en PowerShell:

```powershell
npm.cmd run configurar
```

(En Mac o Linux: `npm run configurar`). El asistente instala lo que falte, inicia tu sesión,
crea el proyecto, llena `public/js/config-proyecto.js` y `.firebaserc`, crea la base de datos,
publica reglas, funciones y página, y al final comprueba cada parte. Pregunta antes de crear
el proyecto y se niega a usar uno que ya sea de SaiTeck POS o de otra app de la familia.

Hay cosas que se hacen en la página de Firebase. El asistente abre el enlace, espera y comprueba:

1. **Plan Blaze** (pago por uso). Lo exigen las Cloud Functions; pon una alerta de presupuesto.
2. **Acceso con correo y contraseña**: encender un interruptor.
3. **Tu cuenta de administración** (opcional), para usar el Panel SaiTeck.

Si se interrumpe o algo falla, ejecuta el mismo comando: sigue desde donde se quedó y no
duplica ni borra nada. No usa gcloud. Con una cuenta de Google de empresa u organización,
puede hacer falta dar un permiso a mano; si pasa, el asistente dice cuál y dónde.

| Para | Comando |
| --- | --- |
| Revisar cómo está todo, sin cambiar nada | `npm.cmd run configurar -- --revisar` |
| Publicar cambios después | `npm.cmd run publicar` |

### Dar de alta un negocio

1. En **Authentication → Usuarios** agrega el correo y la contraseña del negocio (o
   créalo desde el Panel SaiTeck).
2. El dueño entra con esos datos. La app crea su administrador y le muestra su NIP **una
   sola vez**.
3. En **Configuración → Mesas, cocina y menú** agrega las mesas. En **Productos**, el menú.
4. En **Configuración → Gestión de usuarios** crea a su equipo con los puestos rápidos
   Mesero, Cocina o Cajero.

Una cuenta nueva empieza en plan Básico. El plan se cambia en el Panel SaiTeck o en el
documento `users/{uid}` con `accesoTotal: true` (Pro) o `licenciaCompleta: true`.

## 3. Pruebas

```bash
npm test                 # funciones del servidor, reglas y módulos
```

Cierra antes la demostración, porque usan el mismo puerto. Las pruebas de pantalla son
opcionales y se explican en [pruebas/README.md](pruebas/README.md).

## 4. Qué hay en cada carpeta

| Ruta | Contenido |
| --- | --- |
| `public/` | La aplicación: `index.html`, estilos, imágenes y módulos (sin compilación) |
| `public/js/modules/` | Un archivo por área: ventas, productos, cuentas, cocina… |
| `functions/` | Cloud Functions: NIP y permisos, licencias, paquetes |
| `firestore.rules` | Seguridad de la base de datos |
| `herramientas/` | La demostración, sus datos ficticios y el asistente de Firebase |
| `pruebas/` | Pruebas de reglas, módulos y pantallas |
| `docs/` | [Entrega](docs/ENTREGA.md), [auditoría del código](docs/AUDITORIA.md) y [paridad visual](docs/PARIDAD.md) |

No hay paso de compilación: los archivos de `public/` son los que se publican. Al cambiar
algo, sube `version.js`, `VERSION` en `sw.js` y el Log de Actualización.
