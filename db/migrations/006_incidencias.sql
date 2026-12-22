-- Incidencias: daños, pérdidas, robos y fallas como casos con gravedad, responsable, fecha límite y cierre.
-- Aditiva: dos tablas nuevas y un tipo más de aviso. No toca datos existentes.
-- Para deshacerla:
--   DROP TABLE incident_notes; DROP TABLE incidents;
--   DELETE FROM notifications WHERE kind = 'incidencia';
--   ALTER TABLE notifications DROP CONSTRAINT notifications_kind,
--     MODIFY kind VARCHAR(20) NOT NULL CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona'));
--   DELETE FROM schema_migrations WHERE name = '006_incidencias';
CREATE TABLE incidents (
  id               VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id           VARCHAR(36) NOT NULL,
  number           INT NOT NULL,                         -- consecutivo por organización: INC-1, INC-2…
  asset_id         VARCHAR(36) NOT NULL,
  loan_id          VARCHAR(36),                          -- préstamo en el que ocurrió
  borrower_id      VARCHAR(36),                          -- quien tenía el activo
  request_id       VARCHAR(36),                          -- reporte de daño hecho desde el portal
  maintenance_id   VARCHAR(36),                          -- reparación abierta por esta incidencia
  kind             VARCHAR(20) NOT NULL CHECK (kind IN ('dano','perdida','robo','falla','otro')),
  severity         VARCHAR(10) NOT NULL DEFAULT 'media' CHECK (severity IN ('alta','media','baja')),
  status           VARCHAR(20) NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta','en_curso','resuelta','descartada')),
  title            VARCHAR(200) NOT NULL,
  description      TEXT,
  photos           JSON NOT NULL DEFAULT ('[]'),
  assigned_to      VARCHAR(36),                          -- quien del equipo la atiende
  due_at           DATETIME(3) NOT NULL,                 -- fecha límite para resolverla
  opened_by        VARCHAR(36),
  opened_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  closed_by        VARCHAR(36),
  closed_at        DATETIME(3),
  resolution       TEXT,
  borrower_charge  DECIMAL(14,2) CHECK (borrower_charge IS NULL OR borrower_charge >= 0),   -- cobrado a quien lo tenía
  CHECK ((status IN ('resuelta','descartada')) = (closed_at IS NOT NULL)),
  UNIQUE KEY uq_incidents_number (org_id, number),
  INDEX idx_incidents_org (org_id, status, due_at),
  INDEX idx_incidents_asset (asset_id, opened_at),
  INDEX idx_incidents_assigned (assigned_to, status),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE SET NULL,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE SET NULL,
  FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE SET NULL,
  FOREIGN KEY (maintenance_id) REFERENCES maintenance(id) ON DELETE SET NULL,
  FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (opened_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (closed_by) REFERENCES users(id) ON DELETE SET NULL
);

-- Bitácora de cada incidencia: notas del equipo y cambios (estado, gravedad, responsable). Solo se agrega.
CREATE TABLE incident_notes (
  id           BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  incident_id  VARCHAR(36) NOT NULL,
  author_id    VARCHAR(36),
  kind         VARCHAR(20) NOT NULL DEFAULT 'nota' CHECK (kind IN ('nota','cambio')),
  body         TEXT NOT NULL,
  at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_incident_notes (incident_id, at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);

-- Aviso por correo a quien le asignan una incidencia
-- (la regla vieja va pegada a la columna: se redefine la columna sin ella y se agrega la nueva con nombre propio)
ALTER TABLE notifications MODIFY kind VARCHAR(20) NOT NULL,
  ADD CONSTRAINT notifications_kind CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona','incidencia'));
