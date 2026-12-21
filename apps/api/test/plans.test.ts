import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/lib/password';
import { registerOrg, setTestPlan, setupTestApp, testClock, type TestApp } from './helpers';

/** Lo que abre cada plan, comprobado en la API (no solo en la web). */
const clock = testClock();
let t: TestApp;
let root: string;

beforeAll(async () => {
  t = await setupTestApp(clock);
  await t.pool.query('INSERT INTO platform_admins (email, name, password_hash) VALUES ($1, $2, $3)', ['root@planes.test', 'Root', await hashPassword('SuperClave12345', 4)]);
  root = (await t.call('POST', '/platform/login', undefined, { email: 'root@planes.test', password: 'SuperClave12345' })).body.token;
});
afterAll(async () => t?.teardown());

// Solo el código: algunos informes responden archivos, no JSON
const status = async (token: string, method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) =>
  (await t.app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(method === 'GET' ? {} : { payload: (body ?? {}) as object }) })).statusCode;

describe('Gratis', () => {
  it('abre préstamos, escáner, activos, personas, panel y calendario; lo demás responde «no incluido en tu plan»', async () => {
    const { token } = await registerOrg(t, 'Gratis SAS', 'empresa', undefined, 'gratis');
    for (const url of ['/assets', '/borrowers', '/loans', '/dashboard', '/categories', '/sites']) expect([url, await status(token, 'GET', url)]).toEqual([url, 200]);

    const closed: Array<[string, string, string]> = [
      ['GET', '/reservations', 'reservas'],
      ['GET', '/requests', 'solicitudes'],
      ['GET', '/maintenance', 'mantenimiento'],
      ['POST', '/assets/import', 'importacion'],
      ['GET', '/metrics', 'informes_exportacion'],
      ['GET', '/reports/inventario', 'informes_exportacion'],
      ['GET', '/privacy/requests', 'habeas_data'],
      ['GET', '/transfers', 'multisede'],
      ['GET', '/kiosks', 'autoservicio'],
      ['GET', '/insights', 'inteligencia'],
      ['POST', '/assistant/ask', 'asistente'],
      ['GET', '/zones', 'ubicacion'],
      ['GET', '/api-keys', 'api_webhooks'],
      ['GET', '/lockers', 'lockers'],
      ['PATCH', '/branding', 'marca_blanca'],
    ];
    for (const [m, url, feature] of closed) {
      const r = await t.call(m as 'GET', url, token, m === 'GET' ? undefined : {});
      expect([url, r.status, r.body?.error, r.body?.feature]).toEqual([url, 402, 'PLAN_FEATURE', feature]);
    }
    const r = await t.call('GET', '/lockers', token);
    expect(r.body).toMatchObject({ minimumPlan: 'empresarial' });
    expect(r.body.message).toContain('no está incluido en tu plan');
  });

  it('2 usuarios, 1 sede, sin WhatsApp ni fotos obligatorias', async () => {
    const { token } = await registerOrg(t, 'Pequeña', 'empresa', undefined, 'gratis');
    expect((await t.call('POST', '/users', token, { email: 'op1@pequena.co', name: 'Uno', role: 'operador', password: 'Operador123' })).status).toBe(201);
    const third = await t.call('POST', '/users', token, { email: 'op2@pequena.co', name: 'Dos', role: 'operador', password: 'Operador123' });
    expect(third.body).toMatchObject({ error: 'PLAN_LIMIT', metric: 'users', limit: 2 });
    expect((await t.call('POST', '/sites', token, { name: 'Bodega' })).status).toBe(402);

    expect((await t.call('PATCH', '/notifications/settings', token, { whatsapp: true })).body).toMatchObject({ error: 'PLAN_FEATURE', feature: 'avisos_whatsapp' });
    expect((await t.call('PATCH', '/notifications/settings', token, { email: true })).status).toBe(200);
    expect((await t.call('POST', '/categories', token, { name: 'Cámaras', defaultLoanHours: 24, requiresPhotos: true })).body).toMatchObject({ feature: 'fotos_firmas' });
    expect((await t.call('POST', '/categories', token, { name: 'Cámaras', defaultLoanHours: 24, requiresApproval: true })).body).toMatchObject({ feature: 'solicitudes' });
    expect((await t.call('POST', '/categories', token, { name: 'Cámaras', defaultLoanHours: 24 })).status).toBe(201);
  });
});

describe('Básico, Pro y Empresarial', () => {
  it('Básico abre reservas, informes y sedes; Pro suma autoservicio y API; Empresarial suma lockers y la auditoría', async () => {
    const { token, org } = await registerOrg(t, 'Escalera', 'empresa', undefined, 'basico');
    expect(await status(token, 'GET', '/reservations')).toBe(200);
    expect(await status(token, 'GET', '/reports/inventario')).toBe(200);
    expect(await status(token, 'POST', '/sites', { name: 'Bodega' })).toBe(201);
    expect(await status(token, 'PATCH', '/notifications/settings', { whatsapp: true })).toBe(200);
    expect(await status(token, 'GET', '/kiosks')).toBe(402);
    expect(await status(token, 'POST', '/categories', { name: 'Firmas', defaultLoanHours: 24, requiresSignature: true })).toBe(402);

    await setTestPlan(t, org.id, 'pro');
    expect(await status(token, 'GET', '/kiosks')).toBe(200);
    expect(await status(token, 'GET', '/api-keys')).toBe(200);
    expect(await status(token, 'POST', '/categories', { name: 'Firmas', defaultLoanHours: 24, requiresSignature: true })).toBe(201);
    expect(await status(token, 'GET', '/lockers')).toBe(402);
    expect((await t.call('GET', '/reports/auditoria', token)).body).toMatchObject({ feature: 'auditoria_exportacion' });

    await setTestPlan(t, org.id, 'empresarial');
    expect(await status(token, 'GET', '/lockers')).toBe(200);
    expect(await status(token, 'GET', '/reports/auditoria')).toBe(200);
  });
});

describe('bajar y volver a subir de plan', () => {
  it('no borra nada: lo de la sección queda cerrado y vuelve tal cual', async () => {
    const { token, org } = await registerOrg(t, 'Vaivén', 'empresa', undefined, 'pro');
    await t.call('POST', '/assets', token, { name: 'Taladro', code: 'T1' });
    const key = (await t.call('POST', '/api-keys', token, { name: 'ERP', scope: 'lectura' })).body;
    expect((await t.call('GET', '/assets', key.key)).status).toBe(200);

    await setTestPlan(t, org.id, 'gratis');
    expect((await t.call('GET', '/api-keys', token)).status).toBe(402);
    // La llave sigue guardada, pero el plan ya no incluye la API
    expect((await t.call('GET', '/assets', key.key)).body).toMatchObject({ error: 'PLAN_FEATURE', feature: 'api_webhooks' });
    expect((await t.call('GET', '/assets', token)).body.total).toBe(1);

    await setTestPlan(t, org.id, 'pro');
    expect((await t.call('GET', '/api-keys', token)).body.items.map((k: any) => k.name)).toEqual(['ERP']);
    expect((await t.call('GET', '/assets', key.key)).status).toBe(200);
  });

  it('el portal del prestatario se apaga sin autoservicio aunque estuviera encendido', async () => {
    const { token, org } = await registerOrg(t, 'Portal Plan', 'empresa', undefined, 'pro');
    await t.call('PATCH', '/portal/settings', token, { enabled: true });
    expect((await t.call('GET', `/portal/org/${org.slug}`)).status).toBe(200);
    await setTestPlan(t, org.id, 'basico');
    expect((await t.call('GET', `/portal/org/${org.slug}`)).status).toBe(404);
  });
});

describe('excepciones de la consola', () => {
  it('el super admin abre una sección a una organización puntual (piloto) y la puede cerrar', async () => {
    const { token, org } = await registerOrg(t, 'Piloto Lockers', 'empresa', undefined, 'gratis');
    expect(await status(token, 'GET', '/lockers')).toBe(402);
    const ok = await t.call('POST', `/platform/organizations/${org.id}/overrides`, root, { kind: 'feature', key: 'lockers', value: true, reason: 'Piloto de lockers' });
    expect(ok.status).toBe(201);
    expect(await status(token, 'GET', '/lockers')).toBe(200);
    expect((await t.call('GET', '/entitlements', token)).body.entitlements.enabledFeatures).toEqual(['lockers']);
    await t.call('POST', `/platform/overrides/${ok.body.id}/revoke`, root, { reason: 'Terminó el piloto' });
    expect(await status(token, 'GET', '/lockers')).toBe(402);
  });
});

describe('prueba de 14 días', () => {
  it('tiene todo lo del plan elegido al registrarse', async () => {
    const r = await t.call('POST', '/auth/register', undefined, {
      organizationName: 'Prueba Pro', sector: 'empresa', name: 'Dueña', email: 'prueba@pro.co', password: 'ClaveSegura1', trialPlan: 'pro',
    });
    expect(r.status).toBe(201);
    const e = (await t.call('GET', '/entitlements', r.body.token)).body;
    expect(e.plan).toBe('pro');
    expect((await t.pool.query('SELECT billing_status FROM organizations WHERE id = $1', [r.body.org.id])).rows[0].billing_status).toBe('prueba');
    expect(e.entitlements.enabledFeatures).toContain('autoservicio');
    expect(await status(r.body.token, 'GET', '/kiosks')).toBe(200);
  });
});

describe('panel', () => {
  it('no pide atender secciones que el plan no incluye', async () => {
    const { token, org } = await registerOrg(t, 'Panel Gratis', 'empresa', undefined, 'basico');
    const a = (await t.call('POST', '/assets', token, { name: 'Taladro' })).body;
    expect((await t.call('POST', `/assets/${a.id}/maintenance`, token, { reason: 'Revisión' })).status).toBe(201);
    const kinds = async () => (await t.call('GET', '/dashboard', token)).body.attention.map((x: any) => x.kind);
    expect(await kinds()).toContain('mantenimiento_abierto');
    await setTestPlan(t, org.id, 'gratis');
    expect(await kinds()).not.toContain('mantenimiento_abierto');
  });
});
