/* ============================================================
   APLICAR.MJS — El log se convierte en estado
   ------------------------------------------------------------
   La pieza que faltaba. Hasta la Fase 2 el servidor RECIBÍA operaciones
   y las guardaba, y ahí terminaba todo: las tablas del estado (evento,
   venta, venta_item, movimiento, y el stock de variante) las llenaba
   una sola cosa, la importación del historial (§4.21).

   Se notaba mirando la pantalla: un sello subía su historial, vendía una
   noche entera y en "Los últimos eventos" seguían los mismos cinco de
   siempre. La noche estaba entera del otro lado —en el log, sin perder
   un dato— y no había nadie que la aplicara.

   Esto es ese alguien. Toma las operaciones pendientes de un sello, en
   orden de 'seq', y las materializa (SINCRONIZACION.md §5.2).

   ------------------------------------------------------------
   El orden es 'seq', y no la fecha del equipo
   ------------------------------------------------------------
   'creada_en' es el reloj del dispositivo que la generó, y dos relojes
   de dos notebooks no coinciden nunca. El orden oficial lo decide quien
   recibe (§5.1). Por eso la consulta ordena por 'seq' y no por otra
   cosa: es lo único que en la Fase 5, con dos cajas mandando a la vez,
   va a seguir significando algo.

   ------------------------------------------------------------
   Aplicar dos veces tiene que dar lo mismo que aplicar una
   ------------------------------------------------------------
   Casi todo lo de acá es idempotente por su forma: los inserts van por
   el id que generó el cliente, con ON CONFLICT DO NOTHING, y las
   actualizaciones escriben valores absolutos sobre una fila concreta.
   Escribirlas de nuevo no cambia nada.

   La excepción es el STOCK, que se mueve en deltas —que es toda la
   razón de que las operaciones sean operaciones (§4.2)— y sumar dos
   veces sí cambia el resultado. Ahí la idempotencia no sale de la forma
   sino de una regla:

       el stock se mueve SOLO por las líneas que esta sentencia acaba
       de insertar de verdad.

   De ahí los CTE de VENTA y ANULACION: el insert (o el update) devuelve
   lo que realmente cambió, y el movimiento de stock se calcula sobre
   eso. Una línea que ya estaba no devuelve nada, así que no mueve nada.

   El caso que esa regla resuelve solo, y que no es hipotético: un equipo
   vende, y recién después corre la importación del historial. La
   importación trae el catálogo con el stock YA descontado (es la foto de
   lo que hay ahora) e inserta esas mismas ventas por su id. Cuando la
   operación se aplique, sus líneas ya van a estar: no devuelve ninguna,
   y el stock no se descuenta dos veces.

   ------------------------------------------------------------
   Que aplicar falle NO puede hacer fallar la subida
   ------------------------------------------------------------
   Son dos promesas de tamaños muy distintos. "Tu venta no se pierde" es
   la que sostiene toda la app; "el resumen del servidor está al día" es
   una comodidad. Si un payload raro hace fallar la materialización, lo
   correcto es que la subida igual conteste que sí —la operación está
   guardada, que era lo que el equipo necesitaba— y que la aplicación se
   reintente en la próxima.

   Por eso esto no lanza: devuelve cuántas aplicó y cuántas quedan. Un
   equipo con la cola trabada porque el servidor no supo materializar
   algo sería exactamente el desastre que el §4.24 prohíbe.

   ------------------------------------------------------------
   La bitácora se archiva; el catálogo se aplica
   ------------------------------------------------------------
   Los MOVIMIENTO siguen siendo bitácora y NO tocan el catálogo, aunque
   desde la Fase 3b el catálogo sí viva acá. No es una omisión: son dos
   preguntas distintas. Un movimiento contesta POR QUÉ cambió algo y es
   un texto para leer —guarda snapshots y ningún id, así que ni siquiera
   dice a qué variante apunta—; las operaciones BANDA, PRODUCTO y
   VARIANTES contestan QUÉ cambió y son las que se materializan.

   Así se cerró la pregunta 8 del §10, que preguntaba cómo hacer para
   aplicarle un movimiento de stock a una variante: no hay que hacerlo.
   Y de paso se cubre lo que la bitácora nunca pudo, porque solo existe
   con un evento abierto — un producto cargado en la apertura.
   ============================================================ */

import { TIPOS } from '../js/tipos-de-operacion.js';

/* Cuántas se aplican por viaje a la base, y cuántos viajes por llamada.

   El techo existe porque esto corre dentro de una función serverless,
   que tiene un tiempo máximo: una cola de miles no se puede drenar en
   una sola petición sin arriesgarse a que la corten a mitad. Con el
   techo, lo que no entró queda pendiente y lo drena la próxima subida —
   que en un evento llega en segundos. */
const POR_PASADA = 100;
const MAX_PASADAS = 5;

const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidONada = (x) => (ES_UUID.test(String(x ?? '')) ? String(x) : null);

/* 'desde' y 'hasta' de la bitácora son text y no int porque no siempre
   son números: un movimiento de tipo NOMBRE guarda el nombre viejo y el
   nuevo. Un int serviría para cuatro de los cinco tipos, que es la peor
   cantidad. */
const comoTexto = (x) => (x == null ? null : String(x));

/* Los precios y el stock son int en la base. Un payload puede traer un
   texto, un null o cualquier cosa: lo que no sea un número se guarda
   como null antes que hacer rebotar la sentencia y con ella el lote. */
const comoEntero = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Math.trunc(Number(x)) : null);

/* ------------------------------------------------------------
   Las sentencias de UNA operación
   ------------------------------------------------------------
   Devuelve el arreglo de sentencias que la materializan, para que quien
   llama las meta todas en la misma transacción. Un arreglo vacío es una
   respuesta válida y quiere decir "no hay nada que aplicar": la
   operación se marca igual, porque volver a mirarla mañana va a dar el
   mismo vacío.

   Que devuelva sentencias en vez de ejecutarlas es lo que permite que un
   lote entero entre en un solo viaje a la base. Con un await por
   operación, aplicar cien serían cien idas y vueltas a us-east-1.
   ------------------------------------------------------------ */
function sentenciasPara(sql, sello, fila) {
  const p = fila.payload ?? {};
  const evento = uuidONada(fila.evento_id);

  /* El esqueleto del evento, antes que nada.

     'venta' y 'movimiento' tienen foreign key contra 'evento', así que
     una venta cuyo EVENTO_ABIERTO todavía no llegó rebotaría, y una
     sentencia que rebota tira abajo la transacción entera — o sea,
     traba la cola por un problema de orden que se arregla solo.

     La fila vacía no inventa nada: es un id y su sello. Los datos
     reales los pone EVENTO_ABIERTO cuando llegue, con un upsert que
     solo rellena lo que está en null. */
  const conEvento = evento
    ? [sql`insert into evento (id, sello_id) values (${evento}, ${sello})
           on conflict (id) do nothing`]
    : [];

  switch (fila.tipo) {
    /* ---------- La vida del evento ---------- */

    case TIPOS.EVENTO_ABIERTO: {
      const t = p.turno ?? {};
      if (!evento) return [];
      return [
        ...conEvento,
        /* El upsert RELLENA, no pisa. Si la fila ya existe es porque
           alguien la creó como esqueleto (arriba) o porque esta misma
           operación ya se aplicó: en los dos casos, quedarse con lo que
           haya y completar los null es lo correcto. Y es la misma regla
           que el §4.21 le impone a la importación — el servidor nunca
           prefiere lo que le traen sobre lo que ya tiene.

           'cerrado_en' no está a propósito: una apertura no sabe nada
           de cierres, y tocarlo acá sería la forma de reabrir un evento
           sin querer. */
        sql`
          insert into evento (id, sello_id, titulo, abierto_en,
                              efectivo_inicial, comision_pct,
                              orden_bandas, stock_apertura,
                              bandas_ocultas, productos_ocultos)
          values (${evento}, ${sello}, ${t.title ?? null}, ${t.openedAt ?? null},
                  ${t.openingFloat ?? null}, ${t.cardFeePct ?? null},
                  ${JSON.stringify(t.bandOrder ?? [])}::jsonb,
                  ${JSON.stringify(t.openingStock ?? [])}::jsonb,
                  ${JSON.stringify(t.hiddenBands ?? [])}::jsonb,
                  ${JSON.stringify(t.hiddenProducts ?? [])}::jsonb)
          on conflict (id) do update set
            titulo           = coalesce(evento.titulo, excluded.titulo),
            abierto_en       = coalesce(evento.abierto_en, excluded.abierto_en),
            efectivo_inicial = coalesce(evento.efectivo_inicial, excluded.efectivo_inicial),
            comision_pct     = coalesce(evento.comision_pct, excluded.comision_pct),
            orden_bandas     = coalesce(evento.orden_bandas, excluded.orden_bandas),
            stock_apertura   = coalesce(evento.stock_apertura, excluded.stock_apertura),
            -- Con coalesce, igual que las de arriba: no pisar la lista
            -- que ya haya es lo que impide que una apertura reaplicada
            -- deshaga un 'Sumar al evento' posterior (EVENTO_VISIBLES).
            bandas_ocultas    = coalesce(evento.bandas_ocultas, excluded.bandas_ocultas),
            productos_ocultos = coalesce(evento.productos_ocultos, excluded.productos_ocultos)`,
      ];
    }

    case TIPOS.EVENTO_CERRADO: {
      if (!evento) return [];
      return [
        ...conEvento,
        /* La comisión va con coalesce porque el cierre la manda solo
           para los eventos que se abrieron sin ninguna (los de antes del
           §4.19). Si el evento ya tiene la suya, la del cierre es la
           misma; el coalesce evita que un null la borre. */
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

    /* Reabrir DESCARTA el conteo, y por eso es un hecho propio y no un
       cierre con campos en null: el servidor tiene que poder contar que
       ese arqueo dejó de valer. La comisión NO se toca — lo que se
       descarta es lo que se contó, y la comisión no se contó. */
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

    /* «Estoy contando la caja» (§4.18). No toca ninguna tabla y está
       escrito aparte igual que las demás, en vez de caer en el default,
       porque el vacío es acá una DECISIÓN y no un descuido: es un aviso
       entre cajas, no un hecho del evento.

       Viaja por el log porque es el único camino que ya existe entre dos
       equipos, y le sale gratis: se guarda con su payload, se marca
       aplicada y baja por /api/cambios como todo lo demás. Lo que la otra
       caja hace con eso es mostrarlo — no bloquea nada, porque el §4.18
       dice explícitamente que esto se hace visible y no se impide. */
    case TIPOS.EVENTO_CERRANDO:
      return [];

    /* Archivar y recuperar (sql/09). Es la baja lógica de las bandas y
       los productos aplicada a un evento: 'activo' es un campo más de
       la fila, así que las dos direcciones son la misma sentencia.

       SIN el esqueleto, y es lo único interesante de este caso. Todas
       las demás operaciones de evento lo insertan primero para que una
       foreign key no tire abajo la transacción; ésta no toca ninguna
       clave ajena, y crearlo sería peor que inútil: un evento de prueba
       que vive SOLO en un notebook, archivado ahí, aparecería en la
       cuenta como una fila sin título ni fecha — o sea, la app inventaría
       en la lista de todos justo el evento que alguien acaba de sacar de
       la suya.

       Sin la fila, el update no encuentra nada y no pasa nada, que es
       exactamente lo correcto. */
    case TIPOS.EVENTO_ARCHIVADO: {
      if (!evento) return [];
      return [
        sql`update evento set activo = ${p.active !== false}
             where id = ${evento} and sello_id = ${sello}`,
      ];
    }

    /* ---------- Lo que se vendió ---------- */

    case TIPOS.VENTA: {
      const v = p.venta ?? {};
      const id = uuidONada(v.id);
      if (!id) return [];

      // Una línea sin id no se puede insertar ni volver a reconocer.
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

        /* El stock sale de las líneas QUE ENTRARON, no de las que
           venían en el payload. Ver la cabecera: es lo único que hace
           que aplicar dos veces no descuente dos veces.

           El group by no es decoración: dos líneas de la misma venta
           pueden apuntar a la misma variante, y un UPDATE ... FROM con
           dos filas para el mismo destino aplica una sola y descarta la
           otra en silencio. */
        sql`
          with entraron as (
            insert into venta_item (id, sello_id, venta_id, producto_id, variante_id,
                                    producto_nombre, producto_tipo, variante_desc,
                                    banda_nombre, banda_id, cantidad, precio_unit)
            select (i->>'id')::uuid, ${sello}, (i->>'saleId')::uuid,
                   (i->>'productId')::uuid, (i->>'variantId')::uuid,
                   i->>'productName', i->>'productType', i->>'variantDescription',
                   i->>'bandName', (i->>'bandId')::uuid,
                   coalesce((i->>'quantity')::int, 0), coalesce((i->>'unitPrice')::int, 0)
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

    /* Anular devuelve el stock, tanto si el cliente devolvió (REFUND)
       como si la venta nunca existió (ERROR). Son dos hechos distintos
       para la plata y el mismo para el inventario: la mercadería vuelve
       a estar. */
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

    /* ---------- La bitácora ---------- */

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

    /* Qué se lleva a la tocata, cuando cambia DESPUÉS de abrir
       (turnos.sumarAlEvento). Durante el evento solo se puede sumar,
       nunca sacar: sacar algo a mitad de evento lo dejaría fuera del
       conteo del cierre, así que un faltante se podría hacer desaparecer
       escondiendo el producto.

       Van las listas ENTERAS y se pisan, al revés que el stock. Un
       conjunto no tiene delta: "ahora lo oculto es esto". Con dos cajas
       sumando cosas a la vez gana la última en subir, y lo que se pierde
       es que una de las dos tenga que volver a apretar el botón — no un
       dato. */
    case TIPOS.EVENTO_VISIBLES: {
      if (!evento) return [];
      return [
        ...conEvento,
        sql`
          update evento set
            bandas_ocultas    = ${JSON.stringify(p.hiddenBands ?? [])}::jsonb,
            productos_ocultos = ${JSON.stringify(p.hiddenProducts ?? [])}::jsonb
          where id = ${evento} and sello_id = ${sello}`,
      ];
    }

    /* ---------- El catálogo ----------

       Las tres insertan primero el ESQUELETO de lo que las contiene, por
       lo mismo que las ventas lo hacen con el evento: 'producto' tiene
       foreign key contra 'banda' y 'variante' contra 'producto', así que
       una operación que llegue antes que su contenedor rebotaría, y una
       sentencia que rebota tira abajo la transacción entera — o sea,
       traba la cola por un problema de orden que se arregla solo. El
       esqueleto no inventa nada: un id, su sello y un nombre vacío que
       el upsert de verdad completa cuando llegue. */

    case TIPOS.BANDA: {
      const b = p.banda ?? {};
      const id = uuidONada(b.id);
      if (!id) return [];
      return [
        sql`
          insert into banda (id, sello_id, nombre, slug, activa, creada_en)
          values (${id}, ${sello}, ${String(b.name ?? '')}, ${b.slug ?? null},
                  ${b.active !== false}, ${b.createdAt ?? null})
          on conflict (id) do update set
            nombre = excluded.nombre,
            slug   = excluded.slug,
            activa = excluded.activa,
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
                                tipo, activo, creado_en, actualizado_en)
          values (${id}, ${sello}, ${banda}, ${String(pr.name ?? '')}, ${pr.slug ?? null},
                  ${comoEntero(pr.basePrice)}, ${pr.type ?? null}, ${pr.active !== false},
                  ${pr.createdAt ?? null}, ${pr.updatedAt ?? null})
          on conflict (id) do update set
            banda_id       = excluded.banda_id,
            nombre         = excluded.nombre,
            slug           = excluded.slug,
            precio_base    = excluded.precio_base,
            tipo           = excluded.tipo,
            activo         = excluded.activo,
            creado_en      = coalesce(producto.creado_en, excluded.creado_en),
            actualizado_en = excluded.actualizado_en`,
      ];
    }

    /* Las tallas, que son la única parte del catálogo que se mueve en
       deltas. Las dos listas hacen cosas distintas y por eso viajan
       separadas (ver operaciones.deVariantes). */
    case TIPOS.VARIANTES: {
      const producto = uuidONada(p.productId);
      if (!producto) return [];

      const altas  = (Array.isArray(p.altas) ? p.altas : []).filter((v) => uuidONada(v?.id));
      const deltas = (Array.isArray(p.deltas) ? p.deltas : []).filter((v) => uuidONada(v?.id));

      return [
        sql`
          insert into producto (id, sello_id, nombre) values (${producto}, ${sello}, '')
          on conflict (id) do nothing`,

        /* Un alta lleva su stock ENTERO, y no hace falta compuerta: el id
           acaba de nacer, así que el insert por id ya es la compuerta.
           Una variante que ya estaba no se toca. */
        ...(altas.length ? [sql`
          insert into variante (id, sello_id, producto_id, talla, stock)
          select (v->>'id')::uuid, ${sello}, ${producto}, v->>'talla',
                 coalesce((v->>'stock')::int, 0)
            from jsonb_array_elements(${JSON.stringify(altas)}::jsonb) as v
          on conflict (id) do nothing`] : []),

        /* El delta se SUMA, que es toda la razón de que esto sean
           operaciones (§4.2). Acá no hay CTE que haga de compuerta como
           en VENTA, y no hace falta: dentro de aplicarPendientes el
           'aplicada_en' se marca en la MISMA transacción, así que una
           operación no se puede aplicar dos veces. El único orden que sí
           importaba —la importación del historial llegando después de un
           delta— lo resuelve historial.js drenando la bandeja antes de
           mandar la foto.

           El group by no es decoración: dos deltas para la misma
           variante en un UPDATE ... FROM aplicarían uno solo, en
           silencio. */
        ...(deltas.length ? [sql`
          update variante v set stock = v.stock + d.delta
            from (select (x->>'id')::uuid as id, sum((x->>'delta')::int)::int as delta
                    from jsonb_array_elements(${JSON.stringify(deltas)}::jsonb) as x
                   group by 1) d
           where v.id = d.id and v.sello_id = ${sello}`] : []),

        /* Y NO HAY BORRADO: esa ausencia es la Fase 4a. Una talla
           que se vacía en la grilla llega como un delta hacia cero, no
           como una baja: mientras la fila viva, "se vació" es
           distinguible de "nunca la tuve" y los dos equipos convergen
           (§11.3.c). Borrarla era lo que dejaba al otro equipo
           resucitándola con su stock en cada bajada del catálogo.

           Las 'bajas' que lleguen se IGNORAN, no se rechazan. Los
           notebooks se actualizan a mano —sw.js no llama a skipWaiting—,
           así que este servidor va a seguir recibiéndolas de cajas
           viejas por semanas, y un rechazo trabaría la cola de esos
           equipos para siempre (§5.1): se aplican en orden, y la que no
           entra no deja pasar a las de atrás. Ignorarlas las deja
           marcadas como aplicadas y la cola sigue. */
      ];
    }

    /* Un tipo que este servidor no conoce es un cliente más nuevo que
       él. No es un error: la operación está guardada entera y con su
       payload, así que la versión que sepa qué hacer con ella la va a
       encontrar ahí. Lo único que no se puede hacer es dejarla
       pendiente para siempre, trabando la cola de las que sí se
       entienden. */
    default:
      return [];
  }
}

/* ------------------------------------------------------------
   Drenar la cola de un sello
   ------------------------------------------------------------
   Devuelve { aplicadas, quedan, falla }. No lanza: ver la cabecera.
   ------------------------------------------------------------ */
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

      /* Todo en una transacción, y el "ya está aplicada" adentro. Es lo
         que hace que no exista el estado intermedio peligroso: aplicada
         pero sin marcar, que en la próxima pasada volvería a sumarle al
         stock. O entran las dos cosas o no entra ninguna. */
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

    /* Se llegó al techo de pasadas y puede que falte. No se averigua
       cuántas con otra consulta: quien lee esto no necesita el número,
       necesita saber que hay que volver — y la próxima subida vuelve. */
    return { aplicadas, quedan: null };
  } catch (err) {
    /* La subida ya está guardada; esto es el resumen, que puede esperar.
       El detalle va al log de Netlify, igual que fallaInterna. */
    console.error(`No se pudo aplicar el log del sello ${sello}:`, err);
    return { aplicadas, quedan: null, falla: true };
  }
}

/* ------------------------------------------------------------
   ¿Hasta dónde está aplicado el log de un sello?
   ------------------------------------------------------------
   La seq más alta tal que TODO lo anterior está materializado. Es lo
   que /api/catalogo manda junto al catálogo, para que el equipo que lo
   baja sepa desde dónde seguir pidiendo cambios (§6, Fase 5).

   Sin esto, el cursor de la bajada no tendría con qué nacer. Ponerlo en
   el tope de la cola sería mentir cuando quedaron operaciones sin
   aplicar —el catálogo que se acaba de bajar no las incluye, así que
   saltearlas perdería stock—; ponerlo en cero sería aplicar de nuevo
   los deltas que produjeron ese mismo catálogo, o sea contarlos dos
   veces.

   El cálculo es exacto justamente porque se aplica EN ORDEN de seq: la
   primera pendiente marca el límite, y no hay ninguna aplicada detrás
   de ella. Sin esa garantía habría que buscar huecos.

   Devuelve la SENTENCIA y no el número, para que quien la pide la meta
   en la misma transacción que lo demás. No es un detalle de eficiencia:
   leer esto y el catálogo por separado deja una rendija entre las dos
   lecturas, y una operación que se aplique justo ahí cae del lado
   equivocado —el catálogo la incluye y el cursor dice que no, o al
   revés—. Las dos formas de equivocarse terminan en stock mal contado.
   ------------------------------------------------------------ */
export const consultaSeqAplicada = (sql, sello) => sql`
  select coalesce(
    (select min(seq) - 1 from operacion
      where sello_id = ${sello} and aplicada_en is null),
    (select coalesce(max(seq), 0) from operacion where sello_id = ${sello})
  )::text as seq`;

/* int8 vuelve como texto en el driver de Postgres —no entra en un Number
   sin perder precisión— y acá sí entra: harían falta nueve mil billones
   de operaciones para que importe. */
export const numeroDeSeq = (filas) => Number(filas?.[0]?.seq ?? 0);
