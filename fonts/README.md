# Fuentes empaquetadas

Acá van los archivos de fuente que la app usa. **Se empaquetan dentro del
proyecto a propósito**: la caja funciona sin internet, así que no puede pedirle
las fuentes a Google Fonts en tiempo de ejecución — eso rompería justamente lo
que la hace servir en un evento sin señal.

## Qué falta poner acá

Dos archivos, en formato `.woff2`:

```
fonts/poppins-400.woff2
fonts/poppins-600.woff2
```

`.woff2` y no `.ttf`: pesa la mitad y lo entienden todos los navegadores
modernos. Un `.ttf` de Poppins pesa ~150 KB; el `.woff2`, ~35 KB.

## De dónde sacarlos

Poppins es de licencia abierta (SIL Open Font License), así que se puede
empaquetar sin problema.

**La forma fácil** — google-webfonts-helper (`gwfh.mranftl.com/fonts/poppins`):
elegir charset `latin`, marcar los estilos `400` y `600`, descargar el zip y
sacar los `.woff2`.

**La forma manual** — abrir en el navegador:

```
https://fonts.googleapis.com/css2?family=Poppins:wght@400;600&display=swap
```

Devuelve un CSS con las URLs de los `.woff2` adentro; se descargan de ahí.

> Ojo: bajar la familia desde `fonts.google.com` da archivos `.ttf`, que habría
> que convertir. Por eso conviene cualquiera de las dos vías de arriba.

## Qué pasa cuando estén

Con los archivos en su lugar hay que hacer tres cosas (son pocas líneas):

1. `@font-face` en `css/tokens.css` apuntando a estos archivos.
2. Un token `--font-marca` que los use, aplicado al título y a los encabezados.
3. Agregar los dos archivos a `PRECACHE` en `sw.js` y subir `CACHE_VERSION`.

⚠️ El paso 3 es obligatorio: si los archivos no están precacheados, la app
pierde la tipografía apenas se queda sin conexión.

⚠️ Y al revés: **no agregar a `PRECACHE` archivos que no existan**. El
`cache.addAll` del service worker falla entero si uno solo devuelve 404, y ahí
se cae la instalación del service worker — o sea, se pierde el modo offline
completo. Por eso el precache de las fuentes se agrega recién cuando los
archivos ya están.

## Dónde NO va la fuente de marca

En los **montos**. Poppins es una geométrica: sus dígitos son muy circulares y
a tamaño chico se confunden entre sí (el `0` con el `8`, el `3` con el `8`).
En una caja, con gente esperando y poca luz, eso cuesta plata. Los montos
siguen con la monoespaciada (`--font-mono`), donde todos los dígitos miden lo
mismo y las cifras se alinean en columna.

La fuente de marca es para la identidad: el título y los encabezados.
