import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setTestPlan, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let orgId: string;

const rule = (body: object) => t.call('POST', '/automations', owner, body);
const run = () => t.app.jobs.run();
const out = (code: string) => t.call('POST', '/loans/checkout', owner, { assetCode: code, borrowerCode: '1' });
const back = (code: string) => t.call('POST', '/loans/return', owner, { assetCode: code });
const warnings = async () => (await t.pool.query(`SELECT reason FROM sanctions WHERE org_id = $1 AND kind = 'advertencia'`, [orgId])).rows;

beforeAll(async () => {
  t = await setupTestApp(clock);
  const o = await registerOrg(t, 'Reglas SA', 'empresa');
  owner = o.token;
  orgId = o.org.id;
  await setTestPlan(t, orgId, 'pro');
  await t.call('POST', '/borrowers', owner, { code: '1', fullName: 'Ana' });
  await t.call('POST', '/assets', owner, { name: 'Lápiz', code: 'L1' });
  await t.call('POST', '/assets', owner, { name: 'Cámara', code: 'C1', value: 3_000_000 });
});
afterAll(async () => t?.teardown());

describe('motor de reglas', () => {
  it('actúa solo cuando se cumplen las condiciones, una vez por evento, y no sobre lo que ya había pasado', async () => {
    await out('L1'); // antes de la regla: no cuenta
    await back('L1');
    const r = await rule({ name: 'Equipo costoso', event: 'prestamo.creado', conditions: { minValue: 1_000_000 }, action: 'advertir_persona', params: { reason: 'Cuida el equipo costoso' } });
    expect(r.status).toBe(201);
    await out('L1'); // no cumple el valor
    await out('C1');
    await run();
    await run(); // otra pasada no repite
    const w = await warnings();
    expect(w).toHaveLength(1);
    expect(w[0].reason).toContain('regla «Equipo costoso»');
    const runs = (await t.call('GET', `/automations/${r.body.id}/runs`, owner)).body;
    expect(runs.map((x: any) => x.status)).toEqual(['hecha']);
    expect((await t.call('GET', '/automations', owner)).body[0]).toMatchObject({ runs: 1, isActive: true });
    await back('L1');
    await back('C1');
  });

  it('abre una incidencia del activo sin duplicar la que sigue abierta, y avisa por correo', async () => {
    await rule({ name: 'Revisar al volver', event: 'prestamo.devuelto', action: 'abrir_incidencia', params: { kind: 'falla', severity: 'media' } });
    await rule({ name: 'Aviso de préstamo', event: 'prestamo.creado', action: 'avisar', params: { to: 'admins' } });
    await out('C1');
    await back('C1');
    await out('C1');
    await back('C1');
    await run();
    const inc = (await t.pool.query(`SELECT title, status FROM incidents WHERE org_id = $1`, [orgId])).rows;
    expect(inc).toHaveLength(1);
    expect(inc[0].title).toContain('Cámara (C1)');
    const mails = (await t.pool.query(`SELECT subject FROM notifications WHERE org_id = $1 AND kind = 'regla'`, [orgId])).rows;
    expect(mails).toHaveLength(2);
    expect(mails[0].subject).toBe('Aviso de préstamo: Cámara (C1)');
  });

  it('al apagarla no actúa y al reactivarla no se pone al día con lo de mientras', async () => {
    const id = (await t.call('GET', '/automations', owner)).body[0].id;
    const before = (await warnings()).length;
    await t.call('PATCH', `/automations/${id}`, owner, { isActive: false });
    await out('C1');
    await run();
    await t.call('PATCH', `/automations/${id}`, owner, { isActive: true });
    await run();
    expect(await warnings()).toHaveLength(before);
    await back('C1');
  });

  it('rechaza reglas sin sentido y respeta el plan', async () => {
    const bad = await rule({ name: 'Bucle', event: 'incidencia.abierta', action: 'abrir_incidencia', params: { kind: 'falla', severity: 'alta' } });
    expect(bad.status).toBe(400);
    const mismatch = await rule({ name: 'Mal', event: 'prestamo.vencido', action: 'advertir_persona', params: { to: 'admins' } });
    expect(mismatch.status).toBe(400);
    const otra = await registerOrg(t, 'Gratis SA', 'empresa');
    await setTestPlan(t, otra.org.id, 'gratis');
    expect((await t.call('GET', '/automations', otra.token)).status).toBe(402);
    // Otra organización no ve ni toca las reglas de esta
    await setTestPlan(t, otra.org.id, 'pro');
    expect((await t.call('GET', '/automations', otra.token)).body).toEqual([]);
    const id = (await t.call('GET', '/automations', owner)).body[0].id;
    expect((await t.call('DELETE', `/automations/${id}`, otra.token)).status).toBe(404);
  });
});
