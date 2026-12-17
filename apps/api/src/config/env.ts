import { z } from 'zod';

/** Variables de entorno de la API, validadas al arrancar. Ver .env.example en la raíz. */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().url(),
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
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuración inválida de la API:\n${issues}`);
  }
  return parsed.data;
}
