/* ============================================================
   CATALOGO-REMOTO.JS — Traer el catálogo del sello a este equipo
   ------------------------------------------------------------
   La contracara de historial.js, y conviene no confundirlos:

     historial.js       sube lo que este equipo ya tenía y el servidor
                        no conoce. Una vez en la vida del equipo.
     catalogo-remoto.js baja el catálogo del sello y lo funde con el de
                        acá. Cuantas veces haga falta.

   El caso que lo justifica es montar la SEGUNDA caja: un notebook nuevo
   inicia sesión y tiene la base vacía. Sin esto, alguien vuelve a
   tipear cuarenta poleras con sus tallas y sus precios, y a la primera
   diferencia de tipeo los dos equipos venden cosas que el servidor cree
   que son productos distintos.

   ------------------------------------------------------------
   1. Es una FUSIÓN, no un reemplazo (§4.24)
   ------------------------------------------------------------
   El catálogo no deja de vivir en el dispositivo. Lo que baja se suma y
   actualiza; lo que hay acá y no está allá SE QUEDA.

   No es prudencia genérica: una fila local que el servidor no tiene es,
   después de vaciar la bandeja, una fila que nunca subió —de un equipo
   que todavía no importó su historial, por ejemplo—. Borrarla sería
   perder stock real por no haberlo subido todavía, y perder stock en
   silencio es la única cosa que esta app no puede hacer.

   La contrapartida que esto tenía —una talla vaciada en OTRO equipo
   volvía a aparecer acá con su stock, porque el servidor la borraba y
   "no viene en la respuesta" es indistinguible de "nunca la tuve"— se
   cerró en la Fase 4a, y no con una lápida del lado del servidor como se
   pensaba: vaciar una talla dejó de borrarla (§11.3.c). La fila
   sobrevive en cero, así que ahora SÍ viene, y los dos equipos convergen
   con un delta como con cualquier otro stock. No hay ausencia que
   registrar.

   Queda un último coletazo, y conviene saberlo para no leerlo como una
   falla: las tallas que se borraron ANTES de ese cambio no están en el
   servidor, así que la próxima bajada las va a resucitar con el stock
   que tenían — una vez. Se vacían de nuevo y no vuelve a pasar.

   ------------------------------------------------------------
   2. No se baja con la bandeja sin vaciar
   ------------------------------------------------------------
   La condición dura de todo esto. El stock del servidor es la suma de
   los deltas que le llegaron (§4.2); si este equipo tiene operaciones
   sin subir, esa suma no las incluye todavía. Bajarla igual pisaría
   localmente una venta o una reposición que sí ocurrió, y dejaría la
   caja mostrando unidades que no están.

   Así que primero se vacía la bandeja y recién después se pide. Si
   quedó algo pendiente —no hay señal, o el servidor rechazó algo— no se
   baja nada y se dice por qué. Es lo contrario de historial.js, que
   ante el mismo fallo sigue igual: allá lo que se manda entra con ON
   CONFLICT DO NOTHING y no pisa nada; acá se sobrescribe.

   Y son DOS colas, no una. Que la de acá esté vacía dice que este
   equipo ya contó lo que hizo; no dice que del otro lado esté aplicado.
   Por eso, antes de pedir el catálogo, se le pide al servidor que drene
   lo suyo (envio.drenarEnElServidor). Mirar una sola de las dos era
   suficiente hasta que se comprobó que no: con operaciones sin aplicar,
   /api/catalogo entrega el estado viejo y esta función lo escribe
   encima del de acá.

   ------------------------------------------------------------
   3. Lo que se escribe NO deja operación en la bandeja
   ------------------------------------------------------------
   Se guarda con db.escribirLote directo, sin pasar por bandas.js ni
   productos.js. Si pasara por ahí, cada fila bajada generaría su
   operación de subida y este equipo le devolvería al servidor lo que el
   servidor le acaba de decir — un eco que crece con cada bajada.

   No rompe la regla del §4.5 ("el dato y su operación en la misma
   transacción"): esa regla es para lo que se decide ACÁ. Esto no es una
   decisión de este equipo, es la copia de una decisión ajena que ya
   está anotada del otro lado.
   ============================================================ */

import * as db from './db.js';
import * as red from './red.js';
import * as sesion from './sesion.js';
import * as envio from './envio.js';
import * as refresco from './refresco.js';
import * as operaciones from './operaciones.js';

/* Los campos que MANDA el servidor, por almacén. Lo que no está en esta
   lista no se compara ni se pisa: 'createdAt' queda afuera a propósito
   (ver fundir). */
const CAMPOS = {
  bandas:    ['name', 'slug', 'active'],
  productos: ['bandId', 'name', 'slug', 'basePrice', 'type', 'active'],
  variantes: ['productId', 'size', 'color', 'colorHex', 'stock', 'priceOverride'],
};

/* ------------------------------------------------------------
   Bajar: la operación entera, de punta a punta
   ------------------------------------------------------------
   Devuelve { ok, resumen } o { ok: false, mensaje }. No lanza: esto lo
   dispara un botón y lo que hace falta es un texto para mostrar.
   ------------------------------------------------------------ */
export async function bajar() {
  const laLlave = await sesion.token();
  if (!laLlave) return { ok: false, mensaje: 'Hay que iniciar sesión primero.' };

  /* Primero vaciar la bandeja (ver el punto 2 de arriba). Si falla no se
     mira el error: lo que importa no es si la subida salió bien sino si
     quedó algo pendiente, que es lo que pregunta la línea de abajo. */
  try {
    await envio.sincronizar();
  } catch {
    // El contador de abajo lo va a decir mejor que cualquier excepción.
  }

  const pendientes = await operaciones.cuantasPendientes();
  if (pendientes > 0) {
    return {
      ok: false,
      mensaje: `Este equipo tiene ${pendientes} operación(es) sin subir. `
        + 'El servidor todavía no las conoce, así que traer su catálogo ahora '
        + 'pisaría lo que se hizo acá. Volvé a intentar con señal.',
    };
  }

  /* Y AHORA LA OTRA MITAD: que el servidor haya aplicado lo suyo.
     ------------------------------------------------------------
     La condición del punto 2 miraba una sola de las dos colas. Que la
     bandeja de acá esté vacía significa que este equipo ya contó lo que
     hizo; no significa que del otro lado esté materializado — ni lo de
     este equipo ni lo de los otros. Aplicar el log puede quedar a medias
     sin que nada falle (servidor/aplicar.mjs: una sentencia que rebota
     no tumba la subida, y una cola más larga que el techo de pasadas
     espera a la próxima).

     Con las tablas atrasadas, /api/catalogo entrega un stock viejo, y
     esta función lo escribe encima del de acá. El sintoma sería unidades
     que retroceden solas, sin ningún error.

     El sincronizar() de arriba no lo cubre: con la bandeja vacía no
     manda ninguna petición, así que no hay nada que dispare el drenaje
     del otro lado — y la bandeja vacía es justamente la única forma de
     llegar hasta acá.

     Si falla, se sigue: casi siempre falla porque no hay señal, y
     entonces la bajada de abajo va a fallar sola y con un mensaje que
     habla de lo que la persona estaba haciendo. */
  await envio.drenarEnElServidor();

  let respuesta;
  try {
    respuesta = await red.pedir('/api/catalogo', {
      headers: { authorization: `Bearer ${laLlave}` },
      // Más generoso que el resto: viene el catálogo completo del sello.
      espera: 30_000,
    });
  } catch (err) {
    return {
      ok: false,
      mensaje: red.esFalloDeRed(err)
        ? 'Sin conexión: no se pudo traer el catálogo.'
        : 'No se pudo traer el catálogo.',
    };
  }

  /* Se consume el cuerpo siempre, aunque la respuesta sea un error: ver
     la advertencia de red.js sobre el temporizador que no se cancela. */
  const cuerpo = await respuesta.json().catch(() => null);

  if (!respuesta.ok) {
    return { ok: false, mensaje: cuerpo?.error ?? 'El servidor no pudo dar el catálogo.' };
  }
  if (!cuerpo || !Array.isArray(cuerpo.bandas)) {
    return { ok: false, mensaje: 'El servidor contestó algo que no es un catálogo.' };
  }

  return { ok: true, resumen: await fusionar(cuerpo) };
}


/* ------------------------------------------------------------
   La fusión
   ------------------------------------------------------------
   Todo en UNA transacción (db.aplicarBajada). Un catálogo aplicado a
   medias —las bandas sí, los productos no— dejaría productos colgando
   de bandas que no están, y ninguna pantalla los mostraría: un
   inventario que existe y no se ve es peor que uno que no bajó.

   Y adentro de esa misma transacción va el CURSOR de la bajada de
   cambios (Fase 5, js/refresco.js). Lo que se acaba de escribir es el
   estado en absoluto hasta la 'seq' que mandó el servidor; de ahí en
   adelante lo que llega son deltas que se le suman encima. Si el cursor
   se escribiera aparte y algo se cortara entremedio, quedaría o bien
   pisado el stock sin mover el cursor —y los deltas que ya están
   adentro se sumarían de nuevo— o bien el cursor adelantado sobre un
   catálogo viejo, que es perder ventas en silencio. Las dos formas de
   equivocarse terminan en un número que no es el de la mesa, así que
   las dos escrituras son una sola.
   ------------------------------------------------------------ */
export async function fusionar(remoto) {
  const [bandasAca, productosAca, variantesAca] = await Promise.all([
    db.obtenerTodos(db.STORES.BANDAS),
    db.obtenerTodos(db.STORES.PRODUCTOS),
    db.obtenerTodos(db.STORES.VARIANTES),
  ]);

  const conflictos = [];

  /* Lo que se decide no escribir arrastra a lo que cuelga de ello: un
     producto de una banda que no entró sería invisible, y una variante
     de un producto que no entró, también. */
  const bandasOmitidas = new Set();
  const productosOmitidos = new Set();

  const bandas = fundir(bandasAca, remoto.bandas ?? [], CAMPOS.bandas, {
    /* El slug es índice ÚNICO en IndexedDB, así que dos bandas con el
       mismo slug y distinto id abortarían la transacción entera con un
       error que no explica nada. Pasa de verdad: dos equipos que crean
       «Zarpa» cada uno por su lado antes de sincronizar. Se salta esa
       banda y se dice qué hacer, en vez de que no baje nada. */
    conflicto: (remota, choque) => {
      bandasOmitidas.add(remota.id);
      conflictos.push(
        `«${remota.name}» existe en los dos lados como dos bandas distintas. `
        + `Renombrá la de acá («${choque.name}») y volvé a traer.`
      );
    },
  });

  // Los ids de banda que van a existir acá cuando esto termine.
  const bandasValidas = new Set([
    ...bandasAca.map((b) => b.id),
    ...(remoto.bandas ?? []).map((b) => b.id).filter((id) => !bandasOmitidas.has(id)),
  ]);

  const productos = fundir(productosAca, remoto.productos ?? [], CAMPOS.productos, {
    omitir: (p) => {
      if (bandasValidas.has(p.bandId)) return false;
      productosOmitidos.add(p.id);
      return true;
    },
    conflicto: (nuevo, choque) => {
      productosOmitidos.add(nuevo.id);
      conflictos.push(
        `«${nuevo.name}» existe en los dos lados como dos productos distintos. `
        + `Renombrá el de acá («${choque.name}») y volvé a traer.`
      );
    },
  });

  const productosValidos = new Set([
    ...productosAca.map((p) => p.id),
    ...(remoto.productos ?? []).map((p) => p.id).filter((id) => !productosOmitidos.has(id)),
  ]);

  const variantes = fundir(variantesAca, remoto.variantes ?? [], CAMPOS.variantes, {
    omitir: (v) => !productosValidos.has(v.productId),
  });

  const lote = [
    { store: db.STORES.BANDAS,    guardar: bandas.guardar },
    { store: db.STORES.PRODUCTOS, guardar: productos.guardar },
    { store: db.STORES.VARIANTES, guardar: variantes.guardar },
  ].filter((x) => x.guardar.length > 0);

  /* "No había nada que traer" es un resultado normal, no un caso raro —
     y aun así hay que escribir, porque el cursor se mueve igual: este
     equipo estaba al día y ahora sabe hasta dónde. */
  await db.aplicarBajada({
    escrituras: lote,
    cursor: refresco.entradaDeCursor(remoto.seq),
  });

  return {
    bandas:    { nuevas: bandas.nuevas,    actualizadas: bandas.actualizadas },
    productos: { nuevas: productos.nuevas, actualizadas: productos.actualizadas },
    variantes: { nuevas: variantes.nuevas, actualizadas: variantes.actualizadas },
    conflictos,
  };
}


/* Compara una lista local con la que mandó el servidor y devuelve solo
   las filas que hay que escribir, con la cuenta de qué es cada una.

   Solo las que hay que escribir, y no todas: reescribir una fila
   idéntica no rompe nada, pero inflaría el "12 actualizados" hasta
   volverlo inútil. El número tiene que decir qué cambió.

   'createdAt' NO se pisa nunca cuando acá ya hay uno. Es el ancla del
   tono de cada banda —se reparten por orden de creación,
   bandas.tonosPorNombre—, así que un createdAt que se mueve es una
   banda que cambia de color sola: lo contrario de lo que un color de
   identidad tiene que hacer. */
function fundir(locales, remotos, campos, { omitir, conflicto } = {}) {
  const porId = new Map(locales.map((x) => [x.id, x]));
  // Solo para los almacenes que tienen slug; en variantes queda vacío.
  const porSlug = new Map(locales.filter((x) => x.slug).map((x) => [x.slug, x]));

  const guardar = [];
  let nuevas = 0;
  let actualizadas = 0;

  for (const remoto of remotos) {
    if (!remoto?.id) continue;
    if (omitir?.(remoto)) continue;

    const local = porId.get(remoto.id);

    if (!local) {
      const choque = remoto.slug ? porSlug.get(remoto.slug) : null;
      if (choque) { conflicto?.(remoto, choque); continue; }

      guardar.push({ ...remoto });
      nuevas += 1;
      continue;
    }

    // Ya está acá: se escribe solo si alguno de los campos cambió.
    const cambio = campos.some((c) => (local[c] ?? null) !== (remoto[c] ?? null));
    if (!cambio) continue;

    guardar.push({
      ...local,
      ...Object.fromEntries(campos.map((c) => [c, remoto[c] ?? null])),
      createdAt: local.createdAt ?? remoto.createdAt ?? null,
      ...(remoto.updatedAt !== undefined
        ? { updatedAt: remoto.updatedAt ?? local.updatedAt ?? null }
        : {}),
    });
    actualizadas += 1;
  }

  return { guardar, nuevas, actualizadas };
}


/* Una frase para mostrar, a partir del resumen. Vive acá y no en la
   pantalla porque la arma quien sabe qué significan los números. */
export function contar(resumen) {
  const partes = [];
  const sumar = (n, uno, varios) => { if (n > 0) partes.push(`${n} ${n === 1 ? uno : varios}`); };

  sumar(resumen.bandas.nuevas,    'banda nueva',    'bandas nuevas');
  sumar(resumen.productos.nuevas, 'producto nuevo', 'productos nuevos');
  sumar(resumen.variantes.nuevas, 'talla nueva',    'tallas nuevas');

  const actualizadas = resumen.bandas.actualizadas
    + resumen.productos.actualizadas
    + resumen.variantes.actualizadas;
  sumar(actualizadas, 'cosa actualizada', 'cosas actualizadas');

  return partes.length === 0 ? 'El catálogo ya estaba al día.' : `${partes.join(', ')}.`;
}
