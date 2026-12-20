import { ASSET_COLUMNS, BORROWER_COLUMNS, parseCsv, readTable, type ImportTable } from '@kustodia/shared';

export const IMPORT_KINDS = {
  activos: { columns: ASSET_COLUMNS, path: '/assets/import', field: 'assets' },
  personas: { columns: BORROWER_COLUMNS, path: '/borrowers/import', field: 'borrowers' },
} as const;
export type ImportKind = keyof typeof IMPORT_KINDS;

/** Lee un .xlsx o .csv y reconoce sus columnas. El lector de Excel solo se descarga cuando se usa. */
export async function readImportFile(file: File, kind: ImportKind): Promise<ImportTable> {
  let raw: unknown[][];
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/universal-single-thread');
    raw = await readSheet(file);
  } else if (/\.xls$/i.test(file.name)) {
    throw new Error('Ese archivo es de un Excel antiguo (.xls). Guárdalo como .xlsx o .csv e intenta de nuevo.');
  } else {
    raw = parseCsv(decodeText(await file.arrayBuffer()));
  }
  // En personas se acepta el orden código;nombre;grupo;correo;teléfono sin encabezado.
  return readTable(raw, [...IMPORT_KINDS[kind].columns], { allowHeaderless: kind === 'personas' });
}

/** Excel en Windows suele guardar los CSV en Latin-1: si no es UTF-8 válido, se lee así para no dañar las tildes. */
export function decodeText(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}
