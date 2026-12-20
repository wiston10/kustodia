-- Métricas de pérdidas y registro de auditoría (quién hizo qué).
ALTER TABLE assets ADD COLUMN retire_kind TEXT CHECK (retire_kind IN ('perdida','robo','dano','obsoleto','otro'));
ALTER TABLE assets ADD COLUMN retired_at TIMESTAMPTZ;
-- Las bajas anteriores toman la fecha de su evento; no se sabe el tipo.
UPDATE assets a SET retire_kind = 'otro',
       retired_at = coalesce((SELECT max(at) FROM asset_events e WHERE e.asset_id = a.id AND e.type = 'DADO_DE_BAJA'), a.updated_at)
 WHERE a.status = 'baja';
CREATE INDEX idx_loans_org_out ON loans (org_id, checked_out_at DESC);

CREATE TABLE audit_log (
  id          BIGSERIAL PRIMARY KEY,
  org_id      UUID,                 -- sin llave foránea: el registro sobrevive a lo que describe
  actor_kind  TEXT NOT NULL CHECK (actor_kind IN ('usuario','plataforma','api')),
  actor_id    UUID,
  actor_name  TEXT NOT NULL,
  action      TEXT NOT NULL,        -- método y ruta, ej. "POST /assets/:id/retire"
  entity_id   TEXT,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip          TEXT,
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_org ON audit_log (org_id, id DESC);

CREATE FUNCTION audit_log_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'El registro de auditoría no se puede modificar ni borrar';
END $$;
CREATE TRIGGER audit_log_solo_agregar BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_inmutable();
