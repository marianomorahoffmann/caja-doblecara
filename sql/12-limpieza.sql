-- ============================================================
-- 12 · Limpieza
-- ------------------------------------------------------------
-- Se corre igual que los otros: pegándolo en el editor SQL de Neon, en
-- cada rama. Es idempotente. Primero en dev; en producción, solo cuando
-- esté en main.
--
-- Borra lo que ningún código lee ni escribe: la tabla de la importación
-- del catálogo de antes y las columnas de lo que se ocultaba en un
-- evento. No toca ventas, inventario ni eventos.
-- ============================================================

drop table if exists importacion;

alter table evento drop column if exists bandas_ocultas;
alter table evento drop column if exists productos_ocultos;
