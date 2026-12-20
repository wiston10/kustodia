-- Avisos de vencimiento por correo y WhatsApp.
ALTER TABLE organizations
  ADD COLUMN notify   JSONB NOT NULL DEFAULT '{}'::jsonb,       -- ver packages/shared/src/notify.ts
  ADD COLUMN timezone TEXT  NOT NULL DEFAULT 'America/Bogota';

CREATE TABLE notifications (
  id           BIGSERIAL PRIMARY KEY,
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  loan_id      UUID REFERENCES loans(id) ON DELETE CASCADE,
  borrower_id  UUID REFERENCES borrowers(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('por_vencer','vencido','plan','prueba')),
  channel      TEXT NOT NULL CHECK (channel IN ('email','whatsapp')),
  recipient    TEXT NOT NULL,
  subject      TEXT NOT NULL,
  body         TEXT NOT NULL,
  params       TEXT[] NOT NULL DEFAULT '{}',                    -- variables de la plantilla de WhatsApp
  status       TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','enviado','simulado','fallido','cancelado')),
  attempts     INT  NOT NULL DEFAULT 0,
  error        TEXT,
  next_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at      TIMESTAMPTZ,
  dedupe_key   TEXT NOT NULL UNIQUE                             -- un mismo aviso nunca se encola dos veces
);
CREATE INDEX idx_notifications_org ON notifications (org_id, created_at DESC);
CREATE INDEX idx_notifications_pending ON notifications (next_at) WHERE status = 'pendiente';
