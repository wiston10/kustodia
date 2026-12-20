import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

/** Escribe en sw.js la lista de archivos compilados y una versión que cambia con ellos. */
function precache(): Plugin {
  return {
    name: 'kustodia-precache',
    apply: 'build',
    writeBundle(options, bundle) {
      const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => `/${f}`).sort();
      const file = path.join(options.dir!, 'sw.js');
      const source = readFileSync(file, 'utf8');
      const html = readFileSync(path.join(options.dir!, 'index.html'), 'utf8');
      const version = createHash('sha256').update(source + html + files.join()).digest('hex').slice(0, 12);
      const out = source.replace("const VERSION = 'dev';", `const VERSION = '${version}';`).replace('const PRECACHE = [];', `const PRECACHE = ${JSON.stringify(files)};`);
      if (!out.includes(version) || out.includes('PRECACHE = [];')) throw new Error('No se pudo escribir la lista de archivos en sw.js');
      writeFileSync(file, out);
    },
  };
}

/**
 * Archivos para leer el texto de los carnets (unos 6 MB por equipo). Se sirven desde la propia app en /ocr para no
 * depender de otro servidor, y no entran en la lista de precarga: se bajan la primera vez que se lee una foto.
 */
function ocrFiles(): Plugin {
  const require = createRequire(import.meta.url);
  const core = path.dirname(require.resolve('tesseract.js-core/package.json'));
  const files: Record<string, string> = {
    'worker.min.js': path.join(path.dirname(require.resolve('tesseract.js/package.json')), 'dist/worker.min.js'),
    'spa.traineddata.gz': path.join(path.dirname(require.resolve('@tesseract.js-data/spa/package.json')), '4.0.0_best_int/spa.traineddata.gz'),
    ...Object.fromEntries(['', '-simd', '-relaxedsimd'].map((v) => `tesseract-core${v}-lstm.wasm.js`).map((f) => [f, path.join(core, f)])),
  };
  return {
    name: 'kustodia-ocr',
    configureServer(server) {
      server.middlewares.use('/ocr', (req, res, next) => {
        const file = files[(req.url ?? '').split('?')[0].slice(1)];
        if (!file) return next();
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [name, file] of Object.entries(files)) this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: readFileSync(file) });
    },
  };
}

const proxy = { '/api': { target: process.env.API_DEV_URL || 'http://localhost:4000', changeOrigin: true } };

export default defineConfig({
  plugins: [react(), tailwindcss(), ocrFiles(), precache()],
  // En desarrollo (y en `vite preview`), /api se redirige a la API local
  server: { proxy },
  preview: { proxy },
  build: {
    target: 'es2020',
    rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom'], qr: ['qrcode'] } } },
  },
});
