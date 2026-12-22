-- Aprobaciones multinivel: reglas por categoría o valor con varios niveles de visto bueno y escalamiento.
-- Aditiva: una tabla de reglas, una de decisiones y columnas nuevas en requests (vacías en las solicitudes de antes,
-- que siguen aprobándose con un solo visto bueno de quien administra). Un tipo más de aviso.
-- Para deshacerla:
--   DROP TABLE request_approvals; ALTER TABLE requests DROP FOREIGN KEY fk_requests_approval_rule;
--   ALTER TABLE requests DROP COLUMN approval_rule_id, DROP COLUMN approval_steps, DROP COLUMN approval_level,
--     DROP COLUMN level_since, DROP COLUMN escalate_after_hours, DROP COLUMN escalated_at, DROP COLUMN notified_level;
--   DROP TABLE approval_rules;
--   DELETE FROM notifications WHERE kind = 'aprobacion';
--   ALTER TABLE notifications DROP CONSTRAINT notifications_kind,
--     ADD CONSTRAINT notifications_kind CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona','incidencia'));
--   DELETE FROM schema_migrations WHERE name = '007_aprobaciones';
CREATE TABLE approval_rules (
  id                    VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id                VARCHAR(36) NOT NULL,
  name                  VARCHAR(120) NOT NULL,
  position              INT NOT NULL DEFAULT 0,          -- se aplica la primera que coincida, en este orden
  category_id           VARCHAR(36),                     -- NULL = cualquier categoría
  min_value             DECIMAL(14,2) CHECK (min_value IS NULL OR min_value >= 0),   -- activos de este valor o más
  applies_to            JSON NOT NULL DEFAULT ('["prestamo","renovacion"]'),
  steps                 JSON NOT NULL,                   -- niveles: [{"role":"admin"} | {"role":"owner"} | {"userId":"…"}]
  escalate_after_hours  INT CHECK (escalate_after_hours IS NULL OR escalate_after_hours BETWEEN 1 AND 720),
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_by            VARCHAR(36),
  created_at            DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_approval_rules_org (org_id, position),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES asset_categories(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

-- Cada solicitud guarda una copia de los niveles al crearse: cambiar la regla no altera las que ya están en curso.
ALTER TABLE requests
  ADD COLUMN approval_rule_id VARCHAR(36) NULL,
  ADD COLUMN approval_steps JSON NULL,
  ADD COLUMN approval_level INT NOT NULL DEFAULT 0,        -- nivel que espera respuesta (0 = sin niveles)
  ADD COLUMN level_since DATETIME(3) NULL,                 -- desde cuándo espera ese nivel
  ADD COLUMN escalate_after_hours INT NULL,
  ADD COLUMN escalated_at DATETIME(3) NULL,
  ADD COLUMN notified_level INT NOT NULL DEFAULT 0,        -- último nivel al que se le avisó por correo
  ADD CONSTRAINT fk_requests_approval_rule FOREIGN KEY (approval_rule_id) REFERENCES approval_rules(id) ON DELETE SET NULL;

-- Quién aprobó o rechazó cada nivel. Solo se agrega.
CREATE TABLE request_approvals (
  id           BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  request_id   VARCHAR(36) NOT NULL,
  level        INT NOT NULL,
  decision     VARCHAR(10) NOT NULL CHECK (decision IN ('aprobada','rechazada')),
  decided_by   VARCHAR(36),
  note         TEXT,
  at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_request_approvals_level (request_id, level),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE,
  FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
);

ALTER TABLE notifications DROP CONSTRAINT notifications_kind,
  ADD CONSTRAINT notifications_kind CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona','incidencia','aprobacion'));
