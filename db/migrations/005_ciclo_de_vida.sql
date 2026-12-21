-- Ciclo de vida del activo: compra, garantía y vida útil para calcular el valor en libros (depreciación lineal).
-- `assets.value` sigue siendo el valor de compra. Todo es opcional y aditivo: los activos existentes no cambian.
-- Para deshacerla:
--   ALTER TABLE assets DROP INDEX idx_assets_warranty, DROP COLUMN purchased_on, DROP COLUMN warranty_until,
--     DROP COLUMN useful_life_months, DROP COLUMN residual_value;
--   DELETE FROM schema_migrations WHERE name = '005_ciclo_de_vida';
ALTER TABLE assets
  ADD COLUMN purchased_on DATE NULL,
  ADD COLUMN warranty_until DATE NULL,
  ADD COLUMN useful_life_months INT NULL CHECK (useful_life_months IS NULL OR useful_life_months BETWEEN 1 AND 1200),
  ADD COLUMN residual_value DECIMAL(14,2) NULL;
CREATE INDEX idx_assets_warranty ON assets (org_id, warranty_until);
