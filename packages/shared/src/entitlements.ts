import type { Plan } from './types';

/**
 * Capacidades comerciales de cada plan: el único lugar donde se definen límites y secciones por plan.
 * La API es la autoridad (apps/api/src/modules/entitlements.ts); la web solo muestra lo que la API responde.
 * Nunca comparar `plan === 'pro'` en el código: preguntar por la capacidad (hasFeature, límites).
 */

/** Secciones que un plan puede abrir o cerrar. Lo esencial (activos, personas, préstamos, escáner, panel) no está aquí: siempre se incluye. */
export const FEATURES = [
  'reservas',
  'renovaciones',
  'solicitudes',
  'mantenimiento',
  'importacion',
  'informes_exportacion',
  'habeas_data',
  'multisede',
  'autoservicio',
  'inteligencia',
  'asistente',
  'ubicacion',
  'api_webhooks',
  'calendario_integraciones',
  'lockers',
  'marca_blanca',
  'auditoria_exportacion',
] as const;
export type Feature = (typeof FEATURES)[number];

export const FEATURE_LABEL: Record<Feature, string> = {
  reservas: 'Reservas',
  renovaciones: 'Renovaciones',
  solicitudes: 'Solicitudes y aprobaciones',
  mantenimiento: 'Mantenimiento',
  importacion: 'Importar desde Excel',
  informes_exportacion: 'Informes con exportación',
  habeas_data: 'Habeas Data',
  multisede: 'Varias sedes y traslados',
  autoservicio: 'Autoservicio (kiosco y portal)',
  inteligencia: 'Inteligencia (riesgos y compras)',
  asistente: 'Asistente con IA',
  ubicacion: 'Ubicación GPS y geocercas',
  api_webhooks: 'API y webhooks',
  calendario_integraciones: 'Integraciones de calendario',
  lockers: 'Lockers inteligentes',
  marca_blanca: 'Marca blanca y dominio propio',
  auditoria_exportacion: 'Exportar la auditoría',
};

export type SupportLevel = 'comunidad' | 'correo' | 'prioritario' | 'dedicado';

/** Límites de consumo. null = sin límite propio del plan (aplica el límite general de la instalación). */
export interface UsageLimits {
  assistantQuestionsPerDay: number | null;
  apiRequestsPerMinute: number | null;
  storageMb: number | null;
}

export interface IntegrationLimits {
  apiKeys: number | null;
  webhooks: number | null;
}

export interface PlanEntitlements {
  assetLimit: number;
  /** null = sin límite o pendiente de decisión comercial. */
  userLimit: number | null;
  siteLimit: number | null;
  enabledFeatures: Feature[];
  usageLimits: UsageLimits;
  supportLevel: SupportLevel;
  integrationLimits: IntegrationLimits;
}

const ALL = [...FEATURES];
const NO_USAGE_LIMITS: UsageLimits = { assistantQuestionsPerDay: null, apiRequestsPerMinute: null, storageMb: null };
const NO_INTEGRATION_LIMITS: IntegrationLimits = { apiKeys: null, webhooks: null };

/**
 * Valores actuales. MODO COMPATIBILIDAD: todos los planes abren todas las secciones y solo cambia el número de
 * activos, como antes de existir esta capa. Los demás límites quedan en null hasta que se decidan comercialmente.
 * Para repartir secciones por plan basta con cambiar `enabledFeatures` aquí (con sus pruebas).
 */
export const PLAN_ENTITLEMENTS: Record<Plan, PlanEntitlements> = {
  gratis: { assetLimit: 50, userLimit: null, siteLimit: null, enabledFeatures: ALL, usageLimits: NO_USAGE_LIMITS, supportLevel: 'comunidad', integrationLimits: NO_INTEGRATION_LIMITS },
  basico: { assetLimit: 500, userLimit: null, siteLimit: null, enabledFeatures: ALL, usageLimits: NO_USAGE_LIMITS, supportLevel: 'correo', integrationLimits: NO_INTEGRATION_LIMITS },
  pro: { assetLimit: 5000, userLimit: null, siteLimit: null, enabledFeatures: ALL, usageLimits: NO_USAGE_LIMITS, supportLevel: 'correo', integrationLimits: NO_INTEGRATION_LIMITS },
  empresarial: { assetLimit: 100000, userLimit: null, siteLimit: null, enabledFeatures: ALL, usageLimits: NO_USAGE_LIMITS, supportLevel: 'prioritario', integrationLimits: NO_INTEGRATION_LIMITS },
};

export const PLAN_ORDER: Plan[] = ['gratis', 'basico', 'pro', 'empresarial'];

/** Copia de lo que trae el plan, sin excepciones. */
export function getPlanEntitlements(plan: Plan): PlanEntitlements {
  return copy(PLAN_ENTITLEMENTS[plan]);
}

function copy(e: PlanEntitlements): PlanEntitlements {
  return { ...e, enabledFeatures: [...e.enabledFeatures], usageLimits: { ...e.usageLimits }, integrationLimits: { ...e.integrationLimits } };
}

/** Plan más barato que incluye la sección; null si ninguno. */
export function minimumPlanFor(feature: Feature): Plan | null {
  return PLAN_ORDER.find((p) => PLAN_ENTITLEMENTS[p].enabledFeatures.includes(feature)) ?? null;
}

/** Excepción comercial puesta por el super admin a una organización, con motivo y vigencia. */
export type OverrideKind = 'asset_limit' | 'user_limit' | 'site_limit' | 'feature' | 'usage_limit';
export const OVERRIDE_KINDS: OverrideKind[] = ['asset_limit', 'user_limit', 'site_limit', 'feature', 'usage_limit'];
export const OVERRIDE_LABEL: Record<OverrideKind, string> = {
  asset_limit: 'Límite de activos',
  user_limit: 'Límite de usuarios',
  site_limit: 'Límite de sedes',
  feature: 'Sección',
  usage_limit: 'Límite de consumo',
};

export interface EntitlementOverride {
  id: string;
  kind: OverrideKind;
  /** Sección (feature) o métrica (usage_limit); vacío en los límites. */
  key: string;
  /** Número para límites (null = sin límite); true/false para secciones. */
  value: number | boolean | null;
  reason: string;
  expiresAt: string | null;
  createdByName: string;
  createdAt: string;
  revokedAt: string | null;
  revokedByName: string | null;
  revokeReason: string | null;
}

/** Aplica las excepciones vigentes sobre lo del plan. Las de la misma clase y clave: gana la más reciente. */
export function applyOverrides(base: PlanEntitlements, overrides: Pick<EntitlementOverride, 'kind' | 'key' | 'value'>[]): PlanEntitlements {
  const out = copy(base);
  const features = new Set(out.enabledFeatures);
  for (const o of overrides) {
    if (o.kind === 'asset_limit' && typeof o.value === 'number') out.assetLimit = o.value;
    else if (o.kind === 'user_limit' && (typeof o.value === 'number' || o.value === null)) out.userLimit = o.value;
    else if (o.kind === 'site_limit' && (typeof o.value === 'number' || o.value === null)) out.siteLimit = o.value;
    else if (o.kind === 'feature' && (FEATURES as readonly string[]).includes(o.key)) {
      if (o.value === true) features.add(o.key as Feature);
      else if (o.value === false) features.delete(o.key as Feature);
    } else if (o.kind === 'usage_limit' && o.key in out.usageLimits && (typeof o.value === 'number' || o.value === null)) {
      out.usageLimits[o.key as keyof UsageLimits] = o.value;
    }
  }
  out.enabledFeatures = FEATURES.filter((f) => features.has(f));
  return out;
}

export interface OrganizationUsage {
  assets: number;
  users: number;
  sites: number;
  apiKeys: number;
  webhooks: number;
  assistantQuestionsToday: number;
}

/** Lo que responde GET /entitlements: capacidades efectivas, consumo y qué está cerca o por encima del límite. */
export interface OrganizationEntitlements {
  plan: Plan;
  entitlements: PlanEntitlements;
  usage: OrganizationUsage;
  /** Excepciones vigentes, sin el motivo interno. */
  overrides: Pick<EntitlementOverride, 'kind' | 'key' | 'value' | 'expiresAt'>[];
  /** Límites alcanzados o superados (por ejemplo tras bajar de plan): se bloquea crear más, nada se borra. */
  overLimit: Array<'assets' | 'users' | 'sites'>;
}

export type UsageMetric = 'assets' | 'users' | 'sites';

export function limitFor(e: PlanEntitlements, metric: UsageMetric): number | null {
  return metric === 'assets' ? e.assetLimit : metric === 'users' ? e.userLimit : e.siteLimit;
}

/** Un cambio comercial registrado (cambio manual, excepción, incidencia de pago). */
export interface BillingChange {
  id: string;
  orgId: string | null;
  orgName: string | null;
  actorKind: 'plataforma' | 'usuario' | 'sistema' | 'pasarela';
  actorName: string;
  action: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  reason: string | null;
  at: string;
}

export const BILLING_ACTION_LABEL: Record<string, string> = {
  cambio_manual: 'Cambio manual de la organización',
  excepcion_creada: 'Excepción comercial creada',
  excepcion_revocada: 'Excepción comercial revocada',
  incidencia_monto: 'Pago con monto que no coincide',
  suscripcion_liberada: 'Suscripción con tarjeta terminada liberada',
};
