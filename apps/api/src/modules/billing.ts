import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Client } from '../db/db';
import { z } from 'zod';
import {
  addMonths, PAID_PLANS, PLAN_LABEL, planOffers, TRIAL_DAYS,
  type BillingProvider, type PaidPlan, type PublicPlans,
} from '@kustodia/shared';
import type { Db, Queryable } from '../db/db';
import type { Clock } from '../lib/clock';
import { AppError } from '../lib/errors';
import {
  createStripe, createWompi, stripePeriodEnd, verifyStripeSignature, verifyWompiEvent, wompiCheckoutUrl,
  type Fetch, type StripeConfig, type WompiConfig,
} from '../lib/gateways';
import { ROLES } from '../plugins/auth';
import { ctxOf } from './context';
import { toOrg, toPayment } from './mappers';
import { countAssets, expirePlans, syncAssetLimits } from './planService';
import { entitlementsForPlan } from './entitlements';
import { recordBillingChange } from './billingLog';

export interface BillingConfig {
  appUrl: string;
  prices: Record<PaidPlan, number>;
  /** Pasarela de mentira que aprueba todo: solo para probar el flujo sin claves. */
  simulated?: boolean;
  stripe?: StripeConfig;
  wompi?: WompiConfig;
  fetch?: Fetch;
  /** Enlaces de la app en App Store y Google Play, para la página principal. */
  storeLinks?: { ios?: string; android?: string };
  /** Enlace de «Contactar ventas» (mailto: o https). */
  salesContact?: string;
}

const DAY_MS = 86_400_000;
const paidPlan = z.enum(PAID_PLANS as [PaidPlan, ...PaidPlan[]]);

export function createBillingService(db: Db, clock: Clock, cfg: BillingConfig) {
  const doFetch = cfg.fetch ?? fetch;
  const stripe = cfg.stripe ? createStripe(cfg.stripe, doFetch) : null;
  const wompi = cfg.wompi ? createWompi(cfg.wompi, doFetch) : null;
  const providers: BillingProvider[] = [
    ...(wompi ? (['wompi'] as const) : []),
    ...(stripe ? (['stripe'] as const) : []),
    ...(cfg.simulated ? (['simulado'] as const) : []),
  ];

  const lockOrg = async (c: Queryable, orgId: string) =>
    (await c.query('SELECT * FROM organizations WHERE id = $1 FOR UPDATE', [orgId])).rows[0];

  /**
   * Tiempo ya ganado que se respeta al comprar `plan`. Si es el mismo plan, lo que falta; si es otro y estaba
   * pagado, lo equivalente en dinero (20 días de Básico valen menos días de Pro).
   */
  function creditUntil(org: any, plan: PaidPlan): Date {
    const now = clock.now();
    const left = org.plan_until ? new Date(org.plan_until).getTime() - now.getTime() : 0;
    if (left <= 0) return now;
    if (org.plan === plan) return new Date(org.plan_until);
    if (org.billing_status === 'prueba' || org.plan === 'gratis') return now;
    return new Date(now.getTime() + left * (cfg.prices[org.plan as PaidPlan] / cfg.prices[plan]));
  }

  async function setPlan(c: Queryable, org: any, v: { plan: PaidPlan; status: string; provider: BillingProvider | null; until: Date | null }) {
    await c.query(`UPDATE organizations SET plan = $2, billing_status = $3, billing_provider = $4, plan_until = $5 WHERE id = $1`, [
      org.id, v.plan, v.status, v.provider, v.until,
    ]);
    // El límite sale del plan, salvo una excepción vigente del super admin, que se conserva aunque cambie el plan.
    await syncAssetLimits(c, clock.now(), org.id);
  }

  /** Antes de cobrar: el plan nuevo debe alcanzar para los activos que ya hay (contando las excepciones). */
  async function assertFits(orgId: string, plan: PaidPlan) {
    const used = await countAssets(db.pool, orgId);
    const limit = (await entitlementsForPlan(db.pool, orgId, plan, clock.now())).assetLimit;
    if (used > limit) throw new AppError('PLAN_LIMIT', `Tienes ${used} activos y el plan ${PLAN_LABEL[plan]} permite ${limit}.`);
  }

  /**
   * Una suscripción con tarjeta que ya no cobra (cancelada o expirada en Stripe) se libera para poder pagar de otra forma.
   * Si sigue viva, aunque esté atrasada, se pide resolverla en Stripe para no cobrar dos veces.
   */
  async function assertNoLiveCardSubscription(org: any) {
    if (!org.stripe_subscription_id) return;
    if (!stripe) throw new AppError('CONFLICT', 'Ya tienes una suscripción con tarjeta. Cambia de plan o cancélala desde "Administrar suscripción".');
    const sub = await stripe.getSubscription(org.stripe_subscription_id);
    if (['canceled', 'incomplete_expired'].includes(sub.status)) {
      await db.pool.query('UPDATE organizations SET stripe_subscription_id = NULL WHERE id = $1 AND stripe_subscription_id = $2', [org.id, sub.id]);
      await recordBillingChange(db.pool, {
        orgId: org.id, actorKind: 'sistema', actorName: 'Kustodia', action: 'suscripcion_liberada',
        before: { stripeSubscription: sub.id, stripeStatus: sub.status }, at: clock.now(),
      });
      return;
    }
    if (['past_due', 'unpaid', 'incomplete'].includes(sub.status)) {
      throw new AppError('CONFLICT', 'Tu suscripción con tarjeta tiene un pago pendiente. Actualiza la tarjeta en "Administrar suscripción", o cancélala allí para pagar de otra forma.');
    }
    throw new AppError('CONFLICT', 'Ya tienes una suscripción con tarjeta. Cambia de plan o cancélala desde "Administrar suscripción".');
  }

  async function startTrial(c: Queryable, orgId: string, plan: PaidPlan) {
    const org = await lockOrg(c, orgId);
    if (org.trial_used) throw new AppError('CONFLICT', 'Tu organización ya usó la prueba gratis.');
    if (org.plan !== 'gratis') throw new AppError('CONFLICT', 'Ya tienes un plan activo.');
    await setPlan(c, org, { plan, status: 'prueba', provider: null, until: new Date(clock.now().getTime() + TRIAL_DAYS * DAY_MS) });
    await c.query('UPDATE organizations SET trial_used = TRUE WHERE id = $1', [orgId]);
  }

  /** Marca un pago como aprobado y extiende el plan. Repetirlo (webhook + regreso del navegador) no suma dos veces. */
  async function approve(c: Client, reference: string, providerId: string | null) {
    const orgId = (await c.query('SELECT org_id FROM payments WHERE reference = $1', [reference])).rows[0]?.org_id;
    if (!orgId) return;
    const org = await lockOrg(c, orgId);
    const p = (
      await c.query(
        `UPDATE payments SET status = 'aprobado', paid_at = $2, provider_id = $3 WHERE reference = $1 AND status <> 'aprobado' RETURNING *`,
        [reference, clock.now(), providerId]
      )
    ).rows[0];
    if (!p) return;
    await setPlan(c, org, { plan: p.plan, status: 'activa', provider: p.provider, until: addMonths(creditUntil(org, p.plan), p.months) });
  }

  async function applyWompi(t: any, expectedOrg?: string) {
    const p = (await db.pool.query(`SELECT * FROM payments WHERE reference = $1 AND provider = 'wompi'`, [String(t?.reference ?? '')])).rows[0];
    if (!p || (expectedOrg && p.org_id !== expectedOrg)) return null;
    if (t.status === 'APPROVED') {
      if (t.amount_in_cents !== p.amount_cop * 100 || t.currency !== p.currency) {
        // Queda registrado para el super admin (una sola vez aunque la pasarela insista) y el plan no se activa.
        await recordBillingChange(db.pool, {
          orgId: p.org_id, actorKind: 'pasarela', actorName: 'Wompi', action: 'incidencia_monto',
          before: { reference: p.reference, amountCop: p.amount_cop, currency: p.currency },
          after: { transaction: String(t.id), amountInCents: t.amount_in_cents, currency: t.currency },
          dedupeKey: `wompi-monto:${t.id}`, at: clock.now(),
        });
        throw new AppError('BAD_REQUEST', 'El monto pagado no coincide con el del plan.', { incident: true });
      }
      await db.tx((c) => approve(c, p.reference, String(t.id)));
    } else if (['DECLINED', 'ERROR', 'VOIDED'].includes(t.status)) {
      // Wompi permite reintentar con la misma referencia: un rechazo no impide aprobar después.
      await db.pool.query(`UPDATE payments SET status = 'rechazado', provider_id = $2 WHERE id = $1 AND status = 'pendiente'`, [p.id, String(t.id)]);
    }
    return t.status as string;
  }

  /** Lee la suscripción en Stripe y deja la organización igual. No depende del orden en que lleguen los eventos. */
  async function syncStripe(subscriptionId: string, expectedOrg?: string) {
    const sub = await stripe!.getSubscription(subscriptionId);
    const orgId = z.string().uuid().safeParse(sub.metadata?.org_id).data;
    const plan = paidPlan.safeParse(sub.metadata?.plan).data;
    if (!orgId || !plan || (expectedOrg && orgId !== expectedOrg)) return null; // suscripción de otro producto
    await db.tx(async (c) => {
      const org = await lockOrg(c, orgId);
      if (!org) return;
      if (['active', 'trialing'].includes(sub.status)) {
        const ending = Boolean(sub.cancel_at_period_end || sub.cancel_at);
        await setPlan(c, org, { plan, status: ending ? 'cancelada' : 'activa', provider: 'stripe', until: stripePeriodEnd(sub) });
      } else if (['canceled', 'incomplete_expired'].includes(sub.status)) {
        if (org.stripe_subscription_id !== sub.id) return;
        await c.query(
          `UPDATE organizations SET stripe_subscription_id = NULL,
                  billing_status = CASE WHEN billing_provider = 'stripe' THEN 'cancelada' ELSE billing_status END,
                  plan_until = CASE WHEN billing_provider = 'stripe' THEN least(coalesce(plan_until, $2), $2) ELSE plan_until END
            WHERE id = $1`,
          [orgId, clock.now()]
        );
        return;
      }
      // past_due / unpaid: no se extiende; si no paga en los días de gracia, el plan vence solo.
      await c.query('UPDATE organizations SET stripe_subscription_id = $2, stripe_customer_id = $3 WHERE id = $1', [orgId, sub.id, sub.customer]);
    });
    return { orgId, plan, status: sub.status as string };
  }

  async function recordStripeInvoice(orgId: string, plan: PaidPlan, invoiceId: string, amountCents: number) {
    const amount = Math.round(amountCents / 100);
    if (amount <= 0) return;
    await db.pool.query(
      `INSERT IGNORE INTO payments (org_id, provider, reference, plan, amount_cop, status, provider_id, paid_at)
       VALUES ($1,'stripe',$2,$3,$4,'aprobado',$2,$5)`,
      [orgId, invoiceId, plan, amount, clock.now()]
    );
  }

  return {
    providers,
    offers: () => planOffers(cfg.prices),
    storeLinks: { ios: cfg.storeLinks?.ios ?? null, android: cfg.storeLinks?.android ?? null },
    salesContact: cfg.salesContact ?? null,
    startTrial,

    async checkout(orgId: string, userId: string, input: { plan: PaidPlan; months: number; provider: BillingProvider }): Promise<{ url: string }> {
      if (!providers.includes(input.provider)) throw new AppError('BAD_REQUEST', 'Esa forma de pago no está disponible.');
      await expirePlans(db.pool, clock.now(), orgId);
      const org = (await db.pool.query('SELECT * FROM organizations WHERE id = $1', [orgId])).rows[0];
      const email = (await db.pool.query('SELECT email FROM users WHERE id = $1', [userId])).rows[0]?.email as string;
      await assertFits(orgId, input.plan);
      await assertNoLiveCardSubscription(org);

      if (input.provider === 'stripe') {
        // Lo que ya estaba pagado se respeta: Stripe empieza a cobrar cuando termina (exige 48 h como mínimo).
        const credit = creditUntil(org, input.plan);
        const trialEnd = credit.getTime() - clock.now().getTime() > 2 * DAY_MS + 3_600_000 ? Math.floor(credit.getTime() / 1000) : undefined;
        const metadata = { org_id: orgId, plan: input.plan };
        const s = await stripe!.createCheckout({
          mode: 'subscription',
          client_reference_id: orgId,
          ...(org.stripe_customer_id ? { customer: org.stripe_customer_id } : { customer_email: email }),
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'cop',
                unit_amount: cfg.prices[input.plan] * 100,
                recurring: { interval: 'month' },
                product_data: { name: 'Suscripción Kustodia' },
              },
            },
          ],
          metadata,
          subscription_data: { metadata, ...(trialEnd ? { trial_end: trialEnd } : {}) },
          success_url: `${cfg.appUrl}/?pago=stripe&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${cfg.appUrl}/?pago=cancelado`,
        });
        return { url: s.url };
      }

      const reference = `kst-${randomBytes(12).toString('hex')}`;
      const amount = cfg.prices[input.plan] * input.months;
      await db.pool.query(
        `INSERT INTO payments (org_id, provider, reference, plan, months, amount_cop, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [orgId, input.provider, reference, input.plan, input.months, amount, userId]
      );
      if (input.provider === 'simulado') {
        await db.tx((c) => approve(c, reference, 'simulado'));
        return { url: `${cfg.appUrl}/?pago=simulado` };
      }
      return {
        url: wompiCheckoutUrl(cfg.wompi!, { reference, amountInCents: amount * 100, redirectUrl: `${cfg.appUrl}/?pago=wompi`, email }),
      };
    },

    /** Al volver de la pasarela se consulta el pago directo: así funciona aunque el webhook tarde o no llegue (local). */
    async confirm(orgId: string, provider: 'stripe' | 'wompi', id: string): Promise<{ status: 'aprobado' | 'pendiente' | 'rechazado' }> {
      if (provider === 'wompi') {
        if (!wompi) throw new AppError('BAD_REQUEST', 'Wompi no está configurado.');
        const status = await applyWompi(await wompi.getTransaction(id), orgId);
        if (!status) throw new AppError('NOT_FOUND', 'Pago no encontrado.');
        return { status: status === 'APPROVED' ? 'aprobado' : status === 'PENDING' ? 'pendiente' : 'rechazado' };
      }
      if (!stripe) throw new AppError('BAD_REQUEST', 'Stripe no está configurado.');
      const s = await stripe.getCheckout(id);
      if (s.client_reference_id !== orgId) throw new AppError('NOT_FOUND', 'Pago no encontrado.');
      if (s.status !== 'complete' || !s.subscription) return { status: 'pendiente' };
      const r = await syncStripe(s.subscription, orgId);
      if (r && s.invoice && s.payment_status === 'paid') await recordStripeInvoice(orgId, r.plan, s.invoice, s.amount_total ?? 0);
      return { status: r && ['active', 'trialing'].includes(r.status) ? 'aprobado' : 'pendiente' };
    },

    async changeStripePlan(orgId: string, plan: PaidPlan) {
      const org = (await db.pool.query('SELECT * FROM organizations WHERE id = $1', [orgId])).rows[0];
      if (!stripe || !org.stripe_subscription_id) throw new AppError('CONFLICT', 'No tienes una suscripción con tarjeta.');
      await assertFits(orgId, plan);
      const sub = await stripe.getSubscription(org.stripe_subscription_id);
      const item = sub.items.data[0];
      const product = typeof item.price.product === 'string' ? item.price.product : item.price.product.id;
      await stripe.updateSubscription(sub.id, {
        items: [{ id: item.id, price_data: { currency: 'cop', unit_amount: cfg.prices[plan] * 100, recurring: { interval: 'month' }, product } }],
        metadata: { org_id: orgId, plan },
        // Si el cobro de la diferencia falla, Stripe deja el plan como estaba.
        proration_behavior: 'always_invoice',
        payment_behavior: 'error_if_incomplete',
      });
      await syncStripe(sub.id, orgId);
    },

    async portal(orgId: string): Promise<{ url: string }> {
      const org = (await db.pool.query('SELECT stripe_customer_id FROM organizations WHERE id = $1', [orgId])).rows[0];
      if (!stripe || !org.stripe_customer_id) throw new AppError('CONFLICT', 'No tienes una suscripción con tarjeta.');
      const s = await stripe.createPortal({ customer: org.stripe_customer_id, return_url: `${cfg.appUrl}/?pago=portal` });
      return { url: s.url };
    },

    async stripeWebhook(raw: string, signature: string | undefined) {
      if (!stripe || !cfg.stripe?.webhookSecret) throw new AppError('NOT_FOUND', 'Stripe no está configurado.');
      if (!verifyStripeSignature(raw, signature, cfg.stripe.webhookSecret, clock.now())) {
        throw new AppError('BAD_REQUEST', 'Firma inválida.');
      }
      const event = JSON.parse(raw);
      const o = event.data?.object ?? {};
      if (event.type === 'checkout.session.completed' && o.subscription) await syncStripe(o.subscription);
      if (/^customer\.subscription\.(created|updated|deleted)$/.test(event.type)) await syncStripe(o.id);
      if (event.type === 'invoice.paid') {
        const subId = o.subscription ?? o.parent?.subscription_details?.subscription;
        const r = subId ? await syncStripe(subId) : null;
        if (r) await recordStripeInvoice(r.orgId, r.plan, o.id, o.amount_paid ?? 0);
      }
    },

    async wompiWebhook(event: any) {
      if (!wompi || !cfg.wompi?.eventsSecret) throw new AppError('NOT_FOUND', 'Wompi no está configurado.');
      if (!verifyWompiEvent(event, cfg.wompi.eventsSecret)) throw new AppError('BAD_REQUEST', 'Firma inválida.');
      if (event.event !== 'transaction.updated') return;
      // La firma solo cubre algunos campos: la transacción completa se lee de Wompi.
      try {
        await applyWompi(await wompi.getTransaction(String(event.data.transaction.id)));
      } catch (e) {
        // Un monto que no coincide ya quedó como incidencia: se responde bien para que Wompi no reintente sin fin.
        if (e instanceof AppError && e.details?.incident) return;
        throw e;
      }
    },
  };
}
export type BillingService = ReturnType<typeof createBillingService>;

export async function billingRoutes(
  app: FastifyInstance,
  { db, billing, clock, allowSignup }: { db: Db; billing: BillingService; clock: Clock; allowSignup: boolean }
) {
  const owner = { preHandler: app.requireAuth(['owner']) };

  app.get('/public/plans', async (): Promise<PublicPlans> => ({
    plans: billing.offers(),
    trialDays: TRIAL_DAYS,
    signupOpen: allowSignup,
    providers: billing.providers,
    apps: billing.storeLinks,
  }));

  const summary = async (orgId: string) => {
    await expirePlans(db.pool, clock.now(), orgId);
    const org = (await db.pool.query('SELECT * FROM organizations WHERE id = $1', [orgId])).rows[0];
    const payments = await db.pool.query('SELECT * FROM payments WHERE org_id = $1 ORDER BY created_at DESC LIMIT 50', [orgId]);
    return {
      org: toOrg(org),
      assetsUsed: await countAssets(db.pool, orgId),
      hasCardSubscription: Boolean(org.stripe_subscription_id),
      payments: payments.rows.map(toPayment),
      plans: billing.offers(),
      providers: billing.providers,
      trialDays: TRIAL_DAYS,
      salesContact: billing.salesContact,
    };
  };

  app.get('/billing', { preHandler: app.requireAuth(ROLES.manage) }, async (req) => summary(req.user.orgId));

  app.post('/billing/trial', owner, async (req) => {
    const { plan } = z.object({ plan: z.enum(['basico', 'pro']) }).parse(req.body);
    await db.tx((c) => billing.startTrial(c, req.user.orgId, plan));
    return summary(req.user.orgId);
  });

  app.post('/billing/checkout', owner, async (req) => {
    const body = z
      .object({ plan: paidPlan, months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]).default(1), provider: z.enum(['stripe', 'wompi', 'simulado']) })
      .parse(req.body);
    const ctx = ctxOf(req);
    return billing.checkout(ctx.orgId, req.user.sub, body);
  });

  app.post('/billing/confirm', owner, async (req) => {
    const body = z.object({ provider: z.enum(['stripe', 'wompi']), id: z.string().min(3).max(200).regex(/^[\w-]+$/) }).parse(req.body);
    return { ...(await billing.confirm(req.user.orgId, body.provider, body.id)), ...(await summary(req.user.orgId)) };
  });

  app.post('/billing/change-plan', owner, async (req) => {
    const { plan } = z.object({ plan: paidPlan }).parse(req.body);
    await billing.changeStripePlan(req.user.orgId, plan);
    return summary(req.user.orgId);
  });

  app.post('/billing/portal', owner, async (req) => billing.portal(req.user.orgId));

  // Webhooks: sin sesión, se validan por firma. Stripe firma el cuerpo exacto, por eso aquí llega sin interpretar.
  await app.register(async (hooks) => {
    hooks.removeContentTypeParser('application/json');
    hooks.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    hooks.post('/billing/webhooks/stripe', async (req) => {
      await billing.stripeWebhook(String(req.body), req.headers['stripe-signature'] as string | undefined);
      return { received: true };
    });
    hooks.post('/billing/webhooks/wompi', async (req) => {
      let event: unknown;
      try {
        event = JSON.parse(String(req.body));
      } catch {
        throw new AppError('BAD_REQUEST', 'Cuerpo inválido.');
      }
      await billing.wompiWebhook(event);
      return { received: true };
    });
  });
}
