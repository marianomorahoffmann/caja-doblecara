/* AJUSTES.JS — la comisión de tarjeta: validarla, calcularla y recordar
   la última usada (para precargar el próximo evento; no es un ajuste
   global, cada evento guarda la suya). */

import * as db from './db.js';

const CLAVE_COMISION = 'comisionTarjeta';

export const COMISION_POR_DEFECTO = 0;

export function normalizarComision(valor) {
  const texto = typeof valor === 'string' ? valor.trim().replace(',', '.') : valor;
  if (texto === '' || texto === null || texto === undefined) {
    throw new Error('Escribe el porcentaje de comisión, o 0 si no hay.');
  }

  const pct = Number(texto);
  if (!Number.isFinite(pct)) throw new Error('La comisión debe ser un número.');
  if (pct < 0 || pct > 100) throw new Error('La comisión debe estar entre 0 y 100.');

  return Math.round(pct * 100) / 100;
}

export async function leerUltimaComision() {
  const valor = await db.leerConfig(CLAVE_COMISION);
  return Number.isFinite(valor) ? valor : COMISION_POR_DEFECTO;
}

export async function recordarComision(pct) {
  await db.guardarConfig(CLAVE_COMISION, pct);
  return pct;
}

export function comisionSobre(monto, pct) {
  if (!(pct > 0) || !(monto > 0)) return 0;
  return Math.round((monto * pct) / 100);
}

const _pct = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

export function formatearPorcentaje(pct) {
  return _pct.format(pct) + '%';
}
