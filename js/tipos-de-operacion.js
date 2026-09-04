/* ============================================================
   TIPOS-DE-OPERACION.JS — El vocabulario compartido
   ------------------------------------------------------------
   Los tipos de operación que viajan del equipo al servidor.

   Este archivo existe por una sola razón: LO IMPORTAN LOS DOS LADOS. El
   cliente (js/operaciones.js) para armar las operaciones, y el endpoint
   (netlify/functions/operaciones.mjs) para saber cuáles acepta.

   Antes eran dos listas iguales en dos archivos, y esa forma de
   equivocarse es de las peores que hay: agregar un tipo del lado del
   cliente y olvidarse del otro no rompe nada al escribirlo, no rompe
   nada al desplegar, y recién falla cuando alguien vende — con un 400
   que traba la cola entera. El servidor tendría razón en rechazarlo, y
   nadie sabría por qué.

   Por eso no importa nada: sin dependencias puede cargarlo tanto el
   navegador como Node, que es la condición para que sea uno solo.

   Vive en js/ y no en servidor/ porque las operaciones NACEN acá; el
   servidor adopta el vocabulario del cliente, no al revés.
   ============================================================ */

export const TIPOS = {
  VENTA:      'VENTA',       // se registró una venta, con sus líneas
  ANULACION:  'ANULACION',   // una venta ya subida se anuló
  MOVIMIENTO: 'MOVIMIENTO',  // una línea de la bitácora del catálogo

  /* Y la vida del evento en sí. Estos cuatro van SEPARADOS, al revés de
     los cinco tipos de movimiento que se colapsaron en uno solo. No es
     una inconsistencia: allá el trabajo del servidor era idéntico para
     los cinco —guardar una línea de bitácora— y el tipo real seguía
     estando dentro del registro. Acá cada uno hace algo distinto (crear,
     cerrar, descartar un cierre, corregir un número) y no hay ningún
     campo adentro que los distinga.

     Además son historia que vale la pena poder leer. "Este evento se
     reabrió" dice algo —que el conteo anterior se descartó— que un
     genérico "al evento le cambiaron unos campos" perdería. */
  EVENTO_ABIERTO:   'EVENTO_ABIERTO',
  EVENTO_CERRADO:   'EVENTO_CERRADO',
  EVENTO_REABIERTO: 'EVENTO_REABIERTO',
  EVENTO_COMISION:  'EVENTO_COMISION',

  /* Qué se lleva a la tocata, cuando cambia después de abrir
     (turnos.sumarAlEvento, Fase 3c). Hasta que los eventos bajaron, esto
     era lo único que se escribía sin dejar operación: el servidor no
     tenía dónde ponerlo. Ahora sí (sql/08), y hace falta — sin esto, un
     producto que una caja suma a mitad de evento no existe para la
     otra. */
  EVENTO_VISIBLES:  'EVENTO_VISIBLES',

  /* «Este equipo está contando la caja» (§4.18, Fase 5). Es el único
     tipo que NO es un hecho: no cambia nada de ningún lado, ni acá ni en
     el servidor, que lo archiva y no toca ninguna tabla.

     Existe porque la regla del cierre es que la haga uno solo, y la app
     no la impone por la fuerza: la hace VISIBLE. Para que la otra caja
     pueda mostrar «la de la barra está cerrando» hace falta que ese
     aviso viaje, y el log es el único camino que ya existe entre dos
     equipos. Un tipo nuevo sale más barato que un canal nuevo. */
  EVENTO_CERRANDO:  'EVENTO_CERRANDO',

  /* Sacar un evento de la lista, y traerlo de vuelta (sql/09). Es la
     baja lógica que ya tienen las bandas y los productos, aplicada a un
     evento: no borra nada — el evento, sus ventas y su bitácora siguen
     enteros del otro lado.

     Tiene que viajar porque el problema que resuelve es de la CUENTA y
     no de un equipo: desde la Fase 4 la pantalla principal lista los
     eventos del sello, así que un evento de prueba subido se ve en
     todos los notebooks y archivarlo en uno solo no serviría de nada. */
  EVENTO_ARCHIVADO: 'EVENTO_ARCHIVADO',

  /* Y el catálogo (Fase 3b). Tres y no ocho, por la misma regla que
     colapsó los cinco movimientos en uno: crear una banda y renombrarla
     son el mismo trabajo del otro lado —un upsert por id— y archivarla
     también, porque 'activa' es un campo más de esa misma fila.

     Las variantes van aparte y no adentro del producto porque son lo
     único del catálogo que se mueve en DELTAS: el stock se suma, no se
     pisa (§4.2). Meterlas en el mismo tipo sería mezclar la cosa que se
     pisa con la cosa que se acumula.

     Estas operaciones son independientes de que haya un evento abierto,
     al revés de MOVIMIENTO. Ese era justamente el agujero: un producto
     cargado en la apertura no le llegaba al servidor por ningún camino,
     porque la bitácora solo existe con un evento en curso. */
  BANDA:     'BANDA',
  PRODUCTO:  'PRODUCTO',
  VARIANTES: 'VARIANTES',
};

// La lista suelta, que es lo que el servidor necesita para validar.
export const TIPOS_VALIDOS = Object.values(TIPOS);
