/**
 * Mide los cuatro componentes de Kustodia y escribe docs/proyecto/metricas.json.
 *   npm run coverage                                  (en la raíz; opcional, agrega la cobertura)
 *   npm install --prefix calidad && npm run metricas --prefix calidad
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SALIDA = path.join(RAIZ, 'docs/proyecto/metricas.json');
const COMPONENTES = { api: 'apps/api', web: 'apps/web', compartido: 'packages/shared', escritorio: 'desktop' };
const LIMITE_RECOMENDADO = 10;
const LIMITE_ALTO = 20;

const eslint = new ESLint({
  cwd: RAIZ,
  overrideConfigFile: true,
  allowInlineConfig: false,
  overrideConfig: [
    {
      files: ['**/*.{ts,tsx,js,cjs}'],
      languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { ts: tseslint.plugin },
      // Con límite 0, ESLint informa el valor de cada función
      rules: {
        complexity: ['warn', 0],
        'max-lines-per-function': ['warn', { max: 0 }],
        'ts/no-explicit-any': 'warn',
        'no-empty': 'warn',
      },
    },
  ],
});

const redondear = (n) => Math.round(n * 100) / 100;
const promedio = (valores) => redondear(valores.reduce((a, b) => a + b, 0) / valores.length);

/** Valor numérico que ESLint pone en el mensaje, p. ej. "has a complexity of 12". */
const valor = (mensaje, patron) => Number(patron.exec(mensaje)[1]);

async function analizarCodigo(carpeta) {
  const archivos = await eslint.lintFiles([`${carpeta}/src`]);
  const avisos = archivos.flatMap((a) =>
    a.messages.map((m) => ({ regla: m.ruleId, mensaje: m.message, donde: `${path.relative(RAIZ, a.filePath)}:${m.line}` }))
  );
  const de = (regla) => avisos.filter((a) => a.regla === regla);
  const complejidad = de('complexity')
    .map((a) => ({ valor: valor(a.mensaje, /complexity of (\d+)/), donde: a.donde }))
    .sort((a, b) => b.valor - a.valor);
  const lineas = archivos.reduce((total, a) => total + readFileSync(a.filePath, 'utf8').split('\n').length - 1, 0);
  return {
    archivos: archivos.length,
    lineas,
    funciones: complejidad.length,
    lineasPorFuncion: promedio(de('max-lines-per-function').map((a) => valor(a.mensaje, /lines \((\d+)\)/))),
    complejidadMedia: promedio(complejidad.map((c) => c.valor)),
    funcionesSobre10: complejidad.filter((c) => c.valor > LIMITE_RECOMENDADO).length,
    funcionesSobre20: complejidad.filter((c) => c.valor > LIMITE_ALTO).length,
    masComplejas: complejidad.slice(0, 5),
    usosDeAny: de('ts/no-explicit-any').length,
    bloquesVacios: de('no-empty').length,
  };
}

function medirDuplicacion(carpeta) {
  const temporal = mkdtempSync(path.join(tmpdir(), 'kustodia-jscpd-'));
  const jscpd = path.join(RAIZ, 'calidad/node_modules/jscpd/bin/jscpd');
  execFileSync(process.execPath, [jscpd, path.join(RAIZ, carpeta, 'src'), '--silent', '--reporters', 'json', '--max-lines', '20000', '--max-size', '2mb', '--output', temporal]);
  const { total } = JSON.parse(readFileSync(path.join(temporal, 'jscpd-report.json'), 'utf8')).statistics;
  rmSync(temporal, { recursive: true });
  return { clones: total.clones, porcentaje: redondear(total.percentage) };
}

function leerCobertura(carpeta) {
  const resumen = path.join(RAIZ, carpeta, 'coverage/coverage-summary.json');
  if (!existsSync(resumen)) return null;
  const { lines, branches, functions } = JSON.parse(readFileSync(resumen, 'utf8')).total;
  return { lineas: lines.pct, ramas: branches.pct, funciones: functions.pct };
}

const resultado = {};
for (const [nombre, carpeta] of Object.entries(COMPONENTES)) {
  resultado[nombre] = { ...(await analizarCodigo(carpeta)), duplicacion: medirDuplicacion(carpeta), cobertura: leerCobertura(carpeta) };
}
writeFileSync(SALIDA, JSON.stringify(resultado, null, 2) + '\n');
console.log(`Métricas escritas en ${path.relative(RAIZ, SALIDA)}`);
