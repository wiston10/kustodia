import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

let t: TestApp;
let token: string;
let ana: string;

beforeAll(async () => {
  t = await setupTestApp(testClock());
  token = (await registerOrg(t, 'Instituto Carnets', 'educacion')).token;
  ana = (await t.call('POST', '/borrowers', token, { code: '1001', fullName: 'Ana', cardCode: 'C-77' })).body.id;
});
afterAll(async () => t?.teardown());

describe('carnet', () => {
  it('encuentra y presta con el número del carnet', async () => {
    expect((await t.call('GET', '/borrowers/by-code/C-77', token)).body).toMatchObject({ id: ana, code: '1001', cardCode: 'C-77' });
    const cat = (await t.call('GET', '/categories', token)).body.items.find((c: any) => c.name === 'Libros').id;
    const asset = (await t.call('POST', '/assets', token, { name: 'Libro', categoryId: cat })).body;
    const loan = await t.call('POST', '/loans/checkout', token, { assetCode: asset.code, borrowerCode: 'C-77' });
    expect(loan.status).toBe(201);
    expect(loan.body.borrowerName).toBe('Ana');
    expect((await t.call('GET', '/offline/snapshot', token)).body.borrowers).toContainEqual({ code: '1001', cardCode: 'C-77', fullName: 'Ana', blocked: false });
  });

  it('un número no puede llevar a dos personas', async () => {
    for (const body of [{ code: '1002', fullName: 'Beto', cardCode: 'C-77' }, { code: 'C-77', fullName: 'Beto' }, { code: '1002', fullName: 'Beto', cardCode: '1001' }]) {
      const r = await t.call('POST', '/borrowers', token, body);
      expect(r.status).toBe(409);
      expect(r.body.message).toContain('Ana');
    }
  });

  it('vincula, conserva y quita el carnet de alguien ya registrado', async () => {
    const id = (await t.call('POST', '/borrowers', token, { code: '1003', fullName: 'Carla', cardCode: '1003' })).body.id;
    expect((await t.call('GET', `/borrowers/${id}`, token)).body.borrower.cardCode).toBeNull(); // igual al código: sobra
    expect((await t.call('PATCH', `/borrowers/${id}`, token, { cardCode: 'C-77' })).status).toBe(409);
    expect((await t.call('PATCH', `/borrowers/${id}`, token, { cardCode: 'C-88' })).body.cardCode).toBe('C-88');
    expect((await t.call('PATCH', `/borrowers/${id}`, token, { phone: '300' })).body.cardCode).toBe('C-88');
    expect((await t.call('PATCH', `/borrowers/${id}`, token, { cardCode: null })).body.cardCode).toBeNull();
  });

  it('el carnet de una organización no se ve en otra', async () => {
    const other = (await registerOrg(t, 'Otra de carnets', 'educacion')).token;
    expect((await t.call('GET', '/borrowers/by-code/C-77', other)).status).toBe(404);
  });
});
