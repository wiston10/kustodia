import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setupTestApp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => (t = await setupTestApp()));
afterAll(async () => t?.teardown());

describe('registro y sesión', () => {
  it('registrar crea la organización con la plantilla del sector', async () => {
    const { token, org } = await registerOrg(t, 'Clínica Norte', 'salud');
    expect(org).toMatchObject({ sector: 'salud', plan: 'gratis', assetLimit: 50, slug: 'clinica-norte' });
    const cats = await t.call('GET', '/categories', token);
    expect(cats.body.items.map((c: any) => c.name)).toContain('Sillas de ruedas');
  });

  it('valida la contraseña y el correo único', async () => {
    const weak = await t.call('POST', '/auth/register', undefined, {
      organizationName: 'X', sector: 'otro', name: 'Ana', email: 'a@b.co', password: '123',
    });
    expect(weak.status).toBe(400);
    const { email } = await registerOrg(t, 'Uno');
    const dup = await t.call('POST', '/auth/register', undefined, {
      organizationName: 'Dos', sector: 'otro', name: 'Ana', email: email.toUpperCase(), password: 'ClaveSegura1',
    });
    expect(dup.status).toBe(409);
  });

  it('login correcto, incorrecto y bloqueo por intentos', async () => {
    const { email } = await registerOrg(t, 'Empresa Login', 'empresa');
    const ok = await t.call('POST', '/auth/login', undefined, { email, password: 'ClaveSegura1' });
    expect(ok.status).toBe(200);
    expect(ok.body.user.role).toBe('owner');
    const bad = await t.call('POST', '/auth/login', undefined, { email: 'nadie@x.co', password: 'x' });
    expect(bad.status).toBe(401);
    for (let i = 0; i < 3; i++) await t.call('POST', '/auth/login', undefined, { email, password: 'mala' });
    const locked = await t.call('POST', '/auth/login', undefined, { email, password: 'ClaveSegura1' });
    expect(locked.status).toBe(429);
  });

  it('sin token no hay acceso', async () => {
    expect((await t.call('GET', '/assets')).status).toBe(401);
    expect((await t.call('GET', '/assets', 'token-falso')).status).toBe(401);
  });
});

describe('equipo y roles', () => {
  it('un operador presta pero no crea activos; un usuario desactivado pierde acceso', async () => {
    const { token } = await registerOrg(t, 'Roles SA', 'empresa');
    const op = await t.call('POST', '/users', token, { email: 'op@roles.co', name: 'Operador', role: 'operador', password: 'Operador123' });
    expect(op.status).toBe(201);
    const opToken = (await t.call('POST', '/auth/login', undefined, { email: 'op@roles.co', password: 'Operador123' })).body.token;

    expect((await t.call('POST', '/assets', opToken, { name: 'Taladro' })).status).toBe(403);
    expect((await t.call('GET', '/assets', opToken)).status).toBe(200);

    await t.call('PATCH', `/users/${op.body.id}`, token, { isActive: false });
    expect((await t.call('GET', '/assets', opToken)).status).toBe(401);
  });

  it('un admin no puede crear otro admin ni tocar al dueño', async () => {
    const { token, user } = await registerOrg(t, 'Jerarquía', 'empresa');
    await t.call('POST', '/users', token, { email: 'adm@j.co', name: 'Admin', role: 'admin', password: 'Admin12345' });
    const adm = (await t.call('POST', '/auth/login', undefined, { email: 'adm@j.co', password: 'Admin12345' })).body.token;
    expect((await t.call('POST', '/users', adm, { email: 'adm2@j.co', name: 'Admin2', role: 'admin', password: 'Admin12345' })).status).toBe(403);
    expect((await t.call('PATCH', `/users/${user.id}`, adm, { isActive: false })).status).toBe(403);
  });
});

describe('aislamiento entre organizaciones', () => {
  it('una organización no ve ni presta activos de otra', async () => {
    const a = await registerOrg(t, 'Org A', 'educacion');
    const b = await registerOrg(t, 'Org B', 'educacion');
    const asset = (await t.call('POST', '/assets', a.token, { name: 'Portátil A', code: 'COMP-1' })).body;
    await t.call('POST', '/borrowers', b.token, { code: '555', fullName: 'Persona B' });

    expect((await t.call('GET', `/assets/${asset.id}`, b.token)).status).toBe(404);
    expect((await t.call('GET', '/assets', b.token)).body.total).toBe(0);
    const steal = await t.call('POST', '/loans/checkout', b.token, { assetCode: 'COMP-1', borrowerCode: '555' });
    expect(steal.status).toBe(404);
    // Los códigos se pueden repetir entre organizaciones
    expect((await t.call('POST', '/assets', b.token, { name: 'Portátil B', code: 'COMP-1' })).status).toBe(201);
  });
});
