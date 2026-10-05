/* VISTA-LOGIN.JS — la puerta: sin cuenta no se entra. Entrar necesita
   internet una sola vez; después el equipo arranca solo, sin señal. */

import { el } from './ui.js';
import * as sesion from './sesion.js';

export function montarVistaLogin(contenedor, { alEntrar } = {}) {
  let entrando = false;
  let error = null;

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

    if (!r.ok) {
      entrando = false;
      error = r.mensaje;
      pintar();
      clave.value = '';
      clave.focus();
      return;
    }

    boton.textContent = 'Trayendo la cuenta…';
    await alEntrar?.();
    entrando = false;
    clave.value = '';
    pintar();
  }

  contenedor.replaceChildren(
    el('form', { class: 'tarjeta login', onsubmit: enviar }, [
      el('h2', { class: 'form-titulo', text: 'Entrar con la cuenta del sello' }),

      el('p', { class: 'ayuda', text: 'La contraseña se tipea una vez: después este equipo entra solo, con o sin señal.' }),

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

  async function refrescar() {
    pintar();
    usuario.focus();
  }

  return { refrescar };
}
