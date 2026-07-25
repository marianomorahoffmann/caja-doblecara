/* ============================================================
   ZIP.JS — Armar un archivo .zip a mano, sin librerías
   ------------------------------------------------------------
   El reporte de un evento son varios CSV; entregarlos como un solo
   .zip es lo más ordenado (ver exportar.js). Pero la regla del
   proyecto es cero dependencias en runtime, así que el .zip se
   construye acá, byte a byte.

   ¿No es lo mismo que se descartó con el .xlsx? No. Un .xlsx es un
   ZIP con un montón de XML adentro que Excel valida con lupa: si un
   detalle está mal, se niega a abrirlo. Un ZIP a secas es un formato
   viejo y simple, y acá además se guarda SIN comprimir ("stored",
   método 0): no hace falta implementar deflate, solo pegar los
   archivos uno atrás de otro con sus encabezados. Lo único con algo
   de cuidado es el CRC-32 de cada archivo y los offsets del índice
   final, y eso está cubierto por las pruebas.

   Estructura de un ZIP (todo en little-endian):
     [ Local Header + datos ]  por cada archivo
     [ Central Directory ]     un índice con una entrada por archivo
     [ End Of Central Directory ]  dónde empieza el índice
   ============================================================ */

/* CRC-32: la "huella" de cada archivo que el ZIP guarda para que quien
   descomprime pueda detectar corrupción. Es un estándar viejo con un
   polinomio fijo (0xEDB88320). La tabla se calcula una sola vez. */
const TABLA_CRC = (() => {
  const tabla = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tabla[n] = c >>> 0;
  }
  return tabla;
})();

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ TABLA_CRC[(crc ^ bytes[i]) & 0xFF];
  }
  // El >>> 0 lo vuelve a "sin signo": JS trabaja los bits con enteros
  // con signo, y sin esto un CRC con el bit alto prendido saldría negativo.
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// Enteros en little-endian (el byte menos significativo primero), que es
// como el formato ZIP espera todos sus números.
function push16(arr, v) { arr.push(v & 0xFF, (v >>> 8) & 0xFF); }
function push32(arr, v) { arr.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF); }
function pushBytes(arr, bytes) { for (let i = 0; i < bytes.length; i++) arr.push(bytes[i]); }

/* Fecha y hora en el formato empaquetado de MS-DOS que usa el ZIP: la
   hora en 5+6+5 bits y la fecha en 7+4+5, contando los años desde 1980.
   No es información importante —es solo el "modificado el" que muestra el
   explorador de archivos— pero el campo existe y hay que llenarlo. */
function fechaHoraDos(d) {
  const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const fecha = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { hora, fecha };
}

/* Arma un ZIP con los archivos dados y lo devuelve como Uint8Array.
   archivos: [{ nombre, texto }]  — 'texto' es una cadena; se guarda en
   UTF-8. Los nombres deben ser ASCII (sin acentos): así evitamos tener
   que marcar el flag de codificación, y para nombres tipo "ventas.csv"
   alcanza y sobra. */
export function crearZip(archivos) {
  const codificador = new TextEncoder();
  const { hora, fecha } = fechaHoraDos(new Date());

  const salida = [];          // los bytes del archivo final
  const entradasIndice = [];  // datos que necesita el Central Directory

  // --- Un Local Header + los datos, por cada archivo ---
  for (const { nombre, texto } of archivos) {
    const datos = codificador.encode(texto);
    const nombreBytes = codificador.encode(nombre);
    const crc = crc32(datos);
    const offset = salida.length;   // dónde empieza este archivo, para el índice

    push32(salida, 0x04034b50);     // firma de Local Header
    push16(salida, 20);             // versión mínima para extraer (2.0)
    push16(salida, 0);              // flags
    push16(salida, 0);              // método 0 = guardado sin comprimir
    push16(salida, hora);
    push16(salida, fecha);
    push32(salida, crc);
    push32(salida, datos.length);   // tamaño comprimido = sin comprimir
    push32(salida, datos.length);   // tamaño sin comprimir
    push16(salida, nombreBytes.length);
    push16(salida, 0);              // largo del campo "extra"
    pushBytes(salida, nombreBytes);
    pushBytes(salida, datos);

    entradasIndice.push({ nombreBytes, crc, tamano: datos.length, offset });
  }

  // --- Central Directory: el índice, una entrada por archivo ---
  const inicioIndice = salida.length;

  for (const e of entradasIndice) {
    push32(salida, 0x02014b50);     // firma de entrada del índice
    push16(salida, 20);             // versión que lo creó
    push16(salida, 20);             // versión mínima para extraer
    push16(salida, 0);              // flags
    push16(salida, 0);              // método (sin comprimir)
    push16(salida, hora);
    push16(salida, fecha);
    push32(salida, e.crc);
    push32(salida, e.tamano);
    push32(salida, e.tamano);
    push16(salida, e.nombreBytes.length);
    push16(salida, 0);              // extra
    push16(salida, 0);              // comentario
    push16(salida, 0);              // disco donde empieza (siempre 0)
    push16(salida, 0);              // atributos internos
    push32(salida, 0);              // atributos externos
    push32(salida, e.offset);       // dónde está su Local Header
    pushBytes(salida, e.nombreBytes);
  }

  const tamanoIndice = salida.length - inicioIndice;

  // --- End Of Central Directory: cierra el archivo y dice dónde está el índice ---
  push32(salida, 0x06054b50);       // firma del EOCD
  push16(salida, 0);                // número de este disco
  push16(salida, 0);                // disco donde empieza el índice
  push16(salida, entradasIndice.length);   // entradas en este disco
  push16(salida, entradasIndice.length);   // entradas en total
  push32(salida, tamanoIndice);
  push32(salida, inicioIndice);
  push16(salida, 0);                // largo del comentario final

  return new Uint8Array(salida);
}
