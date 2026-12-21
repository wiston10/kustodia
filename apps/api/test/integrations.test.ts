import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkUrl, guardedLookup, isPublicIp, safePost } from '../src/lib/safeRequest';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let token: string;
let orgId: string;

// Servidor del cliente que recibe los webhooks
let received: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
let answer = 200;
const receiver = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => (received.push({ headers: req.headers, body }), res.writeHead(answer, answer === 302 ? { location: '/otra' } : {}).end()));
});
let url: string;

beforeAll(async () => {
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
  t = await setupTestApp(clock, { webhooksAllowPrivate: true });
  const o = await registerOrg(t, 'Integrada', 'empresa');
  token = o.token;
  orgId = o.org.id;
  await t.call('POST', '/borrowers', token, { code: '1', fullName: 'Ana' });
  await t.call('POST', '/assets', token, { name: 'Taladro', code: 'T1' });
});
afterAll(async () => {
  await t?.teardown();
  receiver.close();
});
beforeEach(() => ((received = []), (answer = 200)));

const newKey = async (scope: string, tk = token) => (await t.call('POST', '/api-keys', tk, { name: `Llave ${scope}`, scope })).body;

describe('llaves de API', () => {
  it('cada permiso llega hasta donde debe', async () => {
    const read = await newKey('lectura');
    const op = await newKey('operacion');
    const admin = await newKey('gestion');
    expect(read.key).toMatch(/^kst_/);
    expect((await t.call('GET', '/assets', read.key)).body.items[0].code).toBe('T1');
    expect((await t.call('POST', '/loans/checkout', read.key, { assetCode: 'T1', borrowerCode: '1' })).status).toBe(403);
    expect((await t.call('POST', '/loans/checkout', op.key, { assetCode: 'T1', borrowerCode: '1' })).status).toBe(201);
    expect((await t.call('POST', '/loans/return', op.key, { assetCode: 'T1' })).status).toBe(200);
    expect((await t.call('POST', '/assets', op.key, { name: 'X1' })).status).toBe(403);
    expect((await t.call('POST', '/assets', admin.key, { name: 'Por API', code: 'API1' })).status).toBe(201);
    // Ni la de gestión toca equipo, pagos, reglas, llaves o webhooks
    for (const [m, p] of [['GET', '/users'], ['POST', '/users'], ['GET', '/billing'], ['PATCH', '/organization'], ['GET', '/api-keys'], ['POST', '/webhooks'], ['GET', '/auth/me'], ['GET', '/audit']] as const) {
      expect([p, (await t.call(m, p, admin.key, m === 'GET' ? undefined : {})).status]).toEqual([p, 403]);
    }
    const audit = (await t.call('GET', '/audit', token)).body.items[0];
    expect(audit).toMatchObject({ actorKind: 'api', actorName: 'Llave gestion', action: 'POST /assets' });
  });

  it('la llave no se guarda ni se vuelve a mostrar, y se puede revocar', async () => {
    const k = await newKey('lectura');
    const list = await t.call('GET', '/api-keys', token);
    expect(JSON.stringify(list.body)).not.toContain(k.key);
    const dump = [...(await t.pool.query('SELECT * FROM api_keys')).rows, ...(await t.pool.query('SELECT * FROM audit_log')).rows];
    expect(JSON.stringify(dump)).not.toContain(k.key);
    const other = await registerOrg(t, 'Ajena', 'empresa');
    expect((await t.call('DELETE', `/api-keys/${k.id}`, other.token)).status).toBe(404);
    expect((await t.call('DELETE', `/api-keys/${k.id}`, token)).status).toBe(204);
    expect((await t.call('GET', '/assets', k.key)).status).toBe(401);
    expect((await t.call('GET', '/assets', 'kst_inventada')).status).toBe(401);
  });

  it('pierde fuerza con quien la creó y tiene límite por minuto', async () => {
    const u = (await t.call('POST', '/users', token, { email: 'adm@i.co', name: 'Admin', role: 'admin', password: 'Admin12345' })).body;
    const adm = (await t.call('POST', '/auth/login', undefined, { email: 'adm@i.co', password: 'Admin12345' })).body.token;
    const k = await newKey('gestion', adm);
    await t.call('PATCH', `/users/${u.id}`, token, { role: 'operador' });
    expect((await t.call('POST', '/assets', k.key, { name: 'No debe' })).status).toBe(403);
    expect((await t.call('GET', '/assets', k.key)).status).toBe(200);
    await t.call('PATCH', `/users/${u.id}`, token, { isActive: false });
    expect((await t.call('GET', '/assets', k.key)).status).toBe(401);

    const busy = await newKey('lectura');
    let last = 200;
    for (let i = 0; i < 121; i++) last = (await t.call('GET', '/sites', busy.key)).status;
    expect(last).toBe(429);
    clock.advanceHours(1);
    expect((await t.call('GET', '/sites', busy.key)).status).toBe(200);
  });
});

describe('documentación OpenAPI', () => {
  it('cada ruta descrita existe y acepta llaves', async () => {
    const doc = (await t.call('GET', '/openapi.json')).body;
    const k = await newKey('lectura');
    for (const [path, ops] of Object.entries<object>(doc.paths)) {
      for (const method of Object.keys(ops)) {
        const route = `/api/v1${path.replace(/\{(\w+)\}/g, ':$1')}`;
        expect([method, route, t.app.hasRoute({ method: method.toUpperCase() as 'GET', url: route })]).toEqual([method, route, true]);
      }
      const r = await t.call('GET', path.replace(/\{\w+\}/g, '00000000-0000-4000-8000-000000000000'), k.key);
      expect(r.body?.message ?? '').not.toContain('no está disponible con llaves');
    }
  });
});

describe('webhooks', () => {
  let hook: any;
  it('avisa lo suscrito, firmado, y no repite', async () => {
    hook = (await t.call('POST', '/webhooks', token, { url, events: ['prestamo.creado', 'prestamo.vencido'] })).body;
    expect((await t.call('GET', '/webhooks', token)).body.items[0].secret).toBeUndefined();
    await t.call('POST', '/assets', token, { name: 'No suscrito', code: 'NS' });
    const loan = (await t.call('POST', '/loans/checkout', token, { assetCode: 'T1', borrowerCode: '1' })).body;
    await t.app.jobs.run();
    await t.app.jobs.run();
    expect(received).toHaveLength(1);
    const { headers, body } = received[0];
    expect(JSON.parse(body)).toMatchObject({ evento: 'prestamo.creado', datos: { activo: { codigo: 'T1' }, persona: { nombre: 'Ana' }, prestamoId: loan.id } });
    const [, ts, v1] = String(headers['x-kustodia-signature']).match(/^t=(\d+),v1=(\w+)$/)!;
    expect(v1).toBe(createHmac('sha256', hook.secret).update(`${ts}.${body}`).digest('hex'));
  });

  it('avisa una sola vez que un préstamo venció', async () => {
    clock.advanceHours(24 * 40);
    await t.app.jobs.run();
    await t.app.jobs.run();
    expect(received.map((r) => JSON.parse(r.body).evento)).toEqual(['prestamo.vencido']);
  });

  it('reintenta con espera y entrega cuando el servidor vuelve; no sigue redirecciones', async () => {
    await t.call('POST', '/assets', token, { name: 'Otro', code: 'R1' });
    await t.call('POST', '/borrowers', token, { code: '2', fullName: 'Beto' });
    expect((await t.call('POST', '/loans/checkout', token, { assetCode: 'R1', borrowerCode: '2' })).status).toBe(201);
    answer = 302;
    await t.app.jobs.run();
    await t.app.jobs.run(); // el reintento todavía no toca
    expect(received).toHaveLength(1);
    const d = (await t.call('GET', `/webhooks/${hook.id}/deliveries`, token)).body.items.find((x: any) => x.event === 'prestamo.creado');
    expect(d).toMatchObject({ status: 'pendiente', attempts: 1, responseStatus: 302 });
    answer = 204;
    clock.advanceHours(1);
    await t.app.jobs.run();
    expect((await t.call('GET', `/webhooks/${hook.id}/deliveries`, token)).body.items.find((x: any) => x.event === 'prestamo.creado')).toMatchObject({ status: 'entregado', attempts: 2 });
  });

  it('se apaga solo si el servidor nunca responde', async () => {
    answer = 500;
    await t.pool.query(
      `INSERT INTO webhook_deliveries (endpoint_id, event, payload, attempts, next_at, created_at) SELECT $1, 'activo.creado', '{}', 7, $2, $2 FROM (SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5) g`,
      [hook.id, clock.now()]
    );
    await t.app.jobs.run();
    expect((await t.call('GET', '/webhooks', token)).body.items[0].isActive).toBe(false);
    expect((await t.call('PATCH', `/webhooks/${hook.id}`, token, { isActive: true })).body.isActive).toBe(true);
  });

  it('la prueba cuenta qué respondió, y otra organización no lo ve', async () => {
    expect((await t.call('POST', `/webhooks/${hook.id}/test`, token)).body).toMatchObject({ ok: true, status: 200 });
    const other = await registerOrg(t, 'Curiosa', 'empresa');
    expect((await t.call('POST', `/webhooks/${hook.id}/test`, other.token)).status).toBe(404);
    expect((await t.call('DELETE', `/webhooks/${hook.id}`, other.token)).status).toBe(404);
    expect(orgId).not.toBe(other.org.id);
    expect((await t.call('DELETE', `/webhooks/${hook.id}`, token)).status).toBe(204);
  });
});

describe('protección de la red interna', () => {
  it('reconoce direcciones privadas, también disfrazadas', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::'])
      expect([ip, isPublicIp(ip)]).toEqual([ip, false]);
    for (const ip of ['8.8.8.8', '2606:4700:4700::1111']) expect([ip, isPublicIp(ip)]).toEqual([ip, true]);
  });
  it('rechaza esas direcciones al guardar y al enviar', async () => {
    for (const u of ['http://ejemplo.com', 'https://127.0.0.1/x', 'https://2130706433/', 'https://0x7f.1/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://localhost', 'https://api:4000', 'https://a:b@ejemplo.com', 'ftp://ejemplo.com', 'nada'])
      expect([u, checkUrl(u, false)]).not.toEqual([u, null]);
    expect(checkUrl('https://ejemplo.com/hook', false)).toBeNull();
    await expect(safePost('https://127.0.0.1/', '{}', {}, { allowPrivate: false })).rejects.toThrow(/red privada/);
  });
  it('frena un dominio público que resuelve a una red privada', async () => {
    // Resolución simulada: la prueba no depende del DNS de la máquina donde corre
    const fake = (answer: string) =>
      guardedLookup(((_host: string, _opts: unknown, cb: (e: Error | null, a: { address: string; family: number }[]) => void) =>
        cb(null, [{ address: answer, family: answer.includes(':') ? 6 : 4 }])) as unknown as typeof import('node:dns').lookup);
    const run = (l: ReturnType<typeof guardedLookup>) =>
      new Promise<string>((resolve) => l('hook.ejemplo.com', {}, (err, address) => resolve(err ? err.message : String(address))));
    expect(await run(fake('127.0.0.1'))).toMatch(/red privada/);
    expect(await run(fake('::1'))).toMatch(/red privada/);
    expect(await run(fake('8.8.8.8'))).toBe('8.8.8.8');
  });
});
