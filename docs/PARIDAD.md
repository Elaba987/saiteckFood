# Auditoría de paridad visual con SaiTeck POS

Se abrieron las dos aplicaciones con los mismos datos y se recorrieron las mismas pantallas
en computadora (1366 px), tableta (820 px) y celular (390 px). En cada una se midieron 17
propiedades por componente: tamaño, márgenes, tipografía, bordes, distribución, posición y
efectos. **Todo lo compartido mide igual, salvo lo que se explica abajo.**

Capturas lado a lado: [acceso, dashboard y productos](paridad/computadora-1.webp) ·
[ventas, proveedores y reportes](paridad/computadora-2.webp) ·
[administración, configuración y usuarios](paridad/computadora-3.webp) ·
[celular](paridad/celular.webp)

| # | Punto | Resultado |
| --- | --- | --- |
| 1 | Sidebar y navegación | Mismo componente, medidas y comportamiento. Dos entradas nuevas |
| 2 | Tarjetas y componentes | Iguales |
| 3 | Dashboard | Igual, con una tarjeta más: Cuentas abiertas |
| 4 | Formularios | Iguales. El de producto agrega campos de menú; lo avanzado va plegado |
| 5 | Tablas | Mismo componente. La de productos muestra foto y categoría junto al nombre |
| 6 | Modales | Mismo componente y medidas; los nuevos usan el mismo |
| 7 | Panel de configuración | Todos los apartados siguen, menos Terminales Mercado Pago. Uno nuevo |
| 8 | Administración de cuentas | Igual |
| 9 | Usuarios y permisos | Igual, con todos los permisos originales, tres nuevos y puestos rápidos |
| 10 | Autenticación | Acceso, perfiles, NIP y bloqueo iguales |
| 11 | Comportamiento adaptable | Mismos cortes y mismo menú en celular y tableta |
| 12 | Consistencia general | Tipografía, espacios, bordes, sombras y transiciones iguales |

## Diferencias y por qué

| Diferencia | Motivo |
| --- | --- |
| Paleta naranja y amarilla | Pedida. Se cambió en las variables del tema, sin duplicar estilos |
| Logotipo con la palabra Food | Identidad propia sobre el mismo símbolo |
| Texto oscuro sobre botones y tarjetas naranjas | El blanco sobre amarillo no se lee bien. La regla de contraste ya existía en `tema.js` |
| Entradas Mesas y Pedidos, y Cocina | Funciones que SaiTeck POS no tiene. Solo aparecen con permiso |
| Tarjeta Cuentas abiertas; la fila de tarjetas crece | Dinero servido y aún no cobrado |
| Catálogo con fotos en Realizar Venta; el botón de efectivo comparte renglón | Vender tocando platillos y elegir entre efectivo, tarjeta y transferencia |
| Filas más altas y botón Agotado en Productos | Foto, categoría y agotar con un toque |
| Permisos Mesas, Cocina y Cancelar | Separan los puestos de un restaurante |
| Sin Mercado Pago (cobro, terminales y conexión) | Instrucción expresa |
| En celular, los avisos salen arriba al tomar un pedido | Abajo tapaban el botón Enviar a cocina |
