import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setupTestApp, type TestApp } from './helpers';

let t: TestApp;
let token: string;
let main: string;
let north: string;
beforeAll(async () => {
  t = await setupTestApp();
  token = (await registerOrg(t, 'Multi', 'empresa')).token;
  main = (await t.call('GET', '/sites', token)).body.items[0].id;
  north = (await t.call('POST', '/sites', token, { name: 'Norte', address: 'Calle 100' })).body.id;
  for (const code of ['A-1', 'A-2', 'A-3']) await t.call('POST', '/assets', token, { name: `Activo ${code}`, code });
  await t.call('POST', '/borrowers', token, { code: '1', fullName: 'Ana' });
});
afterAll(async () => t?.teardown());
const asset = async (code: string) => (await t.call('GET', `/assets/by-code/${code}`, token)).body.asset;

describe('sedes', () => {
  it('nace con una sede y los activos nuevos quedan en ella o en la pedida', async () => {
    expect(await asset('A-1')).toMatchObject({ siteId: main, siteName: 'Sede principal' });
    await t.call('POST', '/assets', token, { name: 'En norte', code: 'N-1', siteId: north });
    expect((await t.call('GET', `/assets?siteId=${north}`, token)).body.items.map((a: any) => a.code)).toEqual(['N-1']);
    expect((await t.call('POST', '/sites', token, { name: 'Norte' })).status).toBe(409);
  });

  it('no usa sedes de otra organización ni cierra una con activos', async () => {
    const other = await registerOrg(t, 'Ajena', 'empresa');
    expect((await t.call('POST', '/assets', other.token, { name: 'X', siteId: main })).status).toBe(400);
    expect((await t.call('PATCH', `/sites/${main}`, other.token, { name: 'Robada' })).status).toBe(404);
    expect((await t.call('PATCH', `/sites/${north}`, token, { isActive: false })).status).toBe(409);
  });
});

describe('traslados', () => {
  it('sale, se recibe por partes y bloquea el préstamo mientras viaja', async () => {
    const tr = await t.call('POST', '/transfers', token, { toSiteId: north, assetCodes: ['A-1', 'A-2'], notes: 'En el camión' });
    expect(tr.status).toBe(201);
    expect(tr.body).toMatchObject({ fromName: 'Sede principal', toName: 'Norte', status: 'en_transito' });
    expect((await t.call('POST', '/loans/checkout', token, { assetCode: 'A-1', borrowerCode: '1' })).body.error).toBe('NOT_AVAILABLE');
    expect((await t.call('POST', '/transfers', token, { toSiteId: north, assetCodes: ['A-1'] })).status).toBe(409);

    expect((await t.call('POST', `/transfers/${tr.body.id}/receive`, token, { assetCodes: ['A-3'] })).status).toBe(400);
    const part = await t.call('POST', `/transfers/${tr.body.id}/receive`, token, { assetCodes: ['A-1'] });
    expect(part.body.status).toBe('en_transito');
    expect(await asset('A-1')).toMatchObject({ siteId: north, status: 'disponible' });
    expect((await asset('A-2')).status).toBe('traslado');

    expect((await t.call('POST', `/transfers/${tr.body.id}/cancel`, token)).body.status).toBe('cancelado');
    expect(await asset('A-2')).toMatchObject({ siteId: main, status: 'disponible' });
    expect((await t.call('POST', `/transfers/${tr.body.id}/receive`, token)).status).toBe(409);
  });

  it('exige una sola sede de origen y distinta del destino', async () => {
    expect((await t.call('POST', '/transfers', token, { toSiteId: main, assetCodes: ['A-1', 'A-2'] })).status).toBe(400);
    expect((await t.call('POST', '/transfers', token, { toSiteId: main, assetCodes: ['A-2'] })).status).toBe(400);
    expect((await t.call('POST', '/transfers', token, { toSiteId: main, assetCodes: ['NO-HAY'] })).status).toBe(404);
  });

  it('devolver en otra sede deja el activo allí', async () => {
    const u = await t.call('POST', '/users', token, { email: 'norte@multi.co', name: 'Norte', role: 'operador', password: 'Operador123', siteId: north });
    expect(u.body.siteId).toBe(north);
    const op = (await t.call('POST', '/auth/login', undefined, { email: 'norte@multi.co', password: 'Operador123' })).body.token;
    await t.call('POST', '/loans/checkout', token, { assetCode: 'A-3', borrowerCode: '1' });
    expect((await t.call('POST', '/loans/return', op, { assetCode: 'A-3' })).body.movedTo).toBe('Norte');
    expect((await asset('A-3')).siteId).toBe(north);
    // Cambiar otro dato no borra la sede; null sí
    expect((await t.call('PATCH', `/users/${u.body.id}`, token, { name: 'Nuevo' })).body.siteId).toBe(north);
    expect((await t.call('PATCH', `/users/${u.body.id}`, token, { siteId: null })).body.siteId).toBeNull();
  });
});
