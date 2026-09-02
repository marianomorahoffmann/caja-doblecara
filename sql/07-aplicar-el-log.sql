-- ============================================================
-- 07 · Aplicar el log: qué operación ya se materializó
-- ------------------------------------------------------------
-- Se corre igual que los otros: pegándolo en el editor SQL de Neon, en
-- cada rama. Es idempotente.
--
-- ------------------------------------------------------------
-- Qué cambia a partir de acá
-- ------------------------------------------------------------
-- Hasta la Fase 2, 'operacion' era un archivo: se recibía, se guardaba
-- y nadie la miraba más. Las tablas del estado (evento, venta,
-- venta_item, movimiento, y el stock de variante) las llenaba UNA sola
-- cosa, la importación del historial (§4.21).
--
-- La consecuencia se veía en la pantalla: un sello subía su historial,
-- vendía una noche entera, y en "Los últimos eventos" seguían los
-- mismos cinco de siempre. Lo de anoche estaba —entero, en el log— pero
-- no había nada que lo hubiera aplicado.
--
-- Desde la Fase 3 el servidor aplica (servidor/aplicar.mjs). Esta
-- columna es lo único que el esquema necesita para eso.
--
-- ------------------------------------------------------------
-- Por qué una columna y no deducirlo
-- ------------------------------------------------------------
-- Se podría razonar "si la fila está en 'operacion', ya se aplicó",
-- porque insertar y aplicar van a pasar siempre en la misma llamada.
-- No sirve, por dos motivos:
--
--   1. Las operaciones que YA están guardadas entraron cuando no había
--      aplicador. Existen y no se aplicaron. Sin una columna que las
--      distinga, quedarían invisibles para siempre.
--   2. Aplicar es lo único de esta cadena que puede fallar sin que la
--      subida haya fallado (ver aplicar.mjs: el equipo ya cumplió su
--      parte, y perder la operación sería peor que aplicarla tarde).
--      Con la columna, "no se pudo aplicar todavía" es un estado que se
--      puede consultar y del que se sale solo.
--
-- Las filas viejas quedan en null, que es exactamente lo que son:
-- pendientes. La primera subida que llegue las va a drenar en orden de
-- 'seq', que es el orden oficial (§5.1).
-- ============================================================

alter table operacion add column if not exists aplicada_en timestamptz;


-- El índice que sostiene la única consulta que hace el aplicador:
-- "dame las pendientes de este sello, en orden". Va parcial —solo las
-- que faltan— porque es una cola: en régimen tiene cero filas, y un
-- índice sobre la tabla entera para encontrar nada sería pagar por todo
-- el historial en cada subida.
create index if not exists operacion_sin_aplicar
  on operacion (sello_id, seq)
  where aplicada_en is null;
