-- ============================================================
-- 06 · El operador deja de solo mirar
-- ------------------------------------------------------------
-- Se corre igual que los otros: pegándolo en el editor SQL de Neon, en
-- cada rama. Es idempotente, así que correrlo dos veces no rompe nada.
--
-- ------------------------------------------------------------
-- Por qué hace falta
-- ------------------------------------------------------------
-- Hasta la Fase 2b, un operador solo leía: entraba a un sello y miraba.
-- 'acceso_operador' guardaba una fila por VISITA y eso alcanzaba,
-- porque no había nada más que una visita pudiera ser.
--
-- Con la Fase 2c el operador puede ponerle nombre a un equipo y darlo
-- de baja (§4.8, §4.25). Eso ya no es mirar: cambia el estado de un
-- sello ajeno, y es exactamente lo que §4.12 pide que quede escrito.
--
-- Un log que no distingue "miró" de "dio de baja el notebook" es un log
-- que falla justo en el momento en que hace falta. De ahí esta columna.
--
-- ------------------------------------------------------------
-- Una columna y no una tabla nueva
-- ------------------------------------------------------------
-- Porque la pregunta que se contesta es la misma —«¿qué hizo alguien
-- con lo mío, y cuándo?»— y partirla en dos tablas obligaría a unirlas
-- con un union en cada consulta para volver a la única lista que
-- alguien quiere leer, que es la cronológica.
--
-- 'default VISITA' es lo que permite que este archivo se corra sobre
-- una base que ya tiene filas: todo lo anotado hasta hoy era una visita
-- y nada más, así que el valor viejo es correcto sin tener que
-- adivinarlo.
--
-- ------------------------------------------------------------
-- LO QUE NO SE COALESCE
-- ------------------------------------------------------------
-- Las visitas se juntan de a media hora, porque el panel se refresca
-- solo y sin esa ventana media hora de mirada dejaría treinta filas
-- idénticas (ver MINUTOS_ENTRE_VISITAS en cuenta.mjs).
--
-- Las acciones NO. Cada una escribe su fila, siempre. Son pocas, son
-- deliberadas, y esconder la segunda dentro de la ventana de la primera
-- sería perder el dato por ahorrar una fila.
-- ============================================================

alter table acceso_operador
  add column if not exists accion text not null default 'VISITA';

-- VISITA — entró a mirar el sello
-- NOMBRE — le puso o le cambió el nombre a un equipo
-- BAJA   — revocó un equipo (§4.8)
-- ALTA   — le devolvió el acceso a un equipo revocado
--
-- El check va acá y no en el código porque es la clase de restricción
-- que uno se olvida de repetir en el segundo endpoint que escribe.
alter table acceso_operador
  drop constraint if exists acceso_operador_accion_valida;

alter table acceso_operador
  add constraint acceso_operador_accion_valida
  check (accion in ('VISITA', 'NOMBRE', 'BAJA', 'ALTA'));

-- De qué equipo se trata, cuando se trata de un equipo. Null en las
-- visitas. Sin esto, "dio de baja un equipo" no dice cuál, y un sello
-- con cuatro notebooks queda igual de a oscuras que sin el registro.
--
-- on delete set null y no cascade: si algún día se borra un equipo, lo
-- que no puede desaparecer es que alguien lo dio de baja.
alter table acceso_operador
  add column if not exists dispositivo_id uuid
  references dispositivo(id) on delete set null;

-- El texto que quedó, para las acciones que escriben uno. Guardar el
-- nombre nuevo acá es lo que hace legible la línea sin ir a buscar la
-- fila del equipo — que además puede haber cambiado tres veces desde
-- entonces. Es el mismo criterio de los snapshots de SaleItem en la
-- caja: un registro histórico que depende de leer el presente no es un
-- registro histórico.
alter table acceso_operador
  add column if not exists detalle text;
