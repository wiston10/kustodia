-- =============================================================================
-- Kustodia en MySQL / MariaDB (10.6 o más nuevo). Préstamo y custodia de activos con QR, multi-organización.
-- Cada tabla de negocio lleva org_id; la API filtra SIEMPRE por la organización del token.
-- Ids: UUID en texto. Fechas: DATETIME(3) en UTC (cada conexión usa time_zone '+00:00').
-- Las columnas JSON guardan objetos o listas; la API las convierte (ver apps/api/src/db/db.ts).
-- Las columnas *_hash, *_token, secretos e ids externos usan utf8mb4_bin: se comparan exactas.
-- =============================================================================

-- ------------------------------------------------------------- organizaciones
CREATE TABLE organizations (
  id                      VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  name                    VARCHAR(200) NOT NULL,
  slug                    VARCHAR(100) NOT NULL UNIQUE,
  sector                  VARCHAR(20) NOT NULL CHECK (sector IN ('educacion','empresa','salud','eventos','municipio','coworking','otro')),
  plan                    VARCHAR(20) NOT NULL DEFAULT 'gratis' CHECK (plan IN ('gratis','basico','pro','empresarial')),
  asset_limit             INT NOT NULL DEFAULT 50,
  policy                  JSON NOT NULL DEFAULT ('{}'),        -- reglas de préstamo (packages/shared/src/policy.ts)
  is_active               BOOLEAN NOT NULL DEFAULT TRUE,       -- suspendida = no entra nadie
  billing_status          VARCHAR(20) NOT NULL DEFAULT 'ninguna' CHECK (billing_status IN ('ninguna','prueba','activa','cancelada')),
  billing_provider        VARCHAR(20) CHECK (billing_provider IN ('stripe','wompi','simulado')),
  plan_until              DATETIME(3),                         -- NULL = sin vencimiento
  trial_used              BOOLEAN NOT NULL DEFAULT FALSE,
  stripe_customer_id      VARCHAR(255) COLLATE utf8mb4_bin,
  stripe_subscription_id  VARCHAR(255) COLLATE utf8mb4_bin UNIQUE,
  notify                  JSON NOT NULL DEFAULT ('{}'),        -- packages/shared/src/notify.ts
  timezone                VARCHAR(64) NOT NULL DEFAULT 'America/Bogota',
  portal                  JSON NOT NULL DEFAULT ('{}'),
  assistant_enabled       BOOLEAN NOT NULL DEFAULT FALSE,      -- apagado: envía datos a un proveedor externo
  location                JSON NOT NULL DEFAULT ('{}'),
  branding                JSON NOT NULL DEFAULT ('{}'),
  custom_domain           VARCHAR(253) UNIQUE,
  privacy                 JSON NOT NULL DEFAULT ('{}'),
  created_at              DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_org_plan_until (plan_until)
);

-- ------------------------------------------------------------- sedes
CREATE TABLE sites (
  id          VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id      VARCHAR(36) NOT NULL,
  name        VARCHAR(200) NOT NULL,
  address     TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_sites_name (org_id, name),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------- personal que opera
CREATE TABLE users (
  id             VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id         VARCHAR(36) NOT NULL,
  email          VARCHAR(254) NOT NULL,
  name           VARCHAR(200) NOT NULL,
  role           VARCHAR(20) NOT NULL CHECK (role IN ('owner','admin','operador','consulta')),
  password_hash  VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  site_id        VARCHAR(36),
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_users_email (email),                           -- el cotejamiento no distingue mayúsculas
  INDEX idx_users_org (org_id),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE SET NULL
);

CREATE TABLE platform_admins (
  id            VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  email         VARCHAR(254) NOT NULL,
  name          VARCHAR(200) NOT NULL,
  password_hash VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_platform_admins_email (email)
);

-- Face ID / huella (WebAuthn). Solo la llave PÚBLICA: la biometría nunca sale del dispositivo.
CREATE TABLE webauthn_credentials (
  id            VARCHAR(512) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,   -- credential ID (base64url)
  user_id       VARCHAR(36) NOT NULL,
  public_key    BLOB NOT NULL,
  counter       BIGINT NOT NULL DEFAULT 0,
  transports    JSON NOT NULL DEFAULT ('[]'),
  device_name   VARCHAR(100) NOT NULL DEFAULT 'Dispositivo',
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_used_at  DATETIME(3),
  INDEX ix_webauthn_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------- prestatarios
CREATE TABLE borrowers (
  id                 VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id             VARCHAR(36) NOT NULL,
  code               VARCHAR(100) NOT NULL,       -- documento, código de empleado o carnet
  full_name          VARCHAR(200) NOT NULL,
  email              VARCHAR(254),
  phone              VARCHAR(40),
  group_name         VARCHAR(200),                -- curso, ficha, área, dependencia...
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  notes              TEXT,
  card_code          VARCHAR(100),                -- número propio del carnet, si no es el código
  portal_valid_from  DATETIME(3),                 -- sesiones del portal anteriores dejan de servir
  anonymized_at      DATETIME(3),
  created_at         DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_borrowers_code (org_id, code),
  UNIQUE KEY uq_borrowers_card_code (org_id, card_code),
  INDEX idx_borrowers_name (org_id, full_name),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------- categorías y activos
CREATE TABLE asset_categories (
  id                     VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id                 VARCHAR(36) NOT NULL,
  name                   VARCHAR(200) NOT NULL,
  default_loan_hours     INT NOT NULL DEFAULT 24 CHECK (default_loan_hours > 0),
  requires_photos        BOOLEAN NOT NULL DEFAULT FALSE,
  requires_signature     BOOLEAN NOT NULL DEFAULT FALSE,
  requires_person_photo  BOOLEAN NOT NULL DEFAULT FALSE,
  requires_approval      BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE KEY uq_categories_name (org_id, name),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE TABLE assets (
  id             VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id         VARCHAR(36) NOT NULL,
  category_id    VARCHAR(36),
  site_id        VARCHAR(36),
  code           VARCHAR(100) NOT NULL,           -- lo que va en el QR
  name           VARCHAR(200) NOT NULL,
  brand          VARCHAR(200),
  model          VARCHAR(200),
  serial         VARCHAR(200),
  location       VARCHAR(200),
  status         VARCHAR(20) NOT NULL DEFAULT 'disponible' CHECK (status IN ('disponible','prestado','mantenimiento','traslado','baja')),
  `condition`    VARCHAR(20) NOT NULL DEFAULT 'bueno' CHECK (`condition` IN ('bueno','regular','danado')),
  value          DECIMAL(14,2),
  notes          TEXT,
  retire_kind    VARCHAR(20) CHECK (retire_kind IN ('perdida','robo','dano','obsoleto','otro')),
  retired_at     DATETIME(3),
  outside_since  DATETIME(3),
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_assets_code (org_id, code),
  INDEX idx_assets_status (org_id, status),
  INDEX idx_assets_site (site_id),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES asset_categories(id) ON DELETE SET NULL,
  FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE RESTRICT
);

-- ------------------------------------------------------------- préstamos
CREATE TABLE loans (
  id                VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id            VARCHAR(36) NOT NULL,
  asset_id          VARCHAR(36) NOT NULL,
  borrower_id       VARCHAR(36) NOT NULL,
  site_id           VARCHAR(36),                  -- sede desde la que se prestó
  checked_out_at    DATETIME(3) NOT NULL,
  due_at            DATETIME(3) NOT NULL,
  returned_at       DATETIME(3),
  checked_out_by    VARCHAR(36),
  returned_to       VARCHAR(36),
  condition_out     VARCHAR(20) NOT NULL CHECK (condition_out IN ('bueno','regular','danado')),
  condition_in      VARCHAR(20) CHECK (condition_in IN ('bueno','regular','danado')),
  photos_out        JSON NOT NULL DEFAULT ('[]'),
  photos_in         JSON NOT NULL DEFAULT ('[]'),
  notes_out         TEXT,
  notes_in          TEXT,
  client_id_out     VARCHAR(100) COLLATE utf8mb4_bin,   -- idempotencia de operaciones hechas sin internet
  client_id_in      VARCHAR(100) COLLATE utf8mb4_bin,
  recorded_offline  BOOLEAN NOT NULL DEFAULT FALSE,
  signature_out     MEDIUMTEXT,                   -- firma PNG (data URL)
  damages           JSON NOT NULL DEFAULT ('[]'),
  person_photo      MEDIUMTEXT,
  overdue_event_at  DATETIME(3),                  -- para avisar una sola vez que venció
  -- Un activo solo puede tener un préstamo abierto
  open_asset_id     VARCHAR(36) AS (IF(returned_at IS NULL, asset_id, NULL)) STORED,
  CHECK (due_at > checked_out_at),
  CHECK (returned_at IS NULL OR returned_at >= checked_out_at),
  UNIQUE KEY uq_loans_open_asset (open_asset_id),
  UNIQUE KEY uq_loans_client_out (org_id, client_id_out),
  UNIQUE KEY uq_loans_client_in (org_id, client_id_in),
  INDEX idx_loans_open_due (org_id, returned_at, due_at),
  INDEX idx_loans_borrower (borrower_id),
  INDEX idx_loans_org_out (org_id, checked_out_at),
  INDEX idx_loans_overdue_event (returned_at, overdue_event_at, due_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE RESTRICT,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE RESTRICT,
  FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE SET NULL,
  FOREIGN KEY (checked_out_by) REFERENCES users(id),
  FOREIGN KEY (returned_to) REFERENCES users(id)
);

-- ------------------------------------------------------------- reservas
CREATE TABLE reservations (
  id           VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  asset_id     VARCHAR(36) NOT NULL,
  borrower_id  VARCHAR(36) NOT NULL,
  starts_at    DATETIME(3) NOT NULL,
  ends_at      DATETIME(3) NOT NULL,
  status       VARCHAR(20) NOT NULL DEFAULT 'activa' CHECK (status IN ('activa','cumplida','cancelada')),
  created_by   VARCHAR(36),
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CHECK (ends_at > starts_at),
  INDEX idx_reservations_asset (asset_id, status, starts_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- ------------------------------------------------------------- sanciones
CREATE TABLE sanctions (
  id           VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  borrower_id  VARCHAR(36) NOT NULL,
  loan_id      VARCHAR(36),
  kind         VARCHAR(20) NOT NULL CHECK (kind IN ('bloqueo','advertencia')),
  reason       TEXT NOT NULL,
  starts_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ends_at      DATETIME(3),                       -- NULL en advertencias
  lifted_at    DATETIME(3),
  created_by   VARCHAR(36),
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_sanctions_borrower (borrower_id, lifted_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE CASCADE,
  FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

-- ------------------------------------------------------------- mantenimiento
CREATE TABLE maintenance (
  id             VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id         VARCHAR(36) NOT NULL,
  asset_id       VARCHAR(36) NOT NULL,
  loan_id        VARCHAR(36),                     -- préstamo en el que se dañó
  kind           VARCHAR(20) NOT NULL DEFAULT 'correctivo' CHECK (kind IN ('correctivo','preventivo')),
  reason         TEXT NOT NULL,
  resolution     TEXT,
  provider       VARCHAR(200),
  photos         JSON NOT NULL DEFAULT ('[]'),
  cost           DECIMAL(14,2),
  opened_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  closed_at      DATETIME(3),
  opened_by      VARCHAR(36),
  closed_by      VARCHAR(36),
  open_asset_id  VARCHAR(36) AS (IF(closed_at IS NULL, asset_id, NULL)) STORED,
  UNIQUE KEY uq_maintenance_open (open_asset_id),
  INDEX idx_maintenance_asset (asset_id, opened_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE SET NULL,
  FOREIGN KEY (opened_by) REFERENCES users(id),
  FOREIGN KEY (closed_by) REFERENCES users(id)
);

-- ------------------------------------------------------------- historial (solo se agrega)
CREATE TABLE asset_events (
  id           BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  asset_id     VARCHAR(36) NOT NULL,
  type         VARCHAR(40) NOT NULL,
  actor_id     VARCHAR(36),
  borrower_id  VARCHAR(36),
  loan_id      VARCHAR(36),
  data         JSON NOT NULL DEFAULT ('{}'),
  at           DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_asset_events_asset (asset_id, at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_id) REFERENCES users(id),
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id),
  FOREIGN KEY (loan_id) REFERENCES loans(id)
);

-- ------------------------------------------------------------- traslados entre sedes
CREATE TABLE transfers (
  id            VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id        VARCHAR(36) NOT NULL,
  from_site_id  VARCHAR(36) NOT NULL,
  to_site_id    VARCHAR(36) NOT NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'en_transito' CHECK (status IN ('en_transito','recibido','cancelado')),
  notes         TEXT,
  created_by    VARCHAR(36),
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  closed_by     VARCHAR(36),
  closed_at     DATETIME(3),
  CHECK (from_site_id <> to_site_id),
  INDEX idx_transfers_org (org_id, created_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (from_site_id) REFERENCES sites(id) ON DELETE RESTRICT,
  FOREIGN KEY (to_site_id) REFERENCES sites(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (closed_by) REFERENCES users(id)
);

CREATE TABLE transfer_items (
  transfer_id  VARCHAR(36) NOT NULL,
  asset_id     VARCHAR(36) NOT NULL,
  received_at  DATETIME(3),
  PRIMARY KEY (transfer_id, asset_id),
  FOREIGN KEY (transfer_id) REFERENCES transfers(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------- cobro
CREATE TABLE payments (
  id            VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id        VARCHAR(36) NOT NULL,
  provider      VARCHAR(20) NOT NULL CHECK (provider IN ('stripe','wompi','simulado')),
  reference     VARCHAR(255) COLLATE utf8mb4_bin NOT NULL UNIQUE,   -- Wompi: referencia; Stripe: id de la factura
  plan          VARCHAR(20) NOT NULL CHECK (plan IN ('basico','pro','empresarial')),
  months        INT NOT NULL DEFAULT 1 CHECK (months BETWEEN 1 AND 12),
  amount_cop    INT NOT NULL CHECK (amount_cop > 0),
  status        VARCHAR(20) NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobado','rechazado')),
  provider_id   VARCHAR(255) COLLATE utf8mb4_bin,
  created_by    VARCHAR(36),
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  paid_at       DATETIME(3),
  INDEX idx_payments_org (org_id, created_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

-- ------------------------------------------------------------- avisos
CREATE TABLE notifications (
  id           BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  loan_id      VARCHAR(36),
  borrower_id  VARCHAR(36),
  kind         VARCHAR(20) NOT NULL CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona')),
  channel      VARCHAR(20) NOT NULL CHECK (channel IN ('email','whatsapp')),
  recipient    VARCHAR(254) NOT NULL,
  subject      VARCHAR(500) NOT NULL,
  body         TEXT NOT NULL,
  params       JSON NOT NULL DEFAULT ('[]'),      -- variables de la plantilla de WhatsApp
  status       VARCHAR(20) NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','enviado','simulado','fallido','cancelado')),
  attempts     INT NOT NULL DEFAULT 0,
  error        TEXT,
  next_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  sent_at      DATETIME(3),
  dedupe_key   VARCHAR(255) COLLATE utf8mb4_bin NOT NULL UNIQUE,      -- un mismo aviso nunca se encola dos veces
  INDEX idx_notifications_org (org_id, created_at),
  INDEX idx_notifications_pending (status, next_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE CASCADE,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------- auditoría (quién hizo qué)
CREATE TABLE audit_log (
  id          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id      VARCHAR(36),                      -- sin llave foránea: el registro sobrevive a lo que describe
  actor_kind  VARCHAR(20) NOT NULL CHECK (actor_kind IN ('usuario','plataforma','api','portal','kiosco')),
  actor_id    VARCHAR(36),
  actor_name  VARCHAR(254) NOT NULL,
  action      VARCHAR(200) NOT NULL,            -- método y ruta, ej. "POST /assets/:id/retire"
  entity_id   VARCHAR(100),
  data        JSON NOT NULL DEFAULT ('{}'),
  ip          VARCHAR(64),
  at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_audit_org (org_id, id)
);

-- ------------------------------------------------------------- API pública y webhooks
CREATE TABLE api_keys (
  id            VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id        VARCHAR(36) NOT NULL,
  name          VARCHAR(200) NOT NULL,
  prefix        VARCHAR(20) NOT NULL,
  key_hash      VARCHAR(64) COLLATE utf8mb4_bin NOT NULL UNIQUE,      -- sha256: la llave solo se muestra al crearla
  scope         VARCHAR(20) NOT NULL CHECK (scope IN ('lectura','operacion','gestion')),
  created_by    VARCHAR(36) NOT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_used_at  DATETIME(3),
  revoked_at    DATETIME(3),
  INDEX idx_api_keys_org (org_id),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE webhook_endpoints (
  id          VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id      VARCHAR(36) NOT NULL,
  url         VARCHAR(2000) NOT NULL,
  events      JSON NOT NULL,
  secret      VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,             -- firma los envíos; se necesita en claro
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  failures    INT NOT NULL DEFAULT 0,
  created_by  VARCHAR(36),
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_webhook_endpoints_org (org_id),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE webhook_deliveries (
  id               VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  endpoint_id      VARCHAR(36) NOT NULL,
  event            VARCHAR(60) NOT NULL,
  payload          JSON NOT NULL,
  status           VARCHAR(20) NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','entregado','fallido')),
  attempts         INT NOT NULL DEFAULT 0,
  next_at          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  response_status  INT,
  error            TEXT,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  delivered_at     DATETIME(3),
  INDEX idx_webhook_deliveries_due (status, next_at),
  INDEX idx_webhook_deliveries_endpoint (endpoint_id, created_at),
  FOREIGN KEY (endpoint_id) REFERENCES webhook_endpoints(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------- solicitudes
CREATE TABLE requests (
  id              VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id          VARCHAR(36) NOT NULL,
  kind            VARCHAR(20) NOT NULL CHECK (kind IN ('prestamo','renovacion','dano')),
  source          VARCHAR(20) NOT NULL CHECK (source IN ('mostrador','portal','kiosco')),
  asset_id        VARCHAR(36) NOT NULL,
  borrower_id     VARCHAR(36) NOT NULL,
  loan_id         VARCHAR(36),
  reservation_id  VARCHAR(36),
  starts_at       DATETIME(3),
  ends_at         DATETIME(3),
  note            TEXT,
  photos          JSON NOT NULL DEFAULT ('[]'),
  status          VARCHAR(20) NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobada','rechazada','usada','cancelada')),
  requested_by    VARCHAR(36),
  decided_by      VARCHAR(36),
  decided_at      DATETIME(3),
  decision_note   TEXT,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- Repetir el mismo pedido no llena la bandeja
  pending_key     VARCHAR(100) AS (IF(status = 'pendiente', CONCAT(asset_id, '|', borrower_id, '|', kind), NULL)) STORED,
  CHECK (kind = 'dano' OR ends_at IS NOT NULL),
  CHECK (kind <> 'prestamo' OR ends_at > starts_at),
  CHECK (kind = 'prestamo' OR loan_id IS NOT NULL),
  UNIQUE KEY uq_requests_pending (pending_key),
  INDEX idx_requests_org (org_id, status, created_at),
  INDEX idx_requests_approved (asset_id, borrower_id, status),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE CASCADE,
  FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE CASCADE,
  FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE SET NULL,
  FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
);

-- ------------------------------------------------------------- portal y kiosco
CREATE TABLE portal_access (
  id           VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  borrower_id  VARCHAR(36) NOT NULL,
  kind         VARCHAR(20) NOT NULL CHECK (kind IN ('codigo','enlace')),
  secret_hash  VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
  attempts     INT NOT NULL DEFAULT 0,
  expires_at   DATETIME(3) NOT NULL,
  used_at      DATETIME(3),
  created_by   VARCHAR(36),
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  link_hash    VARCHAR(64) COLLATE utf8mb4_bin AS (IF(kind = 'enlace', secret_hash, NULL)) STORED,
  UNIQUE KEY uq_portal_access_link (link_hash),
  INDEX idx_portal_access_borrower (borrower_id, kind, created_at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE kiosks (
  id            VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id        VARCHAR(36) NOT NULL,
  site_id       VARCHAR(36) NOT NULL,
  name          VARCHAR(200) NOT NULL,
  token_hash    VARCHAR(64) COLLATE utf8mb4_bin NOT NULL UNIQUE,
  created_by    VARCHAR(36),
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at  DATETIME(3),
  revoked_at    DATETIME(3),
  INDEX idx_kiosks_org (org_id),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (site_id) REFERENCES sites(id),
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

-- ------------------------------------------------------------- asistente con IA
CREATE TABLE assistant_usage (
  org_id         VARCHAR(36) NOT NULL,
  day            DATE NOT NULL,
  questions      INT NOT NULL DEFAULT 0,
  input_tokens   BIGINT NOT NULL DEFAULT 0,
  output_tokens  BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, day),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------- ubicación
CREATE TABLE zones (
  id          VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id      VARCHAR(36) NOT NULL,
  name        VARCHAR(200) NOT NULL,
  lat         DOUBLE NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng         DOUBLE NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radius_m    INT NOT NULL CHECK (radius_m BETWEEN 30 AND 100000),
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_zones_name (org_id, name),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE
);

CREATE TABLE trackers (
  id            VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id        VARCHAR(36) NOT NULL,
  asset_id      VARCHAR(36) NOT NULL UNIQUE,
  kind          VARCHAR(20) NOT NULL CHECK (kind IN ('gps','bluetooth','simulado')),
  token_hash    VARCHAR(64) COLLATE utf8mb4_bin UNIQUE,   -- null en los simulados
  battery       INT CHECK (battery BETWEEN 0 AND 100),
  last_seen_at  DATETIME(3),
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CHECK ((kind = 'simulado') = (token_hash IS NULL)),
  INDEX idx_trackers_org (org_id),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
);

CREATE TABLE positions (
  id          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id      VARCHAR(36) NOT NULL,
  asset_id    VARCHAR(36) NOT NULL,
  loan_id     VARCHAR(36),
  source      VARCHAR(20) NOT NULL CHECK (source IN ('entrega','devolucion','rastreador','simulado')),
  lat         DOUBLE NOT NULL,
  lng         DOUBLE NOT NULL,
  accuracy_m  INT,
  outside     BOOLEAN,                          -- null: sin zonas o sin certeza
  at          DATETIME(3) NOT NULL,
  INDEX idx_positions_asset (asset_id, at),
  INDEX idx_positions_at (at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------- lockers
CREATE TABLE lockers (
  id          VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id      VARCHAR(36) NOT NULL,
  site_id     VARCHAR(36) NOT NULL,
  name        VARCHAR(200) NOT NULL,
  driver      VARCHAR(20) NOT NULL CHECK (driver IN ('simulado','http')),
  url         VARCHAR(2000),
  secret      VARCHAR(255) COLLATE utf8mb4_bin,   -- firma las órdenes de apertura
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_lockers_name (org_id, name),
  CHECK (driver = 'simulado' OR (url IS NOT NULL AND secret IS NOT NULL)),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (site_id) REFERENCES sites(id)
);

CREATE TABLE locker_doors (
  id         VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  locker_id  VARCHAR(36) NOT NULL,
  number     INT NOT NULL CHECK (number BETWEEN 1 AND 500),
  asset_id   VARCHAR(36) UNIQUE,
  UNIQUE KEY uq_locker_doors_number (locker_id, number),
  FOREIGN KEY (locker_id) REFERENCES lockers(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL
);

CREATE TABLE locker_openings (
  id           VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  door_id      VARCHAR(36) NOT NULL,
  asset_id     VARCHAR(36),
  borrower_id  VARCHAR(36),
  user_id      VARCHAR(36),
  kiosk_id     VARCHAR(36),
  reason       VARCHAR(20) NOT NULL CHECK (reason IN ('prestamo','devolucion','manual')),
  ok           BOOLEAN,                         -- null mientras responde el locker
  error        TEXT,
  at           DATETIME(3) NOT NULL,
  seq          BIGINT NOT NULL AUTO_INCREMENT UNIQUE,  -- desempata aperturas del mismo instante
  INDEX idx_locker_openings_org (org_id, at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (door_id) REFERENCES locker_doors(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (kiosk_id) REFERENCES kiosks(id) ON DELETE SET NULL
);

-- ------------------------------------------------------------- protección de datos (Ley 1581 de 2012)
-- Cada versión publicada se conserva: es la prueba de qué texto aceptó cada persona.
CREATE TABLE privacy_policies (
  org_id        VARCHAR(36) NOT NULL,
  version       INT NOT NULL,
  text          MEDIUMTEXT NOT NULL,
  published_by  VARCHAR(36),
  published_at  DATETIME(3) NOT NULL,
  PRIMARY KEY (org_id, version),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE consents (
  id              VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id          VARCHAR(36) NOT NULL,
  borrower_id     VARCHAR(36) NOT NULL,
  policy_version  INT NOT NULL,
  source          VARCHAR(20) NOT NULL CHECK (source IN ('portal','mostrador')),
  guardian_name   VARCHAR(200),                 -- representante legal, si es menor de edad
  recorded_by     VARCHAR(36),
  at              DATETIME(3) NOT NULL,
  revoked_at      DATETIME(3),
  INDEX idx_consents_borrower (borrower_id, at),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE CASCADE,
  FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (org_id, policy_version) REFERENCES privacy_policies(org_id, version)
);

CREATE TABLE privacy_requests (
  id           VARCHAR(36) NOT NULL DEFAULT (UUID()) PRIMARY KEY,
  org_id       VARCHAR(36) NOT NULL,
  borrower_id  VARCHAR(36) NOT NULL,
  kind         VARCHAR(20) NOT NULL CHECK (kind IN ('consulta','correccion','supresion','revocacion')),
  detail       TEXT,
  due_on       DATE NOT NULL,
  response     TEXT,
  created_at   DATETIME(3) NOT NULL,
  closed_at    DATETIME(3),
  closed_by    VARCHAR(36),
  INDEX idx_privacy_requests_org (org_id, closed_at, due_on),
  FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY (borrower_id) REFERENCES borrowers(id) ON DELETE CASCADE,
  FOREIGN KEY (closed_by) REFERENCES users(id) ON DELETE SET NULL
);
