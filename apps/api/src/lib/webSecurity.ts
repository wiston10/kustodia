/**
 * Política de contenido de la web (React). La misma va en apps/web/nginx.conf: si cambias una, cambia la otra.
 * - 'wasm-unsafe-eval': el lector de códigos (zxing) y el de carnets (tesseract) compilan WebAssembly.
 * - blob: en workers e imágenes: fotos tomadas con la cámara y el lector de carnets.
 * - style-src 'unsafe-inline': React escribe atributos style (barras de progreso, color de la marca).
 * El token de sesión vive en localStorage: esta política es la defensa principal contra scripts inyectados.
 */
export const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
