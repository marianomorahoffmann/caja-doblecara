/* ============================================================
   MOVIMIENTOS.JS — Dominio: la bitácora del catálogo
   ------------------------------------------------------------
   Durante un evento el catálogo se puede tocar: llega una caja de
   poleras y hay que reponer, aparece una talla mal contada, se hace
   una promo y baja un precio.

   El problema es que esos cambios PISAN el dato anterior. Sin registro,
   un faltante se "arregla" bajando el stock y no queda rastro: al
   cerrar, todo cuadra y nadie se entera de que faltaban tres poleras.
   Por eso cada cambio deja acá una línea con el antes, el después y —lo
   importante— el MOTIVO escrito por quien lo hizo.

   No es un mecanismo de sospecha: perder cosas en un evento es normal.
   Es para que la diferencia se vea, no para que se pueda tapar.

   ------------------------------------------------------------
   Y SE REGISTRA SIEMPRE, también entre eventos (§11.3.d)
   ------------------------------------------------------------
   Durante mucho tiempo un Movement solo existía con un evento abierto,
   porque colgaba de un shiftId. Eso dejaba fuera del registro
   exactamente los cambios que nadie mira: el martes a la tarde, sin
   nadie esperando, alguien corrige un stock en la pestaña Catálogo y no
   queda rastro de cuánto había antes.

   La decisión del §11.3.d es que la reversibilidad de esta app sea
   REGISTRO y no un botón de deshacer: casi todo ya tiene su reverso en
   el dominio —una venta se anula, un evento se reabre, un producto
   archivado se recupera— y lo único que pisa el valor anterior es editar
   stock, precio o nombre. Para eso alcanza con poder saber qué pasó.

   Así que 'shiftId' es OPCIONAL. Con evento abierto, la línea cuelga de
   él y se lee en la pantalla de ese evento; sin evento, queda suelta y
   se lee en la pestaña Catálogo (ver listarSinEvento). Es la misma
   bitácora: cambia dónde se muestra, no qué se guarda.

   La única que sigue sin registrar nada es la APERTURA. Ahí se está
   montando el inventario de la noche —el catálogo entero pasa por la
   pantalla— y pedir un motivo por cada talla que se carga sería
   insufrible, y además no habría nada que auditar: todavía no empezó.
   Lo decide el flag 'conRegistro' de montarVistaProductos.
   ============================================================ */

import * as db from './db.js';
import * as turnos from './turnos.js';
import * as operaciones from './operaciones.js';
// Solo por el orden canónico de las tallas, para leer una bitácora (ver
// masNuevoPrimero). No se le pide nada más.
import * as variantes from './variantes.js';

const STORE = db.STORES.MOVIMIENTOS;

/* Los tipos de movimiento. El valor es lo que se guarda; la etiqueta,
   lo que se muestra. Corta, porque va en una columna angosta. */
const TIPOS = {
  ALTA:   { etiqueta: 'Alta',   descripcion: 'Producto nuevo' },
  BAJA:   { etiqueta: 'Baja',   descripcion: 'Producto eliminado' },
  STOCK:  { etiqueta: 'Stock',  descripcion: 'Cambio de unidades' },
  PRECIO: { etiqueta: 'Precio', descripcion: 'Cambio de precio' },
  NOMBRE: { etiqueta: 'Nombre', descripcion: 'Cambio de nombre' },
};

export const etiquetaTipo = (tipo) => TIPOS[tipo]?.etiqueta ?? tipo;

/* ------------------------------------------------------------
   Escritura
   ------------------------------------------------------------ */

/* Arma una línea. Igual que los SaleItem, lleva SNAPSHOTS de los
   nombres (productName, bandName) y no solo los ids: la bitácora tiene
   que seguir siendo legible pase lo que pase con el producto. Renombrarlo
   a mitad de evento no puede reescribir lo que ya se contó, y desde que
   la baja es lógica el id además apunta a algo que no está en ninguna
   lista. Con el snapshot, cada línea se lee sola.

   No escribe: eso lo hace registrar(), abajo. */
function armar({ shiftId = null, tipo, productName, bandName, talla = null, desde = null, hasta = null, motivo }) {
  return {
    id: db.crearId(),
    /* null cuando el cambio se hizo fuera de un evento (§11.3.d). Viaja
       así hasta el servidor, donde 'movimiento.evento_id' también es
       nullable: una línea sin evento es una línea de la historia del
       catálogo, y el catálogo es del sello y no de una tocata. */
    shiftId: shiftId ?? null,
    tipo,
    productName: productName ?? '',
    bandName: bandName ?? '',
    talla,
    desde,
    hasta,
    motivo: (motivo ?? '').trim(),
    createdAt: new Date().toISOString(),
  };
}

/* Escribe las líneas de UN acto del usuario, con las operaciones que hay
   que subir, en UNA sola transacción.

   Que sean varias líneas es lo normal, no la excepción: editar un
   producto puede bajar el precio Y reponer dos tallas, y las tres
   comparten el mismo motivo porque fueron un solo "Guardar".

   Antes esto era un bucle que llamaba a db.guardar una vez por línea, o
   sea N transacciones sueltas. Un fallo en la tercera dejaba las dos
   primeras escritas: media bitácora de un cambio que se aplicó entero.
   Es el mismo problema que escribirLote ya resolvía para el catálogo, y
   la bitácora lo tenía igual, sin que nadie lo hubiera notado.

   Y ahora hay una segunda razón, más dura: la operación que va a subir
   tiene que entrar con su línea o no entrar (SINCRONIZACION.md §4.5). */
async function registrar(lineas) {
  const filas = lineas.map(armar);
  if (filas.length === 0) return filas;

  await db.escribirLote([
    { store: STORE, guardar: filas },
    operaciones.paraLote(filas.map((fila) => operaciones.deMovimiento(fila))),
  ]);
  return filas;
}

/* ------------------------------------------------------------
   ¿Hay que registrar?
   ------------------------------------------------------------
   La respuesta es "sí" exactamente cuando hay un evento abierto. Se
   consulta acá, en un solo lugar, para que las pantallas no tengan que
   razonar sobre fases.
   ------------------------------------------------------------ */
export async function eventoEnCurso() {
  return await turnos.turnoAbierto();
}

/* ------------------------------------------------------------
   Alta de un producto durante el evento
   ------------------------------------------------------------ */
export async function registrarAlta({ shiftId, producto, bandName, variantes, motivo }) {
  await registrar([
    {
      shiftId, tipo: 'ALTA', productName: producto.name, bandName,
      hasta: producto.basePrice, motivo,
    },
    // Una línea por talla, con el stock con el que entró. Así la bitácora
    // suma igual que el inventario: todo lo que existe entró por algún lado.
    ...variantes.map((v) => ({
      shiftId, tipo: 'STOCK', productName: producto.name, bandName,
      talla: v.talla, desde: 0, hasta: v.stock, motivo,
    })),
  ]);
}

/* ------------------------------------------------------------
   Baja de un producto durante el evento
   ------------------------------------------------------------ */
export async function registrarBaja({ shiftId, producto, bandName, variantes, motivo }) {
  const unidades = variantes.reduce((s, v) => s + v.stock, 0);
  await registrar([
    {
      shiftId, tipo: 'BAJA', productName: producto.name, bandName,
      desde: unidades, hasta: 0, motivo,
    },
    /* Una línea por talla, igual que en el alta. Antes la baja escribía solo
       el total y el alta escribía talla por talla: con esa asimetría, de un
       producto que se creó y se borró en el mismo evento se podía reconstruir
       qué entró pero no qué salió. Las tallas que ya estaban en cero no se
       anotan: no se llevaron nada.

       Van como BAJA y no como STOCK, que es lo que decían cuando el
       producto se borraba de verdad. Desde que la baja es lógica
       (productos.archivarProducto) el stock de la variante no se mueve:
       queda con sus 30 unidades esperando a que se la recupere. Lo que
       cambió es que salió de ESTE evento, y eso es una baja. Una línea
       de STOCK ahí afirmaba algo que ya no pasa. */
    ...variantes
      .filter((v) => v.stock > 0)
      .map((v) => ({
        shiftId, tipo: 'BAJA', productName: producto.name, bandName,
        talla: v.talla, desde: v.stock, hasta: 0, motivo,
      })),
  ]);
}

/* ------------------------------------------------------------
   Edición: se registra solo lo que efectivamente cambió
   ------------------------------------------------------------
   'antes' y 'despues' son fotos del producto:
     { name, basePrice, tallas: Map(talla -> stock) }

   Guardar solo las diferencias es a propósito. Si cada "Guardar"
   escribiera las siete tallas, la bitácora se llenaría de líneas que
   dicen "de 5 a 5" y la que importa se perdería entre ellas.
   ------------------------------------------------------------ */
export async function registrarEdicion({ shiftId, antes, despues, bandName, motivo }) {
  const lineas = [];
  const nombre = despues.name;

  /* El cambio de nombre también se anota. Antes no, y era un hueco real:
     renombrar un producto a mitad de evento no dejaba rastro, así que al
     revisar la bitácora aparecían movimientos de "Polera Blanca" sin que
     ese producto hubiera existido nunca con ese nombre. */
  if (antes.name !== despues.name) {
    lineas.push({
      shiftId, tipo: 'NOMBRE', productName: nombre, bandName,
      desde: antes.name, hasta: despues.name, motivo,
    });
  }

  if (antes.basePrice !== despues.basePrice) {
    lineas.push({
      shiftId, tipo: 'PRECIO', productName: nombre, bandName,
      desde: antes.basePrice, hasta: despues.basePrice, motivo,
    });
  }

  // La unión de tallas: cubre las que se agregaron y las que se quitaron,
  // no solo las que estaban en las dos fotos.
  const tallas = new Set([...antes.tallas.keys(), ...despues.tallas.keys()]);
  for (const talla of tallas) {
    // Una talla ausente vale 0: agregarla es ir de 0 a N, y quitarla es
    // ir de N a 0. Tratarlo así evita tener un tipo de movimiento aparte
    // para "talla nueva" que diría lo mismo.
    const desde = antes.tallas.get(talla) ?? 0;
    const hasta = despues.tallas.get(talla) ?? 0;
    if (desde === hasta) continue;
    lineas.push({ shiftId, tipo: 'STOCK', productName: nombre, bandName, talla, desde, hasta, motivo });
  }

  await registrar(lineas);
  return lineas.length;
}

/* ------------------------------------------------------------
   Lectura
   ------------------------------------------------------------ */

/* Cómo se lee una bitácora: lo último que se tocó, primero.

   Con el desempate escrito, y no es de más. Las líneas de UN acto del
   usuario comparten el createdAt —son un solo "Guardar"— así que ordenar
   solo por fecha las deja empatadas, y ahí manda el orden en que las
   devuelve IndexedDB, que es por id: un UUID al azar. Un alta salía con
   su encabezado en el medio y sus tallas barajadas, y no era un detalle
   de esta pantalla — pasaba desde siempre en la bitácora del evento,
   donde se veía menos porque las líneas de un acto quedaban repartidas
   entre las de los otros.

   Empatados, manda el TIPO: primero lo que encabeza el acto (el alta o
   la baja del producto), después lo que cambió de él, y al final el
   detalle talla por talla — que a su vez va en el orden de siempre
   (Única, XS→XXL) y no alfabético, donde la L cae antes que la S. */
const PESO_TIPO = { ALTA: 0, BAJA: 0, NOMBRE: 1, PRECIO: 2, STOCK: 3 };
const peso = (m) => PESO_TIPO[m.tipo] ?? 9;

/* Las etiquetas en orden, sacadas de la misma lista que dibuja la grilla.
   La bitácora guarda el snapshot de la ETIQUETA ("M", "Única") y no el
   valor, así que no puede reusar el orden de listarVariantesDeProducto,
   que ordena por 'size'. Es el mismo orden y sale del mismo lugar. */
const ORDEN_TALLA = variantes.TALLAS.map(
  (t) => variantes.etiquetaTalla(t.valor === '' ? null : t.valor));
const puesto = (talla) => {
  const i = ORDEN_TALLA.indexOf(talla);
  return i === -1 ? 99 : i;   // una talla que ya no está en la lista, al final
};

const masNuevoPrimero = (lista) => lista.sort((a, b) =>
  b.createdAt.localeCompare(a.createdAt)
  || peso(a) - peso(b)
  || puesto(a.talla) - puesto(b.talla));

// Movimientos de un evento, del más reciente al más viejo: lo último
// que se tocó es lo que uno viene a mirar.
export async function listarDeTurno(shiftId) {
  return masNuevoPrimero(await db.movimientosDeTurno(shiftId));
}

/* Lo que se tocó del catálogo FUERA de un evento. Es la otra mitad del
   §11.3.d: registrar siempre no sirve de nada si esas líneas no se
   pueden leer en ningún lado, y por el índice de IndexedDB no salen (ver
   db.movimientosSinTurno).

   Se lee en la pestaña Catálogo, que es donde se hicieron. No hay tope
   de cantidad y no hace falta: es una lista de lo que se corrigió entre
   tocatas, no un historial de ventas. */
export async function listarSinEvento() {
  return masNuevoPrimero(await db.movimientosSinTurno());
}
