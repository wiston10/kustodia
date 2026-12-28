const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { INICIAL, MINIMO, medidasValidas, leerMedidas, guardarMedidas } = require('../src/ventana.cjs');

const PANTALLA = [{ x: 0, y: 0, width: 1920, height: 1040 }];

test('conserva las medidas guardadas dentro de una pantalla', () => {
  assert.deepEqual(medidasValidas({ x: 50, y: 60, width: 900, height: 700, maximizada: true }, PANTALLA), { x: 50, y: 60, width: 900, height: 700 });
});

test('vuelve a las iniciales si no hay medidas o la pantalla ya no existe', () => {
  assert.equal(medidasValidas(null, PANTALLA), INICIAL);
  assert.equal(medidasValidas({ x: 0, y: 0, width: 'mucho', height: 5 }, PANTALLA), INICIAL);
  assert.equal(medidasValidas({ x: 3000, y: 0, width: 900, height: 700 }, PANTALLA), INICIAL);
});

test('nunca baja del tamaño mínimo', () => {
  assert.deepEqual(medidasValidas({ x: 0, y: 0, width: 10, height: 10 }, PANTALLA), { x: 0, y: 0, ...MINIMO });
});

test('lee lo que guardó y tolera un archivo dañado', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kustodia-'));
  const archivo = path.join(dir, 'ventana.json');
  assert.equal(leerMedidas(archivo), null);
  guardarMedidas(archivo, { x: 1 });
  assert.deepEqual(leerMedidas(archivo), { x: 1 });
  fs.writeFileSync(archivo, '{roto');
  assert.equal(leerMedidas(archivo), null);
  fs.rmSync(dir, { recursive: true });
});
