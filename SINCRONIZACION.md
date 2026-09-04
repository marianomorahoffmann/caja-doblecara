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
| Fase 2 · El panel del operador | **hecha** (2a, 2b, 2c) y publicada, con `sql/05` y `sql/06` corridos |
| Fase 3 · El catálogo y los eventos bajan | **hecha** (3a, 3b, 3c) y **publicada**, con `sql/07` y `sql/08` corridos |
| Fase 4a · Nada se borra | **hecha**, SIN PUBLICAR — llegó un día tarde, ver abajo |
| §10 pregunta 10 · El conteo del cierre sube | **hecha**, SIN PUBLICAR — apareció auditando el código contra este documento |
| **Fase 4 · La cuenta es la dueña** (4b a 4f) | **hecha**, SIN PUBLICAR — es el §11 |
| **Fase 5 · Dos cajas en el mismo evento** (5a a 5g) | **hecha** y publicada, sin SQL |
| Traer un evento de la cuenta, y archivar eventos | **hecho**, SIN PUBLICAR — **⚠️ trae `sql/09`** |
| Fase 6 · Pulido | sin empezar |

> **⚠️ `sql/09` ESTÁ SIN CORRER.** `sql/01` a `sql/08` están en
> producción; el 09 —`evento.activo`, para archivar eventos— hay que
> correrlo **antes** de publicar el código que lo usa, en las dos ramas.
> Sin la columna, la operación `EVENTO_ARCHIVADO` hace rebotar su
> sentencia, y como el log se aplica en orden eso traba la cola del
> sello entero (§5.1). Es exactamente la clase de orden que costó caro
> con la `4a`.
>
> Hasta la Fase 5 no había hecho falta ninguno, y no era suerte:
> `operacion` tiene el `seq`, el `device_id` y el índice por
> `(sello_id, seq)` desde `sql/01`, escritos para esto.

> ### ⚠️ La 4a llegó un día tarde, y conviene saber qué pasó
>
> Estaba escrito que el fin del borrado de tallas tenía que viajar **en**
> la publicación de la Fase 3, porque el día que se corriera `sql/07` la
> cola entera de producción se iba a drenar de una sentada. Se publicó la
> Fase 3 sin la 4a y se corrió `sql/07`, así que ese drenaje **ejecutó
> todos los borrados de tallas que estaban esperando**.
>
> **No es grave y no hay nada que migrar**, pero deja una consecuencia
> concreta: las tallas que se vaciaron antes de todo esto ya no están en
> el servidor. La próxima bajada del catálogo va a resucitarlas con el
> stock que tenían, **una vez** — se vacían de nuevo (ahora sí quedan en
> cero) y no vuelve a pasar. Es exactamente el coletazo que el §10,
> pregunta 9, dejó anotado; lo que cambió es que pasó de hipotético a
> seguro.

> ## ⚠️ LEER EL §11 ANTES QUE NADA
>
> El modelo cambió: **la cuenta pasa a ser dueña de los datos, y el
> equipo pasa a ser una réplica.** Son **cinco** decisiones invertidas,
> listadas en el §11.2 — no todo el §4, aunque el cambio de tono se note
> en todo. Nada de lo construido hasta la Fase 3 se tira, pero **esas
> cinco hay que leerlas con el §11 al lado**, porque quedaron al revés.
>
> Lo que el §11 **no** toca: la condición del §1. Nada en el camino de
> cobrar puede necesitar señal.

**Cómo leerlo.** El §4 son las decisiones y el porqué de cada una; es lo que hay
que consultar cuando algo del código no se entienda. El §6 es el orden en que se
construye. Los §§7 a 10 son las consecuencias: cómo se prueba, qué se descartó,
qué archivos ya escritos quedan desactualizados y qué falta decidir. El
**§11 es el giro a la cuenta**, acordado después de terminar la Fase 3, y
manda sobre las cinco decisiones que enumera — no sobre el §1, que sigue
arriba de todo.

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

> **La mala señal no arruina un evento.** Sin señal se vende, se cobra, se
> cierra y se imprime igual, y lo que se hizo sube solo cuando la señal vuelve.
> No se puede perder un registro por una mala conexión.

La regla concreta que sale de ahí, y que es la que se puede probar: **nada en
el camino de cobrar puede necesitar señal.** Se abre la app con `?red=off`
(§7), se cobra, se cierra y se imprime el informe. Eso tiene que pasar siempre.

**Pero funcionar sin señal es la tolerancia, no el objetivo.** El objetivo es
que **todos los eventos terminen en la cuenta**. Un evento que terminó y no
subió no es un evento que salió bien: es una deuda, y la app tiene que decirlo
en vez de dejarla callada en un contador del panel de Configuración.

> **Esto se escribió al revés hasta el §11**, y conviene saberlo porque explica
> el tono de todo lo que sigue. La condición decía *"la app sigue funcionando
> offline"*, y agregaba que todo lo demás estaba subordinado a esa frase. Era
> un proyecto offline con sincronización encima. Ahora es al revés (§11.1), y
> lo que sobrevive intacto de aquella postura es el recuadro de arriba: no
> porque el modo offline sea sagrado, sino porque una tocata en un sótano es
> un miércoles cualquiera.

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

Desde el §11 hay una cuarta, y no está en esta lista porque es más nueva que
ella: **11.3.a**, la réplica obedece — cuando los datos difieren, gana el
servidor. Cinco acuerdos de acá abajo quedaron invertidos por ella y están
enumerados en el §11.2; cada uno lleva la nota en su lugar.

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
**un login por equipo** en vez de restaurar el `.json` a mano en cada
dispositivo. Es el momento más barato que va a existir.

> **Pero «se rehidrata solo» todavía no es cierto, y conviene saber cuánto.**
> Lo que baja hoy es el **catálogo** (Fase 3b) y el **evento abierto** (3c).
> Los eventos pasados **no bajan por ningún camino**: suben con el historial
> y se quedan allá. Así que un equipo que cruza al dominio nuevo arranca
> pudiendo vender —que es lo que importa— pero **sin su historia**, salvo que
> alguien restaure el `.json`.
>
> La Fase 4 mejora la mitad visible: la pantalla principal lista los eventos
> de la cuenta, así que la historia se **ve**. Abrir uno y leer sus ventas
> sigue necesitando que ese evento esté en este equipo. Si el día de la
> mudanza eso resulta caro, lo que falta es un endpoint que baje eventos
> cerrados — y no está en ninguna fase, a propósito: hasta ahora nadie lo
> necesitó.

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
al activarse — la omisión es deliberada y está comentada ahí (el único
`skipWaiting` del archivo es el del botón "Actualizar"). Una versión nueva se queda esperando hasta que
alguien apriete "Actualizar", así que la app **nunca se actualiza sola a mitad
de un evento**. El riesgo no es una actualización sorpresa: es que alguien
apriete el botón en mal momento.

#### 4.10 El login nunca bloquea la venta de un equipo que ya entró

Token vencido, servidor caído, sin señal, lo que sea: **un equipo que alguna
vez inició sesión cobra igual y encola**. El token queda guardado y de ahí en
adelante el equipo funciona offline para siempre.

**El límite está en la primera vez.** Un equipo nuevo necesita señal una vez,
igual que para unirse a un evento (§4.15). Después, nunca más.

**Y este acuerdo es la forma operativa de la condición del §1.** «Nada en el
camino de cobrar puede necesitar señal» empieza acá: si la puerta consultara
al servidor, todo lo que hay detrás heredaría esa dependencia. Por eso
`sesion.hayToken()` lee IndexedDB y no toca la red, y por eso el §11 no lo
tocó — es lo primero que habría que romper para volver la app dependiente de
la conexión, y es justamente lo que no se hace.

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

> **El §11 sube la apuesta de este acuerdo, y de paso explica por qué la
> réplica se queda.** Con la cuenta como dueña de los datos, «la cuenta se
> desactiva» pasa a significar bastante más que antes. Lo que impide que eso
> sea un rehén es exactamente la decisión 11.3.a: el equipo guarda una
> **réplica completa**, indefinidamente. Un sello que se va conserva su
> catálogo, sus eventos y sus ventas en su propio notebook, y el `.json` los
> saca. La réplica no está ahí sólo para vender sin señal — también es lo
> que hace que este acuerdo se pueda cumplir sin pedirle permiso a nadie.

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

**El §11 no lo toca, y conviene decirlo porque se puede leer al revés.** Que
la réplica obedezca al servidor (11.3.a) **no** significa que el stock del
servidor pueda negarse a cobrar. La jerarquía tiene tres escalones y el orden
importa: manda **la pila que la persona tiene delante**, después el servidor,
después este equipo. El servidor gana sobre la réplica cuando los dos
recuerdan un número distinto; ninguno de los dos le gana a la mercadería que
está sobre la mesa. Un acuerdo que autorizara a rechazar una venta porque el
servidor dice cero sería este mismo acuerdo, dado vuelta.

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
evento cerrado — el detalle de un evento pasado monta
`piezas-evento.crearListaVentas` **sin** `alAnular`, y eso la deja en solo
lectura (`js/vista-eventos.js`). La plata se devuelve a mano y el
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

**Si un equipo archiva un producto y el otro lo estaba vendiendo, la venta
vale y el stock se descuenta igual.** No hay nada que arbitrar: archivar es
escribir `active` en false, así que la variante sigue existiendo con su stock
y el delta de la venta se aplica sobre ella como sobre cualquier otra. Los dos
hechos son ciertos, y son compatibles.

> **Este acuerdo se simplificó solo cuando dejó de existir el borrado
> (§11.3.b), y vale mostrar de dónde viene.** Decía que el descuento de stock
> *se descartaba*, porque un producto borrado no tiene stock donde restar, y
> que los dos hechos se leían juntos en la bitácora. Todo eso era necesario
> mientras algo podía desaparecer del catálogo. Con la baja lógica no hay caso
> raro que resolver: la fila está, el delta suma, y el único cambio es un
> campo. Tres párrafos que se volvieron una frase.

Lo que sí se conserva es la red de abajo: la venta sobrevive sola gracias a los
snapshots, y el código tolera que la variante no esté (`ventas.anularVenta`:
si no existe, "no hay dónde devolver", y la anulación igual procede). Eso
cubre los datos viejos, de cuando el borrado existía.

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

> **Dos frases de acá se invirtieron en el §11.3.e: «sube todo» y «una sola
> vez por equipo».** La carga pasa a ser **por evento**, desde la pantalla
> principal, con lo local etiquetado LOCAL y un botón por fila. El motivo es
> el del §1: si el objetivo es que todos los eventos terminen en la cuenta,
> subirlos tiene que ser algo que se pueda hacer de a uno y cuando se
> quiera, no un rito de estreno que ocurre una vez y no vuelve.
>
> **Lo que sigue en pie es todo lo demás**, y es la mayor parte: sigue
> siendo una importación en bloque y no un log de operaciones (un evento
> cerrado es inmutable); sigue teniendo su endpoint aparte; los eventos los
> importa cada equipo y el catálogo lo decide el servidor; y sigue yendo con
> confirmación. Del lado del servidor no cambia nada — `importacion` ya
> acumula con un upsert que suma, así que varias subidas chicas le dan lo
> mismo que una grande.
>
> **Y `historial.js` pasa a ser transitorio** (§11.2): existe para rescatar
> lo que se hizo antes de que hubiera cuenta. Desde que hay cuenta, un
> evento sube solo por la bandeja de salida.

#### 4.22 Restaurar un `.json` significa "este equipo está roto"

Sobre una base ya sincronizada, `db.reemplazarTodo` es peligroso: o pisa lo
local con algo viejo, o —peor— empuja algo viejo al servidor.

Queda reservado a reconstruir un equipo desde cero. Nunca es una forma de
subir datos.

> **Con la cuenta como dueña esto se vuelve más simple, no más complicado.**
> Restaurar es rehacer la réplica, y una réplica se corrige sola: se restaura,
> se drena lo que haya quedado en la bandeja y se baja el catálogo, que gana
> (11.3.a). Lo que pisó de más se arregla en la primera bajada.
>
> Lo que **no** se arregla solo es lo que un `.json` puede arrastrar y el
> servidor no puede corregir: operaciones viejas en la bandeja (por eso la
> `outbox` no entra al respaldo, Fase 1a) y —desde 4b— eventos estampados con
> **otro sello**. Restaurar en una máquina que está en otra cuenta es el mismo
> caso que cambiar de cuenta, y se resuelve en el mismo lugar.

#### 4.23 El respaldo automático a carpeta sobrevive

Sin discusión. Es la red que funciona cuando el servidor no.

**Lo que cambió con el §11 es su rango, no su existencia.** Era *la* red de
seguridad; pasa a ser la segunda, detrás de la cuenta. Eso no lo debilita: lo
vuelve más honesto. Una copia que vive en una carpeta de ese notebook es
justamente la que sigue estando cuando el problema es la cuenta —suspendida,
desactivada (§4.14) o sencillamente caída—, y una red de seguridad que depende
de aquello contra lo que protege no es una red.

#### 4.24 Un servidor muerto es una degradación, no un desastre

Si el servidor desaparece —la base gratuita suspendida por inactividad después
de dos meses sin eventos es el escenario más probable de todos— la app **se
comporta exactamente como hoy**: vende, cierra, imprime el informe y respalda a
la carpeta. Se pierde la sincronización, nunca el evento.

**Esto no es una propiedad accidental: es un requisito que se prueba a
propósito.** La consecuencia concreta es que la Fase 3 no puede significar que
el catálogo *deje* de vivir en el dispositivo. El servidor es donde los
equipos se ponen de acuerdo, no donde están los datos.

> **La segunda frase se invirtió en el §11.2, y la primera no.** La cuenta
> pasó a ser la dueña de los datos y el equipo a guardar una réplica. Lo que
> sigue en pie es todo lo demás de este acuerdo: con el servidor caído se
> vende, se cierra, se imprime y se respalda, y eso se prueba a propósito.
>
> Lo que cambia es que **la degradación ahora vence**. Aguantar sin servidor
> durante el evento es el diseño funcionando; seguir sin servidor una semana
> después es una deuda, porque el objetivo pasó a ser que todos los eventos
> terminen en la cuenta (§1). Antes esto no tenía continuación: un evento que
> nunca subía era un evento que había salido bien. Ahora la app tiene que
> decir que falta, y para eso está la etiqueta **LOCAL** del §11.3.e.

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

> **Este acuerdo fue la primera grieta del modelo viejo, meses antes del
> §11.** Está escrito arriba, en el §1: el punto 1 arrancó siendo *"que las
> apps y las sesiones se reporten al servidor"* —un monitor de
> instalaciones— y al desarmarlo apareció que lo que se quería mirar no era
> el dispositivo sino **la cuenta**. Ahí el dispositivo pasó a ser plomería.
> El §11 no hace más que llevar esa misma inversión desde lo que se *mira*
> hasta dónde *viven* los datos. Vale saberlo: el giro no vino de afuera,
> estaba adentro y tardó en llegar hasta el fondo.

---

## 5. El modelo del servidor

### 5.1 El log

La pieza central es una sola tabla:

```
operacion
  id          uuid        -- el que generó el cliente
  sello_id    uuid
  evento_id   uuid null   -- shiftId
  device_id   uuid
  tipo        text        -- VENTA | ANULACION | VARIANTES | EVENTO_ABIERTO | ...
  payload     jsonb
  creada_en   timestamptz -- reloj del dispositivo
  seq         bigserial   -- orden del SERVIDOR
  aplicada_en timestamptz -- null = todavía no se materializó (sql/07)
```

> La lista de tipos no se repite acá: vive en `js/tipos-de-operacion.js`,
> que cargan el navegador y el endpoint. Una lista copiada en un
> comentario es una que algún día va a mentir — y este boceto ya lo hizo
> dos veces, con un `cuenta_id` que en el esquema se llama `sello_id` y
> con tipos (`STOCK_DELTA`, `PRECIO`) que se pensaron y no existieron.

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
| **Un 400 traba la cola y lo dice; no descarta nada** | Significa que este equipo mandó algo que el servidor no acepta: un error nuestro, que no se arregla esperando. Descartar la operación sería perder una venta en silencio. Se deja trabada, el contador no baja y el panel explica por qué — un problema visible es mejor que un dato perdido. **Lo que el §11.3.a agrega es que trabada no puede ser el final**: una cola que no avanza es una verdad paralela viviendo en un notebook. Tiene que subir o descartarse con autoridad del servidor, y mientras tanto verse |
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

### Fase 4 · La cuenta es la dueña

El giro del §11, convertido en trabajo. Va **antes** que dos cajas en el
mismo evento, y no por tamaño: mientras la pantalla principal siga
mostrando lo que hay en este notebook, un evento que no subió no se ve en
ningún lado, y esa es la deuda que el §1 ahora nombra como el problema
central. Dos cajas cobrando a la vez sobre esa base sería construir el
piso de arriba sin el de abajo.

> **La fase está TERMINADA y probada (160/160 en `probar-api.mjs`), y
> SIN PUBLICAR.** No trae SQL nuevo: `sql/01` a `sql/08` siguen siendo
> todo lo que hay que correr, y ya están corridos. Lo que falta publicar
> es el sitio, y arrastra tres cosas de antes que tampoco salieron —la
> `4a`, el ajuste del conteo del cierre (§10, pregunta 10) y esto—.
> Cada día que la caja escribe contra un servidor que no las tiene es un
> día más de deriva.
>
> **Lo que hay que saber para leer lo que sigue.** La `4a` se hizo
> después de publicar la Fase 3 en vez de adentro (ver el encabezado):
> era la única tarea con una ventana que se cierra, y se cerró. La
> consecuencia está medida y anotada, y no bloquea nada.

**4a · Nada se borra. HECHA, sin publicar.** La decisión 11.3.c, que
hasta acá no se cumplía: vaciar una talla la borraba acá **y** en el
servidor. Ya no se borra ninguna.

- `js/variantes.js` dejó de calcular `eliminar`. Una casilla que se
  vacía sobre una talla existente es un delta hacia cero, y la fila
  sobrevive con `stock: 0`. Una talla que ya estaba en cero no genera
  nada: un delta de cero no cuenta ningún hecho.
- `js/operaciones.js`: `bajas` salió del payload de `VARIANTES`.
- `servidor/aplicar.mjs` perdió su `delete from variante`, y **las
  `bajas` que lleguen se ignoran en vez de rechazarse**: los notebooks se
  actualizan a mano (`sw.js` no llama a `skipWaiting`), así que va a
  seguir recibiéndolas de cajas viejas por semanas, y un rechazo trabaría
  la cola de esos equipos (§5.1).
- El `openingStock` y el conteo del cierre dejan afuera las tallas en
  cero (`js/turnos.js`, `js/vista-cierre.js`) — la mitad de la decisión
  que se ve en pantalla. Sin eso, cada producto arrastraría a cada noche
  un renglón muerto por cada talla que alguna vez tuvo.
  - **Y el conteo mira tres cosas, no una**, en `vista-cierre.soloEnJuego`:
    tiene unidades ahora, o se trajo (está en el `openingStock`), o se
    vendió esta noche. La tercera es la que salva lo que se creó o se
    sumó con el evento ya abierto y se vendió entero: no está en la foto
    de la apertura y quedó en cero, y aun así estuvo en la mesa. Sin
    ella, un faltante suyo sería invisible.
- `js/vista-productos.js` conserva la regla de «no se colapsa nunca
  sobre tallas cargadas». La decisión 11.3.c decía que sin borrado podía
  aflojarse, y no: lo que estaba en juego no era la fila sino el stock.
  Colapsar la grilla sobre unas tallas con unidades adentro las vaciaría
  igual, y las unidades se irían a cero por haber tocado un icono.
- 152 comprobaciones en `probar-api.mjs`, 0 mal contra dev. La que
  afirmaba que una talla vaciada dejaba de existir ahora afirma lo
  contrario, y al lado hay una nueva: una `bajas` de una caja vieja se
  ignora y **no** traba la cola.

**Tenía que ir con la publicación de la Fase 3, y fue un día después.**
El razonamiento era éste: hasta que `sql/07` no se corriera, en
producción estaban **todas** las operaciones sin aplicar, y el día que se
corriera se iban a drenar de una sentada. Con el aplicador nuevo, ese
drenaje se llevaba puestos los borrados sin borrar nada y la transición
salía gratis. En el orden inverso, ejecutaba los borrados viejos de
golpe.

Pasó lo segundo. **Lo que costó, medido:** las tallas que se vaciaron
antes de esto ya no están en el servidor, así que la próxima bajada del
catálogo las va a resucitar con el stock que tenían (§10, pregunta 9).
Se vacían de nuevo —ahora sí quedan en cero— y no vuelve a pasar. No hay
nada que migrar y no queda ninguna operación trabada: los borrados se
aplicaron y la cola siguió.

**Lo que se aprende, para la próxima.** Una tarea con ventana no se
anota en el roadmap: se hace antes de tocar el botón de publicar. La
ventana de la 4a estuvo escrita en tres lugares de este documento y aun
así se cerró — porque publicar y construir son dos gestos distintos, y
el que se acuerda del documento es el segundo.

**4b · El evento sabe de quién es. HECHA.** El estampado de sello del
§11.3.e, que es lo que le da dientes a «una vez cargados pertenecen
única y exclusivamente a esa cuenta». Sin esto, cargar un evento desde
la pantalla nueva sería una promesa escrita en un cartel.

- `Shift.selloId`, escrito al nacer (`turnos.abrirTurno`), al unirse a
  un evento del sello (`eventos-remotos.unirse`) y al cargar a la cuenta
  uno que no lo tenía (`historial.subirEvento`). Es un campo más de un
  almacén que ya existe: **no hubo migración de `DB_VERSION`**.
- **Null se lee como «de quien esté entrando ahora».** Es lo que tienen
  los eventos anteriores a este cambio, y es la verdad de la época en
  que este equipo no pertenecía a nadie.
- **Nunca viaja al servidor.** Allá el sello sale del token y de ningún
  otro lado (§4.11); mandarlo en el cuerpo sería dejar escrita la forma
  de la escalada. Acá sirve para lo contrario: para que este equipo se
  niegue a subir lo que no es suyo.

**Y las dos preguntas que el §11.7.2 dejó abiertas, contestadas.**

- **La bandeja sin vaciar al cambiar de cuenta: no hace falta código, y
  la razón es mejor que el código.** El caso no se puede provocar,
  porque `sesion.mjs` ya lo rechaza: un equipo cuyo `deviceId` está
  registrado bajo un sello y pide token para otro recibe un **409**. Esa
  guarda existía desde la Fase 1, para poder decir qué pasaba en vez de
  que un upsert silencioso no hiciera nada, y resulta que cierra este
  agujero de paso. Es exactamente donde la 11.3.a quiere que viva una
  regla: en el servidor, que es uno solo y se actualiza de una vez.
  - Lo que sí llega es el **respaldo restaurado** en una máquina que
    está en otra cuenta (§4.22), y ese no trae bandeja —la `outbox` no
    entra al respaldo, Fase 1a— sino EVENTOS. Por eso lo que se estampa
    es el evento y no la operación.
- **El catálogo NO se estampa, y cambiar de cuenta lo deja donde está.**
  Un producto no es un hecho, es una herramienta: lo que hace daño al
  mezclarse son las ventas —dinero de un sello adentro de la cuenta de
  otro— y esas viajan con su evento, que sí lleva sello. Un catálogo
  heredado que nadie toca no sube nada; el que alguien edita para vender
  esta noche sube como decisión de quien lo editó.
  - **Ponerle dueño a cada fila del catálogo sería reconstruir en el
    cliente el aislamiento que ya vive en el servidor**, que es
    literalmente lo que la 11.3.a prohíbe. Y no podría terminar en un
    borrado, porque el §11.3.b no lo permite: quedaría un catálogo lleno
    de filas marcadas como ajenas que igual hay que mostrar.

**4c · La lista de eventos de la cuenta. HECHA, y sin endpoint nuevo.**
La tarea estaba escrita como «`GET /api/eventos` pasa a saber listar»,
con la advertencia de resolver antes una duda de forma: `/api/cuenta` ya
devolvía los últimos eventos con lo vendido. **La duda se resolvió a
favor de no escribir la segunda lista.**

- Es la tercera vez que este proyecto llega a la misma conclusión —el
  operador reusa `/api/cuenta` en vez de tener el suyo (Fase 2), y la
  exportación a CSV se eliminó cuando el informe ya decía lo mismo—, y
  el argumento es siempre ése: dos endpoints que contestan lo mismo son
  dos que algún día contestan distinto.
- Lo único que hizo falta fue que la lista llegara **más lejos que
  diez**. Ese tope estaba justificado con una frase que la Fase 4
  invierte: «el histórico completo se lee en la app, que lo tiene
  entero». Ya no lo tiene entero — ése es el cambio. Ahora son 200, que
  no es un número para paginar sino para no tener que hacerlo.
- **`/api/eventos` se queda con la pregunta que sí es suya**, y que
  ninguna lista contesta: «dame el evento abierto ENTERO para
  copiármelo» —el efectivo inicial, la comisión, el orden de las bandas,
  la foto del stock—, que es unirse (Fase 3c). Una lista para mirar y un
  evento para replicar son dos cosas.
- **La pantalla hace una llamada donde antes hacía dos.** La tarjeta de
  «unirse» salía de `/api/eventos` y ahora sale de la misma lista: un
  evento del sello con `cerradoEn` en null y `abiertoEn` que no sea null.
  Ese segundo filtro no es de más — deja afuera los **esqueletos**, que
  es la misma regla que aplica `/api/eventos` del otro lado.

**4d · La pantalla principal es la de la cuenta. HECHA.** El entregable
de la fase y lo que hace visible el cambio de modelo.
`js/vista-eventos.js` mezcla la lista del servidor con la local por id,
muestra una vez lo que está en las dos, y ordena por fecha venga de
donde venga.

- **LOCAL** (ámbar, que en esta app quiere decir «mirá esto»): está acá
  y la cuenta no lo conoce. Lleva su botón *Cargar a la cuenta*.
- **En la cuenta**: está allá y no acá. **No se abre**, y ésa es la
  respuesta al hueco que esta fase tenía anotado —las ventas de un
  evento cerrado no bajan—: un detalle vacío, un arqueo sin una sola
  venta adentro, es peor que no abrirlo. La fila muestra lo que el
  servidor sí sabe: cuándo fue, cuántas ventas y cuánto.
- **Otra cuenta**: el evento está estampado con otro sello (4b). Se ve,
  se abre, y no se puede cargar.
- **Sin respuesta del servidor no se etiqueta NADA**, y la lista lo dice.
  Una lista sin ningún LOCAL se lee como «está todo arriba», que es
  justo lo que no se sabe.

`js/historial.js` se partió en `subirEvento(id)` y quedó documentado
como transitorio. El catálogo sigue viajando una sola vez, ahora colgado
del primer evento que cargue el equipo, y el servidor sigue decidiendo si
lo acepta (§4.21). El botón «subir todo el historial» de Configuración
**se fue**: lo reemplaza una frase que manda a la lista de eventos,
porque el lugar donde se contesta «¿cuál falta?» es el único que puede
señalarlo.

**Y la pregunta que 4d no podía esquivar, contestada: cómo termina un
pendiente que no puede subir.** El §11.3.a nombraba tres callejones y uno
se cerró solo en 4b (la bandeja al cambiar de cuenta, que no es
alcanzable). Quedan dos, y los dos se **muestran** ahora en la pantalla
principal, arriba de todo:

- **Un 400 que traba la cola.** Se muestra qué dijo el servidor, cuál es
  la operación trabada y cuántas quedaron detrás —suben en orden—, y se
  ofrece **sacarla de la cola**.
  - **Para poder señalarla, el servidor tuvo que decir cuál es.**
    `/api/operaciones` ya nombraba el índice dentro de la frase; ahora va
    además como campo (`indice`), porque leer un número de un texto en
    castellano funciona hasta el día que alguien mejora la redacción.
  - **Sacarla la decide una persona que la está leyendo, nunca el
    equipo** (§11.3.a). Y lo que se pierde es el **aviso, no el hecho**:
    la venta sigue guardada acá, y el camino de vuelta es cargar el
    evento entero desde su fila, que manda los mismos datos por el otro
    carril y entra con `ON CONFLICT DO NOTHING`. Que ese carril exista es
    lo que hace aceptable el botón.
  - Sin `indice` no hay a quién señalar, y entonces tampoco se ofrece
    sacar nada: descartar «la primera de la fila» sería tirar una
    operación sana por si acaso.
- **Un equipo revocado.** No hay nada que apretar —el token lo emite el
  servidor— pero se dice igual: si no se mostrara, el contador de «sin
  subir» quedaría creciendo para siempre sin explicación.

**4e · La bitácora sin evento. HECHA.** La decisión 11.3.d: `shiftId`
opcional, y el registro se escribe también editando el catálogo entre
eventos.

- **Dónde se lee, que era lo que había que resolver.**
  `movimientosDeTurno` busca por índice, y un índice de IndexedDB **se
  saltea las filas con la clave en null** —null no es una clave válida—,
  así que la consulta que uno escribiría primero es la única que no
  funciona. Se lee con un recorrido filtrado (`db.movimientosSinTurno`),
  que sobre decenas de filas no cuesta nada.
  - Las alternativas eran peores. Un `shiftId` centinela metería un id
    inventado en el payload que sube, donde esa columna es un uuid con
    foreign key. Un índice sobre un campo derivado sería un campo más que
    mantener sincronizado para acelerar una lista corta.
- **`conRegistro` cambió de significado**, y conviene saberlo: antes
  quería decir «hay un evento abierto», ahora quiere decir «esto se
  anota». La pestaña Catálogo lo lleva; la **apertura** sigue sin él, y
  eso no cambió — ahí se está montando el inventario de la noche, el
  catálogo entero pasa por la pantalla, y pedir un motivo por talla sería
  insufrible sobre algo que todavía no empezó.
- **Se lee en la pestaña Catálogo**, abajo de todo, con la misma pieza
  que dibuja la del evento (`piezas-evento.bloqueMovimientos`, que ahora
  recibe sus textos). Es la misma cosa contada desde otro lado.
- **El servidor no necesitó nada**: `movimiento.evento_id` ya era
  nullable, y `aplicar.mjs` ya insertaba el esqueleto del evento solo
  cuando había uno.
- Y salió a la luz un defecto viejo que casi no se veía: un ALTA no tiene
  valor anterior, y la línea se dibujaba «null → 15000». Con la
  bitácora encerrada en un evento se veía poco; con un alta de catálogo
  es de lo primero que aparece.

**4f · La documentación se pone al día. ESTO.** El proyecto explica sus
decisiones en prosa, así que un cambio de modelo es un cambio de
documentación, y es trabajo de verdad. Va al final a propósito: escrita
antes, describiría lo que se pensaba hacer y no lo que quedó — que es
exactamente lo que pasó con la 4c, que terminó sin el endpoint que su
propio título anunciaba.

**Entregable:** se entra a la cuenta y aparecen **todos** los eventos del
sello. Los que este equipo tiene y todavía no subió dicen LOCAL, y se
cargan de a uno. Es el punto 1 del §1, esta vez desde la caja y con lo
local incluido.


### Fase 5 · Dos cajas en el mismo evento

> **HECHA** (`5a` a `5g`), sin publicar todavía. **No trae SQL**: `sql/01`
> a `sql/08` siguen siendo todo lo que hay que correr. La tabla
> `operacion` ya tenía lo que hacía falta —el `seq`, el `device_id` y el
> índice por `(sello_id, seq)`— desde `sql/01`, escritos para esto.

Hasta acá el log iba en un solo sentido. Un equipo subía lo que hacía, y
lo único que podía traerse era el **estado ya resuelto**: el catálogo
(3b) y el evento abierto (3c), en valores absolutos y apretando un botón.
Con eso se monta una segunda caja y no se hace nada más — porque un
absoluto **pisa**, y bajarlo a mitad de la tocata cambiaría unidades bajo
el dedo de quien está cobrando (§11.4).

Esta fase baja **operaciones**. Un delta no pisa: se suma. Es la misma
decisión que gobierna la subida (§4.2) leída al revés, y es lo que
permite que las dos cajas vendan de la misma pila sin que ninguna le
borre la noche a la otra.

**5a · El log baja: `GET /api/cambios?desde=<seq>`.** Las operaciones del
sello posteriores a esa `seq`, en orden, de a 200, con `hayMas` cuando
falta. Cada una dice qué equipo la mandó, con id y con nombre (lo pide el
§4.17).

- **Sin `desde` no manda nada, y eso es una respuesta**: devuelve el tope
  y ninguna operación. Es «ponete en hora», y es lo que contesta a un
  equipo que nunca refrescó. Mandarle el log entero sería un desastre
  silencioso: ese equipo ya bajó su catálogo con el stock **descontado**,
  así que aplicarle encima los deltas que produjeron ese stock lo
  descontaría dos veces. El log no es el estado inicial de nadie.
- **Lo que mandó un equipo no le vuelve.** Se filtra por `device_id`, y
  no es una optimización sino correctitud: sus operaciones ya están
  aplicadas de su lado, escritas en la misma transacción que el dato
  (§4.5). Para una venta habría alcanzado con el id —una que ya está no
  se inserta dos veces— pero un delta de stock no tiene ese candado.
- **`GET /api/catalogo` gana un campo, `seq`**, y es de donde nace el
  cursor: hasta dónde llega la foto que se acaba de bajar. Va calculado
  como «la seq más alta tal que todo lo anterior está aplicado», que es
  exacto porque el log se aplica en orden, y **en la misma transacción**
  que el catálogo: leer las dos cosas por separado deja una rendija, y
  una operación que caiga ahí termina contada dos veces o ninguna.

**5b · El motor de bajada (`js/refresco.js`).** El espejo de `envio.js`.
Cada treinta segundos (§4.6) pide los cambios desde su cursor y los
aplica; el cursor se guarda en `config`, que no entra al respaldo —es la
posición de este equipo en una conversación, no un dato del evento—.

- **Aplica con las mismas reglas que el servidor**, y una por una: una
  venta que ya está no se inserta y **no mueve stock** (es la frase de
  los CTE de `aplicar.mjs`), los absolutos del catálogo se pisan, los
  deltas se suman, y un tipo desconocido se saltea sin trabar nada.
- **El cursor se escribe en la MISMA transacción de IndexedDB que lo
  aplicado** (`db.aplicarBajada`). Es lo único que impide aplicar dos
  veces un delta, y es la misma jugada que el `aplicada_en` del servidor.
- **`EVENTO_ABIERTO` no se aplica**, y no es un olvido: unirse a un
  evento es un acto deliberado que trae el catálogo primero (§4.15).
  Copiarse un evento por haberse enterado de que existe dejaría a este
  equipo adentro de una tocata que nadie eligió.
- **Un choque de `slug` se saltea.** El slug es índice único en
  IndexedDB, así que una colisión no rebota esa fila: **aborta la
  transacción entera** — y como el cursor va adentro, este equipo se
  quedaría trabado para siempre repitiendo el mismo lote.
- **Con la pestaña escondida no pregunta.** Es la única diferencia de
  reloj con `envio.js`, y las dos cosas no son simétricas: allá lo que
  espera son ventas que solo existen en ese notebook, acá información
  para una pantalla que nadie está mirando. Al volver a mirar, pregunta
  enseguida.

**5c · Sin stock no se bloquea: se confirma (§4.16).** `registrarVenta`
dejó de lanzar por stock y ahora devuelve `{ ok: false, faltantes }`; la
caja pregunta *«la app dice que no quedan, ¿está en la caja igual?»* y
vuelve a llamar con `sinStock`. Los chips agotados **se aprietan** y el
carrito acepta de más: con el botón apagado, la pregunta no se podía
llegar a hacer nunca.

- El stock queda negativo y se ve como tal —`-1`, no «agotado»—, porque
  son dos cosas distintas: un cero dice «no hay», un menos uno dice «hay
  una diferencia que va a aparecer al contar».
- La diferencia cae en el conteo del cierre, que es donde este proyecto
  ya decidió que las diferencias se ven en vez de taparse.

**5d · La marca del equipo, y anula el que cobró (§4.17).** `Sale` gana
un campo más, `deviceId`, estampado al vender y puesto por `refresco.js`
en lo que baja. La lista muestra todas las ventas del evento con la marca
de quién las registró, y el botón **Anular** solo aparece en las propias.

- **Sin migración**: un campo nuevo sobre un almacén que ya existía, como
  `selloId` y como `active`. Una venta sin marca es de este equipo — son
  las de antes de este cambio, y leerlas como ajenas dejaría sin anular
  todo lo vendido hasta hoy.
- **La marca solo aparece cuando hay más de un equipo** en la lista. Con
  una caja sola, repetir cuarenta veces el nombre del único notebook que
  hay es ruido.
- **El servidor no lo lee.** Viaja adentro del payload porque la venta
  se manda entera, y allá no lo mira nadie: el equipo sale del token
  igual que el sello (§4.11), y lo que baja por `/api/cambios` es el
  `device_id` de la fila, no algo que el cliente declare. Aceptarlo del
  cuerpo sería dejar escrita la forma de firmar una venta con el nombre
  de otra caja.

**5e · «Sin señal hace rato», en la pantalla de venta.** Diez minutos sin
poder hablar con el servidor —veinte pasadas fallidas seguidas— y aparece
una línea ámbar arriba de la caja. No es un error y no se pinta como tal:
se puede vender igual, para eso está toda esta app; lo que hay que saber
es que el stock puede estar viejo y que lo que se cobre acá todavía no lo
ve la otra caja.

- El reloj es el de `refresco.js` y cubre **las dos** formas de quedar a
  ciegas: no llegar al servidor, y llegar pero no poder aplicar lo que
  trae. Las dos dejan a esta caja sin enterarse de lo que vende la otra.
- Sin contacto todavía se mide desde que arrancó la app. Con el reloj en
  cero, un equipo recién abierto empezaría gritando antes de haber
  intentado nada.

**5f · El cierre restringido (§4.18).** Dos condiciones nuevas, y las dos
se **avisan** en vez de imponerse.

- **Que lo cierre uno solo.** Al abrir la pantalla de cierre, el equipo
  emite `EVENTO_CERRANDO` y muestra si otro avisó antes. Es el único tipo
  de operación que **no es un hecho**: el servidor lo archiva sin tocar
  ninguna tabla. Viaja por el log porque es el único camino que ya existe
  entre dos equipos, y le sale gratis. No hay bloqueo ni temporizador: si
  igual cierran los dos, gana el que confirme primero, que es lo que
  `cerrarTurno` ya hacía.
- **Que estén todos al día.** El arqueo se calcula leyendo la base local,
  así que una caja con tres ventas sin subir hace que el cierre se
  consuma mintiendo. Antes de cerrar se drena la bandeja, se baja lo que
  haya y se le pregunta al servidor por los demás —lo que reportó el
  último latido de cada uno (§4.25)—. Lo que falte se dice con nombre.
- **Y aun así se puede cerrar.** Trabar el cierre hasta que aparezca un
  equipo que quizás se rompió dejaría el evento abierto para siempre. Lo
  que hay es una pregunta, no una puerta.
- **La revisión se rehace al confirmar**, no solo al abrir la pantalla:
  entre una cosa y la otra pasó todo el conteo, y en ese rato la otra
  caja pudo vender o apagarse.

**5g · La documentación. ESTO.** Como en la 4f, y al final por lo mismo:
escrita antes describiría lo que se pensaba hacer y no lo que quedó.

**Entregable:** dos personas cobrando de la misma caja. Lo que una vende
baja en la caja de la otra, el historial del evento es uno solo con la
marca de cada equipo, y el cierre lo hace uno con todo adentro.

> **El hueco medido de la Fase 3 se cerró.** Estaba anotado así: *después
> de que un equipo cierra, el otro sigue con el evento abierto localmente
> y puede vender adentro, dejando el arqueo del servidor
> desactualizado.* Ahora el `EVENTO_CERRADO` baja y cierra el evento del
> otro equipo, que además lo dice en la pantalla de venta: «otro equipo
> cerró este evento».

### Fase 6 · Pulido

- El informe distingue qué equipo registró cada venta.
- Reabrir un evento con varios equipos.

> **«Revocar dispositivos desde el panel» estaba acá y ya está hecho**, desde
> la Fase 2c (`POST /api/operador-equipo`). Llegó antes de lo previsto porque
> apareció el caso que lo justificaba —el equipo que se perdió, en un sello
> con un solo notebook— y ese caso no podía esperar al pulido.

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
| **Maquinaria para resolver un producto borrado que otro estaba vendiendo** | Descartada dos veces, y la segunda es definitiva: **ya no hay producto borrado**. Archivar escribe un campo y la variante sigue con su stock, así que la venta vale y el delta se aplica igual (§4.20, §11.3.b). No queda choque que arbitrar. |
| **Un interruptor de modo sin conexión en pantalla** | Se resuelve con un parámetro en la URL que muere al recargar (§7). No hay nada que leer en pantalla ni forma de dejarlo prendido. |

---

## 9. Consecuencias sobre lo que ya está escrito

Cosas que este documento cambia y que van a sorprender si no se anotan.

**Pendientes**

- **`db.reemplazarTodo` cambia de significado** (§4.22).
- **`ajustes.leerUltimaComision` vive en `config`, que no sincroniza.** Cada
  equipo recuerda su propia "última comisión usada", así que el mismo evento
  puede llegar precargado con un número distinto según desde dónde se abra. Con
  §4.19 ya construido esto importa más que antes: el valor precargado es el que
  queda. Falta decidir si pasa a sincronizar (pregunta 6 del §10).
  - **La Fase 5 lo achicó sin resolverlo.** Un evento lo abre UNO solo y el
    otro se lo copia entero, comisión incluida (§4.15, Fase 3c), así que para
    que dos equipos usen porcentajes distintos en la misma noche haría falta
    que abrieran dos eventos — que es justamente lo que el §4.15 no permite.

**Ya aplicadas**

- **Un evento de la cuenta se puede TRAER a un equipo.**
  `GET /api/eventos?id=<uuid>` devuelve uno entero —arqueo, ventas con
  sus líneas y bitácora— y `eventos-remotos.traerEvento` lo guarda. Lo
  pedía la Fase 4: la pantalla principal lista los eventos del sello, y
  los que hizo otro notebook no se podían abrir ni imprimir. **No mueve
  stock**: esas ventas ya están descontadas del stock que bajó con el
  catálogo.
  - Y trajo una consecuencia que no era obvia: lo que baja puede ser un
    **esqueleto**, así que `turnos.turnoAbierto()` pasó a exigir
    `openedAt` además de `closedAt` en null — el mismo filtro que
    `/api/eventos` aplica del otro lado. Sin eso, traerse un esqueleto
    convertía a la app en una caja vendiendo dentro de un evento que
    nunca se abrió.
- **Un evento se archiva, y eso NO contradice el §11.3.b.** `sql/09`
  agrega `evento.activo` y el cliente estrena `Shift.active`: es la
  misma baja lógica de las bandas y los productos, con su sección
  plegada y su *Recuperar*. Nada se borra. Sube como `EVENTO_ARCHIVADO`
  porque el problema es de la cuenta —un evento de prueba subido se ve
  en todos los equipos— y es la única operación de evento que **no**
  crea el esqueleto: crearlo haría aparecer en la lista de todos justo
  lo que alguien acaba de sacar de la suya.
- **`registrarVenta` ya no lanza por stock, y `Sale` tiene dos campos
  más.** Devuelve `{ ok, venta }` o `{ ok: false, faltantes }` (§4.16), y
  guarda `deviceId` — qué equipo la registró (§4.17)— junto con el
  `deviceName` que `js/refresco.js` le pone a lo que baja. Ninguno de los
  dos necesitó migración: son campos nuevos sobre almacenes que ya
  existían, como `Shift.selloId`.
- **`db.guardarVenta` acepta stock negativo**, cuando quien llama ya
  preguntó (§4.16). La guarda no se fue: sigue atajando el camino que NO
  pasó por la pregunta — dos cobros casi simultáneos de la misma talla.
- **El cierre habla con el servidor antes de consumarse.** `cerrarTurno`
  no cambió; lo que cambió es la pantalla, que drena, refresca y pregunta
  cómo están los otros equipos, y avisa lo que falte (§4.18). No bloquea:
  se puede cerrar igual.
- **Hay un tipo de operación que no es un hecho.** `EVENTO_CERRANDO` no
  toca ninguna tabla de ningún lado: es el aviso de «estoy contando la
  caja» (§4.18). El servidor lo archiva, y `aplicar.mjs` lo escribe
  explícito en vez de dejarlo caer en el `default`, porque ahí el vacío
  es una decisión.
- **`config` guarda una cosa más: el cursor de la bajada.** Hasta dónde
  aplicó este equipo (`cursorDeCambios`). Está ahí y no en un almacén de
  datos por lo mismo que el `deviceId`: es de esta máquina, y restaurar
  un `.json` no puede traer la posición de otra.
- **La pantalla principal dejó de ser la de este notebook.** Desde la
  Fase 4d, `js/vista-eventos.js` lista los eventos de la CUENTA y
  etiqueta **LOCAL** lo que solo está acá (§11.3.e). Se nota en tres
  lugares: la pantalla hace una llamada a `/api/cuenta` que antes no
  hacía, `js/historial.js` se partió en «cargar este evento», y el botón
  «subir el historial» de Configuración se fue.
- **`Shift` tiene un campo más, `selloId`, y no hubo migración.** Es un
  campo nuevo sobre un almacén que ya existía, así que `DB_VERSION`
  sigue en 4: lo que no lo tenga vale como «de quien esté entrando
  ahora», igual que `active` cuando se estrenó. Un evento estampado con
  otro sello no se puede cargar a esta cuenta (§11.3.e, y §4.22 para el
  camino por el que llega).
- **La bitácora ya no necesita un evento.** `Movement.shiftId` es
  opcional desde la Fase 4e (§11.3.d), y `conRegistro` en
  `montarVistaProductos` cambió de significado: era «hay un evento
  abierto» y ahora es «esto se anota». La pestaña Catálogo lo lleva; la
  apertura sigue sin él.
- **`error()` de `servidor/http.mjs` acepta campos extra.** Sigue
  contestando `{ error: "una frase" }` y eso no cambió; lo que se agrega
  va AL LADO. Hoy lo usa uno solo: `/api/operaciones` manda el `indice`
  de la operación que rechaza, porque del otro lado hay una cola trabada
  y alguien tiene que poder señalarla sin leer un número de un texto en
  castellano (Fase 4d).
- **`GET /api/cuenta` devuelve 200 eventos y no 10.** El tope viejo
  estaba justificado con «el histórico completo se lee en la app, que lo
  tiene entero», que es exactamente el supuesto que la Fase 4 invierte.
  Y **no se escribió `GET /api/eventos?lista`**: aquel se queda con
  «dame el evento abierto entero para copiármelo», que es unirse.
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

> Las **8**, la **9** y la **10** ya están resueltas y se quedan acá,
> tachadas y con su número: se las cita por número desde el §11 y desde
> `CLAUDE.md`, y renumerar la lista rompería esas referencias sin ganar
> nada. Que una pregunta abierta se cierre es información.
>
> Las dos primeras se cerraron de la misma forma llamativa —descubriendo
> que la operación que había que resolver no tenía que existir—; la
> tercera al revés, descubriendo que faltaba una operación que nadie
> había notado que faltara.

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
   tapar, porque un `Movement` solo se escribía con un evento en curso.

   **Esa última frase dejó de ser cierta en la Fase 4e**, y la respuesta
   no cambia por eso. Hoy un `Movement` puede existir sin evento
   (§11.3.d), así que la bitácora sí cubre lo que se toca entre dos
   tocatas. Sigue sin aplicarse a nada: contesta POR QUÉ, y el QUÉ lo
   siguen contestando `BANDA`, `PRODUCTO` y `VARIANTES`. Que ahora las
   dos cosas cubran el mismo terreno es lo que confirma que eran dos
   preguntas y no una.

9. ~~**Una talla vaciada en otro equipo no desaparece acá.**~~ **Resuelta
   en el §11 y CONSTRUIDA en la Fase 4a, sin la lápida que esta pregunta
   daba por inevitable.** El problema lo dejó la Fase 3b y era la contracara de
   que la fusión no borre nunca (`js/catalogo-remoto.js`): el servidor
   borraba esa variante, así que no venía en la respuesta, y "no viene"
   es indistinguible de "nunca la tuve". Volvía a aparecer con su stock y
   había que vaciarla de nuevo.

   La salida escrita acá era una **lápida** del lado del servidor —una
   fila diciendo "esta variante se borró y cuándo"— para una fase futura
   (la que entonces era la 4, hoy la 5). No hace falta: **el borrado, sencillamente, deja de existir**
   (§11.3.c). La fila de una talla vaciada sobrevive con `stock: 0`, así
   que vaciarla es un delta como cualquier otro y los dos equipos
   convergen sin que nadie tenga que registrar una ausencia. Una lápida
   es la forma de contar que algo ya no está; con la fila viva no hay
   nada que contar.

   Es la misma vuelta que dio la pregunta 8: se pedía maquinaria para
   aplicar bien una operación, y la respuesta fue que esa operación no
   tenía que existir.

10. ~~**El conteo del cierre no le llega al stock del servidor.**~~
    **Resuelta y construida, sin publicar.** Apareció revisando el
    código contra este documento, y era el desacuerdo más grande que
    quedaba entre los dos lados.

    Al cerrar, `turnos.cerrarTurno` hace dos cosas: guarda el conteo y
    **deja el stock de cada variante en lo CONTADO**, que es el punto de
    partida real del próximo evento. Lo primero sube —`EVENTO_CERRADO`
    lleva el `closingStock` entero y el servidor lo guarda en
    `evento.stock_cierre`—; lo segundo **no sube por ningún camino**. Es
    la única escritura de la app que no deja su operación en la bandeja,
    y por eso se pasó por alto: no rompe el §4.5 a la vista, porque el
    evento sí emite la suya.

    El resultado es que la tabla `variante` del servidor se queda en lo
    **esperado**, o sea en la suma de los deltas que le llegaron, y
    difiere del equipo exactamente en la diferencia de cada talla. No se
    corrige nunca, y cada evento la acumula.

    **Hoy casi no se nota, y ahí está la trampa.** Con una sola caja que
    nunca baja el catálogo, ese número no lo lee nadie más que el panel.
    Muerde en los dos lugares hacia donde va el proyecto:

    - **Cuando el catálogo baje al entrar** (§11.4), la fusión pisaría el
      stock contado con el del servidor. Bajo la 11.3.a gana el servidor,
      así que el conteo de anoche se descartaría en silencio — y contar
      es lo único que la app le pide a una persona.
    - **Con dos cajas** (Fase 5), la segunda arranca el evento siguiente
      con un stock que nunca se cuadró.

    **Se eligió la (a), y es lo que hay:** `cerrarTurno` emite un
    `VARIANTES` con los deltas `contado − esperado` de las tallas que no
    cuadraron, en la misma transacción que el cierre (§4.5). Una
    operación por producto, que es la forma que esa operación ya tenía.
    Las tallas que cuadran no mandan nada — un delta de cero no cuenta
    ningún hecho, la misma regla que la 4a.

    Es la maquinaria que ya existía: un delta y no un absoluto (§4.2), e
    idempotente porque el aplicador marca `aplicada_en` en la misma
    transacción. **No hizo falta ningún tipo nuevo ni ningún SQL.**

    La (b) —que el servidor aplicara el `closingStock` como valores
    absolutos— era la que había que no elegir: los absolutos se pisan
    entre dos cajas. Sería el §4.2 al revés.

    **Lo que se descartó y por qué:** un tipo propio (`CONTEO`) para que
    el servidor pudiera distinguir un ajuste de conteo de un cambio de
    stock cualquiera. Cuesta un tipo, una rama del aplicador y una
    columna, y contesta una pregunta que todavía nadie hizo. El *por qué*
    del ajuste ya está guardado igual, y con más detalle: el acta entera
    del conteo viaja en `evento.stock_cierre`, talla por talla, con lo
    esperado y lo contado al lado.

    **Reabrir no lo deshace, y está bien así.** Reabrir descarta el
    conteo (`closingStock` a null) pero **no** devuelve el stock a lo
    esperado, ni acá ni allá: lo contado es lo que hay en la caja. Los
    dos lados quedan diciendo lo mismo, que es todo lo que esta pregunta
    pedía.

   - **Se cierra hacia adelante, no hacia atrás, y conviene saberlo.**
     Las tallas que ya se borraron antes de este cambio siguen borradas
     del servidor, así que la próxima bajada las va a resucitar con el
     stock que tenían — **una última vez**. Se vacían de nuevo y no
     vuelve a pasar. Sin esto anotado, el día que ocurra va a parecer que
     el arreglo no funcionó.
     - Y son **más de las que iban a ser**: la 4a llegó un día tarde a
       la publicación de la Fase 3, así que el drenaje de `sql/07`
       ejecutó además todos los borrados que estaban esperando en la
       cola. Está contado en el encabezado.
   - **Lo que ya era cierto y sigue siéndolo:** archivar un producto o
     una banda **sí** se propaga, porque `active` es un campo y no una
     ausencia — y archivar es la forma normal de sacar algo del catálogo
     desde que no se borra nada que tenga historia (§11.3.b).

---

## 11. El giro a la cuenta

> Acordado en conversación, después de terminar y probar la Fase 3 y
> **antes** de publicarla. No invalida nada de lo construido: cambia
> quién manda, no cómo viajan los datos.

### 11.1 El reencuadre, en las palabras que lo dijeron

> «La idea general de esta nueva versión de la aplicación es que ahora
> funcione como **una app conectada a internet que tiene cierta
> resiliencia a funcionar desconectada**. Es decir, que puedo atender un
> evento offline con un solo dispositivo y estos se cargan
> asincrónicamente cuando tenga internet.
>
> Mi mayor interés está en la sincronización. Hay que asumir que **lo que
> se hace desde una caja se hace con responsabilidad y debe afectar a
> todo**.
>
> Mi idea es hacer una **transición absoluta de lo local a lo online**.
> Poder cargar los eventos a la cuenta es una función que quiero aplicar
> ahora para no perder info importante de los eventos que se hicieron de
> forma offline, pero en un futuro me gustaría que mi cuenta tuviera
> todos mis eventos y no correrme la paja con los almacenamientos
> locales.»

Lo importante de la cita es el orden de las palabras: **conectada
primero, resiliente después.** Hasta acá el proyecto era al revés —
offline primero, sincronización encima — y esa inversión es la que hay
que propagar.

**Y la última frase no pide lo que parece pedir.** Leída rápido, *«no
correrme la paja con los almacenamientos locales»* suena a que el
almacenamiento local va a desaparecer, y no es eso: la réplica se queda
entera y para siempre (11.3.a). Lo que pide son dos cosas, y las dos son
de construcción, no de producto:

1. **Que el servidor comande por sobre el almacenamiento, y no al
   revés.** Cuando difieren, gana el servidor.
2. **Que todo lo que toque el almacenamiento local sea simple.** Nada de
   maquinaria de reconciliación del lado de la caja: las reglas viven en
   el servidor, que es uno solo y se actualiza de una vez.

Dicho de otra manera: lo que sobra no es el almacenamiento local, es
**tener que pensar en él**.

### 11.2 Qué queda al revés

Cinco decisiones escritas más arriba pasan a estar invertidas. Se dejan
en su lugar para que se entienda por qué el código actual es como es,
pero **manda esto**:

1. **§4.24 — «el servidor es donde los equipos se ponen de acuerdo, no
   donde están los datos».** Se invierte. La cuenta es la dueña; el
   equipo guarda una réplica.
2. **`historial.js` deja de ser una función y pasa a ser una
   TRANSICIÓN.** Existe para rescatar lo que se hizo offline antes de
   que hubiera cuenta. Cuando ya no queden equipos con historial sin
   subir, sobra.
   - **Construido en la Fase 4d**, y con una vuelta que no estaba
     prevista: al partirse en «cargar este evento» se convirtió además
     en el **carril de repuesto** de la bandeja de salida. Cuando una
     operación se traba y hay que sacarla de la cola, lo que hace que
     eso no pierda nada es que el evento entero se pueda cargar por
     acá. O sea que este archivo va a sobrar más tarde de lo que decía
     esta línea.
3. **La bajada del catálogo deja de ser «un botón y nada automático».**
   Con la cuenta como dueña, sincronizar al entrar es lo esperable (ver
   11.4, que matiza *cuándo*).
4. **La pregunta 9 del §10 se cierra sin lápidas.** No hacen falta:
   si la fila de una talla nunca se borra, «se vació» deja de ser
   indistinguible de «nunca la tuve» y los dos equipos convergen a cero
   como con cualquier otro delta (ver 11.3.c).
5. **§4.21 — «sube todo», «una sola vez por equipo».** La carga del
   historial pasa a ser **por evento** y repetible (11.3.e). El resto de
   ese acuerdo queda intacto, y el servidor no se entera: `importacion`
   ya acumula.

Lo que **no** cambia, y sigue siendo el cimiento: la bandeja de salida
escribe en la misma transacción que el dato, el stock viaja en deltas y
lo demás en absolutos, y una venta no se pierde nunca.

**Y hay un límite que este §11 no toca, aunque suene a que sí.** Lo que se
invierte es **quién es dueño del dato**, no **si la app funciona sin
señal**. La condición del §1 —nada en el camino de cobrar puede necesitar
señal— sigue mandando por encima de todo lo que hay acá abajo, y no por
inercia: una tocata en un sótano es un miércoles cualquiera, y la app se
mide por lo que hace la peor noche, no la mejor.

Dicho al revés, para que quede sin lugar a dudas: que la cuenta sea la
dueña **no autoriza** a poner una llamada al servidor en el camino de
cobrar, de cerrar o de imprimir. Autoriza a que el servidor gane cuando
los datos difieren, y obliga a que la app diga cuándo un evento todavía
no llegó allá.

### 11.3 Las decisiones tomadas

**a. El equipo guarda una réplica completa, y la réplica OBEDECE.**
Catálogo, eventos viejos, ventas: todo sigue en IndexedDB y el equipo
funciona solo por tiempo indefinido. **El cambio es de semántica, no de
datos** — lo que hay guardado hoy es exactamente lo que va a haber
guardado mañana. Lo que cambia es que cuando difieren, **gana el
servidor**, y el equipo no discute.

- **Y de ahí sale una regla de construcción, que es la mitad práctica de
  esta decisión: todo lo que toque el almacenamiento local tiene que ser
  simple.** Cuando una regla puede vivir en el cliente o en el servidor,
  va al servidor. No es una preferencia de estilo: una regla que vive en
  el cliente vive en *N* equipos con *N* versiones distintas —que se
  actualizan a mano, cuando alguien aprieta el botón— y el que decide
  tiene que ser uno solo. Es la misma jurisprudencia que ya ganó dos
  veces en este documento: el aislamiento por sello es del servidor y no
  de la pantalla (§4.11), y quién se queda con el catálogo en la
  importación lo decide el endpoint y no el cliente (Fase 1e).
- **Lo que el equipo sí decide, y no se le saca:** qué se vendió, qué se
  cobró y qué se contó. Eso ocurre acá, sin señal, y sube. Obedecer es
  sobre el **estado** —cómo quedó el catálogo, qué stock hay—, no sobre
  los **hechos**, que no son de nadie más.
- **Pero un hecho es soberano MIENTRAS VA EN CAMINO, no para siempre.**
  Un cambio hecho offline tiene dos finales posibles: **sube**, o **se
  descarta bajo la autoridad del servidor**. Lo que no puede es quedarse
  pendiente indefinidamente, porque eso es exactamente una verdad
  paralela viviendo en un notebook — el modelo viejo, con otro nombre.
  - **Y el equipo nunca descarta por su cuenta.** Bajo esta decisión,
    tirar algo también es del servidor: la caja no tiene autoridad para
    decidir que una venta suya no cuenta. Eso mantiene intacta la promesa
    que sostiene la app entera —una venta no se pierde nunca, y ninguna
    se descarta en silencio (Fase 1d)— y a la vez cierra la puerta a que
    «pendiente» sea un lugar donde las cosas se quedan a vivir.
  - **Hay tres casos donde esto pasa de verdad**, y hoy ninguno está
    resuelto: una operación que el servidor rechaza con un 400 y traba la
    cola *indefinidamente*; un equipo revocado, cuyas operaciones no van
    a subir nunca; y un equipo que cambia de cuenta con la bandeja sin
    vaciar, cuyas operaciones son de la cuenta anterior y **no pueden**
    subir a la nueva. Los tres terminan hoy en el mismo lugar: una cola
    que no avanza y nadie mira.
  - **De ahí que la etiqueta LOCAL no sea decorativa.** Es la forma en
    que esa deuda se ve mientras existe. Un pendiente que no se muestra
    es un pendiente que se vuelve permanente sin que nadie lo decida.
- **La (b) es lo que hace segura a esta decisión, y vale verlo junto.**
  Obedecer al servidor solo es inofensivo porque el servidor no borra
  nada: lo peor que puede pasar es que llegue un archivado o un stock
  distinto. Si obedecer pudiera significar perder un producto, haría
  falta exactamente la maquinaria defensiva que hoy tiene
  `js/catalogo-remoto.js` —funde y nunca reemplaza, por si este equipo
  todavía no subió lo suyo—, que es la que sobra cuando nada se borra.
  Las dos decisiones se sostienen entre sí.

**b. Nada que tenga historia se borra. Nunca. En ningún lado.** Bandas,
productos, eventos y ventas: la cuenta **no** puede ordenarle a un equipo
que borre ninguno. Sacar algo de circulación es siempre **archivarlo**, y
eso ya se propaga hoy porque `active` es un campo y no una ausencia.
- **La regla es sobre lo que tiene identidad**, y conviene decir por qué
  el corte cae ahí. Un producto es una cosa que se compara consigo misma
  entre dos eventos —esa es toda la razón de que archivar exista (ver
  `CLAUDE.md`)—, y una venta es un hecho que ocurrió. Una **talla**, en
  cambio, es un casillero de un producto: no se compara con nada ni
  cuenta ninguna historia propia. Por eso queda fuera, y la trata (c).
- Esto **elimina** la necesidad de lápidas (`eliminada_en`) que el §10
  daba por trabajo de una fase futura. No hay SQL nuevo por este lado.
- Y confirma la regla que `js/catalogo-remoto.js` ya cumple: la fusión
  suma y actualiza, jamás borra. Deja de ser un compromiso técnico y
  pasa a ser regla del producto.

**c. Una talla en CERO está fuera de juego, y eso es todo lo que hay que
saber.** No hay dos estados que distinguir: la casilla vacía y el `0` son
lo mismo, en la pantalla y en la cabeza de quien la mira. Una talla nace
cuando alguien escribe un número mayor a cero, y se saca de juego
vaciándola.
- **Debajo, la fila sobrevive con `stock: 0`, y eso es plomería.** Hoy
  `variantes.sincronizarTallas` la borra —y manda `bajas` para que el
  servidor la borre también—, que es lo que causa el problema 9 del §10:
  el otro equipo no puede distinguir «se vació» de «nunca la tuve», y la
  resucita con su stock. Con la fila viva, vaciar es un delta como
  cualquier otro y los dos equipos convergen a cero. **Nadie que use la
  app tiene por qué enterarse de esta distinción.**
- **Y una talla en cero no se lleva al evento.** No entra al
  `openingStock` y no aparece en el conteo del cierre — igual que un
  producto que se quedó en la casa. Sin esta parte, la fila que sobrevive
  se convertiría en un renglón muerto pidiendo que alguien lo cuente,
  cada noche, en cada producto que alguna vez tuvo esa talla.
  - La que **sí** se llevó y se agotó vendiendo se queda en el conteo.
    Confirmar ese cero es exactamente para lo que se cuenta.
- De paso tapa un agujero que ya existía: hoy cambiar el tipo de un
  producto a uno sin tallas puede borrar variantes **con unidades
  adentro**, y por eso `productos.tipoConTallas` tiene la regla de «no se
  colapsa nunca sobre tallas cargadas». Sin borrado, esa regla puede
  aflojarse.
- La contra, dicha entera: **una talla creada por error no se saca más**.
  Queda en cero para siempre. Se acepta porque en cero no se ve en ningún
  lado que importe — ni en la caja, ni en el evento, ni en el informe.

**d. Reversibilidad: se REGISTRA, no se deshace.** Casi todo ya tiene su
reverso en el dominio —una venta se anula, un evento se reabre, un
producto archivado se recupera—. Lo que no lo tiene es editar **stock,
precio o nombre**, que pisan el valor anterior.
- La decisión es que la **bitácora se escriba SIEMPRE**, también editando
  el catálogo entre eventos, con el antes y el después.
- **No** se construye un botón de «Restaurar». Deshacer se hace a mano
  volviendo a tipear el valor: el registro resuelve el problema real, que
  es *no poder saber qué pasó*.
- **Esto obliga a soltar un supuesto viejo:** hoy un `Movement` sólo
  existe con un evento abierto (`conRegistro`), porque cuelga de un
  `shiftId`. Para registrar siempre, la bitácora tiene que poder existir
  **sin evento** — o sea, `shiftId` opcional. Es el agujero que el §10
  pregunta 8 ya había dejado anotado.

**e. La pantalla principal es la de la cuenta, con lo local etiquetado.**
La decisión más grande, y la que hay que construir primero:

> «Cuando uno carga una cuenta aparecen **todos los eventos de la
> cuenta**, y los cargados en el equipo aparecen con una etiqueta de
> **LOCAL** con la opción de cargarlos. Una vez cargados pertenecen
> única y exclusivamente a esa cuenta.»

Tres consecuencias que se dan por acordadas:
- **La lista se arma mezclando dos fuentes**: los eventos del servidor y
  los del equipo. Un evento que está en las dos se muestra una vez, sin
  etiqueta.
- **La carga es por evento, uno por uno.** El botón «subir todo el
  historial» de `historial.js` se parte en una acción por fila.
- **«Exclusivamente» tiene dientes.** Al subirse, el evento queda
  estampado con su sello. Si ese equipo después inicia sesión en **otra**
  cuenta, esos eventos no se pueden volver a subir allá.

### 11.4 Cuándo baja el catálogo

Queda pendiente de decidir con precisión, pero con una restricción dura
ya identificada: **durante un evento abierto no puede bajar solo.** El
stock que muestra la caja tiene que ser estable — una fusión a mitad de
venta cambia unidades bajo el dedo de quien está cobrando. Fuera de un
evento, bajar al entrar es lo correcto.

**Y eso ya vale para el botón de hoy, que no tiene ninguna guarda.**
*Traer el catálogo del sello* se puede apretar con un evento abierto, y
ahí pisa el stock contra el que se va a comparar el conteo del cierre:
la diferencia que aparecería no sería un faltante sino un invento. La
restricción de arriba está escrita para la bajada automática, pero el
peligro no viene de que sea automática — viene de que sea a mitad de
evento. Cuando se decida el *cuándo*, la guarda es la misma para los dos
casos.

**La Fase 5 contestó la mitad, y conviene leerla con cuidado porque se
puede confundir con lo contrario.** Desde que existe `js/refresco.js`,
durante un evento abierto SÍ bajan cambios de catálogo — y eso no rompe
lo de arriba: lo que baja son **operaciones**, y un delta no pisa, se
suma. Lo que sigue sin bajar solo es la **fusión**, que escribe valores
absolutos encima del stock de acá; esa sigue siendo un botón. La
distinción es la misma que separa al §4.2 de todo lo demás, y es la
razón por la que esta fase se pudo hacer sin tocar aquella regla.

### 11.5 Dónde vive el trabajo

**En el §6, como Fase 4.** Acá no, y a propósito: el §6 se presenta como
*el orden en que se construye*, así que una segunda lista de tareas en el
§11 sería un roadmap paralelo — y el que un lector nuevo encuentra
primero es siempre el otro.

Lo que hay que saber para leer aquello:

- **Los números son el orden en que conviene hacerlo.** Por eso la fase
  nueva es la **4** y «dos cajas en el mismo evento» pasó a ser la **5**.
  Va antes no por tamaño sino por dependencia: mientras la pantalla
  principal muestre lo que hay en este notebook, un evento que no subió
  no se ve en ningún lado, y ésa es la deuda que el §1 nombra como el
  problema central. Dos cajas cobrando encima de eso es el piso de arriba
  sin el de abajo.
- **4a tenía una ventana que se cierra**, y era la única. Ya está
  hecha, pero llegó un día tarde: la Fase 3 se publicó y `sql/07` se
  corrió antes, así que ese drenaje ejecutó los borrados que estaban
  esperando. El costo está medido en el §6 y en el encabezado; no
  bloquea nada.
- **4e no depende de nada** y puede adelantarse si conviene.

### 11.6 Lo que sigue pendiente y no cambió

- ~~**Publicar la Fase 3.**~~ **Hecho**, con `sql/01` a `sql/08`
  corridos. Lo que quedó sin publicar es la `4a`, el ajuste del conteo
  del cierre (§10, pregunta 10) y **la Fase 4 entera**. Salen juntos:
  ninguno trae SQL, así que publicar el sitio es todo lo que hay que
  hacer.
- ~~**Dos cajas en el mismo evento.**~~ **Hecha** (Fase 5, sin publicar),
  y con ella el **cierre restringido**. El hueco medido de la Fase 3
  —después de que un equipo cierra, el otro sigue con el evento abierto
  localmente y puede vender adentro— se cerró: el `EVENTO_CERRADO` baja,
  cierra el evento del otro equipo y la pantalla de venta lo dice.

### 11.7 Lo que este §11 dejó sin decidir

Tres cosas, para que no se confundan con acuerdos:

1. ~~**Cuánto se simplifica `js/catalogo-remoto.js`.**~~ **Contestada al
   hacer 4a, y la respuesta fue: nada.** La pregunta suponía que ese
   archivo tenía reglas defensivas de más, escritas para un equipo que
   podía tener razón contra el servidor. Miradas de a una, las cuatro se
   quedan y ninguna por inercia:
   - **Fundir y no reemplazar** dejó de ser un compromiso técnico y pasó
     a ser regla del producto (11.3.b). Es, además, lo que hace segura a
     la 11.3.a: obedecer al servidor solo es inofensivo porque el
     servidor no borra nada.
   - **No bajar con la bandeja sin vaciar** no es desconfianza: el stock
     del servidor es la suma de los deltas que le llegaron, y los que no
     subieron todavía no están en esa suma.
   - **No pisar `createdAt`** es el ancla del tono de cada banda.
   - **El choque de slug** ya estaba exceptuado acá: no es un desacuerdo
     de modelo sino un índice único de IndexedDB.

   Lo único que cambió es la prosa: la *contrapartida* que ese archivo
   declaraba —una talla vaciada en otro equipo volvía a aparecer— dejó de
   existir, porque ahora la fila viene en cero.
2. ~~**Qué pasa al cambiar de cuenta.**~~ **Contestada en 4b, y las dos
   mitades salieron distinto de lo que esta pregunta esperaba.**
   - **El catálogo y el stock: se funden y no se estampan.** Un producto
     no es un hecho, es una herramienta; lo que hace daño al mezclarse
     son las ventas, y esas viajan con su evento, que sí lleva sello.
     Ponerle dueño a cada fila del catálogo sería reconstruir en el
     cliente el aislamiento que ya vive en el servidor — lo que la
     11.3.a prohíbe— y ni siquiera podría terminar en un borrado,
     porque la 11.3.b no lo permite.
   - **La bandeja sin vaciar: no se puede provocar.** `sesion.mjs`
     devuelve **409** a un equipo cuyo `deviceId` ya está registrado
     bajo otro sello, así que nunca llega a tener token de la cuenta
     nueva. Esa guarda estaba escrita desde la Fase 1 por otro motivo, y
     cierra este caso de paso. Es donde la 11.3.a quiere que viva una
     regla: en el servidor.
   - Lo que **sí** llega por este camino es un **respaldo restaurado**
     en la máquina equivocada (§4.22): no trae bandeja —la `outbox` no
     entra al respaldo— sino eventos. Por eso lo que se estampa es el
     evento.
3. **Cuándo baja el catálogo**, con la precisión que el 11.4 todavía no
   tiene. Y ahí hay una segunda restricción además de la del evento
   abierto: no se puede bajar con la bandeja sin vaciar (Fase 3b), así
   que «bajar al entrar» tiene que saber quedarse quieto cuando el equipo
   viene de una noche sin señal.
