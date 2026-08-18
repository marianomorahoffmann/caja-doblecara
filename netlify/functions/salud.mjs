/* ============================================================
   GET /api/salud — ¿hay servidor del otro lado?
   ------------------------------------------------------------
   El primer endpoint del proyecto, y a propósito el más tonto que
   existe: responde que sí. No toca la base, no pide token y no sabe
   nada de sellos.

   Existe para tres cosas concretas:

   1. Probar la cañería entera —el build de Netlify, el enrutado de
      /api/*, el bundler de funciones— con algo que no puede fallar
      por su propia lógica. Cuando en la Fase 1 aparezca el login, si
      algo se rompe ya sabremos que no es la cañería.
   2. Ser el séptimo chequeo del diagnóstico ("el servidor responde",
      ver SINCRONIZACION.md §4.24). Ese chequeo tiene que distinguir
      "el servidor está caído" de "este equipo no tiene señal", y para
      eso necesita un endpoint que no dependa de nada más.
   3. Confirmar QUÉ versión está publicada. DEPLOY.md le dedica varios
      párrafos al problema de "arrastré la carpeta y no sé si entró";
      COMMIT_REF lo contesta en una línea.

   Es una función v2 de Netlify: exporta una función por defecto y
   devuelve un Response estándar, el mismo objeto que usa fetch. La
   ruta /api/salud no está declarada acá sino en netlify.toml, con una
   sola regla que sirve para todos los endpoints que vengan después.

   Sin dependencias, como todo lo demás. La regla de cero dependencias
   es del cliente (la app tiene que arrancar sin señal), pero acá
   todavía no hace falta ni siquiera del lado del servidor.
   ============================================================ */

export default async () =>
  Response.json(
    {
      ok: true,
      /* El commit publicado, corto. Netlify lo inyecta en el build;
         corriendo local no existe, y decirlo es más útil que un null. */
      version: process.env.COMMIT_REF?.slice(0, 7) ?? 'local',
    },
    {
      /* no-store y no el no-cache de _headers: una respuesta de salud
         guardada es exactamente lo contrario de un chequeo de salud.
         Si el CDN la conserva, un servidor caído sigue contestando
         que sí. */
      headers: { 'Cache-Control': 'no-store' },
    }
  );
