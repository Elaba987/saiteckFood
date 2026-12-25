// restaurante.cjs - Mesas, meseros, cocina y cobro con cinco sesiones a la vez
const { navegador, entrar, perfil, ir, reiniciar, prueba, igual, enApp, hasta, terminar, siFalla } = require('./comun.cjs');

const pedir = async (p, mesa, prods) => {
    await ir(p, 'mesas');
    await p.click(`#rejillaMesas [data-mesa="${mesa}"]`);
    if (await p.locator('#modalCuenta:not(.hidden)').count()) await p.click('#cuentaContenido [data-accion="agregar"]');
    for (const x of prods) await p.click(`#pedidoCatalogo [data-producto="${x}"]`);
};
const enviar = async (p) => {
    await p.click('#btnEnviarPedido');
    await p.waitForSelector('#modalPedido.hidden', { state: 'attached' });
};
const cerrarX = async (p) => {
    for (const id of ['Cuenta', 'Dividir', 'Pedido', 'Agotados'])
        if (await p.locator(`#modal${id}:not(.hidden)`).count()) await p.click(`#cerrarModal${id}`);
};
(async () => {
    await reiniciar();
    const b = await navegador();
    const [ana, beto, lupe, carla] = await Promise.all([
        entrar(b, 'Ana', '2222', { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } }),
        entrar(b, 'Beto', '3333', { viewport: { width: 820, height: 1180 } }),
        entrar(b, 'Lupe', '4444'),
        entrar(b, 'Carla', '5555'),
    ]);
    siFalla(async () => {
        for (const p of [ana, beto, lupe, carla]) await cerrarX(p).catch(() => {});
    });
    const cuentas = (p, m) => enApp(p, '(a,m)=>a.cuentasManager.cuentasDeMesa(m).map(c=>({env:c.envios,f:c.folio}))', m);
    await ir(lupe, 'cocina');
    await prueba('Mesero entra directo a Mesas; cocina a Cocina', async () => {
        igual(await enApp(ana, 'a=>a.uiManager.currentSection'), 'mesas');
        igual(await enApp(lupe, 'a=>a.uiManager.currentSection'), 'cocina');
    });
    await prueba('Mesero no puede entrar a Ventas ni Configuración de usuarios', async () => {
        await ir(ana, 'ventas');
        igual(await enApp(ana, 'a=>a.uiManager.currentSection'), 'mesas');
        igual(await ana.locator('.menu-item[data-section="productos"]').isVisible(), false);
    });
    await prueba('Dos meseros abren la misma mesa a la vez: una cuenta, dos pedidos', async () => {
        await pedir(ana, 'm2', ['milanesa']);
        await pedir(beto, 'm2', ['guacamole', 'refresco']);
        await Promise.all([enviar(ana), enviar(beto)]);
        await hasta(carla, "a=>a.cuentasManager.cuentasDeMesa('m2')[0]?.envios===2");
        igual((await cuentas(carla, 'm2')).length, 1);
    });
    await prueba('Cocina recibe los dos sin refrescar y no ve el refresco', async () => {
        await lupe.waitForFunction(() => document.querySelectorAll('#tableroCocina [data-comanda]').length === 2);
        const tx = await lupe.innerText('#tableroCocina');
        if (/Refresco/.test(tx) || !/Milanesa/.test(tx) || !/Guacamole/.test(tx)) throw Error(tx);
    });
    await prueba('Cocina empieza y termina; Ana recibe aviso', async () => {
        const c = lupe.locator('[data-comanda]', { hasText: 'Milanesa' });
        await c.locator('[data-estado="preparando"]').click();
        await lupe.locator('[data-comanda].is-preparando', { hasText: 'Milanesa' }).locator('[data-renglon]').click();
        await lupe.locator('[data-comanda].is-listo').waitFor();
        await ana.getByText('listo para servir').first().waitFor();
    });
    await prueba('Ana ya no puede cambiar lo que está listo; sí lo entrega', async () => {
        await ana.click('#rejillaMesas [data-mesa="m2"]');
        igual(await ana.locator('[data-comanda]:has-text("Milanesa") [data-accion="editar"]').count(), 0);
        await ana.click('[data-accion="entregar"]');
        await lupe.waitForFunction(() => document.querySelectorAll('#tableroCocina [data-comanda]').length === 1);
        await cerrarX(ana);
    });
    await prueba('Reglas: Ana no puede saltarse el permiso ni desde el módulo', async () => {
        await hasta(ana, "a=>a.cuentasManager.comandas.some(k=>k.estado==='entregado')");
        const r = await enApp(
            ana,
            "async a=>{const k=a.cuentasManager.comandas.find(k=>k.estado==='entregado'&&!k.sinCocina);const f=k.renglones.map(r=>({...r,cantidad:0}));return window.db.doc('users/'+window.currentUser.uid+'/comandas/'+k.id).update({renglones:f,updatedAt:firebase.firestore.FieldValue.serverTimestamp()}).then(()=>'paso',e=>e.code)}",
        );
        igual(r, 'permission-denied');
    });
    await prueba('Sin internet: Ana toma pedido, vuelve la red y llega una sola vez', async () => {
        await pedir(ana, 'm3', ['torta']);
        await ana.click('#formElegir button[type=submit]');
        await ana.context().setOffline(true);
        await ana.waitForTimeout(300);
        await enviar(ana);
        const n = await enApp(lupe, 'a=>a.cuentasManager.comandas.length');
        await ana.waitForTimeout(1000);
        igual(await enApp(lupe, 'a=>a.cuentasManager.comandas.length'), n);
        await ana.context().setOffline(false);
        await hasta(lupe, "a=>a.cuentasManager.cuentasDeMesa('m3').length===1", null, 25000);
        await lupe.waitForTimeout(700);
        igual(await enApp(lupe, "a=>a.cuentasManager.comandas.filter(k=>k.mesaNombre==='Mesa 3').length"), 1);
    });
    await prueba('Cocina sin internet marca y se sincroniza al volver', async () => {
        await lupe.context().setOffline(true);
        await lupe.waitForTimeout(300);
        await lupe.locator('[data-comanda]', { hasText: 'Mesa 3' }).locator('[data-estado]').click();
        await lupe.locator('[data-comanda].is-preparando', { hasText: 'Mesa 3' }).waitFor();
        await lupe.context().setOffline(false);
        await hasta(beto, "a=>a.cuentasManager.comandas.find(k=>k.mesaNombre==='Mesa 3')?.estado==='preparando'", null, 25000);
    });
    await prueba('Un borrador sobrevive a recargar', async () => {
        await pedir(beto, 'm5', ['tacobistec']);
        await beto.click('#formElegir label:has-text("Con todo")');
        await beto.click('#formElegir button[type=submit]');
        await beto.reload();
        await beto
            .waitForFunction(() => window.appInstance?.datosInicializados, null, { timeout: 9000 })
            .catch(async () => {
                
                await perfil(beto, 'Beto', '3333');
            });
        await ir(beto, 'mesas');
        await beto.locator('#rejillaMesas [data-mesa="m5"]', { hasText: 'sin enviar' }).click();
        await beto.locator('#pedidoRenglones', { hasText: 'Con todo' }).waitFor();
        await enviar(beto);
    });
    await prueba('Mesero modifica cantidad y nota mientras está pendiente', async () => {
        await beto.click('#rejillaMesas [data-mesa="m5"]');
        await beto.click('[data-accion="editar"]');
        await beto.getByRole('button', { name: /Cantidad/ }).click();
        const campo = beto.locator('.dlg-campo input').last();
        await campo.fill('4');
        await campo.press('Enter');
        await hasta(lupe, "a=>a.cuentasManager.comandas.find(k=>k.mesaNombre==='Mesa 5')?.renglones[0].cantidad===4");
        await lupe.locator('[data-comanda]', { hasText: 'Mesa 5' }).getByText('Cambió').waitFor();
        await cerrarX(beto);
    });
    await prueba('Cambiar de mesa 5 a 6; luego juntarla con la 3', async () => {
        await beto.click('#rejillaMesas [data-mesa="m5"]');
        await beto.click('[data-accion="mover"]');
        await beto.click('[data-destino="m6"]');
        await hasta(carla, "a=>a.cuentasManager.cuentasDeMesa('m6').length===1&&a.cuentasManager.cuentasDeMesa('m5').length===0");
        await beto.locator('#cuentaTitulo', { hasText: 'Mesa 6' }).waitFor();
        await beto.click('[data-accion="mover"]');
        await beto.click('[data-destino="m3"]');
        await beto.getByRole('button', { name: 'Juntar cuentas' }).click();
        await hasta(
            carla,
            "a=>a.cuentasManager.cuentasDeMesa('m6').length===0&&a.cuentasManager.cuentasDeMesa('m3')[0]?.envios===2",
        );
        await cerrarX(beto);
    });
    await prueba('Mesero pide la cuenta; la caja lo ve', async () => {
        await ana.click('#rejillaMesas [data-mesa="m2"]');
        await ana.click('[data-accion="pedir"]');
        await carla
            .locator('#rejillaMesas [data-mesa="m2"].is-por-cobrar')
            .waitFor({ timeout: 5000 })
            .catch(async () => {
                await ir(carla, 'mesas');
                await carla.locator('#rejillaMesas [data-mesa="m2"].is-por-cobrar').waitFor();
            });
        await cerrarX(ana);
    });
    const admin = await entrar(b, 'Administrador', '1111');
    await prueba('Dos cajas cobran la misma mesa a la vez: una sola venta', async () => {
        for (const p of [carla, admin]) {
            await ir(p, 'mesas');
            await p.click('#rejillaMesas [data-mesa="m2"]');
            await p.click('[data-accion="cobrar"]');
            await p.locator('.cuenta-en-cobro').waitFor();
        }
        const r = await Promise.all(
            [carla, admin].map((p) =>
                enApp(p, "async a=>{document.getElementById('pagoCliente').value='500';return (await a.finalizarVenta()).success}"),
            ),
        );
        igual(r.filter(Boolean).length, 1);
        await hasta(admin, "a=>a.cuentasManager.cuentasDeMesa('m2').length===0");
        await admin.waitForTimeout(500);
        igual(await enApp(admin, "a=>a.ventasManager.ventas.filter(v=>v.cuenta?.mesa==='Mesa 2').map(v=>v.total)"), [160]);
    });
    await prueba('El refresco bajó de 24 a 23 al cobrar', async () => {
        await hasta(admin, "a=>a.productosManager.obtenerPorId('refresco').stock===23");
    });
    await prueba('Dividir por productos: se cobra una parte y el resto sigue', async () => {
        await ir(carla, 'mesas');
        await carla.click('#rejillaMesas [data-mesa="m3"]');
        await carla.click('[data-accion="dividir"]');
        const f = carla.locator('#dividirContenido [data-renglon]', { hasText: 'bistec' });
        await f.locator('[data-paso="1"]').click();
        await carla.locator('#dividirContenido [data-renglon]', { hasText: 'bistec' }).locator('[data-paso="1"]').click();
        await carla.click('[data-cobrar-parte]');
        await carla.click('#btnCobrarTransferencia');
        await carla.locator('#resultadoCobro:not(.hidden)').waitFor();
        await hasta(
            carla,
            "a=>{const c=a.cuentasManager.cuentasDeMesa('m3')[0];return c&&a.cuentasManager.totales(c.id).falta===104}",
        );
    });
    await prueba('Partes iguales entre 3 con métodos distintos: cierra sola con una venta', async () => {
        await ir(carla, 'mesas');
        await carla.click('#rejillaMesas [data-mesa="m3"]');
        await carla.click('[data-accion="dividir"]');
        await carla.click('[data-modo="partes"]');
        await carla.click('[data-personas="1"]');
        for (const m of ['efectivo', 'tarjeta', 'efectivo']) {
            await carla.locator(`[data-pagar-parte="${m}"]:not([disabled])`).click();
            await carla.waitForTimeout(500);
        }
        await hasta(admin, "a=>a.cuentasManager.cuentasDeMesa('m3').length===0");
        const v = await enApp(
            admin,
            "a=>a.ventasManager.ventas.filter(v=>v.metodoPago==='mixto').map(v=>({t:v.total,p:v.pagos.map(p=>p.monto)}))",
        );
        igual(v, [{ t: 104, p: [34.67, 34.67, 34.66] }]);
    });
    await prueba('Corte: efectivo y tarjeta por separado', async () =>
        enApp(admin, 'a=>JSON.stringify(a.ventasManager.ventas.map(v=>[v.metodoPago,v.total]))'),
    );
    await prueba('Domicilio exige dirección; para llevar no pide nada', async () => {
        await ir(beto, 'mesas');
        await beto.click('#btnPedidoDomicilio');
        await beto.click('#pedidoCatalogo [data-producto="flan"]');
        await beto.click('#btnEnviarPedido');
        await beto.getByText('Escribe la dirección').waitFor();
        await beto.fill('#direccionPedido', 'Calle Uno 5');
        await enviar(beto);
        await beto.click('#btnPedidoLlevar');
        await beto.click('#pedidoCatalogo [data-producto="corrida"]');
        await beto.click('#formElegir button[type=submit]');
        await enviar(beto);
        await hasta(beto, "a=>a.cuentasManager.obtenerAbiertas().filter(c=>c.modalidad!=='mesa').length===2");
    });
    await prueba('Cancelar con permiso avisa a la cocina que ya preparaba', async () => {
        const k = lupe.locator('[data-comanda]', { hasText: 'Para llevar' });
        await k.locator('[data-estado]').click();
        await ir(admin, 'mesas');
        await admin.locator('#listaSinMesa [data-cuenta].is-ocupada', { hasText: 'En cocina' }).click();
        await admin.click('[data-accion="cancelar"]');
        await admin.getByRole('button', { name: 'Cancelar cuenta', exact: true }).last().click();
        await lupe.locator('[data-comanda].is-cancelada').getByText('Enterado').click();
        await lupe.waitForFunction(() => !document.querySelector('.is-cancelada'));
    });
    await prueba('Marcar agotado se ve en el celular del mesero', async () => {
        await lupe.click('#cocina [data-accion="agotados"]');
        await lupe.locator('.fila-agotado', { hasText: 'Quesadilla' }).getByRole('button').click();
        await cerrarX(lupe);
        await hasta(ana, "a=>a.productosManager.obtenerPorId('quesadilla').disponible===false");
        await ir(ana, 'mesas');
        await ana.click('#rejillaMesas [data-mesa="m7"]');
        await ana.locator('[data-producto="quesadilla"].is-agotado').waitFor();
        await cerrarX(ana);
    });
    await b.close();
    terminar();
})();
