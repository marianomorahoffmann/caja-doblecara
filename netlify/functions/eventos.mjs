/* ============================================================
   GET /api/eventos — el evento abierto del sello
   ------------------------------------------------------------
   La Fase 3c: un segundo notebook llega a la mesa, inicia sesión y se
   une al evento que ya está en curso, en vez de abrir uno propio. Dos
   eventos abiertos para una misma tocata serían dos arqueos, dos
   efectivos iniciales y un informe partido en dos.

   ------------------------------------------------------------
   Devuelve el ABIERTO y nada más
   ------------------------------------------------------------
   Un evento cerrado es interesante por sus VENTAS, y acá no viajan: son
   cientos de filas con sus líneas, y bajarlas es otro problema (el
   equipo que perdió sus datos, que hoy se resuelve con el respaldo
   .json). Mandar la cáscara de un evento cerrado —su arqueo, su conteo,
   sin una sola venta adentro— sería peor que no mandarlo: la pantalla
   mostraría un evento que vendió cero.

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

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    const equipo = await autenticar(peticion);
    if (!equipo) return error('Token inválido o equipo dado de baja.', 401);

    const sql = conectar();

    /* El más reciente de los abiertos. En régimen hay cero o uno; si
       hubiera dos —dos equipos que abrieron cada uno el suyo antes de
       que esto existiera— unirse al último es lo menos malo, y el otro
       sigue estando en su equipo y en la lista de la cuenta.

       'abierto_en is not null' deja afuera los esqueletos: la fila que
       aplicar.mjs crea cuando una venta llega antes que su apertura
       tiene todo en null, incluido 'cerrado_en', así que sin este filtro
       pasaría por un evento abierto sin serlo. */
    const [fila] = await sql`
      select id, titulo, abierto_en, efectivo_inicial, comision_pct,
             orden_bandas, stock_apertura, bandas_ocultas, productos_ocultos
        from evento
       where sello_id = ${equipo.selloId}
         and cerrado_en is null
         and abierto_en is not null
       order by abierto_en desc
       limit 1`;

    if (!fila) return json({ evento: null });

    return json({
      evento: {
        id: fila.id,
        title: fila.titulo,
        openedAt: fila.abierto_en,
        closedAt: null,
        openingFloat: fila.efectivo_inicial,
        /* numeric(5,2) vuelve como texto en el driver de Postgres, y del
           lado del cliente la comisión es un número: se convierte acá,
           que es donde se sabe por qué. */
        cardFeePct: fila.comision_pct == null ? null : Number(fila.comision_pct),
        bandOrder: fila.orden_bandas ?? [],
        openingStock: fila.stock_apertura ?? [],
        /* Vacío y no null cuando no hay nada oculto: del lado del cliente
           una lista vacía significa "va todo", que es lo mismo que dice
           el null de la base, pero sin obligar a nadie a saberlo. */
        hiddenBands: fila.bandas_ocultas ?? [],
        hiddenProducts: fila.productos_ocultos ?? [],
        countedCash: null,
        difference: null,
        closingStock: null,
      },
    });
  } catch (err) {
    return fallaInterna(err, 'GET /api/eventos');
  }
};
