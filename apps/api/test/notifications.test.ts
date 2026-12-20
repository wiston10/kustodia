import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dueNotice, normalizePhone, resolveNotify } from '@kustodia/shared';
import { createMessenger, type Messenger } from '../src/lib/messenger';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const clock = testClock(); // 10:00 a. m. en Bogotá
const sent: Array<{ channel: string; to: string; text: string }> = [];
let failEmail = false;
const messenger: Messenger = {
  simulated: false,
  defaultCountry: '57',
  email: async (m) => {
    if (failEmail) throw new Error('buzón caído');
    sent.push({ channel: 'email', to: m.to, text: m.text });
  },
  whatsapp: async (m) => void sent.push({ channel: 'whatsapp', to: m.to, text: `${m.template}|${m.params.join('|')}` }),
};
let t: TestApp;
let token: string;
beforeAll(async () => {
  t = await setupTestApp(clock, { messenger });
  token = (await registerOrg(t, 'Avisa', 'empresa')).token;
  await t.call('POST', '/borrowers', token, { code: '1', fullName: 'Ana', email: 'ana@x.co', phone: '300 123 4567' });
  await t.call('POST', '/assets', token, { name: 'Taladro', code: 'T-1' });
});
afterAll(async () => t?.teardown());
const run = async () => {
  sent.length = 0;
  await t.app.jobs.run();
  return sent.map((s) => s.channel);
};

describe('avisos de vencimiento', () => {
  it('apagados por defecto; encendidos avisan antes, después y sin repetir', async () => {
    const dueAt = new Date(clock.now().getTime() + 4 * 24 * 3_600_000).toISOString();
    await t.call('POST', '/loans/checkout', token, { assetCode: 'T-1', borrowerCode: '1', dueAt });
    clock.advanceHours(3 * 24 + 1);
    expect(await run()).toEqual([]);

    const s = await t.call('PATCH', '/notifications/settings', token, { email: true, whatsapp: true, overdueEveryDays: 2, maxOverdue: 2 });
    expect(s.body).toMatchObject({ settings: { email: true, hoursBefore: 24 }, channels: { email: 'listo', whatsapp: 'listo' } });
    expect(await run()).toEqual(['email', 'whatsapp']);
    expect(sent[0]).toMatchObject({ to: 'ana@x.co' });
    expect(sent[1].to).toBe('573001234567');
    expect(sent[1].text).toContain('por_vencer|Ana|Taladro (T-1)|');
    expect(await run()).toEqual([]); // no se repite

    clock.advanceHours(24); // una hora después de vencer
    expect(await run()).toEqual(['email', 'whatsapp']);
    expect(sent[0].text).toContain('venció');
    clock.advanceHours(24);
    expect(await run()).toEqual([]);
    clock.advanceHours(24);
    expect(await run()).toEqual(['email', 'whatsapp']);
    clock.advanceHours(5 * 24); // ya llegó al máximo de 2
    expect(await run()).toEqual([]);
  });

  it('reintenta si falla y no envía si ya devolvieron', async () => {
    await t.call('POST', '/loans/return', token, { assetCode: 'T-1' });
    const ss = (await t.call('GET', '/sanctions', token)).body.items;
    for (const s of ss) await t.call('POST', `/sanctions/${s.id}/lift`, token);
    await t.call('PATCH', '/notifications/settings', token, { whatsapp: false });
    await t.call('POST', '/loans/checkout', token, { assetCode: 'T-1', borrowerCode: '1', dueAt: new Date(clock.now().getTime() + 3_600_000).toISOString() });
    clock.advanceHours(0.75);
    failEmail = true;
    expect(await run()).toEqual([]);
    let last = (await t.call('GET', '/notifications', token)).body.items[0];
    expect(last).toMatchObject({ status: 'pendiente', error: 'buzón caído' });
    failEmail = false;
    await t.call('POST', '/loans/return', token, { assetCode: 'T-1' });
    clock.advanceHours(1);
    expect(await run()).toEqual([]);
    last = (await t.call('GET', '/notifications', token)).body.items[0];
    expect(last.status).toBe('cancelado');
  });

  it('avisa al dueño antes de que termine la prueba', async () => {
    const r = await t.call('POST', '/auth/register', undefined, {
      organizationName: 'En prueba', sector: 'otro', name: 'Luis', email: 'luis@prueba.co', password: 'ClaveSegura1', trialPlan: 'basico',
    });
    expect(r.status).toBe(201);
    clock.advanceHours(12 * 24);
    await run();
    expect(sent).toEqual([expect.objectContaining({ to: 'luis@prueba.co', text: expect.stringContaining('prueba gratis del plan Básico') })]);
    expect(await run()).toEqual([]);
  });

  it('el mensaje de prueba va al correo de quien lo pide', async () => {
    const own = await registerOrg(t, 'Prueba aviso', 'otro', 'yo@aviso.co');
    expect((await t.call('POST', '/notifications/test', own.token, { channel: 'email' })).body).toMatchObject({ status: 'enviado', recipient: 'yo@aviso.co' });
    expect((await t.call('POST', '/notifications/test', own.token, { channel: 'whatsapp', phone: 'abc' })).status).toBe(400);
  });
});

describe('reglas y canales', () => {
  it('los préstamos cortos avisan a la mitad del tiempo', () => {
    const at = new Date('2026-12-16T10:00:00Z');
    const due = new Date('2026-12-16T14:00:00Z');
    const s = resolveNotify({});
    expect(dueNotice({ checkedOutAt: at, dueAt: due }, s, 15, new Date('2026-12-16T11:00:00Z'))).toBeNull();
    expect(dueNotice({ checkedOutAt: at, dueAt: due }, s, 15, new Date('2026-12-16T12:00:00Z'))).toEqual({ kind: 'por_vencer' });
    expect(dueNotice({ checkedOutAt: at, dueAt: due }, s, 15, new Date('2026-12-16T14:10:00Z'))).toBeNull();
  });
  it('normaliza celulares', () => {
    expect(['300 123 4567', '+57 3001234567', '0034 600111222', '123'].map((p) => normalizePhone(p))).toEqual(['573001234567', '573001234567', '34600111222', null]);
  });
  it('arma la petición de WhatsApp con plantilla', async () => {
    let req: any;
    const m = createMessenger(
      { simulated: false, defaultCountry: '57', whatsapp: { token: 'tok', phoneId: '99', version: 'v26.0', language: 'es', templates: { por_vencer: 'a', vencido: 'b' } } },
      (async (url: string, init: RequestInit) => ((req = { url, body: JSON.parse(String(init.body)) }), new Response('{}'))) as unknown as typeof fetch
    );
    await m.whatsapp!({ to: '57300', template: 'vencido', params: ['Ana'] });
    expect(req.url).toBe('https://graph.facebook.com/v26.0/99/messages');
    expect(req.body.template).toEqual({ name: 'b', language: { code: 'es' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ana' }] }] });
  });
});
