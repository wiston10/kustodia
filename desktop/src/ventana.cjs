/** Recuerda el tamaño y la posición de la ventana entre sesiones. */
const fs = require('node:fs');

const INICIAL = { width: 1280, height: 800 };
const MINIMO = { width: 400, height: 560 };

const seCruzan = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** Medidas guardadas si siguen siendo válidas; si la pantalla donde estaba ya no existe, las iniciales. */
function medidasValidas(guardadas, pantallas) {
  const completas = guardadas && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(guardadas[k]));
  if (!completas || !pantallas.some((p) => seCruzan(guardadas, p))) return INICIAL;
  return {
    x: guardadas.x,
    y: guardadas.y,
    width: Math.max(guardadas.width, MINIMO.width),
    height: Math.max(guardadas.height, MINIMO.height),
  };
}

function leerMedidas(archivo) {
  try {
    return JSON.parse(fs.readFileSync(archivo, 'utf8'));
  } catch {
    return null; // primera vez, o archivo dañado: se usan las medidas iniciales
  }
}

const guardarMedidas = (archivo, medidas) => fs.writeFileSync(archivo, JSON.stringify(medidas));

module.exports = { INICIAL, MINIMO, medidasValidas, leerMedidas, guardarMedidas };
