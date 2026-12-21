-- =============================================================================
-- Capacidades comerciales (entitlements): excepciones por organización y registro de cambios comerciales.
-- Solo agrega tablas y una columna; no cambia ni borra datos existentes.
-- Para deshacerla (a mano, MySQL no deshace DDL):
--   DROP TABLE org_entitlement_overrides; DROP TABLE billing_changes; ALTER TABLE payments DROP COLUMN currency;
--   DELETE FROM schema_migrations WHERE name = '003_entitlements';
-- =============================================================================

-- Excepción que el super admin da a una organización (límite o sección), con motivo y vigencia.
-- Sobrevive al vencimiento y al cambio de plan; se revoca, nunca se borra.
CREATE TABLE org_entitlement_overrides (
  id               VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id           VARCHAR(36) NOT NULL,
  kind             VARCHAR(20) NOT NULL CHECK (kind IN ('asset_limit','user_limit','site_limit','feature','usage_limit')),
  `key`            VARCHAR(60) NOT NULL DEFAULT '',          -- sección o métrica; vacío en los límites
  value            JSON NOT NULL,                            -- número, null (sin límite) o true/false
  reason           TEXT NOT NULL,
  expires_at       DATETIME(3),                              -- NULL = sin vencimiento
  created_by       VARCHAR(36),
  created_by_name  VARCHAR(254) NOT NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  revoked_at       DATETIME(3),
  revoked_by_name  VARCHAR(254),
  revoke_reason    TEXT,
  INDEX idx_overrides_org (org_id, revoked_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

-- Quién cambió qué en lo comercial, cuándo y por qué (cambios manuales, excepciones, incidencias de pago).
-- Sin llave foránea, como audit_log: el registro sobrevive a lo que describe.
CREATE TABLE billing_changes (
  id          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id      VARCHAR(36),
  actor_kind  VARCHAR(20) NOT NULL CHECK (actor_kind IN ('plataforma','usuario','sistema','pasarela')),
  actor_id    VARCHAR(36),
  actor_name  VARCHAR(254) NOT NULL,
  action      VARCHAR(60) NOT NULL,
  old_values  JSON NOT NULL DEFAULT ('{}'),
  new_values  JSON NOT NULL DEFAULT ('{}'),
  reason      TEXT,
  dedupe_key  VARCHAR(255) COLLATE utf8mb4_bin UNIQUE,     -- una misma incidencia no se registra dos veces
  at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_billing_changes_org (org_id, id),
  INDEX idx_billing_changes_action (action, id)
);

-- Moneda de cada pago. Todos los pagos que ya existen son en pesos colombianos.
ALTER TABLE payments ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'COP';

-- Límites de activos puestos a mano antes de existir las excepciones: se conservan como excepción.
INSERT INTO org_entitlement_overrides (org_id, kind, `key`, value, reason, created_by_name)
SELECT id, 'asset_limit', '', CAST(asset_limit AS CHAR),
       'Límite manual que ya existía antes de las excepciones comerciales', 'Migración 003'
  FROM organizations
 WHERE asset_limit <> CASE plan WHEN 'gratis' THEN 50 WHEN 'basico' THEN 500 WHEN 'pro' THEN 5000 WHEN 'empresarial' THEN 100000 END;
