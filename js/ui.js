/* ============================================================
   UI.JS — Herramientas de interfaz reutilizables
   ------------------------------------------------------------
   Piezas chicas que va a usar toda la app: un creador de
   elementos y un formateador de plata. Viven aparte porque no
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
   formatearCLP() — montos en pesos chilenos
   ------------------------------------------------------------
   El peso chileno no usa decimales, y el separador de miles es el
   punto ($12.000, no $12,000). Intl.NumberFormat hace exactamente
   eso segun la configuracion 'es-CL', sin que tengamos que armar
   la cadena a mano. Centralizarlo garantiza que TODA la app muestre
   la plata igual — importante en una caja.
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
