-- ============================================================
-- 10 · Inventario por evento, packs y movimientos de efectivo
-- ------------------------------------------------------------
-- Se corre igual que los otros: pegándolo en el editor SQL de Neon, en
-- cada rama, ANTES de publicar el código que lo usa. Es idempotente.
--
-- El inventario deja de ser un catálogo del sello y pasa a ser de cada
-- evento: cada banda cuelga de un evento, y sus productos y tallas de
-- ella. Un evento se crea días antes (en armado: creado_en sin
-- abierto_en) y se le abre la caja el día de la tocata.
--
-- OJO: borra el catálogo de antes (las bandas sin evento, con sus
-- productos y tallas). Las ventas no se tocan: cada línea guarda su
-- propio nombre, banda y precio.
-- ============================================================

alter table evento add column if not exists creado_en timestamptz;
alter table evento add column if not exists fecha     date;

alter table banda add column if not exists evento_id uuid references evento(id) on delete cascade;
create index if not exists banda_por_evento on banda (sello_id, evento_id);

delete from banda where evento_id is null;

-- La línea de una venta hecha con un pack lleva su nombre.
alter table venta_item add column if not exists pack_nombre text;

-- Un pack: un precio por una lista de productos ([{productId, cantidad}]).
-- jsonb como stock_apertura: se lee entero, nunca se consulta por adentro.
create table if not exists pack (
  id         uuid primary key,
  sello_id   uuid        not null references sello(id) on delete cascade,
  evento_id  uuid        not null references evento(id) on delete cascade,
  nombre     text        not null,
  precio     int         not null,
  productos  jsonb       not null default '[]'::jsonb,
  creado_en  timestamptz
);
create index if not exists pack_por_evento on pack (sello_id, evento_id);

-- El efectivo que entra o sale de la caja sin ser una venta.
create table if not exists movimiento_caja (
  id          uuid primary key,
  sello_id    uuid        not null references sello(id) on delete cascade,
  evento_id   uuid        not null references evento(id) on delete cascade,
  sentido     text        not null,   -- ENTRA | SALE
  monto       int         not null,
  comentario  text,
  creado_en   timestamptz
);
create index if not exists movimiento_caja_por_evento on movimiento_caja (sello_id, evento_id);
