-- Super administradores de la plataforma (ven y gestionan todas las organizaciones).
-- No hay cuentas por defecto: se crean con `npm run superadmin` usando variables de entorno.
CREATE TABLE platform_admins (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_platform_admins_email ON platform_admins (lower(email));

-- Una organización suspendida no puede iniciar sesión ni usar la API.
ALTER TABLE organizations ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true;
