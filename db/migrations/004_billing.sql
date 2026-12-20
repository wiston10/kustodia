-- Cobro en línea (Stripe / Wompi): prueba gratis, vencimiento del plan y pagos.
ALTER TABLE organizations
  ADD COLUMN billing_status         TEXT NOT NULL DEFAULT 'ninguna' CHECK (billing_status IN ('ninguna','prueba','activa','cancelada')),
  ADD COLUMN billing_provider       TEXT CHECK (billing_provider IN ('stripe','wompi','simulado')),
  ADD COLUMN plan_until             TIMESTAMPTZ,          -- NULL = sin vencimiento (gratis o asignado por el super admin)
  ADD COLUMN trial_used             BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN stripe_customer_id     TEXT,
  ADD COLUMN stripe_subscription_id TEXT;
CREATE UNIQUE INDEX uq_org_stripe_subscription ON organizations (stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
CREATE INDEX idx_org_plan_until ON organizations (plan_until) WHERE plan_until IS NOT NULL;

CREATE TABLE payments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL CHECK (provider IN ('stripe','wompi','simulado')),
  reference     TEXT NOT NULL UNIQUE,                     -- Wompi: referencia de pago; Stripe: id de la factura
  plan          TEXT NOT NULL CHECK (plan IN ('basico','pro','empresarial')),
  months        INT  NOT NULL DEFAULT 1 CHECK (months BETWEEN 1 AND 12),
  amount_cop    INT  NOT NULL CHECK (amount_cop > 0),
  status        TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobado','rechazado')),
  provider_id   TEXT,                                     -- id de la transacción en la pasarela
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at       TIMESTAMPTZ
);
CREATE INDEX idx_payments_org ON payments (org_id, created_at DESC);
