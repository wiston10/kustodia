#!/usr/bin/env node
/**
 * Arma el paquete para un sitio Node.js de hosting compartido (Hostinger Business): un solo proceso que sirve
 * la API y la web en el mismo dominio. Uso, desde la raíz del repo:
 *   node scripts/hostinger-paquete.mjs        → deja todo en deploy/hostinger/
 *
 * Contenido: dist/ (API empaquetada), web/ (web compilada), migrations/ y un package.json solo con lo que se
 * instala en el servidor. Variables que necesita el sitio: ver la sección de Hostinger del README.
 */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'deploy', 'hostinger');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });

run('npm run build -w @kustodia/api');
// Sin VITE_API_URL: la web llama a /api en su mismo dominio
run('npm run build -w @kustodia/web');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(path.join(root, 'apps/api/dist'), path.join(out, 'dist'), { recursive: true });
cpSync(path.join(root, 'apps/web/dist'), path.join(out, 'web'), { recursive: true });
// El servidor de Hostinger (LiteSpeed) carga la app con require(); la API usa await de nivel superior (ESM),
// así que la entrada es un archivo CommonJS que la importa.
writeFileSync(path.join(out, 'dist', 'start.cjs'), "import('./server.js').catch((err) => {\n  console.error(err);\n  process.exit(1);\n});\n");
cpSync(path.join(root, 'db/migrations'), path.join(out, 'migrations'), { recursive: true });

const api = JSON.parse(readFileSync(path.join(root, 'apps/api/package.json'), 'utf8'));
const dependencies = Object.fromEntries(Object.entries(api.dependencies).filter(([name]) => !name.startsWith('@kustodia/')));
writeFileSync(
  path.join(out, 'package.json'),
  JSON.stringify(
    {
      name: 'kustodia',
      private: true,
      type: 'module',
      engines: { node: '>=20' },
      scripts: { start: 'node dist/start.cjs', migrate: 'node dist/migrate.js', superadmin: 'node dist/createSuperadmin.js' },
      dependencies,
    },
    null,
    2
  )
);
console.log(`Paquete listo en ${path.relative(root, out)}/`);
