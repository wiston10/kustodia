/**
 * Lectura de tablas de Excel o CSV para la carga inicial. Aquí solo se reconocen las columnas y se limpian
 * los textos; la API valida y guarda.
 */
export interface ImportColumn {
  key: string;
  label: string;
  required?: boolean;
  /** Otros encabezados aceptados (sin tildes ni mayúsculas). */
  aliases?: string[];
  example: string;
}

export const BORROWER_COLUMNS: ImportColumn[] = [
  { key: 'code', label: 'Código', required: true, aliases: ['documento', 'cedula', 'identificacion', 'carnet', 'id', 'codigo o documento'], example: '1020304050' },
  { key: 'fullName', label: 'Nombre', required: true, aliases: ['nombre completo', 'nombres', 'persona', 'nombres y apellidos'], example: 'Ana Pérez' },
  { key: 'groupName', label: 'Grupo', aliases: ['curso', 'ficha', 'area', 'dependencia', 'grado', 'departamento'], example: '11A' },
  { key: 'email', label: 'Correo', aliases: ['email', 'e-mail', 'correo electronico'], example: 'ana@correo.com' },
  { key: 'phone', label: 'Teléfono', aliases: ['celular', 'movil', 'whatsapp', 'tel'], example: '3001234567' },
  { key: 'notes', label: 'Notas', aliases: ['observaciones', 'comentarios'], example: '' },
];

export const ASSET_COLUMNS: ImportColumn[] = [
  { key: 'name', label: 'Nombre', required: true, aliases: ['activo', 'equipo', 'descripcion', 'articulo', 'item'], example: 'Portátil Lenovo T14' },
  { key: 'code', label: 'Código', aliases: ['placa', 'codigo interno', 'id', 'etiqueta', 'inventario'], example: 'PORT-0001' },
  { key: 'category', label: 'Categoría', aliases: ['tipo', 'clase', 'grupo'], example: 'Portátiles' },
  { key: 'brand', label: 'Marca', example: 'Lenovo' },
  { key: 'model', label: 'Modelo', aliases: ['referencia'], example: 'T14' },
  { key: 'serial', label: 'Serial', aliases: ['serie', 'numero de serie', 'no. serie', 's/n'], example: 'PF3ABC12' },
  { key: 'site', label: 'Sede', aliases: ['sucursal'], example: 'Sede principal' },
  { key: 'location', label: 'Ubicación', aliases: ['lugar', 'bodega', 'salon'], example: 'Sala 2' },
  { key: 'condition', label: 'Estado', aliases: ['condicion'], example: 'bueno' },
  { key: 'value', label: 'Valor', aliases: ['precio', 'costo', 'valor compra'], example: '3500000' },
  { key: 'notes', label: 'Notas', aliases: ['observaciones', 'comentarios'], example: '' },
];

export interface ImportRow {
  /** Fila en el archivo, contando desde 1 como en Excel. */
  row: number;
  values: Record<string, string>;
}
export interface ImportTable {
  rows: ImportRow[];
  /** Encabezados que no corresponden a ninguna columna conocida. */
  ignored: string[];
  errors: Array<{ row: number; message: string }>;
}

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[*:]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** CSV con comillas, saltos de línea dentro de una celda y separador ; , o tabulador detectado solo. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const sep = [';', '\t', ','].reduce((best, s) => (firstLine.split(s).length > firstLine.split(best).length ? s : best), ';');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') (cell += '"'), i++;
      else quoted = false;
    } else if (ch === '"' && !cell.trim()) (quoted = true), (cell = '');
    else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n') row.push(cell), rows.push(row), (row = []), (cell = '');
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows;
}

const cellText = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
};

/**
 * Relaciona encabezados con columnas. Sin encabezado reconocible se usa el orden de `columns`,
 * siempre que `allowHeaderless` lo permita.
 */
export function readTable(raw: unknown[][], columns: ImportColumn[], { allowHeaderless = false } = {}): ImportTable {
  const lines = raw.map((cells, i) => ({ row: i + 1, cells: cells.map(cellText) })).filter((l) => l.cells.some(Boolean));
  const match = (header: string) => {
    const h = normalize(header);
    return columns.find((c) => normalize(c.label) === h || normalize(c.key) === h || c.aliases?.includes(h));
  };
  const required = columns.filter((c) => c.required);
  const isHeader = (cells: string[]) => {
    const found = cells.map(match);
    return required.every((r) => found.includes(r));
  };
  // Algunos archivos traen un título encima de la tabla: el encabezado puede estar en las primeras filas.
  const at = lines.slice(0, 10).findIndex((l) => isHeader(l.cells));
  if (at < 0 && !allowHeaderless) {
    return { rows: [], ignored: [], errors: [{ row: 1, message: `Falta el encabezado con la columna ${required.map((r) => `"${r.label}"`).join(' y ')}.` }] };
  }
  const header = at >= 0 ? lines[at].cells : null;
  const keys: Array<string | undefined> = header ? [] : columns.map((c) => c.key);
  const ignored: string[] = [];
  header?.forEach((h) => {
    const key = match(h)?.key;
    const usable = key && !keys.includes(key) ? key : undefined;
    if (!usable && h) ignored.push(h);
    keys.push(usable);
  });

  const out: ImportTable = { rows: [], ignored, errors: [] };
  for (const line of lines.slice(at + 1)) {
    const values: Record<string, string> = {};
    line.cells.forEach((text, i) => {
      const key = keys[i];
      if (key && text) values[key] = text;
    });
    if (!Object.keys(values).length) continue;
    const missing = required.filter((r) => !values[r.key]);
    if (missing.length) out.errors.push({ row: line.row, message: `Falta ${missing.map((m) => m.label.toLowerCase()).join(' y ')}.` });
    else out.rows.push({ row: line.row, values });
  }
  return out;
}

/** "$ 1.500.000", "1,500,000.50" o "1500000" → número. null si no es un valor. */
export function parseMoney(text: string): number | null {
  const s = text.replace(/[^\d.,-]/g, '');
  if (!/\d/.test(s)) return null;
  let n: number;
  if (/^-?\d{1,3}([.,]\d{3})+$/.test(s)) n = Number(s.replace(/[.,]/g, ''));
  else {
    const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    n = last < 0 ? Number(s) : Number(`${s.slice(0, last).replace(/[.,]/g, '')}.${s.slice(last + 1)}`);
  }
  return Number.isFinite(n) ? n : null;
}

export function parseCondition(text: string): 'bueno' | 'regular' | 'danado' | null {
  const t = normalize(text);
  if (['bueno', 'buen estado', 'nuevo', 'ok', 'excelente'].includes(t)) return 'bueno';
  if (['regular', 'usado', 'aceptable'].includes(t)) return 'regular';
  if (['danado', 'malo', 'averiado', 'mal estado'].includes(t)) return 'danado';
  return null;
}

/** Plantilla descargable: abre bien en Excel en español (BOM y punto y coma). */
export function importTemplateCsv(columns: ImportColumn[]): string {
  return `\uFEFF${columns.map((c) => c.label).join(';')}\r\n${columns.map((c) => c.example).join(';')}\r\n`;
}

export interface ImportResult {
  created: number;
  updated: number;
  /** Categorías que se crearon porque no existían (solo activos). */
  newCategories?: string[];
  /** Posición (desde 0) dentro de lo enviado y motivo por el que no se importó. */
  errors?: Array<{ index: number; message: string }>;
}
