// Compila la web con la dirección de la API, porque dentro de la app no comparten dominio.
import { execSync } from 'node:child_process';

const url = process.env.KUSTODIA_API_URL;
if (!url || !/^https:\/\/[^/]+$/.test(url) && !/^http:\/\/(localhost|10\.0\.2\.2|127\.0\.0\.1)(:\d+)?$/.test(url)) {
  console.error('Define KUSTODIA_API_URL con la dirección de la API, sin barra final. Ejemplo: KUSTODIA_API_URL=https://api.tuempresa.com');
  process.exit(1);
}
execSync('npm run build -w @kustodia/web', { cwd: '..', stdio: 'inherit', env: { ...process.env, VITE_API_URL: url } });
