import type { IncidentKind, IncidentSeverity } from './incidents';
import { eventEntity, type WebhookEvent } from './integrations';

/** Qué puede hacer una regla. Ninguna borra ni cambia datos existentes: avisan o crean algo nuevo. */
export const AUTOMATION_ACTIONS = ['avisar', 'abrir_incidencia', 'advertir_persona'] as const;
export type AutomationAction = (typeof AUTOMATION_ACTIONS)[number];
export const AUTOMATION_ACTION_LABEL: Record<AutomationAction, string> = {
  avisar: 'Avisar por correo',
  abrir_incidencia: 'Abrir una incidencia del activo',
  advertir_persona: 'Dejar una advertencia a la persona',
};

export interface AutomationConditions {
  categoryId?: string | null;
  siteId?: string | null;
  /** Valor del activo desde este monto. */
  minValue?: number | null;
}
export type AutomationParams =
  | { to: 'admins' | 'owner' } // avisar
  | { to: 'user'; userId: string }
  | { kind: IncidentKind; severity: IncidentSeverity } // abrir_incidencia
  | { reason: string }; // advertir_persona

export interface AutomationRule {
  id: string;
  name: string;
  event: WebhookEvent;
  conditions: AutomationConditions;
  action: AutomationAction;
  params: AutomationParams;
  isActive: boolean;
  runs: number;
  lastRunAt: string | null;
  createdAt: string;
}
export interface AutomationRun {
  id: string;
  eventId: string;
  eventType: WebhookEvent;
  status: 'hecha' | 'omitida' | 'fallida';
  detail: string | null;
  at: string;
}
export const MAX_AUTOMATION_RULES = 50;

/**
 * Qué acciones tienen sentido para un evento. Abrir incidencias necesita un activo; advertir, una persona.
 * Una regla no reacciona a lo que ella misma produce (no hay incidencia por incidencia ni advertencia por sanción).
 */
export function allowedActions(event: WebhookEvent): AutomationAction[] {
  const entity = eventEntity(event);
  const out: AutomationAction[] = ['avisar'];
  const hasAsset = entity !== 'persona';
  const hasPerson = entity === 'prestamo' || entity === 'reserva' || entity === 'solicitud';
  if (hasAsset && entity !== 'incidencia') out.push('abrir_incidencia');
  if (hasPerson) out.push('advertir_persona');
  return out;
}

/** ¿El activo del evento cumple las condiciones? Sin condiciones, siempre. Con condiciones y sin activo, no. */
export function conditionsMatch(c: AutomationConditions, asset: { categoryId: string | null; siteId: string | null; value: number | null } | null) {
  const any = Boolean(c.categoryId || c.siteId || (c.minValue ?? 0) > 0);
  if (!any) return true;
  if (!asset) return false;
  if (c.categoryId && asset.categoryId !== c.categoryId) return false;
  if (c.siteId && asset.siteId !== c.siteId) return false;
  if ((c.minValue ?? 0) > 0 && (asset.value ?? 0) < (c.minValue ?? 0)) return false;
  return true;
}

