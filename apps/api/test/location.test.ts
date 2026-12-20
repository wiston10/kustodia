import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let asset: string;
let locker: http.Server;
let lockerUrl: string;
let fail = false;
const orders: any[] = [];
const IN = { lat: 4.6097, lng: -74.0817 };
const OUT = { lat: 4.7, lng: -74.0817 };

beforeAll(async () => {
  locker = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d)).on('end', () => {
      orders.push({ ...JSON.parse(b), signed: Boolean(req.headers['x-kustodia-signature']) });
      res.writeHead(fail ? 503 : 200).end();
    });
  });
  await new Promise<void>((r) => locker.listen(0, '127.0.0.1', r));
  lockerUrl = `http://127.0.0.1:${(locker.address() as AddressInfo).port}/abrir`;
  t = await setupTestApp(clock, { webhooksAllowPrivate: true });
  owner = (await registerOrg(t)).token;
  asset = (await t.call('POST', '/assets', owner, { code: 'D1', name: 'Dron' })).body.id;
  await t.call('POST', '/borrowers', owner, { code: '1', fullName: 'Ana Pérez' });
});
afterAll(async () => {
  await t?.teardown();
  locker.close();
});

describe('ubicación', () => {
  it('avisa una sola vez al salir de zona, y el GPS impreciso no cuenta', async () => {
    await t.call('POST', '/zones', owner, { name: 'Sede', ...IN, radiusM: 300 });
    const made = (await t.call('POST', '/trackers', owner, { assetId: asset, kind: 'gps' })).body;
    const send = (b: object) => t.call('POST', '/trackers/ingest', made.token, b);
    const state = async () => (await t.call('GET', '/location/assets', owner)).body.items[0];
    await send({ ...IN, battery: 55 });
    expect((await state()).outsideSince).toBeNull();
    clock.advanceHours(1);
    await send({ ...OUT, accuracy: 50_000 });
    expect((await state()).outsideSince).toBeNull();
    clock.advanceHours(1);
    const left = clock.now();
    await send(OUT);
    clock.advanceHours(1);
    await send(OUT);
    await send({ ...IN, at: new Date(left.getTime() - 60_000).toISOString() }); // llegó tarde: no cambia nada
    expect((await state()).outsideSince).toBe(left.toISOString());
    const log = (await t.call('GET', '/notifications', owner)).body.items.filter((n: any) => n.kind === 'zona');
    expect(log).toHaveLength(1);
    await send(IN);
    expect((await state()).outsideSince).toBeNull();
    expect((await t.call('GET', '/trackers', owner)).body.items[0].battery).toBe(55);
    expect((await t.call('POST', '/trackers/ingest', 'trk_falso', IN)).status).toBe(401);
    expect((await t.call('GET', '/assets', made.token)).status).toBe(401);
  });

  it('guarda la posición al entregar y borra lo viejo', async () => {
    await t.call('POST', '/loans/checkout', owner, { assetCode: 'D1', borrowerCode: '1', position: { ...IN, accuracy: 12.4 } });
    const p = (await t.call('GET', '/location/assets', owner)).body.items[0];
    expect(p).toMatchObject({ source: 'entrega', accuracy: 12, holder: 'Ana Pérez' });
    clock.advanceHours(24 * 31);
    const { purgePositions } = await import('../src/modules/location');
    await purgePositions(t.pool, clock.now());
    expect((await t.call('GET', '/location/assets', owner)).body.items).toEqual([]);
    await t.call('POST', '/loans/return', owner, { assetCode: 'D1' });
    await t.pool.query('UPDATE sanctions SET lifted_at = now()');
  });

  it('el rastreador simulado se mueve dentro y fuera', async () => {
    const other = (await t.call('POST', '/assets', owner, { code: 'S1', name: 'Simulado' })).body.id;
    const tr = (await t.call('POST', '/trackers', owner, { assetId: other, kind: 'simulado' })).body;
    expect(tr.token).toBeNull();
    expect((await t.call('POST', `/trackers/${tr.tracker.id}/simulate`, owner, { outside: true })).body.left).toBe(true);
    expect((await t.call('POST', `/trackers/${tr.tracker.id}/simulate`, owner, { outside: false })).body.left).toBe(false);
  });
});

describe('lockers', () => {
  it('abre la puerta al prestar y devolver en el kiosco, con orden firmada y reintento si falla', async () => {
    const l = (await t.call('POST', '/lockers', owner, { name: 'Entrada', doors: 3, driver: 'http', url: lockerUrl })).body;
    expect(l.secret).toMatch(/^lksec_/);
    expect((await t.call('PATCH', `/lockers/doors/${l.locker.doors[1].id}`, owner, { assetId: asset })).status).toBe(200);
    const k = (await t.call('POST', '/kiosks', owner, { name: 'K1' })).body.url.split('#')[1];

    fail = true;
    const out = (await t.call('POST', '/kiosk/checkout', k, { assetCode: 'D1', borrowerCode: '1' })).body;
    expect(out.door).toEqual({ locker: 'Entrada', door: 2, opened: false });
    fail = false;
    clock.advanceHours(0.01);
    expect((await t.call('POST', '/kiosk/open', k, { loanId: out.id })).body.opened).toBe(true);
    expect(orders.at(-1)).toMatchObject({ evento: 'locker.abrir', signed: true, datos: { puerta: 2, motivo: 'prestamo' } });
    // Ya abrió: no se puede volver a abrir a gusto
    expect((await t.call('POST', '/kiosk/open', k, { loanId: out.id })).status).toBe(409);

    expect((await t.call('POST', '/kiosk/return', k, { assetCode: 'D1' })).body.door.opened).toBe(true);
    const log = (await t.call('GET', '/lockers/openings', owner)).body.items;
    expect(log.map((o: any) => [o.reason, o.ok])).toEqual([['devolucion', true], ['prestamo', true], ['prestamo', false]]);
  });

  it('un kiosco de otra sede no abre ese locker ni presta lo que hay dentro', async () => {
    const site = (await t.call('POST', '/sites', owner, { name: 'Norte' })).body.id;
    const k = (await t.call('POST', '/kiosks', owner, { name: 'K2', siteId: site })).body.url.split('#')[1];
    const r = await t.call('POST', '/kiosk/checkout', k, { assetCode: 'D1', borrowerCode: '1' });
    expect(r.body.error).toBe('NOT_AVAILABLE');
    expect((await t.call('GET', '/loans', owner)).body.total).toBe(0);
  });
});
