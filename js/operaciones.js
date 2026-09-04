/* ============================================================
   OPERACIONES.JS — La bandeja de salida
   ------------------------------------------------------------
   Todo lo que este equipo hace y que el servidor tiene que enterarse
   pasa por acá. Este archivo define QUÉ se manda; el motor de envío
   (que llega después) define cuándo y cómo.

   ------------------------------------------------------------
   Lo que viaja son OPERACIONES, no filas
   ------------------------------------------------------------
   La app no manda "cómo quedó el stock" sino "qué se hizo". Es la
   decisión de la que cuelga todo lo demás (SINCRONIZACION.md §4.2), y
   el motivo cabe en un ejemplo. Dos cajas offline toda la noche sobre
   diez poleras:

     A vende 4 y cree que quedan 6. B vende 5 y cree que quedan 5.
     En la caja hay 1.
     Al subir: 10 − 4 − 5 = 1. Correcto.

   Si viajaran filas, el último en subir pisaría al otro y se perdería
   media noche de ventas sin que nadie se entere. Los valores absolutos
   se pisan; los deltas se suman.

   No hubo que inventar un modelo nuevo: db.guardarVenta y
   db.escribirLote ya tienen exactamente esa forma. Lo único que faltaba
   era persistirla.

   ------------------------------------------------------------
   Tres tipos, no siete
   ------------------------------------------------------------
   El acuerdo escribía STOCK_DELTA y PRECIO como tipos propios. Acá van
   los dos —y el alta, la baja y el cambio de nombre— adentro de un solo
   tipo MOVIMIENTO, porque para el servidor son todos el mismo trabajo:
   guardar una línea de bitácora. El tipo real sigue estando, dentro del
   payload, que es donde lo lee quien lo necesita. Cinco tipos que se
   atienden con el mismo código son un solo tipo con un campo.

   ------------------------------------------------------------
   La bitácora se archiva; el catálogo se aplica. Son dos cosas
   ------------------------------------------------------------
   Un Movement guarda snapshots (productName, bandName, talla) y ningún
   id, así que un movimiento de stock no dice a qué VARIANTE
   aplicárselo. Eso estuvo anotado mucho tiempo como el problema que la
   Fase 3b iba a tener que resolver (SINCRONIZACION.md §10, pregunta 8).

   Se resolvió al revés de como estaba planteado: NO agregándole ids al
   movimiento, sino separando las dos preguntas. La bitácora contesta
   POR QUÉ cambió algo y es un texto para leer; las operaciones de
   catálogo (BANDA, PRODUCTO, VARIANTES) contestan QUÉ cambió y son lo
   que el servidor aplica. Un movimiento no mueve stock del otro lado, y
   por eso no necesita saber a qué variante apunta.

   De paso resuelve el agujero que la bitácora no podía tapar: los
   Movement solo existen con un evento abierto (el flag conRegistro de
   montarVistaProductos), así que un producto cargado en la apertura no
   le llegaba al servidor por ningún camino. Las operaciones de catálogo
   no dependen de que haya evento.
   ============================================================ */

import * as db from './db.js';
import { TIPOS } from './tipos-de-operacion.js';

const STORE = db.STORES.OUTBOX;

/* Los tipos viven en su propio archivo porque los importan los DOS
   lados: este y el endpoint que los recibe. Ver el comentario de
   tipos-de-operacion.js — eran dos listas iguales, y desincronizarlas
   fallaba recién cuando alguien vendía. */
export { TIPOS };

/* ------------------------------------------------------------
   Armar una operación
   ------------------------------------------------------------
   Estas funciones NO escriben nada. Devuelven el objeto para que lo
   escriba la transacción que guarda el dato — que es justamente la
   condición que hace que no puedan quedar desparejos (§4.5).
   ------------------------------------------------------------ */

function crear({ tipo, shiftId = null, payload }) {
  return {
    /* La clave de idempotencia del servidor (§5.1): allá el insert es
       ON CONFLICT (id) DO NOTHING, así que reintentar una subida que se
       cortó a mitad no duplica nada.

       Es un UUID NUEVO por operación, no el id del dato. Si fuera el
       saleId, la anulación de una venta chocaría con la venta misma y el
       servidor descartaría una de las dos en silencio. */
    id: db.crearId(),
    tipo,
    /* El evento va afuera del payload además de adentro: el servidor lo
       necesita como columna para poder pedir "las operaciones de este
       evento" sin abrir el jsonb de cada fila. */
    shiftId,
    payload,
    /* El reloj de ESTE equipo, y no vale como orden. El orden oficial lo
       decide el servidor cuando recibe (§5.1). Esta fecha es para
       mostrar: el informe es cronológico. Dos relojes de dos equipos
       nunca van a coincidir y no hace falta que lo hagan. */
    createdAt: new Date().toISOString(),
  };
}

/* Una venta, con sus líneas adentro. Van juntas porque juntas se
   guardaron: mandarlas por separado abriría la posibilidad de una venta
   sin líneas del otro lado, que es el mismo agujero que db.guardarVenta
   cierra de este lado.

   Se manda la venta entera, sin recortar. Los SaleItem ya llevan sus
   snapshots (productName, bandName, unitPrice, productType), así que la
   operación es autosuficiente: el servidor puede materializarla sin
   tener el catálogo, que hoy no tiene. */
export const deVenta = (venta, items) => crear({
  tipo: TIPOS.VENTA,
  shiftId: venta.shiftId,
  payload: { venta, items },
});

/* Una anulación manda SOLO los campos que cambian, no la venta corregida.
   Es la misma regla de arriba: si mandara la venta entera y otro equipo
   hubiera tocado algo, la pisaría. Así el servidor marca lo que hay que
   marcar y no toca nada más. */
export const deAnulacion = (venta) => crear({
  tipo: TIPOS.ANULACION,
  shiftId: venta.shiftId,
  payload: {
    saleId: venta.id,
    voidedAt: venta.voidedAt,
    voidReason: venta.voidReason,
    refunds: venta.refunds,
  },
});

// Una línea de bitácora, tal cual se guardó.
export const deMovimiento = (movimiento) => crear({
  tipo: TIPOS.MOVIMIENTO,
  shiftId: movimiento.shiftId,
  payload: { movimiento },
});

/* ------------------------------------------------------------
   El catálogo
   ------------------------------------------------------------
   Van SIN shiftId, y no es un olvido: el catálogo es del sello y no de
   una tocata. Una banda que se carga un martes cualquiera no pertenece
   a ningún evento, y colgarla del último abierto sería inventar una
   relación que no existe.
   ------------------------------------------------------------ */

/* La banda entera, tal como quedó. Es un valor absoluto y se pisa, que
   acá es lo correcto: un nombre no tiene delta. Con dos cajas editando
   la misma banda gana la última en subir, que es lo mismo que pasa con
   cualquier campo de texto y no tiene arreglo mejor. */
export const deBanda = (banda) => crear({
  tipo: TIPOS.BANDA,
  payload: { banda },
});

// Lo mismo para el producto. El stock no viaja acá: ver deVariantes.
export const deProducto = (producto) => crear({
  tipo: TIPOS.PRODUCTO,
  payload: { producto },
});

/* Las tallas de un producto, partidas en las dos cosas distintas que
   pueden pasarle, porque el servidor las aplica distinto:

     altas  — variantes nuevas. Llevan su stock ENTERO, y eso está bien:
              el id acaba de nacer, así que el insert por id ya es la
              compuerta que impide contarlas dos veces.
     deltas — variantes que ya existían y cambiaron de stock. Va la
              DIFERENCIA (§4.2): si una caja carga +2 y otra vende 3, la
              suma da lo correcto sin importar el orden. Con el valor
              absoluto, la última en subir pisaría a la otra y se
              perdería media noche sin que nadie se entere.

   Los dos pueden venir vacíos; lo que no pasa es que la operación
   exista sin ninguno, porque sincronizarTallas no la crea si no cambió
   nada.

   HUBO UNA TERCERA, 'bajas', y su desaparición es la Fase 4a. Llevaba
   las tallas que se habían vaciado en la grilla, para que el servidor
   las borrara igual que el equipo. Ya no se borra ninguna: vaciar una
   talla es un delta hacia cero (§11.3.c), que es lo que hace que dos
   equipos converjan en vez de resucitársela uno al otro. El servidor
   sigue aceptando el campo de las cajas que todavía no se actualizaron
   —y lo ignora—, porque rechazarlo trabaría su cola (ver
   servidor/aplicar.mjs). */
export const deVariantes = ({ productId, altas, deltas }) => crear({
  tipo: TIPOS.VARIANTES,
  payload: { productId, altas, deltas },
});

/* ------------------------------------------------------------
   El evento
   ------------------------------------------------------------
   Sin esto, el servidor tenía las ventas de un evento y no el evento:
   cada operación llevaba su shiftId, y ese id no apuntaba a nada. La
   consecuencia era que con el notebook muerto se podía reconstruir qué
   se vendió, pero no el arqueo — faltaban el efectivo inicial, la
   comisión, el conteo final y la diferencia.

   El acuerdo (§6, Fase 1) decía "cada venta, anulación y movimiento", y
   eso era exactamente lo que se hacía. El agujero estaba en el acuerdo.
   ------------------------------------------------------------ */

/* Se manda el turno ENTERO, incluido el openingStock. Es la foto del
   inventario al abrir, y es contra lo que se compara todo el arqueo: sin
   ella, el evento que llega al servidor no se puede cuadrar. Son unos
   pocos KB — una línea chica por talla. */
export const deAperturaDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_ABIERTO,
  shiftId: turno.id,
  payload: { turno },
});

/* Al cerrar viajan SOLO los campos que el cierre escribe, no el turno
   corregido. Es la misma regla que la anulación: mandar el registro
   entero pisaría cualquier cosa que otro equipo hubiera tocado. */
export const deCierreDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_CERRADO,
  shiftId: turno.id,
  payload: {
    closedAt: turno.closedAt,
    countedCash: turno.countedCash,
    difference: turno.difference,
    closingStock: turno.closingStock,
    // Viaja porque el cierre la fotografía cuando el evento venía sin
    // ninguna (los abiertos antes de que la apertura la pidiera).
    cardFeePct: turno.cardFeePct,
  },
});

/* Reabrir DESCARTA el conteo del cierre, y por eso es un hecho propio y
   no "un cierre con campos en null". El servidor tiene que poder contar
   que ese arqueo dejó de valer; con un genérico "cambiaron unos campos"
   esa historia se perdería. */
export const deReaperturaDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_REABIERTO,
  shiftId: turno.id,
  payload: { reabiertoEn: new Date().toISOString() },
});

/* Lo que se sumó al evento ya empezado (turnos.sumarAlEvento).

   Viajan las listas ENTERAS y se pisan, al revés que el stock: un
   conjunto no tiene delta. "Ahora lo oculto es esto" es una frase
   completa; "+1 oculto" no significa nada.

   Se manda lo OCULTO y no lo visible, como se guarda (ver
   catalogo.soloVisibles): con una lista de lo visible, un producto
   creado a mitad de evento no estaría en ella y nacería invisible del
   otro lado. */
export const deVisiblesDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_VISIBLES,
  shiftId: turno.id,
  payload: {
    hiddenBands: turno.hiddenBands ?? [],
    hiddenProducts: turno.hiddenProducts ?? [],
  },
});

/* «Este equipo está contando la caja» (§4.18).

   Es la única operación que NO cuenta un hecho: no cambia nada acá ni
   del otro lado, y el servidor la archiva sin tocar ninguna tabla (ver
   servidor/aplicar.mjs). Existe para que la otra caja pueda mostrar
   quién está cerrando y decidir, que es lo que el acuerdo pide: la
   regla de que cierre uno solo se hace VISIBLE, no se impone.

   Viaja por la bandeja como todo lo demás porque es el único camino que
   ya existe entre dos equipos. Un canal aparte para mandar un aviso de
   veinte bytes sería infraestructura nueva para algo que la de ahora
   hace gratis — y en el peor caso, sin señal, el aviso no llega y las
   dos personas se hablan, que es como se resolvía antes de que existiera
   esta app. */
export const deCierreEnCurso = (turno) => crear({
  tipo: TIPOS.EVENTO_CERRANDO,
  shiftId: turno.id,
  payload: { en: new Date().toISOString() },
});

/* Archivar un evento, o recuperarlo (turnos.archivarTurno, sql/09).

   Viaja un booleano y no dos tipos de operación, por la misma regla que
   hizo que archivar una banda no fuera un tipo aparte: para el servidor
   las dos direcciones son la misma sentencia sobre el mismo campo.

   Y viaja, aunque el evento sea de este equipo y de nadie más: desde la
   Fase 4 la lista es la de la CUENTA, así que un evento archivado en un
   notebook tiene que desaparecer de la lista de los otros. Si el evento
   no está allá, el servidor no lo inventa — ver servidor/aplicar.mjs. */
export const deArchivadoDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_ARCHIVADO,
  shiftId: turno.id,
  payload: { active: turno.active !== false },
});

/* La corrección de la comisión (turnos.fijarComisionTarjeta). Es una
   reparación y no el camino normal, pero tiene que subir igual: cambia
   lo que el informe le descuenta a cada banda, y un servidor con el
   porcentaje viejo le mostraría a un sello números distintos de los que
   tiene impresos. */
export const deComisionDeEvento = (turno) => crear({
  tipo: TIPOS.EVENTO_COMISION,
  shiftId: turno.id,
  payload: { cardFeePct: turno.cardFeePct, corregidoEn: new Date().toISOString() },
});

/* Envuelve operaciones para meterlas en un db.escribirLote. Existe para
   que los módulos que la usan no tengan que nombrar el almacén: si un día
   la bandeja cambia de forma, cambia acá y en ningún otro lado. */
export const paraLote = (operaciones) => ({ store: STORE, guardar: operaciones });

/* ------------------------------------------------------------
   Lectura
   ------------------------------------------------------------ */

/* Las que faltan subir, en el orden en que se hicieron. getAll() sobre un
   almacén con clave autoincremental ya devuelve en orden de clave, que es
   el orden de la cola. */
export const pendientes = () => db.obtenerTodos(STORE);

// Cuántas faltan. Es el número que el panel muestra como "sin subir".
export const cuantasPendientes = () => db.contar(STORE);

/* Saca de la bandeja las que ya están en el servidor.

   Se llama DESPUÉS de que el servidor confirmó, nunca antes. Si el
   proceso muere entre una cosa y la otra, esas operaciones se vuelven a
   mandar en la próxima pasada y allá se descartan por id (§5.1). El
   orden es ese porque el error tolerable es subir dos veces; perder una
   venta no lo es.

   Van todas en una transacción, no de a una: media bandeja borrada
   dejaría al equipo reenviando un pedazo del lote sin razón. */
export const descartar = (ordenes) =>
  db.escribirLote([{ store: STORE, eliminar: ordenes }]);
