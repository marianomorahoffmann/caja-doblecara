-- ============================================================
-- 05 · El operador: quien administra el servicio
-- ------------------------------------------------------------
-- Se corre igual que los otros: pegándolo en el editor SQL de Neon, en
-- cada rama.
--
-- ------------------------------------------------------------
-- Por qué un rol aparte y no una columna 'es_admin' en sello
-- ------------------------------------------------------------
-- Porque §4.12 lo pide con todas las letras: es un rol aparte, no un
-- permiso más de una cuenta normal. Una cuenta de sello nunca debería
-- poder escalarse sola, y con una columna booleana eso queda a un UPDATE
-- de distancia — un UPDATE que podría llegar por cualquier bug de
-- cualquier endpoint que toque esa tabla.
--
-- Con tablas separadas no hay escalada posible: un token de caja se
-- busca en 'dispositivo' y uno de operador en 'sesion_operador'. Son dos
-- consultas distintas contra dos tablas distintas, y ninguna fila de una
-- puede convertirse en fila de la otra.
--
-- ------------------------------------------------------------
-- LA EXCEPCIÓN AL §4.11, QUE ES TODO EL PUNTO DE ESTE ARCHIVO
-- ------------------------------------------------------------
-- La regla que no se negocia dice: el sello sale del token, nunca del
-- cuerpo de la petición. Un operador es exactamente lo contrario — su
-- trabajo es mirar el sello que le pidan— así que acá el sello SÍ viene
-- de afuera.
--
-- Eso no debilita la regla, la delimita: quien puede nombrar un sello
-- ajeno es un rol que existe para eso, se autentica contra otra tabla, y
-- cada vez que lo hace queda escrito. Un token de caja sigue sin poder
-- nombrar ningún sello, ni el suyo.
-- ============================================================


-- ------------------------------------------------------------
-- operador
-- ------------------------------------------------------------
-- Se crean a mano, como los sellos (§4.7, ver hash-clave.mjs). Van a ser
-- uno o dos; una pantalla de registro sería una puerta que cuidar para
-- siempre a cambio de nada.
-- ------------------------------------------------------------
create table if not exists operador (
  id          uuid primary key default gen_random_uuid(),

  nombre      text        not null,

  -- Mismo trato que en 'sello': se guarda como se escribió y el índice
  -- de más abajo lo hace único sin distinguir mayúsculas.
  usuario     text        not null,

  -- La HUELLA, nunca la contraseña. La calcula hash-clave.mjs en la
  -- máquina de quien la elige.
  clave_hash  text        not null,

  -- Se desactiva, no se borra: el registro de accesos de más abajo tiene
  -- que seguir diciendo quién miró qué. Borrar al operador se llevaría
  -- puesto ese registro por el cascade, que es justo lo contrario de
  -- para qué existe.
  activo      boolean     not null default true,

  creado_en   timestamptz not null default now()
);

create unique index if not exists operador_usuario_unico
  on operador (lower(usuario));


-- ------------------------------------------------------------
-- sesion_operador
-- ------------------------------------------------------------
-- Un operador entra desde el celular, desde la notebook, desde donde
-- esté cuando alguien le escribe que algo se rompió. Por eso el token no
-- va en la fila del operador sino en su propia tabla: varias sesiones a
-- la vez, y cada una se apaga por separado.
--
-- ESTAS SÍ VENCEN, al revés que las de una caja. La razón por la que un
-- token de caja no vence es concreta: un evento empieza a las 21:00 y
-- termina a las 03:00, y una sesión que caduca a mitad de camino es un
-- desastre. Un panel de lectura no tiene ese problema — se vuelve a
-- entrar y listo—, y del otro lado está el riesgo real: el teléfono de
-- quien administra el servicio abre las ventas de todos los sellos.
-- ------------------------------------------------------------
create table if not exists sesion_operador (
  id           uuid primary key default gen_random_uuid(),

  operador_id  uuid        not null references operador(id) on delete cascade,

  -- La huella del token, no el token. El token se muestra una vez.
  token_hash   text        not null,

  -- Qué navegador la abrió. No identifica a nadie: sirve para que quien
  -- ve la lista de sus propias sesiones reconozca cuál cerrar.
  agente       text,

  creada_en    timestamptz not null default now(),
  vence_en     timestamptz not null,
  visto_en     timestamptz,
  revocada     boolean     not null default false
);

-- Buscar por huella es lo único que hace autenticarOperador, y pasa en
-- cada petición del panel.
create unique index if not exists sesion_operador_token
  on sesion_operador (token_hash);


-- ------------------------------------------------------------
-- acceso_operador
-- ------------------------------------------------------------
-- «Conviene que quede registro de cuándo el operador entra a un sello
-- ajeno. Cuesta poco y es la clase de cosa que uno agradece haber
-- tenido» (§4.12).
--
-- ------------------------------------------------------------
-- UNA FILA POR VISITA, NO POR PETICIÓN
-- ------------------------------------------------------------
-- Es la decisión que hace que esta tabla sirva. Un panel abierto en un
-- teléfono se refresca solo; si cada refresco escribiera una fila, mirar
-- un sello durante media hora dejaría sesenta líneas idénticas y el
-- registro sería ilegible justo cuando alguien lo necesite.
--
-- Así que se coalesce: una visita nueva se anota solo si la última a ese
-- mismo sello es de hace más de VENTANA (ver netlify/functions/cuenta.mjs).
-- Lo que queda es la lista de OCASIONES, que es la pregunta que un sello
-- se hace de verdad — "¿entraron a mirar lo mío, y cuándo?"— y no la
-- lista de peticiones HTTP, que no se la hace nadie.
--
-- No lleva 'operador_id' con cascade por casualidad: ver el comentario
-- de 'activo' más arriba. Un operador se desactiva para que estas filas
-- sigan teniendo a quién nombrar.
-- ------------------------------------------------------------
create table if not exists acceso_operador (
  -- Autoincremental y no uuid, igual que la 'outbox' del cliente y por
  -- lo mismo: esto es un log, y de un log se quiere el ORDEN. Nunca se
  -- junta con filas de otra base.
  id          bigserial   primary key,

  operador_id uuid        not null references operador(id) on delete cascade,
  sello_id    uuid        not null references sello(id)    on delete cascade,

  entrado_en  timestamptz not null default now()
);

-- La consulta que se hace siempre es "las últimas visitas a ESTE sello":
-- para decidir si hay que anotar una nueva, y el día que el sello quiera
-- verlas.
create index if not exists acceso_operador_por_sello
  on acceso_operador (sello_id, entrado_en desc);
