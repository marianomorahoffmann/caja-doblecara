/* ============================================================
   APP.JS — Punto de entrada
   ------------------------------------------------------------
   Etapa 1: registrar el service worker, correr el diagnostico y
   manejar el boton de instalar.
   ============================================================ */

/* ------------------------------------------------------------
   1. REGISTRO DEL SERVICE WORKER
   ------------------------------------------------------------
   El service worker solo se puede registrar desde un "origen seguro":
   https:// o localhost. Desde file:// (doble clic al archivo) el
   navegador lo bloquea, y la app funciona igual pero sin modo offline
   garantizado. Por eso todo esto va dentro de un if.
   ------------------------------------------------------------ */

async function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return { ok: false, motivo: 'Este navegador no soporta service workers.' };
  }

  try {
    const registro = await navigator.serviceWorker.register('sw.js');

    // navigator.serviceWorker.controller es null en la primerisima carga
    // (el SW se instalo pero todavia no controla esta pagina). En ese caso
    // esperamos a que tome control, para no reportar "no listo" en falso.
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
        // Red de seguridad: si en 3s no pasa nada, seguimos igual.
        setTimeout(resolve, 3000);
      });
    }

    return { ok: true, registro };
  } catch (err) {
    return { ok: false, motivo: err.message };
  }
}

/* ------------------------------------------------------------
   2. ALMACENAMIENTO PERSISTENTE
   ------------------------------------------------------------
   Por defecto el navegador puede borrar los datos de un sitio si
   necesita espacio ("best effort"). persist() le pide que los trate
   como permanentes.

   Chrome normalmente lo concede sin preguntar si la PWA esta
   instalada. Desde file:// la API ni siquiera existe.
   ------------------------------------------------------------ */

async function pedirPersistencia() {
  if (!navigator.storage?.persist) {
    return { ok: false, motivo: 'API no disponible en este contexto.' };
  }

  // Si ya fue concedido antes, no volvemos a pedirlo.
  const yaEsPersistente = await navigator.storage.persisted();
  if (yaEsPersistente) return { ok: true, yaEstaba: true };

  const concedido = await navigator.storage.persist();
  return { ok: concedido, motivo: concedido ? null : 'El navegador no lo concedió.' };
}

/* ------------------------------------------------------------
   3. DIAGNOSTICO
   ------------------------------------------------------------
   Cada chequeo devuelve { estado, titulo, detalle }.
   estado: 'ok' | 'warn' | 'error'
   ------------------------------------------------------------ */

async function correrDiagnostico() {
  const checks = [];

  // --- Origen ---
  const esFile = location.protocol === 'file:';
  const esSeguro = window.isSecureContext;

  if (esFile) {
    checks.push({
      estado: 'warn',
      titulo: 'Modo archivo local (file://)',
      detalle: 'Funciona, pero sin instalación ni garantía offline. Para el modo completo, publica la carpeta en una URL https y ábrela desde ahí.',
    });
  } else if (esSeguro) {
    checks.push({
      estado: 'ok',
      titulo: 'Origen seguro',
      detalle: location.origin,
    });
  } else {
    checks.push({
      estado: 'error',
      titulo: 'Origen no seguro',
      detalle: 'Se necesita https para que funcione el modo offline.',
    });
  }

  // --- Service worker / offline ---
  if (esFile) {
    checks.push({
      estado: 'warn',
      titulo: 'Modo offline no garantizado',
      detalle: 'Los service workers no funcionan desde file://.',
    });
  } else {
    const sw = await registrarServiceWorker();
    checks.push(sw.ok
      ? { estado: 'ok', titulo: 'Modo offline activo', detalle: 'Los archivos están copiados localmente. Puedes desconectar internet.' }
      : { estado: 'error', titulo: 'Modo offline no disponible', detalle: sw.motivo }
    );
  }

  // --- IndexedDB ---
  // Es donde van a vivir productos y ventas (Etapa 2).
  checks.push('indexedDB' in window
    ? { estado: 'ok', titulo: 'Base de datos local disponible', detalle: 'IndexedDB operativa.' }
    : { estado: 'error', titulo: 'Sin base de datos local', detalle: 'IndexedDB no disponible. Suele pasar en modo incógnito o al abrir desde file:// en Chrome.' }
  );

  // --- Persistencia ---
  const persistencia = await pedirPersistencia();
  checks.push(persistencia.ok
    ? { estado: 'ok', titulo: 'Datos protegidos contra borrado automático', detalle: persistencia.yaEstaba ? 'Permiso ya concedido anteriormente.' : 'Permiso concedido.' }
    : { estado: 'warn', titulo: 'Datos sin protección reforzada', detalle: `${persistencia.motivo} Los datos igual persisten, pero el navegador podría borrarlos si se queda sin espacio.` }
  );

  // --- Espacio disponible ---
  if (navigator.storage?.estimate) {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const usadoMB = (usage / 1024 / 1024).toFixed(1);
    const totalMB = (quota / 1024 / 1024).toFixed(0);

    // Una cuota sospechosamente chica suele delatar modo incógnito.
    const posibleIncognito = quota > 0 && quota < 150 * 1024 * 1024;

    checks.push(posibleIncognito
      ? { estado: 'warn', titulo: '¿Ventana de incógnito?', detalle: `Solo hay ${totalMB} MB disponibles. En incógnito los datos se borran al cerrar. Abre la app en una ventana normal.` }
      : { estado: 'ok', titulo: 'Espacio de almacenamiento', detalle: `${usadoMB} MB usados de ${totalMB} MB disponibles.` }
    );
  }

  // --- Escritura de archivos reales ---
  checks.push('showDirectoryPicker' in window
    ? { estado: 'ok', titulo: 'Puede escribir archivos en una carpeta', detalle: 'Se podrá mantener un ventas.json actualizado automáticamente (Etapa 6).' }
    : { estado: 'warn', titulo: 'Sin escritura directa a carpeta', detalle: 'Este navegador no soporta File System Access. Los respaldos irán a la carpeta Descargas.' }
  );

  return checks;
}

/* ------------------------------------------------------------
   4. RENDERIZADO
   ------------------------------------------------------------ */

const ICONOS = { ok: '✓', warn: '!', error: '✕', pending: '·' };

function pintarChecks(checks) {
  const lista = document.getElementById('checks');
  lista.innerHTML = '';   // limpia el contenido previo

  for (const check of checks) {
    const li = document.createElement('li');
    li.className = 'check';
    li.dataset.state = check.estado;   // el CSS lee esto para elegir el color

    // textContent en vez de innerHTML: evita que un texto con < o >
    // se interprete como HTML. Buena costumbre aunque aca el contenido
    // sea nuestro.
    const icono = document.createElement('span');
    icono.className = 'check-icon';
    icono.textContent = ICONOS[check.estado];

    const body = document.createElement('div');
    body.className = 'check-body';

    const titulo = document.createElement('div');
    titulo.className = 'check-title';
    titulo.textContent = check.titulo;

    const detalle = document.createElement('div');
    detalle.className = 'check-detail';
    detalle.textContent = check.detalle;

    body.append(titulo, detalle);
    li.append(icono, body);
    lista.append(li);
  }
}

function actualizarEstadoGlobal(checks) {
  const status = document.getElementById('status');
  const texto = document.getElementById('status-text');

  const hayError = checks.some((c) => c.estado === 'error');
  const hayWarn = checks.some((c) => c.estado === 'warn');

  if (hayError) {
    status.dataset.state = 'error';
    texto.textContent = 'Revisar diagnóstico';
  } else if (hayWarn) {
    status.dataset.state = 'warn';
    texto.textContent = 'Funcional con advertencias';
  } else {
    status.dataset.state = 'ok';
    texto.textContent = 'Listo para operar';
  }
}

/* ------------------------------------------------------------
   5. BOTON DE INSTALAR
   ------------------------------------------------------------
   Chrome dispara 'beforeinstallprompt' cuando considera que la app
   es instalable. Guardamos ese evento y lo usamos despues, cuando el
   usuario apriete nuestro boton. No se puede llamar prompt() sin una
   interaccion del usuario de por medio.
   ------------------------------------------------------------ */

let eventoInstalacion = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();          // evita el banner automatico de Chrome
  eventoInstalacion = e;
  document.getElementById('btn-install').hidden = false;
});

document.getElementById('btn-install').addEventListener('click', async () => {
  if (!eventoInstalacion) return;

  eventoInstalacion.prompt();
  await eventoInstalacion.userChoice;

  // El evento se puede usar una sola vez.
  eventoInstalacion = null;
  document.getElementById('btn-install').hidden = true;
});

/* ------------------------------------------------------------
   6. ARRANQUE
   ------------------------------------------------------------ */

async function iniciar() {
  const checks = await correrDiagnostico();
  pintarChecks(checks);
  actualizarEstadoGlobal(checks);
}

iniciar();
