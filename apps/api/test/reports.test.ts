import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PHOTO, registerOrg, setupTestApp, type TestApp } from './helpers';

let t: TestApp;
let token: string;
let email: string;
const assets: Record<string, string> = {};
beforeAll(async () => {
  t = await setupTestApp();
  ({ token, email } = await registerOrg(t, 'Métricas', 'empresa'));
  for (const code of ['A', 'B', 'C']) assets[code] = (await t.call('POST', '/assets', token, { name: `=Activo ${code}`, code, value: 1000 })).body.id;
  await t.call('POST', '/borrowers', token, { code: '1', fullName: 'Ana Peña' });
  // A: dos préstamos, uno tarde. B: uno a tiempo.
  for (const [code, hours] of [['A', 2], ['A', 30], ['B', 1]] as const) {
    const due = new Date(t.clock.now().getTime() + 10 * 3_600_000).toISOString();
    expect((await t.call('POST', '/loans/checkout', token, { assetCode: code, borrowerCode: '1', dueAt: due, photos: [PHOTO] })).status).toBe(201);
    (t.clock as any).advanceHours(hours);
    const r = await t.call('POST', '/loans/return', token, { assetCode: code });
    if (r.body.sanction) await t.call('POST', `/sanctions/${r.body.sanction.id}/lift`, token);
  }
  await t.call('POST', `/assets/${assets.C}/retire`, token, { reason: 'No apareció', kind: 'perdida' });
});
afterAll(async () => t?.teardown());

describe('métricas', () => {
  it('cuenta préstamos, retrasos, los más usados y las pérdidas', async () => {
    const m = (await t.call('GET', '/metrics?days=30', token)).body;
    expect(m.totals).toMatchObject({ loans: 3, late: 1, avgHours: 11, losses: 1, lossValue: 1000 });
    expect(m.topAssets[0]).toMatchObject({ code: 'A', loans: 2, hours: 32 });
    expect(m.losses[0]).toMatchObject({ code: 'C', kind: 'perdida' });
    expect(m.sites[0]).toMatchObject({ name: 'Sede principal', loans: 3, late: 1, assets: 2 });
    // Los días sin préstamos también salen, y la suma cuadra
    expect(m.periods.length).toBeGreaterThanOrEqual(30);
    expect(m.periods.reduce((s: number, p: any) => s + p.loans, 0)).toBe(3);
    for (const d of [90, 365]) expect((await t.call('GET', `/metrics?days=${d}`, token)).body.totals.loans).toBe(3);
  });

  it('no mezcla organizaciones', async () => {
    const other = await registerOrg(t, 'Otra', 'empresa');
    expect((await t.call('GET', '/metrics', other.token)).body.totals).toMatchObject({ loans: 0, losses: 0 });
  });

  it('no deja dar de baja dos veces', async () => {
    expect((await t.call('POST', `/assets/${assets.C}/retire`, token, { reason: 'Otra vez' })).status).toBe(409);
  });
});

describe('informes', () => {
  const get = (url: string, tk = token) => t.app.inject({ url: `/api/v1${url}`, headers: { authorization: `Bearer ${tk}` } });
  it.each(['inventario', 'prestamos', 'vencidos', 'mantenimiento', 'auditoria'])('%s sale en Excel y en PDF', async (type) => {
    const x = await get(`/reports/${type}?format=xlsx`);
    expect(x.statusCode).toBe(200);
    expect(x.rawPayload.subarray(0, 2).toString()).toBe('PK');
    const p = await get(`/reports/${type}?format=pdf`);
    expect(p.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(p.headers['content-disposition']).toContain(`kustodia-${type}.pdf`);
  });
});

describe('auditoría', () => {
  it('guarda quién hizo qué, sin claves ni fotos', async () => {
    await t.call('POST', '/auth/login', undefined, { email, password: 'ClaveSegura1' });
    await t.call('POST', '/assets', token, { name: '' }); // falla: no se registra
    const { items } = (await t.call('GET', '/audit?pageSize=200', token)).body;
    expect(items[0]).toMatchObject({ action: 'POST /auth/login', label: 'Inició sesión', actorName: 'Dueña Demo' });
    expect(items[1]).toMatchObject({ action: 'POST /assets/:id/retire', entityId: assets.C, data: { kind: 'perdida', reason: 'No apareció' } });
    const all = JSON.stringify(items);
    expect(all).not.toContain('ClaveSegura1');
    expect(all).not.toContain('base64');
    expect(items.at(-1).action).toBe('POST /auth/register');
  });

  it('no se puede alterar y solo la ve quien administra', async () => {
    await expect(t.pool.query(`UPDATE audit_log SET actor_name = 'x'`)).rejects.toThrow();
    await expect(t.pool.query('DELETE FROM audit_log')).rejects.toThrow();
    await t.call('POST', '/users', token, { email: 'op@m.co', name: 'Operador', role: 'operador', password: 'Operador123' });
    const op = (await t.call('POST', '/auth/login', undefined, { email: 'op@m.co', password: 'Operador123' })).body.token;
    expect((await t.call('GET', '/audit', op)).status).toBe(403);
    expect((await t.call('GET', '/reports/auditoria', op)).status).toBe(403);
    expect((await t.call('GET', '/metrics', op)).status).toBe(200);
  });
});
