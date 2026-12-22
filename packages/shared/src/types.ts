import type { Branding } from './branding';
import type { GeoPoint } from './location';
/** Contratos de datos entre la API y la web. Fechas en ISO 8601 (UTC). */

export type Sector = 'educacion' | 'empresa' | 'salud' | 'eventos' | 'municipio' | 'coworking' | 'otro';
export type Plan = 'gratis' | 'basico' | 'pro' | 'empresarial';
export type UserRole = 'owner' | 'admin' | 'operador' | 'consulta';
export type AssetStatus = 'disponible' | 'prestado' | 'mantenimiento' | 'traslado' | 'baja';
export type Condition = 'bueno' | 'regular' | 'danado';
export type DamageType = 'golpes' | 'incompleto' | 'no_funciona' | 'humedad' | 'suciedad' | 'otro';
export const DAMAGE_LABEL: Record<DamageType, string> = {
  golpes: 'Golpes o rayones',
  incompleto: 'Falta una pieza o accesorio',
  no_funciona: 'No funciona',
  humedad: 'Humedad o líquidos',
  suciedad: 'Sucio',
  otro: 'Otro daño',
};
export const DAMAGE_TYPES = Object.keys(DAMAGE_LABEL) as DamageType[];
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
  billing: OrgBilling;
  branding: Branding;
}

export type BillingProvider = 'stripe' | 'wompi' | 'simulado';
/** ninguna: plan gratis o asignado a mano; prueba; activa: pagada; cancelada: pagada pero no se renovará. */
export type BillingStatus = 'ninguna' | 'prueba' | 'activa' | 'cancelada';

export interface OrgBilling {
  status: BillingStatus;
  provider: BillingProvider | null;
  /** Hasta cuándo está pagado el plan o dura la prueba. null = sin vencimiento. */
  until: string | null;
  trialUsed: boolean;
}

export interface Payment {
  id: string;
  provider: BillingProvider;
  reference: string;
  plan: Plan;
  months: number;
  amountCop: number;
  status: 'pendiente' | 'aprobado' | 'rechazado';
  createdAt: string;
  paidAt: string | null;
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
  /** Sede donde trabaja; null = cualquiera. */
  siteId: string | null;
}

export interface Site {
  id: string;
  name: string;
  address: string | null;
  isActive: boolean;
  assets?: number;
}

export interface Transfer {
  id: string;
  fromSiteId: string;
  fromName: string;
  toSiteId: string;
  toName: string;
  status: 'en_transito' | 'recibido' | 'cancelado';
  notes: string | null;
  createdAt: string;
  createdByName: string | null;
  closedAt: string | null;
  items: Array<{ assetId: string; code: string; name: string; receivedAt: string | null }>;
}

export interface Borrower {
  id: string;
  code: string;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  groupName?: string | null;
  /** Número del carnet, si no es el mismo código. */
  cardCode?: string | null;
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
  /** Pedir la firma de quien recibe al entregar. */
  requiresSignature: boolean;
  /** Tomar una foto de quien recoge. */
  requiresPersonPhoto: boolean;
  /** Solo se entrega con el visto bueno de un administrador. */
  requiresApproval: boolean;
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
  siteId: string | null;
  siteName?: string | null;
  status: AssetStatus;
  condition: Condition;
  /** Valor de compra. */
  value?: number | null;
  notes?: string | null;
  /** Fechas AAAA-MM-DD. */
  purchasedOn?: string | null;
  warrantyUntil?: string | null;
  usefulLifeMonths?: number | null;
  residualValue?: number | null;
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
  damages: DamageType[];
  /** Si hay firma; la imagen solo viene en el detalle del préstamo. */
  hasSignature: boolean;
  signatureOut?: string | null;
  /** Solo en el detalle: foto de quien recogió. */
  personPhoto?: string | null;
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
  assetCode?: string;
  borrowerId: string;
  borrowerName?: string;
  borrowerCode?: string;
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
  kind: 'correctivo' | 'preventivo';
  provider: string | null;
  photos: string[];
  loanId: string | null;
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
  | 'RESERVADO'
  | 'RENOVADO'
  | 'TRASLADO_SALIDA'
  | 'TRASLADO_LLEGADA'
  | 'SALIO_DE_ZONA'
  | 'VOLVIO_A_ZONA'
  | 'INCIDENCIA_ABIERTA'
  | 'INCIDENCIA_CERRADA';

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
      signature?: string;
      personPhoto?: string;
      position?: GeoPoint;
    }
  | {
      type: 'return';
      clientId: string;
      occurredAt: string;
      assetCode: string;
      condition?: Condition;
      damages?: DamageType[];
      notes?: string;
      position?: GeoPoint;
      photos?: string[];
    };

export interface SyncResult {
  clientId: string;
  ok: boolean;
  loanId?: string;
  error?: string;
  message?: string;
}

/** Algo que requiere que alguien intervenga, para el panel (centro de operaciones). */
export type AttentionKind =
  | 'prestamos_vencidos'
  | 'solicitudes_pendientes'
  | 'habeas_data'
  | 'traslados_en_transito'
  | 'mantenimiento_abierto'
  | 'reservas_proximas'
  | 'garantias_por_vencer'
  | 'limite_plan';

export interface AttentionItem {
  kind: AttentionKind;
  count: number;
  severity: 'alta' | 'media' | 'baja';
  /** El caso más antiguo (o el vencimiento más cercano en Habeas Data). */
  oldestAt: string | null;
}

export interface DashboardStats {
  assets: Record<AssetStatus, number>;
  assetLimit: number;
  openLoans: number;
  overdueLoans: number;
  blockedBorrowers: number;
  loansLast30Days: number;
}

/** Copia reducida que guarda el celular para escanear sin internet. */
export interface OfflineAsset {
  code: string;
  name: string;
  status: AssetStatus;
  categoryId: string | null;
  holder: string | null;
}
export interface OfflineSnapshot {
  at: string;
  assets: OfflineAsset[];
  borrowers: Array<{ code: string; cardCode?: string | null; fullName: string; blocked: boolean }>;
  categories: AssetCategory[];
}

/** Centro de operaciones: cada cola de pendientes con sus casos (GET /operations). */
export type OperationsQueueKind =
  | 'prestamos_vencidos'
  | 'vencen_hoy'
  | 'solicitudes_pendientes'
  | 'reservas_proximas'
  | 'traslados_en_transito'
  | 'mantenimiento_abierto'
  | 'garantias_por_vencer'
  | 'habeas_data'
  | 'incidencias_abiertas';

export interface OperationsItem {
  id: string;
  title: string;
  subtitle: string;
  /** Fecha que ordena la cola: vencimiento, llegada, inicio o salida. */
  at: string | null;
  /** Ya pasó la fecha (vencido, atrasado). */
  late: boolean;
  assetId?: string;
  assetCode?: string;
  borrowerId?: string;
  borrowerCode?: string;
  loanId?: string;
  incidentId?: string;
  /** Quien mira puede responder este caso (solicitudes con niveles de aprobación). */
  canDecide?: boolean;
}

export interface OperationsQueue {
  kind: OperationsQueueKind;
  /** Total de casos; `items` trae los primeros 25. */
  count: number;
  severity: 'alta' | 'media' | 'baja';
  items: OperationsItem[];
}

export interface OperationsBoard {
  generatedAt: string;
  queues: OperationsQueue[];
}
