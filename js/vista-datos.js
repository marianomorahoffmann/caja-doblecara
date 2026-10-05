/* VISTA-DATOS.JS — el panel de Configuración: el diagnóstico de este
   equipo, la cuenta y cerrar sesión.

   No vive en el router: sus datos se cargan cada vez que se abre el panel,
   porque el espacio libre y el estado del servidor cambian solos. */

import { el, hace } from './ui.js';
import * as diagnostico from './diagnostico.js';
import * as sesion from './sesion.js';
import * as sincronizar from './sincronizar.js';

export function montarVistaDatos(contenedor, { registrarServiceWorker } = {}) {
  let cuenta = null;
  let checks = null;
  let error = null;
  let saliendo = false;

  async function refrescar() {
    cuenta = await sesion.actual();
    pintar();
    await diagnosticar();
  }

  async function diagnosticar() {
    checks = await diagnostico.correr({
      registrarServiceWorker,
      alAvanzar: (parcial) => { checks = parcial; pintar(); },
    });
    pintar();
    return checks;
  }

  sincronizar.alCambiar(() => pintar());

  function pintar() {
    contenedor.replaceChildren(...[
      el('div', { class: 'seccion-encabezado' }, [el('h2', { text: 'Configuración' })]),
      bloqueCuenta(),
      diagnostico.bloque(checks),
    ].filter(Boolean));
  }

  function bloqueCuenta() {
    if (!cuenta) return null;
    const s = sincronizar.verEstado();
    const estadoTexto = s.error
      ?? (s.pendientes > 0
        ? `${s.pendientes} cambio${s.pendientes === 1 ? '' : 's'} sin subir. Suben solos cuando haya señal.`
        : s.ultimaVez ? `Al día (${hace(s.ultimaVez)}).` : 'Sincronizando…');

    return el('div', { class: 'tarjeta bloque' }, [
      el('h3', { class: 'form-titulo', text: 'Cuenta' }),
      el('div', { class: 'linea-calculo' }, [
        el('span', { text: cuenta.sello?.nombre ?? 'Sin nombre' }),
      ]),
      el('p', { class: s.error ? 'aviso-error' : 'ayuda', text: estadoTexto }),
      error ? el('p', { class: 'aviso-error', role: 'alert', text: error }) : null,
      el('div', { class: 'form-acciones' }, [
        el('button', {
          class: 'btn', text: saliendo ? 'Cerrando…' : 'Cerrar sesión en este equipo',
          disabled: saliendo || null,
          onclick: salir,
        }),
      ]),
    ].filter(Boolean));
  }

  async function salir() {
    if (saliendo) return;
    const s = sincronizar.verEstado();
    const perderPendientes = s.sesionInvalida && s.pendientes > 0;
    const pregunta = perderPendientes
      ? `La sesión de este equipo ya no vale y tiene ${s.pendientes} cambio${s.pendientes === 1 ? '' : 's'} que no van a poder subir: se pierden. ¿Cerrar sesión igual?`
      : 'Se borra la copia de la cuenta de este equipo. Para volver a entrar hacen falta la contraseña y señal. ¿Cerrar sesión?';
    if (!window.confirm(pregunta)) return;
    saliendo = true;
    error = null;
    pintar();
    try {
      await sesion.salir({ perderPendientes });
    } catch (err) {
      error = err.message;
    } finally {
      saliendo = false;
      pintar();
    }
  }

  return { refrescar, diagnosticar };
}
