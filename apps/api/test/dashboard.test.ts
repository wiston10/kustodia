import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasDb, registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let token: string;

beforeAll(async () => {
  if (!hasDb) return;
  t = await setupTestApp(clock);
  token = (await registerOrg(t, 'Panel Operaciones', 'empresa')).token;
  await t.call('POST', '/borrowers', token, { code: 'E-1', fullName: 'Elena' });
});
afterAll(async () => t?.teardown());

describe.skipIf(!hasDb)('panel: tareas que requieren intervención', () => {
  it('sin pendientes no hay tareas', async () => {
    const d = await t.call('GET', '/dashboard', token);
    expect(d.status).toBe(200);
    expect(d.body.attention).toEqual([]);
  });

  it('lista vencidos y mantenimiento, de lo más urgente a lo menos, con el caso más antiguo', async () => {
    const a = (await t.call('POST', '/assets', token, { name: 'Taladro' })).body;
    const b = (await t.call('POST', '/assets', token, { name: 'Proyector' })).body;
    const due = new Date(clock.now().getTime() + 3_600_000).toISOString();
    expect((await t.call('POST', '/loans/checkout', token, { assetCode: a.code, borrowerCode: 'E-1', dueAt: due })).status).toBe(201);
    expect((await t.call('POST', `/assets/${b.id}/maintenance`, token, { reason: 'Lámpara fundida' })).status).toBe(201);
    clock.advanceHours(30);

    const d = (await t.call('GET', '/dashboard', token)).body;
    expect(d.attention.map((i: any) => i.kind)).toEqual(['prestamos_vencidos', 'mantenimiento_abierto']);
    expect(d.attention[0]).toMatchObject({ count: 1, severity: 'alta', oldestAt: due });
    expect(d.attention[1]).toMatchObject({ count: 1, severity: 'baja' });

    clock.advanceHours(24 * 8); // más de una semana en mantenimiento sube la prioridad
    const later = (await t.call('GET', '/dashboard', token)).body;
    expect(later.attention.find((i: any) => i.kind === 'mantenimiento_abierto').severity).toBe('media');
  });

  it('el rol de consulta no ve lo que no puede resolver (plan, Habeas Data, solicitudes)', async () => {
    const r = await t.call('POST', '/users', token, { name: 'Auditor', email: 'auditor@panel.co', role: 'consulta', password: 'ClaveSegura1' });
    expect(r.status).toBe(201);
    const login = await t.call('POST', '/auth/login', undefined, { email: 'auditor@panel.co', password: 'ClaveSegura1' });
    const kinds = (await t.call('GET', '/dashboard', login.body.token)).body.attention.map((i: any) => i.kind);
    expect(kinds).toContain('prestamos_vencidos');
    expect(kinds).not.toContain('solicitudes_pendientes');
    expect(kinds).not.toContain('limite_plan');
    expect(kinds).not.toContain('habeas_data');
  });
});
