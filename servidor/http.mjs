/* Respuestas JSON y validaciones comunes a todos los endpoints. */

export const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CABECERAS = { 'Cache-Control': 'no-store' };

export const json = (cuerpo, estado = 200) =>
  Response.json(cuerpo, { status: estado, headers: CABECERAS });

export const error = (mensaje, estado = 400, extra = null) =>
  json({ error: mensaje, ...(extra ?? {}) }, estado);

export function exigirPost(peticion) {
  return peticion.method === 'POST'
    ? null
    : error('Este endpoint solo acepta POST.', 405);
}

export function exigirGet(peticion) {
  return peticion.method === 'GET'
    ? null
    : error('Este endpoint solo acepta GET.', 405);
}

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

export function fallaInterna(err, donde) {
  console.error(`Error en ${donde}:`, err);
  return error('El servidor no pudo procesar esto. Vuelve a intentarlo.', 500);
}
