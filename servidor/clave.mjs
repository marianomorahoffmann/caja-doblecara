/* Huellas de contraseñas (scrypt) y de tokens (sha256). En la base no se
   guarda nunca una contraseña ni un token. */

import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

const N = 2 ** 15;
const R = 8;
const P = 1;
const LARGO = 32;
const MAX_MEM = 64 * 1024 * 1024;

export async function hashear(clave) {
  const sal = randomBytes(16);
  const huella = await scryptAsync(clave.normalize('NFKC'), sal, LARGO, {
    N, r: R, p: P, maxmem: MAX_MEM,
  });
  return ['scrypt', N, R, P, sal.toString('base64'), huella.toString('base64')].join('$');
}

export async function verificar(clave, guardada) {
  try {
    const [algoritmo, n, r, p, salB64, huellaB64] = String(guardada).split('$');
    if (algoritmo !== 'scrypt') return false;

    const sal = Buffer.from(salB64, 'base64');
    const esperada = Buffer.from(huellaB64, 'base64');

    const calculada = await scryptAsync(clave.normalize('NFKC'), sal, esperada.length, {
      N: Number(n), r: Number(r), p: Number(p), maxmem: MAX_MEM,
    });

    return calculada.length === esperada.length && timingSafeEqual(calculada, esperada);
  } catch {
    return false;
  }
}

// Se verifica contra esta huella cuando el usuario no existe, para que la
// respuesta tarde lo mismo y no delate qué usuarios hay.
export const SEÑUELO = 'scrypt$32768$8$1$Quyvvgn2AV0SRODkt0OzrA==$AwXpk33alFhw4vAjASEqLEkDBSKy/NR4RMhwRhfWhyQ=';

export const crearToken = () => randomBytes(32).toString('base64url');

export const hashearToken = (token) =>
  createHash('sha256').update(token).digest('base64');
