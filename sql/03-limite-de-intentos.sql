-- ============================================================
-- 03 · El límite de intentos de login
-- ------------------------------------------------------------
-- Se corre igual que los otros: pegándolo en el editor SQL de Neon, en
-- cada rama.
--
-- ------------------------------------------------------------
-- Contra qué protege, que no es exactamente lo que parece
-- ------------------------------------------------------------
-- NO protege contra un DDoS. Una inundación de tráfico la para el borde
-- de Netlify mucho antes de que una petición llegue a una función, y una
-- tabla de Postgres no podría hacer nada al respecto: sería una víctima
-- más de la inundación.
--
-- Protege contra otras dos cosas, las dos reales:
--
--   FUERZA BRUTA. Probar contraseñas hasta acertar. scrypt tarda 200 ms
--   por intento, así que sin límite alguien prueba unas 430.000 por día
--   contra una sola cuenta. Con límite, unas cientos.
--
--   AMPLIFICACIÓN. Cada intento le cuesta al servidor 200 ms de CPU y
--   una invocación facturada; al que prueba le cuesta un HTTP. Esa
--   asimetría es lo que convierte un script tonto en un problema de
--   plata. De ahí sale la regla que hace que esto sirva: el límite se
--   consulta ANTES de correr scrypt. Revisarlo después dejaría el costo
--   intacto y solo cambiaría la respuesta.
-- ============================================================


-- ------------------------------------------------------------
-- intento_login
-- ------------------------------------------------------------
-- Una fila por "quién está intentando". Se cuenta por dos claves a la
-- vez y cada una atiende un ataque distinto:
--
--   ip:<dirección>   el que rocía muchos usuarios desde un lugar. Sin
--                    esta, probar un usuario distinto cada vez esquivaría
--                    el límite entero.
--   usuario:<nombre> el que se ensaña con una cuenta desde muchos lados.
--
-- El precio de la segunda hay que decirlo: alguien que conozca el
-- usuario de un sello puede dejarlo trabado un rato a propósito, sin
-- saber la contraseña. Por eso el bloqueo es CORTO y se levanta solo. Un
-- bloqueo largo, o uno que haya que desbloquear a mano, convertiría una
-- molestia en un evento sin caja.
--
-- La ventana es fija y no deslizante: se cuenta hasta 'ventana_hasta' y
-- después se arranca de cero. Una deslizante sería más justa —la fija
-- deja pasar hasta el doble de intentos si caen a caballo del corte—
-- pero pide guardar cada intento en vez de un contador. Para lo que hay
-- que frenar acá, el doble de "unos cientos por día" sigue siendo
-- inservible para adivinar una contraseña.
-- ------------------------------------------------------------
create table if not exists intento_login (
  -- 'ip:1.2.3.4' o 'usuario:doblecara'. Un solo campo y no dos columnas
  -- porque las dos clases de límite se cuentan igual: lo único que
  -- cambia es qué las identifica.
  clave           text        primary key,

  intentos        int         not null default 0,

  -- Cuándo se reinicia el contador.
  ventana_hasta   timestamptz not null,

  -- Cuándo se puede volver a intentar. Null mientras no se llegó al
  -- tope.
  bloqueado_hasta timestamptz
);

-- Para poder barrer las filas vencidas sin recorrer la tabla. En una
-- ráfaga desde muchas direcciones esta tabla es lo único que crece, así
-- que conviene que limpiarla sea barato.
create index if not exists intento_login_vencidas
  on intento_login (ventana_hasta);
