# Publicar la app

## Por qué hace falta un hosting con HTTPS

Para probar en celulares y otros equipos **no alcanza con abrir la IP local**
(`http://192.168.x.x:8080`). Los service workers exigen un "origen seguro", y
solo hay dos: `https://` y `localhost`. Una IP de red local por HTTP **no**
califica.

Consecuencia concreta: por la red local la app se ve y se puede usar, pero
**no** funciona el modo offline, **no** se puede instalar como PWA, y en
Chrome ni siquiera arranca IndexedDB en algunos casos. O sea, no estarías
probando lo que importa.

Por eso, para probar de verdad: publicar en un hosting con HTTPS.

## 1. Armar el paquete

```bash
python publicar.py
```

Deja todo en `publicar/` (~540 KB). El script:

- Copia solo lo que la app necesita para correr.
- **Deja afuera `marca/`** — 1,5 MB de originales de la marca del colectivo,
  que la app no usa y que no tienen por qué quedar accesibles en una URL
  pública. También quedan afuera `CLAUDE.md`, `.claude/` y este archivo.
- Omite fuentes que el CSS todavía no use (peso muerto).
- **Verifica que exista cada archivo del `PRECACHE`** antes de copiar. Si
  falta uno, aborta con un error: publicar con un archivo faltante hace que
  `cache.addAll` falle entero, el service worker no se instale, y la app se
  quede sin modo offline.

## 2. Subirlo

**Se publica solo, desde GitHub.** El sitio está conectado al repo: cada push a
`main` dispara el build que describe `netlify.toml` (`python3 publicar.py`) y
Netlify sirve lo que quedó en `publicar/`.

```bash
git push
```

> ⚠️ **Arrastrar `publicar/` a Netlify ya no alcanza.** Desde que existe la API
> (`netlify/functions/`, ver más abajo), un deploy manual sube **solo los
> archivos estáticos**: las funciones se empaquetan durante el build, y
> arrastrar una carpeta no ejecuta ningún build. El sitio quedaría sin `/api/*`
> y sin ningún error visible hasta que algo lo llame.

Entonces `python publicar.py` corriéndolo a mano sirve para una sola cosa: ver
qué se va a publicar, y que la verificación del `PRECACHE` falle acá y no en el
build.

> ⚠️ Publicar deja la app accesible en internet para cualquiera que tenga la
> URL. Hoy no hay datos adentro (las ventas viven en el navegador de cada
> dispositivo, no en el servidor), pero sí queda pública la interfaz y los
> logos que están en `img/`.

## 3. Probar en los dispositivos

Abrir la URL en cada equipo. En Chrome/Edge de Android y en Safari de iOS
aparece la opción de **instalar** o "Agregar a pantalla de inicio". Una vez
instalada, funciona sin señal.

El panel de **Configuración** tiene el diagnóstico: si todo está en verde, ese
dispositivo puede operar offline. Los chequeos corren al arrancar la app y se
rehacen cada vez que se abre el panel.

> **Cada dispositivo tiene su propia base de datos.** Los datos viven en el
> navegador de cada equipo; no se sincronizan entre sí. Para pasar datos de
> uno a otro está el respaldo `.json` de la pantalla Datos.

## 4. Publicar una versión nueva

1. **Subir `CACHE_VERSION` en `sw.js`.** Sin esto los equipos siguen viendo
   la versión vieja para siempre.
2. `git push`

**Para confirmar que el deploy entró, preguntarle al propio servidor:**

```bash
curl -s https://<sitio>/api/salud
```

Contesta `{"ok":true,"entorno":"production","deploy":"…","base":"viva"}`. El
`deploy` es el id del deploy publicado, y se busca tal cual en la pestaña
**Deploys** del sitio. Si no es el que acabás de subir, el build todavía no
terminó o falló, y el log está ahí mismo.

**No dice el commit, y no es un olvido.** Netlify define `COMMIT_REF` durante
el *build* y no lo pasa al runtime de las funciones, así que una función no
tiene forma de saber de qué commit salió. Lo que sí llega es el id del deploy,
que contesta la misma pregunta con un rodeo de un click.

Que la app haya recibido los archivos nuevos es otra pregunta, y se contesta
aparte:

```bash
curl -s https://<sitio>/sw.js | grep CACHE_VERSION
```

En los dispositivos aparece el aviso "Hay una versión nueva"; al tocar
"Actualizar ahora" entra la nueva. **Nunca se actualizan solos** — `sw.js` no
llama a `skipWaiting()` a propósito, para que una versión nueva no entre a
mitad de un evento.

**El panel del operador (`/panel/`) es la excepción: se actualiza solo.** No
está en el precache y `sw.js` lo deja pasar sin tocarlo, así que cada visita
trae la versión publicada. Es lo correcto para lo que es —una página que se
lee con internet o no se lee— y de paso significa que un cambio que solo toca
`panel/` no obliga a subir `CACHE_VERSION`.

### La única versión que puede dejar una caja sin arrancar

Desde el login obligatorio (`SINCRONIZACION.md` §4.9), **un equipo que nunca
inició sesión no abre la app sin internet**: el token lo emite el servidor y no
hay forma de fabricarlo del lado del navegador. Un equipo que ya entró alguna
vez no vuelve a pasar por ahí nunca —el token no vence, y la comprobación lee
la base local y nada más—, así que el riesgo es exclusivamente el de un equipo
nuevo, o uno al que alguien le cerró la sesión.

De ahí la regla, que es de calendario y no de código:

- **Un equipo se estrena con señal, y no el día del evento.** Se abre la app,
  se inicia sesión y se acepta la subida del historial (§4.21). Después ese
  notebook arranca offline para siempre.
- **Cerrar sesión desde Configuración deja el equipo del lado de afuera.** La
  pantalla lo advierte antes. No borra ninguna venta, pero para volver a entrar
  hacen falta la contraseña y una conexión.

Que `sw.js` no llame a `skipWaiting()` ya juega a favor: una versión nueva se
queda esperando a que alguien apriete "Actualizar", así que nadie se topa con
esto en medio de una tocata por sorpresa. El riesgo real es apretar ese botón
en mal momento, en un equipo que todavía no tiene cuenta.

## 5. La API

Once endpoints, todos bajo la misma regla de enrutado de `netlify.toml`:

| | |
|---|---|
| `GET /api/salud` | Sin token. Dice que existe, en qué contexto corre y si Postgres responde |
| `POST /api/sesion` | Usuario y contraseña → un token propio de ese equipo (§4.8). Con límite de intentos: 10 fallos por usuario o 20 por IP en 15 minutos, y quince minutos de espera |
| `POST /api/operaciones` | Con `Authorization: Bearer`. Recibe la cola de un equipo, y desde la Fase 3a la **aplica** a las tablas del estado (`servidor/aplicar.mjs`). Un lote vacío es válido: pide drenar lo que quedó pendiente |
| `POST /api/historial` | Con `Authorization: Bearer`. Carga a la cuenta un evento que el servidor no conoce (§4.21): el evento con sus ventas y su bitácora y —si es el primer equipo— el catálogo. Desde la Fase 4d se llama de a un evento, desde su fila de la lista |
| `POST /api/latido` | Con `Authorization: Bearer`. Cada cinco minutos, cómo está un equipo: versión, espacio, cuánto le falta subir y cómo le fue al diagnóstico (§4.25). No necesitó migración: las columnas ya estaban en `sql/01` |
| `GET /api/cuenta` | Con `Authorization: Bearer`. Solo lee: los equipos del sello con su último latido, lo que quedó guardado y **los eventos de la cuenta** (hasta 200), que desde la Fase 4c son los que lista la pantalla principal de la caja. El único con token que es GET, por eso mismo |
| `GET /api/catalogo` | Con `Authorization: Bearer`. El catálogo del sello para un equipo que no lo tiene (Fase 3b). Baja un árbol completo o no baja: un producto cuya banda todavía es un esqueleto no viaja |
| `GET /api/eventos` | Con `Authorization: Bearer`. Sin parámetros, el evento **abierto** del sello para unirse a él (Fase 3c). Con `?id=<uuid>`, **ese** evento entero: su arqueo, sus ventas con sus líneas y su bitácora — que es lo que hace falta para abrir un evento que hizo otro notebook e imprimir su informe. No lista: para eso está `/api/cuenta`, y dos endpoints que contestan lo mismo algún día contestan distinto |
| `GET /api/cambios` | Con `Authorization: Bearer`. Lo que hicieron los OTROS equipos desde una `seq` (Fase 5): el log hacia abajo, en operaciones y no en filas, para que dos cajas vendan del mismo stock sin pisarse. Sin `?desde` no manda nada — es "ponete en hora". Filtra las del equipo que pregunta: sus deltas ya están aplicados de su lado |
| `POST /api/operador-sesion` | El login del rol que administra el servicio (§4.12). Otra tabla que la de los sellos, y su sesión **sí vence**: 30 días |
| `GET /api/operador-sellos` | Con token de operador. La portada del panel: todos los sellos con sus equipos, sus operaciones y su último evento |
| `POST /api/operador-equipo` | Con token de operador. Lo **único** que el operador escribe: el nombre de un equipo y su baja (§4.8). Cada cambio deja su fila en `acceso_operador` |

**Y una línea que no es un endpoint nuevo:** `GET /api/cuenta?sello=<id>`, con
token de **operador**, contesta lo mismo para el sello que se le pida. Es la
única excepción del proyecto a «el sello sale del token» (§4.11), existe porque
el trabajo del operador es justamente mirar sellos ajenos, y **cada visita queda
registrada** en `acceso_operador`. Un token de caja que intente nombrar un sello
—aunque sea el suyo— recibe un 403.

**Probarlos sin publicar:**

```bash
node probar-api.mjs
```

Importa las funciones y las llama acá mismo, con peticiones armadas a mano,
contra la base que diga el `.env`. Lo único que no prueba es el enrutado de
`/api/*` y el empaquetado de Netlify, que ya quedaron probados con
`/api/salud`. **Escribe en la base** (crea dos sellos de prueba y los borra),
así que corrélo contra `dev`.

### GET /api/salud

Contesta que existe, en qué contexto corre, qué deploy es y si Postgres le
responde. Es la Fase 0 de `SINCRONIZACION.md`.

```json
{ "ok": true, "entorno": "production", "deploy": "6f2c…", "base": "viva" }
```

`ok` es de la **función**, nunca de la base: si dice `true` con
`"base": "caida"`, el sitio está bien y lo que hay que ir a despertar es
Postgres. `base` también puede decir `sin configurar`, que quiere decir que a
ese contexto de deploy le falta la variable `DATABASE_URL`.

**`entorno` es el campo que más conviene mirar antes de hacer algo grande.**
Como `DATABASE_URL` tiene un valor distinto por contexto, es lo que dice
**contra qué base** está hablando ese servidor: `production` es la de verdad,
`deploy-preview` y `branch-deploy` son la rama `dev` de Neon. Corriendo local
dice `local`. El motivo real del
fallo **no** viaja en la respuesta —el endpoint es público y sin token— sino al
log de la función, en la pestaña **Functions** del sitio.

- **El código vive en `netlify/functions/`** y no pasa por `publicar.py`: no
  son archivos que se sirven, son código que Netlify empaqueta aparte desde el
  repo. Por eso tampoco están en el `PRECACHE` de `sw.js`.
- **`package.json` es solo del servidor.** Netlify instala esas dependencias
  antes de correr `publicar.py`. La app no usa ninguna: sigue siendo archivos
  estáticos sin build step, y por eso `publicar.py` tampoco lo copia.
- **`DATABASE_URL` tiene un valor por contexto**: producción apunta a la rama
  de verdad de Neon, los deploy previews y los branch deploys a la rama `dev`.
  Si alguna vez ves `"base": "sin configurar"` en un preview, es esa variable
  la que falta en ese contexto.
- **El nombre del archivo es la ruta.** `netlify.toml` reescribe `/api/*` a
  `/.netlify/functions/:splat` con una sola regla, así que un endpoint nuevo es
  un archivo nuevo y nada más.
- **El service worker no guarda nada bajo `/api/`.** Es la única excepción a
  "cache first" en toda la app, y está explicada en `sw.js`.

**Probar la cadena de conexión sin publicar:**

```bash
node probar-base.mjs
```

Lee `DATABASE_URL` del archivo `.env` de la carpeta (que git ignora) y le hace
un `select 1` a la base. Dice `viva` o `caida`, y avisa si la cadena no es la
*pooled* — que es el error que **no** falla acá y recién revienta en
producción, cuando varias funciones a la vez agotan las conexiones de Postgres.

Contesta una pregunta distinta de la de `/api/salud`: esta es *"¿la credencial
que tengo sirve?"*, aquella es *"¿el sitio publicado llega a la base?"*. La
segunda depende además de que la variable esté bien puesta en Netlify, y eso
solo se sabe desplegando.

> **Para tener la API en local, `node servidor-local.mjs`.** Sirve los
> archivos y además corre las funciones bajo `/api/*`, contra la base que diga
> el `.env`. Importa las **mismas** funciones que Netlify va a correr — no hay
> una segunda implementación de ningún endpoint, que es la regla: dos
> implementaciones del mismo endpoint terminan discrepando justo cuando
> importa.
>
> `python -m http.server` sigue sirviendo para trabajar solo el cliente, pero
> ahí **la API no existe**: `/api/salud` responde 404 y el diagnóstico muestra
> *"El servidor no responde"* en ámbar. Es cierto, no es un error, y no
> enciende la franja roja: un servidor caído es una degradación
> (`SINCRONIZACION.md` §4.24).

## Montar la base por primera vez

Son dos pasos, y ninguno lo hace un script solo. Es a propósito: crear el
esquema y crear una cuenta son de las cosas que conviene hacer mirando.

**1 · El esquema.** Los archivos de `sql/` se corren *a mano*, en orden, en el
editor SQL de Neon. Se copia el contenido, se pega y se corre. Son idempotentes
(`if not exists`), así que correr uno dos veces no rompe nada — la duda "¿lo
habré corrido ya?" va a aparecer.

> **Esto vale también para una base que ya existe.** Los archivos nuevos hay
> que correrlos igual, en las dos ramas, y antes de que se publique el código
> que los necesita. `probar-api.mjs` lo comprueba de entrada y dice cuál falta,
> en vez de dejar que las pruebas revienten con un error crudo de Postgres.

> **No hay herramienta de migraciones, y es una decisión.** Una que aplica sola
> lo que encuentra es cómoda hasta el día que aplica un `DROP` sobre las ventas
> de un evento. Con pocos archivos, leerlos antes de correrlos sale más barato
> que la herramienta.

**2 · Las cuentas.** En la carpeta del proyecto:

```bash
node hash-clave.mjs
```

Pregunta primero de cuál de las dos se trata —un **sello**, que es quien vende,
o el **operador**, que administra el servicio (§4.12)—, después el nombre, el
usuario y la contraseña (dos veces, sin mostrarla), y escupe un `insert` listo
para pegar en Neon.

> **Necesita una terminal de verdad.** Para ocultar lo que se tipea hay que
> ponerla en modo crudo, y eso no funciona a través de otro programa. Corrélo
> directamente en PowerShell; si no puede, lo dice y no sigue.

> **La contraseña se tipea ahí y no sale de esa máquina.** Lo que se guarda en
> la base es una *huella*: un número calculado a partir de la contraseña, del
> que no se puede volver atrás (`servidor/clave.mjs`). Por eso nadie más puede
> crear la cuenta por vos — para calcular la huella hay que tipear la
> contraseña, y esa contraseña no puede pasar por un chat, un correo ni el
> historial de comandos.
>
> La huella tampoco conviene andar pegándola por ahí, pero si se filtra no
> sirve para entrar.

**Y ojo con cuál base.** `DATABASE_URL` tiene un valor por contexto, así que la
rama de producción y la rama `dev` de Neon son dos bases distintas y **cada una
necesita su propio esquema y su propia cuenta**. `curl -s <sitio>/api/salud` dice
en qué entorno está parado un servidor.

## Simular una red mala

Cualquier pantalla acepta un parámetro que le empeora la conexión a la app:

| | |
|---|---|
| `?red=off` | sin conexión |
| `?red=lenta` | cada petición tarda tres segundos |
| `?red=intermitente` | falla una de cada tres |
| `?red=corta` | la petición **llega** y se procesa; la respuesta se pierde |

`?red=corta` es el importante: los otros tres fallan antes de que el servidor
se entere, así que del otro lado no pasó nada. Este deja que la operación se
aplique y recién ahí tira la respuesta, o sea que prueba lo único que hay que
probar de un reintento — que no duplique.

**No sobrevive a una recarga**, y por eso se eligió la URL en vez de una tecla
escondida: no hay forma de llegar a un evento con el modo de prueba encendido.
La app instalada arranca desde el `start_url` del manifest, que no lo lleva.

## Sobre el archivo `_headers`

Va en la raíz del paquete y lo lee Netlify (y Cloudflare Pages). Marca todo
como `no-cache`, que **no** significa "no guardes" sino "guarda, pero
pregunta antes de usar".

Importa porque los archivos no llevan hash en el nombre (siempre son
`css/app.css`, `js/db.js`...). Si el CDN se guardara una copia por un año, al
publicar una versión nueva el service worker pediría los archivos y recibiría
los viejos — exactamente el bug que nos mordió en desarrollo: subir la versión
y seguir viendo lo de antes.

El costo es nulo: la app se descarga una vez y de ahí en adelante la sirve el
service worker desde su propio caché.

## Sobre `NODE_VERSION` en `netlify.toml`

El build es Python; Node solo lo necesita el empaquetado de las funciones. La
versión está fijada a propósito: el día que Netlify cambie su valor por
defecto, esto no se entera. Una función que deja de compilar sola, en un
proyecto que se toca cada varios meses, es de las cosas más caras de
diagnosticar.
