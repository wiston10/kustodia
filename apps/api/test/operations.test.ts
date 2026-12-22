import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setTestPlan, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let orgId: string;
let main: string;
let north: string;
const at = (h: number) => new Date(clock.now().getTime() + h * 3_600_000).toISOString();
const board = async (token: string, q = '') => (await t.call('GET', `/operations${q}`, token)).body;
const queue = (b: any, kind: string) => b.queues.find((x: any) => x.kind === kind);

beforeAll(async () => {
  t = await setupTestApp(clock);
  const o = await registerOrg(t, 'Operaciones SAS', 'empresa');
  owner = o.token;
  orgId = o.org.id;
  main = (await t.call('GET', '/sites', owner)).body.items[0].id;
  north = (await t.call('POST', '/sites', owner, { name: 'Norte' })).body.id;
  for (const [code, siteId] of [['A1', main], ['A2', main], ['N1', north], ['N2', north]]) await t.call('POST', '/assets', owner, { name: `Equipo ${code}`, code, siteId });
  for (const code of ['1', '2']) await t.call('POST', '/borrowers', owner, { code, fullName: `Persona ${code}` });

  // A1: vencido hace 6 h. N1: vence en 3 h. A2: en mantenimiento. N2: viaja a la sede principal.
  await t.call('POST', '/loans/checkout', owner, { assetCode: 'A1', borrowerCode: '1', dueAt: at(2) });
  clock.advanceHours(8);
  await t.call('POST', '/loans/checkout', owner, { assetCode: 'N1', borrowerCode: '2', dueAt: at(3) });
  const a2 = (await t.call('GET', '/assets/by-code/A2', owner)).body.asset.id;
  await t.call('POST', `/assets/${a2}/maintenance`, owner, { reason: 'No enciende' });
  await t.call('POST', '/transfers', owner, { toSiteId: main, assetCodes: ['N2'] });
  const b2 = (await t.call('GET', '/borrowers?search=2', owner)).body.items[0].id;
  await t.pool.query(`INSERT INTO privacy_requests (org_id, borrower_id, kind, due_on, created_at) VALUES ($1, $2, 'consulta', '2026-12-01', $3)`, [orgId, b2, clock.now()]);
});
afterAll(async () => t?.teardown());

describe('centro de operaciones', () => {
  it('reúne cada pendiente con sus casos, de lo más urgente a lo menos', async () => {
    const b = await board(owner);
    expect(b.queues[0]).toMatchObject({ kind: 'prestamos_vencidos', count: 1, severity: 'alta' });
    expect(b.queues[0].items[0]).toMatchObject({ title: 'Equipo A1', assetCode: 'A1', borrowerCode: '1', late: true });
    expect(queue(b, 'habeas_data')).toMatchObject({ count: 1, severity: 'alta' });
    expect(queue(b, 'vencen_hoy')).toMatchObject({ count: 1, items: [{ assetCode: 'N1', late: false }] });
    expect(queue(b, 'mantenimiento_abierto').items[0]).toMatchObject({ title: 'Equipo A2', subtitle: 'No enciende' });
    expect(queue(b, 'traslados_en_transito').items[0]).toMatchObject({ title: 'Norte → Sede principal', subtitle: '1 activo(s) por recibir' });
    // Colas sin casos al final, para mostrarlas «al día»
    const counts = b.queues.map((q: any) => q.count);
    expect(counts.indexOf(0)).toBeGreaterThan(counts.lastIndexOf(1));
  });

  it('filtra por sede: los activos de la sede y los traslados que salen o llegan a ella', async () => {
    const b = await board(owner, `?siteId=${north}`);
    expect(queue(b, 'prestamos_vencidos').count).toBe(0);
    expect(queue(b, 'vencen_hoy').count).toBe(1);
    expect(queue(b, 'mantenimiento_abierto').count).toBe(0);
    expect(queue(b, 'traslados_en_transito').count).toBe(1);
  });

  it('cada rol ve lo que puede resolver, y el plan cierra colas de secciones que no tiene', async () => {
    await t.call('POST', '/users', owner, { name: 'Consulta', email: 'c@ops.co', role: 'consulta', password: 'ClaveSegura1' });
    const viewer = (await t.call('POST', '/auth/login', undefined, { email: 'c@ops.co', password: 'ClaveSegura1' })).body.token;
    const kinds = (b: any) => b.queues.map((q: any) => q.kind);
    expect(kinds(await board(viewer))).not.toContain('solicitudes_pendientes');
    expect(kinds(await board(viewer))).not.toContain('habeas_data');
    expect(kinds(await board(viewer))).not.toContain('garantias_por_vencer');

    await setTestPlan(t, orgId, 'gratis');
    expect(kinds(await board(owner)).sort()).toEqual(['garantias_por_vencer', 'prestamos_vencidos', 'vencen_hoy']);
    await setTestPlan(t, orgId, 'empresarial');
    expect(kinds(await board(owner))).toHaveLength(9);
  });

  it('no mezcla organizaciones', async () => {
    const other = await registerOrg(t, 'Ajena', 'empresa');
    expect((await board(other.token)).queues.every((q: any) => q.count === 0)).toBe(true);
    expect((await t.call('GET', '/operations')).status).toBe(401);
  });
});
