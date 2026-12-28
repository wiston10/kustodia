const { Menu } = require('electron');

const SECCIONES = [
  ['Panel', '/panel', 'CmdOrCtrl+1'],
  ['Escanear', '/escanear', 'CmdOrCtrl+2'],
  ['Préstamos', '/prestamos', 'CmdOrCtrl+3'],
  ['Activos', '/activos', 'CmdOrCtrl+4'],
  ['Personas', '/personas', 'CmdOrCtrl+5'],
];

/** Menú de la app en español. `irA` abre una ruta de Kustodia; `ventana` devuelve la ventana actual. */
function crearMenu({ irA, ventana, esMac }) {
  const historial = () => ventana()?.webContents.navigationHistory;
  return Menu.buildFromTemplate([
    ...(esMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'Archivo',
      submenu: [
        { label: 'Imprimir…', accelerator: 'CmdOrCtrl+P', click: () => ventana()?.webContents.print() },
        { type: 'separator' },
        esMac ? { role: 'close', label: 'Cerrar ventana' } : { role: 'quit', label: 'Salir' },
      ],
    },
    {
      label: 'Edición',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
    },
    {
      label: 'Ir a',
      submenu: [
        ...SECCIONES.map(([label, ruta, accelerator]) => ({ label, accelerator, click: () => irA(ruta) })),
        { type: 'separator' },
        { label: 'Atrás', accelerator: 'Alt+Left', click: () => historial()?.goBack() },
        { label: 'Adelante', accelerator: 'Alt+Right', click: () => historial()?.goForward() },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        { label: 'Recargar', accelerator: 'CmdOrCtrl+R', click: () => irA() },
        { type: 'separator' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { role: 'resetZoom', label: 'Tamaño normal' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
      ],
    },
  ]);
}

module.exports = { SECCIONES, crearMenu };
