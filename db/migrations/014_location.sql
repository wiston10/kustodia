-- Ubicación: posiciones de los activos, zonas permitidas y rastreadores.
ALTER TABLE organizations ADD COLUMN location JSONB NOT NULL DEFAULT '{}';
ALTER TABLE assets ADD COLUMN outside_since TIMESTAMPTZ;

CREATE TABLE zones (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  lat         DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng         DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radius_m    INT NOT NULL CHECK (radius_m BETWEEN 30 AND 100000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE trackers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id      UUID NOT NULL UNIQUE REFERENCES assets(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('gps','bluetooth','simulado')),
  token_hash    TEXT UNIQUE,            -- null en los simulados: no reciben datos de afuera
  battery       INT CHECK (battery BETWEEN 0 AND 100),
  last_seen_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'simulado') = (token_hash IS NULL))
);
CREATE INDEX idx_trackers_org ON trackers (org_id);

CREATE TABLE positions (
  id          BIGSERIAL PRIMARY KEY,
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id    UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  loan_id     UUID REFERENCES loans(id) ON DELETE CASCADE,
  source      TEXT NOT NULL CHECK (source IN ('entrega','devolucion','rastreador','simulado')),
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  accuracy_m  INT,
  outside     BOOLEAN,                  -- null: sin zonas o sin certeza
  at          TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_positions_asset ON positions (asset_id, at DESC);
CREATE INDEX idx_positions_at ON positions (at);

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona'));
