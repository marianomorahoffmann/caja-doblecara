# Caja Doblecara

Punto de venta (POS) offline para vender merch en eventos del Colectivo Doblecara.

> # ⚠️ EL MODELO CAMBIÓ — LEER `SINCRONIZACION.md` §11 PRIMERO
>
> La app deja de ser **offline-first con sincronización encima** y pasa a
> ser **una app conectada con resiliencia offline**. La cuenta es dueña
> de los datos; el equipo guarda una réplica.
>
> **Lo que eso NO autoriza**, porque es lo primero que se malinterpreta:
> nada en el camino de cobrar, cerrar o imprimir puede necesitar señal.
> Esa condición no se tocó y sigue arriba de todo (§1). Lo que cambió es
> el objetivo: **que todos los eventos terminen en la cuenta**. Un evento
> que terminó y no subió dejó de ser un final feliz y pasó a ser una
> deuda que la app tiene que mostrar.
>
> Nada de lo construido se tira. Las decisiones —réplica completa; no se
> borra nada que tenga historia (bandas, productos, eventos, ventas); una
> talla en cero está fuera de juego; la bitácora registra pero no
> deshace; y la pantalla principal lista los eventos de la CUENTA con lo
> local etiquetado «LOCAL»— están en el **§11 de `SINCRONIZACION.md`**.
>
> **La Fase 4 y la Fase 5 están TERMINADAS** (`4a` a `4f` y `5a` a
> `5g`, 180/180 en `probar-api.mjs`). Con la 4 quedaron construidas las
> cinco decisiones de arriba; con la 5, **dos personas cobrando de la
> misma caja**. Lo que sigue es la Fase 6, el pulido.
>
> **⚠️ HAY UN `sql/09` ESPERANDO.** La Fase 4 y la Fase 5 se publicaron
> sin ningún SQL, pero lo que vino después de mirarlas en producción sí
> trae uno: `alter table evento add column activo` (archivar eventos).
> **Hay que correrlo en Neon ANTES de publicar el sitio**, en las dos
> ramas. Sin esa columna, la operación `EVENTO_ARCHIVADO` hace rebotar
> la sentencia y —como se aplican en orden— traba la cola del sello
> entero. Es el mismo error de orden que costó caro con la `4a`, esta
> vez anotado antes.

> **Se está construyendo la sincronización multidispositivo: ver
> `SINCRONIZACION.md`.** Es el acuerdo de qué se va a construir y por qué (25
> decisiones, con lo descartado y lo que falta decidir). Ya cambió una cosa de
> este archivo —la comisión de tarjeta se declara al abrir— y va a cambiar
> varias más. Su §9 lleva la lista de lo que queda desactualizado acá.
>
> **Hay cambios planificados: ver `LISTA-DE-CAMBIOS.md`.** Es la lista
> acordada de qué se va a modificar y por qué, con las propuestas que ya se
> descartaron (para no volver a proponerlas) y las decisiones de este archivo
> que quedan pendientes de reescribir. Léela antes de tocar la app: varias
> partes de este documento describen cómo funciona **hoy**, no cómo va a
> quedar.

## Qué es y cómo se ejecuta

Es una **PWA de archivos estáticos**: HTML, CSS y JavaScript sin build step,
sin framework y sin dependencias de red en tiempo de ejecución.

- **En el evento**: instalada como PWA en el notebook de la caja. Cobra,
  cierra e imprime **sin señal** —esa es la condición dura (§1 de
  `SINCRONIZACION.md`)— y lo que se hizo sube cuando la señal vuelve. No
  requiere Node, Python ni ningún runtime instalado.
- **En desarrollo**: hay que servirla por HTTP, porque los service workers
  y varias APIs del navegador están bloqueados en `file://`.

```bash
node servidor-local.mjs
# luego abrir http://localhost:8080
```

Sirve los archivos **y** corre las funciones de `netlify/functions/` bajo
`/api/*`, contra la base que diga el `.env`. No es un servidor de mentira:
importa las mismas funciones que Netlify va a correr. Sin `.env` arranca
igual y la API contesta `sin configurar`, que es lo mismo que contestaría
un despliegue al que le falta la variable.

Para trabajar solo el cliente alcanza con lo de antes, que es más corto y
no necesita Node ni credenciales:

```bash
python -m http.server 8080 --bind 127.0.0.1
```

El `--bind 127.0.0.1` no es opcional por comodidad: sin él, `http.server`
escucha en toda la red local y Windows pide permiso de firewall. (El
servidor de Node escucha en `127.0.0.1` por lo mismo.)

Ninguno de los dos es parte del producto: son **andamiaje de desarrollo**.

⚠️ **Editaste un archivo y el navegador sigue mostrando lo de antes.** Pasa
seguido y confunde mucho, porque parece que el cambio no funcionó. Son dos
cachés distintos, y hay que saltar los dos:

1. **El service worker**, que es cache-first. Se salta subiendo
   `CACHE_VERSION` en `sw.js` (que hay que subir igual, por la regla de
   más arriba).
2. **El caché HTTP del navegador.** `http.server` de Python no manda
   ninguna cabecera de `Cache-Control`, así que el navegador se guarda los
   `.js` por su cuenta y los reusa aunque cambien en el disco. Es la misma
   trampa que `_headers` resuelve en producción con `no-cache`.
   - **`servidor-local.mjs` sí manda `no-cache`**, igual que producción,
     así que con él este segundo caché deja de estorbar. El del service
     worker sigue estando: ese es cache-first a propósito.

Lo que destraba las dos: en DevTools, **Application → Unregister** el
service worker y **Ctrl+Shift+R** (recarga forzada). Si el cambio sigue sin
aparecer, todavía estás viendo el archivo viejo — no es que el código esté
mal.

## Decisiones de arquitectura

**Por qué PWA y no un HTML suelto.** Desde `file://` el navegador bloquea
service workers, IndexedDB (en Chrome), `storage.persist()` y File System
Access. Con un origen real (`https://` o `localhost`) las cuatro funcionan.
La PWA se instala una vez con internet y después vive offline para siempre.

**Por qué no un servidor local empaquetado.** Se evaluó incluir un binario
de servidor en el zip. Se descartó: SmartScreen y los antivirus corporativos
bloquean ejecutables desconocidos, y que eso falle *en el evento* es peor
que el problema que resuelve.

**Estrategia de cache: cache first.** Los archivos solo cambian cuando se
publica una versión nueva, y la prioridad absoluta es funcionar sin señal.
⚠️ Consecuencia: **hay que subir `CACHE_VERSION` en `sw.js` cada vez que se
modifica un archivo de `PRECACHE`**, o los usuarios siguen viendo la versión
vieja.
- **La única excepción es `/api/*`, que es network-only.** Una respuesta del
  servidor guardada es una mentira con fecha de vencimiento: el diagnóstico
  diría "el servidor responde" con el servidor caído. Y al no interceptarla,
  sin señal falla como falla la red de verdad, que es lo que hay que poder
  distinguir de una respuesta real.

**Persistencia de datos.** IndexedDB como almacén vivo, más respaldo a
`.json` (pantalla "Datos", `js/exportar.js`).

**Toda llamada de red pasa por `js/red.js`, y por ningún otro lado.**
Es el mismo principio que `db.js` aplica a IndexedDB: una sola puerta
significa que las esperas y los reintentos se deciden en un archivo.
- La consecuencia práctica es que **simular una red pésima es tocarle
  una perilla al código que ya corre en producción**, y no montar un
  mundo paralelo que se le parece. Se activa por URL:
  `?red=off|lenta|intermitente|corta`.
- **Por la URL y no por una tecla escondida, porque un parámetro no
  sobrevive a una recarga.** Una combinación de teclas se puede quedar
  activada sin que nadie se entere; esto se muere solo, y la app
  instalada arranca desde el `start_url` del manifest, que no lo lleva.
- El importante de los cuatro es **`corta`**: los otros tres fallan
  *antes* de que el servidor se entere, así que del otro lado no pasó
  nada. `corta` deja que la petición se procese entera y recién ahí tira
  la respuesta. Es el único que prueba la idempotencia — el servidor
  aplicó la operación, el equipo cree que falló, y va a reintentar.
- Un fallo simulado se ve **igual que uno real** (un `TypeError`, lo que
  tira `fetch` cuando no hay a quién hablarle). Si el código de arriba
  pudiera distinguirlos, la simulación no probaría nada.

**La bandeja de salida (`js/operaciones.js`).** Cada venta, anulación y
línea de bitácora deja además una **operación** en el almacén `outbox`,
escrita **en la misma transacción que el dato**. Es el cimiento de la
sincronización (`SINCRONIZACION.md` §4.5): `js/envio.js` la vacía contra
el servidor, y desde la Fase 3a el servidor la aplica.
- **Se manda qué se hizo, no cómo quedó.** Los valores absolutos se
  pisan entre dos cajas offline; los deltas se suman. Es la decisión de
  la que cuelga todo lo demás (§4.2).
- **Sube también la vida del evento**, no solo lo que pasa adentro:
  `EVENTO_ABIERTO`, `EVENTO_CERRADO`, `EVENTO_REABIERTO` y
  `EVENTO_COMISION` (`js/turnos.js`). Sin ellas el servidor tenía las
  ventas de un evento y no el evento —cada venta llevaba su `shiftId` y
  ese id no apuntaba a nada—, así que con el notebook muerto se podía
  reconstruir qué se vendió pero **no el arqueo**: faltaban el efectivo
  inicial, la comisión, el conteo y la diferencia.
- **Y sube el AJUSTE DEL CONTEO**, que durante mucho tiempo no lo hizo.
  Al cerrar, el stock de cada variante queda en lo **contado**; eso es
  una escritura como cualquier otra y ahora deja su `VARIANTES` con los
  deltas `contado − esperado` en la misma transacción. Antes solo subía
  el *acta* del conteo (dentro de `EVENTO_CERRADO`), así que la tabla
  `variante` del servidor se quedaba en lo **esperado** y la diferencia
  de cada talla no se corregía nunca. Con una sola caja no se notaba;
  el día que el catálogo baje al entrar, la fusión habría pisado el
  conteo de anoche con el número viejo — y contar es lo único que la
  app le pide a una persona. Es la pregunta 10 del §10.
- **Y sube el CATÁLOGO** (`BANDA`, `PRODUCTO`, `VARIANTES`, Fase 3b).
  Van **sin `shiftId`**, porque el catálogo es del sello y no de una
  tocata: colgar una banda cargada un martes cualquiera del último
  evento abierto sería inventar una relación que no existe.
  - **Tres tipos y no ocho**, por la misma regla que colapsó los cinco
    movimientos en uno: crear una banda, renombrarla y archivarla son el
    mismo trabajo del otro lado —un upsert por id—, porque `activa` es un
    campo más de esa fila.
  - **Las variantes van aparte** porque son lo único del catálogo que se
    mueve en **deltas**. Un nombre no tiene delta y se pisa; el stock se
    suma (§4.2). Mezclarlos en un tipo sería juntar la cosa que se pisa
    con la que se acumula.
  - **La bitácora no alcanzaba, y no por poco.** Un `Movement` solo
    existe con un evento abierto (`conRegistro`), así que un producto
    cargado en la apertura no le llegaba al servidor por ningún camino.
- **La bitácora contesta POR QUÉ; el catálogo contesta QUÉ.** Los
  `MOVIMIENTO` se archivan y **no** mueven stock del otro lado. Eso cierra
  la pregunta 8 del §10 —cómo aplicarle un movimiento a una variante si
  no lleva su id— al revés de como estaba planteada: no hay que
  aplicárselo a nada.
- **Los tipos viven en `js/tipos-de-operacion.js`, que no importa nada.**
  Eso es lo que permite que lo carguen los dos lados: el navegador y el
  endpoint que los recibe. Cuando eran dos listas iguales en dos
  archivos, agregar un tipo y olvidarse de uno no fallaba al escribirlo
  ni al desplegar — fallaba cuando alguien vendía, con un 400 que trababa
  la cola entera.
- **No entra al respaldo ni al contador de "lo que hay guardado"**, las
  dos cosas por quedar fuera de `db.ALMACENES_DATOS`. Los datos que
  describe ya están en los otros almacenes; lo único que agrega es "esto
  no se subió todavía", que solo vale para esta máquina. Y meterla al
  respaldo convertiría restaurar un `.json` en una forma de **empujar**
  operaciones viejas al servidor, que es justo lo que §4.22 prohíbe.

**El catálogo baja, y bajar es FUNDIR (`js/catalogo-remoto.js`).** La
otra mitad de la Fase 3b. La primera hizo que un producto cargado acá
llegue al servidor; esta hace que llegue al otro equipo, que es el
entregable: un notebook nuevo inicia sesión, aprieta *Traer el catálogo
del sello* y queda con el inventario entero en vez de que alguien vuelva
a tipear cuarenta poleras.
- **Se suma y se actualiza; NUNCA se borra** (§4.24). Después de vaciar
  la bandeja, una fila local que el servidor no tiene es una que nunca
  subió —un equipo que todavía no importó su historial—, así que
  borrarla sería perder stock real en silencio, que es lo único que esta
  app no puede hacer.
  - La contrapartida que tenía —una talla vaciada en **otro** equipo
    volvía a aparecer acá, porque el servidor la borraba y "no viene en
    la respuesta" es indistinguible de "nunca la tuve"— se cerró en la
    Fase 4a: ya no se borra ninguna, así que la fila viene en cero y los
    dos equipos convergen (ver más abajo). Archivar se propagaba desde
    siempre —`active` es un campo, no una ausencia—, y sigue siendo la
    forma normal de sacar algo del catálogo.
- **No se baja con la bandeja sin vaciar, y es la condición dura.** El
  stock del servidor es la suma de los deltas que le llegaron; con
  operaciones sin subir esa suma no las incluye, y bajarla pisaría una
  venta o una reposición que sí ocurrió. Primero se drena; si quedó
  algo, no se baja nada y se dice por qué. Es lo contrario de
  `historial.js`, que ante el mismo fallo sigue: allá lo que se manda
  entra con ON CONFLICT DO NOTHING y no pisa nada.
- **Lo que se escribe no deja operación en la bandeja.** No rompe el
  §4.5 —«el dato y su operación en la misma transacción»—, porque esa
  regla es para lo que se decide ACÁ: esto es la copia de una decisión
  ajena que ya está anotada del otro lado. Si dejara operación, cada
  bajada le devolvería al servidor lo que acaba de recibir.
- **`createdAt` no se pisa nunca si acá ya hay uno.** Es el ancla del
  tono de cada banda (se reparten por orden de creación), así que un
  createdAt que se mueve es una banda que cambia de color sola.
- **Un choque de slug se salta y se explica.** `slug` es índice ÚNICO en
  IndexedDB: dos equipos que crearon «Zarpa» cada uno por su lado
  abortarían la transacción entera con un error que no dice nada. Se
  omite esa fila —y lo que cuelga de ella, que sería invisible— y el
  panel dice cuál renombrar.
- **Es un botón y no algo automático al arrancar.** La fusión pisa el
  stock local con el del servidor, y eso no puede pasar solo mientras
  alguien monta la mesa: si el servidor está atrasado por otro equipo,
  la caja mostraría unidades que no están.
- **Del lado del servidor baja un ÁRBOL COMPLETO o no baja.** Un
  producto cuya banda todavía es un esqueleto —la fila de nombre vacío
  que `aplicar.mjs` inserta para que la foreign key no trabe la cola— no
  viaja: del otro lado sería una banda sin nombre. Cuando llegue la
  banda de verdad, la próxima bajada lo trae.

**Unirse al evento que ya está en curso (`js/eventos-remotos.js`).** La
Fase 3c, y el final del camino que empezó con la bandeja de salida. Un
segundo notebook llega a la mesa a mitad de la tocata, inicia sesión y se
une al evento abierto del sello en vez de abrir uno propio.
- **Que abriera el suyo no es un detalle estético.** Serían dos arqueos
  con dos efectivos iniciales, dos informes, y un cierre que no cuadra en
  ninguno de los dos porque la mitad de las ventas está en el otro.
- **Unirse es traer el CATÁLOGO primero y el evento después.** Sin
  catálogo, el evento que baja habla de variantes que este equipo no
  tiene: la caja aparecería vacía y el conteo del cierre no podría
  existir. De paso hereda la regla dura de `catalogo-remoto.js` —no se
  baja con la bandeja sin vaciar—, que es el único momento en que este
  equipo puede estar en desacuerdo con el servidor.
- **Se pregunta dos veces por el evento, y la segunda no es de más.**
  Entre la primera y el final pasó una subida entera y una bajada de
  catálogo; en ese rato el evento pudo cerrarse desde la otra caja, y
  unirse a uno cerrado sería vender dentro de un arqueo que ya se hizo.
- **Un equipo con su propio evento abierto no se une, y se le dice por
  qué.** Dos eventos abiertos en la misma base romperían
  `turnos.turnoAbierto()`, que devuelve el primero que encuentra: la app
  entraría a vender en cualquiera de los dos sin decir en cuál.
- **Guardar el evento no deja operación en la bandeja**, por lo mismo que
  la fusión del catálogo: es la copia de una decisión ajena. Un
  `EVENTO_ABIERTO` emitido acá no rompería nada —el upsert solo rellena—
  pero mentiría sobre quién lo abrió y cuándo.
- **Del lado del servidor baja el ABIERTO y nada más.** Un evento cerrado
  es interesante por sus ventas, y esas no viajan: mandar la cáscara —su
  arqueo, su conteo, sin una sola venta adentro— haría que la pantalla
  mostrara un evento que vendió cero. Y un **esqueleto** tampoco baja: la
  fila que `aplicar.mjs` crea cuando una venta llega antes que su
  apertura tiene `cerrado_en` en null igual que un evento vivo, así que
  se distingue por `abierto_en`.
- **La tarjeta va ARRIBA de «Abrir un evento».** Cuando aparece, la de
  abajo es exactamente el error que esto viene a evitar.

**El log se convierte en estado (`servidor/aplicar.mjs`).** El servidor
recibe operaciones desde la Fase 1, pero hasta la Fase 2 solo las
archivaba: las tablas del estado —`evento`, `venta`, `venta_item`,
`movimiento` y el stock de `variante`— las llenaba únicamente la
importación del historial. Se veía en la pantalla: un sello subía su
historial, vendía una noche entera y seguía viendo los mismos eventos de
siempre.
- **Se aplica en orden de `seq`, el del servidor.** `creada_en` es el
  reloj del equipo que la generó, y dos relojes de dos notebooks no
  coinciden nunca. El orden lo decide quien recibe
  (`SINCRONIZACION.md` §5.1).
- **Se aplica DESPUÉS de contestar que sí, y fallar no tumba la
  subida.** Son dos promesas de tamaños distintos: «tu venta no se
  pierde» sostiene la app entera, «el resumen está al día» es una
  comodidad. Si la segunda pudiera tumbar a la primera, un payload que
  el servidor no supo leer trabaría la cola de un equipo — el desastre
  que el §4.24 prohíbe. Por eso `aplicarPendientes` no lanza: devuelve
  cuántas aplicó y lo que falló queda pendiente para la próxima.
- **Aplicar dos veces da lo mismo que aplicar una.** Casi todo lo cumple
  por su forma —inserts por el id del cliente con `ON CONFLICT DO
  NOTHING`, y updates de valores absolutos sobre una fila concreta—. La
  excepción es el **stock**, que se mueve en deltas. Ahí la regla es que
  el stock se mueve solo por las líneas que la sentencia **acaba de
  insertar de verdad**: de ahí los CTE de VENTA y ANULACION. Una línea
  que ya estaba no devuelve nada, así que no mueve nada.
- **Una venta crea el evento vacío si hace falta.** `venta` y
  `movimiento` tienen foreign key contra `evento`, y una sentencia que
  rebota tira abajo la transacción entera — o sea, traba la cola por un
  problema de orden que se arregla solo. La fila vacía no inventa nada
  (un id y su sello) y `EVENTO_ABIERTO` la completa con un upsert que
  **rellena lo que está en null y no pisa nada**.
- **Un tipo que este servidor no conoce se marca como aplicada igual.**
  Es un cliente más nuevo que él; la operación queda entera con su
  payload, así que no se pierde nada. Lo que no puede pasar es que se
  quede pendiente para siempre trabando a las que vienen detrás, porque
  se aplican en orden.
- **Un lote vacío sirve para algo**: es la forma de pedir «drená lo que
  te quedó pendiente» sin tener que vender nada.

**El operador, y la única excepción al aislamiento (`sql/05`).** Existe
un rol por encima de las cuentas de sello —quien administra el
servicio— que puede entrar a cualquiera y ver todo
(`SINCRONIZACION.md` §4.12). Vive entero en el servidor: la app de la
caja no lo conoce ni lo va a conocer.
- **Son tablas aparte, no una columna `es_admin`.** Con una columna,
  escalar de sello a operador queda a un `UPDATE` de distancia. Con
  tablas separadas, un token de caja se busca en `dispositivo` y uno de
  operador en `sesion_operador`, y ninguna fila de una se convierte en
  fila de la otra. Lo práctico: **quien escribe un endpoint tiene que
  elegir a cuál le pregunta**, así que no hay forma de aceptar las dos
  sin darse cuenta.
- **`GET /api/cuenta?sello=<id>` es la única excepción al §4.11** («el
  sello sale del token, nunca del cuerpo»), porque el trabajo de este
  rol es mirar sellos ajenos. La otra mitad la sostiene el código: una
  **caja** que nombra un sello, incluso el suyo, recibe un 403.
- **Reusa `/api/cuenta` en vez de tener el suyo**, porque la pregunta es
  la misma y dos endpoints que contestan lo mismo algún día contestan
  distinto. Lo único que cambia es de dónde sale el sello; lo que viene
  después no sabe quién preguntó.
- **El registro de accesos anota VISITAS, no peticiones.** Un panel se
  refresca solo: con una fila por petición, media hora de mirada serían
  sesenta líneas idénticas. Se coalesce a treinta minutos, y la portada
  no cuenta —son nombres y números, no entrar a ningún sello.
- **Su sesión vence a los 30 días, y la de una caja nunca.** Allá
  caducar a mitad de un evento es un desastre y no se gana nada; acá lo
  que se abre es un teléfono con las ventas de todos los sellos.

**El panel del operador (`panel/`), que no es la app.** Una página
aparte del mismo sitio, `/panel/`, con su propio HTML, su CSS y su JS.
Se abre en un teléfono para ver qué sellos hay, cuáles están vendiendo
y cuánto llevan (`SINCRONIZACION.md` §4.25, Fase 2b).
- **No puede ser una pantalla más de la caja**, por dos razones
  independientes. Desde el login obligatorio, abrir la app registra el
  equipo que la abre: mirar desde el celular dejaría ese celular
  anotado como un equipo del sello. Y son dos cosas con requisitos
  opuestos — la caja existe para funcionar sin señal, y el panel no
  tiene nada que mostrar sin señal, porque todo lo que muestra vive del
  otro lado.
- **`sw.js` deja pasar `/panel/`**, la segunda excepción a cache-first
  después de `/api/*`. Sin eso, cache-first guardaría el panel en el
  caché de la **caja** —y entonces solo se actualizaría desde otro
  dispositivo— y sin señal el `catch` del final devolvería
  `index.html`: pedir el panel abriría el punto de venta.
- **Comparte lo que no puede diferir y nada más**: `css/tokens.css`,
  `js/red.js`, `js/ui.js` y `js/equipo.js`. **No** comparte la base: no
  importa `db.js` ni `sesion.js` y no abre IndexedDB ni una vez. Es el
  mismo origen que la app, así que podría; por eso está dicho.
- **Una sola pantalla.** Los sellos se listan y cada uno se abre en el
  lugar: sin rutas y sin vuelta atrás. Se usa con una mano, parado. Y
  encaja con el registro del §4.12 — abrir una tarjeta *es* entrar a
  ese sello, y eso es lo que queda anotado.
- **La portada no lleva semáforo.** No sabe qué reportó ningún equipo,
  solo cuántos hay: un punto de color ahí saldría del silencio, que es
  justo lo que `js/equipo.js` prohíbe. El color aparece adentro, por
  equipo.
- **Su sesión vive en `localStorage`** y no en IndexedDB, con su propia
  llave. Guardar una cadena en la base de la caja obligaría al panel a
  conocer ese esquema, que es lo único que no tiene por qué conocer.
- **Lo único que escribe es el nombre y la baja de un equipo**
  (`POST /api/operador-equipo`). Está acá y no en la caja por el caso
  para el que revocar existe: el equipo que se perdió. Si solo pudiera
  revocar una caja, haría falta **otra** caja del mismo sello, y un
  sello con un solo notebook se quedaría sin forma de hacerlo justo
  cuando la necesita. La contrapartida es que cada cambio queda
  anotado, con el equipo y con el texto que quedó.
- **Las acciones no se juntan; las visitas sí.** Una visita repetida es
  el panel refrescándose solo. Una baja es deliberada, y esconder la
  segunda dentro de la ventana de la primera sería perder el dato por
  ahorrar una fila.

**Y lo que hicieron los otros equipos BAJA SOLO (`js/refresco.js`).**
La Fase 5, y el espejo de `envio.js`: cada treinta segundos le pregunta
al servidor «¿qué pasó desde la operación N?» y aplica lo que venga
(`GET /api/cambios`). Es lo que convierte dos notebooks en una sola
caja: lo que vende una le baja el stock a la otra, y el historial del
evento es uno solo.
- **Lo que baja son OPERACIONES, no filas**, que es la decisión de la
  subida (§4.2) leída al revés. Hasta acá lo único que un equipo podía
  traerse era el estado ya resuelto —el catálogo y el evento abierto— en
  absolutos y apretando un botón. Un absoluto **pisa**, y pisar a mitad
  de la tocata cambia unidades bajo el dedo de quien está cobrando
  (§11.4); un delta se suma. Por eso esto puede correr solo y la fusión
  del catálogo no.
- **Aplica con las mismas reglas que `servidor/aplicar.mjs`**, y una de
  ellas hay que decirla dos veces: **una venta que ya está no se inserta
  y NO MUEVE STOCK**. Es la frase de los CTE del servidor, traducida.
- **El cursor se escribe en la MISMA transacción que lo aplicado**
  (`db.aplicarBajada`). Es lo único que impide sumar dos veces un delta;
  el equivalente exacto del `aplicada_en` de allá.
- **Un equipo sin cursor no baja el log entero: se pone en hora.** Su
  catálogo ya vino con el stock descontado, así que aplicarle encima los
  deltas que produjeron ese stock lo descontaría dos veces. De ahí que
  `/api/catalogo` mande además su `seq`, y que ese número se escriba
  junto con la fusión.
- **Lo que mandó este equipo no le vuelve.** Lo filtra el servidor por
  `device_id`. Para una venta habría alcanzado con el id; para un delta
  no hay más candado que ése.
- **`EVENTO_ABIERTO` no se aplica.** Unirse es un acto deliberado que
  trae el catálogo primero; copiarse un evento por enterarse de que
  existe dejaría a este equipo adentro de una tocata que nadie eligió.
- **Un choque de slug se saltea, y acá es más grave que en la fusión.**
  El slug es índice único: una colisión aborta la transacción entera, y
  con el cursor adentro este equipo se quedaría repitiendo el mismo lote
  para siempre.
- **Con la pestaña escondida no pregunta**, al revés que el motor de
  envío. Allá lo que espera son ventas que solo existen en este notebook;
  acá, información para una pantalla que nadie está mirando.

**Sin stock no se bloquea: se pregunta (§4.16).** `registrarVenta` dejó
de lanzar por stock y devuelve `{ ok: false, faltantes }`; la caja
pregunta *«la app dice que no quedan, ¿está en la caja igual?»*. Los
chips agotados **se aprietan** y el carrito acepta de más — con el botón
apagado, esa pregunta no se podía llegar a hacer nunca.
- **La jerarquía tiene tres escalones**: manda la mercadería que está
  sobre la mesa, después el servidor, después este equipo. Con dos cajas
  el número de la app se atrasa treinta segundos, y negarse a cobrar por
  eso, con gente esperando, es peor que un número negativo.
- **Se aplica siempre, aunque haya un solo equipo.** Dos comportamientos
  distintos según cuántas cajas haya confunden justo cuando hay apuro, y
  el bloqueo que se pierde ya tenía reemplazo: anular con motivo `ERROR`.
- **Un stock negativo se muestra como tal** (`-1`), no como «agotado»:
  un cero dice «no hay», un menos uno dice «hay una diferencia que va a
  aparecer al contar». La diferencia cae en el conteo del cierre, que es
  donde este proyecto ya decidió que las diferencias se ven.

**Cada venta lleva la marca del equipo que la cobró (§4.17).**
`Sale.deviceId`, estampado al vender y puesto por `refresco.js` en lo que
baja. La lista muestra todas las ventas del evento y el botón **Anular**
solo aparece en las propias: ver todo es lo que hace que el evento sea
uno solo, anular solo lo propio es lo que evita devolver plata de un
cobro ajeno con un cajón que no se está mirando.
- **Va como texto, nunca como color.** Una sola familia recibe tono
  propio en esta app, las bandas; un equipo con color le quitaría el
  significado a eso.
- **Solo aparece cuando hay más de un equipo** en la lista. Con una caja
  sola, el nombre del único notebook repetido cuarenta veces es ruido.
- **Sin marca es de este equipo.** Son las ventas anteriores a este
  cambio, y leerlas como ajenas dejaría sin anular todo lo vendido hasta
  hoy. Sin migración, como `Shift.selloId`.
- **Deja un caso sin salida y se acepta a sabiendas**: si el equipo que
  cobró se quedó sin batería, esa venta no se anula desde acá. La plata
  se devuelve a mano.
- **Y un equipo que restauró un respaldo pasa a ser «otro equipo» para
  sus propias ventas viejas**, porque el `deviceId` vive en `config`, que
  no entra al respaldo (§4.22: restaurar significa que este equipo está
  roto). Es el mismo caso de arriba y tiene la misma salida. Por eso la
  guarda vive solo en la interfaz y no adentro de `anularVenta`: una
  regla dura ahí convertiría esto en una puerta cerrada sin llave.

**El cierre avisa, no impide (§4.18).** Dos condiciones nuevas y las dos
son carteles.
- **Que lo cierre uno solo.** Al abrir la pantalla, el equipo emite
  `EVENTO_CERRANDO` y muestra si otro avisó antes. Es el único tipo de
  operación que **no es un hecho**: no toca ninguna tabla de ningún lado.
  Viaja por el log porque es el único camino que ya existe entre dos
  equipos. No hay bloqueo: si igual cierran los dos, gana el que confirme
  primero, que es lo que `cerrarTurno` ya hacía.
- **Que estén todos al día.** El arqueo se calcula leyendo la base local,
  así que una caja con tres ventas sin subir hace que el cierre se
  consuma mintiendo. Antes de cerrar se drena la bandeja, se baja lo que
  haya y se le pregunta al servidor por los demás —lo que reportó el
  último latido de cada uno—. Lo que falte se dice con nombre, y se
  vuelve a revisar al confirmar: entre abrir la pantalla y apretar el
  botón pasa todo el conteo.
- **Y aun así se puede cerrar.** Trabar el cierre hasta que aparezca un
  equipo que quizás se rompió dejaría el evento abierto para siempre.
- **Si la otra caja cierra, esta se entera.** El `EVENTO_CERRADO` baja y
  cierra el evento local; la pantalla de venta lo dice en vez de esperar
  a que alguien apriete Cobrar. Es el hueco medido de la Fase 3, cerrado.

**«Sin señal hace rato», en la pantalla de venta.** Diez minutos sin
poder hablar con el servidor —veinte pasadas fallidas seguidas— y aparece
una línea ámbar arriba de la caja. No es un error: se puede vender igual,
para eso está toda esta app; lo que hay que saber es que el stock puede
estar viejo y que lo que se cobre acá todavía no lo ve la otra caja.
- **El reloj cubre las dos formas de quedar a ciegas**: no llegar al
  servidor, y llegar pero no poder aplicar lo que trae. Las dos dejan a
  esta caja sin enterarse de lo que vende la otra, así que las dos tienen
  que avisar igual.
- **Sin contacto todavía se mide desde que arrancó la app**, no desde
  cero: un equipo recién abierto no está a ciegas, está por preguntar.

**La pantalla principal es la de la CUENTA (`js/vista-eventos.js`).**
El entregable de la Fase 4 y lo que hace visible el cambio de modelo
(§11.3.e). La lista de eventos ya no es la de este notebook: se arma
mezclando por id los eventos del servidor con los de acá, y lo que está
en las dos aparece una sola vez.
- **LOCAL es una etiqueta PERMANENTE, no un residuo de la
  importación.** Un evento hecho sin señal es LOCAL hasta que sube, y
  ésa es la forma en que la app dice lo que el §1 le exige decir: que
  hay una deuda. Va en ámbar, que en esta app quiere decir «mirá esto»,
  y lleva su botón *Cargar a la cuenta*. Que además sirva para rescatar
  los eventos anteriores a la cuenta es un uso más, y ese sí se termina.
- **Un evento que solo está en la cuenta SE TRAE, y recién ahí se
  abre.** Durante un tiempo esa fila no se abría y punto: sus ventas no
  bajaban, y un arqueo sin una sola venta adentro era peor que no
  abrirlo. Eso dejó de ser aceptable en cuanto la lista pasó a ser la de
  la cuenta — el informe de la noche que hizo la otra caja es
  exactamente lo que uno se lleva a la casa a hacer las cuentas.
  - **Baja de a UN evento, el que se pide** (`GET /api/eventos?id=`),
    con sus ventas, sus líneas y su bitácora. No hay «traeme todo el
    historial»: eso sería descargar temporadas enteras para mirar una
    noche.
  - **Traerlo NO mueve stock.** Esas ventas ya están descontadas del
    stock que el servidor tiene, que es el que este equipo se copió al
    bajar el catálogo. Aplicarlas otra vez descontaría dos veces lo
    mismo. Es la misma regla por la que `refresco.js` no vuelve a
    aplicar lo que quedó debajo de su cursor.
  - **Y una vez traído es indistinguible de uno hecho acá**: se abre, se
    lee, se imprime. Mientras no se trae, la fila muestra lo que el
    servidor sí sabe —cuándo fue, cuántas ventas y cuánto— sin chevron:
    todavía no es un botón y no puede parecerlo.
- **Un evento se puede ARCHIVAR, que no es borrar** (`Shift.active`,
  `evento.activo`, `sql/09`). Sale de la lista y queda en la sección
  plegada del final, con su botón de *Recuperar*; el evento, sus ventas
  y su bitácora siguen enteros.
  - **Es el mismo mecanismo que las bandas y los productos**, hasta en
    el nombre del campo. No hizo falta inventar nada: `active` es un
    campo más de la fila, y lo que no lo tiene cuenta como activo.
  - **Lo destapó la Fase 4.** Con la lista local, un evento de prueba
    molestaba en un equipo; desde que la lista es la de la cuenta,
    molesta en todos. Por eso archivar **sube**: hacerlo acá y que
    siguiera apareciendo en el notebook de al lado no resolvería nada.
  - **Archivar un evento que el servidor no tiene NO lo inventa.** Es la
    única operación de evento que no crea el esqueleto, y es deliberado:
    crearlo haría aparecer en la lista de todos justo el evento de
    prueba que alguien acaba de sacar de la suya.
  - **Un evento ABIERTO no se archiva.** La app entra a la caja por
    `turnos.turnoAbierto()`, que mira la base y no esta lista, así que
    un evento abierto y escondido seguiría siendo el evento en curso —
    la caja cobrando adentro de algo que no está en ninguna pantalla.
- **Sin respuesta del servidor no se etiqueta nada, y se dice.** Una
  lista sin ningún LOCAL se lee como «está todo arriba», que es justo lo
  que no se sabe cuando no hay señal.
- **La pantalla hace UNA llamada, y es `/api/cuenta`.** La tarjeta de
  «unirse al evento» salía de `/api/eventos` y ahora sale de esa misma
  lista: un evento del sello con `cerradoEn` en null y `abiertoEn` que no
  sea null —el segundo filtro deja afuera los esqueletos—. No se escribió
  un endpoint de lista aparte a propósito: dos endpoints que contestan lo
  mismo son dos que algún día contestan distinto, que es el mismo
  criterio con el que el operador reusa `/api/cuenta` y con el que se
  eliminó la exportación a CSV.
- **`/api/eventos` se queda con la pregunta que sí es suya:** «dame el
  evento abierto ENTERO para copiármelo», que es unirse (Fase 3c). Una
  lista para mirar y un evento para replicar son dos cosas.

**El evento sabe de quién es (`Shift.selloId`).** Lo que le da dientes a
«una vez cargados pertenecen única y exclusivamente a esa cuenta»
(§11.3.e). Se estampa al abrir el evento, al unirse a uno del sello y al
cargar a la cuenta uno que no lo tenía.
- **El caso que esto cierra llega por un respaldo.** Restaurar un `.json`
  de otro sello en este equipo pondría acá eventos ajenos, y sin la
  estampa se podrían cargar a esta cuenta: las ventas de una tocata que
  esta cuenta no vivió (§4.22). Ahora esa fila dice «Otra cuenta» y no
  tiene botón.
- **Null se lee como «de quien esté entrando ahora»**, que es la verdad
  de los eventos anteriores a este cambio: son de la época en que este
  equipo no pertenecía a nadie. Es un campo más sobre un almacén que ya
  existía, así que **no hubo migración**.
- **Nunca viaja al servidor.** Allá el sello sale del token y de ningún
  otro lado (§4.11). Acá sirve para lo contrario: para que este equipo se
  niegue a subir lo que no es suyo.
- **El catálogo no se estampa.** Un producto no es un hecho, es una
  herramienta; lo que hace daño al mezclarse son las ventas, y esas
  viajan con su evento. Ponerle dueño a cada fila del catálogo sería
  reconstruir en el cliente el aislamiento que ya vive en el servidor.

**Una cola trabada se ve, y se puede destrabar.** El §11.3.a no admite
que un pendiente se quede pendiente para siempre: eso es una verdad
paralela viviendo en un notebook. Hay dos formas de llegar ahí, y las dos
se muestran arriba de todo en la pantalla de Eventos.
- **Un 400** significa que este equipo mandó algo que el servidor no
  acepta, y como las operaciones suben en orden, detrás de esa se queda
  todo. Se muestra qué dijo el servidor, cuál es la trabada y cuántas
  quedaron atrás, y se ofrece **sacarla de la cola**.
  - **Para poder señalarla, el servidor tuvo que decir cuál es.**
    `/api/operaciones` ya nombraba el índice dentro de la frase; ahora va
    además como campo, porque leer un número de un texto en castellano
    funciona hasta el día que alguien mejora la redacción.
  - **Lo decide una persona que la está leyendo, nunca el equipo**, y lo
    que se pierde es el **aviso, no el hecho**: la venta sigue guardada
    acá y el evento se carga entero desde su fila, que manda los mismos
    datos por el otro carril y entra con `ON CONFLICT DO NOTHING`. Que
    ese carril exista es lo que hace aceptable el botón.
  - Sin índice no se ofrece sacar nada: descartar «la primera de la fila»
    sería tirar una operación sana por si acaso.
- **Un equipo revocado** no tiene arreglo desde acá —el token lo emite el
  servidor— pero se dice igual: sin eso, el contador de «sin subir»
  crecería para siempre sin explicación.

**La puerta: sin cuenta no se entra (`js/vista-login.js`).** Lo primero
y lo único que ve un equipo que nunca inició sesión. Sin cuenta no se
carga catálogo, no se abre un evento y no se vende
(`SINCRONIZACION.md` §4.9).
- **Se decide en el arranque de `app.js`, y en ningún otro lado.**
  Ninguna vista pregunta si hay sesión, porque ninguna se muestra sin
  ella.
- **Lo que se pregunta es local.** `sesion.hayToken()` lee IndexedDB y
  **no toca la red**. Un equipo que entró alguna vez cruza esa línea sin
  señal, con el servidor caído y hasta con el token revocado, que es lo
  que §4.10 exige. La puerta se cierra una sola vez en la vida del
  equipo: la primera. Lo que queda de riesgo —un equipo nuevo sin
  internet no arranca— no tiene arreglo en el código, porque el token lo
  emite el servidor; se maneja en `DEPLOY.md`, estrenando los equipos
  con señal y lejos de un evento.
- **Es una pantalla entera y no un cartel.** Un cartel se ignora, y lo
  que quedaría detrás es una app cobrando de verdad sobre un catálogo
  que no pertenece a nadie: equipos invisibles con ventas reales
  adentro, que es lo que este proyecto vino a resolver.
- **Ahí el engranaje no está.** Casi todo el panel habla de datos que
  ese equipo todavía no tiene, y lo único que aplicaría —el formulario
  de sesión— es la pantalla que se está mirando. Por eso ese formulario
  se **eliminó** de `vista-datos.js` en vez de quedar inalcanzable.
- **Cerrar sesión dejó de ser inocuo y ahora avisa.** Antes solo apagaba
  la subida; ahora deja el equipo afuera, y volver a entrar necesita
  señal — que es lo que menos hay montando una caja.

**Lo que el servidor sabe de la cuenta (`js/cuenta.js`).** Dentro del
bloque de Sincronización, con sesión iniciada: los equipos del sello con
lo que reportó el último latido de cada uno, lo que quedó guardado del
otro lado y los últimos eventos con lo vendido. Lo alimenta `GET
/api/cuenta`, el único endpoint con token que no es POST — porque solo
lee, igual que `/api/salud`.
- **No es todavía el panel del §4.25**, que se lee desde el celular y a
  treinta cuadras. Para eso hace falta una identidad que **no sea una
  caja** (el operador, Fase 2): con la que hay hoy, entrar desde el
  teléfono registraría ese teléfono como un equipo más del sello — un
  notebook fantasma en la lista que existe justo para contar notebooks.
  Lo que sí contesta son las mismas preguntas desde un equipo que ya
  entró, que con dos cajas en un evento no es poco.
- **Los eventos salen de las tablas, y las tablas están al día.** Hasta
  la Fase 2, `evento` y `venta` las llenaba solo la importación del
  historial y un evento en curso no aparecía en la lista. Desde la Fase
  3a el servidor aplica el log, así que aparece.
  - **Y esa lista es ahora la de la pantalla principal**, no solo la de
    este panel (Fase 4c). Por eso `/api/cuenta` devuelve 200 eventos y ya
    no 10: el tope viejo estaba justificado con «el histórico completo se
    lee en la app, que lo tiene entero», que es exactamente el supuesto
    que la Fase 4 invierte. El contador de
  operaciones se quedó igual de visible porque cambió de pregunta:
  distingue "no subió nada" de "subió y todavía no hay ningún evento que
  mostrar", y la fecha de la última dice cuándo fue el último contacto.
- **El punto de color mira lo que el equipo REPORTÓ, no hace cuánto.**
  Un notebook apagado desde el jueves está perfecto: los eventos son los
  sábados. Si el color dependiera del silencio, el panel estaría en ámbar
  todos los lunes. Gris para el que nunca latió — no dijo que está bien,
  no dijo nada.
- **Falla en silencio.** Sin señal no se puede contestar, y sin señal es
  el estado que esta app está hecha para aguantar: una línea gris, y el
  resto del panel —que es todo local— sigue igual.

**El diagnóstico se revisa en Configuración, pero corre al arrancar.**
Los siete chequeos (`js/diagnostico.js`) son lo que se mira *antes* de
salir a un evento, así que viven en el panel de configuración junto a los
respaldos, y no en un botón permanente del encabezado: un cartel que casi
siempre dice "todo bien" no justifica una barra en la pantalla donde se
cobra. Pero **corren al arrancar igual**, con el panel cerrado, porque uno
de los chequeos es el que registra el service worker — o sea, el que
enciende el modo offline. Se rehacen cada vez que se abre el panel: el
espacio libre y el permiso de la carpeta cambian mientras la app está
abierta.
- El registro del service worker no vive ahí sino en `app.js`, que además
  maneja el aviso de versión nueva; llega como dependencia. Y está
  **memoizado**: sin eso, cada apertura del panel engancharía otro
  listener de `updatefound` y el aviso saldría duplicado.
- Sin semáforo permanente, un **error** se anuncia en una franja arriba de
  todo (`#banner-error`). Solo errores: las advertencias se leen en el
  panel, que es donde se pueden resolver.
- **El séptimo —"el servidor responde"— nunca devuelve `error`, y eso es
  deliberado.** Un servidor muerto es una *degradación*, no un desastre:
  la app vende, cierra, imprime y respalda igual (`SINCRONIZACION.md`
  §4.24). Como el estado `error` es lo que enciende la franja roja,
  reportarlo así pondría un cartel de alarma sobre la pantalla donde se
  cobra por algo que no impide cobrar. Va último porque es el único que
  necesita internet, y los otros seis contestan la pregunta importante
  —¿aguanta sin señal?— sin esperarlo.

**El catálogo se mira y se edita fuera de todo evento (pestaña
"Catálogo").** `montarVistaProductos` se monta tres veces, y la tercera
—la de la fase 1— existe porque el catálogo no nace ni muere con una
tocata: las mismas poleras van a una, no van a la siguiente y vuelven a
la de después. Hasta que estuvo, el catálogo solo se podía tocar con un
evento abierto o a mitad de la apertura.
- **Es la misma pantalla con otro nombre, y el nombre importa.** Adentro
  de un evento lo que se mira es el **inventario** de esta noche, y cada
  cambio pide motivo y queda en la bitácora. Afuera lo que se mira es el
  **catálogo** del sello. Se editan las mismas cosas; no se está
  contestando la misma pregunta.
- **Afuera TAMBIÉN hay bitácora, desde la Fase 4e.** Durante mucho
  tiempo no la hubo, porque un `Movement` colgaba de un evento: un stock
  corregido un martes a la tarde no dejaba rastro de cuánto había antes,
  que son justamente los cambios que nadie mira. Ahora el `shiftId` es
  opcional (§11.3.d) y esas líneas quedan sueltas; se leen abajo de
  todo, en esta misma pantalla, con la misma pieza que dibuja la del
  evento. La única sin registro sigue siendo la **apertura**: ahí se
  está montando el inventario de la noche y todavía no hay nada que
  auditar.
- **Es la única de las tres que muestra lo archivado**, plegado al final,
  con su botón de Recuperar. Sacar algo del catálogo y traerlo de vuelta
  son decisiones sobre el catálogo del sello, no sobre la tocata de esta
  noche (ver más arriba).
- **La barra de pestañas ahora sale de `GRUPOS`.** Antes preguntaba "¿es
  una vista de venta?"; ahora la fase 1 también tiene dos cosas que
  hacer. La regla de fondo no cambió: la barra aparece cuando hay más de
  una, y con una sola sería ruido (la apertura y el cierre siguen sin
  ninguna).

**Quién carga los datos: el router, y solo el router.** Cada
`montarVistaX` arma su estructura y devuelve `{ refrescar }`, pero **no**
lee nada; los datos llegan cuando la pantalla se muestra. La excepción es
`vista-datos.js`, que no vive en el router: sus datos se cargan al abrir
el panel de configuración (y así los conteos son los de ese momento).
Cuando cada vista se refrescaba sola al montarse, arrancar la app
disparaba nueve lecturas del catálogo para dibujar seis pantallas que
nadie estaba mirando.

**El motor de envío no rechaza al segundo que llama: lo hace esperar.**
`envio.sincronizar()` es la excepción a la guarda de abajo, y por lo
mismo que la justifica. Cuando ya hay una pasada en vuelo devuelve **esa
pasada**, no un `false`. El `false` decía "falló" cuando lo único que
pasaba era que el reloj del motor había despertado medio segundo antes,
y eso rompía de verdad a quien espera a que la bandeja quede vacía para
hacer otra cosa (`catalogo-remoto.js`): un fallo intermitente que
dependía de la hora exacta del click.

**Toda acción asincrónica lleva guarda de re-entrada.** Cobrar, abrir y
cerrar un evento, anular, guardar un producto o una banda, borrar y
restaurar: todas apagan su disparador al primer click. El caso que lo
motivó fue Cobrar —un doble click registraba dos ventas y descuadraba la
caja sin dejar rastro—, pero el patrón se aplica a todas: son operaciones
que escriben en la base, y un click de más nunca debería significar dos.

**Dos salidas y nada más: PDF para leer, JSON para no perder.** Hubo una
tercera —un `.zip` con seis CSV del evento, armado a mano en `js/zip.js`
para abrirlo en Excel—, y se eliminó: el informe cuenta lo mismo ya
armado, y sostener dos salidas del mismo dato es garantizar que algún
día digan cosas distintas. El respaldo `.json` **no** es un reporte y por
eso sobrevive: no se lee, se guarda por si hay que restaurar. Si alguna
vez vuelve a hacer falta trabajar los datos en una planilla, la respuesta
es CSV y no `.xlsx`: un `.xlsx` es un ZIP con XML adentro que Excel valida
con lupa y, si algo sale mal, **se niega a abrir el archivo**; un CSV lo
abre con doble clic y no falla nunca.

**Por qué el informe PDF se hace con `window.print()` y no con una
librería.** El informe (`js/informe.js`) es para *leer y mandar*: un
documento ya armado que resume el evento. No generamos el PDF nosotros
—eso obligaría a empaquetar una librería local de cientos de KB, contra
la regla de cero dependencias—; armamos las hojas en HTML, las mostramos
como **vista previa a pantalla completa** (cada una tamaño A4, con
márgenes y sombra, tal como van a salir) y el botón "Guardar como PDF"
dispara la impresión del navegador. Sale un PDF de verdad (texto
seleccionable, pocos KB) sin sumar una sola dependencia. La preview vive
fuera del flujo de la app: la clase
`informe-abierto` en `<html>` enciende el telón y, al imprimir, esconde
todo menos las hojas.
- Está pensado **por destinatario**, no como un bloque único: hoja 1 el
  arqueo (con medios de pago), hoja 2 el inventario completo, una hoja por
  banda con su bruto, y al final el registro cronológico de todas las
  ventas. Cada bloque arranca en hoja nueva (`break-after: page`), así se
  le manda a cada banda su página sin recortar nada.
- **La hoja de inventario es la contracara de la de arqueo**: una cuenta
  el dinero y la otra la mercadería, y por eso van juntas al principio.
  Muestra el inventario entero —talla por talla, al abrir y al cerrar— y
  no solo lo que no cuadró, que era lo único que el informe decía.
  - **Agrupada por banda, sin columna "Banda".** Así es como está puesta
    la mesa: se recorre banda por banda, y el nombre repetido cuarenta
    veces es ruido.
  - **El detalle no se repite en la hoja de arqueo**, que se queda solo
    con el titular ("3 de 5 tallas cuadraron"). La misma tabla en dos
    páginas del mismo documento es la forma más segura de que algún día
    digan cosas distintas.
  - Su sección va marcada como `informe-seccion-larga`: con veinte
    productos la tabla mide más que una página, y ahí "no partir" es
    imposible de cumplir.
- La hoja de cada banda **no** dice "lo que le corresponde": el reparto
  según el trato se hace aparte, la caja no lleva comisiones de banda (ver
  arriba). Muestra lo vendido de su merch menos lo único que sí es un
  costo y no un reparto, la **comisión de tarjeta** sobre la parte que se
  pagó con ella. Sin comisión configurada la hoja queda como antes: el
  bruto pelado, sin bloque de liquidación.
- Es el único lugar que **invierte la paleta** a propósito: negro sobre
  blanco (menos tinta, se lee en cualquier visor). Los tokens `--papel-*`
  de `css/tokens.css` la definen; los estados se oscurecen porque el rojo
  de pantalla se lava sobre papel. Ojo: el logo de la app es blanco sobre
  transparente, invisible sobre papel, así que acá la marca va como texto.

**El respaldo es la red de seguridad.** Guarda los seis almacenes completos.
Restaurar **reemplaza todo** y corre en una sola transacción
(`db.reemplazarTodo`): si falla a mitad, la base queda como estaba, en vez de
mitad vieja y mitad nueva. Se valida el archivo *antes* de tocar nada.

**Respaldo automático (`js/respaldo-auto.js`).** Con File System Access
(Chrome/Edge) el usuario elige una carpeta **una vez** y la app escribe ahí
`respaldo-caja-AAAA-MM-DD.json` **cada 15 minutos**. Un archivo por día: se
sobrescribe durante la jornada, pero el evento de ayer queda intacto.
- La fecha del nombre sale de `ui.fechaLocal()`, en hora **local**, no de
  `toISOString()`, que es UTC. Con UTC el "día" cambiaba a las 20:00 de
  Chile, o sea a mitad de la tocata: un evento de 19:00 a 01:00 terminaba
  partido en dos archivos. Vale igual para las fechas del informe.
- El `FileSystemDirectoryHandle` se guarda en el almacén `config`, así que
  la carpeta se recuerda entre sesiones. Por eso `config` **no entra al
  respaldo ni se toca al restaurar** (ver `db.ALMACENES_DATOS`): un handle no
  se puede serializar a JSON, y restaurar borraría la carpeta configurada.
- Tras reiniciar, el navegador puede volver a pedir permiso. Eso exige un
  gesto del usuario, así que no se puede reactivar solo: la pantalla de Datos
  muestra un botón "Reactivar" cuando detecta ese estado.
- Si nada cambió desde la última copia, no reescribe el archivo.

## Modelo de datos

Alineado deliberadamente con `../pagina_merch/prisma/schema.prisma` (la
tienda online), usando los mismos nombres de campo, para que las ventas de
evento y las de la tienda se puedan cruzar sin traducir nada.

Entidades: `Band`, `Product`, `ProductVariant`, `Sale`, `SaleItem`, `Shift`,
más `Movement` (propia de la caja, ver abajo).

Diferencias respecto de la tienda:
- **No hay comisiones DE BANDA en la app.** Los tratos con cada banda son a
  veces complejos y se resuelven a mano, después del evento, sobre el
  informe. La caja solo registra **qué se vendió y cuándo** (con la banda
  de cada producto). No existe `Band.commissionPct` ni liquidación por
  banda: se quitaron a propósito, no es que falten.
  - La **comisión de tarjeta** (ver más abajo) es otra cosa y sí está: no
    es un reparto, es un costo del medio de pago.
- Tallas: producto con variantes (`ProductVariant.size`), no un producto por
  talla. Lo que no es ropa lleva una variante única y se comporta igual.
- `Product.type` **sí se pide** en la caja, con un selector de iconos en el
  formulario de producto (`productos.TIPOS`). El campo ya existía en el
  modelo y se guardaba siempre en `'OTHER'`, así que estrenarlo no necesitó
  migración: lo que no lo tenga vale como *Otro*.
  - La lista de la caja es más larga que la de la tienda, que solo acepta
    POLERA/CD/OTHER: se suman VINILO, CASSETTE, POSTER, STICKER y FANZINE.
    **No es una dependencia** —la caja es offline y no hay sincronización
    viva—; el día que la tienda extienda su enum, los valores ya están
    escritos igual.
  - El icono es lo que se busca en una mesa con veinte productos. Aparece
    en la caja, en el inventario y en el informe.
  - El tipo además **decide la forma del formulario** (`conTallas`): una
    polera abre la grilla de tallas entera y un CD pide una sola
    cantidad. Ver más abajo.
- Tampoco se usa `ProductVariant.priceOverride` en la interfaz: todas las
  tallas de un producto comparten el `basePrice`. El campo queda en null.
- `Band.active` y `Product.active` **sí se usan**, y son la baja lógica:
  nada se borra del catálogo, se archiva (ver arriba). Los dos campos ya
  existían en los dos modelos, así que estrenarlos no necesitó migración.
- La tienda tiene `Order`/`OrderItem`; la caja tiene `Sale`/`SaleItem`/`Shift`
  propios. Solo `Band`, `Product` y `ProductVariant` comparten nombres de campo.
- `Sale.deviceId` dice **qué equipo la registró** (§4.17). Se estampa al
  vender, y en las que bajan de otra caja lo pone `js/refresco.js` junto
  con `deviceName`. **El servidor no lo lee**: viaja adentro del payload
  porque la venta se manda entera, pero allá el equipo sale del token,
  igual que el sello. Sin marca se lee como «de este equipo», que es la
  verdad de todo lo vendido antes de que el campo existiera.
- `Sale.payments` es un arreglo `[{ method, amount }]`, no un solo campo: así
  una venta puede pagarse mezclando medios (parte efectivo, parte tarjeta). La
  regla es que los montos sumen el total. Con un solo medio, el arreglo trae un
  elemento.
- Anular una venta **no la borra**: se marca con `voidedAt`, el motivo
  (`voidReason`) y, si corresponde, sus `refunds` (mismo formato que
  `payments`, y también pueden mezclarse). El informe necesita ver que la
  venta existió y se anuló. **No se puede devolver con tarjeta** —esa
  devolución no se hace desde la caja—, así que una venta cobrada con
  tarjeta se devuelve en efectivo o por transferencia.
- **Anular pregunta primero qué pasó**, porque son dos hechos distintos:
  - `REFUND` — el cliente devolvió. El dinero entró y ahora sale: la venta
    suma al cobrado y la devolución se descuenta, como siempre.
  - `ERROR` — se registró algo que nunca pasó (doble click, tipeo). **No
    hay dinero que mover** y va sin `refunds`: la venta queda fuera de
    todos los totales, del arqueo y de la comisión de tarjeta. Solo vuelve
    el stock.

  Con un solo botón, una venta fantasma quedaba registrada como una venta
  *más* una devolución de dinero que jamás salió del cajón: la aritmética
  cuadraba y el registro mentía. La pregunta es la decisión que ya se
  estaba tomando antes de apretar, así que no cuesta un paso, lo mueve.
  - Las ventas anuladas antes de este cambio no tienen `voidReason`, y
    todas eran devoluciones porque era lo único que el formulario
    permitía: la falta del dato se lee como `REFUND`
    (`ventas.motivoAnulacion`).
  - **Devolver usa el mismo gesto que cobrar**: los medios como toggle
    —el total entero va al que se elija— y *Dividir en varios medios*
    como enlace aparte. Casi todas las devoluciones son enteras en un
    solo medio; con los dos montos siempre a la vista, la operación
    normal obligaba a tipear un número que la app ya sabía.
- `Shift` guarda, **declarados al abrir**, `openingFloat` (efectivo en la
  caja) y `cardFeePct` (ver comisión de tarjeta), más `bandOrder` (ver
  abajo) y `selloId` (de quién es este evento, ver arriba); y al cerrar,
  `countedCash` y `difference`. El efectivo esperado es
  `inicial + cobrado en efectivo − devuelto en efectivo`: se suman los cobros
  de todas las ventas **que ocurrieron** (incluidas las devueltas, porque ese
  dinero sí entró; nunca las registradas por error, que no entró) y se
  descuenta solo lo devuelto en efectivo. Por eso cobrar en efectivo y
  devolver por transferencia deja el dinero en el cajón y el arqueo igual cuadra.

**Comisión de tarjeta (`js/ajustes.js`).** El porcentaje que se queda el
proveedor del posnet de cada cobro con tarjeta. El informe del evento lo
descuenta.
- **Se declara al ABRIR el evento, junto al efectivo inicial**
  (`js/vista-apertura.js` → `turnos.abrirTurno`). La tasa es la misma
  durante meses y se sabe antes de la tocata, así que no hay nada que
  esperar. Las dos cifras van en la misma fila porque son las únicas que
  se deciden al montar la caja: separarlas convertía una en decisión y a
  la otra en un trámite.
  - **Antes se escribía al cerrar y se corregía semanas después**, bajo el
    supuesto de que el número real llegaba con la liquidación del
    proveedor. Resultó falso, y el costo era caro: cerrar un evento dejaba
    una tarea pendiente fácil de olvidar, y el informe ya mandado quedaba
    mal sin que nadie se enterara. Era el único cabo suelto del proyecto.
- **Vive en el evento y en ningún otro lado.** Hubo un campo en el panel
  de configuración para dejarlo fijo de una vez, y se eliminó: un ajuste
  global se configura una vez y no se vuelve a mirar, y el día que el
  proveedor cambia la tasa reescribiría todos los informes viejos.
- Lo que queda en `config` es **lo último que se usó**, no un ajuste: el
  valor con el que llega precargado el próximo evento
  (`ajustes.leerUltimaComision` / `recordarComision`). La tasa suele
  repetirse varios eventos seguidos, y el que se acuerda es la app.
- **No contradice lo de "no hay comisiones".** Aquello son las comisiones
  *de banda*, que son un reparto y se siguen haciendo a mano. Esto es un
  **costo del medio de pago**: ese dinero nunca llegó a la caja, así que
  liquidarle a la banda el bruto sería pagarle con dinero que no entró.
- **No toca la venta ni el arqueo.** Se cobra el precio completo y el
  efectivo se cuadra igual; la comisión sale de lo que acredita el
  proveedor, no del cajón. Aparece únicamente en el informe.
- **Se prorratea.** Una venta puede llevar merch de varias bandas y
  pagarse con medios mezclados, y nadie declara qué producto pagó con
  qué. Así que la parte pagada con tarjeta se reparte entre las líneas
  según lo que pesa cada una en el total de la venta. Cualquier otra
  cosa sería inventar un dato que no se registró.
- **La hoja de arqueo la calcula sobre lo COBRADO con tarjeta, incluidas
  las devueltas**: una venta con tarjeta se devuelve en efectivo o por
  transferencia, así que el cargo se hizo y la comisión se paga igual.
  Las registradas por error no entran: ahí no se pasó ninguna tarjeta.
  Las hojas por banda solo reparten la de las ventas vigentes, y por eso
  la suma de las bandas es menor que el total del arqueo cuando hubo
  devoluciones con tarjeta.
- **Cada evento guarda el suyo** (`Shift.cardFeePct`), como los snapshots
  de las ventas: las tasas cambian, y sin ese número propio usar otro
  porcentaje reescribiría los informes de todos los eventos pasados. De
  paso resuelve que `config` no entre al respaldo: el número viaja dentro
  del evento.
  - `cerrarTurno` y `comisionDeTurno` conservan un `??` que cae a la
    última comisión usada. **Es la red para los eventos abiertos antes de
    este cambio**, que tienen `cardFeePct` en null; en los nuevos nunca se
    usa.
- **Corregirlo después existe, pero es una REPARACIÓN**
  (`turnos.fijarComisionTarjeta`, y el bloque del detalle del evento, cuyo
  botón dice *Corregir*). Para cuando el número declarado resulta estar
  mal: el proveedor cambió la tasa y la liquidación lo dice semanas
  después.
  - Funciona sobre un evento **cerrado** y no rompe "un cierre es un hecho
    consumado": cambiarlo no toca ninguna venta ni el arqueo —ese dinero
    nunca estuvo en el cajón—, solo lo que el informe le descuenta a cada
    banda; alcanza con reimprimirlo. Lo consumado es lo que se vendió y lo
    que se contó, no lo que terminó cobrando el banco.
  - La alternativa era obligar a **reabrir** el evento, y reabrir descarta
    el conteo: habría que recontar la caja entera para cambiar un número
    que nunca estuvo en ella. Por eso reabrir **no** descarta la comisión:
    lo que se descarta es el *conteo*, que hay que rehacer; la comisión no
    se contó.
- **La pantalla y el informe parten del mismo número.**
  `resumenTurno.porBanda` trae `baseTarjeta` (el prorrateo ya hecho) y de
  ahí salen tanto las columnas "Comisión / A repartir" del detalle del
  evento como las hojas del PDF. El informe solo agrega el detalle línea
  por línea. Cuando cada uno prorrateaba por su cuenta, la misma banda
  podía dar dos números según dónde se la mirara.

**El orden de las bandas en la caja (`Shift.bandOrder`).** La que más
unidades vendió en los eventos anteriores va arriba: es lo que más se va a
tocar. Se calcula al abrir el evento y **se congela ahí**.
- **No se recalcula durante el evento**, aunque una banda despegue en las
  primeras ventas. La memoria muscular se arma en los primeros veinte
  minutos; si el catálogo se reordena solo, el dedo va a donde estaba el
  producto y aprieta el de otra banda. Un orden estable vale más que uno
  óptimo.
- Se cuenta por **unidades** y no por dinero: lo que decide qué conviene
  tener a mano es cuántas veces hay que tocar esa banda. Solo las ventas
  vigentes.
- Guarda **ids**, no nombres: renombrar una banda no le cambia el puesto.
  Una banda sin historial —o creada durante el evento— cae al final, entre
  las suyas por nombre.
- **Solo la caja ordena así.** El inventario y el cierre siguen alfabéticos,
  que es como se busca algo puntual. Es también la razón por la que el tono
  de banda no puede salir de la posición en pantalla (ver más abajo).

**Qué se lleva a esta tocata (`Shift.hiddenBands` y `hiddenProducts`).**
El catálogo es del sello y no de la noche: las mismas poleras van a una
tocata, no van a la siguiente y vuelven a la de después. Al abrir se
marca con una casilla qué bandas y qué productos van; el resto se queda
en casa y no aparece en la caja.
- **Visible es una propiedad del EVENTO, no del producto.** Por eso vive
  en el `Shift`, al lado del `bandOrder` y del `openingStock`, y no como
  un campo del `Product`. Un campo en el producto diría "esto ya no
  existe", que es otra cosa y tiene su propio lugar (`active`).
- **Se guarda lo OCULTO y no lo visible**, y la diferencia importa. Con
  una lista de lo visible, un producto creado a mitad de evento no
  estaría en ella y nacería invisible: habría que acordarse de sumarlo.
  Con una de lo oculto, lo nuevo se ve. Y una lista vacía significa
  "todo", así que los eventos anteriores a este cambio funcionan igual
  sin migrar nada.
- **Lo que no se lleva no entra al `openingStock`**, y de ahí cuelga todo
  lo demás: no está en la caja, no se cuenta al cerrar y no sale en la
  hoja de inventario. Pedir el conteo de unas poleras que quedaron en la
  casa sería inventar un descuadre.
- **Durante el evento solo se puede SUMAR, nunca sacar**
  (`turnos.sumarAlEvento`, botón *Sumar al evento* en la pestaña
  Inventario). Sacar algo a mitad de evento lo dejaría fuera del conteo
  del cierre, así que un faltante se podría hacer desaparecer escondiendo
  el producto — el agujero exacto que la bitácora existe para tapar. Lo
  que se dejó fuera al abrir no se trajo; lo que se trajo se cuenta.
  - Y sumar **no toca el `openingStock`**: eso es lo que se declaró al
    abrir, y esto es una declaración posterior. Esa talla aparece con un
    guión del lado de la apertura, igual que un producto creado esa misma
    noche — que, mirado desde la caja, es exactamente lo que pasó.
- **Sube como cualquier otra escritura, desde la Fase 3c**
  (`EVENTO_VISIBLES`). Durante mucho tiempo fue la única que no lo hacía,
  porque el servidor no tenía dónde ponerla; ahora sí (`sql/08`) y hace
  falta de verdad: con dos cajas en un evento, un producto que una suma a
  mitad de noche no existiría para la otra.
  - **Viajan las listas ENTERAS y se pisan**, al revés que el stock. Un
    conjunto no tiene delta: «ahora lo oculto es esto» es una frase
    completa, «+1 oculto» no significa nada. Con dos cajas sumando a la
    vez gana la última en subir, y lo que se pierde es que alguien tenga
    que volver a apretar el botón — no un dato.
  - **Una apertura reaplicada no lo deshace.** El upsert de
    `EVENTO_ABIERTO` rellena y no pisa, así que un reintento no puede
    devolver a la casa lo que se sumó después.
- **Los tonos no se recalculan sobre lo visible.** Se reparten en
  `catalogo.arbol()`, sobre todas las bandas; si se repartieran después
  de podar, esconder una banda le cambiaría el color a las demás.
- La casilla dice **"Visible"** y es una casilla de verdad, no un botón
  rotulado con un estado: un botón que dice "Visible" no aclara si eso es
  lo que hay o lo que va a pasar al apretarlo. De paso vienen gratis el
  teclado y el lector de pantalla.

**Un producto no se borra: se archiva (`Product.active`, `Band.active`).**
Archivar lo saca del catálogo y lo deja fuera de la caja, del conteo del
cierre y del informe, pero el registro se queda entero —con su id, sus
tallas y su stock— y **Recuperar** lo devuelve tal cual estaba.
- **Lo que se perdía al borrar no era el registro: era la IDENTIDAD.**
  Las ventas viejas se leen igual con el producto borrado, porque cada
  línea guarda su snapshot. Lo que se rompía era el futuro: el mismo
  producto vuelto a cargar para la tocata siguiente era otro id y un
  nombre parecido, así que dos eventos que vendieron la misma polera
  dejaban de poder compararse.
- **Estrena un campo que ya estaba.** `active` existe en el modelo de la
  caja y en el de la tienda, y se escribía en `true` desde el primer día
  sin que lo leyera nadie. Cero migración: lo que no lo tenga cuenta como
  activo (`estaActiva` compara contra `false`, no contra `true`).
- **Archivar no toca el stock**, y ahí está el punto. Las variantes se
  quedan con sus unidades; recuperar el producto lo devuelve completo. Un
  borrado obligaba a recontar y a volver a tipear todo.
- **No es "esta noche no lo llevo".** Para eso está la casilla de Visible
  al abrir el evento (más arriba): esa es una propiedad del evento, esta
  es del catálogo. Los dos van juntos porque uno sin el otro no sirve —
  dejar de borrar sin poder ocultar llena la caja de cosas que esta noche
  se quedaron en casa.
- **Una banda se archiva CON sus productos adentro, y vuelve con ellos.**
  Cayó la guarda de "no se puede eliminar una banda que tiene productos":
  existía para no dejarlos huérfanos apuntando a una banda inexistente, y
  una banda archivada no se va a ningún lado. Vaciarla a mano para poder
  retirarla eran siete clicks para no ganar nada.
  - Por eso el archivo **no lista los productos de una banda archivada**,
    solo cuántos son: un botón por cada uno no podría hacer nada distinto
    del de arriba, porque el producto seguiría fuera del catálogo mientras
    su banda lo esté.
- **`catalogo.arbol()` devuelve solo lo activo, y que ese sea el default
  es a propósito**: quien se olvide de podar muestra de menos, no de más.
  Un producto dado de baja apareciendo en la caja se vendería; faltando,
  se busca. Lo archivado se pide aparte, con `catalogo.archivados()`.
- **Los tonos se reparten ANTES de podar**, sobre las archivadas también.
  Es la misma regla que ya regía para lo visible, y acá arregla algo que
  antes pasaba de verdad: borrar una banda le corría el color a todas las
  creadas después.
- **El archivo vive solo en la pestaña Catálogo** (`conArchivo`). Adentro
  de un evento no aparece: ahí el camino de vuelta es *Sumar al evento*,
  que trae lo que se dejó en casa sin tocar el catálogo. Recuperar
  contesta otra pregunta —esto vuelve a estar a la venta— y no se
  contesta con gente esperando en la mesa.
- **Un nombre archivado sigue ocupando su slug**, y crear una banda
  homónima ahora lo dice con todas las letras: «Zarpa» está archivada,
  recupérala en vez de crearla de nuevo. Es exactamente el error que esto
  vino a evitar, atrapado en el momento en que se está por cometer.
- **Sube como una operación más** (`PRODUCTO` / `BANDA` con `active` en
  false). Para el servidor archivar no es un caso especial: es la misma
  fila con un campo distinto.

**Una talla tampoco se borra: se vacía** (`SINCRONIZACION.md` §11.3.c,
Fase 4a). Una casilla en blanco y un `0` son lo mismo, en la pantalla y
en la cabeza de quien la mira: una talla nace cuando alguien escribe un
número mayor a cero y se saca de juego vaciándola. Debajo, la fila
sobrevive con `stock: 0`, y **nadie que use la app tiene por qué
enterarse de esa distinción**.
- **Es plomería de la sincronización, no una decisión de catálogo.**
  Cuando `variantes.sincronizarTallas` la borraba, el servidor la
  borraba también —y entonces no venía en la bajada del catálogo, que es
  indistinguible de "nunca la tuve": el otro equipo la resucitaba con su
  stock y había que vaciarla de nuevo. Con la fila viva, vaciar es un
  delta hacia cero como cualquier otro y los dos equipos convergen
  solos. Ahí murió la **lápida** que la pregunta 9 del §10 daba por
  inevitable: no hay ninguna ausencia que registrar.
- **Las `bajas` que sigan llegando se IGNORAN, no se rechazan.** Los
  notebooks se actualizan a mano (`sw.js` no llama a `skipWaiting`), así
  que el servidor va a seguir recibiéndolas de cajas viejas por semanas,
  y un rechazo trabaría la cola de esos equipos para siempre — las
  operaciones se aplican en orden.
- **Una talla en cero no se lleva al evento.** No entra al
  `openingStock` ni al conteo del cierre; sin eso, cada producto
  arrastraría a cada noche un renglón muerto por cada talla que alguna
  vez tuvo. La que **sí** se llevó y se agotó vendiendo se queda
  —confirmar ese cero es exactamente para lo que se cuenta—, y también
  lo que se creó o se sumó con el evento ya abierto y se vendió esa
  misma noche (`vista-cierre.soloEnJuego`).
- **Lo que se paga a cambio:** una talla creada por error queda en cero
  para siempre. Se acepta porque en cero no se ve en ningún lado que
  importe — ni en el evento, ni en el conteo, ni en el informe.
- **Y hay un último coletazo, por única vez.** Las tallas borradas
  *antes* de este cambio no están en el servidor, así que la próxima
  bajada del catálogo las va a resucitar con el stock que tenían. Se
  vacían de nuevo y no vuelve a pasar. Sin esto anotado, el día que
  ocurra va a parecer que el arreglo no funcionó.

**El tipo decide la forma del formulario (`productos.tipoConTallas`).**
Cargar una polera y cargar un CD no son la misma operación: una tiene
siete tallas y el otro tiene una cantidad. Hasta ahora los dos veían la
grilla entera.
- **Un CD no tiene talla**, así que seis casillas vacías al lado de la
  única que se usa son seis oportunidades de equivocarse. Elegido el
  tipo, el campo se llama *Cantidad* y es una sola casilla.
- **Solo la polera lleva `conTallas`**, porque es lo único de la lista
  que es ropa. Es la única propiedad que el tipo tiene además del icono.
- **El tipo lo decide pero no lo cierra.** *Cargar por tallas* abre la
  grilla igual: hay cosas con talla que no son poleras —un buzo, un
  tote— y sale más barato un enlace que inventar un tipo por prenda.
- **No se colapsa nunca sobre tallas cargadas.** Una casilla vacía
  significa "esta talla está fuera de juego" y `variantes.sincronizarTallas`
  la deja en cero (antes la borraba; ver la Fase 4a). La regla se queda
  igual de dura porque lo que estaba en juego no era la fila sino el
  stock: esconder unas tallas con unidades adentro las vaciaría al
  guardar, y las unidades de una polera se irían a cero por haberle
  tocado el icono de CD, sin que nadie lo pidiera ni lo viera. Si las
  hay, la grilla se queda abierta y el aviso dice qué hacer.
- **El selector avisa, no repinta.** Es la misma razón por la que el
  tipo no vive en el borrador: repintar la pantalla al elegir un icono
  perdería lo tecleado en el nombre y en las cantidades, que todavía no
  pasaron por `leer()`.

**El inventario de un evento se puede ver entero (`Shift.openingStock` y
`closingStock`).** Cada evento fotografía el catálogo completo al abrir y
guarda el conteo completo al cerrar. Las dos fotos existían desde el
primer día; lo que la pantalla mostraba era **solo las tallas que no
cuadraron**, así que para saber cuántas poleras habían salido de la casa
había que abrir el respaldo `.json` a mano.
- **Los descuadres siguen arriba y a la vista**, porque son los únicos
  que piden una acción. Lo que se agregó abajo, plegado, es el
  inventario completo: qué se llevó y qué quedó, sin comparar nada.
- **Se despliega en el lugar y sin repintar** —el `hidden` se toca a
  mano—, así que no hay estado que guardar en ninguna parte. Arranca
  plegado porque son cuarenta o cincuenta tallas: abiertas por defecto
  empujarían el arqueo fuera de la pantalla, y el arqueo se mira
  siempre mientras que esto solo a veces.
- **Por eso ahora aparece también durante el evento.** Cuando el bloque
  era únicamente el conteo del cierre no tenía nada que decir con el
  evento abierto, y `revision` lo tapaba de puro trámite. Ahora muestra
  lo que se montó al abrir —que es un dato que se busca justo mientras
  se vende— y cuesta un renglón.
- **La lista recorre las dos fotos, no una.** El catálogo pudo cambiar a
  mitad de evento: un producto creado esa noche está solo en la del
  cierre y uno archivado solo en la de la apertura. Manda el orden del
  cierre, que es el catálogo tal como quedó, y lo que dejó de existir
  cae al final con un guión donde no hay número.
- **La fila es una sola pieza** (`piezas-evento.filaStock`), compartida
  por el resultado del cierre, el detalle del evento y esta lista. Antes
  el mismo `<li>` estaba escrito dos veces en dos archivos, y las
  etiquetas de los números —«esperado/contado» o «al abrir/al cerrar»—
  son lo único que cambia, así que llegan de afuera.
- **La fusión de las dos fotos vive en el dominio**
  (`turnos.inventarioDeTurno`) y no en la pantalla que la dibuja, porque
  la miran tres: el detalle del evento, la fase de venta y la hoja del
  informe. Si cada una fusionara por su cuenta, el PDF y la pantalla
  podrían llegar a listas distintas del mismo evento.

**Movimientos: la bitácora del catálogo (`js/movimientos.js`).** Editar
stock o precio **pisa** el dato anterior. Sin registro, un faltante se
"arregla" bajando el stock y al cerrar todo cuadra: la pérdida desaparece
sin que nadie se entere. Por eso, **con un evento abierto**, cada alta,
baja, cambio de stock o de precio deja una línea con el antes, el después
y un **motivo obligatorio**.
- No es sospecha: perder cosas en un evento es normal. Es para que la
  diferencia se **vea**, no para que se pueda tapar.
- **Se registra siempre, con evento o sin él** (§11.3.d, Fase 4e). Lo
  que cambia es dónde se lee: con evento abierto la línea cuelga de él y
  aparece en su pantalla; sin evento queda con `shiftId` en null y se lee
  en la pestaña Catálogo. La única excepción es la **apertura**: ahí se
  está *montando* el inventario, no hay nada que auditar todavía, y pedir
  un motivo por talla sería insufrible. Lo decide el flag `conRegistro`
  de `montarVistaProductos`, que desde esta fase quiere decir «esto se
  anota» y ya no «hay un evento abierto».
  - **Una línea sin evento no se puede leer por índice.** IndexedDB se
    saltea las filas cuya clave es null, así que la consulta natural
    —`buscarPorIndice('shiftId', null)`— no devuelve nada y nunca podría.
    Se lee con un recorrido filtrado (`db.movimientosSinTurno`). Un
    `shiftId` centinela habría metido un id inventado en el payload que
    sube, donde esa columna es un uuid con foreign key.
- Se guardan **solo las diferencias**. Si cada "Guardar" escribiera las
  siete tallas, la línea que importa se perdería entre las que dicen
  "de 5 a 5".
- Igual que `SaleItem`, lleva **snapshots** de los nombres: renombrar un
  producto a mitad de evento no puede reescribir lo que la bitácora ya
  contó, y el caso que más interesa auditar —se creó y se dio de baja la
  misma noche— dejaría ids apuntando a algo que no está en ninguna lista.
- La bitácora se escribe **después** de guardar (un movimiento que nunca
  ocurrió es peor que ninguno), salvo en la baja, donde se escribe antes.
  Con el borrado real no había alternativa: después ya no se podía saber
  qué stock se llevó. Desde la baja lógica el producto sobrevive y se
  podría leer igual, pero el orden se queda: una línea de más es el error
  menos grave de los dos. Eso exige que el guardado sea atómico —si se
  aplicara a medias, no habría línea que lo contara—; de ahí
  `db.escribirLote`.
- Los tipos son ALTA, BAJA, STOCK, PRECIO y **NOMBRE**. El nombre cuenta
  porque renombrar un producto a mitad de evento hacía aparecer, en la
  misma bitácora, movimientos de un producto que nunca se llamó así.
- El alta y la baja escriben **una línea por talla** las dos. Cuando la
  baja escribía solo el total, de un producto creado y dado de baja en el
  mismo evento se podía reconstruir qué entró pero no qué salió.
  - Las del alta van como STOCK y las de la baja como **BAJA**, y la
    asimetría es correcta: en un alta el stock entra de verdad, de 0 a N.
    Desde que la baja es lógica, en cambio, el stock de la variante no se
    mueve —queda esperando a que se recupere el producto—; lo que cambió
    es que salió de ESTE evento. Una línea de STOCK ahí afirmaba algo que
    ya no pasa.
- Se muestra en la fase de venta (pantalla "Ventas") y en el detalle de
  cada evento pasado. Nunca se edita ni se borra.

**Capa de datos (`js/db.js`).** Única puerta a IndexedDB; el resto de la app
nunca la toca directo. Decisiones clave:
- **IDs con `crypto.randomUUID()`**, no autoincremento: las ventas se hacen
  offline y podrían cruzarse con la tienda; un UUID no colisiona sin coordinar.
- **Snapshots en cada `SaleItem`** (`productName`, `bandName`, `unitPrice`,
  `productType`): guardan lo vigente *al momento de vender*. Editar o
  archivar un producto no reescribe la historia, que es lo que después
  cuenta el informe. El tipo entra por lo mismo: si un producto se
  reclasifica después, el icono del informe tiene que seguir siendo el de lo
  que se vendió. Las ventas anteriores a este campo no dibujan icono —queda
  en null y no se inventa uno.
- **`guardarVenta(venta, items, movimientos)` es atómica**: cabecera, ítems y
  stock entran en una sola transacción sobre tres almacenes. Nunca queda una
  venta a medias ni stock descontado por una venta que no se registró. La
  anulación reutiliza la misma función (marca la venta y devuelve el stock).
  - El tercer argumento son **deltas** (`{ variantId, delta, nombre }`), no
    variantes ya calculadas: negativo al vender, positivo al anular. El
    stock se **lee y se escribe dentro de la transacción**. Cuando la
    lectura vivía afuera, dos cobros casi simultáneos leían los mismos 5 y
    los dos escribían 4: se registraban dos ventas y el stock bajaba una
    sola unidad. Al cerrar faltaba el dinero y el inventario cuadraba —un
    descuadre sin ninguna pista—, que es justo lo que la bitácora existe
    para evitar. Si el stock no alcanza, la transacción se aborta entera y
    la venta no queda.
  - **Y el stock puede quedar NEGATIVO**, si quien llama ya preguntó
    (§4.16). La guarda no se fue: sigue atajando el camino que no pasó por
    esa pregunta, que es el de dos cobros casi simultáneos de la misma
    talla.
  - **`escribirLote(operaciones)`** hace lo mismo para altas/bajas sin
    lectura previa: sincronizar las tallas de un producto, o cerrar un
    evento, van cada uno en una sola transacción. Antes eran N
    transacciones sueltas y un fallo a mitad dejaba el catálogo partido,
    sin nada anotado en la bitácora.
- La versión del esquema (`DB_VERSION`) es distinta del `CACHE_VERSION` del SW:
  una versiona la *forma* de la base, la otra los *archivos*. Migraciones en la
  función `migrar`, patrón `switch(oldVersion)` sin `break`.
  - **v1** — los seis almacenes de datos.
  - **v2** — se suma `config` (clave/valor) para recordar la carpeta del
    respaldo automático. Quien venía de v1 entra por `case 1` y conserva sus
    datos; quien instala de cero pasa por `case 0` y sigue de largo. Hoy
    guarda también la última comisión de tarjeta usada; como es
    clave/valor, un dato nuevo no necesita migración.
  - **v3** — se suma `movements` (bitácora), con índice por `shiftId`.
  - **v4** — se suma `outbox`, la bandeja de salida de la sincronización
    (`js/operaciones.js`). Es el único almacén con clave autoincremental,
    y rompe la regla de los UUID a propósito: nunca se junta con los datos
    de otra caja, y lo que sí necesita —y un UUID no da— es un **orden**.
    Una venta y su anulación tienen que subir en ese orden, y ordenar por
    `createdAt` sería confiar en que dos escrituras nunca caigan en el
    mismo milisegundo. La clave de idempotencia del servidor sigue siendo
    un UUID, en el campo `id` de cada operación.
    Sí entra al respaldo: es dato del evento, no ajuste de la app.
  - **`aplicarBajada`** es la contracara de `escribirLote` para lo que
    llega de los otros equipos: escrituras, deltas de stock y el CURSOR
    de la bajada, todo en una transacción. El cursor adentro es lo que
    impide aplicar dos veces el mismo delta (ver `js/refresco.js`).

## Identidad visual

Monocroma, replicando la tienda (`../pagina_merch/app/globals.css`):

- Fondo `#0a0a0a`, texto `#fafafa`, grises de la escala `neutral` de Tailwind
- **El acento es blanco**, no un color. La marca es estrictamente blanco y
  negro (el sello es negro puro o blanco puro).
- **Tono para identificar, saturación para alertar.** El verde, el ámbar y
  el rojo **plenos** siguen queriendo decir "mírame", y nada más los usa.
  Debajo de esa saturación hay lugar para el color que solo identifica.

**Una sola familia recibe tono propio: las bandas** (`--banda-1..6`). Si los
medios de pago y los tipos de producto también tuvieran color, la caja sería
un arcoíris y "color = banda" dejaría de significar nada.
- Usan el **círculo entero**, con tres zonas prohibidas de ±15° alrededor
  de cada estado (0° rojo, 43° ámbar, 142° verde). La primera versión se
  encerró en el arco 185°–330° y salieron seis fríos a ~29° uno de otro:
  el índigo, el violeta y el magenta se confundían entre sí. Lo que separa
  un tono de banda de una alarma no es el ángulo sino la **saturación**.
  Con el resto del círculo libre, la separación mínima sube a 45°.
- **El orden de los tokens importa**: se reparten por orden de creación y
  una tocata típica tiene tres o cuatro bandas, así que los primeros cuatro
  son los más lejanos entre sí (turquesa, magenta, lima, azul).
- **El reparto es por orden de creación** (`bandas.tonosPorNombre`), no por
  la posición en pantalla. Las pantallas ordenan por nombre o por lo que se
  vendió, y esos órdenes cambian solos: si el tono saliera de ahí, el color
  de una banda cambiaría solo, que es lo contrario de lo que un color de
  identidad tiene que hacer.
- El mapa va **por nombre** y no por id porque también lo consultan las
  pantallas que solo tienen el snapshot de una venta o de un movimiento.
  El reparto cuenta también las bandas **archivadas**: si no, archivar
  una le correría el color a todas las creadas después. Un nombre que no
  está en el mapa —el de una banda que ya no existe, guardado en una
  venta vieja— se queda sin tono, que es lo correcto.
- Una clase `tono-N` en el nodo de la banda define `--tono`, y cada bloque
  decide qué pinta con él (el borde del grupo, el título, el nombre en una
  tabla). El informe en papel no lo usa: ahí la paleta se invierte.
- `--ok-dim` y `--error-dim` son la versión atenuada de dos estados, para
  los chips ALTA y BAJA de la bitácora: son una **dirección**, no una
  alarma. Con el verde y el rojo plenos, cada alta parecía un éxito y cada
  baja un problema.

**Los iconos de tipo de producto son SVG escritos a mano** (`ui.iconoTipo`),
no una fuente de iconos ni archivos sueltos: la regla de cero dependencias
vale también acá, y un icono que se descarga aparte es uno que en el evento,
sin señal, podría no aparecer. Van en **trazo** (`fill: none; stroke:
currentColor`) para heredar el color de donde se pongan — gris en una lista,
blanco en la caja, negro en el informe. Se dibujan en una grilla de 24×24 y
se miran a 16 px, que es el tamaño de uso: por eso ninguno pasa de cuatro
trazos, y el CD es un estuche cuadrado mientras el vinilo es un disco pelado
—a ese tamaño lo que distingue es la silueta, no el detalle interno.

Todos los colores y medidas viven en `css/tokens.css`. Ningún otro archivo
escribe un color literal: siempre `var(--nombre)`.

Assets de marca en `marca/Oficial/`. Los que usa la app son
`img/logo-apaisado.png` (el lockup del encabezado) y
`img/logo-recuadro.png` (la firma atenuada del pie), los dos arte blanco
puro sobre transparente.

**Tipografía.** La fuente del logotipo es **Special Gothic Expanded**
(Regular y SemiBold) — confirmado. Durante un tiempo se sospechó que era
Poppins; no lo es.

El sistema es de **tres roles**, y la separación es deliberada:
- **Marca** — Special Gothic Expanded, solo para el título y (quizás) los
  encabezados. Da identidad, no transporta datos.
- **Interfaz** — grotescas del sistema (`--font-ui`), para todo el texto.
  La de marca **no** va acá: "expanded" son letras anchas, y los nombres de
  productos y bandas empezarían a cortarse en dos líneas.
- **Montos** — monoespaciada (`--font-mono`), siempre. Los dígitos de una
  gótica de display están hechos para verse grandes; a 14 px en una fila de
  precios, un `8` que se lee `0` cuesta dinero.

Los archivos todavía no están empaquetados: ver `fonts/README.md`.

**Tres maquetas para una etiqueta y un número, y no son intercambiables.**
Confundirlas es lo que dejó formularios desbalanceados cuando se sacaron los
párrafos explicativos (ver B6 en `LISTA-DE-CAMBIOS.md`).
- `.linea-calculo` — **mostrar** un resultado. Manda el número al extremo
  opuesto de la tarjeta, que es lo que alinea una columna de cifras.
- `.campo` — **pedir** un dato en una tarjeta ancha. Etiqueta arriba,
  casilla abajo y angosta (`.input-num` mide 7rem: un precio no necesita
  ancho). Con la maqueta de cálculo, la etiqueta y su casilla terminaban a
  media pantalla una de otra.
- `.fila-monto` — **pedir** un dato en una columna angosta, como el carrito.
  Ahí sí caben etiqueta y casilla en la misma línea. La comparten el pago
  mixto, el "Recibí" del vuelto y la devolución dividida.

**Un botón tiene que leerse como botón sobre cualquier fondo.** El relleno de
`.btn` (`--surface-alt`) es el mismo color que `--border`, así que un borde
`--border` lo hacía desaparecer sobre cualquier panel de ese tono. El borde
es `--border-soft`: no puede depender de lo que haya detrás.

## Estructura

```
index.html              única página; la app es SPA
manifest.webmanifest    hace la app instalable
sw.js                   service worker: cachea todo para offline
css/tokens.css          colores, espaciado, tipografía  ← la marca vive acá
css/app.css             estilos, consumen los tokens
css/informe.css         estilos del informe imprimible (casi todo @media print)
js/db.js                capa de datos: IndexedDB, esquema y acceso
js/ui.js                helpers: el(), formatearCLP(), fechaLocal(), generarSlug()
js/bandas.js            dominio de bandas: reglas, validación, baja lógica
js/productos.js         dominio de productos: slug único, baja lógica (archivar)
js/variantes.js         dominio de variantes: tallas y sincronización por grilla
js/catalogo.js          arma el árbol bandas → productos → variantes (lo comparten
                        la caja, el inventario, la apertura y el cierre), lo poda
                        a lo que se lleva a un evento (soloVisibles) y sabe qué
                        se sacó del catálogo (archivados)
js/turnos.js            dominio de turnos: apertura, resumen, arqueo y cierre
js/ventas.js            dominio de ventas: snapshots, venta atómica, anulación
js/movimientos.js       bitácora: qué se tocó del catálogo, con o sin evento
js/operaciones.js       la bandeja de salida: qué se le manda al servidor
                        (ventas, la vida del evento, la bitácora y el catálogo)
js/tipos-de-operacion.js  los tipos, compartidos con el servidor
js/red.js               la única puerta a la red: esperas y la perilla ?red=
js/dispositivo.js       quién es este equipo: su id, su nombre, su versión
js/sesion.js            la cuenta del sello en este equipo: entrar y salir
js/cuenta.js            la cuenta entera según el servidor: equipos, lo que
                        guardó y sus eventos (los lista la pantalla principal)
js/envio.js             el motor que vacía la bandeja contra el servidor
js/refresco.js          el motor que baja lo que hicieron los otros equipos
js/historial.js         cargar un evento a la cuenta. Transitorio (§11.2)
js/catalogo-remoto.js   traer el catálogo del sello y fundirlo con el de acá
js/eventos-remotos.js   unirse al evento que el sello ya tiene abierto (§3c)
js/latido.js            cada cinco minutos: cómo está este equipo (§4.25)
js/ajustes.js           ajustes de la app: hoy, la última comisión usada
js/instalar.js          la oferta de instalar la PWA, compartida por dos pantallas
js/exportar.js          salida de datos: respaldo .json y restauración
js/informe.js           informe del evento en PDF (window.print), por destinatario
js/respaldo-auto.js     copia automática a una carpeta real, cada 15 minutos
js/piezas-evento.js     la pantalla de un evento: sus bloques y cómo se arma
                        (la comparten la fase de venta y el detalle de uno pasado)
js/diagnostico.js       los siete chequeos de "¿funciona sin internet?"
js/vista-login.js       LA PUERTA — sin cuenta no se entra (§4.9)
js/vista-eventos.js     FASE 1 — los eventos de la CUENTA, con lo local
                        etiquetado LOCAL, y el detalle de uno pasado
js/vista-apertura.js    FASE 1b — efectivo inicial y revisión del stock
js/vista-caja.js        FASE 2 — catálogo + carrito, cobro y descuento de stock
js/vista-ventas.js      FASE 2 — historial del evento en curso y anulaciones
js/vista-productos.js   el catálogo en una página. Se monta TRES veces: pestaña
                        "Catálogo" (fase 1, la única con el archivo y con la
                        bitácora sin evento), dentro de la apertura (con las
                        casillas de Visible, y la única SIN bitácora), y
                        pestaña "Inventario" (fase 2)
js/vista-cierre.js      FASE 3 — conteo a ciegas, arqueo y cierre (avisa si
                        falta algún equipo por subir, §4.18)
js/vista-datos.js       panel de configuración: estado de la app y respaldos
js/equipo.js            qué significa el estado de un equipo (lo miran dos paneles)
js/app.js               service worker, router de fases y punto de entrada
panel/                  EL PANEL DEL OPERADOR. No es la app: página aparte,
                        fuera del service worker, se lee en un teléfono
img/                    assets usados por la app
icons/                  íconos PWA generados desde el logo
marca/                  assets originales de marca (no los usa la app)
netlify.toml            build del sitio y enrutado de /api/* a las funciones
netlify/functions/      la API: salud, sesion, operaciones, historial, latido,
                        cuenta, catalogo, eventos, cambios, operador-sesion,
                        operador-sellos, operador-equipo
package.json            dependencias del SERVIDOR. La app no usa ninguna
probar-base.mjs         ¿anda la cadena? ¿está el esquema? Lee .env, no publica
probar-api.mjs          corre los endpoints acá mismo, contra la base de dev
servidor-local.mjs      la app + la API en esta máquina, sin publicar nada
hash-clave.mjs          crea la cuenta de un sello sin que la clave viaje
servidor/               código del servidor que comparten varias funciones
sql/                    el esquema de Postgres. Se corre a mano, numerado
                        (⚠️ el 09 está sin correr en producción)
```

## Convenciones

- Español en interfaz, comentarios y nombres de variables de dominio.
- Comentarios que expliquen **por qué**, no qué. Este proyecto se está
  usando también para aprender desarrollo web.
- **El texto en pantalla dice qué está pasando ahora; el que explica cómo
  funciona la app va acá o al comentario del archivo.** Un párrafo que
  describe la pantalla que tenés delante se lee una vez y estorba las
  otras cincuenta: la disposición, un título, un chip o un encabezado de
  columna (`Comisión (2,95%)`) hacen ese trabajo sin ocupar renglones.
  Se quedan los textos que son **estado**: cuántas tallas cuadraron, que
  falta permiso sobre la carpeta, que todavía no hay productos cargados.
  Y se quedan las advertencias antes de un paso irreversible,
  recortadas a la frase que importa ("No se puede cambiar una vez
  abierto").
- Sin dependencias externas en runtime. Cualquier librería (ej. una de PDF)
  se empaqueta localmente, nunca por CDN: rompería el modo offline.
  - **Es una regla del cliente**, y el motivo es ese: la app tiene que
    arrancar sin señal. Que la API de `netlify/functions/` algún día tenga un
    `package.json` no la toca — la app sigue siendo archivos estáticos sin
    build step, y sigue funcionando entera con el servidor caído.
