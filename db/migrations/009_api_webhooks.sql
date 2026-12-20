-- API pública con llaves y webhooks de salida.
CREATE TABLE api_keys (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  prefix        TEXT NOT NULL,          -- primeros caracteres, para reconocerla en la lista
  key_hash      TEXT NOT NULL UNIQUE,   -- sha256: la llave completa solo se muestra al crearla
  scope         TEXT NOT NULL CHECK (scope IN ('lectura','operacion','gestion')),
  created_by    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ
);
CREATE INDEX idx_api_keys_org ON api_keys (org_id);

CREATE TABLE webhook_endpoints (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  events      TEXT[] NOT NULL,
  secret      TEXT NOT NULL,            -- firma los envíos; se necesita en claro para calcularla
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  failures    INT NOT NULL DEFAULT 0,   -- envíos seguidos que agotaron los reintentos
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_webhook_endpoints_org ON webhook_endpoints (org_id);

CREATE TABLE webhook_deliveries (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint_id      UUID NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event            TEXT NOT NULL,
  payload          JSONB NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','entregado','fallido')),
  attempts         INT NOT NULL DEFAULT 0,
  next_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  response_status  INT,
  error            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at     TIMESTAMPTZ
);
CREATE INDEX idx_webhook_deliveries_due ON webhook_deliveries (next_at) WHERE status = 'pendiente';
CREATE INDEX idx_webhook_deliveries_endpoint ON webhook_deliveries (endpoint_id, created_at DESC);

-- Para avisar una sola vez que un préstamo venció
ALTER TABLE loans ADD COLUMN overdue_event_at TIMESTAMPTZ;
CREATE INDEX idx_loans_overdue_event ON loans (due_at) WHERE returned_at IS NULL AND overdue_event_at IS NULL;
