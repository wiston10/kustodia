-- El registro de auditoría no se puede cambiar ni borrar, salvo para quitar datos de una persona anonimizada:
-- qué se hizo, cuándo y sobre qué queda igual, y solo en la conexión que lo pida (SET @kustodia_anonimizar = 'si').
-- Es opcional: algunos hostings compartidos no dejan crear triggers. Si falla, la API arranca igual y lo avisa.
CREATE TRIGGER audit_log_sin_cambios BEFORE UPDATE ON audit_log FOR EACH ROW
BEGIN
  IF NOT (@kustodia_anonimizar <=> 'si'
          AND NEW.id <=> OLD.id AND NEW.org_id <=> OLD.org_id AND NEW.actor_kind <=> OLD.actor_kind
          AND NEW.actor_id <=> OLD.actor_id AND NEW.action <=> OLD.action AND NEW.entity_id <=> OLD.entity_id
          AND NEW.at <=> OLD.at) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El registro de auditoría no se puede modificar ni borrar';
  END IF;
END;

CREATE TRIGGER audit_log_sin_borrar BEFORE DELETE ON audit_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El registro de auditoría no se puede modificar ni borrar';
