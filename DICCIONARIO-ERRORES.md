# Diccionario de códigos de error de SaiTeck Food

Versión V a.1.0. Generado desde `public/js/modules/errores.js`: si se agrega un código ahí, se vuelve a generar este archivo.

## Cómo leer un código

Cuando algo falla, el usuario ve un mensaje claro y al final un código, por ejemplo:

> No se pudo abrir la caja. Verifica tu conexión e intenta de nuevo. (Código CAJ-001-R)

- **CAJ-001** es la operación: qué se estaba haciendo (abrir la caja).
- **R** es la causa: por qué falló (red).

Los avisos de reglas de negocio (por ejemplo "El pago es insuficiente" o "Stock insuficiente") no llevan código: el usuario mismo puede corregirlos.

En la consola del navegador (F12) cada error aparece con el mismo código entre corchetes, por ejemplo `[CAJ-001-R]`, junto con el detalle técnico.

## Causas (letra final)

| Letra | Causa | Qué suele resolverlo |
|---|---|---|
| R | Red: sin internet, servidor sin respuesta o tiempo agotado | Revisar internet y reintentar. Las ventas en efectivo se guardan sin conexión. |
| P | Permiso: la sesión expiró, el perfil no tiene permiso o las reglas de seguridad lo rechazaron | Cerrar sesión y volver a entrar; revisar el permiso del perfil o el NIP del administrador. |
| C | Cuota: se alcanzó un límite de uso del servicio (Firebase) | Esperar unos minutos. Si se repite, revisar las cuotas del proyecto en Firebase. |
| D | Datos: el registro no existe, ya existe o tiene datos que el servidor no acepta | Revisar que el registro exista y sus datos. Recargar la página por si la lista estaba desactualizada. |
| X | Conflicto: otro dispositivo cambió el mismo dato al mismo tiempo | Reintentar: otro dispositivo cambió el mismo dato al mismo tiempo. |
| S | Servidor: error interno de Firebase o de las Cloud Functions | Reintentar más tarde; revisar los logs de Cloud Functions. |
| N | Navegador: el dispositivo bloqueó la función (cámara, almacenamiento, portapapeles) | Dar permiso en el navegador (cámara, almacenamiento) o usar otro navegador. |
| E | Error de la aplicación no clasificado (revisar la consola con el código) | Revisar la consola del navegador con el código y reportarlo para corregirlo. |

## Operaciones

### GEN: General

Soporte: Pedir pasos exactos y hora. Revisar la consola del navegador (F12) buscando el código entre corchetes.

| Código | Qué falló |
|---|---|
| GEN-001 | Error inesperado de la aplicación (no atrapado por ninguna pantalla) |
| GEN-002 | Error inesperado al guardar o leer datos (operación sin código propio) |
| GEN-003 | No se pudieron cargar los datos del negocio al entrar con un perfil |

### SES: Sesión

Soporte: Confirmar correo y contraseña en Firebase Authentication; revisar si la cuenta está deshabilitada.

| Código | Qué falló |
|---|---|
| SES-001 | No se pudo iniciar sesión (correo o contraseña, o sin conexión) |
| SES-002 | No se pudo cerrar la sesión |
| SES-003 | No se pudo leer el plan de la cuenta (se usa el último conocido) |

### PER: Perfiles y NIP

Soporte: Revisar la función de NIP en los logs de Cloud Functions y que el perfil exista en users/{uid}/usuarios.

| Código | Qué falló |
|---|---|
| PER-001 | No se pudo validar la autorización con NIP |
| PER-002 | No se pudo actualizar el NIP |
| PER-003 | No se pudo crear el administrador principal |
| PER-004 | No se pudo crear el perfil |
| PER-005 | No se pudo actualizar el perfil |
| PER-006 | No se pudo eliminar el perfil |
| PER-007 | No se pudo cargar la lista de perfiles |
| PER-008 | No se pudo verificar el NIP |

### VEN: Ventas

Soporte: Revisar en Reportes si la venta quedó registrada antes de pedir que la repitan. El carrito se conserva.

| Código | Qué falló |
|---|---|
| VEN-001 | No se pudo comprobar el inventario antes de cobrar |
| VEN-002 | No se pudo confirmar la venta (el carrito se conserva) |
| VEN-003 | No se pudo registrar la devolución |
| VEN-004 | Una venta hecha sin conexión fue rechazada al sincronizar |

### CAJ: Caja

Soporte: Revisar users/{uid}/turnos y retiros. Un turno cerrado no se puede modificar (regla A-03).

| Código | Qué falló |
|---|---|
| CAJ-001 | No se pudo abrir la caja |
| CAJ-002 | No se pudo registrar el retiro |
| CAJ-003 | No se pudo anular el retiro |
| CAJ-004 | No se pudo cerrar la caja (corte) |

### CLI: Clientes y fiado

Soporte: Revisar users/{uid}/clientes y abonos. Eliminar exige saldo en cero y permiso con NIP.

| Código | Qué falló |
|---|---|
| CLI-001 | No se pudo registrar el cliente |
| CLI-002 | No se pudo actualizar el cliente |
| CLI-003 | No se pudo eliminar el cliente |
| CLI-004 | No se pudo registrar el abono |
| CLI-005 | No se pudo anular el abono |

### GAS: Gastos

Soporte: Revisar users/{uid}/gastos.

| Código | Qué falló |
|---|---|
| GAS-001 | No se pudo registrar el gasto |
| GAS-002 | No se pudo anular el gasto |

### PRD: Productos e inventario

Soporte: Revisar users/{uid}/productos y el permiso del perfil (crear, editar, precios, eliminar).

| Código | Qué falló |
|---|---|
| PRD-001 | No se pudieron crear los códigos de barras |
| PRD-002 | No se pudo registrar el producto |
| PRD-003 | No se pudo actualizar el producto |
| PRD-004 | No se pudo registrar la mercancía (entrada de stock) |
| PRD-005 | No se pudieron cargar los productos (importación) |
| PRD-006 | No se pudo eliminar el producto |
| PRD-007 | No se pudo registrar la baja de mercancía (merma) |
| PRD-008 | No se pudo cambiar la disponibilidad de un producto |

### PRV: Proveedores

Soporte: Revisar users/{uid}/proveedores y el permiso del perfil.

| Código | Qué falló |
|---|---|
| PRV-001 | No se pudo registrar el proveedor |
| PRV-002 | No se pudo actualizar el proveedor |
| PRV-003 | No se pudo eliminar el proveedor |
| PRV-004 | No se pudo marcar la visita del proveedor |
| PRV-005 | No se pudo programar la visita del proveedor |
| PRV-006 | No se pudo vincular el producto al proveedor |
| PRV-007 | No se pudo desvincular el producto del proveedor |
| PRV-008 | No se pudo crear la lista frecuente |
| PRV-009 | No se pudo actualizar la lista frecuente |
| PRV-010 | No se pudo eliminar la lista frecuente |

### PED: Pedidos

Soporte: Revisar users/{uid}/pedidos. Completar un pedido es atómico: si falla, no cambió nada.

| Código | Qué falló |
|---|---|
| PED-001 | No se pudo crear el pedido |
| PED-002 | No se pudo actualizar el pedido |
| PED-003 | No se pudo eliminar el pedido |
| PED-004 | No se pudo completar el pedido (no se modificó el pedido ni el stock) |

### REP: Reportes

Soporte: Revisar users/{uid}/totalesDiarios. Los últimos días siguen visibles con detalle.

| Código | Qué falló |
|---|---|
| REP-001 | No se pudieron leer los totales diarios del periodo |

### CFG: Configuración

Soporte: Solo un administrador con conexión cambia ajustes. Revisar users/{uid}/configuracion.

| Código | Qué falló |
|---|---|
| CFG-001 | No se pudo guardar un ajuste de venta |
| CFG-002 | No se pudo guardar la meta de ventas |
| CFG-003 | No se pudo guardar el tema o los colores |
| CFG-004 | No se pudieron guardar los ajustes del restaurante |

### CTA: Mesas, pedidos y cocina

Archivos: `cuentas.js`, `mesasUI.js`, `cocinaUI.js`, `dividirUI.js`

| Código | Qué falló |
| --- | --- |
| CTA-001 | No se pudo enviar el pedido |
| CTA-002 | No se pudo modificar el pedido enviado |
| CTA-003 | No se pudo cambiar el estado del pedido en cocina |
| CTA-004 | No se pudo cambiar la cuenta de mesa o unir cuentas |
| CTA-005 | No se pudo cancelar la cuenta |
| CTA-006 | No se pudo registrar o quitar un pago parcial |
| CTA-007 | Un pedido hecho sin conexión fue rechazado al sincronizar |

### FOT: Fotografías del menú

Archivo: `fotos.js`

| Código | Qué falló |
| --- | --- |
| FOT-001 | No se pudo guardar la fotografía de un producto |

### ESC: Escáner

Soporte: Permisos de cámara del navegador; usar HTTPS. Alternativa: lector físico o escribir la clave.

| Código | Qué falló |
|---|---|
| ESC-001 | Permiso de cámara denegado |
| ESC-002 | No se encontró ninguna cámara |
| ESC-003 | La cámara está ocupada por otra aplicación |
| ESC-004 | No se pudo abrir la cámara |

### PAQ: Paquetes de productos

Soporte: Revisar la función paquetesProductos en los logs de Cloud Functions.

| Código | Qué falló |
|---|---|
| PAQ-001 | No se pudo contactar al servidor de paquetes |
| PAQ-002 | No se pudo marcar el paquete como cargado |
| PAQ-003 | No se pudieron leer los paquetes de la cuenta |

### PNL y LIC: Panel SaiTeck y licencias

Soporte: Revisar la función panelSaiTeck en los logs de Cloud Functions.

| Código | Qué falló |
|---|---|
| PNL-001 | No se pudo contactar al servidor del Panel SaiTeck |
| PNL-002 | No se pudo enviar el correo para cambiar la contraseña |
| LIC-001 | No se pudo activar la licencia permanente |

### SYN: Sincronización

Soporte: Pedir recargar la página. Si se repite, revisar reglas de Firestore y cuotas del proyecto.

| Código | Qué falló |
|---|---|
| SYN-001 | No se pudo activar el modo sin conexión en este navegador |
| SYN-002 | Una escucha de datos en tiempo real se detuvo |
