// datos-demo.mjs - Fonda ficticia para `npm run demo` y las pruebas de pantalla.
// Correo, contraseña y NIP solo existen en el emulador de esta computadora.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const requerir = createRequire(path.join(AQUI, '..', 'functions', 'index.js'));
const { hashearNIP } = requerir('./nip.js');

export const UID = 'negocio-demo';
export const CUENTA = { correo: 'demo@saiteckfood.test', contrasena: 'demo1234' };
export const PERFILES = [
    { id: 'principal', nombre: 'Administrador Principal', rol: 'administrador', nip: '1111', esPrincipal: true },
    { id: 'ana',   nombre: 'Ana (mesera)',  rol: 'empleado', nip: '2222', permisos: ['mesas'] },
    { id: 'beto',  nombre: 'Beto (mesero)', rol: 'empleado', nip: '3333', permisos: ['mesas'] },
    { id: 'lupe',  nombre: 'Lupe (cocina)', rol: 'empleado', nip: '4444', permisos: ['cocina'] },
    { id: 'carla', nombre: 'Carla (caja)',  rol: 'empleado', nip: '5555', permisos: ['dashboard', 'mesas', 'ventas', 'caja', 'clientes', 'pedidos_cancelar'] }
];

const platillo = (id, nombre, categoria, precioVenta, extra = {}) =>
    ({ id, nombre, categoria, precioVenta, precioCompra: Math.round(precioVenta * 40) / 100, stock: 0, esGranel: false, sinInventario: true, ...extra });

const PRODUCTOS = [
    platillo('corrida', 'Comida corrida', 'Comida', 85, { descripcion: 'Sopa, arroz, guisado, frijoles y agua', opciones: ['Sin arroz', 'Doble frijol', 'Guisado aparte'] }),
    platillo('milanesa', 'Milanesa de pollo', 'Comida', 95, { descripcion: 'Con ensalada y papas' }),
    platillo('enchiladas', 'Enchiladas verdes', 'Comida', 90, { variantes: [{ nombre: 'Pollo', precio: 90 }, { nombre: 'Queso', precio: 85 }], opciones: ['Sin crema', 'Sin cebolla'] }),
    platillo('tacopastor', 'Taco al pastor', 'Antojitos', 18, { opciones: ['Con todo', 'Sin cebolla', 'Sin piña'], receta: [{ productoId: 'tortilla', cantidad: 2 }, { productoId: 'pastor', cantidad: 0.05 }] }),
    platillo('tacobistec', 'Taco de bistec', 'Antojitos', 22, { opciones: ['Con todo', 'Sin cebolla', 'Sin cilantro'] }),
    platillo('quesadilla', 'Quesadilla', 'Antojitos', 28, { variantes: [{ nombre: 'Queso', precio: 28 }, { nombre: 'Flor de calabaza', precio: 35 }, { nombre: 'Chicharrón', precio: 35 }] }),
    platillo('torta', 'Torta de milanesa', 'Antojitos', 60, { opciones: ['Sin chile', 'Sin jitomate'] }),
    platillo('chilaquiles', 'Chilaquiles rojos', 'Antojitos', 70, { opciones: ['Con huevo', 'Con pollo'] }),
    platillo('agua', 'Agua de jamaica', 'Bebidas', 25, { cocina: false, variantes: [{ nombre: 'Vaso', precio: 25 }, { nombre: 'Jarra', precio: 70 }] }),
    platillo('cafe', 'Café de olla', 'Bebidas', 28, { cocina: false }),
    platillo('refresco', 'Refresco 600 ml', 'Bebidas', 25, { cocina: false, sinInventario: false, stock: 24, stockMinimo: 12 }),
    platillo('flan', 'Flan napolitano', 'Postres', 35, { cocina: false, sinInventario: false, stock: 4 }),
    platillo('arrozleche', 'Arroz con leche', 'Postres', 30, { cocina: false, disponible: false }),
    platillo('guacamole', 'Guacamole', 'Extras', 40),
    platillo('tortilla', 'Tortilla de maíz', 'Extras', 0, { esInsumo: true, sinInventario: false, stock: 500, precioCompra: 0.8 }),
    platillo('pastor', 'Carne al pastor', 'Extras', 0, { esInsumo: true, sinInventario: false, esGranel: true, stock: 6, precioCompra: 140 })
];

/** Llena el emulador. Solo funciona contra emuladores: demo.mjs lo comprueba antes. */
export async function sembrar(admin) {
    const db = admin.firestore();
    const marca = admin.firestore.FieldValue.serverTimestamp;
    await admin.auth().createUser({ uid: UID, email: CUENTA.correo, password: CUENTA.contrasena, emailVerified: true });
    const base = db.collection('users').doc(UID);
    await base.set({ accesoTotal: true, creadoEn: marca() });
    for (const { id, nip, ...perfil } of PERFILES) {
        await base.collection('perfiles').doc(id).set({
            ...perfil, esPrincipal: perfil.esPrincipal === true, nipConfigurado: true,
            ...(perfil.esPrincipal && { accesoTotal: true, email: CUENTA.correo }), createdAt: marca()
        });
        await base.collection('seguridad').doc(id).set({ ...await hashearNIP(nip), fallos: 0, rondas: 0, bloqueadoHasta: 0 });
    }
    await base.collection('configuracion').doc('restaurante').set({
        mesas: [...Array.from({ length: 7 }, (_, i) => ({ id: `m${i + 1}`, nombre: `Mesa ${i + 1}` })), { id: 'barra', nombre: 'Barra' }],
        categorias: ['Comida', 'Antojitos', 'Bebidas', 'Postres', 'Extras'], usarCocina: true, updatedAt: marca()
    });
    let clave = 101;
    for (const { id, ...producto } of PRODUCTOS) {
        const archivo = path.join(AQUI, 'fotos-demo', `${id}.webp`);
        const conFoto = fs.existsSync(archivo);
        await base.collection('productos').doc(id).set({
            ...producto, clave, ...(producto.esGranel && { precioKilo: producto.precioVenta }), ...(conFoto && { fotoV: 1 }),
            createdAt: marca(), updatedAt: marca()
        });
        if (conFoto) await base.collection('fotos').doc(id).set({ datos: `data:image/webp;base64,${fs.readFileSync(archivo, 'base64')}`, v: 1, updatedAt: marca() });
        await base.collection('clavesProducto').doc(String(clave)).set({ productoId: id });
        clave++;
    }
    await base.collection('proveedores').doc('tortilleria').set({
        nombre: 'Tortillería La Esperanza', telefono: '', email: '', fechaVisita: '', diasReparto: [], createdAt: marca(), updatedAt: marca()
    });
}
