import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setTestPlan, setupTestApp, testClock, type TestApp } from './helpers';

// Empieza el miércoles 16 de diciembre de 2026, 10:00 en Bogotá
const clock = testClock();
let t: TestApp;
let owner: string;
let orgId: string;
let ana: string;
const H = 3_600_000;
const inHours = (h: number) => new Date(clock.now().getTime() + h * H).toISOString();
const ask = async (text: string) => (await t.call('POST', '/assistant/ask', owner, { turns: [{ role: 'user', text }] })).body.text as string;
const digests = async () => (await t.pool.query(`SELECT recipient, subject, body FROM notifications WHERE org_id = $1 AND kind = 'resumen' ORDER BY recipient`, [orgId])).rows;

beforeAll(async () => {
  t = await setupTestApp(clock);
  const o = await registerOrg(t, 'Anomalías SA', 'empresa');
  owner = o.token;
  orgId = o.org.id;
  await t.call('POST', '/users', owner, { name: 'Admin Uno', email: 'admin@anom.co', role: 'admin', password: 'ClaveSegura1' });
  await t.call('POST', '/users', owner, { name: 'Operador Uno', email: 'op@anom.co', role: 'operador', password: 'ClaveSegura1' });
  ana = (await t.call('POST', '/borrowers', owner, { code: '1', fullName: 'Ana Ruiz' })).body.id;
  for (const code of ['A1', 'A2', 'A3', 'B1']) await t.call('POST', '/assets', owner, { name: `Equipo ${code}`, code });
});
afterAll(async () => t?.teardown());

describe('fuera de lo normal', () => {
  it('señala personas con varios vencidos y activos con incidencias repetidas', async () => {
    expect((await t.call('GET', '/assistant/anomalies', owner)).body.items).toEqual([]);
    for (const code of ['A1', 'A2', 'A3']) await t.call('POST', '/loans/checkout', owner, { assetCode: code, borrowerCode: '1', dueAt: inHours(1) });
    const b1 = (await t.call('GET', '/assets/by-code/B1', owner)).body.asset;
    for (const title of ['No enciende', 'Pantalla rota', 'Batería hinchada']) await t.call('POST', '/incidents', owner, { kind: 'falla', assetId: b1.id, title });
    clock.advanceHours(2);
    const items = (await t.call('GET', '/assistant/anomalies', owner)).body.items;
    expect(items.map((a: any) => a.kind)).toEqual(['vencidos_acumulados', 'incidencias_repetidas']);
    expect(items[0]).toMatchObject({ severity: 'alta', title: 'Ana Ruiz tiene 3 préstamos vencidos', link: { page: 'personas', id: ana } });
    expect(items[1]).toMatchObject({ title: 'Equipo B1 (B1) tuvo 3 incidencias', link: { page: 'activos', id: b1.id } });
  });

  it('el asistente sin IA responde por anomalías, incidencias y sedes', async () => {
    expect(await ask('¿Hay algo fuera de lo normal?')).toContain('Ana Ruiz tiene 3 préstamos vencidos');
    const inc = await ask('¿Qué incidencias hay?');
    expect(inc).toContain('Hay 3 incidencias abiertas');
    expect(inc).toContain('INC-');
    expect(await ask('Indicadores de las sedes')).toContain('Sede principal: 3 préstamos, 0 % a tiempo, 3 vencidos hoy');
  });

  it('muestra cómo se vería el resumen de la semana', async () => {
    const p = (await t.call('GET', '/assistant/digest/preview', owner)).body;
    expect(p.subject).toBe('Resumen semanal de Anomalías SA');
    expect(p.body).toContain('Préstamos entregados: 3 (0 % a tiempo)');
    expect(p.body).toContain('Vencidos hoy: 3');
    expect(p.body).toContain('Fuera de lo normal:');
    expect(p.body).toContain('- Ana Ruiz tiene 3 préstamos vencidos.');
  });
});

describe('resumen semanal', () => {
  it('sale el lunes desde las 7 de la mañana, una vez, al dueño y los administradores', async () => {
    expect((await t.call('PATCH', '/assistant', owner, { weeklyDigest: true })).body).toMatchObject({ weeklyDigest: true });
    expect((await t.call('GET', '/assistant', owner)).body.weeklyDigest).toBe(true);
    await t.app.jobs.run();
    expect(await digests()).toEqual([]); // encenderlo no lo manda de inmediato
    // Lunes 21 a las 6:30 en Bogotá: todavía no
    clock.advanceHours((new Date('2026-12-21T11:30:00Z').getTime() - clock.now().getTime()) / H);
    await t.app.jobs.run();
    expect(await digests()).toEqual([]);
    clock.advanceHours(1);
    await t.app.jobs.run();
    await t.app.jobs.run();
    const sent = await digests();
    expect(sent.map((d: any) => d.recipient)).toEqual(['admin@anom.co', expect.stringContaining('@')]);
    expect(sent.every((d: any) => d.subject === 'Resumen semanal de Anomalías SA')).toBe(true);
    expect(sent[0].body).toMatch(/^Hola, Admin Uno\./);
    expect(sent.some((d: any) => d.recipient === 'op@anom.co')).toBe(false);
    // Apagado no sale la semana siguiente
    await t.call('PATCH', '/assistant', owner, { weeklyDigest: false });
    clock.advanceHours(24 * 7);
    await t.app.jobs.run();
    expect(await digests()).toHaveLength(2);
  });

  it('es parte del asistente: sin el plan no se enciende ni se consultan las anomalías', async () => {
    const other = await registerOrg(t, 'Básica', 'empresa');
    await setTestPlan(t, other.org.id, 'basico');
    expect((await t.call('PATCH', '/assistant', other.token, { weeklyDigest: true })).status).toBe(402);
    expect((await t.call('GET', '/assistant/anomalies', other.token)).status).toBe(402);
    expect((await t.call('GET', '/assistant/digest/preview', other.token)).status).toBe(402);
    // Lo de siempre sigue igual
    expect((await t.call('PATCH', '/assistant', owner, { enabled: true })).body).toMatchObject({ enabled: true });
    void orgId;
  });
});
