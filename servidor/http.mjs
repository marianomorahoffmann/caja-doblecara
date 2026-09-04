/* ============================================================
   HTTP.MJS — Cómo contesta esta API
   ------------------------------------------------------------
   Piezas chicas y compartidas, para que dos endpoints no contesten el
   mismo caso de dos formas distintas. Un cliente que tiene que
   acordarse de que un endpoint devuelve {error} y otro {mensaje} es un
   cliente con un bug esperando.

   ------------------------------------------------------------
   No hay CORS, y es a propósito
   ------------------------------------------------------------
   Estos endpoints no mandan Access-Control-Allow-Origin, así que
   ninguna página de otro dominio puede llamarlos desde un navegador. La
   app y la API viven en el mismo sitio de Netlify, así que no lo
   necesita.

   Agregarlo "por si acaso" sería abrir la puerta a que cualquier página
   que alguien tenga abierta le hable a esta API con el token del
   usuario. No hace falta, y no hace falta es la mejor razón que hay
   para no tenerlo.
   ============================================================ */

/* Todas las respuestas van no-store. _headers ya lo pone para /api/*,
   y se repite acá igual: la regla vale por lo que ESTE archivo hace, no
   por lo que otro archivo recuerde hacer. Una respuesta de esta API
   guardada en un CDN es, en el mejor caso, un dato viejo con cara de
   nuevo. */
const CABECERAS = { 'Cache-Control': 'no-store' };

export const json = (cuerpo, estado = 200) =>
  Response.json(cuerpo, { status: estado, headers: CABECERAS });

/* Un error es SIEMPRE { error: "una frase" }, en castellano y para
   mostrar. Nada de códigos que después haya que traducir en el cliente:
   el que sabe qué salió mal es el que está acá.

   'extra' agrega campos AL LADO de la frase, nunca en su lugar. Existe
   por un caso concreto: un lote de operaciones rechazado tiene que poder
   decir CUÁL de las quinientas está mal, porque del otro lado hay una
   cola trabada y alguien tiene que poder destrabarla sin adivinar
   (§11.3.a). La frase sigue siendo la respuesta; el campo es para el
   código, y quien no lo lea ve exactamente lo de antes. */
export const error = (mensaje, estado = 400, extra = null) =>
  json({ error: mensaje, ...(extra ?? {}) }, estado);

/* Solo POST. Un GET a estos endpoints sería un accidente —un link, un
   preload del navegador, un crawler— y ninguno de esos tiene que poder
   crear una sesión ni escribir operaciones. */
export function exigirPost(peticion) {
  return peticion.method === 'POST'
    ? null
    : error('Este endpoint solo acepta POST.', 405);
}

/* Y su contrario, para el único endpoint con token que solo LEE
   (/api/cuenta). La regla de arriba no es "POST porque sí": es que un
   GET lo puede disparar un link, un preload o un crawler, y ninguno de
   esos tiene que poder crear una sesión ni escribir operaciones. Donde
   no hay nada que escribir, ese argumento no aplica — /api/salud
   también es GET, y por lo mismo. */
export function exigirGet(peticion) {
  return peticion.method === 'GET'
    ? null
    : error('Este endpoint solo acepta GET.', 405);
}

/* Lee el cuerpo como JSON. Devuelve { datos } o { fallo }, en vez de
   lanzar: un cuerpo mal formado es una respuesta 400 normal y no un
   error del servidor. Con un throw suelto, un cliente con un bug
   generaría un 500 —o sea, "el problema es mío"— por algo que es
   claramente suyo. */
export async function leerJson(peticion) {
  try {
    const datos = await peticion.json();
    if (datos === null || typeof datos !== 'object' || Array.isArray(datos)) {
      return { fallo: error('El cuerpo tiene que ser un objeto JSON.') };
    }
    return { datos };
  } catch {
    return { fallo: error('El cuerpo no es JSON válido.') };
  }
}

/* Un error inesperado va al LOG con su detalle, y a la respuesta sin
   él. Es la misma regla que ya sigue /api/salud: los errores de una
   base nombran el host, el rol y a veces el motivo del rechazo, y estos
   endpoints los ve cualquiera.

   Quien administra tiene el detalle en la pestaña Functions de Netlify;
   el resto del mundo se entera de que algo falló, que es todo lo que
   necesita saber. */
export function fallaInterna(err, donde) {
  console.error(`Error en ${donde}:`, err);
  return error('El servidor no pudo procesar esto. Volvé a intentar.', 500);
}
