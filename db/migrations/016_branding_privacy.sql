-- Marca blanca y protección de datos (Ley 1581 de 2012).
ALTER TABLE organizations
  ADD COLUMN branding      JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN custom_domain TEXT UNIQUE,
  ADD COLUMN privacy       JSONB NOT NULL DEFAULT '{}';

ALTER TABLE borrowers ADD COLUMN anonymized_at TIMESTAMPTZ;

-- Cada versión publicada se conserva: es la prueba de qué texto aceptó cada persona.
CREATE TABLE privacy_policies (
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version       INT NOT NULL,
  text          TEXT NOT NULL,
  published_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  published_at  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (org_id, version)
);

CREATE TABLE consents (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  borrower_id     UUID NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
  policy_version  INT NOT NULL,
  source          TEXT NOT NULL CHECK (source IN ('portal','mostrador')),
  guardian_name   TEXT,                 -- representante legal, si es menor de edad
  recorded_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  at              TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  FOREIGN KEY (org_id, policy_version) REFERENCES privacy_policies(org_id, version)
);
CREATE INDEX idx_consents_borrower ON consents (borrower_id, at DESC);

CREATE TABLE privacy_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  borrower_id  UUID NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('consulta','correccion','supresion','revocacion')),
  detail       TEXT,
  due_on       DATE NOT NULL,
  response     TEXT,
  created_at   TIMESTAMPTZ NOT NULL,
  closed_at    TIMESTAMPTZ,
  closed_by    UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_privacy_requests_org ON privacy_requests (org_id, closed_at, due_on);

-- La auditoría sigue sin poder cambiarse, salvo para quitar datos de una persona anonimizada: qué se hizo,
-- cuándo y sobre qué queda igual, y solo dentro de una transacción que lo pida de forma expresa.
CREATE OR REPLACE FUNCTION audit_log_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('kustodia.anonimizar', true) = 'si'
     AND (NEW.id, NEW.org_id, NEW.actor_kind, NEW.actor_id, NEW.action, NEW.entity_id, NEW.at)
         IS NOT DISTINCT FROM (OLD.id, OLD.org_id, OLD.actor_kind, OLD.actor_id, OLD.action, OLD.entity_id, OLD.at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'El registro de auditoría no se puede modificar ni borrar';
END $$;
