import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FEATURES } from '@kustodia/shared';
import { hashPassword } from '../src/lib/password';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let root: string;
const DAY = 86_400_000;
const inDays = (n: number) => new Date(clock.now().getTime() + n * DAY).toISOString();

beforeAll(async () => {
  t = await setupTestApp(clock, { billing: { appUrl: 'http://localhost:3000', prices: { basico: 49000, pro: 149000, empresarial: 399000 }, simulated: true } });
  await t.pool.query('INSERT INTO platform_admins (email, name, password_hash) VALUES ($1, $2, $3)', ['root@kustodia.test', 'Root', await hashPassword('SuperClave12345', 4)]);
  root = (await t.call('POST', '/platform/login', undefined, { email: 'root@kustodia.test', password: 'SuperClave12345' })).body.token;
});
afterAll(async () => t?.teardown());

const ents = async (token: string) => (await t.call('GET', '/entitlements', token)).body;
const limitOf = async (orgId: string) => (await t.pool.query('SELECT asset_limit FROM organizations WHERE id = $1', [orgId])).rows[0].asset_limit;

describe('capacidades de la organización', () => {
  it('Gratis trae solo lo esencial, con sus límites y el consumo real', async () => {
    const { token } = await registerOrg(t, 'Compat', undefined, undefined, 'gratis');
    await t.call('POST', '/assets', token, { name: 'Taladro' });
    const e = await ents(token);
    expect(e).toMatchObject({ plan: 'gratis', entitlements: { assetLimit: 50, userLimit: 2, siteLimit: 1 }, overLimit: ['sites'] }); // su única sede ya está ocupada
    expect(e.entitlements.enabledFeatures).toEqual([]);
    expect(e.usage).toMatchObject({ assets: 1, users: 1, sites: 1, apiKeys: 0, webhooks: 0, assistantQuestionsToday: 0 });
    expect((await t.call('GET', '/entitlements')).status).toBe(401);
  });
});

describe('excepciones comerciales', () => {
  it('sobreviven al vencimiento del plan, quedan registradas y se revocan', async () => {
    const { token, org } = await registerOrg(t, 'Excepción SAS', undefined, undefined, 'gratis');
    await t.call('POST', '/billing/checkout', token, { plan: 'pro', provider: 'simulado' });
    expect(await limitOf(org.id)).toBe(5000);

    const bad = await t.call('POST', `/platform/organizations/${org.id}/overrides`, root, { kind: 'asset_limit', value: 8000 });
    expect(bad.status).toBe(400); // sin motivo
    const ok = await t.call('POST', `/platform/organizations/${org.id}/overrides`, root, { kind: 'asset_limit', value: 8000, reason: 'Contrato piloto con ventas' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ kind: 'asset_limit', value: 8000, reason: 'Contrato piloto con ventas', createdByName: 'Root', revokedAt: null });
    expect(await limitOf(org.id)).toBe(8000);

    // Vence el plan pagado: vuelve a Gratis pero conserva la excepción
    clock.advanceHours(40 * 24);
    await t.app.jobs.run();
    expect((await ents(token))).toMatchObject({ plan: 'gratis', entitlements: { assetLimit: 8000 } });
    // Al cliente no se le muestra el motivo interno
    expect((await ents(token)).overrides).toEqual([{ kind: 'asset_limit', key: '', value: 8000, expiresAt: null }]);

    const revoked = await t.call('POST', `/platform/overrides/${ok.body.id}/revoke`, root, { reason: 'Terminó el piloto' });
    expect(revoked.body).toMatchObject({ revokedByName: 'Root', revokeReason: 'Terminó el piloto' });
    expect(await limitOf(org.id)).toBe(50);
    expect((await t.call('POST', `/platform/overrides/${ok.body.id}/revoke`, root, { reason: 'Otra vez' })).status).toBe(409);

    const log = (await t.call('GET', `/platform/billing-changes?orgId=${org.id}`, root)).body;
    expect(log.items.map((c: any) => c.action)).toEqual(['excepcion_revocada', 'excepcion_creada']);
    expect(log.items[1]).toMatchObject({ actorName: 'Root', reason: 'Contrato piloto con ventas', after: { kind: 'asset_limit', value: 8000 }, orgName: 'Excepción SAS' });
    // Las organizaciones no ven el registro comercial
    expect((await t.call('GET', '/platform/billing-changes', token)).status).toBe(403);
  });

  it('vencen solas en su fecha', async () => {
    const { org } = await registerOrg(t, 'Temporal', undefined, undefined, 'gratis');
    await t.call('POST', `/platform/organizations/${org.id}/overrides`, root, { kind: 'asset_limit', value: 75, reason: 'Temporada alta', expiresAt: inDays(2) });
    expect(await limitOf(org.id)).toBe(75);
    clock.advanceHours(3 * 24);
    await t.app.jobs.run();
    expect(await limitOf(org.id)).toBe(50);
    const list = (await t.call('GET', `/platform/organizations/${org.id}/overrides`, root)).body;
    expect(list.items).toHaveLength(1);
    expect(list.features).toEqual([...FEATURES]);
  });

  it('rechaza secciones que no existen, fechas pasadas y organizaciones que no existen', async () => {
    const { org } = await registerOrg(t, 'Validaciones', undefined, undefined, 'gratis');
    const url = `/platform/organizations/${org.id}/overrides`;
    expect((await t.call('POST', url, root, { kind: 'feature', key: 'teletransporte', value: true, reason: 'No existe' })).status).toBe(400);
    expect((await t.call('POST', url, root, { kind: 'asset_limit', value: 10, reason: 'Fecha vieja', expiresAt: inDays(-1) })).status).toBe(400);
    expect((await t.call('POST', url, root, { kind: 'asset_limit', value: -1, reason: 'Negativo' })).status).toBe(400);
    const missing = `/platform/organizations/00000000-0000-4000-8000-000000000000/overrides`;
    expect((await t.call('POST', missing, root, { kind: 'asset_limit', value: 10, reason: 'No existe' })).status).toBe(404);
  });

  it('una sección cerrada responde PLAN_FEATURE en la API, no solo en la web', async () => {
    const { token, org } = await registerOrg(t, 'Sin asistente');
    await t.call('POST', `/platform/organizations/${org.id}/overrides`, root, { kind: 'feature', key: 'asistente', value: false, reason: 'Sin IA por contrato' });
    const ask = await t.call('POST', '/assistant/ask', token, { turns: [{ role: 'user', text: '¿Cuántos activos hay?' }] });
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ error: 'PLAN_FEATURE', feature: 'asistente' });
    expect((await t.call('GET', '/assistant', token)).body).toMatchObject({ included: false });
    expect((await ents(token)).entitlements.enabledFeatures).not.toContain('asistente');
  });

  it('los límites de usuarios y sedes bloquean solo lo nuevo', async () => {
    const { token, org } = await registerOrg(t, 'Límites');
    await t.call('POST', `/platform/organizations/${org.id}/overrides`, root, { kind: 'user_limit', value: 1, reason: 'Plan de un usuario' });
    await t.call('POST', `/platform/organizations/${org.id}/overrides`, root, { kind: 'site_limit', value: 1, reason: 'Una sola sede' });
    const user = await t.call('POST', '/users', token, { email: 'op@limites.co', name: 'Operador', role: 'operador', password: 'Operador123' });
    expect(user.status).toBe(402);
    expect(user.body).toMatchObject({ error: 'PLAN_LIMIT', metric: 'users', limit: 1, used: 1 });
    expect((await t.call('POST', '/sites', token, { name: 'Bodega' })).status).toBe(402);
    expect((await ents(token)).overLimit).toEqual(['users', 'sites']);
    // Lo que ya existe sigue funcionando
    expect((await t.call('GET', '/sites', token)).body.items).toHaveLength(1);
  });
});

describe('cambios manuales del super admin', () => {
  it('quedan con motivo, antes y después; el límite sale del plan', async () => {
    const { org } = await registerOrg(t, 'Manual', undefined, undefined, 'gratis');
    const r = await t.call('PATCH', `/platform/organizations/${org.id}`, root, { plan: 'pro', planUntil: inDays(10), reason: 'Cortesía por migración' });
    expect(r.body).toMatchObject({ plan: 'pro', assetLimit: 5000, billingStatus: 'ninguna' });
    const log = (await t.call('GET', `/platform/billing-changes?orgId=${org.id}&action=cambio_manual`, root)).body.items[0];
    expect(log).toMatchObject({ reason: 'Cortesía por migración', before: { plan: 'gratis', assetLimit: 50 }, after: { plan: 'pro', assetLimit: 5000 } });
    clock.advanceHours(11 * 24);
    await t.app.jobs.run();
    expect(await limitOf(org.id)).toBe(50);
  });

  it('no pisa una suscripción con tarjeta viva', async () => {
    const { org } = await registerOrg(t, 'Con tarjeta');
    await t.pool.query(`UPDATE organizations SET stripe_subscription_id = 'sub_vivo' WHERE id = $1`, [org.id]);
    expect((await t.call('PATCH', `/platform/organizations/${org.id}`, root, { plan: 'pro', reason: 'Prueba' })).status).toBe(409);
    expect((await t.call('PATCH', `/platform/organizations/${org.id}`, root, { isActive: false, reason: 'Suspensión por fraude' })).status).toBe(200);
  });

  it('la consola no cuenta los activos dados de baja', async () => {
    const { token, org } = await registerOrg(t, 'Bajas');
    const a = (await t.call('POST', '/assets', token, { name: 'Viejo' })).body;
    await t.call('POST', '/assets', token, { name: 'Nuevo' });
    await t.call('POST', `/assets/${a.id}/retire`, token, { reason: 'Se dañó del todo', kind: 'dano' });
    const row = (await t.call('GET', '/platform/organizations', root)).body.find((o: any) => o.id === org.id);
    expect(row.assets).toBe(1);
  });
});

describe('cerrar sesiones', () => {
  it('invalida todos los tokens de la cuenta, y el admin puede cerrar las de su equipo', async () => {
    const { token, email } = await registerOrg(t, 'Sesiones');
    const second = (await t.call('POST', '/auth/login', undefined, { email, password: 'ClaveSegura1' })).body.token;
    expect((await t.call('POST', '/auth/logout-all', token)).status).toBe(200);
    expect((await t.call('GET', '/auth/me', token)).status).toBe(401);
    expect((await t.call('GET', '/auth/me', second)).status).toBe(401);
    const fresh = (await t.call('POST', '/auth/login', undefined, { email, password: 'ClaveSegura1' })).body.token;
    expect((await t.call('GET', '/auth/me', fresh)).status).toBe(200);

    const op = (await t.call('POST', '/users', fresh, { email: 'op@sesiones.co', name: 'Op', role: 'operador', password: 'Operador123' })).body;
    const opToken = (await t.call('POST', '/auth/login', undefined, { email: 'op@sesiones.co', password: 'Operador123' })).body.token;
    expect((await t.call('POST', `/users/${op.id}/logout-all`, opToken)).status).toBe(403);
    expect((await t.call('POST', `/users/${op.id}/logout-all`, fresh)).status).toBe(200);
    expect((await t.call('GET', '/auth/me', opToken)).status).toBe(401);
    expect((await t.call('GET', '/auth/me', fresh)).status).toBe(200);
  });

  it('el super admin también puede cerrar sus sesiones', async () => {
    const tk = (await t.call('POST', '/platform/login', undefined, { email: 'root@kustodia.test', password: 'SuperClave12345' })).body.token;
    expect((await t.call('POST', '/platform/logout-all', tk)).status).toBe(200);
    expect((await t.call('GET', '/platform/me', tk)).status).toBe(401);
    root = (await t.call('POST', '/platform/login', undefined, { email: 'root@kustodia.test', password: 'SuperClave12345' })).body.token;
    expect((await t.call('GET', '/platform/me', root)).status).toBe(200);
  });
});
