/* EFECTIVO.JS — el efectivo que entra o sale de la caja sin ser una venta:
   comprar hielo, pagarle a alguien, sumar sencillo. El arqueo lo cuenta
   (ver turnos.resumenTurno), así que no aparece al cerrar como una
   diferencia sin explicación. No se edita ni se borra: un error se
   corrige con otro movimiento en el sentido contrario. */

import * as db from './db.js';
import * as operaciones from './operaciones.js';

export const SENTIDOS = [
  { valor: 'SALE',  etiqueta: 'Sale de la caja' },
  { valor: 'ENTRA', etiqueta: 'Entra a la caja' },
];

export async function registrar({ shiftId, sentido, monto, comentario = '' }) {
  if (!shiftId) throw new Error('No hay una caja abierta.');
  if (!SENTIDOS.some((s) => s.valor === sentido)) throw new Error('Falta indicar si entra o sale.');

  const texto = String(monto ?? '').trim();
  const valor = Number(texto);
  if (texto === '' || !Number.isInteger(valor) || valor <= 0) {
    throw new Error('El monto debe ser un número entero mayor que 0.');
  }

  const movimiento = {
    id: db.crearId(),
    shiftId,
    sentido,
    monto: valor,
    comentario: comentario.trim(),
    createdAt: new Date().toISOString(),
  };
  await db.escribirLote([
    { store: db.STORES.CAJA, guardar: [movimiento] },
    operaciones.paraLote([operaciones.deMovimientoDeCaja(movimiento)]),
  ]);
  return movimiento;
}
