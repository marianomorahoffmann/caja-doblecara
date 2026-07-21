# Caja Doblecara

Punto de venta (POS) offline para vender merch en eventos del Colectivo Doblecara.

## Qué es y cómo se ejecuta

Es una **PWA de archivos estáticos**: HTML, CSS y JavaScript sin build step,
sin framework y sin dependencias de red en tiempo de ejecución.

- **En el evento**: instalada como PWA en el notebook de la caja. Funciona
  100% offline. No requiere Node, Python ni ningún runtime instalado.
- **En desarrollo**: hay que servirla por HTTP, porque los service workers
  y varias APIs del navegador están bloqueados en `file://`.

```bash
python -m http.server 8080 --bind 127.0.0.1
# luego abrir http://localhost:8080
```

El `--bind 127.0.0.1` no es opcional por comodidad: sin él, `http.server`
escucha en toda la red local y Windows pide permiso de firewall.

Python es **solo andamiaje de desarrollo**. El producto final no lo necesita.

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

**Persistencia de datos.** IndexedDB como almacén vivo, más respaldo a
`.json` y export a Excel. Con File System Access (Chrome/Edge) se mantiene
un `ventas.json` real actualizado en una carpeta que elige el usuario.

## Modelo de datos

Alineado deliberadamente con `../pagina_merch/prisma/schema.prisma` (la
tienda online), usando los mismos nombres de campo, para que las ventas de
evento y las de la tienda se puedan cruzar sin traducir nada.

Entidades: `Band`, `Product`, `ProductVariant`, `Sale`, `SaleItem`, `Shift`.

Diferencias respecto de la tienda:
- `Band.commissionPct` — porcentaje que retiene el colectivo. **Varía por
  banda** y se usa en la liquidación del cierre de turno. **No se pide ni se
  muestra en la interfaz de inventario**: es un tema del organizador, no de
  quien atiende la caja. Las bandas se crean con `commissionPct: 0`; se
  ajustará desde donde el organizador lleve las cuentas (Etapa 5). El campo
  sigue en el modelo por paridad con la tienda y para la liquidación.
- Tallas: producto con variantes (`ProductVariant.size`), no un producto por
  talla. Lo que no es ropa lleva una variante única y se comporta igual.
- `Product.type` (POLERA/CD/OTHER) existe en el modelo por paridad con la
  tienda, pero **no se pide en la interfaz de la caja**: acá solo importan
  nombre, precio y tallas. Los productos se crean con `type: 'OTHER'`.
- Tampoco se usa `ProductVariant.priceOverride` en la interfaz: todas las
  tallas de un producto comparten el `basePrice`. El campo queda en null.
- La tienda tiene `Order`/`OrderItem`; la caja tiene `Sale`/`SaleItem`/`Shift`
  propios. Solo `Band`, `Product` y `ProductVariant` comparten nombres de campo.
- `Sale.payments` es un arreglo `[{ method, amount }]`, no un solo campo: así
  una venta puede pagarse mezclando medios (parte efectivo, parte tarjeta). La
  regla es que los montos sumen el total. Con un solo medio, el arreglo trae un
  elemento.

**Capa de datos (`js/db.js`).** Única puerta a IndexedDB; el resto de la app
nunca la toca directo. Decisiones clave:
- **IDs con `crypto.randomUUID()`**, no autoincremento: las ventas se hacen
  offline y podrían cruzarse con la tienda; un UUID no colisiona sin coordinar.
- **Snapshots en cada `SaleItem`** (`productName`, `bandName`, `unitPrice`,
  `commissionPct`): la liquidación usa la comisión y el precio vigentes *al
  momento de vender*. Editar un producto o su comisión no reescribe la historia.
- **`guardarVenta(venta, items)` es atómica**: cabecera e ítems entran en una
  sola transacción sobre dos almacenes. Nunca queda una venta a medias.
- La versión del esquema (`DB_VERSION`) es distinta del `CACHE_VERSION` del SW:
  una versiona la *forma* de la base, la otra los *archivos*. Migraciones en la
  función `migrar`, patrón `switch(oldVersion)` sin `break`.

## Identidad visual

Monocroma, replicando la tienda (`../pagina_merch/app/globals.css`):

- Fondo `#0a0a0a`, texto `#fafafa`, grises de la escala `neutral` de Tailwind
- **El acento es blanco**, no un color. La marca es estrictamente blanco y
  negro (el sello es negro puro o blanco puro).
- El color queda reservado **solo para estados** (verde/ámbar/rojo). Si algo
  aparece coloreado en pantalla, significa "mírame". En una caja durante un
  evento eso es una ventaja operativa, no una decisión estética.

Todos los colores y medidas viven en `css/tokens.css`. Ningún otro archivo
escribe un color literal: siempre `var(--nombre)`.

Assets de marca en `marca/Oficial/`. El que usa la app es
`img/logo-blanco.png` (arte blanco puro sobre transparente).

**Tipografía: pendiente.** El logotipo parece Poppins (la "C" y la "O" son
el mismo círculo, terminales horizontales exactas), pero no está confirmado.
Por ahora se usa una cadena de grotescas del sistema. Cuando se resuelva, la
intención es un sistema de dos fuentes: la de marca para identidad, una de
interfaz para datos, y monoespaciada para montos — las geométricas tienen
dígitos circulares difíciles de distinguir a tamaño chico, y en una caja eso
cuesta plata.

## Estructura

```
index.html              única página; la app es SPA
manifest.webmanifest    hace la app instalable
sw.js                   service worker: cachea todo para offline
css/tokens.css          colores, espaciado, tipografía  ← la marca vive acá
css/app.css             estilos, consumen los tokens
js/db.js                capa de datos: IndexedDB, esquema y acceso ← Etapa 2
js/ui.js                helpers de interfaz: el(), formatearCLP(), generarSlug()
js/bandas.js            dominio de bandas: reglas, validación, guarda de borrado
js/productos.js         dominio de productos: tipos, slug único, borrado en cascada
js/variantes.js         dominio de variantes: tallas, stock, sincronización por grilla
js/turnos.js            dominio de turnos: turno actual (mínimo; se amplía en Etapa 5)
js/ventas.js            dominio de ventas: snapshots, descuento de stock, venta atómica
js/vista-productos.js   pantalla "Inventario": todo en una página, agrupado por banda
js/vista-caja.js        pantalla "Caja": catálogo + carrito, cobro y descuento de stock
js/app.js               diagnóstico, router y punto de entrada
img/                    assets usados por la app
icons/                  íconos PWA generados desde el logo
marca/                  assets originales de marca (no los usa la app)
```

## Convenciones

- Español en interfaz, comentarios y nombres de variables de dominio.
- Comentarios que expliquen **por qué**, no qué. Este proyecto se está
  usando también para aprender desarrollo web.
- Sin dependencias externas en runtime. Cualquier librería (ej. SheetJS para
  el Excel) se empaqueta localmente, nunca por CDN: rompería el modo offline.
