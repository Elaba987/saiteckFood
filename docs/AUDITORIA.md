# Auditoría del código de SaiTeck POS V 1.7

Qué se encontró en cada área y qué se hizo con ella en SaiTeck Food.

- **Reutilizable**: se usa igual.
- **Adaptable**: se conserva y se le agregó o ajustó algo.
- **Nueva**: no existía.

| # | Área | Qué hay en SaiTeck POS | Clasificación | En SaiTeck Food |
| --- | --- | --- | --- | --- |
| 1 | Arquitectura | JavaScript con módulos ES, sin framework ni compilación; PWA; Firebase | Reutilizable | Igual, mismas versiones |
| 2 | Carpetas | `public`, `functions`, `pruebas`, reglas en la raíz | Reutilizable | Igual, más `herramientas` y `docs` |
| 3 | Componentes | Tarjetas, diálogos, avisos, tablas, chips, insignias en `ui.js` y `dialogos.js` | Reutilizable | Las pantallas nuevas se arman con ellos |
| 4 | Navegación | Sidebar con secciones según permisos | Adaptable | Dos entradas más: Mesas y Pedidos, Cocina |
| 5 | Usuarios y permisos | Una cuenta por negocio, perfiles con NIP verificado en el servidor, permisos por perfil | Adaptable | Tres permisos y tres puestos rápidos |
| 6 | Ventas | Carrito, efectivo, tarjeta, fiado, espera, devoluciones, ticket | Adaptable | Catálogo con fotos, transferencia, pago mixto y cobro de cuentas |
| 7 | Productos | Alta, edición, clave, granel, importación | Adaptable | Categoría, foto, presentaciones, opciones, agotado, receta |
| 8 | Inventario | Existencias, entradas, bajas, mínimos, "por pedir" | Adaptable | Platillos sin conteo e ingredientes que bajan por receta |
| 9 | Reportes | Por día, rango, mes y año; ventas, compras y flujo; Excel | Adaptable | Reconocen transferencia, pago mixto y recetas |
| 10 | Configuración | Cuenta, meta, ajustes de venta, apariencia, usuarios, soporte | Adaptable | Un apartado más: Mesas, cocina y menú |
| 11 | Persistencia y sincronización | Firestore con caché local, lectura incremental, transacciones con respaldo sin conexión | Reutilizable | Las cuentas y pedidos usan el mismo `storage.js` |
| 12 | Integraciones | Mercado Pago Point; escáner ZXing | Eliminada / Reutilizable | Mercado Pago se retiró por instrucción; el escáner sigue |
| 13 | Reglas de negocio | Sin duplicados, precios validados, caja por turno, auditoría | Reutilizable | Iguales, y aplicadas también a las cuentas |
| 14 | Estilos | `styles.css`, `glass.css` y variables de `tema.js` | Adaptable | Cambian los valores de las variables; un bloque nuevo al final |
| 15 | Funciones adaptables | "Ventas en espera", pedidos a proveedor, corte de caja, tiempo real | Adaptable | Base de cuentas abiertas, comandas y pagos parciales |

**Nuevas:** mesas, cuentas, comandas a cocina, pantalla de cocina, división de cuentas,
pagos parciales, fotografías, recetas y demostración local.

SaiTeck POS no se modificó.
