-- Motor de reglas: «cuando pase X (y se cumpla Y), hacer Z». Lee los eventos de dominio (migración 008). Aditiva.
-- Para deshacerla:
--   DELETE FROM notifications WHERE kind = 'regla';
--   ALTER TABLE notifications DROP CONSTRAINT notifications_kind,
--     ADD CONSTRAINT notifications_kind CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona','incidencia','aprobacion','resumen'));
--   DROP TABLE automation_runs; DROP TABLE automation_rules;
--   DELETE FROM schema_migrations WHERE name = '010_reglas';
CREATE TABLE automation_rules (
  id             VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id         VARCHAR(36) NOT NULL,
  name           VARCHAR(120) NOT NULL,
  event          VARCHAR(60) NOT NULL,                 -- tipo de evento de dominio, p. ej. prestamo.vencido
  conditions     JSON NOT NULL DEFAULT ('{}'),          -- categoryId, siteId, minValue (todas opcionales)
  action         VARCHAR(30) NOT NULL CHECK (action IN ('avisar','abrir_incidencia','advertir_persona')),
  params         JSON NOT NULL DEFAULT ('{}'),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  last_event_id  BIGINT NOT NULL DEFAULT 0,             -- hasta dónde leyó; al crearla, el último evento existente
  runs           INT NOT NULL DEFAULT 0,
  last_run_at    DATETIME(3),
  created_by     VARCHAR(36),
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_automation_rules_org (org_id, is_active),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE automation_runs (
  id        BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rule_id   VARCHAR(36) NOT NULL,
  org_id    VARCHAR(36) NOT NULL,
  event_id  BIGINT NOT NULL,
  status    VARCHAR(20) NOT NULL CHECK (status IN ('hecha','omitida','fallida')),
  detail    VARCHAR(500),
  at        DATETIME(3) NOT NULL,
  UNIQUE KEY uq_automation_runs (rule_id, event_id),     -- una regla nunca actúa dos veces por el mismo evento
  INDEX idx_automation_runs_org (org_id, id),
  FOREIGN KEY (rule_id) REFERENCES automation_rules(id) ON DELETE CASCADE,
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

ALTER TABLE notifications DROP CONSTRAINT notifications_kind,
  ADD CONSTRAINT notifications_kind CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona','incidencia','aprobacion','resumen','regla'));
