/** Contratos de datos entre la API y la web. Fechas en ISO 8601 (UTC). */

export type Sector = 'educacion' | 'empresa' | 'salud' | 'eventos' | 'municipio' | 'coworking' | 'otro';
export type Plan = 'gratis' | 'basico' | 'pro' | 'empresarial';
export type UserRole = 'owner' | 'admin' | 'operador' | 'consulta';
export type AssetStatus = 'disponible' | 'prestado' | 'mantenimiento' | 'baja';
export type Condition = 'bueno' | 'regular' | 'danado';
export type ReservationStatus = 'activa' | 'cumplida' | 'cancelada';
export type SanctionKind = 'bloqueo' | 'advertencia';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  sector: Sector;
  plan: Plan;
  assetLimit: number;
  policy: LoanPolicy;
}

export interface LoanPolicy {
  /** Préstamos abiertos que puede tener a la vez un prestatario. */
  maxOpenLoansPerBorrower: number;
  /** Bloquear automáticamente al devolver con retraso. */
  autoBlockOnLate: boolean;
  /** Días de bloqueo por cada día (o fracción) de retraso. */
  blockDaysPerLateDay: number;
  /** Tope de días de bloqueo automático. */
  maxBlockDays: number;
  /** Minutos de gracia antes de considerar el retraso. */
  graceMinutes: number;
  /** Enviar a mantenimiento si se devuelve dañado. */
  damagedGoesToMaintenance: boolean;
}

export interface User {
  id: string;
  orgId: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
}

export interface Borrower {
  id: string;
  code: string;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  groupName?: string | null;
  isActive: boolean;
  notes?: string | null;
  /** Fin del bloqueo vigente más largo, si existe. */
  blockedUntil?: string | null;
  openLoans?: number;
}

export interface AssetCategory {
  id: string;
  name: string;
  defaultLoanHours: number;
  requiresPhotos: boolean;
}

export interface Asset {
  id: string;
  categoryId: string | null;
  categoryName?: string | null;
  code: string;
  name: string;
  brand?: string | null;
  model?: string | null;
  serial?: string | null;
  location?: string | null;
  status: AssetStatus;
  condition: Condition;
  value?: number | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Loan {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  borrowerId: string;
  borrowerCode: string;
  borrowerName: string;
  checkedOutAt: string;
  dueAt: string;
  returnedAt: string | null;
  conditionOut: Condition;
  conditionIn: Condition | null;
  photosOut: string[];
  photosIn: string[];
  notesOut?: string | null;
  notesIn?: string | null;
  recordedOffline: boolean;
  /** Calculado: abierto y vencido. */
  isOverdue: boolean;
}

export interface Reservation {
  id: string;
  assetId: string;
  assetName?: string;
  borrowerId: string;
  borrowerName?: string;
  startsAt: string;
  endsAt: string;
  status: ReservationStatus;
}

export interface Sanction {
  id: string;
  borrowerId: string;
  borrowerName?: string;
  loanId: string | null;
  kind: SanctionKind;
  reason: string;
  startsAt: string;
  endsAt: string | null;
  liftedAt: string | null;
}

export interface MaintenanceRecord {
  id: string;
  assetId: string;
  reason: string;
  resolution: string | null;
  cost: number | null;
  openedAt: string;
  closedAt: string | null;
}

export interface AssetEvent {
  id: number;
  type: AssetEventType;
  at: string;
  actorName?: string | null;
  borrowerName?: string | null;
  loanId?: string | null;
  data: Record<string, unknown>;
}

export type AssetEventType =
  | 'CREADO'
  | 'ACTUALIZADO'
  | 'PRESTADO'
  | 'DEVUELTO'
  | 'MANTENIMIENTO_INICIO'
  | 'MANTENIMIENTO_FIN'
  | 'DADO_DE_BAJA'
  | 'RESERVADO';

/** Operación hecha en el escáner, posiblemente sin internet, que se sincroniza luego. */
export type OfflineOperation =
  | {
      type: 'checkout';
      clientId: string;
      occurredAt: string;
      assetCode: string;
      borrowerCode: string;
      dueAt?: string;
      condition?: Condition;
      notes?: string;
      photos?: string[];
    }
  | {
      type: 'return';
      clientId: string;
      occurredAt: string;
      assetCode: string;
      condition?: Condition;
      notes?: string;
      photos?: string[];
    };

export interface SyncResult {
  clientId: string;
  ok: boolean;
  loanId?: string;
  error?: string;
  message?: string;
}

export interface DashboardStats {
  assets: Record<AssetStatus, number>;
  assetLimit: number;
  openLoans: number;
  overdueLoans: number;
  blockedBorrowers: number;
  loansLast30Days: number;
}
