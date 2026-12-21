import { createHash, createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PLAN_PRICES_COP } from '@kustodia/shared';
import { billingConfig, loadConfig } from '../src/config/env';
import { formEncode, wompiIntegrity } from '../src/lib/gateways';
import { registerOrg, setupTestApp, testClock, type TestApp } from './helpers';

const STRIPE_HOOK = 'whsec_de_prueba';
const WOMPI_EVENTS = 'test_events_secreto';
const clock = testClock();

/** Pasarelas falsas: responden lo que el test deja en estos mapas. */
const wompiTx = new Map<string, any>();
const stripeSubs = new Map<string, any>();
const stripeSessions = new Map<string, any>();
const stripeCalls: Array<{ path: string; body: URLSearchParams }> = [];
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  const { pathname, hostname } = new URL(url);
  const id = pathname.split('/').pop()!;
  let data: any;
  if (hostname === 'sandbox.wompi.co') data = wompiTx.has(id) ? { data: wompiTx.get(id) } : null;
  else if (init.method === 'POST') {
    const body = new URLSearchParams(String(init.body));
    stripeCalls.push({ path: pathname, body });
    // Cambio de plan: Stripe guarda la metadata nueva en la suscripción
    if (pathname.startsWith('/v1/subscriptions/') && stripeSubs.has(id)) {
      const sub = stripeSubs.get(id);
      stripeSubs.set(id, { ...sub, metadata: { ...sub.metadata, plan: body.get('metadata[plan]') ?? sub.metadata.plan } });
      data = stripeSubs.get(id);
    } else data = { id: 'x', url: 'https://checkout.stripe.test/sesion' };
  } else data = pathname.includes('/subscriptions/') ? stripeSubs.get(id) : stripeSessions.get(id);
  return new Response(JSON.stringify(data ?? { error: { message: 'no existe' } }), { status: data ? 200 : 404 });
}) as unknown as typeof fetch;

let t: TestApp;
beforeAll(async () => {
  t = await setupTestApp(clock, {
    billing: {
      appUrl: 'http://localhost:3000',
      prices: DEFAULT_PLAN_PRICES_COP,
      simulated: true,
      stripe: { secretKey: 'sk_test_falsa', webhookSecret: STRIPE_HOOK },
      wompi: { publicKey: 'pub_test_falsa', integritySecret: 'test_integrity_falso', eventsSecret: WOMPI_EVENTS },
      fetch: fakeFetch,
    },
  });
});
afterAll(async () => t?.teardown());

const me = async (token: string) => (await t.call('GET', '/auth/me', token)).body.org;
const days = (iso: string) => (new Date(iso).getTime() - clock.now().getTime()) / 86_400_000;

function wompiEvent(tx: any, secret = WOMPI_EVENTS) {
  const timestamp = Math.floor(clock.now().getTime() / 1000);
  const checksum = createHash('sha256').update(`${tx.id}${tx.status}${tx.amount_in_cents}${timestamp}${secret}`).digest('hex');
  return {
    event: 'transaction.updated',
    data: { transaction: tx },
    timestamp,
    signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'], checksum },
  };
}
function stripeEvent(type: string, object: any, secret = STRIPE_HOOK) {
  const payload = JSON.stringify({ type, data: { object } });
  const ts = Math.floor(clock.now().getTime() / 1000);
  const v1 = createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
  return t.app.inject({
    method: 'POST', url: '/api/v1/billing/webhooks/stripe', payload,
    headers: { 'content-type': 'application/json', 'stripe-signature': `t=${ts},v1=${v1}` },
  });
}

describe('registro autoservicio y prueba gratis', () => {
  it('muestra los planes sin iniciar sesión', async () => {
    const r = await t.call('GET', '/public/plans');
    expect(r.body.plans.map((p: any) => p.plan)).toEqual(['gratis', 'basico', 'pro', 'empresarial']);
    expect(r.body).toMatchObject({ signupOpen: true, trialDays: 14, providers: ['wompi', 'stripe', 'simulado'] });
  });

  it('registra con prueba de Pro y solo las categorías elegidas; al vencer vuelve a gratis', async () => {
    const r = await t.call('POST', '/auth/register', undefined, {
      organizationName: 'Prueba SAS', sector: 'empresa', name: 'Ana Ruiz', email: 'ana@prueba.co', password: 'ClaveSegura1',
      categories: ['Radios', 'Llaves'], trialPlan: 'pro',
    });
    expect(r.status).toBe(201);
    expect(r.body.org).toMatchObject({ plan: 'pro', assetLimit: 5000, billing: { status: 'prueba', trialUsed: true } });
    expect((await t.call('GET', '/categories', r.body.token)).body.items.map((c: any) => c.name)).toEqual(['Llaves', 'Radios']);
    expect((await t.call('POST', '/billing/trial', r.body.token, { plan: 'basico' })).status).toBe(409);

    clock.advanceHours(14 * 24 + 1);
    await t.app.jobs.run();
    expect((await t.pool.query('SELECT plan FROM organizations WHERE id = $1', [r.body.org.id])).rows[0].plan).toBe('gratis');
    const fresh = (await t.call('POST', '/auth/login', undefined, { email: 'ana@prueba.co', password: 'ClaveSegura1' })).body;
    expect(fresh.org).toMatchObject({ plan: 'gratis', assetLimit: 50, billing: { status: 'ninguna', until: null, trialUsed: true } });
  });

  it('solo el dueño compra', async () => {
    const { token } = await registerOrg(t, 'Permisos', undefined, undefined, 'gratis');
    await t.call('POST', '/users', token, { email: 'adm@permisos.co', name: 'Admin', role: 'admin', password: 'Admin12345' });
    const adm = (await t.call('POST', '/auth/login', undefined, { email: 'adm@permisos.co', password: 'Admin12345' })).body.token;
    expect((await t.call('GET', '/billing', adm)).status).toBe(200);
    expect((await t.call('POST', '/billing/checkout', adm, { plan: 'pro', provider: 'simulado' })).status).toBe(403);
  });
});

describe('Wompi', () => {
  it('firma como en la documentación oficial', () => {
    expect(wompiIntegrity('sk8-438k4-xmxm392-sn2m', 2490000, 'COP', 'prod_integrity_Z5mMke9x0k8gpErbDqwrJXMqsI6SFli6')).toBe(
      '37c8407747e595535433ef8f6a811d853cd943046624a0ec04662b17bbf33bf5'
    );
  });

  it('el pago aprobado activa el plan una sola vez y renovar suma tiempo', async () => {
    const { token } = await registerOrg(t, 'Wompi SA', undefined, undefined, 'gratis');
    const buy = async (plan: string, months = 1) => {
      const { body } = await t.call('POST', '/billing/checkout', token, { plan, months, provider: 'wompi' });
      return new URL(body.url).searchParams;
    };
    const q = await buy('basico');
    expect(q.get('amount-in-cents')).toBe('4900000');
    const tx = { id: 'tx-1', status: 'APPROVED', amount_in_cents: 4900000, currency: 'COP', reference: q.get('reference') };
    wompiTx.set('tx-1', tx);

    expect((await t.call('POST', '/billing/webhooks/wompi', undefined, wompiEvent(tx, 'otro'))).status).toBe(400);
    expect((await me(token)).plan).toBe('gratis');
    expect((await t.call('POST', '/billing/webhooks/wompi', undefined, wompiEvent(tx))).status).toBe(200);
    const first = await me(token);
    expect(first).toMatchObject({ plan: 'basico', assetLimit: 500, billing: { status: 'activa', provider: 'wompi' } });
    expect(days(first.billing.until)).toBeGreaterThan(27);

    const again = await t.call('POST', '/billing/confirm', token, { provider: 'wompi', id: 'tx-1' });
    expect(again.body.status).toBe('aprobado');
    expect((await me(token)).billing.until).toBe(first.billing.until);

    const q2 = await buy('basico', 3);
    wompiTx.set('tx-2', { ...tx, id: 'tx-2', amount_in_cents: 14700000, reference: q2.get('reference') });
    await t.call('POST', '/billing/confirm', token, { provider: 'wompi', id: 'tx-2' });
    expect(days((await me(token)).billing.until)).toBeGreaterThan(115);
  });

  it('rechaza montos alterados y pagos de otra organización', async () => {
    const a = await registerOrg(t, 'Monto', undefined, undefined, 'gratis');
    const b = await registerOrg(t, 'Ajena', undefined, undefined, 'gratis');
    const url = (await t.call('POST', '/billing/checkout', a.token, { plan: 'pro', provider: 'wompi' })).body.url;
    const tx = { id: 'tx-3', status: 'APPROVED', amount_in_cents: 100, currency: 'COP', reference: new URL(url).searchParams.get('reference') };
    wompiTx.set('tx-3', tx);
    expect((await t.call('POST', '/billing/confirm', b.token, { provider: 'wompi', id: 'tx-3' })).status).toBe(404);
    expect((await t.call('POST', '/billing/confirm', a.token, { provider: 'wompi', id: 'tx-3' })).status).toBe(400);
    expect((await me(a.token)).plan).toBe('gratis');
  });

  it('al vencer el pago hay 3 días de gracia y luego vuelve a gratis', async () => {
    const { token } = await registerOrg(t, 'Vence', undefined, undefined, 'gratis');
    await t.call('POST', '/billing/checkout', token, { plan: 'pro', provider: 'simulado' });
    const { billing } = await me(token);
    clock.advanceHours(days(billing.until) * 24 + 24);
    await t.app.jobs.run();
    const org = async () => (await t.pool.query(`SELECT plan FROM organizations WHERE name = 'Vence'`)).rows[0].plan;
    expect(await org()).toBe('pro');
    clock.advanceHours(49);
    await t.app.jobs.run();
    expect(await org()).toBe('gratis');
  });
});

describe('Stripe', () => {
  it('codifica los formularios anidados', () => {
    expect(decodeURIComponent(formEncode({ a: [{ b: 1 }], c: { d: true }, e: undefined }).toString())).toBe('a[0][b]=1&c[d]=true');
  });

  it('suscribe, registra la factura, respeta la cancelación y rechaza firmas falsas', async () => {
    const { token, org } = await registerOrg(t, 'Stripe Inc', undefined, undefined, 'gratis');
    expect((await t.call('POST', '/billing/checkout', token, { plan: 'pro', provider: 'stripe' })).body.url).toContain('stripe.test');
    const sent = stripeCalls.at(-1)!.body;
    expect(sent.get('line_items[0][price_data][unit_amount]')).toBe('14900000');
    expect(sent.get('subscription_data[metadata][org_id]')).toBe(org.id);

    const end = Math.floor(clock.now().getTime() / 1000) + 30 * 86_400;
    const sub = { id: 'sub_1', status: 'active', customer: 'cus_1', metadata: { org_id: org.id, plan: 'pro' }, items: { data: [{ current_period_end: end }] } };
    stripeSubs.set('sub_1', sub);
    const invoice = { id: 'in_1', amount_paid: 14900000, parent: { subscription_details: { subscription: 'sub_1' } } };

    expect((await stripeEvent('invoice.paid', invoice, 'falso')).statusCode).toBe(400);
    expect((await me(token)).plan).toBe('gratis');
    expect((await stripeEvent('invoice.paid', invoice)).statusCode).toBe(200);
    await stripeEvent('invoice.paid', invoice);
    const b = (await t.call('GET', '/billing', token)).body;
    expect(b).toMatchObject({ hasCardSubscription: true, org: { plan: 'pro', assetLimit: 5000, billing: { provider: 'stripe', status: 'activa' } } });
    expect(b.payments).toHaveLength(1);
    expect(b.payments[0]).toMatchObject({ amountCop: 149000, status: 'aprobado' });

    // Con suscripción activa no se cobra dos veces por otro medio
    expect((await t.call('POST', '/billing/checkout', token, { plan: 'pro', provider: 'wompi' })).status).toBe(409);

    stripeSubs.set('sub_1', { ...sub, cancel_at_period_end: true });
    await stripeEvent('customer.subscription.updated', { id: 'sub_1' });
    expect((await me(token)).billing.status).toBe('cancelada');

    stripeSubs.set('sub_1', { ...sub, status: 'canceled' });
    await stripeEvent('customer.subscription.deleted', { id: 'sub_1' });
    expect(await me(token)).toMatchObject({ plan: 'gratis', billing: { status: 'ninguna' } });
  });
});

describe('configuración', () => {
  const base = { DATABASE_URL: 'mysql://u:p@h/db', API_JWT_SECRET: 'x'.repeat(32) };
  it('trata lo vacío como ausente y no deja simular pagos con claves reales', () => {
    const c = billingConfig(loadConfig({ ...base, STRIPE_SECRET_KEY: '', PLAN_PRICES_COP: 'pro:200000' }));
    expect(c.stripe).toBeUndefined();
    expect(c.prices).toMatchObject({ basico: 49000, pro: 200000 });
    expect(() => billingConfig(loadConfig({ ...base, BILLING_SIMULATED: 'true', WOMPI_PUBLIC_KEY: 'pub_prod_x', WOMPI_INTEGRITY_SECRET: 'y' }))).toThrow(/simul/i);
  });

  it('«Contactar ventas» acepta solo mailto: o https y es opcional', () => {
    expect(billingConfig(loadConfig({ ...base, SALES_CONTACT_URL: '' })).salesContact).toBeUndefined();
    expect(billingConfig(loadConfig({ ...base, SALES_CONTACT_URL: 'mailto:ventas@kustodia.co' })).salesContact).toBe('mailto:ventas@kustodia.co');
    expect(billingConfig(loadConfig({ ...base, SALES_CONTACT_URL: 'https://wa.me/573000000000' })).salesContact).toBe('https://wa.me/573000000000');
    expect(() => loadConfig({ ...base, SALES_CONTACT_URL: 'javascript:alert(1)' })).toThrow(/SALES_CONTACT_URL/);
    expect(() => loadConfig({ ...base, SALES_CONTACT_URL: 'http://inseguro.co' })).toThrow(/SALES_CONTACT_URL/);
  });
});

describe('cambios de plan y casos difíciles', () => {
  const end = () => Math.floor(clock.now().getTime() / 1000) + 30 * 86_400;
  const subscribe = async (name: string, plan: string, subId: string) => {
    const r = await registerOrg(t, name, undefined, undefined, 'gratis');
    const sub = { id: subId, status: 'active', customer: `cus_${subId}`, metadata: { org_id: r.org.id, plan }, items: { data: [{ id: `si_${subId}`, price: { product: 'prod_k' }, current_period_end: end() }] } };
    stripeSubs.set(subId, sub);
    await stripeEvent('customer.subscription.created', { id: subId });
    return r;
  };

  it('Stripe: subir y bajar de plan cobra o abona la diferencia en Stripe', async () => {
    const { token } = await subscribe('Cambia SAS', 'basico', 'sub_cambia');
    expect((await me(token)).plan).toBe('basico');
    const up = await t.call('POST', '/billing/change-plan', token, { plan: 'pro' });
    expect(up.status).toBe(200);
    const sent = stripeCalls.at(-1)!;
    expect(sent.path).toBe('/v1/subscriptions/sub_cambia');
    expect(sent.body.get('items[0][price_data][unit_amount]')).toBe('14900000');
    expect(sent.body.get('proration_behavior')).toBe('always_invoice');
    expect(sent.body.get('payment_behavior')).toBe('error_if_incomplete');
    expect(up.body.org).toMatchObject({ plan: 'pro', assetLimit: 5000, billing: { provider: 'stripe', status: 'activa' } });
    const down = await t.call('POST', '/billing/change-plan', token, { plan: 'basico' });
    expect(down.body.org).toMatchObject({ plan: 'basico', assetLimit: 500 });
  });

  it('no deja pasar a un plan donde no caben los activos que ya hay', async () => {
    const { token, org } = await subscribe('Grande SAS', 'pro', 'sub_grande');
    await t.pool.query(`INSERT INTO assets (org_id, code, name) SELECT $1, CONCAT('G', seq), 'Activo' FROM seq_1_to_501`, [org.id]);
    const r = await t.call('POST', '/billing/change-plan', token, { plan: 'basico' });
    expect(r.status).toBe(402);
    expect(r.body.message).toMatch(/501 activos/);
    expect((await me(token)).plan).toBe('pro');
  });

  it('el tiempo pagado se convierte por precio al cambiar de plan con pago anticipado', async () => {
    const { token } = await registerOrg(t, 'Credito SA', undefined, undefined, 'gratis');
    await t.call('POST', '/billing/checkout', token, { plan: 'pro', provider: 'simulado' });
    const proDays = days((await me(token)).billing.until);
    await t.call('POST', '/billing/checkout', token, { plan: 'basico', provider: 'simulado' });
    // Lo que quedaba de Pro vale 149.000/49.000 veces más días de Básico, más el mes comprado
    const expected = proDays * (149000 / 49000) + 28;
    expect(days((await me(token)).billing.until)).toBeGreaterThan(expected);
  });

  it('el tiempo pagado por adelantado pasa a Stripe como días sin cobro', async () => {
    const { token } = await registerOrg(t, 'Pasa a tarjeta', undefined, undefined, 'gratis');
    await t.call('POST', '/billing/checkout', token, { plan: 'basico', provider: 'simulado' });
    await t.call('POST', '/billing/checkout', token, { plan: 'pro', provider: 'stripe' });
    const trialEnd = Number(stripeCalls.at(-1)!.body.get('subscription_data[trial_end]'));
    const credit = (trialEnd * 1000 - clock.now().getTime()) / 86_400_000;
    expect(credit).toBeGreaterThan(8); // ~30 días de Básico = ~10 días de Pro
    expect(credit).toBeLessThan(11);
  });

  it('una tarjeta atrasada pide resolverla en Stripe; una ya cancelada se libera para pagar de otra forma', async () => {
    const { token, org } = await subscribe('Atrasada SAS', 'pro', 'sub_atrasada');
    stripeSubs.set('sub_atrasada', { ...stripeSubs.get('sub_atrasada'), status: 'past_due' });
    const late = await t.call('POST', '/billing/checkout', token, { plan: 'pro', provider: 'wompi' });
    expect(late.status).toBe(409);
    expect(late.body.message).toMatch(/pago pendiente/);

    stripeSubs.set('sub_atrasada', { ...stripeSubs.get('sub_atrasada'), status: 'canceled' });
    const ok = await t.call('POST', '/billing/checkout', token, { plan: 'pro', provider: 'wompi' });
    expect(ok.status).toBe(200);
    expect((await t.pool.query('SELECT stripe_subscription_id FROM organizations WHERE id = $1', [org.id])).rows[0].stripe_subscription_id).toBeNull();
    const logged = await t.pool.query(`SELECT action FROM billing_changes WHERE org_id = $1`, [org.id]);
    expect(logged.rows.map((r: any) => r.action)).toEqual(['suscripcion_liberada']);
  });

  it('un monto alterado queda como incidencia una sola vez y Wompi no reintenta sin fin', async () => {
    const { token, org } = await registerOrg(t, 'Incidencia SA', undefined, undefined, 'gratis');
    const url = (await t.call('POST', '/billing/checkout', token, { plan: 'basico', provider: 'wompi' })).body.url;
    const tx = { id: 'tx-mal', status: 'APPROVED', amount_in_cents: 500, currency: 'COP', reference: new URL(url).searchParams.get('reference') };
    wompiTx.set('tx-mal', tx);
    expect((await t.call('POST', '/billing/webhooks/wompi', undefined, wompiEvent(tx))).status).toBe(200);
    expect((await t.call('POST', '/billing/webhooks/wompi', undefined, wompiEvent(tx))).status).toBe(200);
    expect((await t.call('POST', '/billing/confirm', token, { provider: 'wompi', id: 'tx-mal' })).status).toBe(400);
    const rows = (await t.pool.query(`SELECT action, actor_kind, new_values FROM billing_changes WHERE org_id = $1`, [org.id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'incidencia_monto', actor_kind: 'pasarela', new_values: { transaction: 'tx-mal', amountInCents: 500 } });
    expect((await me(token)).plan).toBe('gratis');
  });
});
