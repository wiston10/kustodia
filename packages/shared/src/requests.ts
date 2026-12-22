import type { RequestApproval } from './approvals';
export type RequestKind = 'prestamo' | 'renovacion' | 'dano';
export type RequestStatus = 'pendiente' | 'aprobada' | 'rechazada' | 'usada' | 'cancelada';
export type RequestSource = 'mostrador' | 'portal' | 'kiosco';

/** Algo que alguien pide y un administrador decide. */
export interface LoanRequest {
  id: string;
  kind: RequestKind;
  source: RequestSource;
  status: RequestStatus;
  assetId: string;
  assetCode: string;
  assetName: string;
  borrowerId: string;
  borrowerCode: string;
  borrowerName: string;
  loanId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  note: string | null;
  photos: string[];
  requestedByName: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  /** Niveles de visto bueno, si una regla de aprobación aplica; null = un solo visto bueno de quien administra. */
  approval: RequestApproval | null;
}

export const REQUEST_KIND: Record<RequestKind, string> = { prestamo: 'Préstamo', renovacion: 'Renovación', dano: 'Daño reportado' };
export const REQUEST_SOURCE: Record<RequestSource, string> = { mostrador: 'Mostrador', portal: 'Portal', kiosco: 'Kiosco' };
export const REQUEST_STATUS: Record<RequestStatus, string> = {
  pendiente: 'Pendiente',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  usada: 'Entregada',
  cancelada: 'Cancelada',
};
