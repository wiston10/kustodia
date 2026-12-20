import type { PrivacyRequest } from './privacy';
import type { LoanRequest } from './requests';
import type { AssetStatus, Loan } from './types';

export interface PortalSettings {
  enabled: boolean;
  /** Aprobar solo lo que no exige visto bueno por categoría. */
  autoApprove: boolean;
}
export const resolvePortal = (p: Partial<PortalSettings> | null | undefined): PortalSettings => ({ enabled: false, autoApprove: false, ...(p ?? {}) });

export interface PortalAsset {
  id: string;
  code: string;
  name: string;
  categoryName: string | null;
  siteName: string | null;
  status: AssetStatus;
  requiresApproval: boolean;
}
/** Lo que una persona ve de sí misma en el portal. */
export interface PortalHome {
  person: { fullName: string; code: string; groupName: string | null; blockedUntil: string | null };
  loans: Array<Pick<Loan, 'id' | 'assetName' | 'assetCode' | 'checkedOutAt' | 'dueAt' | 'isOverdue'>>;
  reservations: Array<{ id: string; assetName: string; startsAt: string; endsAt: string }>;
  privacy: { version: number; consented: boolean; requests: PrivacyRequest[] };
  requests: Array<Pick<LoanRequest, 'id' | 'kind' | 'status' | 'assetName' | 'startsAt' | 'endsAt' | 'decisionNote' | 'createdAt'>>;
}

export interface Kiosk {
  id: string;
  name: string;
  siteId: string;
  siteName: string;
  createdAt: string;
  lastSeenAt: string | null;
}
export interface KioskAsset {
  code: string;
  name: string;
  status: AssetStatus;
  requiresPhotos: boolean;
  requiresSignature: boolean;
  requiresPersonPhoto: boolean;
  requiresApproval: boolean;
}
export interface KioskPerson {
  code: string;
  /** Nombre y primera letra del apellido: la pantalla está a la vista de todos. */
  shortName: string;
  blocked: boolean;
  loans: Array<{ assetCode: string; assetName: string; dueAt: string; isOverdue: boolean }>;
}

export function shortName(full: string): string {
  const [first, ...rest] = full.trim().split(/\s+/);
  const last = rest.length > 1 ? rest[rest.length - 2] : rest[0];
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
}
