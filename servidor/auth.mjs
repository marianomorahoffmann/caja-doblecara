/* Quién llama: una caja (token de dispositivo) o el operador (token de
   sesión). Son tablas distintas, así que un endpoint elige a cuál le
   pregunta y no hay forma de aceptar las dos sin darse cuenta. */


import { conectar } from './base.mjs';
import { hashearToken } from './clave.mjs';

function tokenDe(peticion) {
  const cabecera = peticion.headers.get('authorization') ?? '';
  if (!cabecera.startsWith('Bearer ')) return null;
  return cabecera.slice('Bearer '.length).trim() || null;
}

export async function autenticar(peticion) {
  const token = tokenDe(peticion);
  if (!token) return null;

  const sql = conectar();

  const filas = await sql`
    select d.id as dispositivo_id, d.sello_id
      from dispositivo d
      join sello s on s.id = d.sello_id
     where d.token_hash = ${hashearToken(token)}
       and d.revocado = false
       and s.activo = true
  `;

  if (filas.length === 0) return null;
  return { selloId: filas[0].sello_id, dispositivoId: filas[0].dispositivo_id };
}

export async function autenticarOperador(peticion) {
  const token = tokenDe(peticion);
  if (!token) return null;

  const sql = conectar();

  const filas = await sql`
    select s.id as sesion_id, o.id as operador_id, o.nombre
      from sesion_operador s
      join operador o on o.id = s.operador_id
     where s.token_hash = ${hashearToken(token)}
       and s.revocada = false
       and s.vence_en > now()
       and o.activo = true
  `;

  if (filas.length === 0) return null;

  sql`update sesion_operador set visto_en = now() where id = ${filas[0].sesion_id}`
    .catch((err) => console.error('No se pudo marcar la sesión de operador:', err));

  return { operadorId: filas[0].operador_id, nombre: filas[0].nombre };
}
