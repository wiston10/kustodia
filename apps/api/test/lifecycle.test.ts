import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

// Reloj fijo: 16-dic-2026
const clock = testClock();
let t: TestApp;
let token: string;
beforeAll(async () => {
  t = await setupTestApp(clock);
  token = (await registerOrg(t, 'Ciclo de vida', 'empresa')).token;
});
afterAll(async () => t?.teardown());

describe('valor y garantía del activo', () => {
  it('guarda compra, vida útil y garantía, y calcula el valor en libros con el mantenimiento', async () => {
    const a = (await t.call('POST', '/assets', token, { name: 'Portátil', value: 3_600_000, purchasedOn: '2025-12-16', usefulLifeMonths: 36, residualValue: 600_000, warrantyUntil: '2027-01-05' })).body;
    expect(a).toMatchObject({ purchasedOn: '2025-12-16', usefulLifeMonths: 36, residualValue: 600_000, warrantyUntil: '2027-01-05' });
    await t.call('POST', `/assets/${a.id}/maintenance`, token, { reason: 'Cambio de batería' });
    const open = (await t.call('GET', `/assets/${a.id}`, token)).body.openMaintenance;
    await t.call('POST', `/maintenance/${open.id}/close`, token, { resolution: 'Batería nueva', condition: 'bueno', cost: 250_000 });

    const d = (await t.call('GET', `/assets/${a.id}`, token)).body;
    expect(d.lifecycle).toMatchObject({ lifeEndsOn: '2028-12-16', warranty: 'por_vencer', warrantyDaysLeft: 20, maintenanceCost: 250_000, totalCost: 3_850_000 });
    // Un año de tres: perdió un tercio de lo depreciable (3.000.000)
    expect(d.lifecycle.bookValue).toBeGreaterThan(2_590_000);
    expect(d.lifecycle.bookValue).toBeLessThan(2_610_000);
  });

  it('se edita y se puede borrar; el residual no supera la compra', async () => {
    const a = (await t.call('POST', '/assets', token, { name: 'Proyector', value: 1_000_000 })).body;
    expect((await t.call('GET', `/assets/${a.id}`, token)).body.lifecycle).toMatchObject({ bookValue: null, warranty: null });
    expect((await t.call('PATCH', `/assets/${a.id}`, token, { residualValue: 2_000_000 })).status).toBe(400);
    expect((await t.call('PATCH', `/assets/${a.id}`, token, { warrantyUntil: '2026-13-40' })).status).toBe(400);
    const ok = await t.call('PATCH', `/assets/${a.id}`, token, { purchasedOn: '2026-01-01', usefulLifeMonths: 12, warrantyUntil: '2026-12-01' });
    expect(ok.body).toMatchObject({ purchasedOn: '2026-01-01', usefulLifeMonths: 12 });
    expect((await t.call('GET', `/assets/${a.id}`, token)).body.lifecycle.warranty).toBe('vencida');
    expect((await t.call('PATCH', `/assets/${a.id}`, token, { warrantyUntil: null })).body.warrantyUntil).toBeNull();
    expect((await t.call('POST', '/assets', token, { name: 'Malo', value: 10, residualValue: 20 })).status).toBe(400);
  });

  it('la lista filtra garantías por vencer y vencidas, y el panel avisa a quien administra', async () => {
    await t.call('POST', '/assets', token, { name: 'Vencida', warrantyUntil: '2026-11-01' });
    const names = async (w: string) => (await t.call('GET', `/assets?warranty=${w}`, token)).body.items.map((x: any) => x.name).sort();
    expect(await names('por_vencer')).toEqual(['Portátil']);
    expect(await names('vencida')).toEqual(['Vencida']); // al Proyector se le quitó la garantía
    const item = (await t.call('GET', '/dashboard', token)).body.attention.find((x: any) => x.kind === 'garantias_por_vencer');
    expect(item).toMatchObject({ count: 1, severity: 'baja' });
    expect(item.oldestAt.slice(0, 10)).toBe('2027-01-05');
  });
});
