/**
 * App de escritorio de Kustodia: una ventana propia sobre el mismo servidor que usan la web y el celular.
 * La página se trata como contenido remoto: sin Node, aislada y sin acceso al equipo más allá de los permisos concedidos.
 */
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog, screen, session, shell } = require('electron');
const { crearMenu } = require('./menu.cjs');
const { resolverServidor, esDeKustodia, decidirDestino, permisoConcedido } = require('./navegacion.cjs');
const { MINIMO, medidasValidas, leerMedidas, guardarMedidas } = require('./ventana.cjs');

const SIN_CONEXION = path.join(__dirname, 'sin-conexion.html');
const CARGA_CANCELADA = -3; // ERR_ABORTED: la página cambió de destino, no es una falla

let servidor;
let ventana = null;
let ultimaDireccion;

function irA(ruta) {
  const destino = ruta ? servidor + ruta : ultimaDireccion;
  // Las fallas de carga se atienden en 'did-fail-load'
  if (ventana) ventana.loadURL(destino).catch(() => {});
  else abrirVentana(destino);
}

function configurarPermisos() {
  const s = session.defaultSession;
  s.setPermissionRequestHandler((_contenido, permiso, responder, detalles) =>
    responder(permisoConcedido(permiso, detalles.requestingUrl, servidor))
  );
  s.setPermissionCheckHandler((_contenido, permiso, origen) => permisoConcedido(permiso, origen, servidor));
}

function vigilarNavegacion(contenido) {
  const filtrar = (evento, url) => {
    const destino = decidirDestino(url, servidor);
    if (destino === 'ventana') return;
    evento.preventDefault();
    if (destino === 'navegador') shell.openExternal(url);
  };
  contenido.on('will-navigate', filtrar);
  contenido.on('will-redirect', filtrar);
  contenido.setWindowOpenHandler(({ url }) => {
    if (decidirDestino(url, servidor) !== 'bloquear') shell.openExternal(url);
    return { action: 'deny' };
  });
  const recordar = (_evento, url) => {
    if (esDeKustodia(url, servidor)) ultimaDireccion = url;
  };
  contenido.on('did-navigate', recordar);
  contenido.on('did-navigate-in-page', recordar);
  contenido.on('did-fail-load', (_evento, codigo, _descripcion, url, esPrincipal) => {
    if (!esPrincipal || codigo === CARGA_CANCELADA || url.startsWith('file:')) return;
    ventana?.loadFile(SIN_CONEXION, { query: { volver: ultimaDireccion } });
  });
}

function abrirVentana(direccion) {
  const archivo = path.join(app.getPath('userData'), 'ventana.json');
  const guardadas = leerMedidas(archivo);
  ventana = new BrowserWindow({
    ...medidasValidas(guardadas, screen.getAllDisplays().map((d) => d.workArea)),
    minWidth: MINIMO.width,
    minHeight: MINIMO.height,
    title: 'Kustodia',
    backgroundColor: '#f8fafc',
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: true },
  });
  if (guardadas?.maximizada) ventana.maximize();
  ventana.once('ready-to-show', () => ventana?.show());
  ventana.on('close', () => guardarMedidas(archivo, { ...ventana.getNormalBounds(), maximizada: ventana.isMaximized() }));
  ventana.on('closed', () => (ventana = null));
  vigilarNavegacion(ventana.webContents);
  irA(direccion.slice(servidor.length));
}

function enfocar() {
  if (!ventana) return irA();
  if (ventana.isMinimized()) ventana.restore();
  ventana.focus();
}

function iniciar() {
  try {
    servidor = resolverServidor(process.env.KUSTODIA_URL);
  } catch (error) {
    dialog.showErrorBox('Kustodia', error.message);
    return app.exit(1);
  }
  ultimaDireccion = `${servidor}/panel`;
  configurarPermisos();
  Menu.setApplicationMenu(crearMenu({ irA, ventana: () => ventana, esMac: process.platform === 'darwin' }));
  abrirVentana(ultimaDireccion);
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', enfocar);
  app.on('activate', enfocar);
  app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
  app.whenReady().then(iniciar);
} else {
  app.quit();
}
