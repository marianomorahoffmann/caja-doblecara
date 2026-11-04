/* APLICAR.MJS — el log de operaciones se convierte en las tablas del estado.

   Se aplica en orden de 'seq' (el del servidor; los relojes de los equipos
   no coinciden). Aplicar dos veces da lo mismo que una: los inserts van por
   el id del cliente con ON CONFLICT DO NOTHING, y el stock solo se mueve por
   las líneas que la sentencia acaba de insertar de verdad (los CTE de VENTA
   y ANULACION). 'aplicada_en' se marca en la misma transacción.

   Fallar al aplicar no hace fallar la subida: la operación ya quedó
   guardada y se reintenta en la próxima. /api/estado no contesta mientras
   quede algo pendiente.

   Los MOVIMIENTO son bitácora: se archivan y no tocan el stock. El
   inventario (banda, producto, variante, pack) es de cada evento, y se va
   con él al eliminarlo (on delete cascade). */

import { TIPOS } from '../js/tipos-de-operacion.js';

const POR_PASADA = 100;
const MAX_PASADAS = 5;

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidONada = (x) => (ES_UUID.test(String(x ?? '')) ? String(x) : null);

const comoTexto = (x) => (x == null ? null : String(x));

const comoEntero = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Math.trunc(Number(x)) : null);

function sentenciasPara(sql, sello, fila) {
  const p = fila.payload ?? {};
  const evento = uuidONada(fila.evento_id);

  // Una venta puede llegar antes que la apertura de su evento: se crea la
  // fila vacía para que la foreign key no rebote, y EVENTO_ABIERTO la
  // completa rellenando solo lo que está en null.
  const conEvento = evento
    ? [sql`insert into evento (id, sello_id) values (${evento}, ${sello})
           on conflict (id) do nothing`]
    : [];

  switch (fila.tipo) {
    // Un evento nuevo, en armado. Rellena solo lo que está en null: si ya
    // llegó una corrección (EVENTO_DATOS) o la apertura, no se pisa.
    case TIPOS.EVENTO_CREADO: {
      const t = p.turno ?? {};
      if (!evento) return [];
      return [
        sql`
          insert into evento (id, sello_id, titulo, fecha, comision_pct, creado_en)
          values (${evento}, ${sello}, ${t.title ?? null}, ${t.date ?? null},
                  ${t.cardFeePct ?? null}, ${t.createdAt ?? null})
          on conflict (id) do update set
            titulo       = coalesce(evento.titulo, excluded.titulo),
            fecha        = coalesce(evento.fecha, excluded.fecha),
            comision_pct = coalesce(evento.comision_pct, excluded.comision_pct),
            creado_en    = coalesce(evento.creado_en, excluded.creado_en)`,
      ];
    }

    case TIPOS.EVENTO_DATOS: {
      if (!evento) return [];
      return [
        ...conEvento,
        sql`update evento set titulo = ${p.title ?? null}, fecha = ${p.date ?? null}
             where id = ${evento} and sello_id = ${sello}`,
      ];
    }

    case TIPOS.EVENTO_ABIERTO: {
      const t = p.turno ?? {};
      if (!evento) return [];
      return [
        ...conEvento,
        sql`
          insert into evento (id, sello_id, titulo, abierto_en,
                              efectivo_inicial, comision_pct,
                              orden_bandas, stock_apertura)
          values (${evento}, ${sello}, ${t.title ?? null}, ${t.openedAt ?? null},
                  ${t.openingFloat ?? null}, ${t.cardFeePct ?? null},
                  ${JSON.stringify(t.bandOrder ?? [])}::jsonb,
                  ${JSON.stringify(t.openingStock ?? [])}::jsonb)
          on conflict (id) do update set
            titulo           = coalesce(evento.titulo, excluded.titulo),
            abierto_en       = coalesce(evento.abierto_en, excluded.abierto_en),
            efectivo_inicial = coalesce(evento.efectivo_inicial, excluded.efectivo_inicial),
            comision_pct     = coalesce(evento.comision_pct, excluded.comision_pct),
            orden_bandas     = coalesce(evento.orden_bandas, excluded.orden_bandas),
            stock_apertura   = coalesce(evento.stock_apertura, excluded.stock_apertura)`,
      ];
    }

    case TIPOS.EVENTO_CERRADO: {
      if (!evento) return [];
      return [
        ...conEvento,
        sql`
          update evento set
            cerrado_en       = ${p.closedAt ?? null},
            efectivo_contado = ${p.countedCash ?? null},
            diferencia       = ${p.difference ?? null},
            stock_cierre     = ${JSON.stringify(p.closingStock ?? [])}::jsonb,
            comision_pct     = coalesce(${p.cardFeePct ?? null}::numeric, comision_pct)
          where id = ${evento} and sello_id = ${sello}`,
      ];
    }

    case TIPOS.EVENTO_REABIERTO: {
      if (!evento) return [];
      return [
        ...conEvento,
        sql`
          update evento set cerrado_en = null, efectivo_contado = null,
                            diferencia = null, stock_cierre = null
           where id = ${evento} and sello_id = ${sello}`,
      ];
    }

    case TIPOS.EVENTO_COMISION: {
      if (!evento || p.cardFeePct == null) return [];
      return [
        ...conEvento,
        sql`update evento set comision_pct = ${p.cardFeePct}
             where id = ${evento} and sello_id = ${sello}`,
      ];
    }

    // En armado o cerrado, nunca con la caja abierta. Todo lo suyo cae en
    // cascada: inventario, packs, ventas, bitácora y efectivo.
    case TIPOS.EVENTO_ELIMINADO: {
      if (!evento) return [];
      return [
        sql`delete from evento
             where id = ${evento} and sello_id = ${sello}
               and (cerrado_en is not null or abierto_en is null)`,
      ];
    }

    case TIPOS.VENTA: {
      const v = p.venta ?? {};
      const id = uuidONada(v.id);
      if (!id) return [];

      const items = (Array.isArray(p.items) ? p.items : [])
        .filter((i) => uuidONada(i?.id) && uuidONada(i?.saleId));

      return [
        ...conEvento,
        sql`
          insert into venta (id, sello_id, evento_id, total, pagos, creada_en,
                             anulada_en, motivo_anulacion, devoluciones)
          values (${id}, ${sello}, ${evento}, ${Number(v.total) || 0},
                  ${JSON.stringify(v.payments ?? [])}::jsonb, ${v.createdAt ?? null},
                  ${v.voidedAt ?? null}, ${v.voidReason ?? null},
                  ${JSON.stringify(v.refunds ?? [])}::jsonb)
          on conflict (id) do nothing`,

        sql`
          with entraron as (
            insert into venta_item (id, sello_id, venta_id, producto_id, variante_id,
                                    producto_nombre, producto_tipo, variante_desc,
                                    banda_nombre, banda_id, cantidad, precio_unit, pack_nombre)
            select (i->>'id')::uuid, ${sello}, (i->>'saleId')::uuid,
                   (i->>'productId')::uuid, (i->>'variantId')::uuid,
                   i->>'productName', i->>'productType', i->>'variantDescription',
                   i->>'bandName', (i->>'bandId')::uuid,
                   coalesce((i->>'quantity')::int, 0), coalesce((i->>'unitPrice')::int, 0),
                   i->>'packName'
              from jsonb_array_elements(${JSON.stringify(items)}::jsonb) as i
            on conflict (id) do nothing
            returning variante_id, cantidad
          ), por_variante as (
            select variante_id, sum(cantidad)::int as unidades
              from entraron where variante_id is not null
             group by variante_id
          )
          update variante v set stock = v.stock - pv.unidades
            from por_variante pv
           where v.id = pv.variante_id and v.sello_id = ${sello}`,
      ];
    }

    case TIPOS.ANULACION: {
      const id = uuidONada(p.saleId);
      if (!id) return [];
      return [
        sql`
          with anulada as (
            update venta set
              anulada_en       = ${p.voidedAt ?? null},
              motivo_anulacion = ${p.voidReason ?? null},
              devoluciones     = ${JSON.stringify(p.refunds ?? [])}::jsonb
             where id = ${id} and sello_id = ${sello} and anulada_en is null
            returning id
          ), por_variante as (
            select vi.variante_id, sum(vi.cantidad)::int as unidades
              from venta_item vi join anulada a on vi.venta_id = a.id
             where vi.variante_id is not null
             group by vi.variante_id
          )
          update variante v set stock = v.stock + pv.unidades
            from por_variante pv
           where v.id = pv.variante_id and v.sello_id = ${sello}`,
      ];
    }

    case TIPOS.MOVIMIENTO: {
      const m = p.movimiento ?? {};
      const id = uuidONada(m.id);
      if (!id || !m.tipo) return [];
      return [
        ...conEvento,
        sql`
          insert into movimiento (id, sello_id, evento_id, tipo, producto_nombre,
                                  banda_nombre, talla, desde, hasta, motivo, creado_en)
          values (${id}, ${sello}, ${evento}, ${String(m.tipo)},
                  ${m.productName ?? null}, ${m.bandName ?? null}, ${m.talla ?? null},
                  ${comoTexto(m.desde)}, ${comoTexto(m.hasta)},
                  ${m.motivo ?? null}, ${m.createdAt ?? null})
          on conflict (id) do nothing`,
      ];
    }

    // Un equipo sin actualizar todavía manda bandas sin evento: entran, pero
    // no bajan (ver estado.mjs).
    case TIPOS.BANDA: {
      const b = p.banda ?? {};
      const id = uuidONada(b.id);
      if (!id) return [];
      return [
        ...conEvento,
        sql`
          insert into banda (id, sello_id, evento_id, nombre, slug, creada_en)
          values (${id}, ${sello}, ${evento}, ${String(b.name ?? '')}, ${b.slug ?? null},
                  ${b.createdAt ?? null})
          on conflict (id) do update set
            evento_id = coalesce(excluded.evento_id, banda.evento_id),
            nombre = excluded.nombre,
            slug   = excluded.slug,
            -- La fecha de creación NO se pisa. La fila que ya está la
            -- tiene buena, y un esqueleto la dejó en null.
            creada_en = coalesce(banda.creada_en, excluded.creada_en)`,
      ];
    }

    case TIPOS.PRODUCTO: {
      const pr = p.producto ?? {};
      const id = uuidONada(pr.id);
      if (!id) return [];
      const banda = uuidONada(pr.bandId);

      return [
        ...(banda ? [sql`
          insert into banda (id, sello_id, nombre) values (${banda}, ${sello}, '')
          on conflict (id) do nothing`] : []),
        sql`
          insert into producto (id, sello_id, banda_id, nombre, slug, precio_base,
                                tipo, creado_en, actualizado_en)
          values (${id}, ${sello}, ${banda}, ${String(pr.name ?? '')}, ${pr.slug ?? null},
                  ${comoEntero(pr.basePrice)}, ${pr.type ?? null},
                  ${pr.createdAt ?? null}, ${pr.updatedAt ?? null})
          on conflict (id) do update set
            banda_id       = excluded.banda_id,
            nombre         = excluded.nombre,
            slug           = excluded.slug,
            precio_base    = excluded.precio_base,
            tipo           = excluded.tipo,
            creado_en      = coalesce(producto.creado_en, excluded.creado_en),
            actualizado_en = excluded.actualizado_en`,
      ];
    }

    // Las altas traen su stock entero; los cambios, deltas que se suman.
    // Una talla vaciada llega como delta a cero: no se borra ninguna.
    case TIPOS.VARIANTES: {
      const producto = uuidONada(p.productId);
      if (!producto) return [];

      const altas  = (Array.isArray(p.altas) ? p.altas : []).filter((v) => uuidONada(v?.id));
      const deltas = (Array.isArray(p.deltas) ? p.deltas : []).filter((v) => uuidONada(v?.id));

      return [
        sql`
          insert into producto (id, sello_id, nombre) values (${producto}, ${sello}, '')
          on conflict (id) do nothing`,

        ...(altas.length ? [sql`
          insert into variante (id, sello_id, producto_id, talla, stock)
          select (v->>'id')::uuid, ${sello}, ${producto}, v->>'talla',
                 coalesce((v->>'stock')::int, 0)
            from jsonb_array_elements(${JSON.stringify(altas)}::jsonb) as v
          on conflict (id) do nothing`] : []),

        ...(deltas.length ? [sql`
          update variante v set stock = v.stock + d.delta
            from (select (x->>'id')::uuid as id, sum((x->>'delta')::int)::int as delta
                    from jsonb_array_elements(${JSON.stringify(deltas)}::jsonb) as x
                   group by 1) d
           where v.id = d.id and v.sello_id = ${sello}`] : []),

      ];
    }

    // Productos y tallas caen en cascada.
    case TIPOS.BANDA_ELIMINADA: {
      const id = uuidONada(p.bandId);
      if (!id) return [];
      return [sql`delete from banda where id = ${id} and sello_id = ${sello}`];
    }

    case TIPOS.PRODUCTO_ELIMINADO: {
      const id = uuidONada(p.productId);
      if (!id) return [];
      return [sql`delete from producto where id = ${id} and sello_id = ${sello}`];
    }

    case TIPOS.PACK: {
      const pk = p.pack ?? {};
      const id = uuidONada(pk.id);
      if (!id || !evento) return [];
      return [
        ...conEvento,
        sql`
          insert into pack (id, sello_id, evento_id, nombre, precio, productos, creado_en)
          values (${id}, ${sello}, ${evento}, ${String(pk.name ?? '')},
                  ${comoEntero(pk.price) ?? 0}, ${JSON.stringify(pk.items ?? [])}::jsonb,
                  ${pk.createdAt ?? null})
          on conflict (id) do update set
            nombre    = excluded.nombre,
            precio    = excluded.precio,
            productos = excluded.productos`,
      ];
    }

    case TIPOS.PACK_ELIMINADO: {
      const id = uuidONada(p.packId);
      if (!id) return [];
      return [sql`delete from pack where id = ${id} and sello_id = ${sello}`];
    }

    case TIPOS.CAJA_MOVIMIENTO: {
      const m = p.movimiento ?? {};
      const id = uuidONada(m.id);
      if (!id || !evento || !['ENTRA', 'SALE'].includes(m.sentido)) return [];
      return [
        ...conEvento,
        sql`
          insert into movimiento_caja (id, sello_id, evento_id, sentido, monto, comentario, creado_en)
          values (${id}, ${sello}, ${evento}, ${m.sentido}, ${comoEntero(m.monto) ?? 0},
                  ${m.comentario ?? null}, ${m.createdAt ?? null})
          on conflict (id) do nothing`,
      ];
    }

    // Tipos desconocidos (o viejos, como EVENTO_CERRANDO, EVENTO_ARCHIVADO y
    // EVENTO_VISIBLES)
    // se marcan aplicados para no trabar la cola.
    default:
      return [];
  }
}

export async function aplicarPendientes(sql, sello) {
  let aplicadas = 0;

  try {
    for (let pasada = 0; pasada < MAX_PASADAS; pasada++) {
      const filas = await sql`
        select id, evento_id, tipo, payload
          from operacion
         where sello_id = ${sello} and aplicada_en is null
         order by seq
         limit ${POR_PASADA}`;

      if (filas.length === 0) return { aplicadas, quedan: 0 };

      const ids = filas.map((f) => f.id);

      await sql.transaction([
        ...filas.flatMap((f) => sentenciasPara(sql, sello, f)),
        sql`
          update operacion set aplicada_en = now()
           where sello_id = ${sello}
             and id in (select x::uuid
                          from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) as x)`,
      ]);

      aplicadas += filas.length;
      if (filas.length < POR_PASADA) return { aplicadas, quedan: 0 };
    }

    return { aplicadas, quedan: null };
  } catch (err) {
    console.error(`No se pudo aplicar el log del sello ${sello}:`, err);
    return { aplicadas, quedan: null, falla: true };
  }
}
