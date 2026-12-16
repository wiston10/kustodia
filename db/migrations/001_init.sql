-- =============================================================================
-- 001 - Esquema inicial: préstamo y custodia de activos con QR (multi-organización)
-- Cada tabla de negocio lleva org_id; la API filtra SIEMPRE por la organización del token.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ------------------------------------------------------------- organizaciones
CREATE TABLE organizations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE,
  sector        TEXT NOT NULL CHECK (sector IN ('educacion','empresa','salud','eventos','municipio','coworking','otro')),
  plan          TEXT NOT NULL DEFAULT 'gratis' CHECK (plan IN ('gratis','basico','pro','empresarial')),
  asset_limit   INT  NOT NULL DEFAULT 50,
  -- Reglas de préstamo de la organización (ver packages/shared/src/policy.ts)
  policy        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------- usuarios (personal que opera)
CREATE TABLE users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email          TEXT NOT NULL,
  name           TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('owner','admin','operador','consulta')),
  password_hash  TEXT NOT NULL,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_users_email ON users (lower(email));
CREATE INDEX idx_users_org ON users (org_id);

-- ------------------------------------------------------------- prestatarios (quien se lleva el activo)
CREATE TABLE borrowers (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code           TEXT NOT NULL,              -- documento, código de empleado o carnet
  full_name      TEXT NOT NULL,
  email          TEXT,
  phone          TEXT,
  group_name     TEXT,                       -- curso, ficha, área, dependencia...
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);
CREATE INDEX idx_borrowers_name ON borrowers (org_id, lower(full_name));

-- ------------------------------------------------------------- categorías y activos
CREATE TABLE asset_categories (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  default_loan_hours  INT  NOT NULL DEFAULT 24 CHECK (default_loan_hours > 0),
  requires_photos     BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (org_id, name)
);

CREATE TABLE assets (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  category_id    UUID REFERENCES asset_categories(id) ON DELETE SET NULL,
  code           TEXT NOT NULL,              -- lo que va en el QR
  name           TEXT NOT NULL,
  brand          TEXT,
  model          TEXT,
  serial         TEXT,
  location       TEXT,
  status         TEXT NOT NULL DEFAULT 'disponible' CHECK (status IN ('disponible','prestado','mantenimiento','baja')),
  condition      TEXT NOT NULL DEFAULT 'bueno' CHECK (condition IN ('bueno','regular','danado')),
  value          NUMERIC(14,2),
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);
CREATE INDEX idx_assets_status ON assets (org_id, status);

-- ------------------------------------------------------------- préstamos
CREATE TABLE loans (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id         UUID NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
  borrower_id      UUID NOT NULL REFERENCES borrowers(id) ON DELETE RESTRICT,
  checked_out_at   TIMESTAMPTZ NOT NULL,
  due_at           TIMESTAMPTZ NOT NULL,
  returned_at      TIMESTAMPTZ,
  checked_out_by   UUID REFERENCES users(id),
  returned_to      UUID REFERENCES users(id),
  condition_out    TEXT NOT NULL CHECK (condition_out IN ('bueno','regular','danado')),
  condition_in     TEXT CHECK (condition_in IN ('bueno','regular','danado')),
  photos_out       TEXT[] NOT NULL DEFAULT '{}',
  photos_in        TEXT[] NOT NULL DEFAULT '{}',
  notes_out        TEXT,
  notes_in         TEXT,
  client_id_out    TEXT,                     -- idempotencia de operaciones hechas sin internet
  client_id_in     TEXT,
  recorded_offline BOOLEAN NOT NULL DEFAULT FALSE,
  CHECK (due_at > checked_out_at),
  CHECK (returned_at IS NULL OR returned_at >= checked_out_at)
);
-- Un activo solo puede tener un préstamo abierto
CREATE UNIQUE INDEX uq_loans_open_asset ON loans (asset_id) WHERE returned_at IS NULL;
CREATE UNIQUE INDEX uq_loans_client_out ON loans (org_id, client_id_out) WHERE client_id_out IS NOT NULL;
CREATE UNIQUE INDEX uq_loans_client_in  ON loans (org_id, client_id_in)  WHERE client_id_in  IS NOT NULL;
CREATE INDEX idx_loans_open_due ON loans (org_id, due_at) WHERE returned_at IS NULL;
CREATE INDEX idx_loans_borrower ON loans (borrower_id);

-- ------------------------------------------------------------- reservas
CREATE TABLE reservations (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id     UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  borrower_id  UUID NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
  starts_at    TIMESTAMPTZ NOT NULL,
  ends_at      TIMESTAMPTZ NOT NULL,
  status       TEXT NOT NULL DEFAULT 'activa' CHECK (status IN ('activa','cumplida','cancelada')),
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX idx_reservations_asset ON reservations (asset_id, starts_at) WHERE status = 'activa';

-- ------------------------------------------------------------- sanciones
CREATE TABLE sanctions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  borrower_id  UUID NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
  loan_id      UUID REFERENCES loans(id) ON DELETE SET NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('bloqueo','advertencia')),
  reason       TEXT NOT NULL,
  starts_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at      TIMESTAMPTZ,                  -- NULL en advertencias
  lifted_at    TIMESTAMPTZ,
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sanctions_borrower ON sanctions (borrower_id) WHERE lifted_at IS NULL;

-- ------------------------------------------------------------- mantenimiento
CREATE TABLE maintenance (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id     UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  reason       TEXT NOT NULL,
  resolution   TEXT,
  cost         NUMERIC(14,2),
  opened_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at    TIMESTAMPTZ,
  opened_by    UUID REFERENCES users(id),
  closed_by    UUID REFERENCES users(id)
);
CREATE UNIQUE INDEX uq_maintenance_open ON maintenance (asset_id) WHERE closed_at IS NULL;

-- ------------------------------------------------------------- historial (solo se agrega, nunca se edita)
CREATE TABLE asset_events (
  id           BIGSERIAL PRIMARY KEY,
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id     UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  type         TEXT NOT NULL,
  actor_id     UUID REFERENCES users(id),
  borrower_id  UUID REFERENCES borrowers(id),
  loan_id      UUID REFERENCES loans(id),
  data         JSONB NOT NULL DEFAULT '{}'::jsonb,
  at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_asset_events_asset ON asset_events (asset_id, at DESC);
