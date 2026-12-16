import { isOverdue, resolvePolicy } from '@kustodia/shared';
import type { Asset, AssetCategory, Borrower, Loan, MaintenanceRecord, Organization, Reservation, Sanction, User } from '@kustodia/shared';

type Row = Record<string, any>;
// Postgres 'infinity' llega como Infinity: se representa como una fecha muy lejana (bloqueo indefinido).
const iso = (v: unknown) => (v === Infinity ? '9999-12-31T23:59:59.000Z' : v ? new Date(v as string).toISOString() : null);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export const toOrg = (r: Row): Organization => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  sector: r.sector,
  plan: r.plan,
  assetLimit: r.asset_limit,
  policy: resolvePolicy(r.policy),
});

export const toUser = (r: Row): User => ({
  id: r.id,
  orgId: r.org_id,
  email: r.email,
  name: r.name,
  role: r.role,
  isActive: r.is_active,
});

export const toCategory = (r: Row): AssetCategory => ({
  id: r.id,
  name: r.name,
  defaultLoanHours: r.default_loan_hours,
  requiresPhotos: r.requires_photos,
});

export const toAsset = (r: Row): Asset => ({
  id: r.id,
  categoryId: r.category_id,
  categoryName: r.category_name ?? null,
  code: r.code,
  name: r.name,
  brand: r.brand,
  model: r.model,
  serial: r.serial,
  location: r.location,
  status: r.status,
  condition: r.condition,
  value: num(r.value),
  notes: r.notes,
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
});

export const toBorrower = (r: Row): Borrower => ({
  id: r.id,
  code: r.code,
  fullName: r.full_name,
  email: r.email,
  phone: r.phone,
  groupName: r.group_name,
  isActive: r.is_active,
  notes: r.notes,
  blockedUntil: iso(r.blocked_until),
  openLoans: r.open_loans === undefined ? undefined : Number(r.open_loans),
});

export const toLoan = (r: Row, now = new Date()): Loan => ({
  id: r.id,
  assetId: r.asset_id,
  assetCode: r.asset_code ?? '',
  assetName: r.asset_name ?? '',
  borrowerId: r.borrower_id,
  borrowerCode: r.borrower_code ?? '',
  borrowerName: r.borrower_name ?? '',
  checkedOutAt: iso(r.checked_out_at)!,
  dueAt: iso(r.due_at)!,
  returnedAt: iso(r.returned_at),
  conditionOut: r.condition_out,
  conditionIn: r.condition_in,
  photosOut: r.photos_out ?? [],
  photosIn: r.photos_in ?? [],
  notesOut: r.notes_out,
  notesIn: r.notes_in,
  recordedOffline: r.recorded_offline,
  isOverdue: isOverdue(r.due_at, r.returned_at, now),
});

export const toReservation = (r: Row): Reservation => ({
  id: r.id,
  assetId: r.asset_id,
  assetName: r.asset_name ?? undefined,
  borrowerId: r.borrower_id,
  borrowerName: r.borrower_name ?? undefined,
  startsAt: iso(r.starts_at)!,
  endsAt: iso(r.ends_at)!,
  status: r.status,
});

export const toSanction = (r: Row): Sanction => ({
  id: r.id,
  borrowerId: r.borrower_id,
  borrowerName: r.borrower_name ?? undefined,
  loanId: r.loan_id,
  kind: r.kind,
  reason: r.reason,
  startsAt: iso(r.starts_at)!,
  endsAt: iso(r.ends_at),
  liftedAt: iso(r.lifted_at),
});

export const toMaintenance = (r: Row): MaintenanceRecord => ({
  id: r.id,
  assetId: r.asset_id,
  reason: r.reason,
  resolution: r.resolution,
  cost: num(r.cost),
  openedAt: iso(r.opened_at)!,
  closedAt: iso(r.closed_at),
});

/** SELECT base de préstamos con datos del activo y del prestatario (sin fotos, que pesan). */
export const LOAN_SELECT = `
  SELECT l.id, l.asset_id, l.borrower_id, l.checked_out_at, l.due_at, l.returned_at,
         l.condition_out, l.condition_in, l.notes_out, l.notes_in, l.recorded_offline,
         a.code AS asset_code, a.name AS asset_name, b.code AS borrower_code, b.full_name AS borrower_name
    FROM loans l
    JOIN assets a ON a.id = l.asset_id
    JOIN borrowers b ON b.id = l.borrower_id`;
