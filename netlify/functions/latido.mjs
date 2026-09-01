/* ============================================================
   POST /api/latido — un equipo dice que sigue vivo y cómo está
   ------------------------------------------------------------
   Lo manda cada equipo con sesión iniciada, cada cinco minutos
   (js/latido.js). No devuelve nada útil: existe para que la fila de ese
   equipo en 'dispositivo' quede fresca, que es lo que después va a leer
   el panel (§4.25).

   Pide, con Authorization: Bearer <token>:
     { version, plataforma, en, instalada, espacio, pendientes,
       trabada, chequeos }

   ------------------------------------------------------------
   No hay migración: las dos columnas ya existían
   ------------------------------------------------------------
   'visto_en' y 'salud' están en sql/01 desde el primer día, con el
   comentario que explica por qué 'salud' es jsonb: lo que un equipo
   reporta va a cambiar más veces que este esquema.

   ------------------------------------------------------------
   El jsonb lo ARMA el servidor, no lo copia
   ------------------------------------------------------------
   Y esa es la decisión importante de este archivo. Que la columna sea
   jsonb es para que la forma pueda cambiar sin una migración, NO para
   que el cliente escriba lo que quiera adentro de la base.

   Si el cuerpo se guardara tal cual, un equipo con un bug —o alguien
   con un token y ganas— podría dejar dos megabytes de basura por
   latido, cada cinco minutos, para siempre. Acá se eligen los campos
   por nombre, se les recorta el largo y se les fuerza el tipo. Lo que
   no está en esta lista no entra.

   ------------------------------------------------------------
   Solo actualiza; nunca inserta
   ------------------------------------------------------------
   La fila del equipo la crea el login. Un latido de un dispositivo que
   no existe es imposible por construcción —el token no autenticaría—,
   así que un UPDATE que no toca ninguna fila no es un caso que haya que
   manejar: es una carrera con una revocación que ocurrió hace un
   instante, y la respuesta correcta a eso es exactamente no hacer nada.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { autenticar } from '../../servidor/auth.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';

/* Los topes. Son generosos a propósito: no están para ajustar el dato
   sino para que ningún latido pueda crecer sin límite. */
const LARGO_TEXTO   = 500;   // alcanza para el mensaje de una cola trabada
const MAX_PROBLEMAS = 20;    // el diagnóstico tiene siete chequeos

const texto = (v, largo = LARGO_TEXTO) =>
  typeof v === 'string' && v.length > 0 ? v.slice(0, largo) : null;

/* Number.isFinite y no un parseInt: 'NaN', Infinity y "12; drop table"
   tienen que caer todos en null, y parseInt convierte con demasiado
   entusiasmo. */
const entero = (v) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null;

function limpiarChequeos(c) {
  if (!c || typeof c !== 'object') return null;
  return {
    ok:    entero(c.ok) ?? 0,
    warn:  entero(c.warn) ?? 0,
    error: entero(c.error) ?? 0,
    problemas: (Array.isArray(c.problemas) ? c.problemas : [])
      .slice(0, MAX_PROBLEMAS)
      .map((p) => ({
        id:     texto(p?.id, 40),
        estado: texto(p?.estado, 20),
        titulo: texto(p?.titulo, 120),
      })),
  };
}

function limpiarEspacio(e) {
  if (!e || typeof e !== 'object') return null;
  return { usadoMB: entero(e.usadoMB), totalMB: entero(e.totalMB) };
}

export default async (peticion) => {
  const noEsPost = exigirPost(peticion);
  if (noEsPost) return noEsPost;

  try {
    const quien = await autenticar(peticion);
    if (!quien) return error('Token inválido o equipo dado de baja.', 401);

    const { datos, fallo } = await leerJson(peticion);
    if (fallo) return fallo;

    const salud = {
      /* El reloj del EQUIPO. 'visto_en' es el del servidor, y tener los
         dos es lo que delata una máquina con la hora mal puesta — que es
         la explicación de por qué sus ventas salen desordenadas en un
         informe cronológico (§5.1: el orden de aplicación es 'seq',
         justamente porque dos relojes nunca coinciden). */
      en:         texto(datos.en, 40),
      instalada:  datos.instalada === true,
      espacio:    limpiarEspacio(datos.espacio),
      pendientes: entero(datos.pendientes) ?? 0,
      trabada:    texto(datos.trabada),
      chequeos:   limpiarChequeos(datos.chequeos),
    };

    const sql = conectar();

    /* 'version' y 'plataforma' con coalesce: si el equipo no pudo
       averiguarlas manda null, y null no puede borrar lo que anotó el
       login. Un panel que muestra la versión en blanco porque el
       navegador tardó en tener caché sería peor que uno que muestra la
       de ayer.

       'nombre' no aparece acá ni por asomo: lo pone una persona (§4.25)
       y ningún proceso automático se lo pisa. Por eso el latido
       directamente no lo manda. */
    await sql`
      update dispositivo
         set visto_en   = now(),
             version    = coalesce(${datos.version ?? null}, version),
             plataforma = coalesce(${datos.plataforma ?? null}, plataforma),
             salud      = ${JSON.stringify(salud)}::jsonb
       where id = ${quien.dispositivoId}`;

    /* Un ok pelado. El latido es de una sola dirección: el equipo
       cuenta, el servidor anota. El día que el panel necesite mandarle
       algo de vuelta —"actualizá", "cerrá sesión"— este es el lugar
       obvio para colgarlo, pero inventarlo ahora sería un protocolo sin
       nadie del otro lado. */
    return json({ ok: true });
  } catch (err) {
    return fallaInterna(err, 'POST /api/latido');
  }
};
