/* ============================================================
   LIMITE.MJS — Cuántas veces se puede intentar entrar
   ------------------------------------------------------------
   Frena la fuerza bruta contra el login, y —lo que importa igual— evita
   que cada intento fallido le cueste al servidor los 200 ms de scrypt.

   LA REGLA QUE HACE QUE ESTO SIRVA: revisar() se llama ANTES de
   verificar la contraseña. Si se revisara después, un intento rechazado
   seguiría costando los 200 ms y una invocación facturada; el límite
   solo cambiaría la respuesta, no el gasto. La consulta de acá cuesta
   un milisegundo, así que la diferencia es de doscientas veces.

   No es una defensa contra un DDoS. Una inundación la para el borde de
   Netlify; esta tabla sería una víctima más. Ver el comentario de
   sql/03-limite-de-intentos.sql.
   ============================================================ */

/* Los dos límites, cada uno contra un ataque distinto.

   Por IP va más suelto porque detrás de una dirección puede haber varias
   personas —el wifi de un local, una oficina— y trabar a un sello real
   es peor que dejar entrar unos intentos de más.

   Por usuario va más apretado porque ahí sí es una cuenta puntual la que
   está siendo probada, y no hay razón legítima para fallar diez veces
   seguidas contra la misma.

   Quince minutos de bloqueo es corto a propósito. Alguien que conozca el
   usuario de un sello puede trabarlo sin saber la contraseña; que se
   levante solo convierte eso en una molestia en vez de en un evento sin
   caja. Un bloqueo que hay que levantar a mano sería peor que el
   problema. */
const LIMITES = {
  ip:      { tope: 20, ventanaMin: 15, bloqueoMin: 15 },
  usuario: { tope: 10, ventanaMin: 15, bloqueoMin: 15 },
};

// Nombre corto y estable. El usuario va en minúsculas porque el login no
// distingue mayúsculas: si no, "Doblecara" y "doblecara" tendrían dos
// contadores y el límite se esquivaría cambiando una letra.
export const claves = (ip, usuario) => [
  `ip:${ip ?? 'desconocida'}`,
  `usuario:${String(usuario ?? '').toLowerCase()}`,
];

/* ¿Está bloqueado alguno de los dos? Devuelve los segundos que faltan, o
   null si puede intentar.

   Se pregunta por los dos de una sola consulta: son dos filas de una
   tabla con índice, y partirla en dos viajes duplicaría la latencia del
   login de todo el mundo para ahorrar nada. */
export async function revisar(sql, lasClaves) {
  const filas = await sql`
    select clave, bloqueado_hasta
      from intento_login
     where clave = any(${lasClaves})
       and bloqueado_hasta is not null
       and bloqueado_hasta > now()
  `;
  if (filas.length === 0) return null;

  // Si los dos están bloqueados, manda el que falta más.
  const hasta = filas
    .map((f) => new Date(f.bloqueado_hasta).getTime())
    .reduce((a, b) => Math.max(a, b));

  return Math.max(1, Math.ceil((hasta - Date.now()) / 1000));
}

/* Suma un intento fallido a las dos claves.

   Todo pasa en el UPSERT, en la base y no acá, porque dos peticiones
   simultáneas leerían el mismo contador y escribirían el mismo número:
   es exactamente el problema que db.guardarVenta resuelve del lado del
   cliente leyendo el stock dentro de la transacción. Un límite que se
   puede esquivar mandando los intentos en paralelo no es un límite. */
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

  /* Barrido de filas vencidas, de vez en cuando y no siempre. En una
     ráfaga desde muchas direcciones esta tabla es lo único que crece, y
     limpiarla en cada intento sería agregarle trabajo a la petición que
     justamente estamos tratando de abaratar. Una de cada veinte alcanza
     para que no se acumule, y ninguna hace falta para que el límite
     funcione. */
  if (Math.random() < 0.05) {
    await sql`
      delete from intento_login
       where ventana_hasta < now()
         and (bloqueado_hasta is null or bloqueado_hasta < now())
    `;
  }
}

/* Entrar bien borra los contadores. Sin esto, alguien que se equivoca
   nueve veces y acierta a la décima se quedaría a un error del bloqueo
   por los siguientes quince minutos, sin ninguna razón: ya demostró que
   sabe la contraseña. */
export async function perdonar(sql, lasClaves) {
  await sql`delete from intento_login where clave = any(${lasClaves})`;
}
