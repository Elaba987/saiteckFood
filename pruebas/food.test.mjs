// food.test.mjs - Cuentas, mesas, cocina, cobro y catálogo contra las reglas reales.
// Cada «equipo» es un juego de módulos propio conectado a la misma cuenta.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { crearEntorno, usarCuenta, claimsDe, uidNuevo, perfilEnUso, modulo, sembrar } from './entorno.mjs';

let entorno, M, uid, db;
const MESA1 = { id: 'm1', nombre: 'Mesa 1' }, MESA2 = { id: 'm2', nombre: 'Mesa 2' };
const TACO  = { id: 'taco', clave: 1, nombre: 'Taco', precioCompra: 6, precioVenta: 18, sinInventario: true };
const AGUA  = { id: 'agua', clave: 2, nombre: 'Agua', precioCompra: 5, precioVenta: 20, stock: 10, cocina: false,
    variantes: [{ nombre: 'Chica', precio: 20 }, { nombre: 'Grande', precio: 35 }] };
const CARNE = { id: 'carne', clave: 3, nombre: 'Carne', precioCompra: 200, precioVenta: 0.01, stock: 5, esGranel: true, esInsumo: true };
const TORTA = { id: 'torta', clave: 4, nombre: 'Torta', precioCompra: 0, precioVenta: 60, sinInventario: true, receta: [{ productoId: 'carne', cantidad: 0.15 }] };

before(async () => {
    entorno = await crearEntorno();
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
    const [cuentas, ventas, productos, restaurante, caja, util, auditoria] = await Promise.all(
        ['cuentas.js', 'ventas.js', 'productos.js', 'restaurante.js', 'caja.js', 'util.js', 'auditoria.js'].map(modulo));
    M = { ...cuentas, ...ventas, ...productos, ...restaurante, ...caja, ...util, ...auditoria };
});
after(() => entorno?.cleanup());

const equipos = [];
/** Un equipo: módulos propios, con sus escuchas ya cargadas */
async function equipo() {
    const e = {
        productos: new M.ProductosManager(), ventas: new M.VentasManager(), cuentas: new M.CuentasManager(),
        restaurante: new M.RestauranteManager(), auditoria: new M.AuditoriaManager()
    };
    e.ventas.setProductosManager(e.productos); e.ventas.setCuentasManager(e.cuentas); e.ventas.setAuditoriaManager?.(e.auditoria);
    e.cuentas.setVentasManager(e.ventas); e.cuentas.setRestauranteManager(e.restaurante); e.cuentas.setAuditoriaManager(e.auditoria);
    await e.productos.iniciarEscucha();
    await e.cuentas.iniciarEscucha();
    equipos.push(e);
    return e;
}
const esperar = async (condicion, que = 'condición') => {
    for (let i = 0; i < 200; i++) { if (condicion()) return; await new Promise(r => setTimeout(r, 25)); }
    assert.fail(`No se cumplió: ${que}`);
};
const pedir = (e, mesa, renglones, extra = {}) => e.cuentas.enviar({ id: e.cuentas.nuevoIdEnvio(), modalidad: 'mesa', mesa, renglones, ...extra });
const tacos = (n, op) => M.crearRenglon(TACO, { cantidad: n, ...op });
const doc = (col, id) => db.doc(`users/${uid}/${col}/${id}`).get().then(s => s.data());
const claims = (o) => { db = usarCuenta(entorno, uid, claimsDe(o)); };
/** Cobra una cuenta completa */
async function cobrar(e, cuentaId, opciones = {}, seleccion = null) {
    const ctx = e.cuentas.contextoDeCobro(cuentaId, seleccion);
    assert.equal(ctx.success, true, ctx.message);
    const r = e.ventas.cargarCuenta(ctx);
    assert.equal(r.success, true, r.message);
    return e.ventas.finalizarVenta(opciones);
}

beforeEach(async () => {
    while (equipos.length) { const e = equipos.pop(); e.productos.detenerEscucha(); e.cuentas.detenerEscucha(); }
    localStorage.clear?.();
    uid = uidNuevo('food');
    navigator.onLine = true;
    claims();
    perfilEnUso();
    await sembrar(entorno, async f => {
        const { serverTimestamp } = globalThis.firebase.firestore.FieldValue;
        for (const { id, ...p } of [TACO, AGUA, CARNE, TORTA]) await f.doc(`users/${uid}/productos/${id}`).set({ stock: 0, ...p, updatedAt: serverTimestamp(), createdAt: serverTimestamp() });
    });
});

// ─── Pedidos y mesas ───

test('un pedido abre la cuenta de la mesa, llega a cocina y se numera', async () => {
    const mesero = await equipo(), cocina = await equipo();
    const r = await pedir(mesero, MESA1, [tacos(3, { nota: 'sin cebolla' }), M.crearRenglon(AGUA, { variante: 'Grande' })]);
    assert.equal(r.success, true, r.message);
    assert.equal(r.folio, '1');
    await esperar(() => cocina.cuentas.pedidosDeCocina().length === 1, 'la cocina recibe el pedido');
    const k = cocina.cuentas.pedidosDeCocina()[0];
    assert.equal(k.mesaNombre, 'Mesa 1');
    assert.equal(k.renglones[0].nota, 'sin cebolla');
    assert.equal(k.renglones[1].nombre, 'Agua (Grande)');
    assert.equal(k.estado, 'pendiente');
    assert.equal(mesero.cuentas.totales(r.cuentaId).total, 3 * 18 + 35);
});

test('reintentar el mismo envío no lo duplica', async () => {
    const e = await equipo();
    const envio = { id: e.cuentas.nuevoIdEnvio(), modalidad: 'mesa', mesa: MESA1, renglones: [tacos(1)] };
    await e.cuentas.enviar(envio);
    const otra = await e.cuentas.enviar(envio);
    assert.equal(otra.yaEnviado, true);
    const todas = await db.collection(`users/${uid}/comandas`).get();
    assert.equal(todas.size, 1);
    assert.equal((await db.collection(`users/${uid}/cuentas`).get()).size, 1);
});

test('dos meseros abren la misma mesa a la vez: una sola cuenta con los dos pedidos', async () => {
    const a = await equipo(), b = await equipo();
    const [r1, r2] = await Promise.all([pedir(a, MESA1, [tacos(1)]), pedir(b, MESA1, [tacos(2)])]);
    assert.ok(r1.success && r2.success, r1.message || r2.message);
    assert.equal(r1.cuentaId, r2.cuentaId);
    assert.notEqual(r1.folio, r2.folio);
    assert.equal((await doc('cuentas', r1.cuentaId)).envios, 2);
});

test('ocho pedidos simultáneos de varios equipos: ninguno se pierde ni repite folio', async () => {
    const eqs = [await equipo(), await equipo(), await equipo(), await equipo()];
    const rs = await Promise.all(eqs.flatMap((e, i) => [0, 1].map(j => pedir(e, { id: `x${i}${j}`, nombre: `X${i}${j}` }, [tacos(1)]))));
    assert.ok(rs.every(r => r.success), JSON.stringify(rs.filter(r => !r.success)));
    assert.equal(new Set(rs.map(r => r.folio)).size, 8);
    await esperar(() => eqs[0].cuentas.pedidosDeCocina().length === 8, 'los ocho llegan');
});

test('para llevar y a domicilio; la dirección es obligatoria a domicilio', async () => {
    const e = await equipo();
    const base = { renglones: [tacos(1)] };
    const llevar = await e.cuentas.enviar({ ...base, id: e.cuentas.nuevoIdEnvio(), modalidad: 'llevar', cliente: 'Ana' });
    assert.equal(llevar.success, true, llevar.message);
    const sin = await e.cuentas.enviar({ ...base, id: e.cuentas.nuevoIdEnvio(), modalidad: 'domicilio', cliente: 'Luis' });
    assert.match(sin.message, /dirección/);
    const con = await e.cuentas.enviar({ ...base, id: e.cuentas.nuevoIdEnvio(), modalidad: 'domicilio', cliente: 'Luis', direccion: 'Calle 1' });
    assert.equal(con.success, true, con.message);
    await esperar(() => e.cuentas.obtenerAbiertas().length === 2);
    assert.equal(M.etiquetaCuenta(e.cuentas.obtenerCuenta(llevar.cuentaId)), 'Para llevar · Ana');
});

test('modificar mientras está pendiente no pide permiso; con la cocina trabajando, sí', async () => {
    const e = await equipo();
    const r = await pedir(e, MESA1, [tacos(3)]);
    await esperar(() => e.cuentas.comandas.length === 1);
    claims({ rol: 'empleado', cancelar: false });
    perfilEnUso({ id: 'mes', nombre: 'Mesero', rol: 'empleado', permisos: ['mesas'] });
    const m = await equipo();
    const k = m.cuentas.comandas[0], rid = k.renglones[0].id;
    const ok = await m.cuentas.modificar(k.id, { [rid]: { cantidad: 2, nota: 'con todo' } });
    assert.equal(ok.success, true, ok.message);
    await esperar(() => m.cuentas.totales(r.cuentaId).total === 36);
    assert.equal(m.cuentas.comandas[0].renglones[0].cancelada, 1);
    assert.equal((await m.cuentas.cambiarEstado(k.id, 'preparando')).success, true);
    await esperar(() => m.cuentas.comandas[0].estado === 'preparando');
    const no = await m.cuentas.modificar(k.id, { [rid]: { cantidad: 0 } });
    assert.equal(no.success, false);
    assert.equal(no.sinPermiso, true);
    // Y las reglas lo impiden aunque se salte la pantalla
    await assertFails(db.doc(`users/${uid}/comandas/${k.id}`).update({ renglones: [] }));
    await assertFails(db.doc(`users/${uid}/comandas/${k.id}`).update({ estado: 'pendiente' }));
    await assertFails(db.doc(`users/${uid}/comandas/${k.id}`).update({ estado: 'cancelada' }));
    await assertFails(db.doc(`users/${uid}/cuentas/${r.cuentaId}`).update({ estado: 'cancelada', abierta: false }));
    await assertFails(db.doc(`users/${uid}/cuentas/${r.cuentaId}`).update({ estado: 'cobrada', abierta: false }));
    await assertFails(db.doc(`users/${uid}/comandas/${k.id}`).delete());
    // Con permiso sí, y la cocina ve el aviso
    claims(); perfilEnUso();
    const jefe = await equipo();
    const si = await jefe.cuentas.modificar(k.id, { [rid]: { cantidad: 0 } });
    assert.equal(si.success, true, si.message);
    assert.equal(si.cuentaCerrada, true);
    await esperar(() => jefe.cuentas.pedidosDeCocina()[0]?.estado === 'cancelada', 'cocina ve la cancelación');
    await jefe.cuentas.enterarCancelacion(k.id);
    await esperar(() => jefe.cuentas.comandas.length === 0);
});

test('quitar todo de un pedido pendiente cierra la cuenta vacía sin permiso especial', async () => {
    claims({ rol: 'empleado', cancelar: false });
    perfilEnUso({ rol: 'empleado', permisos: ['mesas'] });
    const e = await equipo();
    const r1 = await pedir(e, MESA1, [tacos(1)]);
    await pedir(e, MESA1, [tacos(2)], { cuentaId: r1.cuentaId });
    await esperar(() => e.cuentas.comandas.length === 2);
    for (const k of [...e.cuentas.comandas]) {
        const r = await e.cuentas.modificar(k.id, { [k.renglones[0].id]: { cantidad: 0 } });
        assert.equal(r.success, true, r.message);
    }
    const c = await doc('cuentas', r1.cuentaId);
    assert.equal(c.abierta, false);
    assert.equal(c.estado, 'cancelada');
});

test('cambiar de mesa, y unir con una mesa ocupada', async () => {
    const e = await equipo();
    const a = await pedir(e, MESA1, [tacos(1)]), b = await pedir(e, MESA2, [tacos(2)]);
    await esperar(() => e.cuentas.comandas.length === 2 && e.cuentas.cuentas.length === 2);
    const libre = await e.cuentas.cambiarMesa(a.cuentaId, { id: 'm3', nombre: 'Mesa 3' });
    assert.equal(libre.success, true, libre.message);
    await esperar(() => e.cuentas.comandasDe(a.cuentaId)[0]?.mesaNombre === 'Mesa 3', 'la cocina ve la mesa nueva');
    const ocupada = await e.cuentas.cambiarMesa(a.cuentaId, MESA2);
    assert.equal(ocupada.ocupada, true);
    const unida = await e.cuentas.cambiarMesa(a.cuentaId, MESA2, { unir: true });
    assert.equal(unida.success, true, unida.message);
    assert.equal(unida.cuentaId, b.cuentaId);
    await esperar(() => e.cuentas.comandasDe(b.cuentaId).length === 2 && e.cuentas.obtenerCuenta(b.cuentaId)?.envios === 2);
    assert.equal(e.cuentas.totales(b.cuentaId).total, 54);
    assert.equal((await doc('cuentas', a.cuentaId)).estado, 'unida');
    // La mesa que quedó libre abre una cuenta nueva
    const nueva = await pedir(e, MESA1, [tacos(1)]);
    assert.ok(nueva.success && ![a.cuentaId, b.cuentaId].includes(nueva.cuentaId));
    assert.equal((await cobrar(e, b.cuentaId, { pago: 100 })).success, true);
});

// ─── Cocina ───

test('estados de cocina, renglones listos en distinto momento y tiempos', async () => {
    const mesero = await equipo(), cocina = await equipo();
    const r = await pedir(mesero, MESA1, [tacos(1), M.crearRenglon(TORTA), M.crearRenglon(AGUA, { variante: 'Chica' })]);
    await esperar(() => cocina.cuentas.comandas.length === 1);
    const k = () => cocina.cuentas.comandas[0];
    await cocina.cuentas.marcarRenglon(k().id, k().renglones[0].id);
    await esperar(() => k().estado === 'preparando' && k().listos[k().renglones[0].id]);
    await cocina.cuentas.marcarRenglon(k().id, k().renglones[1].id);     // el agua no pasa por cocina
    await esperar(() => mesero.cuentas.comandas[0].estado === 'listo', 'el mesero ve que está listo');
    assert.ok(k().preparandoEn && k().listoEn);
    await cocina.cuentas.cambiarEstado(k().id, 'entregado');
    await esperar(() => cocina.cuentas.pedidosDeCocina().length === 0);
    assert.equal(mesero.cuentas.porCobrar(r.cuentaId).length, 3, 'entregado sigue por cobrar');
});

test('lo que no pasa por cocina no aparece ahí y no estorba', async () => {
    const e = await equipo();
    await pedir(e, MESA1, [M.crearRenglon(AGUA, { variante: 'Chica' })]);
    await esperar(() => e.cuentas.comandas.length === 1);
    assert.equal(e.cuentas.pedidosDeCocina().length, 0);
    assert.equal(e.cuentas.comandas[0].estado, 'entregado');
});

test('un pedido pagado antes de entregarse sigue en cocina hasta entregarlo', async () => {
    const e = await equipo();
    const r = await e.cuentas.enviar({ id: e.cuentas.nuevoIdEnvio(), modalidad: 'llevar', renglones: [tacos(2)] });
    await esperar(() => e.cuentas.comandas.length === 1);
    const v = await cobrar(e, r.cuentaId, { pago: 50 });
    assert.equal(v.success, true, v.message);
    assert.equal(v.venta.cambio, 14);
    await esperar(() => e.cuentas.cuentas.length === 0 && e.cuentas.comandas[0]?.cobrada === true);
    assert.equal(e.cuentas.pedidosDeCocina().length, 1);
    await e.cuentas.cambiarEstado(e.cuentas.comandas[0].id, 'listo');
    await esperar(() => e.cuentas.comandas[0]?.estado === 'listo');
    await e.cuentas.cambiarEstado(e.cuentas.comandas[0].id, 'entregado');
    await esperar(() => e.cuentas.comandas.length === 0, 'termina su camino');
});

// ─── Cobro ───

test('dos cajas cobran la misma cuenta a la vez: solo una venta', async () => {
    const a = await equipo(), b = await equipo();
    const r = await pedir(a, MESA1, [tacos(2), M.crearRenglon(TORTA)]);
    await esperar(() => a.cuentas.comandas.length === 1 && b.cuentas.comandas.length === 1 && b.cuentas.cuentas.length === 1);
    localStorage.clear?.();
    const [x, y] = await Promise.all([cobrar(a, r.cuentaId, { pago: 100 }), cobrar(b, r.cuentaId, { metodoPago: 'tarjeta' })]);
    assert.equal([x, y].filter(z => z.success).length, 1);
    assert.match([x, y].find(z => !z.success).message, /ya se cobró|cambió/);
    assert.equal((await db.collection(`users/${uid}/ventas`).get()).size, 1);
    assert.equal((await doc('productos', 'carne')).stock, 4.85, 'la receta descuenta el ingrediente una sola vez');
});

test('agregar un pedido mientras se cobra: no se cobra una cuenta incompleta', async () => {
    const caja = await equipo(), mesero = await equipo();
    const r = await pedir(mesero, MESA1, [tacos(1)]);
    await esperar(() => caja.cuentas.comandas.length === 1 && caja.cuentas.cuentas.length === 1);
    caja.ventas.cargarCuenta(caja.cuentas.contextoDeCobro(r.cuentaId));
    await pedir(mesero, MESA1, [tacos(5)], { cuentaId: r.cuentaId });
    const v = await caja.ventas.finalizarVenta({ pago: 18 });
    assert.equal(v.success, false);
    assert.equal(v.cuentaCambio, true);
    await esperar(() => caja.cuentas.totales(r.cuentaId).total === 108);
    assert.equal((await cobrar(caja, r.cuentaId, { metodoPago: 'transferencia' })).success, true);
});

test('dividir por productos: cada quien paga lo suyo y la cuenta cierra con lo último', async () => {
    const e = await equipo();
    const r = await pedir(e, MESA1, [tacos(4), M.crearRenglon(TORTA)]);
    await esperar(() => e.cuentas.comandas.length === 1 && e.cuentas.cuentas.length === 1);
    const [rt, rb] = e.cuentas.comandas[0].renglones;
    const p1 = await cobrar(e, r.cuentaId, { pago: 40 }, { [rt.id]: 2 });
    assert.equal(p1.success, true, p1.message);
    assert.equal(p1.venta.total, 36);
    await esperar(() => e.cuentas.totales(r.cuentaId).total === 36 + 60);
    assert.equal((await doc('cuentas', r.cuentaId)).abierta, true);
    const p2 = await cobrar(e, r.cuentaId, { metodoPago: 'tarjeta' }, { [rt.id]: 9, [rb.id]: 1 });
    assert.equal(p2.venta.total, 96);
    await esperar(() => e.cuentas.cuentas.length === 0);
    const c = await doc('cuentas', r.cuentaId);
    assert.equal(c.estado, 'cobrada');
    assert.equal(c.ventas.length, 2);
});

test('pagos parciales con varios métodos: suman, no exceden y cierran una sola venta', async () => {
    const e = await equipo();
    const r = await pedir(e, MESA1, [tacos(5)]);     // 90
    await esperar(() => e.cuentas.comandas.length === 1 && e.cuentas.cuentas.length === 1);
    const p1 = await e.cuentas.registrarPago(r.cuentaId, { metodo: 'efectivo', monto: 40, recibido: 50, turnoId: 't1' });
    assert.equal(p1.success, true, p1.message);
    assert.equal(p1.pago.cambio, 10);
    await esperar(() => e.cuentas.totales(r.cuentaId).falta === 50);
    assert.match((await e.cuentas.registrarPago(r.cuentaId, { metodo: 'tarjeta', monto: 60 })).message, /Solo faltan \$50/);
    assert.equal(e.cuentas.contextoDeCobro(r.cuentaId, { x: 1 }).success, false, 'ya no se divide por productos');
    assert.equal((await e.cuentas.registrarPago(r.cuentaId, { metodo: 'transferencia', monto: 50 })).falta, 0);
    await esperar(() => e.cuentas.obtenerCuenta(r.cuentaId).pagos.length === 2);
    const pagos = e.cuentas.obtenerCuenta(r.cuentaId).pagos;
    assert.equal((await cobrar(e, r.cuentaId, { metodoPago: 'efectivo', pago: 90 })).success, false, 'no se cobra de nuevo por otro método');
    const v = await cobrar(e, r.cuentaId, { metodoPago: 'mixto', pagos });
    assert.equal(v.success, true, v.message);
    assert.equal(M.montoPorMetodo(v.venta, 'efectivo'), 40);
    assert.equal(M.montoPorMetodo(v.venta, 'transferencia'), 50);
    // Devolución de una venta mixta: primero el efectivo
    e.ventas.ventas = [{ ...(await doc('ventas', v.venta.id)), id: v.venta.id }];
    assert.deepEqual(M.repartirReembolso(pagos, {}, 60), [{ metodo: 'efectivo', monto: 40 }, { metodo: 'transferencia', monto: 20 }]);
});

test('el corte de caja cuenta cada pago parcial en el turno que lo recibió', async () => {
    const e = await equipo();
    const caja = new M.CajaManager();
    caja.setCuentasManager(e.cuentas); caja.setVentasManager(e.ventas);
    const r = await pedir(e, MESA1, [tacos(5)]);
    await esperar(() => e.cuentas.comandas.length === 1 && e.cuentas.cuentas.length === 1);
    await e.cuentas.registrarPago(r.cuentaId, { metodo: 'efectivo', monto: 40, recibido: 50, turnoId: 't1' });
    await esperar(() => e.cuentas.obtenerCuenta(r.cuentaId).pagos.length === 1);
    e.ventas.ventas = [];
    const turno = { id: 't1', usuario: { id: 'principal', nombre: 'Dueño' }, fondo: 100, fondoInicial: 100, abiertoEn: new Date(Date.now() - 3600e3).toISOString(), estado: 'abierto' };
    caja.turnos = [turno];
    const c = caja.calcular(turno);
    assert.equal(c.efectivoRecibido - c.cambioEntregado, 40);
});

test('cancelar una cuenta exige permiso y que no tenga pagos', async () => {
    const e = await equipo();
    const r = await pedir(e, MESA1, [tacos(1)]);
    await esperar(() => e.cuentas.comandas.length === 1 && e.cuentas.cuentas.length === 1);
    await e.cuentas.registrarPago(r.cuentaId, { metodo: 'efectivo', monto: 10 });
    assert.match((await e.cuentas.cancelarCuenta(r.cuentaId)).message, /pagos/);
    await esperar(() => e.cuentas.obtenerCuenta(r.cuentaId).pagos.length === 1);
    assert.equal((await e.cuentas.quitarPago(r.cuentaId, e.cuentas.obtenerCuenta(r.cuentaId).pagos[0].id)).success, true);
    const c = await e.cuentas.cancelarCuenta(r.cuentaId, 'Se fueron');
    assert.equal(c.success, true, c.message);
    await esperar(() => e.cuentas.cuentas.length === 0 && e.cuentas.comandas.length === 0);
    assert.equal((await db.collection(`users/${uid}/ventas`).get()).size, 0);
});

test('cobrada en parte y lo demás cancelado: se cierra sin saldo', async () => {
    const e = await equipo();
    const r = await pedir(e, MESA1, [tacos(2)]);
    await esperar(() => e.cuentas.comandas.length === 1 && e.cuentas.cuentas.length === 1);
    const k = e.cuentas.comandas[0], rid = k.renglones[0].id;
    await cobrar(e, r.cuentaId, { pago: 18 }, { [rid]: 1 });
    await esperar(() => e.cuentas.totales(r.cuentaId).total === 18);
    assert.match((await e.cuentas.modificar(k.id, { [rid]: { cantidad: 0 } })).message, /ya se cobró/);
    assert.equal((await e.cuentas.modificar(k.id, { [rid]: { cantidad: 1 } })).success, true);
    const c = await e.cuentas.cerrarSinSaldo(r.cuentaId);
    assert.equal(c.success, true, c.message);
});

test('las reglas impiden una venta suelta que diga venir de una cuenta', async () => {
    const e = await equipo();
    const r = await pedir(e, MESA1, [tacos(1)]);
    await assertFails(db.doc(`users/${uid}/ventas/falsa`).set({
        total: 18, pago: 18, cambio: 0, metodoPago: 'efectivo', items: [{ x: 1 }], cuenta: { id: r.cuentaId }
    }));
});

// ─── Sin conexión ───

test('sin conexión: pedido y cobro se guardan y llegan una sola vez al volver', async () => {
    const e = await equipo();
    await db.disableNetwork(); navigator.onLine = false;
    const r = await pedir(e, MESA1, [tacos(2)]);
    assert.equal(r.sinConexion, true, r.message);
    assert.match(r.folio, /^[A-Z2-9]{3}-\d+$/);
    await esperar(() => e.cuentas.comandas.length === 1 && e.cuentas.pendientes.size === 1, 'se ve como por enviar');
    await e.cuentas.cambiarEstado(e.cuentas.comandas[0].id, 'preparando');
    const v = await cobrar(e, r.cuentaId, { pago: 36 });
    assert.equal(v.success, true, v.message);
    await db.enableNetwork(); navigator.onLine = true;
    await db.waitForPendingWrites();
    const c = await doc('cuentas', r.cuentaId);
    assert.equal(c.estado, 'cobrada');
    assert.equal((await db.collection(`users/${uid}/ventas`).get()).size, 1);
    const k = (await db.collection(`users/${uid}/comandas`).get()).docs[0].data();
    assert.equal(k.estado, 'preparando');
    assert.equal(k.cobrada, true);
});

test('un pedido sin conexión a una cuenta que ya se cobró no se pierde: se conserva y se avisa', async () => {
    const e = await equipo();
    const r = await pedir(e, MESA1, [tacos(1)]);
    await esperar(() => e.cuentas.comandas.length === 1 && e.cuentas.cuentas.length === 1);
    const avisos = [];
    e.cuentas.alRechazar = p => avisos.push(p);
    await db.disableNetwork(); navigator.onLine = false;
    const off = await pedir(e, MESA1, [tacos(7)], { cuentaId: r.cuentaId });
    assert.equal(off.sinConexion, true);
    await sembrar(entorno, f => f.doc(`users/${uid}/cuentas/${r.cuentaId}`).update({ abierta: false, estado: 'cobrada' }));
    await db.enableNetwork(); navigator.onLine = true;
    await esperar(() => avisos.length === 1, 'aviso de rechazo');
    assert.equal(e.cuentas.obtenerRechazados()[0].renglones[0].cantidad, 7);
    e.cuentas.descartarRechazado(off.id || avisos[0].id);
    assert.equal(e.cuentas.obtenerRechazados().length, 0);
});

// ─── Catálogo ───

test('producto de menú: crear, editar presentaciones y agotar sin eliminar', async () => {
    const e = await equipo();
    const r = await e.productos.agregar({ nombre: 'Café', precioVenta: 25, categoria: 'Bebidas', sinInventario: true,
        variantes: [{ nombre: 'Chico', precio: '25' }, { nombre: 'Grande', precio: '38' }], opciones: ['Sin azúcar'] });
    assert.equal(r.success, true, r.message);
    await esperar(() => e.productos.obtenerPorId(r.id));
    const p = e.productos.obtenerPorId(r.id);
    assert.equal(M.precioDesde(p), 25);
    assert.equal(M.conVariante(p, 'Grande').precioVenta, 38);
    assert.equal((await e.productos.actualizar(r.id, { variantes: [{ nombre: 'Chico', precio: 25 }, { nombre: 'Grande', precio: 38 }] })).message, 'Sin cambios que guardar');
    const ed = await e.productos.actualizar(r.id, { variantes: [{ nombre: 'Chico', precio: 27 }] });
    assert.equal(ed.success, true, ed.message);
    await esperar(() => e.productos.obtenerPorId(r.id).variantes.length === 1);
    assert.match((await e.productos.actualizar(r.id, { variantes: [{ nombre: 'A', precio: 1 }, { nombre: 'a', precio: 1 }] })).message, /repetida/);
    await e.productos.cambiarDisponibilidad(r.id, false);
    await esperar(() => e.productos.obtenerPorId(r.id).disponible === false);
    assert.equal(e.productos.obtenerMenu().some(x => x.id === 'carne'), false, 'un ingrediente no sale en el menú');
});

test('presentaciones en venta directa: renglones y precios separados; existencias juntas', async () => {
    const e = await equipo();
    const p = e.productos.obtenerPorId('agua');
    e.ventas.agregarItemVenta(M.conVariante(p, 'Chica'), 2);
    e.ventas.agregarItemVenta(M.conVariante(p, 'Grande'), 1);
    e.ventas.agregarItemVenta(M.conVariante(p, 'Grande'), 1);
    assert.equal(e.ventas.obtenerVentaActual?.().length ?? e.ventas.ventaActual.length, 2);
    const v = await e.ventas.finalizarVenta({ metodoPago: 'transferencia' });
    assert.equal(v.success, true, v.message);
    assert.equal(v.venta.total, 110);
    assert.equal((await doc('productos', 'agua')).stock, 6);
});

test('ingredientes insuficientes: se respeta «no vender sin existencias»', async () => {
    const e = await equipo();
    globalThis.configuracionManager = { permitirVentaSinExistencias: () => false, exigirCajaAbierta: () => false, permitirFiado: () => true };
    try {
        e.ventas.agregarItemVenta(e.productos.obtenerPorId('torta'), 40);   // 6 kg y hay 5
        const v = await e.ventas.finalizarVenta({ pago: 2400 });
        assert.equal(v.success, false);
        assert.match(v.message, /Carne/);
    } finally { delete globalThis.configuracionManager; }
});

test('existencias comprometidas en cuentas abiertas', async () => {
    const e = await equipo();
    await pedir(e, MESA1, [M.crearRenglon(AGUA, { variante: 'Chica', cantidad: 3 }), M.crearRenglon(TORTA, { cantidad: 2 })]);
    await esperar(() => e.cuentas.comandas.length === 1 && e.cuentas.cuentas.length === 1);
    const c = e.cuentas.comprometidos();
    assert.equal(c.get('agua'), 3);
    assert.equal(c.get('carne'), 0.3);
    assert.equal(c.has('taco'), false);
});

test('reglas: mesas y categorías solo las cambia un administrador; fotos acotadas', async () => {
    const foto = 'data:image/webp;base64,AAAA';
    const sello = () => globalThis.firebase.firestore.FieldValue.serverTimestamp();
    await assertSucceeds(db.doc(`users/${uid}/fotos/taco`).set({ datos: foto, v: 1, updatedAt: sello() }));
    await assertFails(db.doc(`users/${uid}/fotos/taco`).set({ datos: 'https://otro.sitio/x.png', v: 1, updatedAt: sello() }));
    await assertFails(db.doc(`users/${uid}/fotos/taco`).set({ datos: foto + 'A'.repeat(200001), v: 1, updatedAt: sello() }));
    const e = await equipo();
    assert.equal((await e.restaurante.agregarMesas(3)).success, true);
    claims({ rol: 'empleado', cancelar: false, editar: false });
    await assertFails(db.doc(`users/${uid}/configuracion/restaurante`).set({ mesas: [] }));
    await assertFails(db.doc(`users/${uid}/productos/agua`).update({ variantes: [] }));
    const otro = usarCuenta(entorno, 'intruso', claimsDe());
    for (const c of ['cuentas', 'comandas', 'fotos', 'mesasEstado']) await assertFails(otro.collection(`users/${uid}/${c}`).get());
});

test('cálculos: partes iguales suman exacto e ilustración predeterminada', () => {
    const p = M.dividirEnPartes(100, 3);
    assert.deepEqual(p, [33.34, 33.33, 33.33]);
    assert.equal(M.ilustracionDe({ nombre: 'Tacos al pastor' }), '🌮');
    assert.equal(M.ilustracionDe({ nombre: 'Café de olla' }), '☕');
    assert.equal(M.ilustracionDe({ nombre: 'Especial', categoria: 'Bebidas' }), '🥤');
});
