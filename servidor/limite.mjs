/* Límite de intentos de login: 10 fallos por usuario o 20 por IP en 15
   minutos, y quince minutos de espera. */


const LIMITES = {
  ip:      { tope: 20, ventanaMin: 15, bloqueoMin: 15 },
  usuario: { tope: 10, ventanaMin: 15, bloqueoMin: 15 },
};

export const claves = (ip, usuario) => [
  `ip:${ip ?? 'desconocida'}`,
  `usuario:${String(usuario ?? '').toLowerCase()}`,
];

export async function revisar(sql, lasClaves) {
  const filas = await sql`
    select clave, bloqueado_hasta
      from intento_login
     where clave = any(${lasClaves})
       and bloqueado_hasta is not null
       and bloqueado_hasta > now()
  `;
  if (filas.length === 0) return null;

  const hasta = filas
    .map((f) => new Date(f.bloqueado_hasta).getTime())
    .reduce((a, b) => Math.max(a, b));

  return Math.max(1, Math.ceil((hasta - Date.now()) / 1000));
}

export async function anotarFallo(sql, lasClaves) {
  for (const clave of lasClaves) {
    const { tope, ventanaMin, bloqueoMin } = LIMITES[clave.split(':')[0]];

    await sql`
      insert into intento_login (clave, intentos, ventana_hasta)
      values (${clave}, 1, now() + ${ventanaMin + ' minutes'}::interval)
      on conflict (clave) do update set
        /* Si la ventana venció, esta fila vieja vale como nueva: el
           contador arranca de uno otra vez. Así no hace falta borrar
           nada para que el límite sea correcto — borrar es solo para que
           la tabla no crezca. */
        intentos = case
          when intento_login.ventana_hasta < now() then 1
          else intento_login.intentos + 1
        end,
        ventana_hasta = case
          when intento_login.ventana_hasta < now()
          then now() + ${ventanaMin + ' minutes'}::interval
          else intento_login.ventana_hasta
        end,
        bloqueado_hasta = case
          when intento_login.ventana_hasta >= now() and intento_login.intentos + 1 >= ${tope}
          then now() + ${bloqueoMin + ' minutes'}::interval
          else null
        end
    `;
  }

  if (Math.random() < 0.05) {
    await sql`
      delete from intento_login
       where ventana_hasta < now()
         and (bloqueado_hasta is null or bloqueado_hasta < now())
    `;
  }
}

export async function perdonar(sql, lasClaves) {
  await sql`delete from intento_login where clave = any(${lasClaves})`;
}
