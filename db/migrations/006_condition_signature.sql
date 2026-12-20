-- Estado al devolver con daños, firma de quien recibe y mantenimiento con más detalle.
ALTER TABLE loans
  ADD COLUMN signature_out TEXT,                              -- firma como imagen PNG (data URL)
  ADD COLUMN damages       TEXT[] NOT NULL DEFAULT '{}';      -- claves de DAMAGE_LABEL en packages/shared

ALTER TABLE asset_categories ADD COLUMN requires_signature BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE maintenance
  ADD COLUMN kind     TEXT   NOT NULL DEFAULT 'correctivo' CHECK (kind IN ('correctivo','preventivo')),
  ADD COLUMN provider TEXT,                                   -- taller o persona que lo atiende
  ADD COLUMN photos   TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN loan_id  UUID REFERENCES loans(id) ON DELETE SET NULL;   -- préstamo en el que se dañó
CREATE INDEX idx_maintenance_asset ON maintenance (asset_id, opened_at DESC);
