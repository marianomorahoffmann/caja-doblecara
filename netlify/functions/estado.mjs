/* GET /api/estado — la cuenta entera del sello, para que el equipo la copie.

   Catálogo, eventos, ventas con sus líneas y bitácora, con la forma de los
   almacenes del cliente. El equipo reemplaza su copia con esto (ver
   js/sincronizar.js), así que lo que no viaja acá se pierde allá.

   Antes de leer se aplica lo pendiente del log: si algo quedara sin
   aplicar, la foto no incluiría ventas que el equipo ya subió y, al
   reemplazar, desaparecerían de su pantalla. En ese caso se contesta 503
   y el equipo sigue con lo que tiene.

   Con ?desde=<seq> y nada nuevo desde ese seq, contesta solo
   { seq, sinCambios: true }: el equipo pregunta cada 30 s, y bajar la
   cuenta entera cada vez gastaría datos móviles en la tocata. */

import { conectar } from '../../servidor/base.mjs';
import { autenticar } from '../../servidor/auth.mjs';
import { aplicarPendientes } from '../../servidor/aplicar.mjs';
import { json, error, exigirGet, fallaInterna } from '../../servidor/http.mjs';

export default async (peticion) => {
  const noEsGet = exigirGet(peticion);
  if (noEsGet) return noEsGet;

  try {
    const equipo = await autenticar(peticion);
    if (!equipo) return error('Token inválido o equipo dado de baja.', 401);

    const sql = conectar();
    const sello = equipo.selloId;

    const aplicado = await aplicarPendientes(sql, sello);
    if (aplicado.quedan !== 0) {
      return error('El servidor no pudo aplicar todo lo que recibió. Se reintenta solo.', 503);
    }

    const [{ ultimo }] = await sql`
      select coalesce(max(seq), 0)::text as ultimo from operacion where sello_id = ${sello}`;
    const desde = new URL(peticion.url).searchParams.get('desde');
    if (desde != null && Number(desde) === Number(ultimo)) {
      return json({ seq: Number(ultimo), sinCambios: true });
    }

    // Una sola transacción: las consultas ven la misma foto.
    // Las filas con nombre vacío son esqueletos (ver aplicar.mjs) y no bajan.
    const [[{ seq }], bandas, productos, variantes, eventos, ventas, items, movimientos] = await sql.transaction([
      sql`select coalesce(max(seq), 0)::text as seq from operacion where sello_id = ${sello}`,

      sql`
        select id, nombre, slug, activa, creada_en
          from banda
         where sello_id = ${sello} and nombre <> ''`,

      sql`
        select p.id, p.banda_id, p.nombre, p.slug, p.precio_base, p.tipo,
               p.activo, p.creado_en, p.actualizado_en
          from producto p
          join banda b on b.id = p.banda_id and b.nombre <> ''
         where p.sello_id = ${sello} and p.nombre <> ''`,

      sql`
        select v.id, v.producto_id, v.talla, v.color, v.color_hex, v.stock, v.precio_propio
          from variante v
          join producto p on p.id = v.producto_id and p.nombre <> ''
          join banda b    on b.id = p.banda_id     and b.nombre <> ''
         where v.sello_id = ${sello}`,

      sql`
        select id, titulo, abierto_en, cerrado_en, efectivo_inicial, comision_pct,
               orden_bandas, stock_apertura, bandas_ocultas, productos_ocultos,
               efectivo_contado, diferencia, stock_cierre
          from evento
         where sello_id = ${sello} and abierto_en is not null`,

      sql`
        select v.id, v.evento_id, v.total, v.pagos, v.creada_en,
               v.anulada_en, v.motivo_anulacion, v.devoluciones
          from venta v
          join evento e on e.id = v.evento_id and e.abierto_en is not null
         where v.sello_id = ${sello}`,

      sql`
        select vi.id, vi.venta_id, vi.producto_id, vi.variante_id,
               vi.producto_nombre, vi.producto_tipo, vi.variante_desc,
               vi.banda_nombre, vi.banda_id, vi.cantidad, vi.precio_unit
          from venta_item vi
          join venta v  on v.id = vi.venta_id
          join evento e on e.id = v.evento_id and e.abierto_en is not null
         where vi.sello_id = ${sello}`,

      sql`
        select m.id, m.evento_id, m.tipo, m.producto_nombre, m.banda_nombre, m.talla,
               m.desde, m.hasta, m.motivo, m.creado_en
          from movimiento m
          left join evento e on e.id = m.evento_id
         where m.sello_id = ${sello}
           and (m.evento_id is null or e.abierto_en is not null)`,
    ]);

    return json({
      seq: Number(seq),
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
      eventos: eventos.map((e) => ({
        id: e.id,
        title: e.titulo,
        openedAt: e.abierto_en,
        closedAt: e.cerrado_en ?? null,
        openingFloat: e.efectivo_inicial ?? 0,
        // numeric(5,2) llega como texto desde Postgres.
        cardFeePct: e.comision_pct == null ? null : Number(e.comision_pct),
        bandOrder: e.orden_bandas ?? [],
        openingStock: e.stock_apertura ?? [],
        hiddenBands: e.bandas_ocultas ?? [],
        hiddenProducts: e.productos_ocultos ?? [],
        countedCash: e.efectivo_contado ?? null,
        difference: e.diferencia ?? null,
        closingStock: e.stock_cierre ?? null,
      })),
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
        shiftId: m.evento_id ?? null,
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
  } catch (err) {
    return fallaInterna(err, 'GET /api/estado');
  }
};
