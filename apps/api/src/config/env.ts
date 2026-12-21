import { z } from 'zod';
import { parsePlanPrices } from '@kustodia/shared';
import type { MessengerConfig } from '../lib/messenger';
import type { BillingConfig } from '../modules/billing';

const flag = (def: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(def)
    .transform((v) => v === 'true');
const optional = z.string().trim().min(1).optional();

/** Variables de entorno de la API, validadas al arrancar. Ver .env.example en la raíz. */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Los hostings Node.js (Hostinger) dan el puerto en PORT
  API_PORT: z.coerce.number().int().positive().default(Number(process.env.PORT) || 4000),
  API_HOST: z.string().default('0.0.0.0'),
  /** Carpeta de la web compilada: la API la sirve (un solo sitio Node.js, como en Hostinger). */
  WEB_DIST_DIR: optional,
  /** Aplicar las migraciones al arrancar (en Docker lo hace el contenedor antes de arrancar). */
  MIGRATE_ON_START: flag('false'),
  /** Correr las tareas cada minuto dentro del proceso. Apágalo si las corre un cron con JOBS_TOKEN. */
  JOBS_IN_PROCESS: flag('true'),
  JOBS_TOKEN: z.string().min(32, 'JOBS_TOKEN debe tener al menos 32 caracteres').optional(),
  DATABASE_URL: z.string().url().refine((u) => /^(mysql|mariadb):\/\//.test(u), 'DATABASE_URL debe empezar con mysql://'),
  API_JWT_SECRET: z.string().min(32, 'API_JWT_SECRET debe tener al menos 32 caracteres'),
  API_JWT_EXPIRES_IN: z.string().default('12h'),
  API_CORS_ORIGIN: z.string().default(''),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(11),
  /** Permitir que cualquiera cree una organización (registro público). */
  ALLOW_SIGNUP: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Clave dinámica de 4 dígitos en el login. */
  DYNAMIC_CODE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Face ID / huella (WebAuthn): dominio de la web y su URL exacta (varias separadas por coma). */
  WEBAUTHN_RP_ID: z.string().default('localhost'),
  WEBAUTHN_ORIGIN: z.string().default('http://localhost:3000'),
  /** URL pública de la web: regreso de los pagos y enlaces de los avisos. */
  APP_URL: z.string().url().default('http://localhost:3000').transform((u) => u.replace(/\/$/, '')),
  PLAN_PRICES_COP: optional,
  /** Enlaces de la app publicada, para los botones de descarga de la página principal. */
  APP_STORE_URL: z.string().url().startsWith('https://').optional(),
  PLAY_STORE_URL: z.string().url().startsWith('https://').optional(),
  /** Botón «Contactar ventas» de Plan y facturación: mailto:ventas@… o un enlace https (WhatsApp, formulario). Vacío = sin botón. */
  SALES_CONTACT_URL: z
    .string()
    .trim()
    .refine((u) => /^mailto:[^\s@]+@[^\s@]+$/.test(u) || /^https:\/\/\S+$/.test(u), 'SALES_CONTACT_URL debe ser mailto:correo o un enlace https://')
    .optional(),
  BILLING_SIMULATED: flag('false'),
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  WOMPI_PUBLIC_KEY: optional,
  WOMPI_INTEGRITY_SECRET: optional,
  WOMPI_EVENTS_SECRET: optional,
  /** Webhooks a http y redes privadas: solo para desarrollo. */
  WEBHOOKS_ALLOW_PRIVATE: flag('false'),
  /** simulado: los avisos se registran pero no se envían. real: salen por SMTP y WhatsApp. */
  NOTIFY_MODE: z.enum(['simulado', 'real']).default('simulado'),
  SMTP_HOST: optional,
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: optional,
  SMTP_PASS: optional,
  SMTP_FROM: optional,
  WHATSAPP_TOKEN: optional,
  WHATSAPP_PHONE_ID: optional,
  WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v26.0'),
  WHATSAPP_LANGUAGE: z.string().default('es'),
  WHATSAPP_TEMPLATE_DUE: z.string().default('kustodia_por_vencer'),
  WHATSAPP_TEMPLATE_OVERDUE: z.string().default('kustodia_vencido'),
  WHATSAPP_DEFAULT_COUNTRY: z.string().regex(/^\d{1,3}$/).default('57'),
  /** Asistente con IA. Sin clave, responde en modo básico. */
  ANTHROPIC_API_KEY: optional,
  ASSISTANT_MODEL: z.string().default('claude-opus-5-5'),
  ASSISTANT_DAILY_LIMIT: z.coerce.number().int().min(1).default(100),
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  // docker-compose pasa las variables sin definir como texto vacío: cuentan como ausentes.
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== '')));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuración inválida de la API:\n${issues}`);
  }
  return parsed.data;
}

/** Arma la configuración de cobro y detecta combinaciones peligrosas antes de arrancar. */
export function billingConfig(c: AppConfig): BillingConfig {
  if (Boolean(c.WOMPI_PUBLIC_KEY) !== Boolean(c.WOMPI_INTEGRITY_SECRET)) {
    throw new Error('Wompi necesita WOMPI_PUBLIC_KEY y WOMPI_INTEGRITY_SECRET.');
  }
  const live = c.STRIPE_SECRET_KEY?.includes('_live_') || c.WOMPI_PUBLIC_KEY?.startsWith('pub_prod_');
  if (c.BILLING_SIMULATED && live) throw new Error('BILLING_SIMULATED=true regala los planes: no se puede usar con claves reales de Stripe o Wompi.');
  return {
    appUrl: c.APP_URL,
    prices: parsePlanPrices(c.PLAN_PRICES_COP),
    simulated: c.BILLING_SIMULATED,
    storeLinks: { ios: c.APP_STORE_URL, android: c.PLAY_STORE_URL },
    salesContact: c.SALES_CONTACT_URL,
    ...(c.STRIPE_SECRET_KEY ? { stripe: { secretKey: c.STRIPE_SECRET_KEY, webhookSecret: c.STRIPE_WEBHOOK_SECRET } } : {}),
    ...(c.WOMPI_PUBLIC_KEY && c.WOMPI_INTEGRITY_SECRET
      ? { wompi: { publicKey: c.WOMPI_PUBLIC_KEY, integritySecret: c.WOMPI_INTEGRITY_SECRET, eventsSecret: c.WOMPI_EVENTS_SECRET } }
      : {}),
  };
}

export function messengerConfig(c: AppConfig): MessengerConfig {
  if (c.SMTP_HOST && !c.SMTP_FROM) throw new Error('Define SMTP_FROM, por ejemplo: Kustodia <avisos@tudominio.com>');
  if (Boolean(c.WHATSAPP_TOKEN) !== Boolean(c.WHATSAPP_PHONE_ID)) throw new Error('WhatsApp necesita WHATSAPP_TOKEN y WHATSAPP_PHONE_ID.');
  return {
    simulated: c.NOTIFY_MODE === 'simulado',
    defaultCountry: c.WHATSAPP_DEFAULT_COUNTRY,
    ...(c.SMTP_HOST && c.SMTP_FROM
      ? { smtp: { host: c.SMTP_HOST, port: c.SMTP_PORT, secure: c.SMTP_PORT === 465, user: c.SMTP_USER, pass: c.SMTP_PASS, from: c.SMTP_FROM } }
      : {}),
    ...(c.WHATSAPP_TOKEN && c.WHATSAPP_PHONE_ID
      ? {
          whatsapp: {
            token: c.WHATSAPP_TOKEN, phoneId: c.WHATSAPP_PHONE_ID, version: c.WHATSAPP_API_VERSION, language: c.WHATSAPP_LANGUAGE,
            templates: { por_vencer: c.WHATSAPP_TEMPLATE_DUE, vencido: c.WHATSAPP_TEMPLATE_OVERDUE },
          },
        }
      : {}),
  };
}
