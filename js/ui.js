/* ============================================================
   UI.JS — Herramientas de interfaz reutilizables
   ------------------------------------------------------------
   Piezas chicas que va a usar toda la app: un creador de
   elementos y un formateador de dinero. Viven aparte porque no
   pertenecen a ninguna pantalla en particular.
   ============================================================ */

/* ------------------------------------------------------------
   el() — crear elementos del DOM sin tanta ceremonia
   ------------------------------------------------------------
   Escribir interfaz con document.createElement a mano es correcto
   pero verborragico: tres o cuatro lineas por cada nodo. Este
   helper condensa eso en una sola llamada declarativa:

     el('button', { class: 'btn', onclick: guardar }, 'Guardar')

   Es una version minima de lo que hacen los frameworks por debajo.
   La hago a mano, sin librerias, para no romper la regla de "cero
   dependencias en runtime" y —de paso— para que se entienda que no
   hay magia: es createElement con azucar.

   Argumentos:
     tag    — nombre de la etiqueta ('div', 'button', ...)
     props  — atributos y propiedades. Casos especiales:
                class      -> className
                text       -> textContent (seguro: nunca interpreta HTML)
                dataset    -> data-* (recibe un objeto)
                onclick... -> addEventListener
                booleanos  -> atributo presente/ausente (disabled, hidden)
     hijos  — un nodo, un texto, o un arreglo de ellos
   ------------------------------------------------------------ */
export function el(tag, props = {}, hijos = []) {
  const nodo = document.createElement(tag);

  for (const [clave, valor] of Object.entries(props)) {
    // null/undefined: como si la prop no se hubiera pasado. Permite
    // escribir { disabled: condicion ? true : null } sin ramas.
    if (valor === null || valor === undefined) continue;

    if (clave === 'class') {
      nodo.className = valor;
    } else if (clave === 'text') {
      // textContent y NO innerHTML: si el texto trae < o &, se
      // muestran como caracteres, no se interpretan como HTML. Es la
      // defensa por defecto contra inyeccion cuando el dato es del
      // usuario (el nombre de una banda, por ejemplo).
      nodo.textContent = valor;
    } else if (clave === 'dataset') {
      Object.assign(nodo.dataset, valor);
    } else if (clave.startsWith('on') && typeof valor === 'function') {
      // 'onclick' -> evento 'click'.
      nodo.addEventListener(clave.slice(2).toLowerCase(), valor);
    } else if (typeof valor === 'boolean') {
      // Atributos booleanos: existen o no existen; su valor da igual.
      if (valor) nodo.setAttribute(clave, '');
    } else {
      nodo.setAttribute(clave, valor);
    }
  }

  for (const hijo of Array.isArray(hijos) ? hijos : [hijos]) {
    // Saltamos vacios: permite { condicion && el(...) } sin ensuciar.
    if (hijo === null || hijo === undefined || hijo === false) continue;
    // Si ya es un nodo, se agrega tal cual; si es texto o numero, se
    // convierte en un nodo de texto (otra vez, sin interpretar HTML).
    nodo.append(hijo.nodeType ? hijo : document.createTextNode(String(hijo)));
  }

  return nodo;
}

/* ------------------------------------------------------------
   iconoTipo() — el dibujito de cada tipo de producto
   ------------------------------------------------------------
   SVG escrito a mano y metido en el documento, sin archivos sueltos
   ni fuente de iconos: la regla de cero dependencias vale también
   para esto, y ademas un icono que se descarga aparte es un icono
   que en el evento, sin señal, podria no aparecer.

   Van en trazo (fill: none, stroke: currentColor) y NO en relleno,
   para que hereden el color de donde se pongan: gris en una lista,
   blanco sobre negro en la caja, negro sobre blanco en el informe.
   El CSS les da el tamaño; ver .icono-tipo en app.css.

   Cada forma se dibuja sobre una grilla de 24x24 y se mira a 16px,
   que es el tamaño real de uso: por eso ninguna pasa de cuatro
   trazos. Lo que a 24px es un detalle, a 16px es una mancha.

   El CD es un estuche cuadrado y el vinilo un disco pelado a
   proposito: a 16px dos discos concentricos son el mismo dibujo, y
   lo que se distingue de lejos es la SILUETA, no el detalle interno.

   createElementNS y no el(): document.createElement('svg') crea un
   elemento HTML llamado "svg" que el navegador no dibuja. Los graficos
   vectoriales viven en otro espacio de nombres y hay que pedirlo.
   ------------------------------------------------------------ */
const SVG_NS = 'http://www.w3.org/2000/svg';

const FORMAS_TIPO = {
  // Remera: hombros, mangas y cuerpo, con el cuello en arco.
  POLERA: [
    ['path', { d: 'M8.6 3.2 4 6.4l2 3.3 2.1-1.2V20.8h7.8V8.5l2.1 1.2 2-3.3-4.6-3.2a3.6 3.6 0 0 1-6.8 0z' }],
  ],
  // Estuche con el disco adentro: la silueta cuadrada es lo que lo
  // distingue del vinilo de un vistazo.
  CD: [
    ['rect', { x: '3.2', y: '3.2', width: '17.6', height: '17.6', rx: '2' }],
    ['circle', { cx: '12', cy: '12', r: '5.2' }],
    ['circle', { cx: '12', cy: '12', r: '1.4' }],
  ],
  // Disco pelado, con el sello del centro.
  VINILO: [
    ['circle', { cx: '12', cy: '12', r: '8.8' }],
    ['circle', { cx: '12', cy: '12', r: '3' }],
  ],
  // La carcasa con sus dos carreteles.
  CASSETTE: [
    ['rect', { x: '2.6', y: '5', width: '18.8', height: '14', rx: '2' }],
    ['circle', { cx: '8.6', cy: '11.6', r: '2.2' }],
    ['circle', { cx: '15.4', cy: '11.6', r: '2.2' }],
  ],
  // Hoja vertical con su chinche: es como se ve un afiche pegado.
  POSTER: [
    ['circle', { cx: '12', cy: '3.4', r: '1.4' }],
    ['rect', { x: '5', y: '6', width: '14', height: '15', rx: '1.4' }],
    ['path', { d: 'M7.4 17.6l3.2-3.6 2.2 2.2 1.8-1.8 2 2.4' }],
  ],
  // Cuadrado con la punta despegada: el gesto que define un sticker.
  STICKER: [
    ['path', { d: 'M4 4.6h15.4v10.2l-4.6 4.6H4z' }],
    ['path', { d: 'M19.4 14.8h-2.6a2 2 0 0 0-2 2v2.6' }],
  ],
  // Cuadernillo abierto, con el pliegue al medio.
  FANZINE: [
    ['path', { d: 'M12 6.4C10.2 5 7.4 4.4 4.6 4.4v13.4c2.8 0 5.6.6 7.4 2z' }],
    ['path', { d: 'M12 6.4c1.8-1.4 4.6-2 7.4-2v13.4c-2.8 0-5.6.6-7.4 2z' }],
  ],
  // Una caja: sirve para todo lo que no es ninguno de los anteriores.
  OTHER: [
    ['path', { d: 'M12 3.2l8 4.4v8.8l-8 4.4-8-4.4V7.6z' }],
    ['path', { d: 'M4 7.6l8 4.4 8-4.4M12 12v8.8' }],
  ],
};

export function iconoTipo(tipo) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icono-tipo');
  // Decorativo: el nombre del producto está al lado y lo dice mejor.
  svg.setAttribute('aria-hidden', 'true');

  for (const [etiqueta, atributos] of FORMAS_TIPO[tipo] ?? FORMAS_TIPO.OTHER) {
    const forma = document.createElementNS(SVG_NS, etiqueta);
    for (const [clave, valor] of Object.entries(atributos)) forma.setAttribute(clave, valor);
    svg.append(forma);
  }
  return svg;
}

/* ------------------------------------------------------------
   formatearCLP() — montos en pesos chilenos
   ------------------------------------------------------------
   El peso chileno no usa decimales, y el separador de miles es el
   punto ($12.000, no $12,000). Intl.NumberFormat hace exactamente
   eso segun la configuracion 'es-CL', sin que tengamos que armar
   la cadena a mano. Centralizarlo garantiza que TODA la app muestre
   el dinero igual — importante en una caja.
   ------------------------------------------------------------ */
const _clp = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
  maximumFractionDigits: 0,
});

export function formatearCLP(monto) {
  /* Intl escribe los negativos como "$-5.000"; el signo antes del símbolo
     ("-$5.000") se lee mejor y es lo habitual. Con devoluciones y
     diferencias de caja los negativos aparecen seguido, así que vale la
     pena: formateamos el valor absoluto y anteponemos el signo. */
  if (monto < 0) return '-' + _clp.format(Math.abs(monto));
  return _clp.format(monto);
}

/* ------------------------------------------------------------
   descargarArchivo() — provoca la descarga de un archivo generado
   ------------------------------------------------------------
   No hay servidor: el archivo se arma en memoria y se entrega al
   navegador. El truco es crear una URL temporal que apunta al Blob,
   colgarla de un <a download> invisible, hacerle click por código, y
   soltar la URL. Es el modo estándar de "descargar" algo que generó
   la propia página, y funciona sin conexión.
   ------------------------------------------------------------ */
export function descargarArchivo(nombre, contenido, tipo) {
  const blob = new Blob([contenido], { type: tipo });
  const url = URL.createObjectURL(blob);

  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();

  /* Liberar la URL: si no, el Blob se queda en memoria hasta recargar.

     Pero NO en la misma vuelta del event loop. click() solo AGENDA la
     descarga; el navegador va a buscar el blob un instante después. Si
     revocamos la URL antes de que la lea, la descarga se cancela sola —
     en Chrome suele llegar a tiempo, en Firefox no. Con setTimeout la
     liberamos recién cuando el navegador ya la tomó. */
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------
   fechaLocal() — AAAA-MM-DD en la hora del equipo
   ------------------------------------------------------------
   Parece lo mismo que toISOString().slice(0, 10), y no lo es:
   toISOString devuelve la fecha en UTC. En Chile (UTC−4) eso
   significa que el "día" cambia a las 20:00 locales — o sea, en
   plena tocata.

   El daño concreto: el respaldo automático guarda un archivo por
   día. Un evento que arranca a las 21:00 del sábado se guardaba
   como si fuera del domingo, y uno que va de 19:00 a 01:00 se
   partía en dos archivos a mitad de camino. Justo el horario en
   que esta app se usa, que es el único que importa.

   'en-CA' se ve raro pero es deliberado: es el locale que formatea
   como AAAA-MM-DD, que es lo que queremos para un nombre de archivo
   (ordena solo alfabéticamente). Lo que aporta frente a toISOString
   es que respeta la zona horaria del equipo.
   ------------------------------------------------------------ */
export function fechaLocal(fecha = new Date()) {
  return fecha.toLocaleDateString('en-CA');
}

/* ------------------------------------------------------------
   generarSlug() — nombre legible -> identificador
   ------------------------------------------------------------
   "Los Bunkers" -> "los-bunkers". El slug es el mismo campo que usa
   la tienda, y es lo que permitiria cruzar un registro del evento
   con su ficha online. Lo derivamos del nombre para que el usuario
   no tenga que escribirlo.

   Vive aca —y no en bandas.js o productos.js— porque no es una regla
   de negocio de nada en particular: es una transformacion de texto
   generica que sirve para bandas, productos y lo que venga.

   normalize('NFD') separa cada letra acentuada en (letra + acento);
   \p{Diacritic} con flag 'u' matchea esos acentos ya sueltos y los
   borra ("Café" -> "cafe", "Ñañez" -> "nanez"), porque un slug con
   tilde o ñ es fragil en URLs.
   ------------------------------------------------------------ */
export function generarSlug(nombre) {
  return nombre
    .toLowerCase()
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')  // saca acentos: á->a, ñ->n
    .replace(/[^a-z0-9]+/g, '-')                       // no-alfanumerico -> guion
    .replace(/^-+|-+$/g, '');                          // sin guiones al borde
}

/* ------------------------------------------------------------
   hace() — "hace 3 h", "ayer", "recién"
   ------------------------------------------------------------
   Cuánto pasó desde un instante, en palabras. Lo usan todas las
   pantallas que muestran el último latido de un equipo o la última
   operación que llegó al servidor.

   Vive acá —y no en cuenta.js, que es de donde salió— porque también
   lo necesita el panel del operador (panel/), que no abre la base ni
   tiene sesión de caja y por eso no puede importar nada de esa cadena.
   Dos copias del mismo formato serían dos pantallas de los mismos
   datos que se leen distinto.
   ------------------------------------------------------------ */
export function hace(iso) {
  if (!iso) return null;

  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;

  /* Un futuro cercano no es un error: es el reloj del otro equipo
     adelantado unos minutos, que es justamente uno de los datos que el
     latido existe para delatar. Se lee como "recién" en vez de como un
     "hace -3 min" que no significa nada. */
  const minutos = Math.round(ms / 60_000);
  if (minutos < 2) return 'recién';
  if (minutos < 60) return `hace ${minutos} min`;

  const horas = Math.round(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;

  const dias = Math.round(horas / 24);
  return dias === 1 ? 'ayer' : `hace ${dias} días`;
}

/* La version que corre un equipo, sin el prefijo. En la base se guarda
   el nombre del cache entero ('caja-doblecara-v64') porque es de donde
   sale (ver dispositivo.versionDeLaApp); en una lista de equipos el
   nombre del producto se repite en todas las filas y lo unico que
   distingue una de otra es el numero. */
export function version(cache) {
  if (!cache) return null;
  return cache.replace(/^caja-doblecara-/, '');
}
