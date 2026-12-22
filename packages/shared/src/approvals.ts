import type { RequestKind } from './requests';
import type { UserRole } from './types';

/**
 * Aprobaciones multinivel: una regla (por categoría y/o valor del activo) pide varios vistos buenos en orden.
 * Cada nivel lo responde un rol (administración o dueño) o una persona del equipo. Rechazar en cualquier nivel termina
 * la solicitud. El dueño puede responder cualquier nivel. Si un nivel espera más de lo indicado, se escala: se avisa al
 * dueño y la solicitud se marca como escalada.
 */
export type ApprovalStep = { role: 'admin' | 'owner' } | { userId: string; name?: string };

export const MAX_APPROVAL_STEPS = 5;
export const APPROVAL_KINDS: RequestKind[] = ['prestamo', 'renovacion'];

export interface ApprovalRule {
  id: string;
  name: string;
  position: number;
  categoryId: string | null;
  categoryName: string | null;
  minValue: number | null;
  appliesTo: RequestKind[];
  steps: ApprovalStep[];
  escalateAfterHours: number | null;
  isActive: boolean;
}

/** Estado de los niveles de una solicitud, visto por quien la mira. */
export interface RequestApproval {
  level: number;
  levels: number;
  steps: Array<{ label: string; decision: 'aprobada' | 'rechazada' | null; decidedByName: string | null; at: string | null }>;
  escalated: boolean;
  /** Quien mira puede responder el nivel que espera. */
  canDecide: boolean;
}

export const stepLabel = (s: ApprovalStep) => ('userId' in s ? (s.name ?? 'Una persona del equipo') : s.role === 'owner' ? 'El dueño' : 'Administración');

/** ¿Este usuario puede responder este nivel? El dueño siempre puede. */
export function canDecideStep(step: ApprovalStep | undefined, user: { id: string; role: UserRole }): boolean {
  if (user.role === 'owner') return true;
  if (!step) return user.role === 'admin';
  if ('userId' in step) return step.userId === user.id;
  return step.role === 'admin' && user.role === 'admin';
}

/** Primera regla activa que aplica a la solicitud, en orden de posición. */
export function matchApprovalRule<R extends Pick<ApprovalRule, 'isActive' | 'categoryId' | 'minValue' | 'appliesTo' | 'position'>>(
  rules: R[],
  req: { kind: RequestKind; categoryId: string | null; value: number | null }
): R | null {
  return (
    [...rules]
      .sort((a, b) => a.position - b.position)
      .find(
        (r) =>
          r.isActive &&
          r.appliesTo.includes(req.kind) &&
          (r.categoryId === null || r.categoryId === req.categoryId) &&
          (r.minValue === null || (req.value !== null && req.value >= r.minValue))
      ) ?? null
  );
}

/** Lleva más de las horas de escalamiento esperando en el mismo nivel. */
export const shouldEscalate = (levelSince: Date | string | null, hours: number | null, now: Date) =>
  Boolean(levelSince && hours && now.getTime() - new Date(levelSince).getTime() >= hours * 3_600_000);
