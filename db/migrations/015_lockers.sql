-- Lockers inteligentes: puertas con un activo fijo que el kiosco abre al prestar o devolver.
CREATE TABLE lockers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id     UUID NOT NULL REFERENCES sites(id),
  name        TEXT NOT NULL,
  driver      TEXT NOT NULL CHECK (driver IN ('simulado','http')),
  url         TEXT,
  secret      TEXT,                     -- firma las órdenes de apertura; se necesita en claro
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, name),
  CHECK (driver = 'simulado' OR (url IS NOT NULL AND secret IS NOT NULL))
);
CREATE TABLE locker_doors (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  locker_id  UUID NOT NULL REFERENCES lockers(id) ON DELETE CASCADE,
  number     INT NOT NULL CHECK (number BETWEEN 1 AND 500),
  asset_id   UUID UNIQUE REFERENCES assets(id) ON DELETE SET NULL,
  UNIQUE (locker_id, number)
);
CREATE TABLE locker_openings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  door_id      UUID NOT NULL REFERENCES locker_doors(id) ON DELETE CASCADE,
  asset_id     UUID REFERENCES assets(id) ON DELETE SET NULL,
  borrower_id  UUID REFERENCES borrowers(id) ON DELETE SET NULL,
  user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  kiosk_id     UUID REFERENCES kiosks(id) ON DELETE SET NULL,
  reason       TEXT NOT NULL CHECK (reason IN ('prestamo','devolucion','manual')),
  ok           BOOLEAN,                 -- null mientras responde el locker
  error        TEXT,
  at           TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_locker_openings_org ON locker_openings (org_id, at DESC);
