/* ============================================================
   GET /api/eventos — el evento abierto del sello
   ------------------------------------------------------------
   La Fase 3c: un segundo notebook llega a la mesa, inicia sesión y se
   une al evento que ya está en curso, en vez de abrir uno propio. Dos
   eventos abiertos para una misma tocata serían dos arqueos, dos
   efectivos iniciales y un informe partido en dos.

   ------------------------------------------------------------
   Dos preguntas, y la segunda llegó después
   ------------------------------------------------------------
     GET /api/eventos            el evento ABIERTO del sello, sin ventas.
                                 Es unirse (Fase 3c).
     GET /api/eventos?id=<uuid>  ESE evento ENTERO: su arqueo, sus ventas
                                 con sus líneas y su bitácora.

   La segunda es la misma pregunta con otro alcance —«dame este evento
   para copiármelo»— y por eso vive acá y no en un endpoint nuevo: dos
   endpoints que contestan lo mismo son dos que algún día contestan
   distinto. Lo único que cambia es CUÁL evento y cuánto de él.

   **Por qué hizo falta.** Estaba escrito que un evento cerrado no baja
   porque lo interesante son sus ventas y esas no viajaban —y que eso
   era «otro problema»—. La Fase 4 convirtió la pantalla principal en
   la de la cuenta, y ahí ese hueco dejó de ser teórico: un evento que
   hizo otro notebook aparece en la lista, se ve cuánto vendió y NO SE
   PUEDE ABRIR — ni su detalle ni su informe en PDF, que es justamente
   lo que uno se lleva a la casa a hacer las cuentas.

   Las ventas de un evento son cientos de filas, no miles: bajan de una,
   sin paginar, y quien aprieta el botón está esperando esa respuesta.
   El día que un evento no entre en una respuesta, el problema va a ser
   visible mucho antes acá.

   Y baja UN evento, el que se pide. No hay «traeme todo el historial»:
   eso sería descargar temporadas enteras para mirar una noche.

   Lo que sí hace falta del abierto es TODO: el efectivo inicial y la
   comisión, porque son inmutables y el arqueo se cuadra contra ellos; el
   orden de las bandas, que se congela al abrir y tiene que ser el mismo
   en las dos cajas; la foto del stock de apertura; y qué se dejó en casa
   (sql/08), sin lo cual la segunda caja mostraría el catálogo entero.

   ------------------------------------------------------------
   Habla el idioma del CLIENTE
   ------------------------------------------------------------
   Igual que /api/catalogo: la traducción va en el borde. Lo que llega a
   la app tiene exactamente la forma de un Shift, así que unirse es
   guardarlo, sin traducir nada por el camino.

   Ojo con los que faltan: 'closedAt' viene siempre en null —es el
   abierto— y los campos del cierre no se mandan. No es una omisión: un
   evento en curso no los tiene.

   ------------------------------------------------------------
   Solo una CAJA
   ------------------------------------------------------------
   Como /api/catalogo, y por lo mismo: esto existe para que un equipo se
   copie el evento a su base local, que es justo lo que un panel que mira
   de lejos no tiene que poder hacer.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { autenticar } from '../../servidor/auth.mjs';
import { json, error, exigirGet, fallaInterna } from '../../servidor/http.mjs';

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* La forma de un Shift, tal como la guarda el cliente. La usan las dos
   ramas de este endpoint, y por eso está sola en una función: el evento
   abierto y uno pasado tienen que llegar IGUALES del otro lado, o unirse
   y traerse un evento guardarían dos objetos distintos con el mismo
   nombre. */
const comoShift = (f) => ({
  id: f.id,
  title: f.titulo,
  openedAt: f.abierto_en,
  closedAt: f.cerrado_en ?? null,
  openingFloat: f.efectivo_inicial,
  /* numeric(5,2) vuelve como texto en el driver de Postgres, y del lado
     del cliente la comisión es un número: se convierte acá, que es
     donde se sabe por qué. */
  cardFeePct: f.comision_pct == null ? null : Number(f.comision_pct),
  bandOrder: f.orden_bandas ?? [],
  openingStock: f.stock_apertura ?? [],
  /* Vacío y no null cuando no hay nada oculto: del lado del cliente una
     lista vacía significa "va todo", que es lo mismo que dice el null de
     la base, pero sin obligar a nadie a saberlo. */
  hiddenBands: f.bandas_ocultas ?? [],
  hiddenProducts: f.productos_ocultos ?? [],
  countedCash: f.efectivo_contado ?? null,
  difference: f.diferencia ?? null,
  closingStock: f.stock_cierre ?? null,
});

/* ------------------------------------------------------------
   Un evento ENTERO
   ------------------------------------------------------------
   El evento, sus ventas con sus líneas y su bitácora. Sale con la misma
   forma con la que el cliente los SUBE (js/historial.js), y eso no es
   casualidad ni comodidad: es el mismo evento viajando en las dos
   direcciones, así que una sola forma significa que no hay dos
   traducciones que puedan discrepar.

   Las líneas viajan aparte de sus ventas y el cliente las junta por
   'saleId', que es como las guarda (dos almacenes, no uno anidado).
   ------------------------------------------------------------ */
async function unoEntero(sql, sello, id) {
  const [[evento], ventas, items, movimientos] = await sql.transaction([
    sql`
      select id, titulo, abierto_en, cerrado_en, efectivo_inicial, comision_pct,
             orden_bandas, stock_apertura, bandas_ocultas, productos_ocultos,
             efectivo_contado, diferencia, stock_cierre
        from evento
       where id = ${id} and sello_id = ${sello}`,

    sql`
      select id, evento_id, total, pagos, creada_en,
             anulada_en, motivo_anulacion, devoluciones
        from venta
       where evento_id = ${id} and sello_id = ${sello}
       order by creada_en asc nulls last`,

    /* Las líneas por el evento y no por una lista de ids de venta: una
       sola consulta y un solo índice, en vez de armar un IN con
       trescientos uuid. */
    sql`
      select vi.id, vi.venta_id, vi.producto_id, vi.variante_id,
             vi.producto_nombre, vi.producto_tipo, vi.variante_desc,
             vi.banda_nombre, vi.banda_id, vi.cantidad, vi.precio_unit
        from venta_item vi
        join venta v on v.id = vi.venta_id
       where v.evento_id = ${id} and vi.sello_id = ${sello}`,

    sql`
      select id, tipo, producto_nombre, banda_nombre, talla,
             desde, hasta, motivo, creado_en
        from movimiento
       where evento_id = ${id} and sello_id = ${sello}
       order by creado_en asc nulls last`,
  ]);

  /* Un evento que no existe, o que es de otro sello, contestan lo mismo
     y a propósito: el §4.11 no distingue entre "no está" y "no es tuyo",
     porque distinguirlas sería contarle a un sello qué ids existen en
     otro. */
  if (!evento) return error('Ese evento no está en esta cuenta.', 404);

  return json({
    evento: comoShift(evento),
    ventas: ventas.map((v) => ({
      id: v.id,
      shiftId: v.evento_id,
      total: v.total,
      payments: v.pagos ?? [],
      createdAt: v.creada_en,
      voidedAt: v.anulada_en ?? null,
      voidReason: v.motivo_anulacion ?? null,
      refunds: v.devoluciones ?? [],
    })),
    items: items.map((i) => ({
      id: i.id,
      saleId: i.venta_id,
      productId: i.producto_id,
      variantId: i.variante_id,
      productName: i.producto_nombre,
      productType: i.producto_tipo,
      variantDescription: i.variante_desc,
      bandName: i.banda_nombre,
      bandId: i.banda_id,
      quantity: i.cantidad,
      unitPrice: i.precio_unit,
    })),
    movimientos: movimientos.map((m) => ({
      id: m.id,
      shiftId: id,
      tipo: m.tipo,
      productName: m.producto_nombre,
      bandName: m.banda_nombre,
      talla: m.talla,
      desde: m.desde,
      hasta: m.hasta,
      motivo: m.motivo,
      createdAt: m.creado_en,
    })),
  });
}

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    const equipo = await autenticar(peticion);
    if (!equipo) return error('Token inválido o equipo dado de baja.', 401);

    const sql = conectar();

    /* ¿Pidió uno puntual? Entonces se contesta ese, entero (ver la
       cabecera). El id se valida acá y no adentro de la consulta: un
       texto cualquiera en un ::uuid rebota como error de la base, y eso
       llega como un 500 que no explica nada. */
    const pedido = new URL(peticion.url).searchParams.get('id');
    if (pedido != null) {
      if (!ES_UUID.test(pedido)) return error('El id del evento no es un UUID.');
      return await unoEntero(sql, equipo.selloId, pedido);
    }

    /* El más reciente de los abiertos. En régimen hay cero o uno; si
       hubiera dos —dos equipos que abrieron cada uno el suyo antes de
       que esto existiera— unirse al último es lo menos malo, y el otro
       sigue estando en su equipo y en la lista de la cuenta.

       'abierto_en is not null' deja afuera los esqueletos: la fila que
       aplicar.mjs crea cuando una venta llega antes que su apertura
       tiene todo en null, incluido 'cerrado_en', así que sin este filtro
       pasaría por un evento abierto sin serlo. */
    const [fila] = await sql`
      select id, titulo, abierto_en, cerrado_en, efectivo_inicial, comision_pct,
             orden_bandas, stock_apertura, bandas_ocultas, productos_ocultos,
             efectivo_contado, diferencia, stock_cierre
        from evento
       where sello_id = ${equipo.selloId}
         and cerrado_en is null
         and abierto_en is not null
       order by abierto_en desc
       limit 1`;

    if (!fila) return json({ evento: null });

    /* Los campos del cierre vienen en null porque este es el ABIERTO y
       no los tiene; comoShift los lee de la fila, que los tiene en null.
       No es una omisión: un evento en curso no se cerró. */
    return json({ evento: comoShift(fila) });
  } catch (err) {
    return fallaInterna(err, 'GET /api/eventos');
  }
};
