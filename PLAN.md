# Plan: simplificar la sincronización

Llevar la app al modelo de `CLAUDE.md`: subir la cola y bajar la cuenta
entera. Se borra todo lo demás. Cuando esté terminado, se borra este archivo.

## 0 · Antes de empezar

- [ ] Correr `sql/09` en la rama de **producción** de Neon (en `dev` ya
      está). Es idempotente. Evita que «Archivar», que sigue publicado, trabe
      la cola mientras dura esto.

## 1 · Servidor

- [ ] `GET /api/estado`: catálogo, eventos, ventas con sus líneas y
      bitácora del sello, en la forma de los almacenes locales.
- [ ] Operación `EVENTO_ELIMINADO` en `tipos-de-operacion.js` y
      `aplicar.mjs`: borra líneas, ventas, movimientos y el evento. Solo
      cerrados. No toca el stock.
- [ ] Borrar `cambios`, `catalogo`, `eventos`, `historial` y `latido` (y sus
      pruebas). `cuenta` se queda solo para el panel, sin latido.
- [ ] `probar-api.mjs` al día.

## 2 · Cliente: la sincronización

- [ ] `js/sincronizar.js` (sale de `envio.js`): subir → si la cola quedó
      vacía, bajar `/api/estado` → `db.reemplazarCopia()` en una
      transacción, salvo que la cola haya cambiado mientras bajaba.
- [ ] Al iniciar sesión, sincronizar antes de mostrar nada. Cerrar sesión
      solo con la cola vacía, y borra la copia.
- [ ] Si la copia tiene un evento abierto, `app.js` entra a la caja.
- [ ] Borrar `refresco.js`, `catalogo-remoto.js`, `eventos-remotos.js`,
      `historial.js`, `latido.js`, `equipo.js`, `cuenta.js`, `exportar.js`,
      `respaldo-auto.js`.
- [ ] Dejar de escribir `Shift.active`, `Shift.selloId` y `Sale.deviceId` /
      `deviceName`. Lo viejo se ignora.

## 3 · Pantallas

- [ ] Encabezado: el indicador único (al día / sin señal · N sin subir /
      error).
- [ ] Eventos: una lista; sin LOCAL, «En la cuenta», «Otra cuenta», Traer,
      Cargar, Unirse, Archivar ni «Sacarla de la cola». Botón Eliminar en el
      detalle de un evento cerrado.
- [ ] Caja: fuera la línea «sin señal hace rato».
- [ ] Ventas: fuera la marca de equipo y la regla de anular solo lo propio.
- [ ] Cierre: sincroniza al entrar; fuera los avisos de otros equipos.
- [ ] Configuración: diagnóstico y sesión. Fuera respaldos, «Traer el
      catálogo», equipos y lo que hay en el servidor. El diagnóstico pierde
      el chequeo de la carpeta.
- [ ] Panel del operador: fuera el latido y el semáforo.

## 4 · Limpieza

- [ ] Cada archivo tocado queda con comentarios cortos (regla 9). Una
      pasada final por los que no se tocaron.
- [ ] `sw.js`: sacar del `PRECACHE` lo borrado y subir `CACHE_VERSION`.

## 5 · Probar y publicar

- [ ] Dos equipos con `servidor-local.mjs`: abrir en uno, entrar con el
      otro, vender en los dos, cerrar en uno.
- [ ] Sin señal: vender, cerrar, volver la señal y que suba solo.
- [ ] `?red=corta`: que un reintento no duplique.
- [ ] Publicar y verificar. Borrar este archivo y el aviso de `CLAUDE.md`.

---

## Para después

- **Movimientos de efectivo.** Comprar hielo o pagarle a alguien hoy aparece
  al cerrar como una diferencia sin explicación. Un registro con monto,
  dirección y motivo, y el arqueo lo muestra desglosado.
- **Precio desde la caja.** Tocar el precio de un producto en la caja y
  elegir «solo esta venta» (cambia la línea del carrito) o «el resto del
  evento» (cambia el catálogo y deja su línea en la bitácora). Para una
  promo, la línea del carrito deja editar el unitario o el total. Falta
  decidir si el descuento puede ir sobre el total del carrito.
