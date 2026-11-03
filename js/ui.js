/* UI.JS — ayudantes que usan todas las pantallas (y el panel del
   operador): el() para armar nodos, iconos, formatos de plata y fecha. */

// el('button', { class, text, onclick, disabled }, [hijos]): null y
// undefined se ignoran, así que los condicionales van en línea.
export function el(tag, props = {}, hijos = []) {
  const nodo = document.createElement(tag);

  for (const [clave, valor] of Object.entries(props)) {
    if (valor === null || valor === undefined) continue;

    if (clave === 'class') {
      nodo.className = valor;
    } else if (clave === 'text') {
      nodo.textContent = valor;
    } else if (clave === 'dataset') {
      Object.assign(nodo.dataset, valor);
    } else if (clave.startsWith('on') && typeof valor === 'function') {
      nodo.addEventListener(clave.slice(2).toLowerCase(), valor);
    } else if (typeof valor === 'boolean') {
      if (valor) nodo.setAttribute(clave, '');
    } else {
      nodo.setAttribute(clave, valor);
    }
  }

  for (const hijo of Array.isArray(hijos) ? hijos : [hijos]) {
    if (hijo === null || hijo === undefined || hijo === false) continue;
    nodo.append(hijo.nodeType ? hijo : document.createTextNode(String(hijo)));
  }

  return nodo;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Iconos por tipo de producto, escritos a mano: en trazo y con
// currentColor, dibujados en 24×24 para verse a 16 px (lo que distingue a
// ese tamaño es la silueta, por eso ninguno pasa de cuatro trazos).
const FORMAS_TIPO = {
  POLERA: [
    ['path', { d: 'M8.6 3.2 4 6.4l2 3.3 2.1-1.2V20.8h7.8V8.5l2.1 1.2 2-3.3-4.6-3.2a3.6 3.6 0 0 1-6.8 0z' }],
  ],
  CD: [
    ['rect', { x: '3.2', y: '3.2', width: '17.6', height: '17.6', rx: '2' }],
    ['circle', { cx: '12', cy: '12', r: '5.2' }],
    ['circle', { cx: '12', cy: '12', r: '1.4' }],
  ],
  VINILO: [
    ['circle', { cx: '12', cy: '12', r: '8.8' }],
    ['circle', { cx: '12', cy: '12', r: '3' }],
  ],
  CASSETTE: [
    ['rect', { x: '2.6', y: '5', width: '18.8', height: '14', rx: '2' }],
    ['circle', { cx: '8.6', cy: '11.6', r: '2.2' }],
    ['circle', { cx: '15.4', cy: '11.6', r: '2.2' }],
  ],
  POSTER: [
    ['circle', { cx: '12', cy: '3.4', r: '1.4' }],
    ['rect', { x: '5', y: '6', width: '14', height: '15', rx: '1.4' }],
    ['path', { d: 'M7.4 17.6l3.2-3.6 2.2 2.2 1.8-1.8 2 2.4' }],
  ],
  STICKER: [
    ['path', { d: 'M4 4.6h15.4v10.2l-4.6 4.6H4z' }],
    ['path', { d: 'M19.4 14.8h-2.6a2 2 0 0 0-2 2v2.6' }],
  ],
  FANZINE: [
    ['path', { d: 'M12 6.4C10.2 5 7.4 4.4 4.6 4.4v13.4c2.8 0 5.6.6 7.4 2z' }],
    ['path', { d: 'M12 6.4c1.8-1.4 4.6-2 7.4-2v13.4c-2.8 0-5.6.6-7.4 2z' }],
  ],
  OTHER: [
    ['path', { d: 'M12 3.2l8 4.4v8.8l-8 4.4-8-4.4V7.6z' }],
    ['path', { d: 'M4 7.6l8 4.4 8-4.4M12 12v8.8' }],
  ],
};

export function iconoTipo(tipo) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icono-tipo');
  svg.setAttribute('aria-hidden', 'true');

  for (const [etiqueta, atributos] of FORMAS_TIPO[tipo] ?? FORMAS_TIPO.OTHER) {
    const forma = document.createElementNS(SVG_NS, etiqueta);
    for (const [clave, valor] of Object.entries(atributos)) forma.setAttribute(clave, valor);
    svg.append(forma);
  }
  return svg;
}

const _clp = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
  maximumFractionDigits: 0,
});

export function formatearCLP(monto) {
  if (monto < 0) return '-' + _clp.format(Math.abs(monto));
  return _clp.format(monto);
}

/* Un monto en pesos es un entero >= 0. «92.150», «$92.150» y «92150» son lo
   mismo; «92.15», «92,5» o letras no son un monto y dan null. Con
   type="number", «92.150» se leía como 92,15. */
export function leerPesos(valor) {
  if (typeof valor === 'number') return Number.isSafeInteger(valor) && valor >= 0 ? valor : null;
  const texto = String(valor ?? '').replace(/[\s$]/g, '');
  if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(texto)) return null;
  const n = Number(texto.replace(/\./g, ''));
  return Number.isSafeInteger(n) ? n : null;
}

// El teclado numérico no tiene coma ni punto decimal: un monto no puede
// nacer con decimales.
export function inputPesos(props = {}) {
  return el('input', {
    type: 'text', inputmode: 'numeric', autocomplete: 'off',
    class: 'input input-num', placeholder: '0', ...props,
  });
}

// AAAA-MM-DD en hora LOCAL. toISOString es UTC, y en Chile el día cambiaría
// a las 20:00, a mitad de la tocata.
export function fechaLocal(fecha = new Date()) {
  return fecha.toLocaleDateString('en-CA');
}

export function generarSlug(nombre) {
  return nombre
    .toLowerCase()
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function hace(iso) {
  if (!iso) return null;

  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;

  const minutos = Math.round(ms / 60_000);
  if (minutos < 2) return 'recién';
  if (minutos < 60) return `hace ${minutos} min`;

  const horas = Math.round(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;

  const dias = Math.round(horas / 24);
  return dias === 1 ? 'ayer' : `hace ${dias} días`;
}

// 'caja-doblecara-3f9a…' → '3f9a…'
export function version(cache) {
  if (!cache) return null;
  return cache.replace(/^caja-doblecara-/, '');
}
