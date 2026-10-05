/* Los tipos de operación que suben del equipo al servidor.

   No importa nada: lo cargan el navegador (js/operaciones.js) y el servidor
   (netlify/functions/operaciones.mjs, servidor/aplicar.mjs). Una sola lista
   evita que un tipo nuevo exista en un lado y no en el otro, que el servidor
   rechazaría con un 400 trabando la cola. */

export const TIPOS = {
  VENTA:      'VENTA',       // una venta con sus líneas
  ANULACION:  'ANULACION',   // una venta se anuló
  MOVIMIENTO: 'MOVIMIENTO',  // una línea de la bitácora

  EVENTO_ABIERTO:   'EVENTO_ABIERTO',
  EVENTO_CERRADO:   'EVENTO_CERRADO',
  EVENTO_REABIERTO: 'EVENTO_REABIERTO',
  EVENTO_COMISION:  'EVENTO_COMISION',
  EVENTO_VISIBLES:  'EVENTO_VISIBLES',   // qué bandas y productos se llevan
  EVENTO_ELIMINADO: 'EVENTO_ELIMINADO',

  // El catálogo. Una banda o un producto suben enteros (se pisan); las
  // variantes, en deltas de stock (se suman).
  BANDA:     'BANDA',
  PRODUCTO:  'PRODUCTO',
  VARIANTES: 'VARIANTES',
};

// Tipos que ya no se generan pero que equipos sin actualizar pueden seguir
// mandando. Se aceptan y se ignoran: rechazarlos trabaría su cola.
const VIEJOS = ['EVENTO_CERRANDO', 'EVENTO_ARCHIVADO'];

export const TIPOS_VALIDOS = [...Object.values(TIPOS), ...VIEJOS];
