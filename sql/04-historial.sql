-- ============================================================
-- 04 · El historial: eventos, ventas y catálogo
-- ------------------------------------------------------------
-- Se corre igual que los otros: pegándolo en el editor SQL de Neon, en
-- cada rama.
--
-- ------------------------------------------------------------
-- Por qué estas tablas y no más filas en 'operacion'
-- ------------------------------------------------------------
-- La tabla 'operacion' guarda QUÉ SE HIZO, en orden, tal como lo mandó
-- cada equipo. Es perfecta para eso y sirve para reconstruir cualquier
-- cosa, pero contestar "¿cuánto vendió este sello en agosto?" obligaría
-- a leer el log entero y aplicarlo mentalmente cada vez.
--
-- Estas tablas son el RESULTADO de aplicar ese log: el estado ya armado
-- (§5.2). Es lo que va a leer el panel, y es donde aterriza la
-- importación del historial.
--
-- La importación del historial NO es un log de operaciones, y eso está
-- decidido a propósito (§4.21): los eventos cerrados son inmutables, y
-- fabricar operaciones sintéticas para algo que ya pasó —"esta venta de
-- hace tres meses ocurrió ahora"— sería trabajo inventado que además
-- mentiría sobre cuándo pasaron las cosas.
--
-- ------------------------------------------------------------
-- Todo lleva sello_id, incluso lo que ya cuelga de algo que lo tiene
-- ------------------------------------------------------------
-- 'venta_item' cuelga de 'venta', que cuelga de 'evento', que tiene su
-- sello. Repetirlo parece redundante y no lo es: §4.11 dice que TODA
-- consulta filtra por el sello del token, y con la columna en la propia
-- tabla ese filtro es directo y no depende de acordarse de escribir el
-- join. Un olvido en un join es una consulta que devuelve datos de otro
-- sello; un olvido en un WHERE con la columna al lado es una consulta
-- que no compila contra la costumbre del resto del código.
--
-- ------------------------------------------------------------
-- Los nombres
-- ------------------------------------------------------------
-- Castellano y snake_case, como el resto del servidor. Del lado del
-- cliente el modelo calca los nombres de la tienda online (Shift, Sale,
-- SaleItem), y adentro de 'operacion.payload' se guardan tal cual —eso
-- es lo que mandó el equipo y no se toca—. Acá se traduce una vez, en la
-- importación, y de ahí en adelante el servidor habla su propio idioma.
-- ============================================================


-- ------------------------------------------------------------
-- banda / producto / variante — el catálogo
-- ------------------------------------------------------------
-- El catálogo lo importa SOLO EL PRIMER EQUIPO (§4.21). Los que vienen
-- después adoptan el del sello. No es una limitación técnica sino lo
-- correcto: hay un solo stock físico, y si los dos importaran quedarían
-- bandas y productos duplicados con el mismo nombre y distinto id.
-- ------------------------------------------------------------
create table if not exists banda (
  id          uuid primary key,           -- el del cliente
  sello_id    uuid        not null references sello(id) on delete cascade,
  nombre      text        not null,
  slug        text,
  activa      boolean     not null default true,
  creada_en   timestamptz
);
create index if not exists banda_por_sello on banda (sello_id);

create table if not exists producto (
  id            uuid primary key,
  sello_id      uuid        not null references sello(id) on delete cascade,
  banda_id      uuid        references banda(id) on delete cascade,
  nombre        text        not null,
  slug          text,
  precio_base   int,
  tipo          text,
  activo        boolean     not null default true,
  creado_en     timestamptz,
  actualizado_en timestamptz
);
create index if not exists producto_por_sello on producto (sello_id);
create index if not exists producto_por_banda on producto (banda_id);

create table if not exists variante (
  id            uuid primary key,
  sello_id      uuid        not null references sello(id) on delete cascade,
  producto_id   uuid        references producto(id) on delete cascade,
  talla         text,       -- null = variante única (lo que no es ropa)
  color         text,
  color_hex     text,
  -- El stock es lo único de esta tabla que cambia solo. Hoy llega con la
  -- importación; desde la Fase 3 lo mueven los STOCK_DELTA, que se SUMAN
  -- en vez de pisarse (§4.2) — que es toda la razón de que las
  -- operaciones sean operaciones.
  stock         int         not null default 0,
  precio_propio int         -- priceOverride, hoy siempre null
);
create index if not exists variante_por_sello on variante (sello_id);
create index if not exists variante_por_producto on variante (producto_id);


-- ------------------------------------------------------------
-- evento — el Shift del cliente
-- ------------------------------------------------------------
-- Los eventos los importa CADA equipo, al revés del catálogo. Se
-- fusionan por id sin chocar —son UUID— y son autosuficientes: un evento
-- cerrado no necesita el catálogo para nada, porque cada línea de venta
-- lleva fotografiados el nombre del producto, el de la banda, el precio
-- y el tipo.
-- ------------------------------------------------------------
create table if not exists evento (
  id             uuid primary key,
  sello_id       uuid        not null references sello(id) on delete cascade,
  titulo         text,
  abierto_en     timestamptz,
  cerrado_en     timestamptz,   -- null = abierto

  -- Lo que se declara al abrir (§4.19).
  efectivo_inicial int,
  comision_pct     numeric(5,2),

  -- Y lo que se cuenta al cerrar.
  efectivo_contado int,
  diferencia       int,

  /* Tres cosas que del lado del cliente son arreglos y acá quedan como
     jsonb en vez de tablas propias. No se consultan por adentro: se
     leen enteras cuando se mira un evento, y se guardan porque sin
     ellas el arqueo no se puede reconstruir. Partirlas en tablas sería
     tres joins para nunca preguntarles nada. */
  orden_bandas   jsonb,        -- bandOrder: qué banda va arriba en la caja
  stock_apertura jsonb,        -- la foto del inventario al abrir
  stock_cierre   jsonb,        -- y la del conteo al cerrar

  importado_en   timestamptz not null default now()
);
create index if not exists evento_por_sello on evento (sello_id, abierto_en desc);


-- ------------------------------------------------------------
-- venta / venta_item
-- ------------------------------------------------------------
create table if not exists venta (
  id           uuid primary key,
  sello_id     uuid        not null references sello(id) on delete cascade,
  evento_id    uuid        references evento(id) on delete cascade,
  total        int         not null,

  -- Un arreglo [{method, amount}]: una venta puede pagarse mezclando
  -- medios, y la regla es que los montos sumen el total.
  pagos        jsonb       not null default '[]'::jsonb,

  creada_en    timestamptz,

  /* Anular no borra: marca. El informe necesita ver que la venta existió
     y se anuló. 'motivo_anulacion' distingue los dos hechos que antes se
     confundían: REFUND (el cliente devolvió, el dinero salió) de ERROR
     (se registró algo que nunca pasó, no hay dinero que mover). */
  anulada_en   timestamptz,
  motivo_anulacion text,
  devoluciones jsonb       not null default '[]'::jsonb
);
create index if not exists venta_por_evento on venta (sello_id, evento_id);

create table if not exists venta_item (
  id            uuid primary key,
  sello_id      uuid       not null references sello(id) on delete cascade,
  venta_id      uuid       not null references venta(id) on delete cascade,

  /* Los ids del catálogo son solo referencias, SIN foreign key. Es a
     propósito: un producto se puede borrar, y borrarlo no puede
     llevarse por delante las ventas que lo mencionan. Justamente por eso
     al lado van los snapshots. */
  producto_id   uuid,
  variante_id   uuid,

  /* Las fotos del momento de vender. Editar o borrar un producto no
     reescribe la historia, que es lo que después cuenta el informe. El
     tipo entra por lo mismo: si un producto se reclasifica, el icono del
     informe tiene que seguir siendo el de lo que se vendió. */
  producto_nombre text,
  producto_tipo   text,
  variante_desc   text,
  banda_nombre    text,
  banda_id        uuid,

  cantidad      int        not null,
  precio_unit   int        not null
);
create index if not exists venta_item_por_venta on venta_item (venta_id);
create index if not exists venta_item_por_banda on venta_item (sello_id, banda_id);


-- ------------------------------------------------------------
-- movimiento — la bitácora del catálogo
-- ------------------------------------------------------------
-- 'desde' y 'hasta' son text y no int porque no siempre son números: un
-- movimiento de tipo NOMBRE guarda el nombre viejo y el nuevo. Un int
-- serviría para cuatro de los cinco tipos, que es la peor cantidad.
-- ------------------------------------------------------------
create table if not exists movimiento (
  id             uuid primary key,
  sello_id       uuid       not null references sello(id) on delete cascade,
  evento_id      uuid       references evento(id) on delete cascade,
  tipo           text       not null,   -- ALTA | BAJA | STOCK | PRECIO | NOMBRE
  producto_nombre text,
  banda_nombre   text,
  talla          text,
  desde          text,
  hasta          text,
  motivo         text,
  creado_en      timestamptz
);
create index if not exists movimiento_por_evento on movimiento (sello_id, evento_id);


-- ------------------------------------------------------------
-- Qué equipos ya importaron
-- ------------------------------------------------------------
-- La importación se corre UNA VEZ POR EQUIPO (§4.21). El cliente también
-- se lo anota, pero anotarlo solo allá no alcanzaría: restaurar un .json
-- o limpiar el navegador borraría esa marca y la oferta volvería a
-- aparecer. Acá queda, y de paso sirve para saber quién trajo el
-- catálogo.
-- ------------------------------------------------------------
create table if not exists importacion (
  dispositivo_id uuid primary key references dispositivo(id) on delete cascade,
  sello_id       uuid        not null references sello(id) on delete cascade,
  eventos        int         not null default 0,
  ventas         int         not null default 0,
  trajo_catalogo boolean     not null default false,
  terminada_en   timestamptz not null default now()
);
create index if not exists importacion_por_sello on importacion (sello_id);
