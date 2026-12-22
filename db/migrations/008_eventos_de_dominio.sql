-- Eventos de dominio: un registro único de lo que pasa en el negocio (préstamos, solicitudes, reservas, personas,
-- incidencias, activos), escrito en la misma transacción que el cambio. De aquí salen los webhooks y la consulta de
-- eventos por API. Aditiva: una tabla nueva; asset_events (la línea de tiempo del activo) sigue igual.
-- Para deshacerla:
--   DROP TABLE domain_events;
--   DELETE FROM schema_migrations WHERE name = '008_eventos_de_dominio';
CREATE TABLE domain_events (
  id           BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,     -- orden global: sirve de cursor para leer en orden
  org_id       VARCHAR(36) NOT NULL,
  type         VARCHAR(60) NOT NULL,                           -- p. ej. prestamo.creado, solicitud.aprobada
  version      INT NOT NULL DEFAULT 1,                         -- versión de la forma de `payload`
  entity       VARCHAR(30) NOT NULL,                           -- activo, prestamo, solicitud, reserva, persona, incidencia
  entity_id    VARCHAR(36) NOT NULL,
  asset_id     VARCHAR(36),
  borrower_id  VARCHAR(36),
  loan_id      VARCHAR(36),
  actor_id     VARCHAR(36),                                    -- NULL: el sistema, un kiosco o el portal
  payload      JSON NOT NULL DEFAULT ('{}'),
  occurred_at  DATETIME(3) NOT NULL,
  INDEX idx_domain_events_org (org_id, id),
  INDEX idx_domain_events_type (org_id, type, id),
  INDEX idx_domain_events_entity (entity, entity_id),
  INDEX idx_domain_events_borrower (borrower_id),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

-- Los webhooks ya enviados usaban "evt_<id de asset_events>". Se arranca después de ese número para que ningún
-- sistema que descarta repetidos por id confunda un evento nuevo con uno viejo.
SET @kustodia_next_event = (SELECT COALESCE(MAX(id), 0) + 1 FROM asset_events);
SET @kustodia_sql = CONCAT('ALTER TABLE domain_events AUTO_INCREMENT = ', @kustodia_next_event);
PREPARE kustodia_stmt FROM @kustodia_sql;
EXECUTE kustodia_stmt;
DEALLOCATE PREPARE kustodia_stmt;
