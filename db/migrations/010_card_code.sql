-- Número propio del carnet (código de barras, QR o banda) cuando no es el mismo código o documento de la persona.
ALTER TABLE borrowers ADD COLUMN card_code TEXT;
CREATE UNIQUE INDEX idx_borrowers_card_code ON borrowers (org_id, card_code) WHERE card_code IS NOT NULL;
