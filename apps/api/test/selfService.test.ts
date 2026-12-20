import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PHOTO, registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock();
let t: TestApp;
let owner: string;
let slug: string;
let ana: string;
let free: string;
let special: string;
const mails: any[] = [];
const inHours = (h: number) => new Date(clock.now().getTime() + h * 3_600_000).toISOString();
const open = async (id: string) => {
  const link = (await t.call('POST', `/borrowers/${id}/portal-link`, owner)).body.url as string;
  return t.call('POST', '/portal/link', undefined, { token: link.split('#')[1] });
};

beforeAll(async () => {
  t = await setupTestApp(clock, { messenger: { simulated: false, email: async (m) => void mails.push(m), whatsapp: null, defaultCountry: '57' } });
  const o = await registerOrg(t, 'Colegio Portal', 'educacion');
  owner = o.token;
  slug = o.org.slug;
  ana = (await t.call('POST', '/borrowers', owner, { code: '1001', fullName: 'Ana María Pérez Gómez', email: 'ana@x.co', cardCode: 'C9' })).body.id;
  await t.call('POST', '/borrowers', owner, { code: '1002', fullName: 'Beto Ruiz' });
  const cat = (await t.call('POST', '/categories', owner, { name: 'Especial', defaultLoanHours: 24, requiresApproval: true })).body.id;
  free = (await t.call('POST', '/assets', owner, { name: 'Balón', code: 'B1' })).body.id;
  special = (await t.call('POST', '/assets', owner, { name: 'Telescopio', code: 'T1', categoryId: cat })).body.id;
});
afterAll(async () => t?.teardown());

describe('portal del prestatario', () => {
  let token: string;

  it('apagado no deja entrar; el enlace sirve una sola vez', async () => {
    expect((await t.call('GET', `/portal/org/${slug}`)).status).toBe(404);
    expect((await t.call('POST', `/borrowers/${ana}/portal-link`, owner)).status).toBe(409);
    await t.call('PATCH', '/portal/settings', owner, { enabled: true });
    const url = (await t.call('POST', `/borrowers/${ana}/portal-link`, owner)).body.url as string;
    expect(url).toContain(`/portal/${slug}#`);
    const body = { token: url.split('#')[1] };
    token = (await t.call('POST', '/portal/link', undefined, body)).body.token;
    expect(token).toBeTruthy();
    expect((await t.call('POST', '/portal/link', undefined, body)).status).toBe(401);
  });

  it('el código por correo no revela quién existe, se agota y no se reutiliza', async () => {
    const ask = (document: string) => t.call('POST', '/portal/code', undefined, { slug, document });
    const known = await ask('1001');
    expect((await ask('no-existe')).body).toEqual(known.body);
    expect(mails).toHaveLength(1);
    const code = /\d{6}/.exec(mails[0].text)![0];
    const login = (c: string) => t.call('POST', '/portal/login', undefined, { slug, document: '1001', code: c });
    const wrong = code === '000000' ? '111111' : '000000';
    expect((await login(wrong)).status).toBe(401);
    expect((await login(code)).body.token).toBeTruthy();
    expect((await login(code)).status).toBe(401);
    await ask('1001');
    const second = /\d{6}/.exec(mails[1].text)![0];
    const wrong2 = second === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await login(wrong2);
    expect((await login(second)).status).toBe(401);
  });

  it('una sesión del portal no sirve para nada del equipo, ni al revés', async () => {
    for (const path of ['/borrowers', '/assets', '/loans', '/requests', '/organization']) expect((await t.call('GET', path, token)).status).toBe(403);
    expect((await t.call('GET', '/portal/me', owner)).status).toBe(403);
  });

  it('pide, un administrador aprueba y queda reservado; se le avisa', async () => {
    await t.call('PATCH', '/notifications/settings', owner, { email: true });
    const cat = await t.call('GET', '/portal/assets?search=tele', token);
    expect(cat.body.items).toEqual([expect.objectContaining({ id: special, requiresApproval: true })]);
    const r = await t.call('POST', '/portal/requests', token, { assetId: special, startsAt: inHours(2), endsAt: inHours(20) });
    expect(r.body).toMatchObject({ status: 'pendiente', source: 'portal', borrowerName: 'Ana María Pérez Gómez' });
    await t.call('POST', `/requests/${r.body.id}/approve`, owner, {});
    const me = (await t.call('GET', '/portal/me', token)).body;
    expect(me.reservations).toHaveLength(1);
    expect(me.requests[0].status).toBe('aprobada');
    const log = (await t.call('GET', '/notifications', owner)).body.items;
    expect(log[0]).toMatchObject({ kind: 'solicitud', recipient: 'ana@x.co' });
  });

  it('con aprobación automática reserva solo lo que no exige visto bueno, y los choques van a una persona', async () => {
    await t.call('PATCH', '/portal/settings', owner, { autoApprove: true });
    const ask = (assetId: string, from: number, to: number, tk = token) => t.call('POST', '/portal/requests', tk, { assetId, startsAt: inHours(from), endsAt: inHours(to) });
    expect((await ask(free, 1, 5)).body.status).toBe('aprobada');
    expect((await ask(special, 30, 40)).body.status).toBe('pendiente');
    const beto = (await t.call('GET', '/borrowers', owner)).body.items.find((b: any) => b.code === '1002').id;
    const other = (await open(beto)).body.token;
    expect((await ask(free, 2, 4, other)).body.status).toBe('pendiente');
  });

  it('renueva y reporta daños solo de lo propio', async () => {
    clock.advanceHours(1.5);
    const loan = (await t.call('POST', '/loans/checkout', owner, { assetCode: 'B1', borrowerCode: '1001' })).body;
    expect(loan.dueAt).toBe(inHours(3.5)); // la fecha que pidió
    const beto = (await t.call('GET', '/borrowers', owner)).body.items.find((b: any) => b.code === '1002').id;
    const other = (await open(beto)).body.token;
    expect((await t.call('POST', `/portal/loans/${loan.id}/renew`, other, { endsAt: inHours(9) })).status).toBe(404);
    expect((await t.call('POST', `/portal/loans/${loan.id}/renew`, token, { endsAt: inHours(9) })).body.status).toBe('aprobada');
    expect((await t.call('GET', '/portal/me', token)).body.loans[0].dueAt).toBe(inHours(9));
    clock.advanceHours(10);
    expect((await t.call('POST', `/portal/loans/${loan.id}/renew`, token, { endsAt: inHours(9) })).body.status).toBe('pendiente'); // ya venció
    expect((await t.call('POST', `/portal/loans/${loan.id}/damage`, token, { note: 'Se desinfló', photos: [PHOTO] })).status).toBe(201);
  });

  it('cerrar sesiones y desactivar a la persona cortan el acceso', async () => {
    clock.advanceHours(1);
    await t.call('POST', `/borrowers/${ana}/portal-logout`, owner);
    expect((await t.call('GET', '/portal/me', token)).status).toBe(401);
    const again = (await open(ana)).body.token;
    expect((await t.call('GET', '/portal/me', again)).status).toBe(200);
    await t.call('PATCH', `/borrowers/${ana}`, owner, { isActive: false });
    expect((await t.call('GET', '/portal/me', again)).status).toBe(401);
    await t.call('PATCH', `/borrowers/${ana}`, owner, { isActive: true });
  });
});

describe('kiosco', () => {
  it('presta y devuelve sin personal, con las reglas de siempre, y se puede apagar', async () => {
    const made = (await t.call('POST', '/kiosks', owner, { name: 'Entrada' })).body;
    const k = made.url.split('#')[1];
    await t.call('POST', '/assets', owner, { name: 'Cable', code: 'C1' });
    const who = await t.call('POST', '/kiosk/identify', k, { code: '1002' });
    expect(who.body).toMatchObject({ code: '1002', shortName: 'Beto R.', blocked: false, loans: [] });
    expect((await t.call('POST', '/kiosk/identify', k, { code: 'C9' })).body.shortName).toBe('Ana P.');
    expect((await t.call('GET', '/kiosk/assets/C1', k)).body).toMatchObject({ name: 'Cable', status: 'disponible' });

    const out = await t.call('POST', '/kiosk/checkout', k, { assetCode: 'C1', borrowerCode: '1002', dueAt: inHours(9999) });
    expect(out.status).toBe(201);
    expect(out.body.dueAt).toBe(inHours(24)); // la fecha no la elige quien pide
    expect((await t.call('POST', '/kiosk/return', k, { assetCode: 'C1' })).body).toMatchObject({ assetName: 'Cable', late: false });

    clock.advanceHours(48);
    expect((await t.call('POST', '/kiosk/checkout', k, { assetCode: 'T1', borrowerCode: '1002' })).body.error).toBe('APPROVAL_REQUIRED');
    expect((await t.call('POST', '/kiosk/requests', k, { assetCode: 'T1', borrowerCode: '1002' })).status).toBe(201);
    for (const path of ['/borrowers', '/requests', '/portal/me']) expect((await t.call('GET', path, k)).status).toBeGreaterThanOrEqual(401);
    expect((await t.call('GET', '/audit', owner)).body.items.map((e: any) => e.actorKind)).toContain('kiosco');

    await t.call('DELETE', `/kiosks/${made.kiosk.id}`, owner);
    expect((await t.call('GET', '/kiosk/me', k)).status).toBe(401);
  });
});
