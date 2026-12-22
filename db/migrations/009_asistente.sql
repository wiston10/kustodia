-- Asistente: resumen semanal por correo (opcional, apagado por defecto) y su aviso. Aditiva.
-- Para deshacerla:
--   DELETE FROM notifications WHERE kind = 'resumen';
--   ALTER TABLE notifications DROP CONSTRAINT notifications_kind,
--     ADD CONSTRAINT notifications_kind CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona','incidencia','aprobacion'));
--   ALTER TABLE organizations DROP COLUMN weekly_digest, DROP COLUMN digest_sent_on;
--   DELETE FROM schema_migrations WHERE name = '009_asistente';
ALTER TABLE organizations
  ADD COLUMN weekly_digest  BOOLEAN NOT NULL DEFAULT FALSE,   -- resumen de la semana por correo al dueño y administradores
  ADD COLUMN digest_sent_on DATE;                             -- último lunes (hora local) en que salió

ALTER TABLE notifications DROP CONSTRAINT notifications_kind,
  ADD CONSTRAINT notifications_kind CHECK (kind IN ('por_vencer','vencido','plan','prueba','solicitud','zona','incidencia','aprobacion','resumen'));
