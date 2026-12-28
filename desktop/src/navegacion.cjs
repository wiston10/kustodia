/** Reglas de navegación de la app de escritorio. Sin Electron, para poder probarlas solas. */

const SERVIDOR_OFICIAL = 'https://kustodia.dunamis.host';

/** Páginas de pago a las que la web redirige; se abren en la misma ventana para poder volver a Kustodia. */
const PASARELAS = new Set(['checkout.wompi.co', 'checkout.stripe.com', 'billing.stripe.com']);

const PERMISOS = new Set(['media', 'geolocation', 'notifications', 'fullscreen', 'clipboard-sanitized-write']);

function leerUrl(texto) {
  return URL.canParse(texto) ? new URL(texto) : null;
}

/** Dirección de Kustodia: la oficial, o la de KUSTODIA_URL si es https (o http en el propio equipo). */
function resolverServidor(valor) {
  if (!valor) return SERVIDOR_OFICIAL;
  const url = leerUrl(valor);
  const esLocal = url?.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url?.protocol !== 'https:' && !esLocal) {
    throw new Error(`KUSTODIA_URL debe empezar por https:// (o http://localhost). Se recibió: ${valor}`);
  }
  return url.origin;
}

const esDeKustodia = (destino, servidor) => leerUrl(destino)?.origin === servidor;

/** Qué hacer con un enlace: 'ventana' (dentro de la app), 'navegador' (el del sistema) o 'bloquear'. */
function decidirDestino(destino, servidor) {
  const url = leerUrl(destino);
  if (!url) return 'bloquear';
  if (url.origin === servidor) return 'ventana';
  if (url.protocol === 'https:' && PASARELAS.has(url.hostname)) return 'ventana';
  return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) ? 'navegador' : 'bloquear';
}

/** Solo Kustodia puede usar la cámara y los demás permisos; una pasarela de pago no. */
const permisoConcedido = (permiso, origen, servidor) => PERMISOS.has(permiso) && esDeKustodia(origen, servidor);

module.exports = { SERVIDOR_OFICIAL, resolverServidor, esDeKustodia, decidirDestino, permisoConcedido };
