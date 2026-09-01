/* ============================================================
   POST /api/operador-equipo — ponerle nombre a un equipo y darlo de baja
   ------------------------------------------------------------
   Lo único que el operador ESCRIBE. Todo lo demás que hace —la portada,
   el detalle de un sello— es lectura.

   Cuerpo: { id, nombre?, revocado? }
     id        el equipo (uuid). Es lo que dice de qué sello se trata:
               acá el sello ni se menciona.
     nombre    texto, o null para volver al autodescriptivo del login.
     revocado  true lo deja afuera (§4.8), false le devuelve el acceso.

   Con Authorization: Bearer <token de operador>. Un token de caja es un
   401, igual que en /api/operador-sellos: son dos tablas distintas.

   ------------------------------------------------------------
   Por qué esto lo puede hacer el operador y no una caja
   ------------------------------------------------------------
   Estuvo a punto de ser al revés. La idea de que el operador solo lea
   —y nunca escriba— es más fácil de prometerle a un sello, y decidir
   cuál de sus notebooks queda afuera parece asunto suyo y de nadie más.

   Lo que la tira abajo es el caso para el que existe revocar: el equipo
   que se perdió. Si solo pudiera revocar una caja, habría que revocarlo
   desde OTRA caja del mismo sello — y un sello con un solo notebook, que
   es el caso normal, se quedaría sin ninguna forma de hacerlo
   justamente cuando lo necesita. La alternativa sería que el panel
   aceptara la cuenta del sello, y eso vuelve al problema del §4.9:
   entrar desde el teléfono registraría el teléfono como un equipo.

   Así que escribe el operador, y la contrapartida es que **queda
   anotado**: cada nombre y cada baja escriben su fila en
   'acceso_operador', sin la ventana de media hora que se comen las
   visitas. Ver sql/06.

   La app de la caja sigue sin poder tocar ningún equipo, ni el propio.
   Su panel de Configuración los muestra y nada más.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { autenticarOperador } from '../../servidor/auth.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* El nombre entra a una lista en un teléfono. Más largo que esto no se
   lee: se corta con puntos suspensivos y deja de distinguir un equipo
   de otro, que es su único trabajo. Se recorta en vez de rechazar,
   porque nadie escribe 80 caracteres a propósito. */
const MAX_NOMBRE = 60;

export default async (peticion) => {
  const noEsPost = exigirPost(peticion);
  if (noEsPost) return noEsPost;

  try {
    /* Solo el operador, y no se prueba con autenticar() ni como
       respaldo: un endpoint que acepta las dos identidades es un
       endpoint donde algún día se cuela la equivocada. */
    const operador = await autenticarOperador(peticion);
    if (!operador) return error('Token inválido o sesión vencida.', 401);

    const { datos, fallo } = await leerJson(peticion);
    if (fallo) return fallo;

    const id = typeof datos.id === 'string' ? datos.id.trim() : '';
    if (!ES_UUID.test(id)) return error('Falta el equipo, o su id no es un UUID.');

    /* 'in' y no un chequeo de valor: mandar nombre: null es una orden
       —borralo— y mandar el campo ausente es otra cosa —no lo toques—.
       Confundirlas haría imposible sacarle el nombre a un equipo. */
    const pideNombre = Object.hasOwn(datos, 'nombre');
    const pideRevocado = Object.hasOwn(datos, 'revocado');

    if (!pideNombre && !pideRevocado) {
      return error('No hay nada que cambiar: mandá "nombre", "revocado", o los dos.');
    }

    let nombre = null;
    if (pideNombre) {
      if (datos.nombre !== null && typeof datos.nombre !== 'string') {
        return error('El nombre tiene que ser texto, o null para borrarlo.');
      }
      // Un nombre de espacios es un nombre en blanco, no un nombre.
      nombre = (datos.nombre ?? '').trim().slice(0, MAX_NOMBRE) || null;
    }

    if (pideRevocado && typeof datos.revocado !== 'boolean') {
      return error('"revocado" tiene que ser true o false.');
    }
    const revocado = pideRevocado ? datos.revocado : false;

    const sql = conectar();

    /* Se lee antes de escribir para dos cosas: contestar 404 con una
       frase en vez de un update que afecta cero filas, y saber qué
       cambió DE VERDAD. Un "cambio" que deja el mismo valor no es un
       hecho y no tiene por qué ensuciar el registro. */
    const [antes] = await sql`
      select id, sello_id, nombre, revocado from dispositivo where id = ${id}`;
    if (!antes) return error('Ese equipo no existe.', 404);

    const cambios = [];
    if (pideNombre && nombre !== antes.nombre) {
      cambios.push({ accion: 'NOMBRE', detalle: nombre });
    }
    if (pideRevocado && revocado !== antes.revocado) {
      cambios.push({ accion: revocado ? 'BAJA' : 'ALTA', detalle: null });
    }

    if (cambios.length === 0) {
      /* Nada que hacer, y se dice con un 200 y el equipo tal cual está.
         Un 400 acá obligaría al panel a comparar antes de mandar, que
         es trabajo que el servidor ya hizo. */
      return json({ equipo: await leerEquipo(sql, id), cambios: [] });
    }

    /* El update y su registro, en una sola transacción. Si se hicieran
       sueltos, un fallo entre los dos dejaría un equipo dado de baja sin
       ninguna línea que lo cuente — que es exactamente el agujero que
       §4.12 pide tapar. Es el mismo motivo por el que la bitácora de la
       caja entra en la misma transacción que el dato (§4.5).

       El 'case when' hace que solo se toque lo que vino en el cuerpo,
       sin releer: mandar nombre sin revocado no puede pisar el revocado
       con lo que este proceso leyó hace un instante. */
    await sql.transaction([
      sql`
        update dispositivo
           set nombre   = case when ${pideNombre}   then ${nombre}::text    else nombre   end,
               revocado = case when ${pideRevocado} then ${revocado}::boolean else revocado end
         where id = ${id}`,
      ...cambios.map((c) => sql`
        insert into acceso_operador (operador_id, sello_id, dispositivo_id, accion, detalle)
        values (${operador.operadorId}, ${antes.sello_id}, ${id}, ${c.accion}, ${c.detalle})`),
    ]);

    return json({
      equipo: await leerEquipo(sql, id),
      cambios: cambios.map((c) => c.accion),
    });
  } catch (err) {
    return fallaInterna(err, 'POST /api/operador-equipo');
  }
};

/* El equipo con la misma forma que le da /api/cuenta, para que el panel
   no tenga dos maneras de leer la misma cosa según de dónde le llegó. */
async function leerEquipo(sql, id) {
  const [d] = await sql`
    select id, nombre, plataforma, version, visto_en, revocado, salud
      from dispositivo where id = ${id}`;

  return d && {
    id: d.id,
    nombre: d.nombre,
    plataforma: d.plataforma,
    version: d.version,
    vistoEn: d.visto_en,
    revocado: d.revocado,
    salud: d.salud,
  };
}
