-- Llaves biométricas (Face ID, Touch ID, huella, Windows Hello) vinculadas con WebAuthn / passkeys.
-- Solo se guarda la llave PÚBLICA: la biometría nunca sale del dispositivo.
CREATE TABLE webauthn_credentials (
  id            TEXT PRIMARY KEY,                 -- credential ID (base64url)
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key    BYTEA NOT NULL,
  counter       BIGINT NOT NULL DEFAULT 0,
  transports    TEXT[] NOT NULL DEFAULT '{}',
  device_name   TEXT NOT NULL DEFAULT 'Dispositivo',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ
);
CREATE INDEX ix_webauthn_user ON webauthn_credentials (user_id);
