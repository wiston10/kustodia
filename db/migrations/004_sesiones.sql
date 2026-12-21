-- Revocar sesiones: cada token lleva la versión del usuario; subirla invalida todos sus tokens.
-- Los tokens emitidos antes no llevan versión y cuentan como 0, así que nadie pierde la sesión al aplicarla.
-- Para deshacerla: ALTER TABLE users DROP COLUMN token_version; ALTER TABLE platform_admins DROP COLUMN token_version;
--   DELETE FROM schema_migrations WHERE name = '004_sesiones';
ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0;
ALTER TABLE platform_admins ADD COLUMN token_version INT NOT NULL DEFAULT 0;
