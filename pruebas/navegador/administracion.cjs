// administracion.cjs - Menú, recetas, configuración, usuarios, reportes y caja
const path = require('node:path');
const { URL_APP, navegador, entrar, ir, reiniciar, prueba, igual, enApp, hasta, terminar } = require('./comun.cjs');

const foto = (n) => path.join(__dirname, '..', '..', 'herramientas', 'fotos-demo', `${n}.webp`);
const archivoTexto = path.join(__dirname, '..', 'README.md');

(async () => {
    const admin = await reiniciar();
    const b = await navegador();
    const p = await entrar(b, 'Administrador', '1111');
    await ir(p, 'productos');
    const nuevo = "a=>a.productosManager.obtenerTodos().find(x=>x.nombre==='Pozole rojo')";
    await prueba('Alta con foto, categoría nueva, presentaciones y opciones', async () => {
        await p.click('#headerRegistrarProducto');
        await p.fill('#nombre', 'Pozole rojo');
        await p.setInputFiles('#fotoAlta', foto('tacopastor'));
        await p.locator('#camposMenuAlta .foto-previa img').waitFor();
        await p.fill('#categoriaProducto', 'Caldos');
        await p.fill('#descripcionProducto', 'Con tostadas');
        await p.click('#camposMenuAlta summary');
        await p.click('#camposMenuAlta [data-agregar="variante"]');
        await p.click('#camposMenuAlta [data-agregar="variante"]');
        const v = p.locator('#camposMenuAlta [data-variantes] .fila-menu');
        await v.nth(0).locator('input').nth(0).fill('Chico');
        await v.nth(0).locator('input').nth(1).fill('70');
        await v.nth(1).locator('input').nth(0).fill('Grande');
        await v.nth(1).locator('input').nth(1).fill('95');
        await p.fill('#opcionesAlta', 'sin rábano, extra maíz');
        await p.locator('#camposMenuAlta').scrollIntoViewIfNeeded();
        await p.click('#formProducto button[type=submit]');
        await hasta(p, `a=>(${nuevo})(a)?.fotoV>0`);
        const x = await enApp(p, nuevo);
        igual(
            [x.precioVenta, x.variantes.length, x.opciones, x.sinInventario, x.categoria],
            [70, 2, ['sin rábano', 'extra maíz'], true, 'Caldos'],
        );
        const f = await enApp(p, `async a=>(await a.fotosManager.obtener((${nuevo})(a))).length`);
        if (f > 60000) throw Error('foto pesada ' + f);
        return f + ' car.';
    });
    await prueba('Alta mínima: solo nombre y precio', async () => {
        // El formulario se limpia y se pliega al terminar el alta anterior
        await p.waitForFunction(() => document.getElementById('nombre').value === '');
        await p.waitForTimeout(400);
        if (!(await p.locator('#nombre').isVisible()) || (await p.locator('#headerRegistrarProducto + *').evaluate((e) => e.clientHeight < 50))) {
            await p.click('#headerRegistrarProducto');
        }
        await p.fill('#nombre', 'Sope sencillo');
        await p.fill('#precioVenta', '25');
        await p.click('#formProducto button[type=submit]');
        await hasta(p, "a=>a.productosManager.obtenerTodos().some(x=>x.nombre==='Sope sencillo')");
    });
    await prueba('Editar: quitar foto y marcar no disponible', async () => {
        await p.fill('#buscarProducto', 'Pozole');
        await p.waitForTimeout(300);
        await p.click('#tablaProductos [data-accion="editar"]');
        await p.locator('#camposMenuEdicion .foto-previa img').waitFor();
        await p.click('#camposMenuEdicion [data-quitar-foto]');
        await p.uncheck('#camposMenuEdicion [data-campo-menu="disponible"]');
        await p.click('#formEditarProducto button[type=submit]');
        await hasta(p, `a=>{const x=(${nuevo})(a);return x&&!x.fotoV&&x.disponible===false}`);
    });
    await prueba('Sustituir foto', async () => {
        await p.click('#tablaProductos [data-accion="editar"]');
        await p.setInputFiles('#fotoEdicion', foto('corrida'));
        await p.locator('#camposMenuEdicion .foto-previa img').waitFor();
        await p.click('#formEditarProducto button[type=submit]');
        await hasta(p, `a=>(${nuevo})(a).fotoV>0`);
    });
    await prueba('Archivo que no es imagen se rechaza', async () => {
        await p.click('#tablaProductos [data-accion="editar"]');
                await p.setInputFiles('#fotoEdicion', archivoTexto);
        await p.getByText('Elige una imagen').first().waitFor();
        await p.click('#cerrarModalEditarProducto');
    });
    await prueba('Eliminar producto borra también su foto', async () => {
        const id = (await enApp(p, nuevo)).id;
        await p.click('#tablaProductos [data-accion="eliminar"]');
        await p.locator('.dlg-acciones button', { hasText: 'Eliminar' }).click();
        await hasta(p, `a=>!(${nuevo})(a)`);
        igual(
            await enApp(p, `async(a,id)=>(await db.doc('users/'+currentUser.uid+'/fotos/'+id).get({source:'server'})).exists`, id),
            false,
        );
    });
    await prueba('Receta: 3 tacos al pastor en venta directa descuentan 6 tortillas y 0.15 kg', async () => {
        await ir(p, 'ventas');
        await p.fill('#cantidadVenta', '3');
        await p.click('#catalogoVenta [data-producto="tacopastor"]');
        await p.click('#btnPagoExacto');
        await p.click('#btnFinalizarVenta');
        await p.locator('#resultadoCobro:not(.hidden)').waitFor();
        await hasta(
            p,
            "a=>a.productosManager.obtenerPorId('tortilla').stock===494&&Math.abs(a.productosManager.obtenerPorId('pastor').stock-5.85)<1e-9",
        );
    });
    await prueba('Venta directa con presentación', async () => {
        await p.click('#catalogoVenta [data-producto="agua"]');
        await p.click('#formElegir label:has-text("Jarra")');
        await p.click('#formElegir button[type=submit]');
        igual(await p.innerText('#totalVenta'), '70.00');
        await p.click('#btnCobrarTarjeta');
        await p.getByText('Pagado · Tarjeta').waitFor();
    });
    await prueba('Configuración: agregar mesas, renombrar, categoría y cocina', async () => {
        await ir(p, 'configuracion');
        await p.fill('#inputCantidadMesas', '2');
        await p.click('#btnAgregarMesas');
        await p.locator('#listaMesasConfig .chip', { hasText: 'Mesa 9' }).click();
        await p.locator('.dlg-campo input').fill('Terraza');
        await p.locator('.dlg-acciones button', { hasText: 'Guardar' }).click();
        await p.locator('#listaMesasConfig .chip', { hasText: 'Terraza' }).waitFor();
        await p.fill('#inputNuevaCategoria', 'Desayunos');
        await p.press('#inputNuevaCategoria', 'Enter');
        await p.locator('#listaCategoriasConfig .chip', { hasText: 'Desayunos' }).waitFor();
        await p.locator('#seccionRestaurante').scrollIntoViewIfNeeded();
    });
    await prueba('Usuario nuevo con puesto Mesero en un toque', async () => {
        await p.locator('#seccionGestionUsuarios').scrollIntoViewIfNeeded();
        await enApp(p, 'a=>a.mostrarModalUsuario()');
        await p.fill('#nombreUsuario', 'Dani');
        await p.selectOption('#rolUsuario', 'empleado');
        await p.click('[data-puesto="mesero"]');
        igual(await p.locator('#listadoPermisos input:checked').evaluateAll((l) => l.map((x) => x.value)), ['mesas']);
        await p.fill('#inputNIP', '7777');
        await p.click('#formUsuario button[type=submit]');
        await p.locator('.dlg-acciones button', { hasText: 'Ya lo anoté' }).click();
        await hasta(p, "a=>a.usuariosManager.obtenerTodos().some(u=>u.nombre==='Dani')");
    });
    await prueba('Caja: abrir, cobrar en transferencia y cerrar con el efectivo exacto', async () => {
        await ir(p, 'dashboard');
        await p.getByRole('button', { name: /Abrir caja/ }).first().click();
        await p.fill('#cajaFondo', '200');
        await p.click('#formAbrirCaja button[type=submit]');
        await hasta(p, 'a=>!!a.cajaManager.turnoAbiertoActual()');
        await ir(p, 'ventas');
        await p.click('#catalogoVenta [data-producto="milanesa"]');
        await p.click('#btnCobrarTransferencia');
        await p.getByText('Pagado · Transferencia').waitFor();
        await p.click('#catalogoVenta [data-producto="milanesa"]');
        await p.click('#btnPagoExacto');
        await p.click('#btnFinalizarVenta');
        await hasta(p, 'a=>a.ventasManager.ventas.length===4');
        // Fondo 200 + una milanesa en efectivo; la transferencia no entra al cajón
        const turno = await enApp(p, 'a=>a.cajaManager.calcular(a.cajaManager.turnoAbiertoActual())');
        igual([turno.ventasTransferencia, turno.esperado], [95, 295]);
    });
    await prueba('Reporte de ventas del día con sus productos', async () => {
        await ir(p, 'reportes');
        await p.click('#btnGenerarReporte');
        // 54 de tacos + 70 de agua + dos milanesas de 95
        await p.locator('#contenidoReporte', { hasText: '$314.00' }).waitFor();
    });
    await prueba('Administración muestra los registros nuevos', async () => {
        await ir(p, 'administracion');
        await p.locator('#administracion').getByText('Dani').filter({ visible: true }).first().waitFor();
        await p.locator('#administracion').getByText('Pozole rojo').filter({ visible: true }).first().waitFor();
    });
    await prueba('Cuenta nueva: crea su administrador, muestra su NIP y entra a la app vacía', async () => {
        await admin.auth().createUser({ uid: 'negocio-nuevo', email: 'nuevo@saiteckfood.test', password: 'nuevo1234' });
        const contexto = await b.newContext();
        await contexto.route((u) => !/^(localhost|127\.0\.0\.1)$/.test(new URL(u).hostname), (r) => r.abort());
        const n = await contexto.newPage();
        n.setDefaultTimeout(8000);
        await n.goto(URL_APP);
        await n.fill('#loginEmail', 'nuevo@saiteckfood.test');
        await n.fill('#loginPassword', 'nuevo1234');
        await n.press('#loginPassword', 'Enter');
        await n.getByText('Anota este NIP').waitFor();
        const nip = (await n.getByText(/^\d{4}$/).first().innerText()).trim();
        await n.getByRole('button', { name: 'Ya lo anoté' }).click();
        await n.waitForFunction(() => window.appInstance?.datosInicializados);
        igual(/^\d{4}$/.test(nip), true);
        igual(await enApp(n, "a=>a.usuariosManager.obtenerPorId('principal').nipConfigurado"), true);
        await ir(n, 'mesas');
        await n.locator('#mesas').getByRole('button').first().waitFor();
    });
    await b.close();
    terminar();
})();
