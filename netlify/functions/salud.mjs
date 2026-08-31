/* ============================================================
   GET /api/salud — ¿hay servidor del otro lado, y hay base?
   ------------------------------------------------------------
   El primer endpoint del proyecto, y a propósito casi el más tonto
   que existe. No pide token y no sabe nada de sellos.

   Existe para tres cosas concretas:

   1. Probar la cañería entera —el build de Netlify, el enrutado de
      /api/*, el bundler de funciones, las credenciales de la base—
      con algo que no puede fallar por su propia lógica. Cuando en la
      Fase 1 aparezca el login, si algo se rompe ya sabremos que no es
      la cañería.
   2. Ser el séptimo chequeo del diagnóstico ("el servidor responde",
      ver SINCRONIZACION.md §4.24). Ese chequeo tiene que distinguir
      "el servidor está caído" de "este equipo no tiene señal", y para
      eso necesita un endpoint que no dependa de nada más.
   3. Confirmar QUÉ deploy está publicado y CONTRA QUÉ BASE habla.
      DEPLOY.md le dedica varios párrafos al problema de "publiqué y no
      sé si entró"; el par deploy/entorno lo contesta en una línea.

   Es una función v2 de Netlify: exporta una función por defecto y
   devuelve un Response estándar, el mismo objeto que usa fetch. La
   ruta /api/salud no está declarada acá sino en netlify.toml, con una
   sola regla que sirve para todos los endpoints que vengan después.
   ============================================================ */

import { neon } from '@neondatabase/serverless';

export default async (_peticion, contexto) =>
  Response.json(
    {
      /* 'ok' es de la FUNCIÓN, y nunca de la base. Que responda quiere
         decir que la cañería llega hasta acá; si la base está caída,
         eso se lee en el campo de al lado. Mezclar las dos cosas en un
         solo booleano borra justo la distinción que sirve para saber
         a quién hay que ir a despertar. */
      ok: true,

      /* En qué contexto corre: production, deploy-preview, branch-deploy
         o dev. Es el campo más útil de los cuatro, y no por la razón
         obvia: como la DATABASE_URL tiene un valor DISTINTO por contexto
         (la de verdad en producción, la rama 'dev' en los previews), esto
         es lo que confirma contra qué base está hablando. La Fase 1 trae
         la importación del historial, que es grande e irreversible: antes
         de correrla desde un preview conviene poder mirar acá y ver que
         no dice 'production'.

         ACÁ ESTUVO EL PRIMER ERROR DEL SERVIDOR, y vale anotarlo. Este
         campo decía 'version' y salía de process.env.COMMIT_REF, con un
         ?? 'local' de respaldo. Netlify define COMMIT_REF durante el
         BUILD y no lo pasa al runtime de las funciones, así que el
         respaldo se disparaba siempre: el sitio publicado contestaba
         'local'. Y no fallaba ruidosamente —contestaba una mentira
         plausible—, que es la peor forma de estar roto. El contexto y el
         deploy, en cambio, llegan en el segundo argumento de la función,
         que es información del runtime y no del build. */
      entorno: contexto?.deploy?.context ?? 'local',

      /* El id del deploy, para contestar "¿ya entró lo que publiqué?".
         No es el commit —eso se quedó del lado del build— pero es único
         por deploy y se busca tal cual en el panel de Netlify. */
      deploy: contexto?.deploy?.id ?? null,

      base: await estadoDeLaBase(),
    },
    {
      /* no-store y no el no-cache de _headers: una respuesta de salud
         guardada es exactamente lo contrario de un chequeo de salud.
         Si el CDN la conserva, un servidor caído sigue contestando
         que sí. */
      headers: { 'Cache-Control': 'no-store' },
    }
  );

/* ¿Contesta Postgres? Un 'select 1' y nada más: no lee ninguna tabla,
   así que sirve igual antes de que exista el esquema.

   SE CONSULTA EN CADA LLAMADA, a sabiendas de que despierta la base
   (el plan gratis de Neon la suspende sola a los pocos minutos). Es lo
   correcto: el chequeo del diagnóstico existe para responder "¿va a
   sincronizar?", y con la base muerta la respuesta es no. Un verde que
   solo mira la función sería un verde falso, que es peor que ninguno.

   El error de verdad va al log de la función y NO a la respuesta: este
   endpoint es público y sin token, y los errores de conexión nombran
   el host, el rol y a veces el motivo del rechazo. Quien administra
   tiene el detalle en el panel de Netlify; el resto del mundo se
   entera de que está caída, que es todo lo que necesita saber. */
async function estadoDeLaBase() {
  if (!process.env.DATABASE_URL) return 'sin configurar';

  try {
    const sql = neon(process.env.DATABASE_URL);
    await sql`select 1`;
    return 'viva';
  } catch (err) {
    console.error('La base no contesta:', err);
    return 'caida';
  }
}
