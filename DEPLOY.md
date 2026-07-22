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

Deja todo en `publicar/` (~356 KB). El script:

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

**Netlify Drop** (lo más rápido): entrar a `app.netlify.com/drop` y arrastrar
la carpeta `publicar/`. Da una URL `https://algo.netlify.app` en segundos.
Hace falta una cuenta gratis para conservar el sitio.

Cualquier hosting de archivos estáticos con HTTPS sirve igual: Cloudflare
Pages, Vercel, GitHub Pages.

> ⚠️ Publicar deja la app accesible en internet para cualquiera que tenga la
> URL. No hay datos adentro (las ventas viven en el navegador de cada
> dispositivo, no en el servidor), pero sí queda pública la interfaz y los
> logos que están en `img/`.

## 3. Probar en los dispositivos

Abrir la URL en cada equipo. En Chrome/Edge de Android y en Safari de iOS
aparece la opción de **instalar** o "Agregar a pantalla de inicio". Una vez
instalada, funciona sin señal.

La pantalla de **Inicio** hace el diagnóstico: si todo está en verde, ese
dispositivo puede operar offline.

> **Cada dispositivo tiene su propia base de datos.** Los datos viven en el
> navegador de cada equipo; no se sincronizan entre sí. Para pasar datos de
> uno a otro está el respaldo `.json` de la pantalla Datos.

## 4. Publicar una versión nueva

1. **Subir `CACHE_VERSION` en `sw.js`.** Sin esto los equipos siguen viendo
   la versión vieja para siempre.
2. `python publicar.py`
3. Arrastrar `publicar/` **a la pestaña Deploys del sitio ya existente**:
   app.netlify.com → el sitio → **Deploys** → la zona que dice *"Need to
   update your site? Drag and drop your site output folder here"*.

> ⚠️ **No usar `app.netlify.com/drop` para actualizar.** Esa página crea un
> sitio NUEVO cada vez, con una URL aleatoria. El sitio de siempre queda
> intacto con la versión vieja, y como la app sigue abriendo sin errores,
> parece que el deploy "no hizo nada" cuando en realidad fue a otro lado.
> `/drop` sirve solo la primera vez.

Para confirmar que entró, pedir un archivo que solo exista en la versión
nueva (por ejemplo `https://<sitio>.netlify.app/js/instalar.js`). Si
responde "Page not found", el deploy no llegó a ese sitio.

En los dispositivos aparece el aviso "Hay una versión nueva"; al tocar
"Actualizar ahora" entra la nueva.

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

## Automatizar (opcional, más adelante)

Si el repo se publica en GitHub, Netlify se puede conectar directo y
republicar solo en cada push. Requiere que el sitio sirva desde `publicar/`,
o mover la exclusión de `marca/` a la configuración del build.
