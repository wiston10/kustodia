import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let admin: string;
let boss: string;
let bossId: string;
let operator: string;
let viewerId: string;
let cameras: string;
let rule: any;

const login = async (email: string) => (await t.call('POST', '/auth/login', undefined, { email, password: 'ClaveSegura1' })).body.token as string;
const ask = (token: string, assetCode: string) => t.call('POST', '/requests', token, { assetCode, borrowerCode: '1' });
const mails = async (subject: string) => (await t.pool.query(`SELECT recipient FROM notifications WHERE kind = 'aprobacion' AND subject LIKE $1 ORDER BY recipient`, [`${subject}%`])).rows.map((r: any) => r.recipient);

beforeAll(async () => {
  t = await setupTestApp(clock);
  const o = await registerOrg(t, 'Aprobaciones SAS', 'empresa', 'dueno@apr.co');
  owner = o.token;
  const user = async (name: string, email: string, role: string) => (await t.call('POST', '/users', owner, { name, email, role, password: 'ClaveSegura1' })).body.id;
  await user('Adela Admin', 'admin@apr.co', 'admin');
  bossId = await user('Bruno Jefe', 'jefe@apr.co', 'operador');
  await user('Olga Operadora', 'op@apr.co', 'operador');
  viewerId = await user('Vera Consulta', 'v@apr.co', 'consulta');
  admin = await login('admin@apr.co');
  boss = await login('jefe@apr.co');
  operator = await login('op@apr.co');
  cameras = (await t.call('POST', '/categories', owner, { name: 'Cámaras de rodaje', defaultLoanHours: 24 })).body.id;
  await t.call('POST', '/assets', owner, { name: 'Cámara de cine', code: 'CINE', categoryId: cameras, value: 30_000_000 });
  await t.call('POST', '/assets', owner, { name: 'Cámara básica', code: 'BASICA', categoryId: cameras, value: 800_000 });
  await t.call('POST', '/assets', owner, { name: 'Trípode', code: 'TRI', value: 50_000_000 });
  await t.call('POST', '/borrowers', owner, { code: '1', fullName: 'Ana Gómez' });
});
afterAll(async () => t?.teardown());

describe('reglas de aprobación', () => {
  it('solo quien administra las define, y cada nivel lo responde alguien válido del equipo', async () => {
    expect((await t.call('POST', '/approval-rules', operator, { name: 'X', steps: [{ role: 'admin' }] })).status).toBe(403);
    expect((await t.call('POST', '/approval-rules', owner, { name: 'X', steps: [{ userId: viewerId }] })).status).toBe(400);
    expect((await t.call('POST', '/approval-rules', owner, { name: 'X', steps: [] })).status).toBe(400);
    const r = await t.call('POST', '/approval-rules', owner, {
      name: 'Cámaras costosas', categoryId: cameras, minValue: 10_000_000, steps: [{ userId: bossId }, { role: 'admin' }], escalateAfterHours: 4,
    });
    expect(r.status).toBe(201);
    rule = r.body;
    expect(rule).toMatchObject({ categoryName: 'Cámaras de rodaje', minValue: 10_000_000, appliesTo: ['prestamo', 'renovacion'], escalateAfterHours: 4, isActive: true, position: 1 });
  });

  it('una solicitud que coincide pasa por cada nivel en orden, y solo responde a quien le toca', async () => {
    const req = (await ask(operator, 'CINE')).body;
    let list = (await t.call('GET', '/requests', boss)).body.items;
    expect(list[0].approval).toMatchObject({ level: 1, levels: 2, canDecide: true, escalated: false });
    expect(list[0].approval.steps.map((s: any) => s.label)).toEqual(['Bruno Jefe', 'Administración']);
    expect((await t.call('GET', '/requests', admin)).body.items[0].approval.canDecide).toBe(false);

    // Al nivel 1 lo responde Bruno, no un administrador ni otro operador
    expect((await t.call('POST', `/requests/${req.id}/approve`, admin, {})).status).toBe(403);
    expect((await t.call('POST', `/requests/${req.id}/approve`, operator, {})).status).toBe(403);
    const one = await t.call('POST', `/requests/${req.id}/approve`, boss, { note: 'Va para el rodaje' });
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ status: 'pendiente', approval: { level: 2, canDecide: false } });
    expect(one.body.approval.steps[0]).toMatchObject({ decision: 'aprobada', decidedByName: 'Bruno Jefe' });

    // Sin visto bueno completo no se entrega
    const early = await t.call('POST', '/loans/checkout', admin, { assetCode: 'CINE', borrowerCode: '1' });
    expect(early.body.error).toBe('APPROVAL_REQUIRED');
    expect(early.body.message).toContain('2 nivel(es)');

    expect((await t.call('POST', `/requests/${req.id}/approve`, boss, {})).status).toBe(403);
    const two = await t.call('POST', `/requests/${req.id}/approve`, admin, {});
    expect(two.body).toMatchObject({ status: 'aprobada', decidedByName: 'Adela Admin' });
    expect(two.body.approval.steps.map((s: any) => s.decision)).toEqual(['aprobada', 'aprobada']);
    // Con todo aprobado sí se entrega
    expect((await t.call('POST', '/loans/checkout', operator, { assetCode: 'CINE', borrowerCode: '1' })).status).toBe(201);
    await t.call('POST', '/loans/return', operator, { assetCode: 'CINE' });
  });

  it('lo que no coincide sigue con un solo visto bueno de quien administra', async () => {
    const cheap = (await ask(operator, 'BASICA')).body;
    expect(cheap.approval).toBeNull();
    expect((await ask(operator, 'CINE')).body.approval).toMatchObject({ level: 1, levels: 2 });
    await t.pool.query("UPDATE requests SET status = 'cancelada' WHERE status = 'pendiente' AND asset_id = (SELECT id FROM assets WHERE code = 'CINE')");
    expect((await t.call('POST', `/requests/${cheap.id}/approve`, boss, {})).status).toBe(403);
    expect((await t.call('POST', `/requests/${cheap.id}/approve`, admin, {})).body.status).toBe('aprobada');
    // Otra categoría, aunque valga más
    expect((await ask(operator, 'TRI')).body.approval).toBeNull();
  });

  it('rechazar en cualquier nivel termina la solicitud; el dueño puede responder cualquier nivel', async () => {
    const a = (await ask(operator, 'CINE')).body;
    const r = await t.call('POST', `/requests/${a.id}/reject`, boss, { note: 'No hay seguro' });
    expect(r.body).toMatchObject({ status: 'rechazada', decisionNote: 'No hay seguro' });
    expect(r.body.approval.steps[0]).toMatchObject({ decision: 'rechazada', decidedByName: 'Bruno Jefe' });

    const b = (await ask(operator, 'CINE')).body;
    await t.call('POST', `/requests/${b.id}/approve`, owner, {});
    expect((await t.call('POST', `/requests/${b.id}/approve`, owner, {})).body.status).toBe('aprobada');
  });

  it('avisa por correo a quien le toca y escala al dueño lo que espera demasiado', async () => {
    await t.pool.query(`DELETE FROM notifications`);
    const req = (await ask(operator, 'CINE')).body;
    await t.app.jobs.run();
    expect(await mails('Te toca aprobar')).toEqual(['jefe@apr.co']);
    await t.call('POST', `/requests/${req.id}/approve`, boss, {});
    await t.app.jobs.run();
    expect(await mails('Te toca aprobar')).toEqual(['admin@apr.co', 'dueno@apr.co', 'jefe@apr.co']);

    clock.advanceHours(5);
    await t.app.jobs.run();
    await t.app.jobs.run();
    expect(await mails('Solicitud escalada')).toEqual(['dueno@apr.co']);
    const q = (await t.call('GET', '/operations', owner)).body.queues.find((x: any) => x.kind === 'solicitudes_pendientes');
    expect(q.severity).toBe('alta');
    const item = q.items.find((i: any) => i.id === req.id);
    expect(item).toMatchObject({ late: true, canDecide: true });
    expect(item.subtitle).toContain('nivel 2 de 2');
    expect((await t.call('GET', '/operations', boss)).body.queues.find((x: any) => x.kind === 'solicitudes_pendientes').items.find((i: any) => i.id === req.id).canDecide).toBe(false);
    expect((await t.call('POST', `/requests/${req.id}/approve`, admin, {})).body.status).toBe('aprobada');
  });

  it('cambiar o borrar la regla no altera las solicitudes en curso', async () => {
    const asked = await ask(operator, 'CINE');
    expect(asked.status).toBe(201);
    const req = asked.body;
    expect((await t.call('DELETE', `/approval-rules/${rule.id}`, owner)).status).toBe(200);
    const listed = (await t.call('GET', '/requests', boss)).body.items.find((r: any) => r.id === req.id);
    expect(listed.approval).toMatchObject({ level: 1, levels: 2, canDecide: true });
    expect((await ask(operator, 'BASICA')).status).toBe(201);
    const fresh = (await t.call('GET', '/requests', admin)).body.items.find((r: any) => r.assetCode === 'BASICA' && r.status === 'pendiente');
    expect(fresh.approval).toBeNull();
  });

  it('no se ven ni se tocan reglas de otra organización', async () => {
    const other = await registerOrg(t, 'Ajena', 'empresa');
    const mine = (await t.call('POST', '/approval-rules', owner, { name: 'Todo', steps: [{ role: 'owner' }] })).body;
    expect((await t.call('GET', '/approval-rules', other.token)).body.items).toEqual([]);
    expect((await t.call('PATCH', `/approval-rules/${mine.id}`, other.token, { isActive: false })).status).toBe(404);
    expect((await t.call('DELETE', `/approval-rules/${mine.id}`, other.token)).status).toBe(404);
  });
});
