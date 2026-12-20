-- Varias sedes por organización y traslados de activos entre ellas.
CREATE TABLE sites (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  address     TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);
ALTER TABLE users  ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE SET NULL;   -- sede donde trabaja (opcional)
ALTER TABLE assets ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE loans  ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE SET NULL;   -- sede desde la que se prestó

-- Las organizaciones que ya existen quedan con una sede y todos sus activos en ella
INSERT INTO sites (org_id, name) SELECT id, 'Sede principal' FROM organizations;
UPDATE assets a SET site_id = s.id FROM sites s WHERE s.org_id = a.org_id;
UPDATE loans l SET site_id = s.id FROM sites s WHERE s.org_id = l.org_id;
CREATE INDEX idx_assets_site ON assets (site_id);

ALTER TABLE assets DROP CONSTRAINT assets_status_check;
ALTER TABLE assets ADD CONSTRAINT assets_status_check CHECK (status IN ('disponible','prestado','mantenimiento','traslado','baja'));

CREATE TABLE transfers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  from_site_id  UUID NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  to_site_id    UUID NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  status        TEXT NOT NULL DEFAULT 'en_transito' CHECK (status IN ('en_transito','recibido','cancelado')),
  notes         TEXT,
  created_by    UUID REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_by     UUID REFERENCES users(id),
  closed_at     TIMESTAMPTZ,
  CHECK (from_site_id <> to_site_id)
);
CREATE INDEX idx_transfers_org ON transfers (org_id, created_at DESC);

CREATE TABLE transfer_items (
  transfer_id  UUID NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
  asset_id     UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  received_at  TIMESTAMPTZ,
  PRIMARY KEY (transfer_id, asset_id)
);
