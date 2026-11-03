-- ============================================================
-- 09 · La operación que no se puede aplicar no traba la cuenta
-- ------------------------------------------------------------
-- Se corre en el editor SQL de Neon, en cada rama, ANTES de publicar el
-- código que la usa. Es idempotente.
--
-- Si una operación choca con la base por lo que trae (un monto con
-- decimales en una columna int, por ejemplo), servidor/aplicar.mjs la
-- marca como aplicada con el error acá y sigue con las demás. La
-- operación no se borra: queda en el log para corregirla a mano.
--
--   select seq, tipo, evento_id, error_al_aplicar, payload
--     from operacion where error_al_aplicar is not null order by seq;
-- ============================================================

alter table operacion add column if not exists error_al_aplicar text;
