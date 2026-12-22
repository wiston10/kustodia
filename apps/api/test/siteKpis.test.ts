import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bestWorst, type SiteComparison } from '@kustodia/shared';
import { registerOrg, setTestPlan, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let token: string;
let orgId: string;
let main: string;
let north: string;
const H = 3_600_000;
const inHours = (h: number) => new Date(clock.now().getTime() + h * H).toISOString();
const compare = async (days = 1) => (await t.call('GET', `/metrics/sites?days=${days}`, token)).body as SiteComparison;
const row = (c: SiteComparison, id: string) => c.sites.find((s) => s.siteId === id)!.values;

beforeAll(async () => {
  t = await setupTestApp(clock);
  const o = await registerOrg(t, 'Dos Sedes', 'empresa');
  token = o.token;
  orgId = o.org.id;
  main = (await t.call('GET', '/sites', token)).body.items[0].id;
  north = (await t.call('POST', '/sites', token, { name: 'Norte' })).body.id;
  await t.call('POST', '/assets', token, { name: 'Cámara', code: 'M1', value: 1_000_000 });
  await t.call('POST', '/assets', token, { name: 'Trípode', code: 'M2', value: 500_000 });
  const m3 = (await t.call('POST', '/assets', token, { name: 'Luz', code: 'M3' })).body;
  await t.call('POST', '/assets', token, { name: 'Dron', code: 'N1', siteId: north, value: 2_000_000 });
  await t.call('POST', '/borrowers', token, { code: '1', fullName: 'Ana' });
  // Sede principal: una luz en mantenimiento, una incidencia abierta y un préstamo que vuelve 2 horas tarde
  await t.call('POST', `/assets/${m3.id}/maintenance`, token, { reason: 'Bombillo' });
  const m2 = (await t.call('GET', '/assets/by-code/M2', token)).body.asset;
  await t.call('POST', '/incidents', token, { kind: 'falla', assetId: m2.id, title: 'Pata floja' });
  await t.call('POST', '/loans/checkout', token, { assetCode: 'M1', borrowerCode: '1', dueAt: inHours(2) });
  // Norte: un préstamo de una hora, a tiempo, y una incidencia que se resolvió en 3 horas
  await t.call('POST', '/loans/checkout', token, { assetCode: 'N1', borrowerCode: '1', dueAt: inHours(24) });
  const n1 = (await t.call('GET', '/assets/by-code/N1', token)).body.asset;
  const inc = (await t.call('POST', '/incidents', token, { kind: 'dano', assetId: n1.id, title: 'Hélice rota' })).body;
  clock.advanceHours(1);
  await t.call('POST', '/loans/return', token, { assetCode: 'N1' });
  clock.advanceHours(2);
  await t.call('POST', `/incidents/${inc.id}/close`, token, { outcome: 'resuelta', resolution: 'Hélice nueva' });
  clock.advanceHours(1);
  await t.call('POST', '/loans/return', token, { assetCode: 'M1' });
});
afterAll(async () => t?.teardown());

describe('indicadores entre sedes', () => {
  it('calcula cada indicador por sede según su definición', async () => {
    const c = await compare();
    expect(c.sites.map((s) => s.name)).toEqual(['Norte', 'Sede principal']);
    expect(c.definitions.map((d) => d.key)).toContain('availability');
    const m = row(c, main);
    expect(m).toMatchObject({ assets: 3, loans: 1, onTime: 0, overdueNow: 0, openIncidents: 1, resolutionHours: null, lossValue: 0, inventoryValue: 1_500_000 });
    expect(m.availability).toBeCloseTo(2 / 3);
    expect(m.utilization).toBeCloseTo(4 / (3 * 24));
    const n = row(c, north);
    expect(n).toMatchObject({ assets: 1, availability: 1, loans: 1, onTime: 1, openIncidents: 0, inventoryValue: 2_000_000 });
    expect(n.resolutionHours).toBeCloseTo(3);
    expect(n.utilization).toBeCloseTo(1 / 24);
    // El total usa las mismas definiciones sobre toda la organización
    expect(c.total.values).toMatchObject({ assets: 4, loans: 2, onTime: 0.5, openIncidents: 1, inventoryValue: 3_500_000 });
    expect(c.total.values.availability).toBeCloseTo(3 / 4);
    expect(c.total.values.resolutionHours).toBeCloseTo(3);
    expect(bestWorst(c.sites, 'availability')).toEqual({ best: [north], worst: [main] });
    expect(bestWorst(c.sites, 'assets')).toEqual({ best: [], worst: [] });
  });

  it('cuenta lo vencido hoy, lo cerrado en mantenimiento y las pérdidas del periodo', async () => {
    await t.call('POST', '/borrowers', token, { code: '2', fullName: 'Beto' });
    expect((await t.call('POST', '/loans/checkout', token, { assetCode: 'M2', borrowerCode: '2', dueAt: inHours(1) })).status).toBe(201);
    const m3 = (await t.call('GET', '/assets/by-code/M3', token)).body.asset;
    const open = (await t.call('GET', `/assets/${m3.id}`, token)).body.openMaintenance;
    await t.call('POST', `/maintenance/${open.id}/close`, token, { resolution: 'Bombillo nuevo', cost: 80_000 });
    const n1 = (await t.call('GET', '/assets/by-code/N1', token)).body.asset;
    await t.call('POST', `/assets/${n1.id}/retire`, token, { reason: 'Se perdió en campo', kind: 'perdida' });
    clock.advanceHours(2);
    const c = await compare();
    expect(row(c, main)).toMatchObject({ overdueNow: 1, maintenanceCost: 80_000, availability: 1 });
    // Norte quedó sin activos: sin base no hay disponibilidad ni uso, pero la pérdida sí cuenta
    expect(row(c, north)).toMatchObject({ assets: 0, availability: null, utilization: null, lossValue: 2_000_000 });
  });

  it('se descarga como informe y respeta el plan', async () => {
    const xlsx = await t.app.inject({ method: 'GET', url: '/api/v1/reports/sedes?format=xlsx&days=30', headers: { authorization: `Bearer ${token}` } });
    expect(xlsx.statusCode).toBe(200);
    expect(xlsx.headers['content-disposition']).toContain('kustodia-sedes.xlsx');
    const pdf = await t.app.inject({ method: 'GET', url: '/api/v1/reports/sedes?format=pdf', headers: { authorization: `Bearer ${token}` } });
    expect(pdf.statusCode).toBe(200);
    await setTestPlan(t, orgId, 'gratis');
    expect((await t.call('GET', '/metrics/sites', token)).status).toBe(402);
    expect((await t.call('GET', '/reports/sedes', token)).status).toBe(402);
    await setTestPlan(t, orgId, 'basico');
    expect((await t.call('GET', '/metrics/sites', token)).status).toBe(200);
  });

  it('cada organización ve solo sus sedes', async () => {
    const other = await registerOrg(t, 'Otra', 'empresa');
    const c = (await t.call('GET', '/metrics/sites', other.token)).body as SiteComparison;
    expect(c.sites.map((s) => s.name)).toEqual(['Sede principal']);
    expect(c.total.values.assets).toBe(0);
  });
});
