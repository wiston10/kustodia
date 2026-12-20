import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PHOTO, registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let op: string;
let cat: string;
const H = 3_600_000;
const inHours = (h: number) => new Date(clock.now().getTime() + h * H).toISOString();

beforeAll(async () => {
  t = await setupTestApp(clock);
  owner = (await registerOrg(t, 'Empresa Aprobaciones', 'empresa')).token;
  await t.call('POST', '/users', owner, { name: 'Operadora', email: 'op@apr.co', role: 'operador', password: 'ClaveSegura1' });
  op = (await t.call('POST', '/auth/login', undefined, { email: 'op@apr.co', password: 'ClaveSegura1' })).body.token;
  cat = (await t.call('POST', '/categories', owner, { name: 'Drones', defaultLoanHours: 24, requiresApproval: true, requiresPersonPhoto: true })).body.id;
  for (const code of ['1', '2']) await t.call('POST', '/borrowers', owner, { code, fullName: `Persona ${code}` });
});
afterAll(async () => t?.teardown());
const drone = async (code: string) => (await t.call('POST', '/assets', owner, { name: 'Dron', code, categoryId: cat })).body;

describe('aprobaciones y foto de quien recoge', () => {
  it('el operador necesita visto bueno, vale para esa persona y una sola vez', async () => {
    await drone('D1');
    const out = (borrowerCode: string, extra = {}) => t.call('POST', '/loans/checkout', op, { assetCode: 'D1', borrowerCode, personPhoto: PHOTO, ...extra });
    expect((await out('1')).body.error).toBe('APPROVAL_REQUIRED');
    const r = await t.call('POST', '/requests', op, { assetCode: 'D1', borrowerCode: '1', endsAt: inHours(5) });
    expect(r.body).toMatchObject({ status: 'pendiente', source: 'mostrador', requestedByName: 'Operadora' });
    expect((await t.call('POST', '/requests', op, { assetCode: 'D1', borrowerCode: '1' })).status).toBe(409);
    expect((await t.call('GET', '/requests/pending-count', op)).body.pending).toBe(1);
    expect((await t.call('POST', `/requests/${r.body.id}/approve`, op, {})).status).toBe(403);
    expect((await t.call('POST', `/requests/${r.body.id}/approve`, owner, { note: 'ok' })).body.status).toBe('aprobada');

    expect((await out('2')).body.error).toBe('APPROVAL_REQUIRED');
    expect((await out('1', { dueAt: inHours(50) })).body.error).toBe('APPROVAL_REQUIRED');
    const loan = await out('1');
    expect(loan.status).toBe(201);
    expect(loan.body.dueAt).toBe(r.body.endsAt);
    expect((await t.call('GET', `/loans/${loan.body.id}`, op)).body.personPhoto).toBe(PHOTO);
    expect((await t.call('GET', '/requests?status=todas', op)).body.items[0]).toMatchObject({ status: 'usada', loanId: loan.body.id });
    await t.call('POST', '/loans/return', op, { assetCode: 'D1' });
    expect((await out('1')).body.error).toBe('APPROVAL_REQUIRED');
  });

  it('una aprobación vencida o rechazada no sirve', async () => {
    await drone('D2');
    const ask = async () => (await t.call('POST', '/requests', op, { assetCode: 'D2', borrowerCode: '2', endsAt: inHours(2) })).body.id;
    await t.call('POST', `/requests/${await ask()}/reject`, owner, { note: 'No hay seguro' });
    const id = await ask();
    await t.call('POST', `/requests/${id}/approve`, owner, {});
    expect((await t.call('POST', `/requests/${id}/reject`, owner, {})).status).toBe(409);
    clock.advanceHours(3);
    expect((await t.call('POST', '/loans/checkout', op, { assetCode: 'D2', borrowerCode: '2', personPhoto: PHOTO })).body.error).toBe('APPROVAL_REQUIRED');
  });

  it('quien administra entrega sin pedirla, pero la foto sigue siendo obligatoria', async () => {
    await drone('D3');
    expect((await t.call('POST', '/loans/checkout', owner, { assetCode: 'D3', borrowerCode: '2' })).body.message).toContain('foto de quien recoge');
    expect((await t.call('POST', '/loans/checkout', owner, { assetCode: 'D3', borrowerCode: '2', personPhoto: PHOTO })).status).toBe(201);
  });

  it('renueva un préstamo salvo que otra persona lo tenga reservado', async () => {
    const asset = (await t.call('POST', '/assets', owner, { name: 'Silla', code: 'S1' })).body;
    const people = (await t.call('GET', '/borrowers', owner)).body.items;
    const loan = (await t.call('POST', '/loans/checkout', op, { assetCode: 'S1', borrowerCode: '1', dueAt: inHours(10) })).body;
    const r = await t.call('POST', `/loans/${loan.id}/renew`, op, { dueAt: inHours(20) });
    expect(r.body.dueAt).toBe(inHours(20));
    expect((await t.call('GET', `/assets/${asset.id}/history`, op)).body.items[0].type).toBe('RENOVADO');
    expect((await t.call('POST', `/loans/${loan.id}/renew`, op, { dueAt: inHours(15) })).status).toBe(400);
    await t.call('POST', '/reservations', owner, { assetId: asset.id, borrowerId: people.find((p: any) => p.code === '2').id, startsAt: inHours(30), endsAt: inHours(40) });
    expect((await t.call('POST', `/loans/${loan.id}/renew`, op, { dueAt: inHours(35) })).body.error).toBe('RESERVED');
  });

  it('otra organización no ve ni responde las solicitudes', async () => {
    const other = (await registerOrg(t, 'Ajena Apr', 'empresa')).token;
    expect((await t.call('GET', '/requests?status=todas', other)).body.total).toBe(0);
    const id = (await t.call('GET', '/requests?status=todas', owner)).body.items[0].id;
    expect((await t.call('POST', `/requests/${id}/approve`, other, {})).status).toBe(404);
  });
});
