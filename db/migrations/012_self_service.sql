-- Autoservicio: portal del prestatario y kiosco.
ALTER TABLE organizations ADD COLUMN portal JSONB NOT NULL DEFAULT '{}';
-- Las sesiones del portal anteriores a esta fecha dejan de servir
ALTER TABLE borrowers ADD COLUMN portal_valid_from TIMESTAMPTZ;

CREATE TABLE portal_access (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  borrower_id  UUID NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('codigo','enlace')),
  secret_hash  TEXT NOT NULL,
  attempts     INT NOT NULL DEFAULT 0,
  expires_at   TIMESTAMPTZ NOT NULL,
  used_at      TIMESTAMPTZ,
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_portal_access_borrower ON portal_access (borrower_id, kind, created_at DESC);
CREATE UNIQUE INDEX uq_portal_access_link ON portal_access (secret_hash) WHERE kind = 'enlace';

CREATE TABLE kiosks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  site_id       UUID NOT NULL REFERENCES sites(id),
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ
);
CREATE INDEX idx_kiosks_org ON kiosks (org_id);

ALTER TABLE audit_log DROP CONSTRAINT audit_log_actor_kind_check;
ALTER TABLE audit_log ADD CONSTRAINT audit_log_actor_kind_check CHECK (actor_kind IN ('usuario','plataforma','api','portal','kiosco'));
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud'));
