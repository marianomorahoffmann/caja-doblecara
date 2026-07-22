# Fuentes empaquetadas

Acá van los archivos de fuente que la app usa. **Se empaquetan dentro del
proyecto a propósito**: la caja funciona sin internet, así que no puede pedirle
las fuentes a Google Fonts en tiempo de ejecución — eso rompería justamente lo
que la hace servir en un evento sin señal.

## Cuál es la fuente de marca

**Special Gothic Expanded**, en Regular y SemiBold — confirmado: son las del
logotipo. (Durante un tiempo se sospechó que era Poppins; no lo es.)

## Qué falta poner acá

```
fonts/special-gothic-expanded-400.woff2
fonts/special-gothic-expanded-600.woff2
```

`.woff2` y no `.ttf`: pesa cerca de la mitad y lo entienden todos los
navegadores modernos.

**Para una prueba rápida sirve cualquier formato.** Los navegadores también
leen `.ttf` y `.otf` vía `@font-face`; pesan más, nada más. Si la fuente se
queda, ahí conviene convertirlos a `.woff2`.

## De dónde sacarlos

- Si está publicada en Google Fonts, se bajan los `.woff2` con
  google-webfonts-helper (`gwfh.mranftl.com`), eligiendo charset `latin` y los
  estilos 400 y 600.
- Si no, se le piden a quien hizo el logotipo: los archivos de la fuente
  suelen venir en el kit de marca.

⚠️ **Antes de empaquetarla, revisar la licencia.** Una fuente comprada o
cedida para un logo no siempre permite incrustarla en una aplicación web. Si
es de licencia abierta (SIL OFL) no hay problema.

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

Special Gothic Expanded es una **gótica de display, y encima expandida**. Eso
define dónde sirve y dónde estorba.

**En los montos, nunca.** Sus dígitos están pensados para verse grandes en un
afiche, no a 14 px en una fila de precios. En una caja, con gente esperando y
poca luz, un `8` que se lee como `0` cuesta plata. Los montos van siempre con
la monoespaciada (`--font-mono`), donde todos los dígitos miden lo mismo y las
cifras se alinean en columna.

**En la interfaz, tampoco.** "Expanded" quiere decir letras anchas: los
nombres de productos y bandas ocuparían mucho más espacio y empezarían a
cortarse en dos líneas. La pantalla de caja se vuelve más difícil de leer de
un vistazo, que es exactamente lo contrario de lo que hace falta.

**Sí va** en el título del header y, si convence, en los encabezados de
sección. Ahí es donde una fuente de marca hace su trabajo: dar identidad,
no transportar datos.
