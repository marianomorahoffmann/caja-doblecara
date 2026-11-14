-- ============================================================
-- 11 · Promociones
-- ------------------------------------------------------------
-- Se corre igual que los otros: pegándolo en el editor SQL de Neon, en
-- cada rama, ANTES de publicar el código que lo usa. Es idempotente.
--
-- Un pack pasa a ser una promoción de tres tipos: CANTIDAD (lleva N de
-- los productos marcados), COMBO (productos exactos, uno de cada uno) o
-- REBAJA (un producto más barato). 'productos' guarda sus grupos
-- ([{cantidad, productos: [ids]}]) y 'precio' el precio o el porcentaje.
-- Los packs de antes quedan con tipo null y la app los lee como siempre.
-- ============================================================

alter table pack add column if not exists tipo   text;
alter table pack add column if not exists premio text;
alter table pack add column if not exists activa boolean not null default true;
