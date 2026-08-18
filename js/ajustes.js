/* ============================================================
   AJUSTES.JS — Ajustes de la app (no datos del evento)
   ------------------------------------------------------------
   Vive en el almacén 'config' de db.js: clave/valor, aparte de las
   ventas. Hoy hay un solo valor con peso propio, la COMISIÓN DE
   TARJETA.

   Ojo con qué es y qué no es. La caja NO lleva comisiones de banda:
   los tratos con cada banda son a veces complejos y se resuelven a
   mano después del evento (ver CLAUDE.md). Esto es otra cosa: lo que
   se queda el proveedor del posnet de cada cobro con tarjeta. No es
   un reparto, es un COSTO del medio de pago, y por eso sí se descuenta
   antes de repartir — ese dinero nunca llegó a la caja, así que
   liquidarle a la banda el bruto sería pagarle con dinero que no entró.

   LO QUE SE GUARDA ACÁ NO ES "EL AJUSTE", ES "LO ÚLTIMO QUE USASTE".
   La distinción importa. Hubo un campo en el panel de configuración
   para dejar el porcentaje fijo de una vez, y se eliminó: un ajuste
   global convertía la comisión en algo que se configura una vez y no se
   vuelve a mirar, cuando en realidad es una cifra de cada evento — y el
   día que el proveedor cambia la tasa, todos los informes viejos se
   reescribirían solos.

   Así que la comisión vive en el evento (Shift.cardFeePct), donde se
   declara al ABRIRLO junto al efectivo inicial, y esto es solo el valor
   con el que llega precargado el campo la próxima vez. La tasa se
   mantiene igual durante meses, así que el que se acuerda es la app y no
   quien está montando la caja.

   Lo escriben dos lugares y ninguno más: turnos.abrirTurno (el camino
   normal) y turnos.fijarComisionTarjeta (la corrección, cuando el número
   declarado resultó estar mal). Nunca se escribe a mano desde un ajuste.

   Dos consecuencias que conviene tener presentes:

   1. 'config' no entra al respaldo (ver db.ALMACENES_DATOS). No es
      pérdida: lo que vale es lo que quedó fotografiado en cada evento,
      y eso sí viaja. Restaurar en otro notebook solo pierde el valor
      precargado del próximo evento.
   2. Las tasas cambian. Para que el informe de un evento pasado no se
      reescriba solo cuando alguien usa otro porcentaje, cada evento
      guarda el suyo (Shift.cardFeePct, ver turnos.js) — el mismo
      criterio de los snapshots de las ventas.
   ============================================================ */

import * as db from './db.js';

const CLAVE_COMISION = 'comisionTarjeta';

/* Sin ninguna comisión usada todavía, la caja se comporta como antes de
   que existiera esto: 0% y el informe ni menciona la comisión. */
export const COMISION_POR_DEFECTO = 0;

/* Valida y normaliza un porcentaje escrito a mano.
   Acepta coma o punto decimal: el teclado del notebook y la costumbre
   local escriben "2,95", y rechazarlo por eso sería una pelea absurda
   con quien está configurando la caja. */
export function normalizarComision(valor) {
  const texto = typeof valor === 'string' ? valor.trim().replace(',', '.') : valor;
  if (texto === '' || texto === null || texto === undefined) {
    throw new Error('Escribe el porcentaje de comisión, o 0 si no hay.');
  }

  const pct = Number(texto);
  if (!Number.isFinite(pct)) throw new Error('La comisión debe ser un número.');
  if (pct < 0 || pct > 100) throw new Error('La comisión debe estar entre 0 y 100.');

  /* Dos decimales: así se publican las tasas (2,95%) y más precisión
     sería ruido sobre montos que van en pesos enteros. */
  return Math.round(pct * 100) / 100;
}

/* El último porcentaje que se usó en un evento, para precargar el
   siguiente. Nunca se usó ninguno, o quedó algo ilegible: 0 y seguimos. */
export async function leerUltimaComision() {
  const valor = await db.leerConfig(CLAVE_COMISION);
  return Number.isFinite(valor) ? valor : COMISION_POR_DEFECTO;
}

/* Recibe un porcentaje YA normalizado: lo llaman turnos.abrirTurno y
   turnos.fijarComisionTarjeta, siempre después de guardarlo en el evento.
   Si acá se validara de nuevo, habría dos versiones de la misma regla
   esperando a discrepar; el único lugar que valida es el que escribe la
   comisión del evento. */
export async function recordarComision(pct) {
  await db.guardarConfig(CLAVE_COMISION, pct);
  return pct;
}

/* Cuánto se lleva la comisión de un monto cobrado con tarjeta.
   Se redondea al peso acá y no al mostrar: el CLP no tiene decimales,
   y si cada renglón redondeara por su cuenta, la suma de las hojas por
   banda no daría lo mismo que el total del arqueo. */
export function comisionSobre(monto, pct) {
  if (!(pct > 0) || !(monto > 0)) return 0;
  return Math.round((monto * pct) / 100);
}

/* "2,95%" — coma decimal, como se escribe acá. */
const _pct = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

export function formatearPorcentaje(pct) {
  return _pct.format(pct) + '%';
}
