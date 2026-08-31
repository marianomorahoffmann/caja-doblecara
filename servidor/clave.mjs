/* ============================================================
   CLAVE.MJS — Huellas de contraseñas y de tokens
   ------------------------------------------------------------
   Una contraseña NUNCA se guarda. Lo que se guarda es una huella: un
   número que se calcula a partir de ella y del que no se puede volver
   atrás. Para comprobar un intento se calcula la huella de lo que
   tipearon y se compara con la guardada.

   La diferencia importa el día que alguien lea la base — un respaldo
   mal guardado, una consulta de más, cualquier cosa. Con contraseñas
   adentro, ese día se pierden las contraseñas de todos los sellos. Con
   huellas, se pierde tiempo.

   Este archivo lo usan DOS cosas: hash-clave.mjs (que crea la huella en
   la máquina de quien elige la contraseña, para que no viaje a ningún
   lado) y el endpoint de login. Está escrito una sola vez a propósito:
   dos implementaciones de un formato que tiene que coincidir terminan
   discrepando justo cuando importa, y acá "discrepar" significa que
   nadie puede entrar.

   ------------------------------------------------------------
   Por qué scrypt y no una librería
   ------------------------------------------------------------
   Viene en Node, así que no suma una dependencia. Y es de la familia
   correcta: está hecho para ser LENTO y para gastar memoria, que es
   exactamente lo contrario de lo que se le pide a un hash normal.

   Un SHA-256 calcula millones de huellas por segundo, así que probar
   todas las contraseñas de un diccionario contra una huella robada es
   cuestión de minutos. scrypt tarda una décima de segundo y pide 32 MB
   por intento: para quien inicia sesión es imperceptible, para quien
   prueba millones es la diferencia entre un rato y años.
   ============================================================ */

import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

/* Los parámetros de costo. N es el que manda: cuanto más alto, más
   lento y más memoria. 2^15 con r=8 son unos 32 MB y una décima de
   segundo por intento, que es el punto donde deja de molestar a quien
   entra y ya molesta mucho a quien adivina.

   maxmem va explícito porque el límite que Node trae por defecto son
   32 MB justos, y este cálculo los roza: sin subirlo, scrypt falla con
   un error de memoria que no dice nada de todo esto. */
const N = 2 ** 15;
const R = 8;
const P = 1;
const LARGO = 32;
const MAX_MEM = 64 * 1024 * 1024;

/* La huella lleva sus propios parámetros adentro:

     scrypt$32768$8$1$<sal en base64>$<huella en base64>

   Es más largo que guardar solo el número, y vale la pena. El día que
   haya que subir el costo —porque las máquinas se hacen más rápidas—
   las huellas viejas se van a poder seguir verificando con los
   parámetros con los que se crearon, en vez de dejar a todo el mundo
   afuera de golpe.

   La SAL es un número al azar distinto para cada contraseña. Sin ella,
   dos sellos con la misma contraseña tendrían la misma huella (o sea
   que se sabría que la comparten), y alguien podría precalcular las
   huellas de un diccionario entero UNA vez y usarlas contra todas las
   cuentas del mundo. Con sal, ese trabajo hay que rehacerlo por cuenta. */
export async function hashear(clave) {
  const sal = randomBytes(16);
  const huella = await scryptAsync(clave.normalize('NFKC'), sal, LARGO, {
    N, r: R, p: P, maxmem: MAX_MEM,
  });
  return ['scrypt', N, R, P, sal.toString('base64'), huella.toString('base64')].join('$');
}

/* ¿Esta contraseña corresponde a esta huella?

   Nunca lanza: una huella con formato raro o de un algoritmo que no
   conocemos es "no coincide", no una excepción. Un login que explota
   con un 500 en vez de contestar "no" le está diciendo al que prueba
   que encontró algo interesante. */
export async function verificar(clave, guardada) {
  try {
    const [algoritmo, n, r, p, salB64, huellaB64] = String(guardada).split('$');
    if (algoritmo !== 'scrypt') return false;

    const sal = Buffer.from(salB64, 'base64');
    const esperada = Buffer.from(huellaB64, 'base64');

    const calculada = await scryptAsync(clave.normalize('NFKC'), sal, esperada.length, {
      N: Number(n), r: Number(r), p: Number(p), maxmem: MAX_MEM,
    });

    /* timingSafeEqual y no ===. Una comparación normal corta apenas
       encuentra el primer byte distinto, así que TARDA MÁS cuanto más
       acertaste. Midiendo esos tiempos se puede adivinar la huella byte
       por byte, sin adivinar nunca la contraseña entera de una. Esta
       compara siempre todo y tarda siempre lo mismo. */
    return calculada.length === esperada.length && timingSafeEqual(calculada, esperada);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------
   Tokens de dispositivo
   ------------------------------------------------------------
   El token que se le da a un equipo también se guarda como huella, por
   el mismo motivo que la contraseña: quien lea la tabla no puede
   quedarse con la llave.

   Pero acá SHA-256 alcanza, y no es una inconsistencia. scrypt existe
   para defender secretos que una persona eligió, que son cortos y
   adivinables. Un token son 32 bytes al azar: no hay diccionario que lo
   contenga, y probar por fuerza bruta es probar 2^256 combinaciones. No
   hay nada que un hash lento agregue, y sí algo que le quita — verificar
   un token pasa en cada petición, y no puede costar una décima de
   segundo cada vez.
   ------------------------------------------------------------ */

// 32 bytes al azar. En base64url para que viaje en una cabecera HTTP
// sin necesidad de escaparlo.
export const crearToken = () => randomBytes(32).toString('base64url');

export const hashearToken = (token) =>
  createHash('sha256').update(token).digest('base64');
