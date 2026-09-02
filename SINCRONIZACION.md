# Sincronización multidispositivo

> Este documento es el acuerdo de qué se va a construir y por qué. Se escribió
> antes de tocar código a propósito: la mitad de las decisiones de acá abajo
> son irreversibles una vez que haya datos en un servidor.
>
> **No hay fecha de entrega.** Se construye con calma y con cuidado, en el
> orden correcto. Por eso el roadmap no lleva estimaciones: lo que ordena las
> fases es qué depende de qué, no cuánto tarda cada una.

**Estado.** Rama `main`.

| | |
|---|---|
| §4.19 · La comisión al abrir | **hecho** — era útil por sí solo |
| Fase 0 · Que exista un servidor | **hecha**, publicada |
| Fase 1 · La cuenta existe y los datos suben | **hecha** (1a a 1g), publicada y en uso |
| Fase 2 · El panel del operador | **hecha** (2a, 2b, 2c) y publicada, pero **falta correr `sql/05` y `sql/06` en producción**: hasta que estén, `/panel/` se sirve y no puede autenticar a nadie |
| Fase 3a · El servidor aplica el log | **hecha**, sin publicar |
| Fase 3b · El catálogo **sube** | **hecha**, sin publicar |
| Fase 3b · El catálogo **baja** | **hecha**, sin publicar |
| Fase 3c · Los eventos **bajan** | **hecha**, sin publicar |
| Fase 4 en adelante | sin empezar |

> **Lo que falta correr en producción, en orden:** `sql/05`, `sql/06`
> (Fase 2), `sql/07` (3a) y `sql/08` (3c). Los archivos van **antes** que
> el código que los necesita: sin `sql/07` el servidor acepta las
> operaciones y no las aplica, y sin `sql/08` unirse a un evento trae el
> catálogo entero, con lo que se dejó en casa adentro.

**Cómo leerlo.** El §4 son las decisiones y el porqué de cada una; es lo que hay
que consultar cuando algo del código no se entienda. El §6 es el orden en que se
construye. Los §§7 a 10 son las consecuencias: cómo se prueba, qué se descartó,
qué archivos ya escritos quedan desactualizados y qué falta decidir.

---

## 1. Qué se quiere lograr

1. **Entrar a la cuenta de un sello y ver todo su estado** desde cualquier
   lado: qué eventos tiene abiertos, cuáles en proceso, cuánto llevan vendido.
2. Que **una cuenta cargue los mismos eventos en varios dispositivos**.
3. Que **dos dispositivos trabajen el mismo evento en simultáneo**.

> **El punto 1 se reformuló a mitad de la discusión y conviene saber por qué.**
> Arrancó como *"que las apps descargadas y las sesiones se reporten al
> servidor"*, o sea un monitor de instalaciones. Al desarmarlo apareció que lo
> que se quería mirar no era el dispositivo sino **la cuenta**: sus eventos, su
> venta, su estado. El dispositivo pasó a ser plomería —sirve para emitir
> tokens y poder revocar un equipo— y el concepto de "sesión" se descartó
> entero. El roadmap se reordenó por eso: ver la cuenta necesita que los datos
> estén en el servidor, así que la subida de ventas dejó de ser la segunda fase
> y pasó a ser parte de la primera.

Y una condición que no se negocia:

> **La app sigue funcionando offline.** Sin señal se vende igual, y lo que se
> vendió sube solo cuando la señal vuelve. No se puede perder un registro por
> una mala conexión.

Todo lo que sigue está subordinado a esa frase. Cuando una decisión de diseño
choque contra ella, gana ella.

---

## 2. El terreno

Los hechos con los que se diseña. Si alguno cambia, hay que releer el resto.

| Hecho | Consecuencia |
|---|---|
| Internet en el lugar: **80% estable, 10% inestable, 10% poco o nulo** | El servidor puede ser árbitro. No hace falta sincronización entre equipos. |
| Dos dispositivos venden de **la misma caja de mercadería** | El stock es un contador compartido. Es el caso difícil. |
| Hay **una sola caja de efectivo** | El arqueo es del evento, no de cada dispositivo. |
| La caja **no comparte inventario con nada** | El servidor es solo de la caja. |

> **La señal es del lugar, no del equipo.** Si el sótano no tiene cobertura, no
> la tienen los dos: el escenario normal sin conexión es que **los dos equipos
> queden ciegos a la vez** y converjan después, que es exactamente el caso que
> los deltas resuelven bien (§4.2). El caso asimétrico —uno viendo los cambios
> y el otro no— es raro, y pasa sobre todo cuando un equipo se va del lugar.
> Conviene tenerlo presente antes de construir maquinaria para resolverlo.

> `../pagina_merch` **no forma parte de este proyecto.** No está hosteada y no
> se la considera en ninguna decisión. El modelo de datos de la caja seguirá
> usando los nombres de campo que ya usa, porque cambiarlos ahora sería
> trabajo sin beneficio, pero eso es historia, no una dependencia.

---

## 3. Lo que ya jugaba a favor

Esta app estaba mejor preparada de lo que parecía, y no por casualidad.

- **Los ids ya son UUID** (`db.crearId`). El comentario en `js/db.js` dice
  textualmente que es porque "las ventas se hacen offline, en varias cajas
  distintas". El problema más molesto de sincronizar —dos equipos inventando
  el mismo id— nunca existió acá.
- **Las ventas son inmutables y llevan snapshots.** Una `Sale` nace y no se
  edita; anular solo agrega `voidedAt`, `voidReason` y `refunds`. Eso ya es un
  log de eventos: se manda al servidor y se aplica sin resolver nada.
- **El stock ya se mueve por deltas.** `db.guardarVenta(venta, items,
  movimientos)` manda `-1`, no "el stock queda en 6". Ver §4.2: es lo que hace
  viable el 10% sin señal.
- **La bitácora (`js/movimientos.js`) ya es un registro de operaciones.**
  Agregarle "desde qué dispositivo" es una columna, no una arquitectura.
- **Todo pasa por `js/db.js`.** Hay un solo cuello donde meter la bandeja de
  salida. No hay que tocar catorce archivos.

---

## 4. Acuerdos

Veinticinco decisiones. Las tres que el resto da por sentadas son la **4.2**
(viajan operaciones, no filas), la **4.11** (el aislamiento entre sellos es del
servidor) y la **4.16** (sin stock se confirma, no se bloquea): si alguna se
cae, hay que releer todo lo demás.

| | Acuerdo |
|---|---|
| **· Arquitectura** | |
| 4.1 | El servidor es el árbitro. No hay sincronización entre equipos |
| 4.2 | Lo que viaja son operaciones, no filas |
| 4.3 | Dónde vive el servidor |
| 4.4 | Dominio propio, migrando en un solo movimiento después de la Fase 1 |
| 4.5 | La bandeja de salida se escribe en la misma transacción que el dato |
| 4.6 | Refresco cada ~30 segundos |
| **· Cuenta y acceso** | |
| 4.7 | Varios sellos, cada uno con su cuenta y sus datos aislados |
| 4.8 | Login con usuario y contraseña, token por dispositivo |
| 4.9 | La app pide sesión antes que cualquier otra cosa |
| 4.10 | El login nunca bloquea la venta de un equipo que ya entró |
| 4.11 | El aislamiento por sello es una regla del servidor, no de la interfaz |
| 4.12 | El operador puede entrar a cualquier sello, y eso hay que decirlo |
| 4.13 | Gratis, pero construida en serio; y el uso de los datos se declara |
| 4.14 | Un sello que se va: la cuenta se desactiva, los datos quedan |
| **· El evento compartido** | |
| 4.15 | Uno abre el evento, el otro se une |
| 4.16 | Sin stock no se bloquea: se confirma |
| 4.17 | Todos ven todas las ventas, marcadas; anula el equipo que cobró |
| 4.18 | La pantalla de cierre la ven todos; el que lo empieza lo termina |
| 4.19 | La comisión de tarjeta se declara al abrir, junto al efectivo inicial — **hecho** |
| **· Los datos** | |
| 4.20 | El catálogo pasa a vivir en el servidor |
| 4.21 | El estreno sube todo el historial |
| 4.22 | Restaurar un `.json` significa "este equipo está roto" |
| 4.23 | El respaldo automático a carpeta sobrevive |
| 4.24 | Un servidor muerto es una degradación, no un desastre |
| **· Lo que se mira** | |
| 4.25 | Lo que se mira es la cuenta, no el dispositivo |

### · Arquitectura

#### 4.1 El servidor es el árbitro. No hay sincronización entre equipos

Los dispositivos nunca se hablan entre sí. Todo pasa por el servidor.

**Por qué.** Un canal punto a punto (WebRTC, o un equipo haciendo de servidor
en la red del lugar) resolvería el 10% sin señal, y costaría semanas. Con
señal el 80% de las veces, es pagar una fortuna por el caso raro.

**El precio, escrito para que no sorprenda:** si el segundo equipo llega al
lugar y no hay internet, esa noche vende solo el primero.

#### 4.2 Lo que viaja son operaciones, no filas

La app no manda "cómo quedó" sino "qué se hizo":

```
{ tipo: 'VENTA',       saleId, items, payments, ... }
{ tipo: 'ANULACION',   saleId, reason, refunds, ... }
{ tipo: 'STOCK_DELTA', variantId, delta: -2, ... }
{ tipo: 'PRECIO',      productId, de: 8000, a: 5000, motivo, ... }
```

**Por qué.** Porque es lo único que converge. Con dos equipos offline toda la
noche sobre 10 poleras:

> A vende 4 y cree que quedan 6. B vende 5 y cree que quedan 5.
> En la caja hay 1.
> Al subir: `10 − 4 − 5 = 1`. **Correcto.**

Si viajaran filas, el último en subir pisaría al otro y se perdería media
noche de ventas sin que nadie se entere. Los valores absolutos se pisan; los
deltas se suman.

Además, la app ya produce operaciones: `db.guardarVenta` y `db.escribirLote`
tienen exactamente esa forma. No hay que inventar un modelo nuevo, hay que
persistir el que ya existe.

#### 4.3 Dónde vive el servidor

**API en el mismo sitio de la caja (Netlify Functions) + Postgres
administrado (Neon o equivalente).**

- **Mismo origen, cero CORS.** La app en `sitio/` y la API en `sitio/api/…`.
  Sin preflight, sin cabeceras, sin la clase de bug que aparece solo en
  producción.
- **Un solo deploy.** `netlify.toml` ya corre `publicar.py`; agregar
  `netlify/functions/` es aditivo. Una URL sola para recordar el día del
  evento.
- **Postgres porque el stock es un contador concurrente.**
  `UPDATE variantes SET stock = stock + delta` dentro de una transacción es
  exactamente el primitivo que la app ya habla.

**Esto no rompe la regla de cero dependencias.** Esa regla es sobre el
*cliente*: la app tiene que arrancar sin señal. Que el servidor tenga un
`package.json` no la toca. La app sigue siendo archivos estáticos sin build
step.

#### 4.4 Dominio propio, migrando en un solo movimiento después de la Fase 1

Se consigue el dominio ahora y **la mudanza se hace cuando la sincronización ya
funcione**, con la URL vieja redirigiendo el mismo día.

**Por qué importa más de lo que parece.** IndexedDB, el caché del service worker
y todo lo local están atados al **origen**. Un cambio de dominio deja a cada
equipo instalado con la base vacía: sus datos siguen existiendo, pero en el
origen viejo, invisibles para la app nueva.

**Por qué después de la Fase 1.** Con los datos en el servidor, mudarse cuesta
**un login por equipo**: entra al dominio nuevo, inicia sesión y se rehidrata
solo. Antes de eso costaría restaurar el `.json` a mano en cada dispositivo. Es
el momento más barato que va a existir.

**Por qué igual conviene tener el dominio desde ya.** Hoy `algo.netlify.app` no
es solo dónde vive la app: **es su identidad**. El día que haya que salir de
Netlify —por precio, por condiciones o por una función que no ofrece— la mudanza
cuesta exactamente lo mismo que estamos discutiendo. Con dominio propio, el
hosting pasa a ser reemplazable y esto no se vuelve a discutir nunca.

**La trampa a evitar: las dos URLs no pueden convivir usables.** Si las dos
funcionan, una persona abre la vieja y otra la nueva y quedan con **bases
distintas sin saberlo**. Un solo movimiento, con redirección inmediata.

**Regla mientras tanto:** no sumar sellos externos antes de la mudanza, o
avisarles que van a iniciar sesión una vez más.

#### 4.5 La bandeja de salida se escribe en la misma transacción que el dato

Almacén nuevo `outbox` (`DB_VERSION` 4). Cada venta, anulación o cambio de
catálogo escribe su operación **dentro de la misma transacción** que el dato.

**Por qué.** Es el mismo argumento que ya está escrito en `CLAUDE.md` para la
bitácora, aplicado al otro lado: si la venta entra y la operación no, la venta
existe y no va a subir nunca. Un fallo entre las dos escrituras no puede
dejarlas desparejas.

#### 4.6 Refresco cada ~30 segundos

Sin conexión permanente. Cada equipo pregunta cada tanto "¿qué pasó desde la
operación N?".

**Por qué no websockets.** Una conexión permanente es más infraestructura y
más cosas que se caen, y lo que compra es ver bajar el stock en el segundo
exacto. En una mesa donde las dos personas se ven las manos, treinta segundos
no cambian ninguna decisión.

### · Cuenta y acceso

#### 4.7 Varios sellos, cada uno con su cuenta y sus datos aislados

La caja deja de ser la herramienta de un colectivo y pasa a ser **un servicio
que varios sellos usan**. Cada sello tiene su cuenta, sus bandas, sus
productos, sus eventos y sus dispositivos, y **no puede ver los de otro**.

- **Cada sello tiene una sola cuenta**, compartida por quienes atienden la
  caja. Los equipos se distinguen por su nombre, no por quién los usa.
- **Consecuencia:** el informe **no** dice quién cobró cada venta, porque la
  app no lo sabe. Sí puede decir desde qué **equipo** se registró, que es un
  dato distinto y menos personal.
- **No hay pantalla de registro ni de recuperar contraseña.** Las cuentas las
  crea y administra el operador, a mano. Una pantalla de registro pública es
  una puerta que hay que cuidar para siempre; con un puñado de sellos no paga.

#### 4.8 Login con usuario y contraseña, token por dispositivo

Se tipea la contraseña **una sola vez por equipo**. El servidor devuelve un
**token propio de ese dispositivo, de larga duración y revocable** desde el
panel.

**Por qué el token y no la sesión.** Un evento empieza a las 21:00 y termina a
las 03:00. Una sesión que vence a mitad de camino es un desastre garantizado.
Y revocar un equipo prestado no puede obligar a cambiarle la contraseña a todo
el colectivo.

#### 4.9 La app pide sesión antes que cualquier otra cosa

Se abre la URL y lo primero es el login. Sin cuenta no se carga catálogo, no se
abre un evento y no se vende.

**Por qué.** Con varios sellos, todo equipo que existe pertenece a alguno. Un
modo local suelto crearía equipos invisibles —datos reales que nadie administra
y que no aparecen en ningún panel—, que es exactamente lo contrario de lo que
este proyecto vino a resolver.

**Lo que se pierde:** que un sello nuevo pueda probar la caja entera antes de
tener cuenta. Se acepta: las cuentas las crea el operador a mano (§4.7), así
que probar es pedir una cuenta.

**Sin excepción para los equipos que ya tienen datos.** El notebook que hoy
tiene eventos reales adentro también inicia sesión, y al hacerlo **sus eventos
se cargan a esa cuenta** (§4.21). No hay una vía paralela para equipos viejos:
sería una excepción permanente en el código para un caso que ocurre una vez.

**El riesgo que eso deja, y por qué es chico.** Si ese primer login ocurre sin
internet, la caja no arranca. No hay código que lo salve — lo que lo salva es
no publicar esa versión cerca de un evento.

Y hay algo que ya juega a favor: **`sw.js` no llama a `skipWaiting()`**
(línea 94, omisión deliberada). Una versión nueva se queda esperando hasta que
alguien apriete "Actualizar", así que la app **nunca se actualiza sola a mitad
de un evento**. El riesgo no es una actualización sorpresa: es que alguien
apriete el botón en mal momento.

#### 4.10 El login nunca bloquea la venta de un equipo que ya entró

Token vencido, servidor caído, sin señal, lo que sea: **un equipo que alguna
vez inició sesión cobra igual y encola**. El token queda guardado y de ahí en
adelante el equipo funciona offline para siempre.

**El límite está en la primera vez.** Un equipo nuevo necesita señal una vez,
igual que para unirse a un evento (§4.15). Después, nunca más.

#### 4.11 El aislamiento por sello es una regla del servidor, no de la interfaz

**Toda fila lleva su `sello_id`, y toda consulta filtra por el sello del
token.** No alcanza con que la interfaz muestre lo correcto: un token de un
sello tiene que ser incapaz de leer o escribir datos de otro, aunque alguien
arme el pedido a mano.

Es la diferencia entre "no se ve" y "no se puede". Con datos de ventas de
terceros, la primera no sirve.

#### 4.12 El operador puede entrar a cualquier sello, y eso hay que decirlo

Existe un rol por encima de las cuentas —el de quien administra el servicio—
que puede entrar a cualquier sello y ver todo: sus eventos, sus ventas, sus
montos.

Es una capacidad legítima (alguien tiene que poder ayudar cuando algo se rompe)
y por eso mismo hay que tratarla con cuidado:

- **Los sellos tienen que saberlo.** Sus ventas son su información, no la del
  servicio. Que el operador pueda verlas no puede ser una sorpresa.
- **Es un rol aparte, no un permiso más de una cuenta normal.** Una cuenta de
  sello nunca debería poder escalarse sola.
- **Conviene que quede registro** de cuándo el operador entra a un sello ajeno.
  Cuesta poco y es la clase de cosa que uno agradece haber tenido.

#### 4.13 Gratis, pero construida en serio; y el uso de los datos se declara

No se cobra, pero se construye como si se cobrara: **hosting pagado para que no
se suspenda**, los casos raros probados de verdad, y un respaldo que funcione
aunque el servidor no. La contrapartida de no cobrar no puede ser que una noche
mala sea de otro.

**El uso de los datos se declara al crear la cuenta**, en un texto corto y en
castellano, no enterrado. Son dos cosas y van juntas porque las dos ya están
decididas:

1. **Quien administra el servicio puede entrar a cualquier sello y ver todo**
   (§4.12).
2. **Los datos se usan para mejorar la caja** y decidir qué construir.

**Y conviene separar dos usos dentro del segundo**, porque para un sello no son
lo mismo:

- *Cómo se usa la app* — cuántos eventos, cuántas ventas, qué pantallas se
  tocan. Sirve para decidir qué construir y no le importa a nadie.
- *Cuánto vende cada sello y qué* — es información comercial suya. Que se pueda
  ver está bien si lo saben de antemano; enterarse después es lo que rompe la
  confianza.

Nombrar las dos cuesta una línea y evita esa conversación.

#### 4.14 Un sello que se va: la cuenta se desactiva, los datos quedan

Se apaga el acceso, pero la copia del servidor sigue existiendo por si vuelven.

**Eso hay que decirlo en el mismo texto de §4.13**, con todas las letras:
**irse no es irse del todo**. Es justamente el tipo de detalle que, si se
descubre después, convierte un acuerdo razonable en una sorpresa desagradable.

Del lado del sello no queda desamparado: sus datos viven en su propio
dispositivo y el respaldo `.json` los saca completos, sin depender de nadie.
Lo que no existe —y por ahora no se construye— es un botón para llevarse la
copia del servidor.

### · El evento compartido

#### 4.15 Uno abre el evento, el otro se une

Nunca dos equipos creando "el evento de hoy" por separado: quedarían dos
eventos y ninguna forma limpia de fusionarlos. El segundo equipo lo encuentra
en una lista y se une.

**Consecuencia:** unirse a un evento **requiere señal**. Ver §4.1.

#### 4.16 Sin stock no se bloquea: se confirma

Hoy `registrarVenta` **rechaza** la venta si no alcanza el stock. Pasa a
**preguntar**: *"La app dice que no quedan. ¿Está en la caja igual?"*.

**Por qué.** Con dos equipos sobre la misma pila, el número de la app deja de
ser la verdad: la verdad es la pila que la persona tiene delante. Negarse a
cobrar algo que está físicamente ahí, con gente esperando, es peor que un
número negativo.

**Dónde va a parar la diferencia:** al conteo de cierre. `closingStock` ya
guarda `esperado`, `contado` y `diferencia` por talla. Un stock negativo cae
solo en el lugar donde el proyecto ya decidió que las diferencias se ven en
vez de taparse.

**Se aplica siempre, aunque haya un solo dispositivo.** Dos comportamientos
distintos según cuántos equipos haya confunde justo cuando hay gente
esperando. Y el bloqueo que se pierde ya tiene reemplazo: anular con motivo
`ERROR` existe precisamente para las ventas que nunca pasaron.

#### 4.17 Todos ven todas las ventas, marcadas; anula el equipo que cobró

La pantalla "Ventas" muestra el historial completo del evento, y **cada línea
lleva la marca del equipo que la registró**. Pero el botón de anular solo
aparece en el equipo que hizo esa venta.

**Por qué las dos cosas juntas.** Ver todo es lo que hace que el evento sea uno
solo: cualquiera puede responder "sí, eso se cobró a las 23:40". Anular solo lo
propio es lo que evita que alguien devuelva plata de un cobro que no hizo, con
un cajón que no está mirando.

**La marca de equipo no puede ser un color.** `CLAUDE.md` es explícito: una sola
familia recibe tono propio, las bandas, porque si los medios de pago y los tipos
de producto también tuvieran color, "color = banda" dejaría de significar nada.
Un equipo es una familia más, así que va como **texto o icono**, nunca como
tono.

Es además la primera vez que el dispositivo aparece en una pantalla de
operación y no en el panel. Vale la pena que se lea como un dato de contexto y
no como un protagonista.

**El bloqueo es absoluto, y deja un caso sin salida dentro de la app.** Si el
equipo que cobró se queda sin batería y el cliente vuelve a devolver, esa venta
no se puede anular: ni ahí ni después, porque anular tampoco existe en un
evento cerrado (`piezas-evento.js:98`). La plata se devuelve a mano y el
informe sigue mostrando la venta como vigente.

Se acepta a sabiendas. Pero tiene una consecuencia que conviene anotar donde se
va a leer:

> **Esto le da a C6 una razón nueva para existir.** C6 (movimientos de efectivo,
> `FUTURO` en `LISTA-DE-CAMBIOS.md`) es el registro de dinero que sale del cajón
> por algo que no es una devolución, con monto, dirección y motivo obligatorio.
> Una devolución que no se pudo anular es exactamente eso: plata que salió y que
> hoy aparecería en el arqueo como una diferencia sin explicación, del mismo
> color que un billete perdido. C6 sube de prioridad.

#### 4.18 La pantalla de cierre la ven todos; el que lo empieza lo termina

Los dos equipos ven el cierre y pueden mirar cómo va el arqueo. La regla es que
**el primero que arranca el proceso lo completa desde ese dispositivo**.

**Por qué así y no "solo cierra el que abrió".** Porque el equipo que abrió el
evento puede haberse roto, quedado sin batería o irse antes. Amarrar el cierre
a quien abrió inventa un dueño que no hace falta. Amarrarlo a quien lo *empieza*
resuelve las dos cosas de una: cualquiera puede cerrar, y nunca hay dos
personas contando la misma caja en paralelo.

**Pero la app no lo hace cumplir por la fuerza: lo hace visible.** El otro
equipo ve *"el equipo X está cerrando"* y decide. No hay bloqueo real, no hay
temporizador que libere nada, no hay botón para arrebatarle el turno a nadie.

Es la misma postura que la bitácora del catálogo: la app existe para que las
cosas **se vean**, no para impedirlas. Dos personas en la misma mesa se hablan;
una app que las trata como adversarias inventa un problema y después inventa la
maquinaria para resolverlo.

**Si igual cierran los dos, gana el que confirme primero** — y eso ya funciona
sin escribir nada: `cerrarTurno` lanza *"El evento ya está cerrado"* al segundo.
El caso del equipo que se queda sin batería a mitad del conteo se resuelve solo,
porque nunca hubo nada trabado.

**El cierre además exige que todos los dispositivos hayan subido todo.**
`cerrarTurno` calcula el arqueo leyendo la base local; si un equipo tiene tres
ventas sin subir, el cierre se consuma mintiendo.

**Si un equipo se rompe y nunca vuelve**, el evento se puede cerrar igual
dejando constancia en el informe. Trabar el cierre para siempre es peor que un
informe que dice "falta lo del equipo X".

#### 4.19 La comisión de tarjeta se declara al abrir, junto al efectivo inicial

> **HECHO** — commit `ed07653`, ya en `main`. Es el único acuerdo de este
> documento que se construyó, porque era útil por sí solo: sirve aunque la
> sincronización no se haga nunca. Lo que sigue queda escrito en pasado
> porque explica por qué la app cambió.

**Cambiaba lo que la app hacía.** `Shift.cardFeePct` se fotografiaba al
*cerrar* y se corregía después a mano, porque `CLAUDE.md` asumía que el
porcentaje real llegaba con la liquidación del proveedor, o sea más tarde.

En la práctica no es así: la tasa es **relativamente fija durante meses y se
sabe antes del evento**.

**Pasó a ser un campo del formulario de apertura** (`js/vista-apertura.js`),
al lado del efectivo inicial. Llega con el último valor usado ya escrito, y
alguien lo confirma o lo cambia ahí mismo. No es un default silencioso: es una
cifra que se declara en el mismo momento y con el mismo gesto que la otra, y
la pantalla de confirmación la muestra junto al efectivo y a las unidades.

**Por qué junto al efectivo y no en otro lado.** Son las dos únicas cifras que
se declaran al montar la caja, antes de que exista una sola venta. Separarlas
convierte una en una decisión y a la otra en un trámite que se saltea.

**Al abrir queda fijada, y no hay dónde editarla con el evento en curso.** Se
había dejado abierta la posibilidad de corregirla durante el evento; al
construirlo no hizo falta ninguna pantalla nueva, porque el único lugar que
edita el porcentaje es el detalle de un evento **cerrado**. Menos código y una
regla más simple de contar.

**Corregirla en un evento cerrado sigue siendo posible, pero como reparación.**
Si semanas después la liquidación del proveedor dice otro número, se corrige
sin reabrir el evento —reabrir descarta el conteo y obligaría a recontar la
caja entera para cambiar un porcentaje—. El mecanismo no cambió
(`turnos.fijarComisionTarjeta`), cambió **qué se espera de él**: pasó de ser el
paso normal a ser la excepción, y por eso su botón ahora dice *Corregir*.

**Consecuencia para la sincronización:** sigue existiendo un tipo de operación
`COMISION` que toca un evento cerrado. Pero al ser rara, alcanza con que gane
la última que llegue: es un solo número escalar, no hay nada que fusionar.

Dos cosas se ganaron, y la segunda no tiene nada que ver con sincronizar:

- **Desapareció el único caso donde un evento cerrado seguía cambiando en el
  uso normal.** Era la parte más incómoda del diseño: obligaba a un tipo de
  operación propio para editar algo consumado.
- **Desapareció el único cabo suelto del proyecto.** Cerrar el evento dejaba
  una tarea futura —volver a corregir un número cuando llegara la
  liquidación—, y si alguien se olvidaba, el informe ya mandado quedaba mal sin
  que nadie se enterara. Declararla al abrir la convierte en una decisión más
  del montaje, tomada con la cabeza en eso.

Lo que **no** cambió: sigue sin tocar la venta ni el arqueo, sigue
prorrateándose entre las líneas, y sigue apareciendo solo en el informe.

### · Los datos

#### 4.20 El catálogo pasa a vivir en el servidor

Bandas, productos y tallas se cargan en un equipo y bajan al otro.

No es opcional: el equipo B necesita saber qué productos hay para poder
venderlos. Es lo que hace verdadera la frase "una cuenta carga los mismos
eventos en varios dispositivos".

**Si un equipo borra un producto y el otro lo estaba vendiendo, la venta vale.**
De facto ocurrió: alguien pagó y se llevó algo. El borrado también se aplica —el
producto queda dado de baja— y el descuento de stock se descarta, porque un
producto borrado no tiene stock donde restar. Los dos hechos son ciertos y la
bitácora los cuenta juntos: *"se dio de baja con 3 unidades"* y *"se vendió 1
desde el celular a las 23:50"*.

La venta sobrevive sola gracias a los snapshots, y el código ya tolera que la
variante haya desaparecido (`ventas.js:265`: si no existe, "no hay dónde
devolver, y la anulación igual procede").

**No se construye nada para arbitrar este choque.** Es raro (ver la nota sobre
la señal en §2), y cuando pasa, las dos personas están en la misma mesa y se
hablan. Misma postura que §4.18 y §4.17: la app hace visible, no arbitra.

#### 4.21 El estreno sube todo el historial

La primera vez que se inicia sesión en el notebook que ya tiene eventos
reales, **sube todo**: eventos pasados, sus ventas, su bitácora y el catálogo.
Recién ahí el servidor es un respaldo de verdad.

**Es una importación en bloque, no un log de operaciones.** Los eventos
cerrados son inmutables; reconstruir operaciones sintéticas para algo que ya
pasó sería trabajo inventado. Endpoint aparte del de operaciones, y se corre
**una sola vez por equipo**.

**Y se parte en dos, porque los eventos y el catálogo se comportan distinto:**

- **Los eventos los importa cada equipo.** Se fusionan por id sin chocar —son
  UUID— y son autosuficientes: un evento cerrado no necesita el catálogo para
  nada. Cada `SaleItem` lleva `productName`, `bandName`, `unitPrice` y
  `productType` fotografiados, y hasta `openingStock` y `closingStock` guardan
  los nombres además del id.
- **El catálogo lo importa solo el primero.** Los siguientes adoptan el del
  sello y descartan el suyo. Es lo correcto igual: hay un solo stock físico, y
  si los dos importaran quedarían bandas y productos duplicados con el mismo
  nombre y distinto id.

**Va con confirmación explícita**, no automática al iniciar sesión: es la
primera operación grande e irreversible del proyecto y merece que alguien lea
cuántos eventos y cuántas ventas está por subir antes de apretar.

Si falla a mitad, se reintenta sin miedo: la idempotencia por id (§5.1) hace
que lo ya subido no se duplique.

#### 4.22 Restaurar un `.json` significa "este equipo está roto"

Sobre una base ya sincronizada, `db.reemplazarTodo` es peligroso: o pisa lo
local con algo viejo, o —peor— empuja algo viejo al servidor.

Queda reservado a reconstruir un equipo desde cero. Nunca es una forma de
subir datos.

#### 4.23 El respaldo automático a carpeta sobrevive

Sin discusión. Es la red que funciona cuando el servidor no.

#### 4.24 Un servidor muerto es una degradación, no un desastre

Si el servidor desaparece —la base gratuita suspendida por inactividad después
de dos meses sin eventos es el escenario más probable de todos— la app **se
comporta exactamente como hoy**: vende, cierra, imprime el informe y respalda a
la carpeta. Se pierde la sincronización, nunca el evento.

**Esto no es una propiedad accidental: es un requisito que se prueba a
propósito.** La consecuencia concreta es que la Fase 3 no puede significar que
el catálogo *deje* de vivir en el dispositivo. El servidor es donde los
equipos se ponen de acuerdo, no donde están los datos.

**Sin cartel permanente.** El diagnóstico gana un chequeo ("el servidor
responde") y ahí se lee, junto a los otros seis. Es la misma jurisprudencia de
B5: las advertencias viven en el panel, donde se pueden resolver; solo los
errores se anuncian arriba de todo.

La única excepción es la pantalla de venta, y solo cuando **hay otro equipo en
el evento**: ahí estar sin señal cambia lo que se le puede creer al número de
stock. Con un solo equipo no cambia nada, porque el número sigue siendo la
verdad.

### · Lo que se mira

#### 4.25 Lo que se mira es la cuenta, no el dispositivo

El panel es el estado de un sello, no un monitor de equipos:

```
Sello Doblecara
  ● Sábado 17 de agosto        ABIERTO   2 equipos   34 ventas   $412.000
    Sábado 2 de agosto         cerrado   51 ventas   $688.500
    Viernes 19 de julio        cerrado   29 ventas   $351.000
```

Y adentro de un evento, quiénes lo están trabajando y cómo va cada uno.

**El concepto de "sesión" queda descartado.** Era una lista de aperturas de la
app, y no responde ninguna pregunta que valga la pena hacerse. Lo que reemplaza
a eso es la fecha del último latido de cada equipo.

**Los dispositivos siguen existiendo, pero como plomería.** Hacen falta para
emitir un token, para poder revocar un equipo prestado y para saber quién no ha
subido lo suyo. No son el producto.

De cada equipo se guarda: nombre (**lo ponés vos**, con un autodescriptivo
"Windows · Chrome" mientras no lo tenga), versión de la app, si está instalada
como PWA, resultado del diagnóstico, espacio libre, **cuántas operaciones le
faltan subir** y cuándo latió por última vez. Es la revisión de antes de salir
a un evento, leída desde el celular.

**Solo reportan los equipos con sesión iniciada.** Un contador de curiosos que
abrieron la URL pública es ruido.

---

## 5. El modelo del servidor

### 5.1 El log

La pieza central es una sola tabla:

```
operacion
  id          uuid        -- el que generó el cliente
  cuenta_id   uuid
  evento_id   uuid null   -- shiftId
  device_id   uuid
  tipo        text        -- VENTA | ANULACION | STOCK_DELTA | PRECIO | ...
  payload     jsonb
  creada_en   timestamptz -- reloj del dispositivo
  seq         bigserial   -- orden del SERVIDOR
```

Dos propiedades hacen que todo lo demás sea fácil:

- **Idempotencia.** `INSERT ... ON CONFLICT (id) DO NOTHING`. Un reintento
  después de una conexión cortada no duplica nada. Es lo que permite que la
  cola reintente sin miedo.
- **`seq` como orden oficial.** Un equipo pregunta *"dame todo desde la 431"*
  y listo. No hacen falta relojes vectoriales ni relojes sincronizados: el
  orden lo decide quien recibe.

`creada_en` se conserva para mostrar (el informe es cronológico), pero **el
orden de aplicación es `seq`**. Dos relojes de dos equipos nunca van a
coincidir y no hace falta que lo hagan.

**Aplicar el log es una tercera propiedad, y hay que decidir qué pasa si
falla.** Guardar una operación y materializarla son dos cosas de tamaños
muy distintos: la primera es la promesa que sostiene la app entera —tu
venta no se pierde— y la segunda es una comodidad —el resumen del
servidor está al día—. Dejar que la segunda pueda tumbar a la primera
sería trabar la cola de un equipo por un payload que el servidor no supo
leer, que es exactamente el desastre que el §4.24 prohíbe. Por eso se
aplica **después** de haber contestado que sí, y un fallo al aplicar deja
la operación pendiente en vez de rechazar la subida.

**Y aplicar dos veces tiene que dar lo mismo que aplicar una.** Casi todo
lo cumple por su forma: los inserts van por el id que generó el cliente,
con `ON CONFLICT DO NOTHING`, y las actualizaciones escriben valores
absolutos sobre una fila concreta. La excepción es el **stock**, que se
mueve en deltas —que es toda la razón de que las operaciones sean
operaciones (§4.2)— y sumar dos veces sí cambia el resultado.

Ahí la regla es que el stock se mueve **solo por las líneas que la
sentencia acaba de insertar de verdad**: una línea que ya estaba no
devuelve nada, así que no mueve nada. De paso eso resuelve solo un caso
que no es hipotético — un equipo vende y recién después corre la
importación del historial, que trae el catálogo con el stock ya
descontado y esas mismas ventas por su id.

**`aplicada_en` existe por las que ya estaban.** Si insertar y aplicar
van siempre en la misma llamada, «está en la tabla» alcanzaría para decir
«ya se aplicó». No alcanza: las operaciones guardadas antes de que el
aplicador existiera están y no se aplicaron, y sin una columna que las
distinga quedarían invisibles para siempre. Se drenan solas, en orden de
`seq`, con la próxima subida — o con un lote vacío, que desde la Fase 3a
sirve para pedir justamente eso.

### 5.2 El resto

- `sello` — el inquilino. Nombre, usuario, hash de contraseña, activo.
- `operador` — el rol por encima (§4.12), aparte de las cuentas de sello.
- `dispositivo` — id (del cliente), sello, nombre, plataforma, versión,
  estado de salud del último latido, visto por última vez, revocado.
- **Estado materializado**: `banda`, `producto`, `variante` (con su `stock`),
  `evento`, `venta`, `venta_item`, `movimiento`. Es el resultado de aplicar
  las operaciones, y es lo que se le sirve a un equipo nuevo para que no tenga
  que reproducir el log entero.

**Todas llevan `sello_id`, incluida `operacion`.** Ver §4.11: el aislamiento es
una condición de cada consulta, no una decisión de la pantalla.

No hay tabla `sesion`: el concepto se descartó (§4.25).

---

## 6. Roadmap

Cada fase termina en algo usable. Ninguna deja la app peor que antes. El orden
no es negociable —cada una necesita la anterior—, pero el ritmo sí: se avanza
cuando la fase anterior está entendida y probada.

### Fase 0 · Que exista un servidor

> **Estado: hecha.** El endpoint responde, dice si la base contesta, y la app
> funciona exactamente igual que antes.

- [x] `netlify/functions/salud.mjs` → `GET /api/salud` →
      `{ ok, entorno, deploy, base }`. Casi el endpoint más tonto posible:
      prueba la cañería con algo que no puede fallar por su propia lógica.
      `ok` es de la **función** y nunca de la base; `base` va en su propio
      campo. Mezclarlas en un booleano borraría la distinción que sirve para
      saber a quién hay que ir a despertar.
- [x] `/api/*` enrutado en `netlify.toml` con **una sola regla con comodín**,
      así cada endpoint de la Fase 1 en adelante funciona con solo agregar el
      archivo. Un bloque por endpoint es una lista que algún día queda
      desactualizada.
- [x] `publicar.py` y `netlify.toml` siguen funcionando con las funciones al
      lado del sitio estático. No hizo falta tocar `publicar.py`: las funciones
      no son archivos que se sirven, así que no van a `publicar/` — Netlify las
      empaqueta aparte desde el repo. Por lo mismo tampoco entran al precache.
- [x] **`sw.js`: `/api/*` es network-only, nunca cacheado.** Fue primero
      porque si se olvida, todo lo que venga después falla de una forma
      confusísima: la primera respuesta queda congelada para siempre.
- [x] **La base Postgres** (Neon, `us-east-1`, junto a donde Netlify corre
      las funciones) con su `DATABASE_URL` como variable del sitio. **Valor
      distinto por contexto**: producción apunta a la rama de verdad, los
      previews y los branch deploys a una rama `dev` de Neon. Con un valor
      único, cualquier preview escribiría en los datos reales — y la Fase 1
      trae la importación del historial (§4.21), que es grande e irreversible.
- [x] Primera dependencia del servidor: `@neondatabase/serverless`, en un
      `package.json` que la app no toca. La regla de cero dependencias es del
      cliente (ver CLAUDE.md); el sitio sigue siendo archivos estáticos sin
      build step.

**Cómo se comprobó la regla del service worker, que es la parte que importa.**
Un `fetch('/api/salud')` con el servidor levantado devuelve lo que devuelva el
servidor y **no** queda en el caché (35 archivos antes, 35 después). Y con el
servidor apagado, que es la prueba que de verdad distingue:

| Pedido | Resultado | Qué prueba |
|---|---|---|
| `/api/salud` | `TypeError: Failed to fetch` | El service worker **no** lo tocó: falla como falla la red de verdad |
| `/css/app.css` | 200, desde el caché | El service worker está vivo e interceptando todo lo demás |

Sin la regla, el primero habría devuelto el 503 *"Sin conexión y sin copia
local"* que `sw.js` fabrica — una respuesta inventada por nosotros, con la
apariencia de venir del servidor. Es exactamente lo que la cola de envío de la
Fase 1 necesita **no** ver para saber si tiene que reintentar.

**Y los tres estados de la base**, probados uno por uno: sin `DATABASE_URL`
devuelve `sin configurar`, con una cadena rota o apuntando a un host que no
existe devuelve `caida`, y en los dos casos `ok` sigue en `true`. El error de
verdad va al log de la función y no a la respuesta: el endpoint es público y
sin token, y un error de conexión nombra el host, el rol y a veces el motivo
del rechazo.

**Entregable: cumplido.** `https://cajadoblecara.netlify.app/api/salud`
contesta `{"ok":true,…,"base":"viva"}` y la app funciona exactamente igual que
antes.

**Y dejó un error para la colección**, que es la clase de cosa que este
documento existe para no repetir. El endpoint tenía un campo `version` sacado
de `process.env.COMMIT_REF`, con un `?? 'local'` de respaldo. Netlify define
`COMMIT_REF` durante el **build** y no lo pasa al runtime de las funciones, así
que el respaldo se disparaba siempre y el sitio publicado contestaba `'local'`.
No fallaba ruidosamente: **contestaba una mentira plausible**, que es la peor
forma de estar roto y la que más tarda en descubrirse. Lo reemplazaron
`entorno` y `deploy`, que llegan en el segundo argumento de la función —
información del runtime y no del build. La moraleja aplica a todo lo que venga:
un `??` que nunca se probó contra el sistema real es una suposición disfrazada
de valor por defecto.

### Fase 1 · La cuenta existe y los datos suben

Es la fase más grande del roadmap y no entra en un solo movimiento, así que
va partida. El corte no es arbitrario: **1a no toca la red ni la interfaz**,
y todo lo demás sí.

**1a · La bandeja de salida** — hecha.

- [x] `DB_VERSION` 4: almacén `outbox` (`js/operaciones.js`).
- [x] Cada venta, anulación y movimiento escribe su operación en la `outbox`,
      **en la misma transacción** que el dato (§4.5).

**1b · El transporte y el chequeo** — hecha.

- [x] `js/red.js`, la única puerta a la red: tiempos de espera y la perilla
      `?red=off|lenta|intermitente|corta` del §7.
- [x] **Séptimo chequeo del diagnóstico: "el servidor responde"** (§4.24),
      contra el `/api/salud` que ya está publicado.

Se cortó acá y no más adelante por una razón: **un transporte probado
contra un servidor de mentira no prueba nada.** El chequeo de salud es el
único consumidor real que existe hoy, así que 1b llega hasta donde llega
lo real. La cola de envío y su espera creciente van con el endpoint que
las recibe.

**1c · El servidor** — hecha, todavía sin publicar.

- [x] Las tablas `sello`, `dispositivo` y `operacion`, en `sql/`, que se
      corren a mano en cada rama de Neon.
- [x] `POST /api/sesion` — usuario y contraseña → token del equipo (§4.8).
- [x] `POST /api/operaciones` — recibe el lote, idempotente por id (§5.1).
- [x] **El aislamiento por sello desde el primer endpoint** (§4.11), con
      una prueba dedicada a que mandar `sello_id` en el cuerpo no cambie
      nada.
- [x] **Límite de intentos de login**, por IP y por usuario.
- [x] `probar-api.mjs`, que corre las funciones en la máquina de uno
      contra la base de `dev`, sin gastar un deploy. 35 comprobaciones.

El estado materializado (`banda`, `producto`, `venta`…) **no** está: lo
llena por primera vez la importación del historial, así que va con ella.
Crear tablas que todavía nadie toca es escribir un esquema que nadie
probó.

**1d · La app entra y sube** — hecha, todavía sin publicar.

- [x] `deviceId` en `config` (`js/dispositivo.js`). No entra al respaldo.
- [x] Login desde el panel de Configuración, con el token en `config`
      (`js/sesion.js`).
- [x] **El motor de envío** (`js/envio.js`): cola persistente, espera
      creciente, y nunca bloquea la interfaz.
- [x] Contador de "N sin subir", ahora que hay algo que lo hace bajar.
- [x] `servidor-local.mjs`, que corre la app **y** la API en la máquina de
      uno. No es un servidor de mentira: importa las mismas funciones.

**El login todavía no bloquea el arranque, y esa parte se separó a
propósito.** §4.9 dice que la app pida sesión antes que cualquier otra
cosa, y se va a hacer — pero es el único cambio del proyecto que puede
dejar una caja sin poder abrir. Sacarlo de esta fase permite que todo lo
demás se use, y se pruebe en un evento de verdad, antes de tomar ese
riesgo.

**1d bis · El evento también sube** — hecha.

Un agujero que el acuerdo tenía y que apareció con una pregunta: *"las
ventas tienen algún link a cada evento, ¿cierto?"*. Sí lo tenían —
`operacion.evento_id`— pero **el evento en sí no subía**. `js/turnos.js`
no escribía ninguna operación, así que el servidor guardaba las ventas de
un evento y ese `evento_id` no apuntaba a nada.

Con el notebook muerto se podía reconstruir qué se vendió, pero no el
arqueo: faltaban el título, el efectivo inicial, la comisión, el conteo
final, la diferencia y el orden de bandas.

No era un bug —el §6 decía "cada venta, anulación y movimiento", y eso
era exactamente lo que hacía. **El agujero estaba en el acuerdo.**

- [x] `EVENTO_ABIERTO`, `EVENTO_CERRADO`, `EVENTO_REABIERTO` y
      `EVENTO_COMISION`, escritas en la misma transacción que el turno.
- [x] Los tipos pasaron a `js/tipos-de-operacion.js`, que **importan los
      dos lados**. Eran dos listas iguales, y desincronizarlas no fallaba
      al escribir ni al desplegar: fallaba cuando alguien vendía.

**Por qué cuatro tipos y no uno**, al revés de los cinco movimientos que
se colapsaron: allá el trabajo del servidor era idéntico para los cinco y
el tipo real seguía adentro del registro. Acá cada uno hace algo distinto
—crear, cerrar, descartar un cierre, corregir un número— y no hay ningún
campo que los distinga. Y son historia que vale leer: *"este evento se
reabrió"* dice que el conteo anterior se descartó, y un genérico *"le
cambiaron unos campos"* lo perdería.

**1e · La importación del historial** — hecha.

- [x] Las tablas del estado materializado (`sql/04`): `banda`,
      `producto`, `variante`, `evento`, `venta`, `venta_item`,
      `movimiento`, más `importacion` para saber qué equipo ya subió.
- [x] `POST /api/historial`, que las llena. Todo con `ON CONFLICT DO
      NOTHING`: reintentar no duplica y **nunca pisa** lo que el
      servidor ya tiene.
- [x] `js/historial.js` + la oferta en Configuración, **con
      confirmación** y los números a la vista.

**Qué pasa si se dice que no, que el §4.21 no resolvía.** "Ahora no"
baja la oferta a un botón en Configuración: no desaparece (un click
equivocado dejaría al equipo sin poder subir su historial jamás) y no
vuelve a insistir (un cartel que reaparece en cada arranque se aprende a
ignorar). El botón queda hasta que se use.

**El servidor decide lo del catálogo, no la pantalla.** El cliente lo
manda siempre en el primer envío; si el sello ya tiene catálogo, el
endpoint lo ignora y lo dice (`ya-estaba`). Es la misma jurisprudencia
del aislamiento: las reglas que importan viven del lado que no se puede
saltear.

**La marca de "ya importé" vive en los DOS lados.** En `config` local y
en la tabla `importacion`. Solo local no alcanzaba: restaurar un `.json`
o limpiar el navegador la borraría y la oferta volvería para algo ya
hecho — y reimportar, aunque inocuo, subiría de nuevo megabytes que el
servidor va a descartar uno por uno.

**1f · El latido** — hecha.

- [x] `POST /api/latido` y `js/latido.js`: cada cinco minutos, un equipo
      con sesión iniciada cuenta qué versión corre, si está instalado,
      cuánto espacio le queda, cuántas operaciones no logró subir y cómo
      le fue al diagnóstico.
- [x] **Sin migración.** `visto_en` y `salud` estaban en `sql/01` desde
      el primer día, y `salud` es jsonb justamente por esto: lo que un
      equipo reporta va a cambiar más veces que el esquema.

**Es una petición aparte y no un campo colgado de `/api/operaciones`.**
El equipo que más hace falta mirar es justo el que NO tiene nada para
subir, y esa petición solo habla cuando hay cola: un notebook al día y
uno muerto se verían igual, los dos callados. Que las otras peticiones
también toquen `visto_en` no se contradice — lo que dice "hace cuánto se
lo vio" es lo último que pasó, sea un latido o una venta; el latido cubre
el silencio.

**No corre el diagnóstico: lee el último.** Rehacerlo cada cinco minutos
sería registrar el service worker de nuevo, volver a medir el espacio y
—lo más absurdo— preguntar por red si el servidor responde, adentro de
una petición que ya llegó al servidor. Por eso mismo **el séptimo
chequeo se descarta antes de reportar**: si el equipo arrancó sin señal
quedó en "el servidor no responde", y mandarlo sería contarle al
servidor una advertencia que la llegada del mensaje desmiente.

**El jsonb lo ARMA el servidor, campo por campo.** Que la columna sea
jsonb es para que la forma cambie sin migración, no para que el cliente
escriba lo que quiera adentro de la base: sin eso, un equipo con un bug
dejaría dos megabytes de basura cada cinco minutos, para siempre.

**Un latido perdido no es un problema y no se reintenta.** Es un equipo
sin señal, o sea el estado que la app está hecha para aguantar. En cinco
minutos se manda otro: un *"estoy bien"* viejo no vale la pena
reintentarlo, vale la pena reemplazarlo. Es toda la diferencia con
`envio.js`, que insiste porque lo que lleva son ventas.

**El nombre del equipo no se toca nunca.** Lo pone una persona (§4.25) y
el latido directamente no lo manda, igual que el login lo protege con un
`coalesce`. `version` y `plataforma` sí se actualizan, pero también con
`coalesce`: un null del cliente no puede borrar lo que anotó el login.

**Y de paso apareció un defecto viejo:** `red.js` arma su
`AbortSignal.timeout` y **no lo puede cancelar**, así que quien no
consume el cuerpo de la respuesta se la ve abortada al vencer la espera.
La petición ya se procesó del otro lado —no se pierde nada—, pero dejaba
un `net::ERR_ABORTED` en la consola por cada llamada que salió bien.
`envio.js` lo tenía desde 1d. Un error falso cada quince segundos es la
mejor forma de que nadie mire la consola el día que haya uno de verdad.

**1g · Algo que lea todo esto, y la puerta** — hecha.

- [x] `GET /api/cuenta` y el bloque «Lo que hay en el servidor», en
      Configuración: los equipos del sello con su último latido, lo que
      quedó guardado allá y los últimos eventos con lo vendido. Hasta
      acá, el latido y la importación escribían y lo único que los leía
      era una consulta a mano en Neon.
- [x] `probar-api.mjs` estrena de paso `/api/historial`, que no tenía
      ninguna prueba automática: se sube un evento con su catálogo, se
      sube de nuevo y se comprueba que no duplicó nada. 64
      comprobaciones.
- [x] **El login es obligatorio** (§4.9). `js/vista-login.js` es lo
      primero y lo único que ve un equipo sin cuenta; el engranaje de
      Configuración no está mientras tanto. Es el despliegue delicado:
      con internet y lejos de cualquier evento, y por eso quedó anotado
      en `DEPLOY.md`.

**No es todavía el panel del §4.25, y lo que falta es la identidad.**
Aquel se lee desde el celular, a treinta cuadras, y ahí está su gracia.
Para eso hace falta alguien que NO sea una caja —el operador del §4.12—
porque con la identidad que hay hoy, entrar desde el teléfono lo
registraría como un equipo más del sello: un notebook fantasma en la
lista que existe justamente para contar notebooks. Lo que sí se puede
con lo que ya existe es contestar las mismas preguntas desde un equipo
que entró, y con dos cajas en un evento eso no es poco: parado en una se
ve cómo va la otra.

**Los eventos salen de las tablas; las operaciones son un número.** Y la
diferencia hay que decirla, porque se lee mal. `evento` y `venta` las
llena una sola cosa: la importación del historial. Lo que pasa desde que
un equipo inició sesión se apila en `operacion` y nadie lo aplica —eso es
la Fase 3—, así que un evento en curso no aparece en la lista de eventos:
aparece como operaciones recibidas. De ahí que el contador vaya igual de
visible, con la fecha de la última. Sin él, un sello que subió su
historial y después vendió una noche entera vería cinco eventos viejos y
ninguna señal de anoche, y la conclusión razonable —y equivocada— sería
que no subió nada.

**Esto cambió en la Fase 3a**: el servidor aplica el log, así que el
evento en curso sí aparece en la lista. El contador se quedó igual de
visible, porque pasó a contestar otra pregunta —distingue «este equipo no
subió nada» de «subió y todavía no hay ningún evento que mostrar»— y
porque la fecha de la última dice cuándo fue el último contacto, que es
lo que uno quiere saber después de un evento con mala señal.

**La puerta se decide en un solo lugar, y lee la base local.** La
condición vive en el arranque de `js/app.js` y ninguna vista pregunta si
hay sesión, porque ninguna se muestra sin ella. Lo que hace que esto no
sea un riesgo permanente es qué se pregunta: `sesion.hayToken()` mira
IndexedDB y **no toca la red**. Un equipo que entró alguna vez cruza esa
línea sin señal, con el servidor caído y hasta con el token revocado —y
así tiene que ser (§4.10)—; la puerta se cierra una sola vez en la vida
del equipo, la primera.

**Y en la puerta el engranaje no está.** Casi todo lo que hay adentro del
panel habla de datos que ese equipo todavía no tiene, y lo único que sí
aplicaría —el formulario de sesión— es exactamente la pantalla que se
está mirando. Que el formulario viviera en los dos lados era la versión
anterior: se eliminó de `vista-datos.js` en vez de dejarlo ahí sin
alcanzar, que es como se pudren las ramas muertas.

**Cerrar sesión pasó a ser una decisión, y por eso avisa.** Antes era
inocuo: apagaba la subida al servidor y nada más. Ahora deja el equipo
del lado de afuera, y volver a entrar necesita señal — justo lo que menos
hay cuando alguien está montando una caja. El panel lo dice en una línea
antes del botón, sin "¿estás seguro?", que se contesta sin leer.

**El punto de color mira lo que el equipo reportó, no su silencio.** Un
notebook apagado desde el jueves está perfecto: los eventos son los
sábados. Si el color dependiera de hace cuánto se lo vio, este panel
estaría en ámbar todos los lunes y el ámbar dejaría de querer decir algo.
Cuándo se lo vio va en el texto, que es donde se lee sin parecer una
alarma. Gris —y no verde— para el que nunca latió: no dijo que está bien,
no dijo nada.

**Y el endpoint es GET, el único con token que lo es.** El resto son POST
por una razón concreta: un GET lo puede disparar un link, un preload o un
crawler, y ninguno de esos tiene que poder crear una sesión ni escribir
operaciones. Donde no hay nada que escribir ese argumento no aplica —
`/api/salud` también es GET, y por lo mismo.

**Lo que 1d dejó decidido:**

| | |
|---|---|
| **El motor pregunta cada tanto, no le avisan** | Un temporizador cada quince segundos que mira si hay algo pendiente cuesta una consulta a IndexedDB. La alternativa —que `ventas.js` avise cuando escribe— haría que el dominio de las ventas conociera al de la sincronización, que es la clase de nudo que después no se desata |
| **Se borra de la bandeja DESPUÉS de que el servidor confirma** | Si el proceso muere entre una cosa y la otra, esas operaciones se reenvían y allá se descartan por id. El orden es ese porque el error tolerable es subir dos veces; perder una venta no lo es |
| **Un 400 traba la cola y lo dice; no descarta nada** | Significa que este equipo mandó algo que el servidor no acepta: un error nuestro, que no se arregla esperando. Descartar la operación sería perder una venta en silencio. Se deja trabada, el contador no baja y el panel explica por qué — un problema visible es mejor que un dato perdido |
| **Sin señal no es un error que se anuncie** | `ultimoError` queda en null y el punto es ámbar, no rojo. Es el estado normal de un evento, y es exactamente lo que esta app está hecha para aguantar |
| **Cerrar sesión no revoca nada** | Es "este navegador se olvida de la cuenta". Revocar es una decisión del sello que se toma desde el panel y afecta a un equipo que capaz está en otra ciudad. Y no borra la bandeja: si quedaron ventas sin subir, siguen ahí |

**Lo que 1c dejó decidido:**

| | |
|---|---|
| **Token opaco, no JWT** | Un JWT emitido no se retira: vale hasta que vence. La salida habitual es una lista de revocados, o sea una consulta a la base — justo lo que el JWT venía a evitar. Un token opaco es una llave sin significado propio: si el equipo está revocado, el servidor no la encuentra. Y no vence, porque un evento va de las 21:00 a las 03:00 |
| **Un equipo revocado no vuelve a entrar** | Ni aunque sepa la contraseña. Si pudiera, el botón de revocar sería una mentira: se apretaría y el equipo se reactivaría solo en el siguiente arranque. Quien quiera empezar de nuevo borra los datos del navegador y aparece en el panel como un equipo nuevo, que es la visibilidad correcta para esa maniobra. **Refina el §4.8**, que no lo decía |
| **El login tarda lo mismo exista o no el usuario** | Se verifica siempre, contra un señuelo si la cuenta no existe. Sin eso, el inexistente contesta al instante y el real paga los 200 ms de scrypt: esa diferencia es medible desde afuera y convierte el login en una lista de qué cuentas existen |
| **Un lote mal formado se rechaza entero** | Diciendo cuál y por qué. Aceptar las buenas y descartar las malas obligaría al cliente a averiguar cuáles quedaron afuera, y esa reconciliación es más código —y más frágil— que no mandar basura |
| **Sin CORS** | La app y la API viven en el mismo sitio. Agregarlo "por si acaso" sería dejar que cualquier página abierta le hable a esta API con el token del usuario |
| **El límite de intentos se revisa ANTES de scrypt** | Es lo que lo convierte en una defensa y no en un cartel. Revisarlo después dejaría a cada intento fallido costando los 200 ms de scrypt y una invocación facturada: el límite cambiaría la respuesta, no el gasto. La consulta cuesta un milisegundo, así que la diferencia es de doscientas veces |
| **Y frena también a la contraseña correcta** | Si el bloqueo se levantara al acertar, no serviría para nada: el que adivina podría seguir probando y solo se detendría cuando ya no importa |
| **Dos contadores, IP y usuario** | Solo por usuario, rociar un usuario distinto cada vez esquivaría el límite entero. Solo por IP, un ataque distribuido contra una cuenta pasaría. El precio de contar por usuario hay que decirlo: quien conozca el usuario de un sello puede trabarlo un rato sin saber la contraseña. Por eso el bloqueo dura quince minutos y **se levanta solo** — uno que haya que levantar a mano convertiría una molestia en un evento sin caja |
| **Migraciones a mano, numeradas** | Sin herramienta. Una que aplica sola lo que encuentra es cómoda hasta el día que aplica un `DROP` sobre las ventas de un evento. Y un archivo ya corrido **no se edita**: por eso el índice del token es `sql/02` y no una línea agregada al 01 |

**Lo que 1b dejó decidido:**

| | |
|---|---|
| **El chequeo nunca es `error`** | Siempre `warn`. El estado `error` enciende la franja roja de arriba de todo, y §4.24 dice que un servidor muerto es una degradación: poner un cartel de alarma sobre la pantalla donde se cobra, por algo que no impide cobrar, es exactamente lo que ese acuerdo prohíbe |
| **Va último de los siete** | Es el único que necesita internet. Los otros seis contestan "¿aguanta un evento sin señal?", que es la pregunta importante, y ninguno tiene por qué esperarlo |
| **Diez segundos de espera** | Parece mucho, y lo es para un servidor sano. Está puesto para el caso incómodo: Neon se suspende sola y la primera consulta paga el despertar. Con un tiempo corto eso se reportaría como "no responde" — una alarma falsa en el panel que existe para avisar de problemas reales |
| **Un fallo simulado se ve igual que uno real** | Un `TypeError`, lo que tira `fetch`. Si el código de arriba pudiera distinguirlos, la simulación no probaría nada |
| **`intermitente` cuenta, no sortea** | Falla uno de cada tres con un contador y no con `Math.random()`: una prueba que da distinto cada vez no es una prueba |

**Lo que 1a dejó decidido, y que el §4 no había resuelto:**

| | |
|---|---|
| **Tres tipos, no siete** | El §4.2 escribía `STOCK_DELTA` y `PRECIO` como tipos propios. Quedaron —con el alta, la baja y el nombre— dentro de un solo `MOVIMIENTO`: para el servidor son todos el mismo trabajo, guardar una línea de bitácora. El tipo real sigue estando, en el payload |
| **La bandeja no entra al respaldo** | Por §4.22: incluirla convertiría restaurar un `.json` en una forma de *empujar* operaciones viejas al servidor. Sale gratis dejándola fuera de `db.ALMACENES_DATOS`, lo que además la mantiene fuera del contador de "lo que hay guardado" |
| **Clave autoincremental** | Es el único almacén que rompe la regla de los UUID. Aquella regla existe porque dos cajas podrían juntar datos algún día; la bandeja nunca se junta con nada. Lo que sí necesita —y un UUID no da— es un **orden**: una venta y su anulación tienen que subir en ese orden |
| **`id` nuevo por operación** | Y no el id del dato: si fuera el `saleId`, la anulación chocaría con la venta y el `ON CONFLICT` del §5.1 descartaría una de las dos en silencio |

**Entregable: respaldo remoto real.** Si el notebook se muere a mitad de
evento, las ventas están.

Nada baja todavía, así que no hay un solo conflicto que resolver: las ventas
son inmutables y solo se apilan. Esta fase construye además el grueso de la
maquinaria —identidad, cola, reintento, autenticación, aislamiento— que todas
las demás dan por hecha.

### Fase 2 · El panel: entrar a un sello y ver su estado

**2a · La identidad que no es una caja** — hecha. Todo servidor: la app
no se tocó, así que nada de esto puede impedir que una caja arranque.

- [x] El rol de **operador** (§4.12), en sus propias tablas (`sql/05`):
      `operador`, `sesion_operador` y `acceso_operador`.
- [x] `POST /api/operador-sesion` y `GET /api/operador-sellos`, la
      portada con todos los sellos.
- [x] `GET /api/cuenta?sello=<id>` para el operador, con la visita
      registrada.
- [x] `hash-clave.mjs` crea las dos clases de cuenta.
- [x] 21 comprobaciones nuevas en `probar-api.mjs` (85 en total).

**2b · Las pantallas** — hechas. Viven en `panel/`, una página aparte
del mismo sitio.

- [x] `panel/index.html`, `panel/panel.js` y `panel/panel.css`: la
      puerta, la lista de sellos y el detalle de cada uno.
- [x] `sw.js` deja pasar `/panel/` sin tocarlo — la segunda excepción a
      cache-first, después de `/api/*`.
- [x] `js/equipo.js`, el significado del estado de un equipo,
      compartido con el panel de Configuración de la caja.
- [x] `publicar.py` publica la carpeta.

**Entregable: el punto 1 de §1 — cumplido.** Desde el celular, en
cualquier lado, se ve qué eventos hay abiertos, cuáles en proceso y
cuánto llevan vendido.

**2c · El nombre y la baja de un equipo** — hechas. Es lo único que el
operador escribe; todo lo demás que hace es lectura.

- [x] `POST /api/operador-equipo`: nombre y `revocado`, con token de
      operador y de nadie más.
- [x] `sql/06`: `acceso_operador` gana `accion`, `dispositivo_id` y
      `detalle`. Las visitas se siguen juntando de a media hora; las
      acciones **no**.
- [x] Los controles en el panel, en la misma fila del equipo: un botón
      *Cambiar* y adentro todo lo que se le puede hacer.
- [x] 18 comprobaciones nuevas en `probar-api.mjs` (103 en total).

**Lo que sigue faltando de la Fase 2**, y depende de la 3: el detalle
de un evento —sus equipos, su arqueo— en vez del renglón con lo
vendido. Hoy `evento` y `venta` solo las llena la importación del
historial, así que un evento en curso no está ahí para mirar.

**Dos tablas y no una columna `es_admin`.** §4.12 pide que sea un rol
aparte y no un permiso más de una cuenta normal, y la diferencia es
concreta: con una columna booleana, escalar de sello a operador queda a
un `UPDATE` de distancia — un `UPDATE` que podría llegar por cualquier
bug de cualquier endpoint que toque esa tabla. Con tablas separadas no
hay escalada posible: un token de caja se busca en `dispositivo` y uno
de operador en `sesion_operador`, y ninguna fila de una puede
convertirse en fila de la otra. La consecuencia práctica es la que
importa: **quien escribe un endpoint tiene que elegir a cuál le
pregunta**, así que no existe la forma de aceptar las dos identidades
sin darse cuenta.

**La única excepción al §4.11, y está delimitada.** La regla dice que el
sello sale del token y nunca del cuerpo. Un operador es exactamente lo
contrario, porque su trabajo es mirar el sello que le pidan. Eso no
debilita la regla: quien puede nombrar un sello ajeno se autentica
contra otra tabla, existe para eso, y cada vez que lo hace queda
escrito. Y la otra mitad está probada — **una caja que nombra un sello,
incluso el suyo, recibe un 403**. Aceptarlo «porque igual coincide»
dejaría escrita la forma de la escalada, esperando a que alguien algún
día se olvide de comparar.

**El operador reusa `/api/cuenta` en vez de tener el suyo.** La pregunta
es literalmente la misma —«¿cómo está este sello?»— y dos endpoints que
contestan lo mismo son dos que algún día van a contestar distinto. Es el
mismo criterio con el que se eliminó la exportación a CSV cuando el
informe ya decía lo mismo. Lo que cambia entre los dos casos es una
línea: de dónde sale el sello. Lo que viene después no sabe quién
preguntó, y eso es a propósito — si el cuerpo de la consulta dependiera
del rol, la pantalla del operador y la de la caja empezarían a divergir
sin que nadie lo decidiera.

**Una fila por VISITA, no por petición.** Es lo que hace que el registro
del §4.12 sirva. Un panel abierto en un teléfono se refresca solo; con
una fila por petición, mirar un sello media hora dejaría sesenta líneas
idénticas y el registro sería ilegible justo cuando alguien lo necesite.
Así que una visita nueva se anota solo si la última a ese sello es de
hace más de treinta minutos. Lo que queda es la lista de **ocasiones**,
que es la pregunta que un sello se hace de verdad —«¿entraron a mirar lo
mío, y cuándo?»— y no la lista de peticiones HTTP, que no se la hace
nadie. Por lo mismo, **la portada no cuenta como visita**: son nombres y
números, y anotar quince filas por pantallazo arruinaría la pregunta.

**Una página aparte, y no una pantalla más de la app.** Es la decisión
de la que cuelga todo 2b, y tiene dos motivos independientes; con
cualquiera de los dos alcanzaba.

El primero es el que se veía venir desde §4.9: abrir la app registra el
equipo que la abre. Mirar el panel desde el celular con la app de la
caja dejaría ese celular anotado como un equipo del sello — un notebook
fantasma en la lista que existe justamente para contar notebooks, con
un token de caja adentro que nadie va a acordarse de revocar.

El segundo es que son dos cosas con requisitos **opuestos**. La caja
tiene que funcionar sin señal, y por eso vive dentro de un service
worker cache-first. El panel no tiene nada que hacer sin señal: todo lo
que muestra vive del otro lado. Un modo offline ahí sería una pantalla
de datos viejos con cara de datos nuevos, que es exactamente lo que la
Fase 0 prohibió para `/api/*` por escrito.

De ahí que `sw.js` deje pasar `/panel/` como deja pasar `/api/*`. Sin
esa línea pasaban dos cosas —las dos se vieron, no son hipótesis—:
cache-first se guardaba el panel en el caché de la **caja**, con lo que
solo se podría actualizar apretando el botón de actualizar en otro
dispositivo; y sin señal el `catch` del final devuelve `index.html` a
cualquier navegación, así que pedir `/panel/` abriría el punto de
venta. No un error: una app equivocada.

Lo que sí se comparte es lo que no puede diferir: `css/tokens.css` (la
identidad), `js/red.js` (la única puerta a la red, con su perilla
`?red=`), `js/ui.js` (los formatos de plata y de tiempo) y
`js/equipo.js`. Lo que no se comparte, a propósito, es la base: el
panel no importa `db.js` ni `sesion.js` y no abre IndexedDB ni una vez.
Es el mismo origen que la app, así que *podría* — y justamente por eso
conviene decirlo en voz alta.

**Una sola pantalla, sin navegación.** El plan original decía «lista de
sellos → los eventos de un sello → un evento». Son tres niveles, y esto
se usa con una mano, parado, mientras toca una banda. Los sellos se
listan y cada uno se abre **en el lugar**: no hay rutas, no hay vuelta
atrás, y comparar dos sellos no cuesta salir de ninguno.

De paso encaja con el registro del §4.12 sin que haya que forzar nada:
abrir una tarjeta **es** entrar a ese sello, y eso —y no cargar la
lista— es lo que queda anotado.

**La portada no tiene semáforo, y es a propósito.**
`/api/operador-sellos` sabe cuántos equipos hay y cuándo latió el
último, pero no qué reportó ninguno. Pintar un punto de color con eso
obligaría a deducir el estado del silencio, que es el error que
`js/equipo.js` documenta: un notebook apagado desde el jueves está
perfecto, porque los eventos son los sábados. Así que en la portada van
hechos —cuántos equipos, cuántas operaciones, cuándo fue la última— y
el color aparece adentro, por equipo, donde el dato existe.

**El panel se refresca solo, y por eso las visitas se juntan.** Cada
minuto, y solo con la pestaña a la vista: uno en el bolsillo
consultando sin parar es batería y datos gastados en nada. Es lo que
hace que esto sirva *durante* un evento —se deja abierto y los números
se mueven— y es también lo que vuelve necesaria la ventana de treinta
minutos de `acceso_operador`: sin ella, media hora de mirada dejaría
treinta filas idénticas. La decisión de 2a se tomó sabiendo que esto
iba a existir.

**Escribe el operador, y no la caja.** Estuvo a punto de ser al revés,
y vale anotar por qué no. «El operador solo lee» es una promesa más
fácil de hacerle a un sello, y decidir cuál de sus notebooks queda
afuera parece asunto suyo y de nadie más.

Lo que la tira abajo es el caso para el que revocar existe (§4.8): el
equipo que se perdió. Si solo pudiera revocar una caja, habría que
hacerlo desde OTRA caja del mismo sello, y un sello con un solo
notebook —que es el caso normal— se quedaría sin ninguna forma
justamente cuando la necesita. La otra salida sería que el panel
aceptara la cuenta del sello, y eso vuelve al problema del §4.9:
entrar desde el teléfono registraría el teléfono como un equipo.

Así que escribe el operador. La contrapartida es la que sostiene el
§4.12: **cada nombre y cada baja escriben su fila**, con el equipo y
con el texto que quedó. La app de la caja sigue sin poder tocar ningún
equipo, ni el propio: su panel de Configuración los muestra y nada más.

**Las acciones no se coalescen; las visitas sí.** Es la misma tabla y
son dos cosas distintas. Una visita repetida es el panel refrescándose
solo, y juntarlas de a media hora es lo que hace legible el registro.
Una acción es deliberada, son pocas, y esconder la segunda dentro de la
ventana de la primera sería perder el dato por ahorrar una fila. Un log
que no distingue «miró» de «dio de baja el notebook» falla justo en el
momento en que hace falta.

De ahí también el `accion = 'VISITA'` en el `not exists` de
`cuenta.mjs`: sin ese filtro, una baja recién anotada taparía la
próxima visita — el registro perdería la mitad más inocente por haber
anotado bien la más grave.

**Un cambio que no cambia nada no escribe nada.** Mandar el mismo
nombre que ya estaba contesta 200 con `cambios: []` y no toca el
registro. Un 400 obligaría al panel a comparar antes de mandar, que es
trabajo que el servidor ya hizo; y anotar la fila igual llenaría el log
de líneas que no cuentan ningún hecho.

**La sesión del operador vence; la de una caja no.** La asimetría es
deliberada y las dos mitades salen del mismo razonamiento: qué pasa si
el token se pierde a mitad de camino. En una caja, caducar durante un
evento —que va de las 21:00 a las 03:00— deja a alguien sin poder cobrar
en el peor momento, y lo que se gana es cero: ese equipo es un notebook
que vive en una mochila. Acá es al revés: lo que se abre es el teléfono
de quien administra el servicio, y del otro lado están las ventas de
todos los sellos. Treinta días, que es la escala del uso real — se mira
el panel cuando hay un evento o cuando alguien avisa que algo se rompió.

### Fase 3 · El catálogo y los eventos bajan

**3a · El servidor aplica el log** — hecha. Todo servidor: la app no se
tocó, así que nada de esto puede impedir que una caja arranque.

- [x] `servidor/aplicar.mjs`: las operaciones dejan de ser un archivo y
      se materializan en `evento`, `venta`, `venta_item`, `movimiento` y
      el stock de `variante`, en orden de `seq` (§5.1).
- [x] `sql/07`: `operacion` gana `aplicada_en`, con un índice parcial
      sobre las que faltan — una cola que en régimen tiene cero filas.
- [x] `POST /api/operaciones` aplica **después** de haber contestado que
      sí, y un fallo al aplicar no puede tumbar la subida.
- [x] Un lote vacío pasa a servir de «drená lo que te quedó pendiente».
- [x] 15 comprobaciones nuevas en `probar-api.mjs` (118 en total).

**Entregable de 3a:** lo que se vende esta noche se ve esta noche del
otro lado —en «Los últimos eventos» y en el panel— y no solamente como un
contador de operaciones recibidas.

**3b · El catálogo sube y baja.** Hecha.

Hasta acá el catálogo **no subía por ningún camino**: lo único que
viajaba de un alta o un cambio de stock era la línea de bitácora, y solo
con un evento abierto (el flag `conRegistro` de `montarVistaProductos`).
Un producto cargado en la apertura no le llegaba al servidor.

- [x] Tres operaciones propias: `BANDA`, `PRODUCTO` y `VARIANTES`, sin
      `shiftId` —el catálogo es del sello, no de una tocata— y sin
      depender de que haya un evento abierto.
- [x] Se escriben en la MISMA transacción que el dato (§4.5), desde
      `bandas.js`, `productos.js` y `variantes.js`.
- [x] El stock viaja en **deltas** y las tallas nuevas con su valor
      entero: el insert por id ya es la compuerta que impide contarlas
      dos veces.
- [x] `servidor/aplicar.mjs` las materializa en `banda`, `producto` y
      `variante`, con esqueletos para que una operación que llega antes
      que su contenedor no trabe la cola.
- [x] `historial.js` drena la bandeja **antes** de mandar la foto del
      catálogo: al revés, el absoluto de la importación y el delta
      pendiente se sumarían.
- [x] 10 comprobaciones nuevas en `probar-api.mjs` (128 en total).
Y la bajada:

- [x] `GET /api/catalogo`: el catálogo del sello, traducido al modelo del
      cliente en la misma frontera donde la importación traduce al revés.
      Solo lo pide una **caja**; el operador mira números, no inventario.
- [x] Baja un **árbol completo o no baja**: un producto cuya banda
      todavía es un esqueleto —la fila con el nombre vacío que
      `aplicar.mjs` inserta para que la foreign key no trabe la cola— no
      viaja, porque del otro lado sería una banda sin nombre.
- [x] `js/catalogo-remoto.js` **funde, no reemplaza** (§4.24). Lo que hay
      acá y no está allá se queda: después de vaciar la bandeja, una fila
      local que el servidor no tiene es una que nunca subió, y borrarla
      sería perder stock real en silencio.
- [x] **No se baja con la bandeja sin vaciar.** El stock del servidor es
      la suma de los deltas que le llegaron; con operaciones sin subir,
      esa suma todavía no las incluye y bajarla pisaría una venta o una
      reposición que sí ocurrió. Se drena primero y, si quedó algo, no se
      baja nada y se dice por qué.
- [x] Lo que se escribe **no deja operación en la bandeja**: es la copia
      de una decisión ajena, no una decisión de este equipo. Si la
      dejara, cada bajada le devolvería al servidor lo que acaba de
      recibir.
- [x] Un choque de slug —dos equipos que crearon «Zarpa» cada uno por su
      lado— se salta esa fila y se explica, en vez de abortar la
      transacción entera contra el índice único de IndexedDB.
- [x] `envio.sincronizar()` deja de contestar `false` cuando ya hay una
      pasada en vuelo: devuelve **esa** pasada. Con el `false`, quien
      espera a que la bandeja quede vacía leía "no se pudo subir" cuando
      lo único que pasaba era que el reloj del motor había despertado
      medio segundo antes.
- [x] 11 comprobaciones nuevas en `probar-api.mjs` (139 en total).

**Entregable de 3b:** un producto cargado en un equipo aparece en el
otro. Un notebook nuevo inicia sesión, aprieta *Traer el catálogo del
sello* y queda con el inventario entero, con sus tallas, sus precios y su
stock.

**3c · Los eventos bajan.** Hecha.

Un segundo notebook llega a la mesa a mitad de la tocata, inicia sesión y
se une al evento que ya está en curso. Que abriera el suyo no es un
detalle estético: serían dos arqueos con dos efectivos iniciales, dos
informes, y un cierre que no cuadra en ninguno de los dos porque la mitad
de las ventas está en el otro.

- [x] `GET /api/eventos` devuelve el evento **abierto** y nada más. Uno
      cerrado es interesante por sus ventas, y esas no viajan: mandar la
      cáscara —su arqueo, su conteo, sin una venta adentro— sería peor
      que no mandarla.
- [x] Un **esqueleto** no se confunde con un evento abierto. La fila que
      `aplicar.mjs` crea cuando una venta llega antes que su apertura
      tiene `cerrado_en` en null igual que uno vivo; se distingue por
      `abierto_en`.
- [x] `sql/08`: `evento` gana `bandas_ocultas` y `productos_ocultos`.
      Sin eso la segunda caja mostraría el catálogo entero, con los
      productos que se quedaron en la casa.
- [x] `EVENTO_VISIBLES`: `turnos.sumarAlEvento` deja de ser la única
      escritura sin operación. Con dos cajas, lo que una suma a mitad de
      noche tiene que existir para la otra.
- [x] `js/eventos-remotos.js`: unirse es traer el catálogo primero y el
      evento después. Sin catálogo, el evento habla de variantes que este
      equipo no tiene y la caja aparece vacía.
- [x] No se une un equipo que ya tiene **su propio** evento abierto: dos
      abiertos en la misma base romperían `turnos.turnoAbierto()`, que
      devuelve el primero que encuentra.
- [x] Se vuelve a preguntar **después** de bajar el catálogo: en ese rato
      el evento pudo cerrarse desde la otra caja, y unirse a uno cerrado
      sería vender dentro de un arqueo que ya se hizo.
- [x] La tarjeta va **arriba** de «Abrir un evento» en la pantalla de
      Eventos: cuando aparece, la de abajo es justamente el error que
      viene a evitar.
- [x] 12 comprobaciones nuevas en `probar-api.mjs` (151 en total).

**Entregable de 3c:** un segundo equipo inicia sesión, aprieta *Unirse al
evento* y queda cobrando en la misma caja — con el mismo efectivo
inicial, la misma comisión, el mismo orden de bandas y sin los productos
que se quedaron en casa.

### Fase 4 · Dos cajas en el mismo evento

- Refresco cada ~30 s: bajar operaciones nuevas y aplicar deltas.
- Confirmación al vender sin stock (§4.16).
- Aviso de "sin señal hace rato" en la pantalla de venta.
- Cierre restringido: un equipo, y solo con todos al día.

**Entregable:** dos personas cobrando de la misma caja.

### Fase 5 · Pulido

- Revocar dispositivos desde el panel.
- El informe distingue qué equipo registró cada venta.
- Reabrir un evento con varios equipos.

---

## 7. Cómo se prueba

**Todas las llamadas de red pasan por un solo módulo de transporte.** No es una
decisión de testing: ahí viven los reintentos, los tiempos de espera y la espera
creciente, así que ese módulo hay que escribirlo igual. Simular una red mala es
tocarle una perilla al que ya existe.

**La perilla se activa por parámetro en la URL**, no por una combinación de
teclas ni por un botón:

```
?red=off           sin conexión
?red=lenta         cada petición tarda varios segundos
?red=intermitente  falla una de cada tres
?red=corta         falla a mitad de la subida
```

**Por qué la URL y no una tecla escondida.** Porque **no sobrevive a una
recarga**. Una tecla se puede quedar activada sin que nadie se entere; un
parámetro se muere solo al recargar. No hay forma de llegar a un evento con el
modo de prueba encendido, y no hay nada nuevo en pantalla que leer cincuenta
veces.

`?red=corta` es el más importante de los cuatro: es el que prueba de verdad la
idempotencia (§5.1), o sea que reintentar una subida cortada a la mitad no
duplique nada.

Para lo que es del sistema operativo —cortarle el wifi a la máquina, cerrar la
tapa, matar el navegador— siguen sirviendo DevTools y desenchufar el router.

Y dos perfiles de Chrome en la misma máquina alcanzan para simular dos equipos:
son dos orígenes con la misma URL pero almacenamiento separado, que es
exactamente la relación que tienen dos dispositivos.

---

## 8. Descartadas

Con el motivo, para no volver sobre ellas.

| Propuesta | Por qué no |
|---|---|
| **Sincronización directa entre dispositivos** (WebRTC / red local) | Semanas de trabajo para cubrir el 10% sin señal. Con 80% de conexión, el servidor alcanza. |
| **Meter el servidor dentro de `pagina_merch`** | Ese proyecto no existe hosteado y queda fuera de la caja. Sin inventario compartido tampoco había nada que ganar. |
| **Un mismo inventario para la caja y una tienda** | Ataría el modo offline de la caja a un negocio que vende mientras estás sin señal. |
| **Websockets / stock en vivo al segundo** | Más infraestructura y más cosas que se caen, para ganar treinta segundos en una mesa donde las dos personas se ven las manos. |
| **Código de emparejamiento de 6 dígitos** | Se prefirió el login clásico. El token por dispositivo conserva lo importante: no vence a mitad de evento y se revoca solo. |
| **Bloquear la venta por falta de stock con varios equipos** | El número de la app deja de ser la verdad cuando hay dos cajas sobre la misma pila. Ver §4.16. |
| **Permisos distintos por equipo** (uno que solo cobra, otro que además cierra) | Se quedó sin caso de uso. Entre §4.17 (anula quien cobró), §4.18 (el cierre avisa en vez de bloquear) y §4.15 (cualquiera abre o se une), no queda ninguna acción que un equipo deba tener y otro no. |
| **Maquinaria para resolver un producto borrado que otro estaba vendiendo** | Es raro —la señal es del lugar, no del equipo (§2)— y cuando pasa, las dos personas están en la misma mesa. La regla alcanza: de facto ocurrió, la venta vale (§4.20). |
| **Un interruptor de modo sin conexión en pantalla** | Se resuelve con un parámetro en la URL que muere al recargar (§7). No hay nada que leer en pantalla ni forma de dejarlo prendido. |

---

## 9. Consecuencias sobre lo que ya está escrito

Cosas que este documento cambia y que van a sorprender si no se anotan.

**Pendientes**

- **`registrarVenta` deja de lanzar error por stock insuficiente** y pasa a
  devolver algo que la pantalla pueda convertir en una confirmación (§4.16).
- **`cerrarTurno` gana una condición previa**: todos los equipos al día
  (§4.18).
- **`db.reemplazarTodo` cambia de significado** (§4.22).
- **`ajustes.leerUltimaComision` vive en `config`, que no sincroniza.** Cada
  equipo recuerda su propia "última comisión usada", así que el mismo evento
  puede llegar precargado con un número distinto según desde dónde se abra. Con
  §4.19 ya construido esto importa más que antes: el valor precargado es el que
  queda. Falta decidir si pasa a sincronizar (pregunta 6 del §10).

**Ya aplicadas**

- **`operacion` ya no es un archivo.** Desde `sql/07` lleva `aplicada_en`
  y el log se materializa (§5.1, `servidor/aplicar.mjs`). La
  consecuencia visible es que `GET /api/cuenta` y el panel muestran el
  evento **en curso**, no solo los que trajo la importación del
  historial. Las filas viejas quedan en null —pendientes, que es lo que
  son— y se drenan con la próxima subida.
- **`acceso_operador` ya no es solo «visitas».** Desde `sql/06` guarda
  también lo que el operador cambia (`accion`, `dispositivo_id`,
  `detalle`). Las filas viejas quedan como `VISITA`, que es lo que
  eran.
- **`dispositivo.nombre` por fin lo escribe alguien.** El campo existía
  desde `sql/01` y `sesion.mjs` ya lo protegía con un `coalesce` para
  que un login no lo pisara; `latido.mjs` ni lo manda. Los dos
  comentarios decían «lo pone una persona (§4.25)» y hasta la Fase 2c
  no había ninguna forma de que una persona lo pusiera.

- **El sitio publicado ya no es solo la app.** `publicar/` lleva además
  `panel/`, que es una página aparte y no una pantalla de la caja (Fase
  2b). `publicar.py` la copia; el precache de `sw.js` **no** la incluye,
  y el handler de `fetch` la deja pasar igual que a `/api/*`.
- **`hace()` y `version()` se mudaron de `js/cuenta.js` a `js/ui.js`.**
  `cuenta.js` importa `sesion.js` y con él toda la cadena hasta
  IndexedDB, y el panel del operador no puede tocar nada de eso. En
  `ui.js`, que no importa nada, los usan los dos.
- **El estado de un equipo se decide en `js/equipo.js`.** Antes vivía
  dentro de `filaEquipo` en `js/vista-datos.js`. Lo miran dos pantallas
  —el panel de Configuración y el del operador— y lo que no puede
  diferir entre ellas es qué significa cada color.

- **La `DB_VERSION` 4 se la quedó la `outbox`.** Se la disputaban dos cambios,
  y ganó el que llegó primero: C6 (movimientos de efectivo, en
  `LISTA-DE-CAMBIOS.md`) pasa a ser la **5**. No cuesta nada — las migraciones
  son un `switch` sin `break` y se recorren en orden— pero está anotado porque
  C6 dice "4" en su texto.
- **La bitácora dejó de escribirse línea por línea.** `movimientos.registrar`
  recibía una línea y abría su propia transacción; un "Guardar" que producía
  tres movimientos eran tres transacciones sueltas, y un fallo en la tercera
  dejaba las dos primeras escritas: media bitácora de un cambio que se aplicó
  entero. Ahora recibe el lote de un acto del usuario y lo escribe con sus
  operaciones de una vez. Era el mismo problema que `db.escribirLote` ya había
  resuelto para el catálogo; la bitácora lo tenía igual y nadie lo había visto.
- **`db.guardarVenta` tiene un cuarto argumento**, las operaciones que van a la
  bandeja. Entran en la misma transacción, por §4.5.
- **`sw.js` dejó de ser cache-first para todo**: `/api/*` es network-only
  (Fase 0). Es la única excepción, y está comentada en el archivo.
- **`config` ganó las dos claves de este equipo** (`deviceId` en
  `js/dispositivo.js`, el token en `js/sesion.js`), y sigue sin entrar al
  respaldo — que es exactamente lo que corresponde: restaurar un `.json` en
  otra máquina la convertiría en un clon con el mismo token, o sea en dos
  equipos que el servidor no puede distinguir.
- **La app tiene una puerta, y el router una vista más.** `CLAUDE.md` describía
  seis pantallas colgando de tres fases; ahora hay una séptima que no es una
  fase sino la condición para que haya alguna (§4.9). Se nota en tres lugares:
  el arranque de `js/app.js` decide por dónde se entra, el engranaje de
  Configuración no está mientras no haya sesión, y el formulario de login que
  vivía en `vista-datos.js` **se eliminó** — no quedó inalcanzable, se fue.
- **`DEPLOY.md` describe ocho endpoints y dos clases de cuenta.** `hash-clave.mjs`
  pregunta primero cuál de las dos, y el aviso de qué puede ver un operador va
  antes de crearla, no después (§4.12).
- **`DEPLOY.md` ganó su advertencia**: «La única versión que puede dejar una
  caja sin arrancar», con la regla que sale de §4.9 y que es de calendario y no
  de código — un equipo se estrena con señal, y no el día del evento.
- **La comisión de tarjeta cambió de momento** (§4.19). `abrirTurno` recibe
  `cardFeePct`, el formulario de apertura ganó un tercer campo, `cerrarTurno`
  dejó de fotografiarla y el bloque del detalle del evento pasó a decir
  *Corregir*. Arrastró dos reescrituras: el párrafo de `CLAUDE.md` que decía lo
  contrario, y C5 en `LISTA-DE-CAMBIOS.md`, anotado como **superado en parte**
  —lo que C5 decidió sigue en pie (la comisión vive en el evento, `config`
  guarda lo último usado); lo que cambió es *cuándo* se escribe, porque su
  argumento central ("el porcentaje real siempre se sabe después") resultó
  falso.

---

## 10. Preguntas abiertas

**Decididas con deuda anotada**

1. **La marca queda como está, por ahora.** La app se llama "Caja Doblecara",
   el encabezado lleva el lockup del colectivo, los iconos de la PWA salen de
   ese logo y el informe firma con esa marca. Los primeros sellos son conocidos
   y no les molesta; se resuelve cuando deje de ser aceptable.
   - **Lo que cuesta postergarlo:** el día que haya que cambiarlo se tocan
     `index.html`, `manifest.webmanifest`, `icons/`, `js/informe.js` y el
     nombre del producto entero.
   - **El seguro barato mientras tanto:** no esparcir más la marca de la que ya
     hay. Cada lugar nuevo que la nombre es uno más para editar después.

**Sin decidir**

2. **¿Cómo entra un sello nuevo?** Hoy la respuesta es "el operador crea la
   cuenta a mano" (§4.7). Con tres sellos alcanza; con quince deja de alcanzar.
3. **Contraseña olvidada.** Sin servidor de correo, la única salida es que el
   operador la resetee a mano. Con un sello es razonable; con varios es un
   teléfono que suena.
4. **Llevarse la copia del servidor.** §4.14 decidió que al irse la cuenta se
   desactiva y los datos quedan. Lo que no existe es un botón para que el sello
   descargue su copia del servidor — del lado del dispositivo el respaldo
   `.json` ya lo resuelve.
5. ¿Hace falta un botón **"subir ahora"** manual, además del automático? El
   gesto de "antes de cerrar el notebook me aseguro de que subió todo".
6. **`ajustes.leerUltimaComision` no sincroniza** (vive en `config`). Con §4.19
   el valor precargado pasa a ser el que queda, así que cada equipo podría
   abrir el evento con un porcentaje distinto. ¿Ese valor pasa a sincronizar?
7. **¿Alcanza el límite de intentos?** Frena la fuerza bruta y la
   amplificación (cada intento le cuesta al servidor 200 ms y a quien
   prueba un HTTP), pero **no es una defensa contra un DDoS**: una
   inundación de tráfico la para el borde de Netlify mucho antes de que
   una petición llegue a una función, y la tabla `intento_login` sería
   una víctima más. Si algún día hace falta más que esto, lo que se mira
   es la protección del borde, no más SQL.
8. ~~**Un `Movement` no dice a qué variante corresponde.**~~ **Resuelta en
   la Fase 3b, y al revés de como estaba planteada.** La pregunta era cómo
   aplicarle un movimiento de stock a una variante si el movimiento no
   lleva su id: agregarle los ids (y convivir con los viejos que no los
   tienen) o resolverla por nombre y talla del lado del servidor, que es
   exactamente la clase de cosa que los snapshots existen para no tener
   que hacer.

   No hace falta ninguna de las dos, porque **un movimiento no se aplica
   a nada**. Son dos preguntas distintas y ahora tienen dos respuestas
   distintas: la bitácora contesta POR QUÉ cambió algo y es un texto para
   leer; las operaciones `BANDA`, `PRODUCTO` y `VARIANTES` contestan QUÉ
   cambió y son las que el servidor materializa. El `Movement` se queda
   con sus snapshots y sin ids, que es lo que lo hace legible cuando el
   producto ya no existe.

   Lo que sí hizo falta fue que las operaciones de catálogo existan
   aunque no haya evento abierto — el agujero que la bitácora nunca pudo
   tapar, porque un `Movement` solo se escribe con un evento en curso.

9. **Una talla vaciada en otro equipo no desaparece acá.** Lo dejó la
   Fase 3b y es la contracara de que la fusión no borre nunca
   (`js/catalogo-remoto.js`): el servidor borró esa variante, así que no
   viene en la respuesta, y "no viene" es indistinguible de "nunca la
   tuve". Vuelve a aparecer con su stock y hay que vaciarla de nuevo.
   - **Por qué se aceptó igual:** la alternativa es borrar lo local que
     el servidor no tiene, y ahí un equipo que todavía no subió su
     historial perdería su catálogo entero. Perder stock en silencio es
     lo único que esta app no puede hacer; una talla de más se ve y se
     arregla en un click.
   - **Y es angosto:** archivar un producto o una banda **sí** se
     propaga, porque `active` es un campo y no una ausencia — y archivar
     es la forma normal de sacar algo del catálogo desde que no se borra
     nada.
   - **Cómo se cerraría:** una lápida del lado del servidor (una fila que
     dice "esta variante se borró y cuándo"), que es trabajo de la Fase
     4, cuando dos cajas comparten un evento y la diferencia empieza a
     costar plata.
