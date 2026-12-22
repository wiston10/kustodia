import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PHOTO, registerOrg, setTestPlan, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let orgId: string;
let operator: string;
let operatorId: string;
let viewer: string;
const days = (d: number) => new Date(clock.now().getTime() + d * 86_400_000).toISOString();

beforeAll(async () => {
  t = await setupTestApp(clock);
  const o = await registerOrg(t, 'Incidencias SAS', 'empresa');
  owner = o.token;
  orgId = o.org.id;
  for (const code of ['CAM-1', 'CAM-2', 'CAM-3', 'CAM-4']) await t.call('POST', '/assets', owner, { name: `Cámara ${code.slice(-1)}`, code });
  await t.call('POST', '/borrowers', owner, { code: '77', fullName: 'Ana Gómez', email: 'ana@demo.co' });
  operatorId = (await t.call('POST', '/users', owner, { name: 'Óscar Operador', email: 'op@inc.co', role: 'operador', password: 'ClaveSegura1' })).body.id;
  operator = (await t.call('POST', '/auth/login', undefined, { email: 'op@inc.co', password: 'ClaveSegura1' })).body.token;
  await t.call('POST', '/users', owner, { name: 'Vera Consulta', email: 'v@inc.co', role: 'consulta', password: 'ClaveSegura1' });
  viewer = (await t.call('POST', '/auth/login', undefined, { email: 'v@inc.co', password: 'ClaveSegura1' })).body.token;
});
afterAll(async () => t?.teardown());

describe('incidencias', () => {
  it('una devolución dañada abre la incidencia ligada al préstamo, a la persona y a la reparación', async () => {
    await t.call('POST', '/loans/checkout', owner, { assetCode: 'CAM-1', borrowerCode: '77', dueAt: days(2) });
    const r = await t.call('POST', '/loans/return', owner, { assetCode: 'CAM-1', damages: ['golpes'], notes: 'Cayó al piso', photos: [PHOTO] });
    expect(r.status).toBe(200);
    const list = (await t.call('GET', '/incidents', owner)).body;
    expect(list.total).toBe(1);
    const inc = list.items[0];
    expect(inc).toMatchObject({ code: 'INC-1', kind: 'dano', severity: 'media', status: 'abierta', assetStatus: 'mantenimiento', borrowerName: 'Ana Gómez', assetCode: 'CAM-1', late: false });
    expect(inc.description).toContain('Cayó al piso');
    expect(inc.loanId).toBeTruthy();
    expect(inc.maintenanceId).toBeTruthy();
    expect(new Date(inc.dueAt).getTime() - clock.now().getTime()).toBe(7 * 86_400_000);
    const history = (await t.call('GET', `/assets/${inc.assetId}/history`, owner)).body.items.map((e: any) => e.type);
    expect(history).toContain('INCIDENCIA_ABIERTA');
  });

  it('se abre a mano con el código del activo; si está prestado queda ligada a quien lo tiene', async () => {
    await t.call('POST', '/loans/checkout', owner, { assetCode: 'CAM-2', borrowerCode: '77', dueAt: days(3) });
    const r = await t.call('POST', '/incidents', operator, { assetCode: 'cam-2', kind: 'perdida', description: 'No la encuentra' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ code: 'INC-2', kind: 'perdida', severity: 'alta', title: 'Pérdida: Cámara 2', borrowerName: 'Ana Gómez', openedByName: 'Óscar Operador' });
    expect(new Date(r.body.dueAt).getTime() - clock.now().getTime()).toBe(2 * 86_400_000);
    // Consulta solo mira
    expect((await t.call('POST', '/incidents', viewer, { assetCode: 'CAM-3', kind: 'falla' })).status).toBe(403);
    expect((await t.call('GET', '/incidents', viewer)).body.total).toBe(2);
    expect((await t.call('POST', '/incidents', owner, { assetCode: 'NO-EXISTE', kind: 'falla' })).status).toBe(404);
    expect((await t.call('POST', '/incidents', owner, { kind: 'falla' })).status).toBe(400);
  });

  it('asignar deja nota en la bitácora y avisa por correo a quien queda a cargo', async () => {
    const inc = (await t.call('GET', '/incidents?q=INC-2', owner)).body.items[0];
    const r = await t.call('PATCH', `/incidents/${inc.id}`, owner, { assignedTo: operatorId, status: 'en_curso' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'en_curso', assignedName: 'Óscar Operador' });
    const mail = (await t.pool.query(`SELECT recipient, subject, body FROM notifications WHERE kind = 'incidencia'`)).rows;
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ recipient: 'op@inc.co', subject: 'Te asignaron la incidencia INC-2' });
    expect(mail[0].body).toContain(`/incidencias/${inc.id}`);
    // No se puede asignar a alguien de consulta ni a alguien de otra organización
    const viewerId = (await t.call('GET', '/users', owner)).body.items.find((u: any) => u.role === 'consulta').id;
    expect((await t.call('PATCH', `/incidents/${inc.id}`, owner, { assignedTo: viewerId })).status).toBe(400);
    expect((await t.call('GET', '/incidents/assignees', operator)).body.items.map((u: any) => u.name)).toEqual(['Dueña Demo', 'Óscar Operador']);

    await t.call('POST', `/incidents/${inc.id}/notes`, operator, { body: 'Llamé a Ana, la busca en casa' });
    const detail = (await t.call('GET', `/incidents/${inc.id}`, viewer)).body;
    expect(detail.notes.map((n: any) => [n.kind, n.authorName])).toEqual([
      ['cambio', 'Dueña Demo'],
      ['nota', 'Óscar Operador'],
    ]);
    expect(detail.notes[0].body).toContain('A cargo de Óscar Operador');
    expect((await t.call('GET', '/incidents?mine=true', operator)).body.total).toBe(1);
  });

  it('se envía a mantenimiento desde la incidencia y se cierra con resultado y cobro', async () => {
    const inc = (await t.call('POST', '/incidents', owner, { assetCode: 'CAM-3', kind: 'falla', severity: 'baja' })).body;
    const m = await t.call('POST', `/incidents/${inc.id}/maintenance`, owner, { provider: 'Taller Uno' });
    expect(m.status).toBe(201);
    expect(m.body).toMatchObject({ status: 'en_curso' });
    const asset = (await t.call('GET', `/assets/${inc.assetId}`, owner)).body;
    expect(asset.asset.status).toBe('mantenimiento');
    expect((await t.call('POST', `/incidents/${inc.id}/maintenance`, owner, {})).status).toBe(409);
    // Sin persona no hay a quién cobrar
    expect((await t.call('POST', `/incidents/${inc.id}/close`, owner, { outcome: 'resuelta', resolution: 'Cambio de lente', borrowerCharge: 10 })).status).toBe(400);
    const closed = await t.call('POST', `/incidents/${inc.id}/close`, owner, { outcome: 'resuelta', resolution: 'Cambio de lente' });
    expect(closed.body).toMatchObject({ status: 'resuelta', resolution: 'Cambio de lente' });
    expect((await t.call('POST', `/incidents/${inc.id}/notes`, owner, { body: 'otra' })).status).toBe(409);
    // Reabrir es de quien administra
    expect((await t.call('POST', `/incidents/${inc.id}/reopen`, operator, { reason: 'Error' })).status).toBe(403);
    expect((await t.call('POST', `/incidents/${inc.id}/reopen`, owner, { reason: 'Volvió a fallar' })).body.status).toBe('abierta');

    const first = (await t.call('GET', '/incidents?q=1', owner)).body.items.find((i: any) => i.code === 'INC-1');
    const c = await t.call('POST', `/incidents/${first.id}/close`, owner, { outcome: 'resuelta', resolution: 'Se cobró la pantalla', borrowerCharge: 150000 });
    expect(c.body).toMatchObject({ borrowerCharge: 150000, status: 'resuelta' });
    expect((await t.call('GET', '/incidents?status=cerradas', owner)).body.total).toBe(1);
  });

  it('las vencidas se marcan y encabezan la cola del centro de operaciones', async () => {
    clock.advanceHours(24 * 3);
    const q = (await t.call('GET', '/operations', owner)).body.queues.find((x: any) => x.kind === 'incidencias_abiertas');
    expect(q).toMatchObject({ severity: 'alta', count: 2 });
    expect(q.items[0]).toMatchObject({ late: true, assetCode: 'CAM-2' });
    expect(q.items[0].title).toMatch(/^INC-2 · /);
    expect((await t.call('GET', '/operations', viewer)).body.queues.map((x: any) => x.kind)).not.toContain('incidencias_abiertas');
  });

  it('aprobar un reporte de daño del portal lo vuelve incidencia', async () => {
    const loan = (await t.call('POST', '/loans/checkout', owner, { assetCode: 'CAM-4', borrowerCode: '77', dueAt: days(2) })).body;
    const req = (
      await t.pool.query(
        `INSERT INTO requests (org_id, kind, source, asset_id, borrower_id, loan_id, note, created_at) VALUES ($1,'dano','portal',$2,$3,$4,'Se rayó el lente',$5) RETURNING id`,
        [orgId, loan.assetId, loan.borrowerId, loan.id, clock.now()]
      )
    ).rows[0];
    expect((await t.call('POST', `/requests/${req.id}/approve`, owner, {})).status).toBe(200);
    const inc = (await t.call('GET', '/incidents?q=CAM-4', owner)).body.items[0];
    expect(inc).toMatchObject({ requestId: req.id, kind: 'dano', title: 'Reporte de daño: Cámara 4', description: 'Se rayó el lente', borrowerName: 'Ana Gómez' });
  });

  it('el plan Gratis no tiene incidencias y la devolución dañada sigue funcionando', async () => {
    const free = await registerOrg(t, 'Gratis', 'empresa', undefined, 'gratis');
    expect((await t.call('GET', '/incidents', free.token)).status).toBe(402);
    await t.call('POST', '/assets', free.token, { name: 'Taladro', code: 'T1' });
    await t.call('POST', '/borrowers', free.token, { code: '1', fullName: 'Uno' });
    await t.call('POST', '/loans/checkout', free.token, { assetCode: 'T1', borrowerCode: '1', dueAt: days(1) });
    expect((await t.call('POST', '/loans/return', free.token, { assetCode: 'T1', condition: 'danado' })).status).toBe(200);
    expect((await t.pool.query('SELECT count(*) n FROM incidents WHERE org_id = $1', [free.org.id])).rows[0].n).toBe(0);
    // Al subir de plan aparece la sección; no se crearon incidencias de antes
    await setTestPlan(t, free.org.id, 'basico');
    expect((await t.call('GET', '/incidents', free.token)).body.total).toBe(0);
  });

  it('no mezcla organizaciones y anonimizar a la persona quita lo que se escribió de ella', async () => {
    const other = await registerOrg(t, 'Ajena', 'empresa');
    const mine = (await t.call('GET', '/incidents?status=todas', owner)).body.items[0];
    expect((await t.call('GET', `/incidents/${mine.id}`, other.token)).status).toBe(404);
    expect((await t.call('PATCH', `/incidents/${mine.id}`, other.token, { severity: 'baja' })).status).toBe(404);
    expect((await t.call('GET', '/incidents', other.token)).body.total).toBe(0);

    const ana = (await t.call('GET', '/borrowers?search=77', owner)).body.items[0];
    const exported = (await t.call('GET', `/borrowers/${ana.id}/data-export`, owner)).body;
    expect(exported.incidencias.length).toBeGreaterThan(0);
    // Devuelve lo que tiene para poder anonimizar
    await t.call('POST', '/loans/return', owner, { assetCode: 'CAM-2' });
    await t.call('POST', '/loans/return', owner, { assetCode: 'CAM-4' });
    expect((await t.call('POST', `/borrowers/${ana.id}/anonymize`, owner, { confirm: true })).status).toBeLessThan(300);
    const rows = (await t.pool.query('SELECT title, description FROM incidents WHERE borrower_id = $1', [ana.id])).rows;
    expect(rows.every((r: any) => r.description === null && r.title.includes('retirados'))).toBe(true);
    const notes = (await t.pool.query(`SELECT n.body FROM incident_notes n JOIN incidents i ON i.id = n.incident_id WHERE i.borrower_id = $1 AND n.kind = 'nota'`, [ana.id])).rows;
    expect(notes.every((n: any) => n.body === 'Nota retirada')).toBe(true);
  });
});
