-- Asistente con IA: apagado por defecto porque envía datos a un proveedor externo.
ALTER TABLE organizations ADD COLUMN assistant_enabled BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE assistant_usage (
  org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day            DATE NOT NULL,
  questions      INT NOT NULL DEFAULT 0,
  input_tokens   BIGINT NOT NULL DEFAULT 0,
  output_tokens  BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, day)
);
