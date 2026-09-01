/* ============================================================
   HASH-CLAVE.MJS — Crear una cuenta sin decirle a nadie la contraseña
   ------------------------------------------------------------
   Se corre así, en la carpeta del proyecto:

       node hash-clave.mjs

   Pregunta de qué cuenta se trata —un SELLO, que es quien vende, o el
   OPERADOR, que administra el servicio (§4.12)—, después el nombre, el
   usuario y la contraseña (dos veces), y escupe el SQL listo para pegar
   en el editor de Neon.

   Las dos van juntas en un archivo y no en dos porque lo delicado es lo
   mismo en las dos: que la contraseña se tipee acá y no salga de acá. Lo
   único que cambia es en qué tabla entra la huella.

   ------------------------------------------------------------
   Por qué existe este archivo en vez de que alguien calcule la huella
   por vos
   ------------------------------------------------------------
   Porque para calcularla hay que TIPEAR la contraseña, y la contraseña
   de un sello no puede pasar por las manos de nadie más: ni por un chat,
   ni por un correo, ni por el historial de comandos de una terminal.

   Así que el reparto es este. La contraseña se elige y se tipea acá, en
   esta máquina. Lo único que sale de acá es la huella, que no sirve para
   entrar (ver servidor/clave.mjs). Eso es lo que se pega en la base.

   Es la misma división que ya tiene .env: el archivo guarda la
   credencial, el repositorio guarda el hueco donde va.

   ------------------------------------------------------------
   Lo que este archivo NO hace
   ------------------------------------------------------------
   No se conecta a la base y no escribe nada. Podría —la cadena está en
   .env, ahí al lado— y a propósito no lo hace: crear una cuenta es de
   las cosas que conviene hacer mirando, con el SQL a la vista, y no
   confiando en que un script hizo lo que dijo.
   ============================================================ */

import { createInterface } from 'node:readline';
import { hashear } from './servidor/clave.mjs';

/* La contraseña se lee SIN mostrarla. No es paranoia de película: la
   pantalla de quien monta la caja se ve desde el otro lado de la mesa.

   Node no trae nada para esto, así que hay que ponerse en "modo crudo"
   y leer tecla por tecla. En modo crudo el terminal deja de encargarse
   de todo —el eco, el borrar, hasta el Ctrl+C—, y esas tres cosas hay
   que manejarlas a mano acá abajo. */
function preguntarOculto(texto) {
  return new Promise((resolver, rechazar) => {
    if (!process.stdin.isTTY) {
      rechazar(new Error(
        'Esto necesita una terminal de verdad para poder ocultar lo que escribís.\n' +
        'Corrélo directamente en PowerShell, no a través de otro programa.'
      ));
      return;
    }

    process.stdout.write(texto);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    let clave = '';

    const alTeclear = (tecla) => {
      switch (tecla) {
        case '\r':
        case '\n':
        case '\u0004':                    // Ctrl+D
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.removeListener('data', alTeclear);
          process.stdout.write('\n');
          resolver(clave);
          break;

        // En modo crudo el terminal ya no atiende el Ctrl+C, así que si
        // no lo hacemos nosotros no habría forma de salir.
        case '\u0003':
          process.stdout.write('\n');
          process.exit(1);
          break;

        case '\u007f':                    // Backspace
        case '\b':
          if (clave.length > 0) {
            clave = clave.slice(0, -1);
            // Retroceder, pisar con un espacio, retroceder otra vez.
            process.stdout.write('\b \b');
          }
          break;

        default:
          /* Las flechas, F1 y compañía llegan como secuencias que
             empiezan con Escape (\u001b). Sin este filtro terminarían
             adentro de la contraseña, y quien la tipeó no tendría forma
             de saberlo: en pantalla se ven asteriscos igual. */
          if (tecla.startsWith('\u001b')) break;
          for (const caracter of tecla) {
            if (caracter < ' ') continue;   // cualquier otro control
            clave += caracter;
            process.stdout.write('*');
          }
      }
    };

    process.stdin.on('data', alTeclear);
  });
}

function preguntar(texto) {
  const lectura = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolver) => {
    lectura.question(texto, (respuesta) => {
      lectura.close();
      resolver(respuesta.trim());
    });
  });
}

// Escapa una comilla simple para poder meter el texto en el SQL. Es la
// unica regla de escape de Postgres para cadenas: duplicarla.
const comillar = (texto) => `'${String(texto).replaceAll("'", "''")}'`;

async function principal() {
  console.log('\nCrear una cuenta — SINCRONIZACION.md §4.7 y §4.12\n');
  console.log('  1  Un SELLO: la cuenta con la que se entra a una caja.');
  console.log('  2  El OPERADOR: quien administra el servicio y ve todos los sellos.\n');

  const cual = await preguntar('¿Cuál de las dos? (1/2)               : ');
  if (cual !== '1' && cual !== '2') {
    return console.log('\nHay que elegir 1 o 2. Nada que hacer.');
  }
  const esOperador = cual === '2';

  /* El aviso va acá y no al final, porque al final ya está creada. §4.12
     dice que esta capacidad hay que tratarla con cuidado, y la primera
     forma de hacerlo es que quien la crea sepa qué está creando. */
  if (esOperador) {
    console.log('\n  Un operador puede entrar a CUALQUIER sello y ver todo: sus');
    console.log('  eventos, sus ventas, sus montos. Cada vez que entra a uno queda');
    console.log('  registrado, y los sellos tienen que saber que esto existe (§4.12).\n');
  }

  const queEs = esOperador ? 'del operador' : 'del sello';
  const nombre = await preguntar(`Nombre ${queEs} (como se lee)`.padEnd(38) + ': ');
  if (!nombre) return console.log('\nSin nombre no hay cuenta. Nada que hacer.');

  const usuario = await preguntar('Usuario con el que va a iniciar sesión: ');
  if (!usuario) return console.log('\nSin usuario no hay cuenta. Nada que hacer.');
  if (/\s/.test(usuario)) {
    return console.log('\nEl usuario no puede llevar espacios: se tipea a mano en un evento.');
  }

  console.log('');
  const clave = await preguntarOculto('Contraseña                            : ');

  /* Ocho es poco y no es un descuido: la cuenta la comparte un
     colectivo y se tipea en un notebook a las once de la noche. La
     defensa fuerte de esta app no es una regla de complejidad que
     termina en una contraseña anotada en un papel pegado a la pantalla:
     es que no hay registro público, que scrypt es lento y que el token
     de dispositivo hace que esto se tipee una sola vez por equipo. */
  if (clave.length < 8) {
    return console.log('\nMuy corta. Ocho caracteres como mínimo.');
  }

  const otraVez = await preguntarOculto('Otra vez, para confirmar              : ');
  if (clave !== otraVez) {
    // Vale el paso extra: un error de tipeo acá crea una cuenta a la que
    // no puede entrar nadie, y el error recién aparece semanas después.
    return console.log('\nNo coinciden. Volvé a correrlo.');
  }

  process.stdout.write('\nCalculando la huella (tarda a propósito)… ');
  const huella = await hashear(clave);
  console.log('listo.\n');

  const tabla = esOperador ? 'operador' : 'sello';
  const archivo = esOperador
    ? 'sql/05-operador.sql'
    : 'sql/01-cuentas-y-operaciones.sql';

  console.log('Pegá ESTO en el editor SQL de Neon, después de correr');
  console.log(`${archivo}:\n`);
  console.log(`insert into ${tabla} (nombre, usuario, clave_hash) values (`);
  console.log(`  ${comillar(nombre)},`);
  console.log(`  ${comillar(usuario)},`);
  console.log(`  ${comillar(huella)}`);
  console.log(`);\n`);

  console.log('La contraseña no está en ninguna parte de lo de arriba, y no quedó');
  console.log('escrita en ningún archivo. La huella tampoco es para andar pegándola');
  console.log('por ahí, pero si se filtra no sirve para entrar.\n');
}

principal().catch((err) => {
  console.error('\n' + err.message + '\n');
  process.exit(1);
});
