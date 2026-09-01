/* ============================================================
   POST /api/historial — subir lo que este equipo ya tenía
   ------------------------------------------------------------
   El estreno. La primera vez que un notebook con eventos reales adentro
   inicia sesión, sube todo: eventos pasados, sus ventas, su bitácora y
   —si es el primero— el catálogo. Recién ahí el servidor es un respaldo
   de verdad (§4.21).

   Pide, con Authorization: Bearer <token>:
     {
       catalogo: { bandas, productos, variantes },   // opcional
       eventos: [ { turno, ventas: [{ venta, items }], movimientos } ]
     }

   Devuelve cuántas filas nuevas entró de cada cosa.

   ------------------------------------------------------------
   Por qué es un endpoint aparte y no operaciones
   ------------------------------------------------------------
   Los eventos cerrados son inmutables. Fabricar operaciones sintéticas
   para algo que ya pasó —"esta venta de hace tres meses ocurrió ahora"—
   sería trabajo inventado, y además mentiría sobre cuándo pasaron las
   cosas: el log tiene un orden y una fecha de recepción que significan
   algo.

   ------------------------------------------------------------
   Todo entra con ON CONFLICT DO NOTHING
   ------------------------------------------------------------
   Dos motivos, y el segundo es el importante.

   El primero: se puede reintentar sin miedo. Si la subida se corta a
   mitad, se manda de nuevo y lo que ya estaba no se duplica.

   El segundo: NUNCA PISA lo que el servidor ya tiene. Un equipo que
   importa trae su copia local, y una copia local puede estar vieja o
   venir de restaurar un .json (§4.22). Que el servidor prefiera lo suyo
   convierte "importar dos veces" en una operación inocua, en vez de en
   una forma de empujar datos viejos hacia arriba.

   ------------------------------------------------------------
   El catálogo lo trae UNO SOLO
   ------------------------------------------------------------
   Los eventos los importa cada equipo —se fusionan por id sin chocar y
   son autosuficientes, porque cada línea de venta lleva fotografiados el
   nombre del producto, el de la banda y el precio—. El catálogo no: hay
   un solo stock físico, y si dos equipos lo importaran quedarían bandas
   y productos duplicados con el mismo nombre y distinto id.

   Así que el servidor lo acepta solo si el sello todavía no tiene
   catálogo, y si ya tiene lo ignora y lo dice. La decisión es de acá y
   no de la interfaz, por la misma razón que el aislamiento (§4.11).
   ============================================================ */

import { conectar } from '../../servidor/base.mjs';
import { autenticar } from '../../servidor/auth.mjs';
import { json, error, exigirPost, leerJson, fallaInterna } from '../../servidor/http.mjs';

/* Un tope por petición. El cliente manda de a pocos eventos igual —así
   puede mostrar el avance— pero el límite va acá porque el que tiene que
   protegerse es el servidor: una función tiene un tamaño máximo de
   petición y un tiempo máximo, y pasarse de cualquiera de los dos falla
   feo, a mitad y sin decir cuánto entró. */
const MAX_EVENTOS = 25;

export default async (peticion) => {
  const noEsPost = exigirPost(peticion);
  if (noEsPost) return noEsPost;

  try {
    const quien = await autenticar(peticion);
    if (!quien) return error('Token inválido o equipo dado de baja.', 401);

    const { datos, fallo } = await leerJson(peticion);
    if (fallo) return fallo;

    const eventos = datos.eventos ?? [];
    if (!Array.isArray(eventos)) return error('"eventos" tiene que ser un arreglo.');
    if (eventos.length > MAX_EVENTOS) {
      return error(`No más de ${MAX_EVENTOS} eventos por vez.`, 413);
    }

    const sql = conectar();
    const sello = quien.selloId;

    const contado = {
      eventos: 0, ventas: 0, items: 0, movimientos: 0,
      catalogo: 'no-enviado',
    };

    /* ------------------------------------------------------------
       El catálogo
       ------------------------------------------------------------ */
    if (datos.catalogo) {
      const [{ yaHay }] = await sql`
        select (exists (select 1 from banda where sello_id = ${sello})
             or exists (select 1 from producto where sello_id = ${sello})) as "yaHay"`;

      if (yaHay) {
        contado.catalogo = 'ya-estaba';
      } else {
        const { bandas = [], productos = [], variantes = [] } = datos.catalogo;

        /* Los tres en una transacción, y en ese orden: producto apunta a
           banda y variante a producto. Con las tres sueltas, un corte en
           el medio dejaría productos colgando de bandas que no existen y
           la foreign key los rechazaría uno por uno. */
        await sql.transaction([
          sql`
            insert into banda (id, sello_id, nombre, slug, activa, creada_en)
            select (b->>'id')::uuid, ${sello}, b->>'name', b->>'slug',
                   coalesce((b->>'active')::boolean, true),
                   (b->>'createdAt')::timestamptz
              from jsonb_array_elements(${JSON.stringify(bandas)}::jsonb) as b
            on conflict (id) do nothing`,
          sql`
            insert into producto (id, sello_id, banda_id, nombre, slug, precio_base, tipo, activo, creado_en, actualizado_en)
            select (p->>'id')::uuid, ${sello}, (p->>'bandId')::uuid, p->>'name', p->>'slug',
                   (p->>'basePrice')::int, p->>'type',
                   coalesce((p->>'active')::boolean, true),
                   (p->>'createdAt')::timestamptz, (p->>'updatedAt')::timestamptz
              from jsonb_array_elements(${JSON.stringify(productos)}::jsonb) as p
            on conflict (id) do nothing`,
          sql`
            insert into variante (id, sello_id, producto_id, talla, color, color_hex, stock, precio_propio)
            select (v->>'id')::uuid, ${sello}, (v->>'productId')::uuid, v->>'size',
                   v->>'color', v->>'colorHex',
                   coalesce((v->>'stock')::int, 0), (v->>'priceOverride')::int
              from jsonb_array_elements(${JSON.stringify(variantes)}::jsonb) as v
            on conflict (id) do nothing`,
        ]);

        contado.catalogo = 'importado';
      }
    }

    /* ------------------------------------------------------------
       Los eventos
       ------------------------------------------------------------
       Uno por uno, cada uno en su transacción. Es a propósito: si el
       tercero falla, los dos primeros quedan enteros y el reintento
       arranca desde ahí. Meter los veinticinco en una sola transacción
       haría que un solo evento con un dato raro tirara abajo la subida
       completa, una y otra vez.
       ------------------------------------------------------------ */
    for (const bloque of eventos) {
      const turno = bloque?.turno;
      if (!turno?.id) return error('Un evento vino sin turno o sin id.');

      const ventas = (bloque.ventas ?? []).map((x) => x.venta ?? x);
      const items = (bloque.ventas ?? []).flatMap((x) => x.items ?? []);
      const movimientos = bloque.movimientos ?? [];

      const resultados = await sql.transaction([
        sql`
          insert into evento (id, sello_id, titulo, abierto_en, cerrado_en,
                              efectivo_inicial, comision_pct, efectivo_contado, diferencia,
                              orden_bandas, stock_apertura, stock_cierre)
          values (${turno.id}, ${sello}, ${turno.title ?? null},
                  ${turno.openedAt ?? null}, ${turno.closedAt ?? null},
                  ${turno.openingFloat ?? null}, ${turno.cardFeePct ?? null},
                  ${turno.countedCash ?? null}, ${turno.difference ?? null},
                  ${JSON.stringify(turno.bandOrder ?? [])}::jsonb,
                  ${JSON.stringify(turno.openingStock ?? [])}::jsonb,
                  ${JSON.stringify(turno.closingStock ?? [])}::jsonb)
          on conflict (id) do nothing
          returning id`,

        sql`
          insert into venta (id, sello_id, evento_id, total, pagos, creada_en,
                             anulada_en, motivo_anulacion, devoluciones)
          select (v->>'id')::uuid, ${sello}, ${turno.id}, (v->>'total')::int,
                 coalesce(v->'payments', '[]'::jsonb), (v->>'createdAt')::timestamptz,
                 (v->>'voidedAt')::timestamptz, v->>'voidReason',
                 coalesce(v->'refunds', '[]'::jsonb)
            from jsonb_array_elements(${JSON.stringify(ventas)}::jsonb) as v
          on conflict (id) do nothing
          returning id`,

        sql`
          insert into venta_item (id, sello_id, venta_id, producto_id, variante_id,
                                  producto_nombre, producto_tipo, variante_desc,
                                  banda_nombre, banda_id, cantidad, precio_unit)
          select (i->>'id')::uuid, ${sello}, (i->>'saleId')::uuid,
                 (i->>'productId')::uuid, (i->>'variantId')::uuid,
                 i->>'productName', i->>'productType', i->>'variantDescription',
                 i->>'bandName', (i->>'bandId')::uuid,
                 (i->>'quantity')::int, (i->>'unitPrice')::int
            from jsonb_array_elements(${JSON.stringify(items)}::jsonb) as i
          on conflict (id) do nothing
          returning id`,

        sql`
          insert into movimiento (id, sello_id, evento_id, tipo, producto_nombre,
                                  banda_nombre, talla, desde, hasta, motivo, creado_en)
          select (m->>'id')::uuid, ${sello}, ${turno.id}, m->>'tipo',
                 m->>'productName', m->>'bandName', m->>'talla',
                 m->>'desde', m->>'hasta', m->>'motivo',
                 (m->>'createdAt')::timestamptz
            from jsonb_array_elements(${JSON.stringify(movimientos)}::jsonb) as m
          on conflict (id) do nothing
          returning id`,
      ]);

      contado.eventos     += resultados[0].length;
      contado.ventas      += resultados[1].length;
      contado.items       += resultados[2].length;
      contado.movimientos += resultados[3].length;
    }

    /* Queda anotado que este equipo importó. El cliente también se lo
       anota, pero solo allá no alcanzaría: limpiar el navegador o
       restaurar un .json borraría esa marca y la oferta volvería a
       aparecer para algo que ya se hizo. Los contadores se SUMAN porque
       la subida viene partida en varias peticiones. */
    await sql`
      insert into importacion (dispositivo_id, sello_id, eventos, ventas, trajo_catalogo)
      values (${quien.dispositivoId}, ${sello}, ${contado.eventos}, ${contado.ventas},
              ${contado.catalogo === 'importado'})
      on conflict (dispositivo_id) do update set
        eventos        = importacion.eventos + excluded.eventos,
        ventas         = importacion.ventas + excluded.ventas,
        trajo_catalogo = importacion.trajo_catalogo or excluded.trajo_catalogo,
        terminada_en   = now()`;

    await sql`update dispositivo set visto_en = now() where id = ${quien.dispositivoId}`;

    return json(contado);
  } catch (err) {
    return fallaInterna(err, 'POST /api/historial');
  }
};
