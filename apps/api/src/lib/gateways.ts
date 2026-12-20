import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from './errors';

/** Clientes mínimos de Stripe y Wompi sobre HTTP. `fetch` se inyecta para poder probarlos sin red. */
export type Fetch = typeof fetch;

export interface StripeConfig {
  secretKey: string;
  webhookSecret?: string;
}
export interface WompiConfig {
  publicKey: string;
  integritySecret: string;
  eventsSecret?: string;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function safeEqualHex(a: string, b: string) {
  const x = Buffer.from(a.toLowerCase());
  const y = Buffer.from(b.toLowerCase());
  return x.length === y.length && timingSafeEqual(x, y);
}

async function readJson(res: Response, gateway: string): Promise<any> {
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw new AppError('GATEWAY', `${gateway} no pudo procesar la solicitud${data?.error?.message ? `: ${data.error.message}` : '.'}`);
  }
  return data;
}

async function request(doFetch: Fetch, gateway: string, url: string, init: RequestInit = {}) {
  let res: Response;
  try {
    res = await doFetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new AppError('GATEWAY', `No hubo respuesta de ${gateway}. Intenta de nuevo en un momento.`);
  }
  return readJson(res, gateway);
}

// ---------------------------------------------------------------- Stripe

/** { a: { b: 1 }, c: [x] } → a[b]=1&c[0]=x, el formato de formulario que pide Stripe. */
export function formEncode(value: unknown, prefix = '', out = new URLSearchParams()): URLSearchParams {
  if (value === undefined || value === null) return out;
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) formEncode(v, prefix ? `${prefix}[${k}]` : k, out);
  } else out.append(prefix, String(value));
  return out;
}

export function createStripe(cfg: StripeConfig, doFetch: Fetch) {
  const call = (method: 'GET' | 'POST', path: string, body?: unknown) =>
    request(doFetch, 'Stripe', `https://api.stripe.com/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${cfg.secretKey}`,
        ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: body ? formEncode(body).toString() : undefined,
    });
  return {
    createCheckout: (body: unknown) => call('POST', '/checkout/sessions', body),
    getCheckout: (id: string) => call('GET', `/checkout/sessions/${encodeURIComponent(id)}`),
    getSubscription: (id: string) => call('GET', `/subscriptions/${encodeURIComponent(id)}`),
    updateSubscription: (id: string, body: unknown) => call('POST', `/subscriptions/${encodeURIComponent(id)}`, body),
    createPortal: (body: unknown) => call('POST', '/billing_portal/sessions', body),
  };
}
export type Stripe = ReturnType<typeof createStripe>;

/** Valida la cabecera Stripe-Signature (esquema v1, tolerancia de 5 minutos). */
export function verifyStripeSignature(payload: string, header: string | undefined, secret: string, now: Date): boolean {
  if (!header) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  if (!t || Math.abs(now.getTime() / 1000 - Number(t)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
  return parts.some(([k, v]) => k === 'v1' && v && safeEqualHex(v, expected));
}

/** Fin del periodo pagado: desde la API "basil" (2025-03-31) viene en cada ítem, antes en la suscripción. */
export function stripePeriodEnd(sub: any): Date | null {
  const ends = [...(sub.items?.data ?? []).map((i: any) => i.current_period_end), sub.current_period_end].filter(Boolean) as number[];
  return ends.length ? new Date(Math.min(...ends) * 1000) : null;
}

// ---------------------------------------------------------------- Wompi

export function wompiIntegrity(reference: string, amountInCents: number, currency: string, secret: string) {
  return sha256(`${reference}${amountInCents}${currency}${secret}`);
}

export function wompiCheckoutUrl(cfg: WompiConfig, p: { reference: string; amountInCents: number; redirectUrl: string; email?: string }) {
  const q = new URLSearchParams({
    'public-key': cfg.publicKey,
    currency: 'COP',
    'amount-in-cents': String(p.amountInCents),
    reference: p.reference,
    'signature:integrity': wompiIntegrity(p.reference, p.amountInCents, 'COP', cfg.integritySecret),
    'redirect-url': p.redirectUrl,
    ...(p.email ? { 'customer-data:email': p.email } : {}),
  });
  return `https://checkout.wompi.co/p/?${q}`;
}

/** Firma de los eventos: valores de signature.properties + timestamp + secreto de eventos, en SHA256. */
export function verifyWompiEvent(event: any, secret: string): boolean {
  const props = event?.signature?.properties;
  const checksum = event?.signature?.checksum;
  if (!Array.isArray(props) || !props.length || typeof checksum !== 'string') return false;
  const values = props.map((path) => String(path).split('.').reduce((o: any, k) => o?.[k], event.data));
  if (values.some((v) => v === undefined)) return false;
  return safeEqualHex(sha256(`${values.join('')}${event.timestamp}${secret}`), checksum);
}

export function createWompi(cfg: WompiConfig, doFetch: Fetch) {
  const base = cfg.publicKey.startsWith('pub_prod_') ? 'https://production.wompi.co/v1' : 'https://sandbox.wompi.co/v1';
  return {
    async getTransaction(id: string) {
      return (await request(doFetch, 'Wompi', `${base}/transactions/${encodeURIComponent(id)}`)).data;
    },
  };
}
