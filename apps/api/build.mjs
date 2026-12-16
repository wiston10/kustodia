// Empaqueta la API en dist/. Las dependencias npm quedan externas; @kustodia/shared (TypeScript del monorepo) va dentro.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@kustodia/'));

await build({
  // Salida plana: dist/server.js, dist/migrate.js y dist/createSuperadmin.js (los usa el Dockerfile)
  entryPoints: { server: 'src/server.ts', migrate: 'src/db/migrate.ts', createSuperadmin: 'src/db/createSuperadmin.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: true,
  external,
});
console.log('API compilada en dist/');
