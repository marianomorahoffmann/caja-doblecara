-- ============================================================
-- 01 · Cuentas, dispositivos y el registro de operaciones
-- ------------------------------------------------------------
-- Se corre A MANO, pegándolo en el editor SQL de Neon. No hay
-- herramienta de migraciones y es a propósito: son pocos archivos, se
-- corren de a uno y se leen antes de correrlos. Una herramienta que
-- aplica sola lo que encuentra es cómoda hasta el día que aplica un
-- DROP sobre las ventas de un evento.
--
-- El número del nombre es el orden. No hay nada que lo verifique, así
-- que es una convención y hay que respetarla.
--
-- Es idempotente (todo va con IF NOT EXISTS): correrlo dos veces no
-- rompe nada. Vale la pena, porque la duda "¿lo habré corrido ya?" va a
-- aparecer alguna vez.
--
-- ------------------------------------------------------------
-- Lo que NO está acá, y no es un olvido
-- ------------------------------------------------------------
--   operador   — el rol que puede entrar a cualquier sello (§4.12).
--                Llega con el panel.
--   el estado materializado — banda, producto, variante, evento, venta,
--                venta_item, movimiento (§5.2). Llegan con la
--                importación del historial, que es quien los llena por
--                primera vez.
--   sesion     — descartada entera (§4.25). Lo que la reemplaza es la
--                fecha del último latido de cada equipo.
--
-- Cada tabla de este archivo la usa el endpoint que se escribe junto
-- con ella. Crear tablas que todavía nadie toca es escribir un esquema
-- que nadie probó.
-- ============================================================


-- ------------------------------------------------------------
-- sello — el inquilino
-- ------------------------------------------------------------
-- Cada sello tiene UNA cuenta, compartida por quienes atienden la caja
-- (§4.7). Los equipos se distinguen por su nombre, no por quién los
-- usa; la consecuencia es que el informe no puede decir quién cobró una
-- venta, porque la app no lo sabe.
--
-- No hay pantalla de registro ni de recuperar contraseña: las cuentas
-- las crea el operador a mano. Una puerta pública hay que cuidarla para
-- siempre, y con un puñado de sellos no paga.
-- ------------------------------------------------------------
create table if not exists sello (
  id          uuid primary key default gen_random_uuid(),
  nombre      text        not null,

  -- Con qué se inicia sesión. Se guarda tal como se escribió, pero el
  -- índice de más abajo lo hace único sin distinguir mayúsculas: nadie
  -- se acuerda de si su usuario era Doblecara o doblecara, y dos
  -- cuentas que difieren solo en eso son una trampa, no una función.
  usuario     text        not null,

  -- La HUELLA de la contraseña, nunca la contraseña. El formato y el
  -- porqué están en servidor/clave.mjs; la calcula hash-clave.mjs en la
  -- máquina de quien elige la contraseña, para que no viaje a ningún
  -- lado.
  clave_hash  text        not null,

  -- Un sello que se va se DESACTIVA, no se borra: sus datos quedan
  -- (§4.14). Borrarlo se llevaría puestas sus ventas por el cascade.
  activo      boolean     not null default true,

  creado_en   timestamptz not null default now()
);

create unique index if not exists sello_usuario_unico
  on sello (lower(usuario));


-- ------------------------------------------------------------
-- dispositivo — plomería, no producto
-- ------------------------------------------------------------
-- Lo que se mira es la cuenta, no el equipo (§4.25). Los dispositivos
-- existen para tres cosas concretas: emitir un token, poder revocar un
-- equipo prestado, y saber quién no ha subido lo suyo.
-- ------------------------------------------------------------
create table if not exists dispositivo (
  -- Lo genera el CLIENTE, como todos los ids de esta app. Un equipo
  -- offline tiene que poder identificarse antes de hablar con nadie.
  id          uuid primary key,

  sello_id    uuid        not null references sello(id) on delete cascade,

  -- El nombre lo pone una persona (§4.25). Hasta que lo haga queda un
  -- autodescriptivo tipo Windows · Chrome, que es mejor que un uuid.
  nombre      text,
  plataforma  text,
  version     text,

  -- La huella del token, no el token. Mismo motivo que la contraseña:
  -- quien lea esta tabla no puede quedarse con la llave. El token se
  -- muestra UNA vez, cuando se emite, y de ahí en más vive en el equipo.
  token_hash  text        not null,

  -- Revocar un equipo prestado no puede obligar a cambiarle la
  -- contraseña a todo el colectivo (§4.8). Por eso el token es por
  -- dispositivo y se apaga acá.
  revocado    boolean     not null default false,

  -- El último latido: cuándo se lo vio y cómo estaba (§4.25). 'salud'
  -- es jsonb porque lo que un equipo reporta va a cambiar más veces que
  -- este esquema — el diagnóstico ya tiene siete chequeos y va a tener
  -- más.
  visto_en    timestamptz,
  salud       jsonb,

  creado_en   timestamptz not null default now()
);

create index if not exists dispositivo_por_sello
  on dispositivo (sello_id);


-- ------------------------------------------------------------
-- operacion — la pieza central
-- ------------------------------------------------------------
-- Lo que viaja son operaciones, no filas (§4.2). Los valores absolutos
-- se pisan entre dos cajas offline; los deltas se suman.
--
-- Dos propiedades hacen fácil todo lo demás:
--
--   IDEMPOTENCIA. El insert va con ON CONFLICT (id) DO NOTHING. Un
--   reintento después de una conexión cortada no duplica nada, y es lo
--   que permite que la cola del cliente reintente sin miedo.
--
--   'seq' COMO ORDEN OFICIAL. Un equipo pregunta "dame todo desde la
--   431" y listo. No hacen falta relojes vectoriales ni relojes
--   sincronizados: el orden lo decide quien recibe.
-- ------------------------------------------------------------
create table if not exists operacion (
  -- El uuid que generó el CLIENTE. Es la clave de idempotencia, y por
  -- eso es la primary key: la garantía la da la base, no el código.
  id          uuid        primary key,

  -- §4.11: toda fila lleva su sello y toda consulta filtra por el sello
  -- del token. Es la diferencia entre "no se ve" y "no se puede", y con
  -- ventas de terceros adentro la primera no sirve.
  sello_id    uuid        not null references sello(id) on delete cascade,

  evento_id   uuid,       -- el shiftId. Null en lo que no es de un evento.
  device_id   uuid        not null references dispositivo(id) on delete cascade,

  -- La lista de tipos vive en js/tipos-de-operacion.js, que importan
  -- tanto el cliente como el endpoint. Acá no se repite: una lista
  -- copiada en un comentario es una que algún día va a mentir.
  tipo        text        not null,
  payload     jsonb       not null,

  -- El reloj del DISPOSITIVO. Se conserva para mostrar (el informe es
  -- cronológico), pero el orden de aplicación es 'seq'. Dos relojes de
  -- dos equipos nunca van a coincidir y no hace falta que lo hagan.
  creada_en   timestamptz not null,

  -- El orden del SERVIDOR, que es el único que manda.
  seq         bigserial   not null,

  -- Cuándo llegó. Con 'creada_en' al lado, la diferencia entre las dos
  -- es cuánto estuvo ese equipo sin poder subir — que es exactamente lo
  -- que uno quiere saber después de un evento con mala señal.
  recibida_en timestamptz not null default now()
);

-- El índice que sostiene la consulta que más se va a hacer: "dame las
-- operaciones de este sello desde la seq N". Va compuesto y en ese
-- orden porque el filtro por sello es obligatorio en todas.
create index if not exists operacion_por_sello_y_seq
  on operacion (sello_id, seq);

-- Para el detalle de un evento en el panel.
create index if not exists operacion_por_evento
  on operacion (sello_id, evento_id);
