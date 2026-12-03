/* HASH-CLAVE.MJS — crear la cuenta de un sello o del operador.

       node hash-clave.mjs

   Pide el nombre, el usuario y la contraseña (oculta, en una terminal de
   verdad) y escupe el insert para pegar en el editor de Neon. La
   contraseña no sale de esta máquina: lo que se guarda es su huella. No se
   conecta a la base a propósito: crear una cuenta se hace mirando. */

import { createInterface } from 'node:readline';
import { hashear } from './servidor/clave.mjs';

function preguntarOculto(texto) {
  return new Promise((resolver, rechazar) => {
    if (!process.stdin.isTTY) {
      rechazar(new Error(
        'Esto necesita una terminal de verdad para poder ocultar lo que escribes.\n' +
        'Córrelo directamente en PowerShell, no a través de otro programa.'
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
        case '\u0004':
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.removeListener('data', alTeclear);
          process.stdout.write('\n');
          resolver(clave);
          break;

        case '\u0003':
          process.stdout.write('\n');
          process.exit(1);
          break;

        case '\u007f':
        case '\b':
          if (clave.length > 0) {
            clave = clave.slice(0, -1);
            process.stdout.write('\b \b');
          }
          break;

        default:
          if (tecla.startsWith('\u001b')) break;
          for (const caracter of tecla) {
            if (caracter < ' ') continue;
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

const comillar = (texto) => `'${String(texto).replaceAll("'", "''")}'`;

async function principal() {
  console.log('\nCrear una cuenta\n');
  console.log('  1  Un SELLO: la cuenta con la que se entra a una caja.');
  console.log('  2  El OPERADOR: quien administra el servicio y ve todos los sellos.\n');

  const cual = await preguntar('¿Cuál de las dos? (1/2)               : ');
  if (cual !== '1' && cual !== '2') {
    return console.log('\nHay que elegir 1 o 2. Nada que hacer.');
  }
  const esOperador = cual === '2';

  if (esOperador) {
    console.log('\n  Un operador puede entrar a CUALQUIER sello y ver todo: sus');
    console.log('  eventos, sus ventas, sus montos. Cada vez que entra a uno queda');
    console.log('  registrado, y los sellos tienen que saber que esto existe.\n');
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

  if (clave.length < 8) {
    return console.log('\nMuy corta. Ocho caracteres como mínimo.');
  }

  const otraVez = await preguntarOculto('Otra vez, para confirmar              : ');
  if (clave !== otraVez) {
    return console.log('\nNo coinciden. Vuelve a correrlo.');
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
