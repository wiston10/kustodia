import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
beforeAll(async () => (t = await setupTestApp(clock, { requireDynamicCode: true })));
afterAll(async () => t?.teardown());

describe('clave dinámica', () => {
  it('exige la clave vigente, de un solo uso, y vence a los 45 s', async () => {
    const { email } = await registerOrg(t, 'Colegio Clave');
    const creds = { email, password: 'ClaveSegura1' };

    expect((await t.call('POST', '/auth/login', undefined, creds)).status).toBe(400);

    const c1 = (await t.call('POST', '/auth/dynamic-code')).body;
    expect(c1).toMatchObject({ required: true, expiresInSeconds: 45 });
    expect(c1.code).toMatch(/^\d{4}$/);
    // Las claves van de 1000 a 9999: "0000" siempre es incorrecta
    expect((await t.call('POST', '/auth/login', undefined, { ...creds, dynamicCodeId: c1.id, dynamicCode: '0000' })).status).toBe(400);
    // El intento fallido consumió el reto: ni con la clave correcta sirve de nuevo
    expect((await t.call('POST', '/auth/login', undefined, { ...creds, dynamicCodeId: c1.id, dynamicCode: c1.code })).status).toBe(400);

    const c2 = (await t.call('POST', '/auth/dynamic-code')).body;
    const ok = await t.call('POST', '/auth/login', undefined, { ...creds, dynamicCodeId: c2.id, dynamicCode: c2.code });
    expect(ok.status).toBe(200);
    expect((await t.call('POST', '/auth/login', undefined, { ...creds, dynamicCodeId: c2.id, dynamicCode: c2.code })).status).toBe(400);

    const c3 = (await t.call('POST', '/auth/dynamic-code')).body;
    clock.advanceHours(46 / 3600);
    expect((await t.call('POST', '/auth/login', undefined, { ...creds, dynamicCodeId: c3.id, dynamicCode: c3.code })).status).toBe(400);
  });
});

describe('Face ID / huella (WebAuthn)', () => {
  it('entrega opciones de registro al usuario con sesión y opciones de login sin sesión', async () => {
    const { token, user } = await registerOrg(t, 'Clínica Bio', 'salud');
    expect((await t.call('POST', '/auth/passkeys/register/options')).status).toBe(401);
    const reg = await t.call('POST', '/auth/passkeys/register/options', token);
    expect(reg.status).toBe(200);
    expect(reg.body).toMatchObject({ rp: { id: 'localhost', name: 'Kustodia' }, user: { name: user.email } });
    expect(reg.body.authenticatorSelection).toMatchObject({ userVerification: 'required', residentKey: 'required' });

    const login = await t.call('POST', '/auth/passkeys/login/options');
    expect(login.status).toBe(200);
    expect(login.body.challengeId).toBeTruthy();
    expect(login.body.options.rpId).toBe('localhost');
    expect((await t.call('GET', '/auth/passkeys', token)).body).toEqual([]);
  });

  it('rechaza respuestas falsas o llaves desconocidas', async () => {
    const { token } = await registerOrg(t, 'Empresa Bio', 'empresa');
    await t.call('POST', '/auth/passkeys/register/options', token);
    const fake = { id: 'abc', rawId: 'abc', type: 'public-key', response: { clientDataJSON: 'x', attestationObject: 'y' } };
    expect((await t.call('POST', '/auth/passkeys/register/verify', token, { response: fake })).status).toBe(400);

    const { challengeId } = (await t.call('POST', '/auth/passkeys/login/options')).body;
    const r = await t.call('POST', '/auth/passkeys/login/verify', undefined, { challengeId, response: fake });
    expect(r.status).toBe(401);
    // El reto ya se usó
    expect((await t.call('POST', '/auth/passkeys/login/verify', undefined, { challengeId, response: fake })).status).toBe(400);
  });
});
