import type { Plan } from './types';

/**
 * Capacidades comerciales de cada plan: el único lugar donde se definen límites y secciones por plan.
 * La API es la autoridad (apps/api/src/modules/entitlements.ts); la web solo muestra lo que la API responde.
 * Nunca comparar `plan === 'pro'` en el código: preguntar por la capacidad (hasFeature, límites).
 */

/**
 * Secciones que un plan puede abrir o cerrar. Lo esencial no está aquí y siempre se incluye: préstamos y devoluciones
 * con QR, escáner, activos, personas, lector de carnet, panel, calendario (ver CORE_SECTIONS) y avisos por correo.
 */
export const FEATURES = [
  'reservas',
  'renovaciones',
  'solicitudes',
  'mantenimiento',
  'incidencias',
  'importacion',
  'informes_exportacion',
  'habeas_data',
  'multisede',
  'autoservicio',
  'inteligencia',
  'asistente',
  'ubicacion',
  'api_webhooks',
  'avisos_whatsapp',
  'fotos_firmas',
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
  incidencias: 'Incidencias',
  importacion: 'Importar desde Excel',
  informes_exportacion: 'Informes con exportación',
  habeas_data: 'Habeas Data',
  multisede: 'Varias sedes y traslados',
  autoservicio: 'Autoservicio (kiosco y portal)',
  inteligencia: 'Inteligencia (riesgos y compras)',
  asistente: 'Asistente con IA',
  ubicacion: 'Ubicación GPS y geocercas',
  api_webhooks: 'API y webhooks',
  avisos_whatsapp: 'Avisos por WhatsApp',
  fotos_firmas: 'Fotos y firmas obligatorias en la entrega',
  lockers: 'Lockers inteligentes',
  marca_blanca: 'Marca blanca y dominio propio',
  auditoria_exportacion: 'Exportar toda la auditoría',
};

/** Qué hace cada sección, en una frase: se muestra al entrar a una sección cerrada y en la tabla de precios. */
export const FEATURE_DESCRIPTION: Record<Feature, string> = {
  reservas: 'Aparta un activo para una fecha y evita que otro se lo lleve ese día.',
  renovaciones: 'Extiende la fecha de devolución de un préstamo sin devolverlo y volverlo a prestar.',
  solicitudes: 'Las personas piden activos y alguien del equipo aprueba antes de entregar.',
  mantenimiento: 'Lleva el historial de reparaciones, costos y proveedores de cada activo.',
  incidencias: 'Daños, pérdidas y robos como casos con responsable, fecha límite, seguimiento y cierre.',
  importacion: 'Carga cientos de activos o personas de una vez desde un archivo de Excel.',
  informes_exportacion: 'Indicadores de uso y retrasos, con informes descargables en Excel y PDF.',
  habeas_data: 'Política de datos, autorizaciones, solicitudes de titulares y anonimización (Ley 1581).',
  multisede: 'Varias sedes con su propio inventario y traslados de activos entre ellas.',
  autoservicio: 'Kiosco para prestar y devolver sin personal, y portal donde cada persona ve y pide lo suyo.',
  inteligencia: 'Señala a quién suele devolver tarde y qué categorías conviene comprar.',
  asistente: 'Pregunta en lenguaje natural quién tiene qué, qué está vencido o qué comprar.',
  ubicacion: 'Guarda dónde se entregó cada activo, zonas permitidas y rastreadores GPS.',
  api_webhooks: 'Conecta Kustodia con tu ERP u otros sistemas por API y avisos automáticos.',
  avisos_whatsapp: 'Recordatorios de devolución por WhatsApp, además del correo.',
  fotos_firmas: 'Exige fotos del activo, firma y foto de quien recoge al entregar.',
  lockers: 'Casilleros que se abren solos al prestar y devolver desde el kiosco.',
  marca_blanca: 'Tu logo, tus colores y tu propio dominio en lugar de Kustodia.',
  auditoria_exportacion: 'Descarga completa del registro de auditoría para revisiones y entes de control.',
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

/** Lo que trae todo plan, también el gratis. */
export const CORE_SECTIONS = ['Préstamos y devoluciones con QR', 'Escáner', 'Activos', 'Personas', 'Lector de carnet', 'Panel', 'Calendario', 'Avisos por correo'];

const BASICO: Feature[] = ['reservas', 'renovaciones', 'solicitudes', 'mantenimiento', 'incidencias', 'importacion', 'informes_exportacion', 'habeas_data', 'multisede', 'avisos_whatsapp'];
const PRO: Feature[] = [...BASICO, 'autoservicio', 'inteligencia', 'asistente', 'ubicacion', 'api_webhooks', 'fotos_firmas'];
const EMPRESARIAL: Feature[] = [...PRO, 'lockers', 'marca_blanca', 'auditoria_exportacion'];
const NO_INTEGRATION_LIMITS: IntegrationLimits = { apiKeys: null, webhooks: null };
const usage = (assistantQuestionsPerDay: number | null): UsageLimits => ({ assistantQuestionsPerDay, apiRequestsPerMinute: null, storageMb: null });

/**
 * Matriz comercial aprobada el 21-dic-2026 (Incidencias se sumó a Básico el 22-dic-2026, junto a Mantenimiento).
 * Cada plan abre las secciones del anterior y suma las suyas.
 * Bajar de plan no borra datos: las secciones que se pierden quedan cerradas y vuelven tal cual al subir.
 * Las excepciones por organización (piloto, negociación) se ponen desde la consola de plataforma.
 */
export const PLAN_ENTITLEMENTS: Record<Plan, PlanEntitlements> = {
  gratis: { assetLimit: 50, userLimit: 2, siteLimit: 1, enabledFeatures: [], usageLimits: usage(null), supportLevel: 'comunidad', integrationLimits: NO_INTEGRATION_LIMITS },
  basico: { assetLimit: 500, userLimit: 10, siteLimit: 3, enabledFeatures: BASICO, usageLimits: usage(null), supportLevel: 'correo', integrationLimits: NO_INTEGRATION_LIMITS },
  pro: { assetLimit: 5000, userLimit: 50, siteLimit: null, enabledFeatures: PRO, usageLimits: usage(100), supportLevel: 'correo', integrationLimits: NO_INTEGRATION_LIMITS },
  empresarial: { assetLimit: 100000, userLimit: null, siteLimit: null, enabledFeatures: EMPRESARIAL, usageLimits: usage(1000), supportLevel: 'prioritario', integrationLimits: NO_INTEGRATION_LIMITS },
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
