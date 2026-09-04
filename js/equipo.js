/* ============================================================
   EQUIPO.JS — Cómo se lee lo que reportó un equipo
   ------------------------------------------------------------
   Un equipo del sello y su último latido, traducidos a lo que hay que
   mostrar: un estado, una línea de detalle y los avisos que
   correspondan. Nada de DOM, nada de clases de CSS.

   Existe porque los mismos datos se miran desde dos lugares muy
   distintos —el panel de Configuración de la caja (js/vista-datos.js) y
   el panel del operador (panel/), que se lee en un teléfono— y lo que
   NO puede diferir entre los dos es el significado: cuándo un equipo
   está en verde, en ámbar o en gris. La geometría sí puede diferir, y
   de hecho difiere: una notebook y un celular no se dibujan igual.

   Es la misma jugada que js/tipos-de-operacion.js, por la misma razón:
   cuando la regla vivía copiada en los dos lados, cambiarla en uno y
   olvidarse del otro no fallaba en ningún lado — simplemente los dos
   paneles empezaban a decir cosas distintas de la misma noche.

   ------------------------------------------------------------
   EL ESTADO MIRA LO QUE EL EQUIPO REPORTÓ, NO HACE CUÁNTO
   ------------------------------------------------------------
   Un notebook apagado desde el jueves está perfecto: los eventos son
   los sábados. Si el color dependiera del silencio, estos paneles
   estarían en ámbar todos los lunes y el ámbar dejaría de querer decir
   algo. Cuándo se lo vio por última vez va en el texto, que es donde se
   lee sin que parezca una alarma.
   ============================================================ */

import { hace, version } from './ui.js';

/* El espacio se dice como lo que QUEDA y no como lo usado: la pregunta
   de antes de salir es "¿aguanta la noche?", no "¿cuánto pesa la
   base?". En GB arriba del giga, porque «58412 MB» no se lee. */
export function espacioLibre(espacio) {
  if (!espacio?.totalMB) return null;
  const libres = espacio.totalMB - (espacio.usadoMB ?? 0);
  return libres >= 1024 ? `${Math.round(libres / 1024)} GB libres` : `${libres} MB libres`;
}

/* Cuántas operaciones dijo tener sin subir en su último latido, o null
   si nunca latió — que no es lo mismo que cero: no dijo que está al día,
   no dijo nada.

   Lo miran dos cosas muy distintas y por eso vive acá: el punto de color
   de los dos paneles, y el CIERRE de un evento (§4.18). Allá la
   pregunta es delicada: cerrar calcula el arqueo leyendo la base local,
   así que si otra caja tiene tres ventas sin subir el cierre se consuma
   mintiendo. Este número es lo más cerca que se puede estar de saberlo
   —lo reportó ese equipo hace hasta cinco minutos (js/latido.js)— y por
   eso el cierre avisa en vez de bloquear. */
export function sinSubir(equipo) {
  return equipo?.salud?.pendientes ?? null;
}

/* ------------------------------------------------------------
   resumirEquipo() — de lo que mandó el servidor a lo que se lee
   ------------------------------------------------------------
   Devuelve datos y no nodos a propósito. Si devolviera un <div>, los
   dos paneles tendrían que compartir también las clases de CSS, y el
   del celular quedaría atado a una hoja de estilos escrita para la
   pantalla donde se cobra.

   'punto' es 'ok' | 'alerta' | 'apagado', que son estados y no colores:
   cada pantalla decide con qué los pinta.
   ------------------------------------------------------------ */
export function resumirEquipo(equipo) {
  const salud = equipo.salud ?? null;
  const problemas = salud?.chequeos?.problemas ?? [];
  const pendientes = sinSubir(equipo);

  const atencion = equipo.revocado
    || Boolean(salud?.trabada)
    || pendientes > 0
    || problemas.length > 0;

  /* Gris —y no verde— para el que nunca latió: no dijo que está bien,
     no dijo nada. Entró antes de que el latido existiera, o entró y se
     cerró sin llegar a mandar el primero. */
  const punto = (salud || equipo.revocado)
    ? (atencion ? 'alerta' : 'ok')
    : 'apagado';

  const detalle = [
    version(equipo.version),
    salud?.instalada ? 'instalada' : null,
    pendientes === null ? null : (pendientes === 0 ? 'al día' : `${pendientes} sin subir`),
    espacioLibre(salud?.espacio),
    hace(equipo.vistoEn),
  ].filter(Boolean).join(' · ');

  /* Los avisos son frases ya redactadas y no códigos: el que sabe qué
     significa 'trabada' es este archivo, no la pantalla que lo dibuja. */
  const avisos = [
    equipo.revocado ? 'Dado de baja: no puede subir ni volver a entrar.' : null,
    salud?.trabada ? `Cola trabada: ${salud.trabada}` : null,
    problemas.length > 0
      ? `Diagnóstico: ${problemas.map((p) => p.titulo).join(', ')}`
      : null,
  ].filter(Boolean);

  return {
    nombre: equipo.nombre || 'Equipo sin nombre',
    punto,
    detalle: detalle || 'Todavía no reportó nada.',
    avisos,
  };
}
