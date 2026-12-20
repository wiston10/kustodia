-- Foto de quien recoge, aprobaciones y solicitudes (mostrador, portal del prestatario y kiosco).
ALTER TABLE asset_categories
  ADD COLUMN requires_person_photo BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN requires_approval     BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE loans ADD COLUMN person_photo TEXT;

CREATE TABLE requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('prestamo','renovacion','dano')),
  source          TEXT NOT NULL CHECK (source IN ('mostrador','portal','kiosco')),
  asset_id        UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  borrower_id     UUID NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
  loan_id         UUID REFERENCES loans(id) ON DELETE CASCADE,       -- el que se renueva o se reporta; en 'prestamo', el que resultó
  reservation_id  UUID REFERENCES reservations(id) ON DELETE SET NULL,
  starts_at       TIMESTAMPTZ,
  ends_at         TIMESTAMPTZ,
  note            TEXT,
  photos          TEXT[] NOT NULL DEFAULT '{}',
  status          TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobada','rechazada','usada','cancelada')),
  requested_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at      TIMESTAMPTZ,
  decision_note   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (kind = 'dano' OR ends_at IS NOT NULL),
  CHECK (kind <> 'prestamo' OR ends_at > starts_at),
  CHECK (kind = 'prestamo' OR loan_id IS NOT NULL)
);
CREATE INDEX idx_requests_org ON requests (org_id, status, created_at DESC);
CREATE INDEX idx_requests_approved ON requests (asset_id, borrower_id) WHERE status = 'aprobada';
-- Repetir el mismo pedido no llena la bandeja
CREATE UNIQUE INDEX uq_requests_pending ON requests (asset_id, borrower_id, kind) WHERE status = 'pendiente';
