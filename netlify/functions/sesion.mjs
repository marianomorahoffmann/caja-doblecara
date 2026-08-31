/* ============================================================
   POST /api/sesion — entrar una vez por equipo
   ------------------------------------------------------------
   Recibe usuario, contraseña y los datos del equipo. Devuelve un token
   propio de ESE equipo, de larga duración y revocable (§4.8).

   Se tipea la contraseña una sola vez por equipo. De ahí en adelante el
   equipo funciona offline para siempre: el login nunca vuelve a
   bloquear una venta (§4.10). El límite está en la primera vez, que
   necesita señal — igual que unirse a un evento.

   Pide:
     { usuario, clave, dispositivo: { id, nombre, plataforma, version } }

   Devuelve:
     { token, sello: { id, nombre }, dispositivo: { id } }

   El token se muestra UNA vez, acá. En la base queda solo su huella:
   quien lea esa tabla no puede quedarse con la llave.

   ------------------------------------------------------------
   No hay registro, y por eso este endpoint solo entra
   ------------------------------------------------------------
   Las cuentas las crea el operador a mano (§4.7, ver hash-clave.mjs).
   Una pantalla de registro pública es una puerta que hay que cuidar
   para siempre, y con un puñado de sellos no paga. Tampoco hay
   "olvidé mi contraseña": sin servidor de correo, la única salida
   honesta es que el operador la resetee.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { verificar, crearToken, hashearToken } from '../../servidor/clave.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';
import * as limite from '../../servidor/limite.mjs';

/* La huella de una cadena aleatoria de 32 bytes que nadie sabe ni va a
   saber nunca. Existe para que verificar una contraseña contra un
   usuario QUE NO EXISTE cueste lo mismo que contra uno que sí.

   Sin esto, un usuario inexistente contesta al instante y uno real
   tarda los 200 ms de scrypt. Esa diferencia es medible desde afuera, y
   convierte el login en una lista de qué cuentas existen — que es justo
   lo que hay que adivinar antes de empezar a probar contraseñas.

   Va escrita acá y no se calcula al arrancar: calcularla costaría esos
   mismos 200 ms en cada arranque en frío de la función, para llegar al
   mismo lugar. */
const SEÑUELO = 'scrypt$32768$8$1$Quyvvgn2AV0SRODkt0OzrA==$AwXpk33alFhw4vAjASEqLEkDBSKy/NR4RMhwRhfWhyQ=';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* La misma frase para "ese usuario no existe" y para "la contraseña
   está mal". Decir cuál de las dos falló le regala al que prueba la
   mitad del trabajo: primero averigua qué usuarios hay, y recién
   después empieza con las contraseñas. */
const RECHAZO = 'Usuario o contraseña incorrectos.';

export default async (peticion, contexto) => {
  const noEsPost = exigirPost(peticion);
  if (noEsPost) return noEsPost;

  const { datos, fallo } = await leerJson(peticion);
  if (fallo) return fallo;

  const usuario = String(datos.usuario ?? '').trim();
  const clave = String(datos.clave ?? '');
  const equipo = datos.dispositivo ?? {};

  if (!usuario || !clave) return error('Faltan el usuario o la contraseña.');
  if (!ES_UUID.test(String(equipo.id ?? ''))) {
    return error('Falta el identificador del equipo, o no es un UUID.');
  }

  try {
    const sql = conectar();

    /* De dónde viene la petición. En una función v2 de Netlify llega en
       el segundo argumento; la cabecera es el respaldo para cuando estas
       funciones se corren fuera de Netlify (probar-api.mjs). */
    const ip = contexto?.ip ?? peticion.headers.get('x-nf-client-connection-ip');
    const claves = limite.claves(ip, usuario);

    /* ANTES DE TODO LO DEMÁS, y sobre todo antes de scrypt. Es lo que
       hace que el límite sirva de algo: un intento rechazado acá cuesta
       una consulta de un milisegundo en vez de los 200 ms de verificar
       una contraseña. Revisarlo más abajo dejaría el gasto intacto y
       solo cambiaría la respuesta. */
    const bloqueadoPor = await limite.revisar(sql, claves);
    if (bloqueadoPor) {
      /* Un intento mientras está bloqueado NO suma al contador. Si
         sumara, quien está esperando para volver a entrar extendería su
         propio bloqueo cada vez que prueba — y el que más prueba es
         justamente el que se equivocó de buena fe. */
      return error(
        `Demasiados intentos. Probá de nuevo en ${Math.ceil(bloqueadoPor / 60)} minuto(s).`,
        429
      );
    }

    /* lower() en los dos lados, igual que el índice único de la tabla.
       Nadie se acuerda de si su usuario era Doblecara o doblecara. */
    const [sello] = await sql`
      select id, nombre, clave_hash, activo
        from sello
       where lower(usuario) = lower(${usuario})
    `;

    /* Se verifica SIEMPRE, aunque ya sepamos que no hay nada que
       verificar: contra el señuelo si el usuario no existe o la cuenta
       está desactivada. El resultado se descarta; lo que importa es que
       el reloj marque lo mismo en los tres casos. */
    const coincide = await verificar(clave, sello?.activo ? sello.clave_hash : SEÑUELO);
    if (!sello || !sello.activo || !coincide) {
      await limite.anotarFallo(sql, claves);
      return error(RECHAZO, 401);
    }

    /* Entrar bien borra los contadores. Sin esto, quien se equivoca
       nueve veces y acierta a la décima quedaría a un error del bloqueo
       durante los siguientes quince minutos, sin ninguna razón: ya
       demostró que sabe la contraseña. */
    await limite.perdonar(sql, claves);

    /* ¿Ese id de equipo ya está tomado? Se mira antes del insert para
       poder decir QUÉ pasa, en vez de que un upsert silencioso no haga
       nada y el equipo se quede esperando un token que no llega. */
    const [existente] = await sql`
      select sello_id, revocado from dispositivo where id = ${equipo.id}
    `;

    if (existente && existente.sello_id !== sello.id) {
      // Sin decir de quién es. Adivinar un UUID es imposible, pero
      // confirmarlo no tiene por qué ser gratis.
      return error('Ese identificador de equipo ya está en uso.', 409);
    }

    /* Un equipo revocado NO puede volver a entrar con el mismo id,
       aunque tenga la contraseña. Si pudiera, el botón de revocar del
       panel sería una mentira: se apretaría, y el equipo se reactivaría
       solo en el siguiente arranque.

       Quien de verdad quiera empezar de nuevo puede borrar los datos
       del navegador y generar un id nuevo — y entonces aparece en el
       panel como un equipo nuevo, que es exactamente la visibilidad que
       uno quiere que tenga esa maniobra. */
    if (existente?.revocado) {
      return error('Este equipo fue dado de baja. Pedile al sello que lo habilite.', 403);
    }

    const token = crearToken();

    await sql`
      insert into dispositivo (id, sello_id, nombre, plataforma, version, token_hash, visto_en)
      values (
        ${equipo.id}, ${sello.id},
        ${equipo.nombre ?? null}, ${equipo.plataforma ?? null}, ${equipo.version ?? null},
        ${hashearToken(token)}, now()
      )
      on conflict (id) do update set
        -- El nombre se lo pone una persona (§4.25), así que un login no
        -- puede pisarlo con el autodescriptivo del navegador. Solo se
        -- escribe si todavía no había ninguno.
        nombre      = coalesce(dispositivo.nombre, excluded.nombre),
        plataforma  = excluded.plataforma,
        version     = excluded.version,
        -- Entrar de nuevo emite un token NUEVO y jubila el anterior. Es
        -- lo que uno espera de volver a poner la contraseña, y de paso
        -- es la salida cuando un equipo perdió el suyo.
        token_hash  = excluded.token_hash,
        visto_en    = now()
    `;

    return json({
      token,
      sello: { id: sello.id, nombre: sello.nombre },
      dispositivo: { id: equipo.id },
    });
  } catch (err) {
    return fallaInterna(err, 'POST /api/sesion');
  }
};
