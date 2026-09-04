/* ============================================================
   GET /api/catalogo — el catálogo del sello, para el equipo que no lo tiene
   ------------------------------------------------------------
   La otra mitad de la Fase 3b. La primera hizo que un producto cargado
   acá llegue al servidor; esta hace que llegue al OTRO equipo, que es
   el entregable de verdad: montar una segunda caja sin volver a tipear
   cuarenta poleras.

   ------------------------------------------------------------
   Devuelve un ÁRBOL COMPLETO o no lo devuelve
   ------------------------------------------------------------
   Las tres consultas se filtran entre sí a propósito: un producto sale
   solo si su banda sale, y una variante solo si su producto sale.

   El motivo son los ESQUELETOS. Cuando una operación llega antes que su
   contenedor —un PRODUCTO cuya BANDA todavía no subió— aplicar.mjs
   inserta la fila que falta con el nombre vacío, para que la foreign key
   no tire abajo la transacción y trabe la cola. Es una fila que existe
   para no romper nada, no un dato: mandarla del otro lado pintaría una
   banda sin nombre en el catálogo de otro equipo.

   Un producto cuya banda todavía es un esqueleto, entonces, no baja
   todavía. No se pierde: cuando la BANDA de verdad llegue, la próxima
   bajada lo trae con su nombre puesto.

   ------------------------------------------------------------
   Habla el idioma del CLIENTE, no el suyo
   ------------------------------------------------------------
   Adentro el servidor usa castellano y snake_case (ver sql/04); el
   modelo del cliente calca los nombres de la tienda online (Band,
   Product, ProductVariant). La traducción va acá y no allá por simetría
   con la importación del historial, que traduce en la misma frontera y
   en la dirección contraria. Lo que llega a la app tiene exactamente la
   forma que la app guarda, así que la fusión no traduce nada: compara y
   escribe.

   ------------------------------------------------------------
   Y dice HASTA DÓNDE llega la foto
   ------------------------------------------------------------
   El campo 'seq'. Lo que baja acá es el estado en absoluto; lo que baja
   por /api/cambios son deltas que se le suman encima. Sin un punto de
   partida común, esos deltas se sumarían dos veces o no se sumarían
   nunca — y las dos cosas terminan en un stock que no es el de la mesa.
   Es el único campo de esta respuesta que no describe el catálogo sino
   la conversación.

   ------------------------------------------------------------
   Es de LECTURA, como /api/cuenta
   ------------------------------------------------------------
   Y por eso es GET. La regla de "solo POST" de http.mjs existe porque un
   GET lo puede disparar un link o un preload, y ninguno de esos tiene
   que poder escribir. Acá no hay nada que escribir.

   Sin paginar, y a propósito: el catálogo de un sello son decenas de
   filas, no miles. El día que eso deje de ser cierto, el problema va a
   ser visible mucho antes acá.
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { autenticar } from '../../servidor/auth.mjs';
import { consultaSeqAplicada, numeroDeSeq } from '../../servidor/aplicar.mjs';
import { json, error, exigirGet, fallaInterna } from '../../servidor/http.mjs';

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    /* Solo una CAJA, y no el operador. El panel del §4.25 mira números y
       estados, no inventario; y aunque algún día quisiera verlo, este
       endpoint existe para que un equipo se lo copie a su base local —
       que es justo lo que un teléfono que mira de lejos no tiene que
       poder hacer. */
    const equipo = await autenticar(peticion);
    if (!equipo) return error('Token inválido o equipo dado de baja.', 401);

    const sql = conectar();
    const sello = equipo.selloId;

    /* Las tres en una transacción: el driver HTTP de Neon las manda en
       un solo viaje, y además garantiza que las tres vean la MISMA foto.
       Sueltas, una venta que entra entremedio podría devolver un
       producto sin la variante que la venta acaba de mover. */
    const [bandas, productos, variantes, hastaDonde] = await sql.transaction([
      sql`
        select id, nombre, slug, activa, creada_en
          from banda
         where sello_id = ${sello}
           and nombre <> ''
         order by creada_en asc nulls last`,

      /* El join con banda no es para traer nada de ella: es el filtro
         que deja afuera los productos cuya banda todavía es un
         esqueleto. */
      sql`
        select p.id, p.banda_id, p.nombre, p.slug, p.precio_base, p.tipo,
               p.activo, p.creado_en, p.actualizado_en
          from producto p
          join banda b on b.id = p.banda_id and b.nombre <> ''
         where p.sello_id = ${sello}
           and p.nombre <> ''`,

      sql`
        select v.id, v.producto_id, v.talla, v.color, v.color_hex,
               v.stock, v.precio_propio
          from variante v
          join producto p on p.id = v.producto_id and p.nombre <> ''
          join banda b    on b.id = p.banda_id     and b.nombre <> ''
         where v.sello_id = ${sello}`,

      /* Y hasta dónde llega esta foto (Fase 5). El equipo que la baja
         se copia el stock en ABSOLUTO; de ahí en adelante lo que le
         llega son deltas (/api/cambios), y necesita saber desde qué
         punto del log empezar a sumarlos. Un cursor mal puesto es stock
         contado dos veces o stock perdido, así que va en la MISMA
         transacción que el catálogo — ver consultaSeqAplicada. */
      consultaSeqAplicada(sql, sello),
    ]);

    return json({
      seq: numeroDeSeq(hastaDonde),
      bandas: bandas.map((b) => ({
        id: b.id,
        name: b.nombre,
        slug: b.slug,
        active: b.activa,
        createdAt: b.creada_en,
      })),

      productos: productos.map((p) => ({
        id: p.id,
        bandId: p.banda_id,
        name: p.nombre,
        slug: p.slug,
        basePrice: p.precio_base,
        type: p.tipo,
        active: p.activo,
        createdAt: p.creado_en,
        updatedAt: p.actualizado_en,
      })),

      variantes: variantes.map((v) => ({
        id: v.id,
        productId: v.producto_id,
        size: v.talla,
        color: v.color,
        colorHex: v.color_hex,
        stock: v.stock,
        priceOverride: v.precio_propio,
      })),
    });
  } catch (err) {
    return fallaInterna(err, 'GET /api/catalogo');
  }
};
