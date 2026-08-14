/* ============================================================
   AJUSTES.JS — Ajustes de la app (no datos del evento)
   ------------------------------------------------------------
   Vive en el almacén 'config' de db.js: clave/valor, aparte de las
   ventas. Hoy hay un solo ajuste con peso propio, la COMISIÓN DE
   TARJETA.

   Ojo con qué es y qué no es. La caja NO lleva comisiones de banda:
   los tratos con cada banda son a veces complejos y se resuelven a
   mano después del evento (ver CLAUDE.md). Esto es otra cosa: lo que
   se queda el proveedor del posnet de cada cobro con tarjeta. No es
   un reparto, es un COSTO del medio de pago, y por eso sí se descuenta
   antes de repartir — ese dinero nunca llegó a la caja, así que
   liquidarle a la banda el bruto sería pagarle con dinero que no entró.

   El porcentaje se guarda una sola vez y vale para todos los eventos.
   Dos consecuencias que conviene tener presentes:

   1. 'config' no entra al respaldo (ver db.ALMACENES_DATOS), así que
      este número se configura una vez POR EQUIPO. Restaurar un
      respaldo en otro notebook no lo trae.
   2. Las tasas cambian. Para que el informe de un evento pasado no se
      reescriba solo cuando alguien actualiza el porcentaje, el valor
      vigente se FOTOGRAFÍA en el evento al cerrarlo (Shift.cardFeePct,
      ver turnos.js) — el mismo criterio de los snapshots de las
      ventas. Eso además lo mete al respaldo, que resuelve el punto 1
      para los eventos ya cerrados.
   ============================================================ */

import * as db from './db.js';

const CLAVE_COMISION = 'comisionTarjeta';

/* Sin configurar, la caja se comporta exactamente como antes de que
   existiera esto: 0% y el informe ni menciona la comisión. */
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

export async function leerComisionTarjeta() {
  const valor = await db.leerConfig(CLAVE_COMISION);
  // Nunca se configuró, o quedó algo ilegible: 0 y seguimos.
  return Number.isFinite(valor) ? valor : COMISION_POR_DEFECTO;
}

export async function guardarComisionTarjeta(valor) {
  const pct = normalizarComision(valor);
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
