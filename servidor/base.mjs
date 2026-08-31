/* ============================================================
   BASE.MJS — La conexión a Postgres
   ------------------------------------------------------------
   Una sola puerta, igual que js/db.js del lado del cliente y que
   js/red.js del lado de la red. Ninguna función arma su propia
   conexión: la piden acá.

   ¿Por qué importa, si son tres líneas? Porque el día que haya que
   cambiar algo de la conexión —el driver, un reintento, un tiempo de
   espera— hay un solo lugar donde hacerlo, y no tantos como endpoints
   existan. Los tres archivos que faltaron hacer ese cambio son los que
   fallan en producción un sábado.

   LA CADENA ES POOLED. En Neon hay dos: la directa y la que pasa por el
   pooler (el host lleva "-pooler"). Acá va la pooled sí o sí. Cada
   invocación de una función serverless es un proceso nuevo que abre su
   propia conexión, y Postgres tiene un techo bajo de conexiones
   simultáneas: con la directa, un puñado de peticiones a la vez lo
   agota. Es el error más caro de todos porque NO falla al probarlo —
   anda perfecto desde una máquina— y aparece recién con varias cajas
   sincronizando al mismo tiempo. probar-base.mjs avisa si la cadena
   configurada no es la pooled.
   ============================================================ */

import { neon } from '@neondatabase/serverless';

/* Se crea una vez por proceso, no por petición. El driver de Neon habla
   HTTP, así que esto no abre nada: es una función que sabe a dónde
   mandar las consultas. Crearla por petición no rompería nada, pero
   volvería a parsear la cadena cada vez sin motivo. */
let _sql = null;

export function conectar() {
  if (!process.env.DATABASE_URL) {
    /* Un error explícito y temprano, en vez de dejar que el driver
       falle con un mensaje sobre una URL vacía. La causa real —falta la
       variable en ESTE contexto de deploy— es lo único que hay que
       leer, y el resto es ruido que la esconde. */
    throw new Error('Falta DATABASE_URL en este contexto de deploy.');
  }
  _sql ??= neon(process.env.DATABASE_URL);
  return _sql;
}
