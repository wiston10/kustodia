/**
 * Contenido de los QR:
 *   activo:      "A:<código>"   (ej. "A:PORT-0001")
 *   prestatario: "P:<código>"   (ej. "P:1020304050")
 * Si el texto no trae prefijo (lector manual o carnet existente) se devuelve como 'desconocido'.
 */
export type ScannedKind = 'activo' | 'prestatario' | 'desconocido';

export interface ScannedCode {
  kind: ScannedKind;
  code: string;
}

const MAX_CODE = 64;

export function normalizeCode(raw: string): string {
  return String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_CODE);
}

export function parseScan(raw: string): ScannedCode | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const m = /^([AP]):(.*)$/i.exec(text);
  if (m) {
    const code = normalizeCode(m[2]);
    if (!code) return null;
    return { kind: m[1].toUpperCase() === 'A' ? 'activo' : 'prestatario', code };
  }
  return { kind: 'desconocido', code: normalizeCode(text) };
}

export const assetQrText = (code: string) => `A:${code}`;
export const borrowerQrText = (code: string) => `P:${code}`;

/** Código legible y corto para un activo nuevo: PREFIJO-0001. */
export function suggestAssetCode(categoryName: string, sequence: number): string {
  const prefix =
    categoryName
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 4)
      .toUpperCase() || 'ACT';
  return `${prefix}-${String(sequence).padStart(4, '0')}`;
}
