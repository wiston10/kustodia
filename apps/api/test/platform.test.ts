import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/lib/password';
import { registerOrg, setupTestApp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await setupTestApp();
  await t.pool.query('INSERT INTO platform_admins (email, name, password_hash) VALUES ($1, $2, $3)', [
    'root@kustodia.test', 'Root', await hashPassword('SuperClave12345', 4),
  ]);
});
afterAll(async () => t?.teardown());

describe('super admin de la plataforma', () => {
  it('ve todas las organizaciones y puede suspender una', async () => {
    const a = await registerOrg(t, 'Hospital Sur', 'salud');
    await registerOrg(t, 'Cowork Centro', 'coworking');

    const bad = await t.call('POST', '/platform/login', undefined, { email: 'root@kustodia.test', password: 'mala' });
    expect(bad.status).toBe(401);
    const login = await t.call('POST', '/platform/login', undefined, { email: 'ROOT@kustodia.test', password: 'SuperClave12345' });
    expect(login.status).toBe(200);
    const root = login.body.token as string;

    const list = await t.call('GET', '/platform/organizations', root);
    expect(list.status).toBe(200);
    expect(list.body.map((o: any) => o.name)).toEqual(expect.arrayContaining(['Hospital Sur', 'Cowork Centro']));
    expect(list.body.find((o: any) => o.name === 'Hospital Sur')).toMatchObject({ users: 1, ownerEmail: a.email, isActive: true });

    // Todo cambio manual exige motivo
    expect((await t.call('PATCH', `/platform/organizations/${a.org.id}`, root, { isActive: false })).status).toBe(400);
    const up = await t.call('PATCH', `/platform/organizations/${a.org.id}`, root, { plan: 'pro', assetLimit: 500, isActive: false, reason: 'Piloto acordado con ventas' });
    expect(up.body).toMatchObject({ plan: 'pro', assetLimit: 500, isActive: false });

    // La organización suspendida pierde acceso de inmediato y no puede volver a entrar
    expect((await t.call('GET', '/auth/me', a.token)).status).toBe(401);
    expect((await t.call('POST', '/auth/login', undefined, { email: a.email, password: 'ClaveSegura1' })).status).toBe(403);
  });

  it('separa los tokens de organización y de plataforma', async () => {
    const a = await registerOrg(t, 'Empresa X', 'empresa');
    expect((await t.call('GET', '/platform/organizations', a.token)).status).toBe(403);
    expect((await t.call('GET', '/platform/organizations')).status).toBe(401);
    const root = (await t.call('POST', '/platform/login', undefined, { email: 'root@kustodia.test', password: 'SuperClave12345' })).body.token;
    expect((await t.call('GET', '/assets', root)).status).toBe(403);
  });
});
