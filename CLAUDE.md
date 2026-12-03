# Caja Doblecara

Punto de venta para vender merch en las tocatas del Colectivo Doblecara.
Una PWA de archivos estáticos (HTML, CSS y JS, sin build ni framework) más
una API chica en Netlify Functions sobre Postgres (Neon).

## El modelo

**La cuenta del sello es dueña de los datos. Cada notebook guarda una copia
de la cuenta y una cola de lo que todavía no subió.**

- Sin señal se puede hacer todo menos crear un evento: armarlo, vender, anular,
  cerrar, editar el inventario, imprimir. Eso no se negocia.
- Con señal, la cola sube sola y la copia se renueva sola. No hay botones
  de sincronizar, traer ni cargar.
- Lo único que necesita internet es iniciar sesión por primera vez en un
  equipo y crear un evento.

## Los procesos

1. **Sincronizar** (`js/sincronizar.js`). Corre al arrancar, cada 30 s, al
   volver la señal y después de cada escritura:
   1. Sube la cola, en orden.
   2. Si quedó vacía, baja la cuenta entera (`GET /api/estado`) y
      reemplaza la copia local en una transacción. Con `?desde=<seq>` y
      nada nuevo, el servidor contesta `sinCambios` y no se baja nada.
   3. Si mientras bajaba entró algo nuevo a la cola, descarta lo bajado y
      reintenta en la próxima pasada. Nunca se pisa algo sin subir.

   El encabezado muestra un solo indicador: «Al día», «Sin señal · 3 sin
   subir» o, en rojo, «Error al sincronizar» si el servidor rechazó algo
   (eso es un bug que hay que arreglar, no algo que resuelve quien vende).
   Si la copia nueva trae una caja abierta o cerrada por otro equipo, la
   app cambia de pantalla sola; si no, refresca la que se está mirando
   (esperando a que nadie esté tipeando ni apretando un botón).
2. **Iniciar sesión.** Usuario y clave → token del equipo → sincronizar. El
   equipo queda con todos los eventos y su inventario.
3. **Crear un evento.** Nombre y fecha del evento (sin fecha por
   defecto: se crea por adelantado). Necesita señal. Queda **en armado**; puede haber
   varios a la vez. En la lista tiene dos botones, porque suelen ser dos
   personas: cargar inventario y abrir caja, y un menú ⋯ para editar el
   nombre o la fecha y para eliminarlo.
4. **Cargar inventario.** Bandas, productos, precios y cantidades, a
   mano, días antes y desde cualquier equipo. No deja bitácora.
5. **Abrir caja.** Solo con algo en el inventario y si la cuenta no tiene
   otra caja abierta. Pide el efectivo inicial (el total, o contado por
   billete y moneda) y muestra las cantidades cargadas para revisarlas
   contra la mesa; lo que se corrige ahí todavía es armado (sin bitácora).
   Después saca la foto del stock.
6. **Sumarse a una caja abierta** no es una acción: si la copia trae una
   caja abierta, la app entra directo a ella. Así se agrega una segunda
   caja.
7. **Vender y anular.** Se escribe local y deja su operación en la cola, en
   la misma transacción. Sin stock no se bloquea: se pregunta «¿está en la
   mesa igual?» y el stock puede quedar negativo. Cualquier equipo puede
   anular cualquier venta. Si el carrito calza con una promo, se cobra
   sola (gana la que más ahorra, y se repite mientras alcance).
8. **Editar inventario y precios** con la caja abierta: cantidades y
   precios se editan en su casilla; lo cambiado queda marcado hasta
   «Guardar cambios», que lo aplica todo junto con un comentario opcional.
   Cada cambio deja su línea en la bitácora. Ahí no se edita ni se elimina
   un producto: lo que se acabó queda en 0, lo nuevo se agrega. «Cargar
   inventario» usa las mismas casillas, más Editar y Eliminar. La caja no
   edita nada.
   **Promociones** es otra pestaña con la caja abierta (y una sección del
   armado). Tres tipos: **Por cantidad** (lleva N, mezclados, de los
   productos marcados: un precio, un % menos o el más barato gratis),
   **Combo** (productos exactos, uno de cada uno, por un precio) y
   **Rebaja** (un producto más barato). Los productos se marcan uno a uno.
   Una promo se apaga en vez de borrarse. La caja las muestra arriba (tocar
   una resalta lo que entra), junto a cada producto y en la venta, más las
   que están a una unidad. No deja bitácora.
9. **Cerrar caja.** Al entrar a la pantalla se sincroniza, para que el
   arqueo incluya lo de la otra caja (sin señal, una línea lo dice y se
   cierra igual). Conteo a ciegas del efectivo (el total, o por billete y moneda) y del stock, arqueo y
   cierre. El stock no se toca: lo contado queda en el evento. Las otras
   cajas se enteran en su próxima pasada y vuelven a Eventos.
10. **Reabrir** la caja de un evento cerrado descarta su conteo y vuelve a
    la caja.
11. **Eventos.** Una sola lista: «Próximos» (en armado, por fecha) e
    «Historial». Un evento cerrado se abre con su detalle y su informe PDF.
    Uno en armado o cerrado se puede **eliminar** (con confirmación): se
    borra del servidor con todo lo suyo (inventario, packs, ventas,
    bitácora y efectivo).
12. **Cerrar sesión.** Solo con la cola vacía (salvo un equipo dado de
    baja, cuya cola ya no puede subir: avisa que se pierde). Borra la copia
    local.

**Casos raros que se aceptan sin código:** dos equipos sin señal que abren
caja en eventos distintos terminan con dos cajas abiertas (se cierra la que
sobra). Si estás armando un evento y otro equipo abre una caja, la app te
lleva a esa caja. Un equipo mucho rato sin señal ve stock viejo; manda lo
que está en la mesa.

## Reglas de la casa

1. **Cobrar, cerrar e imprimir nunca necesitan señal.**
2. **Lo más simple que funcione.** Antes que cubrir un caso raro con código,
   se acepta y se anota en una línea. Una función a medias se borra, no se
   deja.
3. **Sube qué se hizo, baja cómo quedó.** Lo que sube son operaciones con id
   propio y deltas de stock; el servidor las aplica una sola vez aunque
   lleguen dos (idempotente). Lo que baja es el estado entero.
4. **Una sola puerta por recurso:** IndexedDB solo por `js/db.js`, la red
   solo por `js/red.js`, Postgres solo por `servidor/base.mjs`.
5. **Cero dependencias en el cliente**: sin build y sin CDN, porque tiene que
   arrancar sin señal. El servidor sí puede tener (`package.json`).
6. **Un click de más nunca son dos escrituras:** toda acción asincrónica
   apaga su botón mientras corre.
7. **Que las diferencias se vean:** bitácora de lo que cambia con la caja
   abierta, conteo a ciegas, anular marca y no borra.
8. **Español** en interfaz, código y comentarios. La interfaz trata de
   **tú**.
9. **Comentarios cortos que dicen por qué**, solo donde no es obvio. Nada
   de historia («antes era…», fases, números de sección): eso vive en git.
10. **El texto en pantalla dice qué está pasando** («3 sin subir»), no cómo
    funciona la app. Dos excepciones: las advertencias antes de algo
    irreversible, y una línea que dice para qué sirve la pantalla en cuatro
    puntos clave (armado, abrir caja, editar inventario y cerrar caja), para
    quien no conoce la app. En ninguna otra.
11. **La documentación es este archivo.** Commits cortos.

## Modelo de datos

Entidades: `Shift` (evento), `Band`, `Product`, `ProductVariant`, `Pack`,
`Sale`, `SaleItem`, `Movement` (bitácora) y `CashMovement` (efectivo). Los
nombres de campo de `Band`, `Product` y `ProductVariant` vienen de la tienda
(`../pagina_merch`), pero no hay dependencia.

- **Ids con `crypto.randomUUID()`**, generados en el equipo.
- **El inventario es de cada evento.** `Band.shiftId` dice de cuál; sus
  productos y tallas cuelgan de ella. Un evento nuevo empieza vacío. No hay
  catálogo entre eventos: eliminar una banda o un producto lo borra con lo
  que tiene adentro.
- **Una talla no se borra: se deja en 0**, y en 0 queda fuera de juego (no
  se cuenta al cerrar).
- **`Product.type`** da el icono y decide si el formulario pide tallas
  (solo `POLERA`) o una sola cantidad.
- **`SaleItem` guarda snapshots** (`productName`, `bandName`, `unitPrice`,
  `productType`): editar el inventario no reescribe lo vendido.
- **Todo monto es un entero en pesos.** Se escribe con `ui.inputPesos` y
  se lee con `ui.leerPesos`, que acepta «92.150» y rechaza «92,15».
- **`Sale.payments`** es `[{ method, amount }]` y admite medios mezclados.
- **Anular** marca `voidedAt` y `voidReason`: `REFUND` (el cliente
  devolvió; lleva `refunds`, nunca con tarjeta) o `ERROR` (nunca pasó; queda
  fuera de todos los totales). Solo devuelve el stock.
- **`Shift`** tiene tres estados: **en armado** (`createdAt`, sin
  `openedAt`), **caja abierta** (`openedAt`, sin `closedAt`) y **cerrado**.
  Al crear guarda `title`, `date` (`YYYY-MM-DD`) y `cardFeePct` (la última
  usada). Al abrir
  caja: `openingFloat`, `bandOrder` (nombres de banda por unidades vendidas
  antes, congelado) y `openingStock`. Al cerrar: `closingStock`,
  `countedCash` y `difference`. Los eventos de antes del armado no tienen
  `date`: vale el día en que se abrió la caja.
- **`Pack`** es una promoción: `tipo` (CANTIDAD, COMBO o REBAJA),
  `premio` (PRECIO, PORCENTAJE o GRATIS), `price` (el precio o el
  porcentaje), `items` (grupos `[{ cantidad, productos: [ids] }]`),
  `activa` y `name`, la frase al guardarla («2 poleras de cualquier banda
  por $25.000»). Los de antes (`[{ productId, cantidad }]`, sin `tipo`) se
  leen igual. No tiene stock propio: se vende como sus productos, cada
  línea con su parte del precio (en proporción a los precios normales) y la
  frase en `packName`, que es lo que nombran el cierre y el informe. Solo se
  aplica si ahorra.
- **`CashMovement`**: efectivo que entra o sale sin ser venta (`sentido`
  ENTRA o SALE, `monto`, `comentario`). No se edita ni se borra: un error se
  corrige con otro en sentido contrario.
- **Efectivo esperado** = inicial + cobrado en efectivo (ventas que
  ocurrieron, incluidas las devueltas, nunca las `ERROR`) − devuelto en
  efectivo + entradas − salidas.
- **Comisión de tarjeta:** costo del medio de pago, no un reparto. Parte con la
  última usada y se fija en el detalle del evento cerrado, junto al
  informe. Se prorratea por línea y se descuenta de lo de cada banda («A
  repartir») en ese detalle y en el informe. **No hay comisiones de
  banda**: los tratos se hacen a mano sobre lo que queda a repartir.
- **`Movement`**: tipos ALTA, STOCK y PRECIO (BAJA y NOMBRE solo en
  eventos viejos), con antes, después, comentario opcional (el campo se
  llama `motivo`) y snapshots de nombres. Solo con la caja abierta: el
  armado no registra, ahí se está montando el inventario.
- **Locales del equipo:** `outbox` (la cola, clave autoincremental para
  conservar el orden) y `config` (token, id del equipo, última comisión
  usada). Ninguno baja ni se reemplaza al sincronizar.

## El servidor

- `GET /api/estado` devuelve la cuenta entera con la forma de los almacenes
  del cliente. Antes aplica lo pendiente del log; si algo queda sin aplicar
  contesta 503, para que ningún equipo reemplace su copia con una foto que
  no incluye ventas ya subidas.
- `servidor/aplicar.mjs` aplica las operaciones a las tablas en orden de
  `seq`. Aplicar dos veces da lo mismo que una: los inserts van por id con
  `ON CONFLICT DO NOTHING`, y el stock solo se mueve por las líneas que la
  sentencia acaba de insertar. Una operación de tipo desconocido (o vieja,
  como EVENTO_CERRANDO, EVENTO_ARCHIVADO y EVENTO_VISIBLES) se marca
  como aplicada para no trabar la cola.
- **Ninguna operación traba la cuenta.** Todo valor pasa por `comoEntero`,
  `comoFecha`, `comoDia` o `comoPct` antes de llegar a una columna. Si una choca igual
  con la base por su contenido (SQLSTATE 22 o 23), se aplica de a una y la
  que no entra queda con `error_al_aplicar` (sigue en el log). Los errores de
  red o de esquema no marcan nada: se reintenta.
- Las filas vacías que crea una operación que llega antes que su
  contenedor (un «esqueleto») no bajan a los equipos, ni lo que cuelga de
  un evento esqueleto. Una banda sin evento (de un equipo sin actualizar)
  tampoco baja.
- Eliminar un evento, una banda o un producto borra lo suyo en cascada.
- Lo común a los endpoints vive en `servidor/`: `http.mjs` (respuestas,
  `ES_UUID`), `auth.mjs` (quién llama), `clave.mjs` (huellas y el
  señuelo del login), `limite.mjs` (intentos de login).
- El sello sale **siempre del token**, nunca del cuerpo. Un token de caja no
  vence; la sesión del operador vence a los 30 días.
- Los tipos de operación viven en `js/tipos-de-operacion.js`, que no importa
  nada y lo cargan el cliente y el servidor.
- **El panel del operador (`/panel/`)** es una página aparte, para el
  celular: ver los sellos y dar de baja un equipo perdido. No es la app y el
  service worker no lo cachea.

## Identidad visual

- **Monocroma**, como la tienda: fondo `#0a0a0a`, texto `#fafafa`, grises
  `neutral`. El acento es blanco.
- **Verde, ámbar y rojo plenos significan estado** y nada más los usa. Las
  versiones `-dim` son direcciones (ALTA/BAJA), no alarmas.
- **Solo las bandas tienen tono propio** (`--banda-1..6`), repartido por
  orden de creación dentro del evento y buscado por nombre. La clase
  `tono-N` define `--tono`.
- **Todo color y medida vive en `css/tokens.css`**; ningún otro archivo
  escribe un color literal.
- **Tipografía en dos roles:** grotescas del sistema (`--font-ui`) para la
  interfaz y monoespaciada (`--font-mono`) para todo monto. La marca es una
  imagen (`img/`), no una fuente.
- **Iconos de tipo:** SVG a mano en `ui.iconoTipo`, en trazo con
  `currentColor`, dibujados en 24×24 para verse a 16 px.
- **Tres maquetas de etiqueta + número:** `.linea-calculo` para mostrar un
  resultado, `.campo` para pedir un dato en una tarjeta ancha y
  `.fila-monto` para pedirlo en una columna angosta.
- **El informe** (`js/informe.js`) son hojas A4 en HTML impresas con
  `window.print()`: arqueo, inventario, una hoja por banda y el registro de
  ventas. Invierte la paleta (tokens `--papel-*`).

## Estructura

```
index.html, manifest.webmanifest, sw.js   la PWA (sw.js: cache-first salvo /api/* y /panel/)
_headers, netlify.toml   cabeceras y build de Netlify
img/, icons/             logos e iconos de la app; marca/ son los originales (no se publican)
css/tokens.css · app.css · informe.css
js/db.js                 IndexedDB: esquema, migraciones y transacciones
js/ui.js                 el(), formatearCLP(), fechaLocal(), iconos
js/bandas.js · productos.js · variantes.js · catalogo.js   el inventario de un evento
js/packs.js              las promos: guardarlas, su frase y cómo se aplican al carrito
js/conteo-efectivo.js    el efectivo: el total a mano o por billete y moneda; solo se guarda el total
js/turnos.js             eventos: crear, abrir caja, resumen, arqueo, cierre
js/ventas.js             venta atómica y anulación
js/movimientos.js        la bitácora
js/operaciones.js        escribir en la cola
js/tipos-de-operacion.js los tipos, compartidos con el servidor
js/sincronizar.js        subir la cola y bajar la cuenta
js/red.js · sesion.js · dispositivo.js
js/ajustes.js · instalar.js · informe.js · diagnostico.js
js/piezas-evento.js      la pantalla de un evento (venta y detalle)
js/vista-*.js            login, eventos, armado, apertura, caja, ventas, productos,
                         promos, cierre, datos (Configuración)
js/app.js                arranque y router
panel/                   el panel del operador
netlify/functions/       la API, un archivo por ruta: salud, sesion,
                         operaciones, estado, cuenta y operador-* (las dos
                         últimas, solo para el panel)
servidor/                código compartido por las funciones
sql/                     el esquema, numerado, se corre a mano
servidor-local.mjs       la app + la API en esta máquina
probar-api.mjs           pruebas de los endpoints contra la base del .env
probar-base.mjs          ¿sirve la cadena? ¿está el esquema?
dev-sello.mjs            crea/borra el sello de prueba zz-dev
hash-clave.mjs           crea la cuenta de un sello o del operador
publicar.py              arma publicar/ (lo corre Netlify)
```

## Desarrollo

```bash
node servidor-local.mjs      # la app + la API en http://localhost:8080, contra el .env
```

- Sin `.env` arranca igual y la API contesta «sin configurar». Para tocar
  solo el cliente alcanza con `python -m http.server 8080 --bind 127.0.0.1`.
- **¿El navegador sigue mostrando lo de antes?** Es el service worker
  (cache-first). DevTools → Application → Unregister, y Ctrl+Shift+R.
- **Red mala a pedido:** `?red=off|lenta|intermitente|corta`. `corta` deja
  que el servidor procese y pierde la respuesta: es la que prueba que un
  reintento no duplica.
- `node probar-api.mjs` corre los endpoints contra la base del `.env`
  (crea y borra sellos de prueba: usar `dev`). `node probar-base.mjs`
  prueba la conexión.
- **Para entrar a la app local:** `node dev-sello.mjs` crea el sello
  `zz-dev` y deja usuario y clave en `.dev-sello.json` (ignorado por git).
- **Una segunda caja** se simula con un script de Node que habla con
  `servidor-local.mjs` como otro dispositivo (login, `/api/estado`,
  `/api/operaciones`).
- `window.confirm` bloquea la automatización del navegador: al probar,
  reemplazarlo antes con `window.confirm = () => true`.

## Publicar

- **Cada push a `main` publica** (Netlify corre `publicar.py`, que copia lo
  necesario a `publicar/` y verifica el `PRECACHE`). El `git push` lo corre
  el usuario.
- **`CACHE_VERSION` se calcula sola** (hash del contenido, en `publicar.py`
  y en `servidor-local.mjs`). Lo único a mano: un archivo nuevo de la app
  va en el `PRECACHE` de `sw.js`. Los equipos buscan la versión nueva al
  volver a la app y cada 30 s, ven «Hay una versión nueva» y
  actualizan a mano (`skipWaiting` solo con «Actualizar», para no cambiar
  de versión a mitad de una tocata).
- **SQL antes que código.** Los archivos de `sql/` se corren a mano en el
  editor de Neon, en orden, **en las dos ramas** (producción y `dev`), antes
  de publicar el código que los usa. Son idempotentes. En producción, solo
  lo que ya está en `main`: el SQL de una rama se prueba en `dev`.
  **`sql/10` borra el catálogo de antes** (las bandas sin evento).
- **Verificar:** `curl -s https://cajadoblecara.netlify.app/api/salud`
  (dice entorno, deploy y si la base responde) y
  `curl -s https://cajadoblecara.netlify.app/sw.js | grep CACHE_VERSION`.
- **Equipos sin actualizar** siguen subiendo ventas normalmente
  (`/api/operaciones` acepta sus tipos viejos); lo que llamaban a endpoints
  que ya no existen simplemente falla en silencio hasta que actualizan.
- **Crear una cuenta:** `node hash-clave.mjs` en una terminal real; da el
  `insert` para pegar en Neon. La clave no sale de esa máquina.
- `DATABASE_URL` tiene un valor por contexto (producción y `dev`) y tiene
  que ser la cadena *pooled*.
- **Un equipo se estrena con señal y no el día del evento**: sin haber
  iniciado sesión nunca, no arranca offline.

## Para después

- **Movimientos de efectivo en pantalla.** El almacén local, el tipo de
  operación `CAJA_MOVIMIENTO`, el servidor y el arqueo ya los cuentan;
  falta el módulo del cliente que los registra, la pantalla con la caja
  abierta y el desglose al cerrar.
