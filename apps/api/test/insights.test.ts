import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AssistantEngine } from '../src/lib/assistant';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock(new Date('2026-06-01T15:00:00Z'));
let t: TestApp;
let owner: string;
let ids: Record<string, string> = {};
const asked: any[] = [];
const engine: AssistantEngine = async (q) => {
  asked.push({ turns: q.turns, found: await q.data.activos('portatil 23') });
  return { text: 'Lo tiene Ana.', inputTokens: 100, outputTokens: 10 };
};

beforeAll(async () => {
  t = await setupTestApp(clock, { assistant: { engine, dailyLimit: 2 } });
  owner = (await registerOrg(t)).token;
  const cat = (await t.call('POST', '/categories', owner, { name: 'Laptops de aula', defaultLoanHours: 8 })).body.id;
  for (const [code, name] of [['P22', 'Portátil 22'], ['P23', 'Portátil 23']]) await t.call('POST', '/assets', owner, { code, name, categoryId: cat, value: 2_000_000 });
  for (const [code, fullName] of [['1', 'Ana Pérez'], ['2', 'Beto Ruiz']]) ids[code] = (await t.call('POST', '/borrowers', owner, { code, fullName, phone: '3001234567' })).body.id;
  // Diez días: Beto devuelve tarde siempre, Ana a tiempo
  for (let d = 0; d < 10; d++) {
    await t.call('POST', '/loans/checkout', owner, { assetCode: 'P22', borrowerCode: '2' });
    await t.call('POST', '/loans/checkout', owner, { assetCode: 'P23', borrowerCode: '1' });
    clock.advanceHours(4);
    await t.call('POST', '/loans/return', owner, { assetCode: 'P23' });
    clock.advanceHours(10);
    await t.call('POST', '/loans/return', owner, { assetCode: 'P22' });
    await t.pool.query('UPDATE sanctions SET lifted_at = now()');
    clock.advanceHours(10);
  }
  await t.call('POST', '/loans/checkout', owner, { assetCode: 'P22', borrowerCode: '2' });
  await t.call('POST', '/loans/checkout', owner, { assetCode: 'P23', borrowerCode: '1' });
});
afterAll(async () => t?.teardown());

describe('predicciones', () => {
  it('señala a quien suele devolver tarde, con motivos, y no a los demás', async () => {
    const r = (await t.call('GET', '/insights', owner)).body;
    expect(r.loans).toHaveLength(1);
    expect(r.loans[0]).toMatchObject({ borrowerName: 'Beto Ruiz', level: 'alto', mayBeLost: false });
    expect(r.loans[0].reasons[0]).toContain('10 de sus últimos 10');
    expect((await t.call('GET', `/borrowers/${ids['1']}/risk`, owner)).body.level).toBe('bajo');
  });
  it('sugiere comprar cuando la categoría se llena', async () => {
    const p = (await t.call('GET', '/insights', owner)).body.purchases.items[0];
    expect(p).toMatchObject({ category: 'Laptops de aula', units: 2, occupancy: 1, buy: 1, estimatedCost: 2_000_000 });
  });
  it('otra organización no ve nada', async () => {
    const other = (await registerOrg(t, 'Otra')).token;
    expect((await t.call('GET', '/insights', other)).body.loans).toEqual([]);
    expect((await t.call('GET', `/borrowers/${ids['1']}/risk`, other)).status).toBe(404);
    expect((await t.call('POST', '/assistant/ask', other, { turns: [{ role: 'user', text: '¿Quién tiene el portátil 23?' }] })).body.text).toContain('No encontré');
  });
});

describe('asistente', () => {
  const ask = (text: string) => t.call('POST', '/assistant/ask', owner, { turns: [{ role: 'user', text }] });
  it('apagado responde en modo básico y no llama a la IA', async () => {
    const r = (await ask('¿Quién tiene el portátil 23?')).body;
    expect(r.engine).toBe('basico');
    expect(r.text).toMatch(/Portátil 23 \(P23\) lo tiene Ana Pérez/);
    expect((await ask('¿Qué tiene Beto?')).body.text).toContain('Portátil 22');
    expect((await ask('¿Qué está vencido?')).body.text).toBe('No hay préstamos vencidos.');
    expect((await ask('¿Qué debería comprar?')).body.text).toContain('1 de Laptops de aula');
    expect(asked).toHaveLength(0);
  });
  it('encendido usa la IA sin datos de contacto y respeta el tope diario', async () => {
    // El tope del plan manda; aquí una excepción lo baja a 2 para probarlo sin cien preguntas.
    const orgId = (await t.call('GET', '/auth/me', owner)).body.org.id;
    await t.pool.query(
      `INSERT INTO org_entitlement_overrides (org_id, kind, \`key\`, value, reason, created_by_name) VALUES ($1, 'usage_limit', 'assistantQuestionsPerDay', '2', 'Prueba', 'Test')`,
      [orgId]
    );
    await t.call('PATCH', '/assistant', owner, { enabled: true });
    expect((await ask('¿Quién tiene el portátil 23?')).body).toEqual({ engine: 'ia', text: 'Lo tiene Ana.' });
    expect(JSON.stringify(asked)).toContain('Ana Pérez');
    expect(JSON.stringify(asked)).not.toContain('3001234567');
    await ask('otra');
    expect((await ask('y otra')).status).toBe(409);
    expect((await t.call('GET', '/assistant', owner)).body).toMatchObject({ available: true, enabled: true, usedToday: 2, dailyLimit: 2 });
  });
});
