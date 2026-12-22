/**
 * Incidencias: daños, pérdidas, robos y fallas de un activo como casos con gravedad, responsable, fecha límite y
 * cierre. Las reglas puras viven aquí para que la API y la web digan lo mismo.
 */
export const INCIDENT_KINDS = ['dano', 'perdida', 'robo', 'falla', 'otro'] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];
export const INCIDENT_KIND_LABEL: Record<IncidentKind, string> = {
  dano: 'Daño',
  perdida: 'Pérdida',
  robo: 'Robo',
  falla: 'Falla',
  otro: 'Otro',
};

export const INCIDENT_SEVERITIES = ['alta', 'media', 'baja'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const INCIDENT_SEVERITY_LABEL: Record<IncidentSeverity, string> = { alta: 'Alta', media: 'Media', baja: 'Baja' };

export const INCIDENT_STATUSES = ['abierta', 'en_curso', 'resuelta', 'descartada'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export const INCIDENT_STATUS_LABEL: Record<IncidentStatus, string> = {
  abierta: 'Abierta',
  en_curso: 'En curso',
  resuelta: 'Resuelta',
  descartada: 'Descartada',
};
export const isIncidentClosed = (s: IncidentStatus) => s === 'resuelta' || s === 'descartada';

/** Días para resolver según la gravedad, si nadie pone otra fecha. */
export const INCIDENT_DUE_DAYS: Record<IncidentSeverity, number> = { alta: 2, media: 7, baja: 15 };

/** Gravedad que se propone al abrirla: una pérdida o un robo pesan más que un daño. */
export const defaultIncidentSeverity = (kind: IncidentKind): IncidentSeverity => (kind === 'perdida' || kind === 'robo' ? 'alta' : kind === 'otro' ? 'baja' : 'media');

export function incidentDueAt(severity: IncidentSeverity, openedAt: Date): Date {
  return new Date(openedAt.getTime() + INCIDENT_DUE_DAYS[severity] * 86_400_000);
}

/** Vencida: sigue abierta y pasó su fecha límite. */
export const isIncidentLate = (i: { status: IncidentStatus; dueAt: string | Date }, now: Date) =>
  !isIncidentClosed(i.status) && new Date(i.dueAt).getTime() < now.getTime();

export const incidentCode = (n: number) => `INC-${n}`;

export interface Incident {
  id: string;
  number: number;
  code: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  /** Estado actual del activo: solo uno disponible se puede mandar a mantenimiento. */
  assetStatus: 'disponible' | 'prestado' | 'mantenimiento' | 'traslado' | 'baja';
  loanId: string | null;
  borrowerId: string | null;
  borrowerName: string | null;
  requestId: string | null;
  maintenanceId: string | null;
  kind: IncidentKind;
  severity: IncidentSeverity;
  status: IncidentStatus;
  title: string;
  description: string | null;
  photos: string[];
  assignedTo: string | null;
  assignedName: string | null;
  dueAt: string;
  late: boolean;
  openedBy: string | null;
  openedByName: string | null;
  openedAt: string;
  closedAt: string | null;
  resolution: string | null;
  borrowerCharge: number | null;
}

export interface IncidentNote {
  id: string;
  kind: 'nota' | 'cambio';
  body: string;
  authorName: string | null;
  at: string;
}
