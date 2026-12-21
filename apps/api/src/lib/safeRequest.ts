import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/**
 * POST a una dirección que escribió un cliente. Sin esto, un webhook podría apuntar a la base de datos,
 * a otro contenedor o a los metadatos del servidor (SSRF).
 */
const blocked = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(ip, bits, 'ipv4');
// De IPv6 solo se permite el rango público 2000::/3, menos los túneles que esconden una IPv4 y el de documentación.
const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
for (const [ip, bits] of [['2001::', 32], ['2002::', 16], ['2001:db8::', 32]] as const) blocked.addSubnet(ip, bits, 'ipv6');

export function isPublicIp(ip: string): boolean {
  if (net.isIPv4(ip)) return !blocked.check(ip, 'ipv4');
  return net.isIPv6(ip) && publicV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
}

const PRIVATE = 'La dirección apunta a una red privada.';

/**
 * La revisión va en la resolución que usa la conexión: así no se puede cambiar el DNS entre revisar y conectar.
 * `resolve` se puede cambiar en las pruebas para no depender del DNS de la máquina.
 */
export function guardedLookup(resolve: typeof dns.lookup = dns.lookup): net.LookupFunction {
  return (hostname, options, cb) => {
    resolve(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return cb(err, '', 4);
      if (!addresses.length || addresses.some((a) => !isPublicIp(a.address))) return cb(new Error(PRIVATE), '', 4);
      if ((options as { all?: boolean }).all) return (cb as any)(null, addresses);
      cb(null, addresses[0].address, addresses[0].family);
    });
  };
}
const lookup = guardedLookup();

export function checkUrl(raw: string, allowPrivate: boolean): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'La dirección no es válida.';
  }
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) return 'La dirección debe empezar por https://';
  if (url.username || url.password) return 'La dirección no puede llevar usuario ni clave.';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && (net.isIP(host) ? !isPublicIp(host) : host === 'localhost' || !host.includes('.'))) return PRIVATE;
  return null;
}

/** Devuelve el código HTTP. No sigue redirecciones ni lee la respuesta. */
export function safePost(raw: string, body: string, headers: Record<string, string>, opts: { allowPrivate: boolean; timeoutMs?: number }): Promise<number> {
  const problem = checkUrl(raw, opts.allowPrivate);
  if (problem) return Promise.reject(new Error(problem));
  const url = new URL(raw);
  const timeoutMs = opts.timeoutMs ?? 10_000;
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method: 'POST',
        headers: { ...headers, 'content-length': Buffer.byteLength(body) },
        agent: false,
        signal: AbortSignal.timeout(timeoutMs), // tope total, no solo de inactividad
        ...(opts.allowPrivate ? {} : { lookup }),
      },
      (res) => {
        resolve(res.statusCode ?? 0);
        res.destroy();
      }
    );
    req.on('error', (e) => reject(e.name === 'AbortError' || e.name === 'TimeoutError' ? new Error(`No respondió en ${timeoutMs / 1000} segundos.`) : e));
    req.end(body);
  });
}
