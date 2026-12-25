# SaiTeck Food V a.1.0: documento de entrega

25 de diciembre de 2026. Base: SaiTeck POS V 1.7.

## Funciones

**Mesas y pedidos**
- Mesas con estado, tiempo y total; pedidos para llevar y a domicilio.
- Menú con fotos, buscador y categorías; presentaciones, opciones y observaciones.
- El pedido sin enviar se conserva aunque se recargue la página.
- Agregar, cambiar o quitar productos; cambiar de mesa; juntar cuentas; pedir la cuenta.
- Aviso al mesero cuando la cocina termina.

**Cocina**
- Los pedidos aparecen solos, con su tiempo. Estados: pendiente, preparando, listo, entregado.
- Marca platillo por platillo, avisa cambios y cancelaciones, y agota productos.
- Lo que no se prepara (por ejemplo, un refresco) no llega a la pantalla.

**Cobro**
- Efectivo con cambio, tarjeta, transferencia y fiado.
- Cuenta completa, por productos, en partes iguales o por montos, combinando métodos.
- Dos cajas no pueden cobrar la misma cuenta, ni cobrarla si le acaban de agregar algo.
- Cancelar exige permiso y queda registrado.

**Productos e inventario**
- Alta rápida con nombre y precio; foto, descripción y presentaciones opcionales.
- Agotado temporal sin borrar el producto.
- Existencias, entradas, bajas con motivo, mínimos y alertas.
- Recetas sencillas: al cobrar se descuentan los ingredientes.

**Lo que ya tenía SaiTeck POS y sigue igual:** dashboard, caja por turnos, retiros, gastos,
fiado, devoluciones, tickets, proveedores, reportes, Excel, administración, usuarios,
apariencia, escáner, licencias, Panel SaiTeck y venta sin conexión.

## Componentes

**Reutilizados:** todos los de interfaz (sidebar, tarjetas, diálogos, avisos, tablas,
formularios) y los módulos de caja, clientes, gastos, proveedores, pedidos a proveedor,
reportes, auditoría, usuarios, sincronización, tema y escáner.

**Nuevos** (`public/js/modules/`):

| Archivo | Qué hace |
| --- | --- |
| `cuentas.js` | Cuentas, pedidos a cocina, pagos parciales y cierre |
| `restaurante.js` | Mesas, categorías y ajustes |
| `fotos.js` | Reduce, guarda y muestra fotografías |
| `catalogoUI.js` | Menú con fotos y elección de presentación |
| `mesasUI.js`, `cocinaUI.js`, `dividirUI.js` | Las tres pantallas |
| `restauranteUI.js`, `camposMenuUI.js` | Configuración, puestos y campos del producto |

## Cambios de arquitectura

- Misma arquitectura y mismas tecnologías. No se agregó ningún servicio.
- La conexión a Firebase vive en un solo archivo: `public/js/config-proyecto.js`.
- Se retiraron las funciones, pantallas y datos de Mercado Pago.
- La demostración local usa los emuladores oficiales de Firebase. `firebase-tools` es una
  dependencia de desarrollo; la app publicada no la incluye.

## Base de datos

Todo sigue dentro de `users/{uid}`. **No hay migraciones que ejecutar**: es una base nueva y
los campos agregados son opcionales.

| Dónde | Qué guarda |
| --- | --- |
| `cuentas` (nueva) | Cuenta abierta, pagos parciales y lo ya cobrado |
| `comandas` (nueva) | Cada envío a cocina y su estado |
| `mesasEstado` (nueva) | Qué cuenta ocupa cada mesa |
| `fotos` (nueva) | Una foto reducida por producto |
| `configuracion/restaurante` (nuevo) | Mesas, categorías y uso de cocina |
| `productos` | `categoria`, `descripcion`, `disponible`, `variantes`, `opciones`, `sinInventario`, `esInsumo`, `cocina`, `receta`, `fotoV` |
| `ventas` | `cuenta` y `pagos`; métodos `transferencia` y `mixto` |

Las reglas (`firestore.rules`) validan las colecciones nuevas en el servidor. No se
necesitan índices.

Para cuidar el costo, cada equipo escucha solo cuentas y pedidos abiertos, y cada foto se
descarga una vez y se guarda en el equipo.

## Configuración necesaria

Un proyecto de Firebase propio y los seis pasos del [README](../README.md#2-ponerla-en-internet).
El ZIP no incluye claves, contraseñas ni datos de ningún negocio.

## Usuarios adicionales por plan

Un restaurante necesita más perfiles que una tienda. Además del administrador principal:

| Plan | SaiTeck POS | SaiTeck Food |
| --- | --- | --- |
| Básico | 1 | 5 |
| Pro | 3 | 8 |
| Licencia completa | 5 | 10 |

Se cambian en `public/js/modules/planes.js` y `functions/planes.js`, siempre en los dos.

## Pruebas

| Grupo | Resultado |
| --- | --- |
| Funciones del servidor | 20 de 20 |
| Reglas de seguridad y módulos, contra el emulador | 83 de 83 |
| Mesas, meseros, cocina y cobro en navegador, con cinco sesiones a la vez | 21 de 21 |
| Menú, recetas, configuración, usuarios, caja, reportes y cuenta nueva en navegador | 14 de 14 |

Incluyen dos meseros en la misma mesa, ocho pedidos simultáneos, dos cajas cobrando a la vez,
mesero y cocina sin internet, y un intento de saltarse los permisos desde la consola.

**No se probó:** un proyecto de Firebase real, celulares y tabletas físicos (se simularon sus
tamaños), la cámara, una impresora ni navegadores distintos de Chrome.

## Limitaciones

- **Tarjeta y transferencia solo se registran.** La app no cobra ni confirma el pago.
- **Sin internet** se pueden tomar pedidos, marcar en cocina y cobrar cuentas completas. Para
  cambiar un pedido enviado, cancelar, recibir pagos parciales, cambiar de mesa o juntar cuentas hace
  falta conexión.
- Sin internet, dos equipos podrían atender la misma mesa sin verse. Al volver la red, los
  pedidos entran; lo que ya no se pueda aplicar se conserva y se avisa.
- Las existencias bajan al cobrar, no al enviar a cocina.
- No incluye propinas, impresión de comandas, facturación ni reservaciones.
- El envío a domicilio guarda nombre, teléfono y dirección, sin rutas ni repartidores.

## Pendientes conocidos

- Heredado de SaiTeck POS: los permisos del servidor van por cuenta, no por dispositivo. Tras
  cambiar los permisos de un perfil, una sesión abierta puede conservarlos hasta dos horas.
- `npm audit` en `functions` no reporta avisos críticos ni altos (corregidos el 25 de diciembre de
  2026). Quedan 11 moderados: un solo aviso de `uuid` heredado por las librerías de Firebase, en una
  función que no usan. Quitarlo exige `firebase-admin` 14, un cambio de versión mayor.
- Términos y Aviso Legal enlazan a la página de SaiTeck POS. Conviene revisarlos por los datos de clientes a domicilio.

## Integraciones propuestas, no implementadas

| Integración | Para qué |
| --- | --- |
| Mercado Pago Point | Cobrar con terminal y confirmar el pago |
| Impresora térmica | Comandas y cuentas en papel |
| Enlace de WhatsApp | Avisar al cliente que su pedido salió |
| Menú público con código QR | Que el cliente vea el menú en su mesa |
| Plataformas de reparto | Recibir pedidos en la misma cocina |
