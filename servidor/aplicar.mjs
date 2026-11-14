/* APLICAR.MJS — el log de operaciones se convierte en las tablas del estado.

   Se aplica en orden de 'seq' (el del servidor; los relojes de los equipos
   no coinciden). Aplicar dos veces da lo mismo que una: los inserts van por
   el id del cliente con ON CONFLICT DO NOTHING, y el stock solo se mueve por
   las líneas que la sentencia acaba de insertar de verdad (los CTE de VENTA
   y ANULACION). 'aplicada_en' se marca en la misma transacción.

   Fallar al aplicar no hace fallar la subida: la operación ya quedó
   guardada y se reintenta en la próxima. /api/estado no contesta mientras
   quede algo pendiente.

   Todo valor pasa por comoEntero/comoFecha/comoPct antes de llegar a una
   columna: un 92,15 en una columna int tumbaba la tanda entera y trababa
   la cuenta. Si aun así una operación choca con la base por su contenido,
   se aplica de a una y la que no entra queda marcada en 'error_al_aplicar'
   (sigue en el log) para que el resto pase.

   Los MOVIMIENTO son bitácora: se archivan y no tocan el stock. El
   inventario (banda, producto, variante, pack) es de cada evento, y se va
   con él al eliminarlo (on delete cascade). */

import { TIPOS } from '../js/tipos-de-operacion.js';

const POR_PASADA = 100;
const MAX_PASADAS = 5;

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidONada = (x) => (ES_UUID.test(String(x ?? '')) ? String(x) : null);

const comoTexto = (x) => (x == null ? null : String(x));

// Lo que se acepta en un pack (ver js/packs.js); cualquier otra cosa va null.
const TIPOS_PROMO = ['CANTIDAD', 'COMBO', 'REBAJA'];
const PREMIOS_PROMO = ['PRECIO', 'PORCENTAJE', 'GRATIS'];

const comoEntero = (x) => {
  if (x === null || x === undefined || x === '') return null;
  const n = Math.round(Number(x));
  return Number.isFinite(n) && Math.abs(n) <= 2_147_483_647 ? n : null;
};

// Fuera de 1970–9999, Postgres o el informe no la entienden.
const comoFecha = (x) => {
  const t = Date.parse(x ?? '');
  return t >= 0 && t < Date.UTC(10000, 0, 1) ? new Date(t).toISOString() : null;
};

// comision_pct es numeric(5,2).
const comoPct = (x) => {
  const n = Number(x);
  return x != null && x !== '' && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
};

// La fecha de un evento es un día (columna date), sin hora.
const comoDia = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x ?? '')) && comoFecha(x) ? String(x) : null);

const limpiarItem = (i, ventaId) => ({
  id: uuidONada(i?.id),
  saleId: ventaId,
  productId: uuidONada(i?.productId),
  variantId: uuidONada(i?.variantId),
  productName: comoTexto(i?.productName),
  productType: comoTexto(i?.productType),
  variantDescription: comoTexto(i?.variantDescription),
  bandName: comoTexto(i?.bandName),
  bandId: uuidONada(i?.bandId),
  quantity: comoEntero(i?.quantity) ?? 0,
  unitPrice: comoEntero(i?.unitPrice) ?? 0,
  packName: comoTexto(i?.packName),
});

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
          values (${evento}, ${sello}, ${comoTexto(t.title)}, ${comoDia(t.date)},
                  ${comoPct(t.cardFeePct)}, ${comoFecha(t.createdAt)})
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
        // Un dato que no se entiende no pisa el que ya está.
        sql`update evento set titulo = coalesce(${comoTexto(p.title)}, titulo),
                              fecha = coalesce(${comoDia(p.date)}, fecha)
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
          values (${evento}, ${sello}, ${comoTexto(t.title)}, ${comoFecha(t.openedAt)},
                  ${comoEntero(t.openingFloat)}, ${comoPct(t.cardFeePct)},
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
            cerrado_en       = ${comoFecha(p.closedAt) ?? new Date().toISOString()},
            efectivo_contado = ${comoEntero(p.countedCash)},
            diferencia       = ${comoEntero(p.difference)},
            stock_cierre     = ${JSON.stringify(p.closingStock ?? [])}::jsonb,
            comision_pct     = coalesce(${comoPct(p.cardFeePct)}::numeric, comision_pct)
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
      const pct = comoPct(p.cardFeePct);
      if (!evento || pct == null) return [];
      return [
        ...conEvento,
        sql`update evento set comision_pct = ${pct}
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
        .map((i) => limpiarItem(i, id))
        .filter((i) => i.id);

      return [
        ...conEvento,
        sql`
          insert into venta (id, sello_id, evento_id, total, pagos, creada_en,
                             anulada_en, motivo_anulacion, devoluciones)
          values (${id}, ${sello}, ${evento}, ${comoEntero(v.total) ?? 0},
                  ${JSON.stringify(v.payments ?? [])}::jsonb, ${comoFecha(v.createdAt)},
                  ${comoFecha(v.voidedAt)}, ${comoTexto(v.voidReason)},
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
                   (i->>'quantity')::int, (i->>'unitPrice')::int,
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
              anulada_en       = ${comoFecha(p.voidedAt) ?? new Date().toISOString()},
              motivo_anulacion = ${comoTexto(p.voidReason)},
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
                  ${comoTexto(m.productName)}, ${comoTexto(m.bandName)}, ${comoTexto(m.talla)},
                  ${comoTexto(m.desde)}, ${comoTexto(m.hasta)},
                  ${comoTexto(m.motivo)}, ${comoFecha(m.createdAt)})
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
          values (${id}, ${sello}, ${evento}, ${String(b.name ?? '')}, ${comoTexto(b.slug)},
                  ${comoFecha(b.createdAt)})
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
        ...conEvento,
        ...(banda ? [sql`
          insert into banda (id, sello_id, evento_id, nombre) values (${banda}, ${sello}, ${evento}, '')
          on conflict (id) do nothing`] : []),
        sql`
          insert into producto (id, sello_id, banda_id, nombre, slug, precio_base,
                                tipo, creado_en, actualizado_en)
          values (${id}, ${sello}, ${banda}, ${String(pr.name ?? '')}, ${comoTexto(pr.slug)},
                  ${comoEntero(pr.basePrice)}, ${comoTexto(pr.type)},
                  ${comoFecha(pr.createdAt)}, ${comoFecha(pr.updatedAt)})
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

      const altas = (Array.isArray(p.altas) ? p.altas : [])
        .filter((v) => uuidONada(v?.id))
        .map((v) => ({ id: v.id, talla: comoTexto(v.talla), stock: comoEntero(v.stock) ?? 0 }));
      const deltas = (Array.isArray(p.deltas) ? p.deltas : [])
        .filter((v) => uuidONada(v?.id))
        .map((v) => ({ id: v.id, delta: comoEntero(v.delta) ?? 0 }));

      return [
        sql`
          insert into producto (id, sello_id, nombre) values (${producto}, ${sello}, '')
          on conflict (id) do nothing`,

        ...(altas.length ? [sql`
          insert into variante (id, sello_id, producto_id, talla, stock)
          select (v->>'id')::uuid, ${sello}, ${producto}, v->>'talla',
                 (v->>'stock')::int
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
          insert into pack (id, sello_id, evento_id, nombre, precio, productos, creado_en,
                            tipo, premio, activa)
          values (${id}, ${sello}, ${evento}, ${String(pk.name ?? '')},
                  ${comoEntero(pk.price) ?? 0}, ${JSON.stringify(Array.isArray(pk.items) ? pk.items : [])}::jsonb,
                  ${comoFecha(pk.createdAt)},
                  ${TIPOS_PROMO.includes(pk.tipo) ? pk.tipo : null},
                  ${PREMIOS_PROMO.includes(pk.premio) ? pk.premio : null},
                  ${pk.activa !== false})
          on conflict (id) do update set
            nombre    = excluded.nombre,
            precio    = excluded.precio,
            productos = excluded.productos,
            tipo      = excluded.tipo,
            premio    = excluded.premio,
            activa    = excluded.activa`,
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
                  ${comoTexto(m.comentario)}, ${comoFecha(m.createdAt)})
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

// SQLSTATE 22 (dato inválido) y 23 (restricción): fallan por lo que trae la
// operación y van a fallar siempre. Lo demás (red, esquema sin migrar) se
// reintenta en la próxima pasada sin marcar nada.
const esPorElDato = (err) => /^2[23]/.test(String(err?.code ?? ''));

const marcarAplicadas = (sql, sello, ids) => sql`
  update operacion set aplicada_en = now()
   where sello_id = ${sello}
     and id in (select x::uuid
                  from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) as x)`;

async function aplicarDeAUna(sql, sello, filas) {
  for (const f of filas) {
    try {
      await sql.transaction([...sentenciasPara(sql, sello, f), marcarAplicadas(sql, sello, [f.id])]);
    } catch (err) {
      if (!esPorElDato(err)) throw err;
      console.error(`Operación ${f.id} (${f.tipo}) del sello ${sello} no se pudo aplicar:`, err);
      await sql`
        update operacion set aplicada_en = now(), error_al_aplicar = ${String(err.message ?? err)}
         where id = ${f.id} and sello_id = ${sello}`;
    }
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

      try {
        await sql.transaction([
          ...filas.flatMap((f) => sentenciasPara(sql, sello, f)),
          marcarAplicadas(sql, sello, filas.map((f) => f.id)),
        ]);
      } catch (err) {
        if (!esPorElDato(err)) throw err;
        await aplicarDeAUna(sql, sello, filas);
      }

      aplicadas += filas.length;
      if (filas.length < POR_PASADA) return { aplicadas, quedan: 0 };
    }

    return { aplicadas, quedan: null };
  } catch (err) {
    console.error(`No se pudo aplicar el log del sello ${sello}:`, err);
    return { aplicadas, quedan: null, falla: true };
  }
}
