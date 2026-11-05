/* CONTEO-EFECTIVO.JS — el efectivo al abrir y al cerrar la caja: el total
   a mano o, si se elige, contado por billete y moneda. Lo tipeado vive en
   un objeto de la vista ({ porBilletes, monto, billetes }), para que un
   repintado no lo borre; de acá solo sale el total. */

import { el, formatearCLP, inputPesos, leerPesos } from './ui.js';

export const BILLETES = [20000, 10000, 5000, 2000, 1000];
export const MONEDAS = [500, 100, 10];

export const nuevoConteo = () => ({ porBilletes: false, monto: '', billetes: {} });

// Vacío vale 0. Una cantidad que no es entera ni 0 o más vale null.
function cantidad(texto) {
  const s = String(texto ?? '').trim();
  if (s === '') return 0;
  return /^\d+$/.test(s) ? Number(s) : null;
}

function totalBilletes(billetes) {
  let total = 0;
  for (const d of [...BILLETES, ...MONEDAS]) {
    const n = cantidad(billetes[d]);
    if (n === null) return null;
    total += n * d;
  }
  return total;
}

// El total en pesos (vacío vale 0), o null si algo está mal escrito.
export function totalDe(c) {
  if (c.porBilletes) return totalBilletes(c.billetes);
  return String(c.monto).trim() === '' ? 0 : leerPesos(c.monto);
}

export const hayAlgo = (c) => (c.porBilletes
  ? Object.values(c.billetes).some((v) => String(v ?? '').trim() !== '')
  : String(c.monto).trim() !== '');

export const mensajeError = (c) => (c.porBilletes
  ? 'Cada cantidad de billetes y monedas va como un número entero, 0 o más.'
  : 'El efectivo va en pesos, sin decimales (ej.: 20.000).');

export function conteoEfectivo(c, { titulo, alCambiar } = {}) {
  const nodo = el('div', { class: 'tarjeta bloque' });

  function pintar() {
    const cambiar = el('button', {
      type: 'button', class: 'enlace-toggle',
      text: c.porBilletes ? 'Escribir solo el total' : 'Contar por billete y moneda',
      onclick: () => { c.porBilletes = !c.porBilletes; pintar(); alCambiar?.(); },
    });
    nodo.replaceChildren(...[
      titulo ? el('h3', { class: 'form-titulo', text: titulo }) : null,
      ...(c.porBilletes ? porBilletes() : [aMano()]),
      cambiar,
    ].filter(Boolean));
  }

  function aMano() {
    const input = inputPesos({ class: 'input input-num input-destacado', value: c.monto, 'aria-label': titulo ?? 'Efectivo' });
    input.addEventListener('input', () => { c.monto = input.value; alCambiar?.(); });
    return el('div', { class: 'campo' }, [input]);
  }

  function porBilletes() {
    const totalNodo = el('span', { class: 'precio fuerte' });
    const pintarTotal = () => {
      const total = totalBilletes(c.billetes);
      totalNodo.textContent = total === null ? '—' : formatearCLP(total);
    };

    const fila = (d) => {
      const subtotal = el('span', { class: 'precio conteo-efectivo-subtotal' });
      const pintarSubtotal = () => {
        const n = cantidad(c.billetes[d]);
        subtotal.textContent = n === null ? '—' : n === 0 ? '' : formatearCLP(n * d);
      };
      const input = el('input', {
        type: 'number', class: 'qty', min: 0, step: 1, inputmode: 'numeric',
        value: c.billetes[d] ?? '', placeholder: '0', 'aria-label': `Cantidad de ${formatearCLP(d)}`,
      });
      input.addEventListener('input', () => {
        c.billetes[d] = input.value;
        pintarSubtotal();
        pintarTotal();
        alCambiar?.();
      });
      pintarSubtotal();
      return el('label', { class: 'conteo-efectivo-fila' }, [
        el('span', { class: 'precio', text: formatearCLP(d) }),
        input,
        subtotal,
      ]);
    };

    pintarTotal();
    return [
      el('p', { class: 'conteo-efectivo-grupo', text: 'Billetes' }),
      ...BILLETES.map(fila),
      el('p', { class: 'conteo-efectivo-grupo', text: 'Monedas' }),
      ...MONEDAS.map(fila),
      el('div', { class: 'linea-calculo linea-total' }, [el('span', { text: 'Total' }), totalNodo]),
    ];
  }

  pintar();
  return nodo;
}
