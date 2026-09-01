/* ============================================================
   VISTA-LOGIN.JS — La puerta: sin cuenta no se entra
   ------------------------------------------------------------
   Lo primero que ve un equipo que nunca inició sesión, y lo único que
   ve: sin cuenta no se carga catálogo, no se abre un evento y no se
   vende (SINCRONIZACION.md §4.9).

   ------------------------------------------------------------
   Por qué una pantalla entera y no un cartel arriba
   ------------------------------------------------------------
   Porque un cartel se ignora, y lo que quedaría detrás es una app a
   medias: pantallas cobrando de verdad sobre un catálogo que no
   pertenece a nadie. Con varios sellos, todo equipo que existe
   pertenece a alguno; un modo local suelto crearía equipos invisibles
   —ventas reales que nadie administra y que no aparecen en ningún
   panel—, que es justo lo que este proyecto vino a resolver.

   ------------------------------------------------------------
   ESTA PANTALLA SE VE UNA VEZ EN LA VIDA DEL EQUIPO
   ------------------------------------------------------------
   Y esa frase es la mitad del diseño. El token no vence (§4.8, §4.10),
   así que después de entrar una vez este archivo no se monta nunca
   más: sin señal, con el servidor caído, a las tres de la mañana en
   una tocata, la app arranca derecho a la caja.

   El riesgo que queda es el de la PRIMERA vez, y no tiene arreglo en
   el código: el token lo emite el servidor, así que un equipo nuevo
   sin internet no arranca. Lo que sí se puede es decirlo con todas las
   letras cuando pasa, en vez de dejar a alguien de pie en la puerta de
   un galpón revisando una contraseña que estaba bien — de eso ya se
   encarga sesion.entrar, que distingue el fallo de red del rechazo.
   ============================================================ */

import { el } from './ui.js';
import * as sesion from './sesion.js';

export function montarVistaLogin(contenedor, { alEntrar } = {}) {
  /* Guarda de re-entrada, como toda acción asincrónica de esta app. Acá
     tiene un motivo extra: los intentos de login están limitados del
     lado del servidor, así que dos clicks son dos intentos gastados. */
  let entrando = false;
  let error = null;

  /* Los campos se crean UNA vez y no se vuelven a dibujar. Repintar el
     formulario entero en cada cambio de estado le sacaría el foco al
     campo a alguien que está tipeando la contraseña. Lo único que se
     repinta es el error y la etiqueta del botón. */
  const usuario = el('input', {
    class: 'input', id: 'login-usuario', type: 'text', name: 'usuario',
    autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false',
  });

  const clave = el('input', {
    class: 'input', id: 'login-clave', type: 'password', name: 'clave',
    autocomplete: 'current-password',
  });

  const zonaError = el('div', {});
  const boton = el('button', { type: 'submit', class: 'btn btn-primary', text: 'Entrar' });

  async function enviar(evento) {
    evento.preventDefault();
    if (entrando) return;

    entrando = true;
    error = null;
    pintar();

    const r = await sesion.entrar({ usuario: usuario.value.trim(), clave: clave.value });

    entrando = false;
    if (!r.ok) {
      error = r.mensaje;
      pintar();
      /* La contraseña se borra y el foco vuelve ahí. Reintentar es
         tipearla de nuevo, no corregirle una letra a la de antes: casi
         siempre el error es un dedo, y dejarla puesta hace que el
         segundo intento repita el mismo. El usuario se conserva. */
      clave.value = '';
      clave.focus();
      return;
    }

    pintar();
    alEntrar?.();
  }

  /* Es un <form> de verdad, no un div con un botón: así Enter envía sin
     escribir una línea, y el navegador (o el gestor de contraseñas)
     reconoce el par usuario/contraseña y ofrece guardarlo. */
  contenedor.replaceChildren(
    el('form', { class: 'tarjeta login', onsubmit: enviar }, [
      el('h2', { class: 'form-titulo', text: 'Entrar con la cuenta del sello' }),

      /* Lo único que se explica, porque es estado y no instrucciones:
         este equipo todavía no tiene cuenta. Lo demás —que la
         contraseña se tipea una sola vez— es lo que hace que valga la
         pena tipearla en la caja de un evento, así que se dice acá y no
         en la documentación. */
      el('p', { class: 'ayuda', text: 'Este equipo todavía no está en ninguna cuenta. La contraseña se tipea una vez: después entra solo, con o sin señal.' }),

      el('div', { class: 'form-fila' }, [
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'login-usuario', text: 'Usuario' }), usuario,
        ]),
        el('div', { class: 'campo campo-crece' }, [
          el('label', { for: 'login-clave', text: 'Contraseña' }), clave,
        ]),
      ]),

      zonaError,
      el('div', { class: 'form-acciones' }, [boton]),
    ]),
  );

  function pintar() {
    boton.textContent = entrando ? 'Entrando…' : 'Entrar';
    boton.disabled = entrando;
    usuario.disabled = entrando;
    clave.disabled = entrando;

    zonaError.replaceChildren(
      ...(error ? [el('p', { class: 'aviso-error', role: 'alert', text: error })] : []),
    );
  }

  /* El router llama a refrescar() al mostrar la pantalla. Acá no hay
     nada que leer de la base: lo único que hace falta es el foco en el
     primer campo, que en la única pantalla que se ve al arrancar es
     esperable. */
  async function refrescar() {
    pintar();
    usuario.focus();
  }

  return { refrescar };
}
