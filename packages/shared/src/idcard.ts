import { normalizeCode, parseScan } from './qr';

/** Lo que se pudo sacar de un carnet. Siempre lo confirma quien atiende antes de guardar. */
export interface CardData {
  /** Documento o código de la persona. */
  code: string;
  fullName?: string;
  groupName?: string;
  /** Número leído del código de barras o QR, si es distinto del documento. */
  cardCode?: string;
}

const MAX_CODE = 64;
const squash = (s: string) => s.replace(/[\0\s]+/g, ' ').trim();
const stripZeros = (s: string) => s.replace(/^0+(?=\d)/, '');

/** "ANA MARÍA PÉREZ" → "Ana María Pérez". Si ya trae minúsculas se respeta. */
export function tidyName(raw: string): string {
  const s = squash(raw);
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase());
}

/**
 * Los lectores USB escriben como un teclado en inglés. Con el teclado en español, "A:PORT-0001" llega como
 * "AÑPORT'0001". Solo se corrige cuando el prefijo delata el problema.
 */
export function fixKeyboardLayout(raw: string): string {
  const m = /^([AP])[Ññ>](.+)$/i.exec(raw.trim());
  return m ? `${m[1]}:${m[2].replace(/'/g, '-')}` : raw;
}

/**
 * Código PDF417 de la cédula colombiana (formato amarillo con hologramas). Campos en posiciones fijas:
 * documento 48-58, apellidos 58-80 y 81-104, nombres 104-127 y 127-150. Trae además fecha de nacimiento, sexo,
 * RH y huellas: no se leen ni se guardan, porque no hacen falta para prestar.
 */
function parseCedula(bytes: Uint8Array): CardData | null {
  if (bytes.length < 150) return null;
  const s = Array.from(bytes.subarray(0, 170), (b) => String.fromCharCode(b)).join('');
  // Algunas tandas traen un byte de más o de menos antes del documento
  for (const shift of [0, 1, -1]) {
    const at = (from: number, to: number) => s.slice(from + shift, to + shift);
    const doc = at(48, 58);
    const parts = [at(104, 127), at(127, 150), at(58, 80), at(81, 104)].map(squash);
    if (!/^\d{10}$/.test(doc) || !parts[0] || !parts[2] || parts.some((p) => /[^\p{L}\s.'-]/u.test(p))) continue;
    return { code: stripZeros(doc), fullName: tidyName(parts.filter(Boolean).join(' ')) };
  }
  return null;
}

/** Interpreta el código de barras o QR de un carnet. null = no hay un código utilizable. */
export function parseCard(raw: string, bytes?: Uint8Array): CardData | null {
  const cedula = bytes && parseCedula(bytes);
  if (cedula) return cedula;
  const text = String(raw ?? '');
  // Lector USB con la cédula: los separadores se pierden y los nombres llegan pegados; solo el documento es fiable
  if (/PubDSK/i.test(text)) {
    const doc = /(\d{10})\p{L}{2}/u.exec(text.replace(/^.*?PubDSK/i, ''));
    return doc ? { code: stripZeros(doc[1]) } : null;
  }
  const scan = parseScan(text);
  if (!scan) return null;
  if (scan.kind === 'prestatario') return { code: scan.code };
  const clean = squash(text);
  if (/^https?:\/\//i.test(clean)) {
    const tail = clean.replace(/[#/]+$/, '').split(/[/=]/).pop()!;
    return /\d/.test(tail) && tail.length <= MAX_CODE ? { code: tail } : null;
  }
  // QR con varios datos: "Nombre: Ana Pérez; CC: 1020304050; Programa: Derecho"
  if (/[\n;|]/.test(text)) {
    const d = parseCardText(text.replace(/[;|]/g, '\n'));
    if (d.code) return { code: d.code, fullName: d.fullName, groupName: d.groupName };
  }
  // Recortar un código largo podría hacer coincidir a dos personas distintas
  return clean.length <= MAX_CODE ? { code: normalizeCode(clean) } : null;
}

/** Formas en que pudo quedar registrado el mismo número: algunos carnets lo rellenan con ceros. */
export const codeVariants = (code: string) => [...new Set([code, /^\d+$/.test(code) ? stripZeros(code) : code])];

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const DOC_LABEL = /(?:\bc\.?\s?c\b|\bt\.?\s?i\b|\bc\.?\s?e\b|documento|identificacion|identidad|cedula|ciudadania|codigo|carne[t]?|\bid\b|\bno\b|\bnro\b|\bnum)[^\d\n]{0,20}(\d[\d. ]{4,16}\d)/;
const GROUP_LABEL = /^\W*(?:programa(?: academico)?|carrera|facultad|ficha|curso|grado|grupo|area|cargo|dependencia|departamento)\b\s*[:.\-]?\s*/;
const NAME_LABEL = /^\W*(nombres? y apellidos|apellidos y nombres|nombre completo|nombres?|apellidos?|fn)\b\s*[:.\-]?\s*/;
/** Palabras que aparecen en los carnets y nunca en el nombre de una persona. */
const NOT_A_NAME =
  /\b(universidad|universitaria|instituto|institucion|institucional|colegio|escuela|corporacion|fundacion|servicio|nacional|aprendizaje|republica|colombia|cedula|ciudadania|identificacion|identidad|documento|carne|carnet|estudiante|docente|empleado|aprendiz|funcionario|visitante|programa|carrera|facultad|ingenieria|tecnologia|tecnico|tecnologo|administracion|licenciatura|derecho|medicina|ficha|curso|grado|grupo|area|cargo|sede|valido|vigencia|vence|firma|rector|semestre|regional|centro|codigo|nombre|nombres|apellidos?|sangre|eps|arl|sas|ltda)\b/;

const isName = (s: string) => {
  const words = s.split(' ').filter((w) => w.length > 1);
  return /^[\p{L}\s.'-]+$/u.test(s) && words.length >= 2 && words.length <= 6 && s.replace(/\W/g, '').length >= 6 && !NOT_A_NAME.test(plain(s));
};

/** Busca nombre, documento y programa en el texto de un carnet (foto leída o QR con datos). */
export function parseCardText(text: string): Partial<CardData> {
  const lines = text.split('\n').map(squash).filter(Boolean);
  const keys = lines.map(plain);
  /** Lo que sigue a la etiqueta en su línea o, si está sola, la línea siguiente. */
  const after = (i: number, label: RegExp) => {
    const m = label.exec(keys[i]);
    if (!m) return '';
    return squash(lines[i].slice(m[0].length)) || lines[i + 1] || '';
  };

  let fullName = '';
  let given = '';
  let family = '';
  let groupName = '';
  for (let i = 0; i < lines.length; i++) {
    const label = NAME_LABEL.exec(keys[i])?.[1];
    if (label) {
      const value = after(i, NAME_LABEL);
      if (/^[\p{L}\s.'-]+$/u.test(value) && !NOT_A_NAME.test(plain(value))) {
        if (/^apellidos?$/.test(label)) family ||= value;
        else if (/^nombres?$/.test(label)) given ||= value;
        else fullName ||= value;
      }
    }
    if (!groupName && GROUP_LABEL.test(keys[i])) groupName = after(i, GROUP_LABEL);
  }
  fullName ||= squash(`${given} ${family}`);
  if (!isName(fullName)) fullName = lines.find(isName) ?? fullName;

  const joined = keys.join('\n');
  const digits = (s: string) => s.replace(/\D/g, '');
  let code = digits(DOC_LABEL.exec(joined)?.[1] ?? '');
  if (code.length < 5 || code.length > 12) {
    // Sin etiqueta: un número largo que no sea una fecha; el celular (3xx, 10 dígitos) queda de último
    const found = [...joined.matchAll(/(?<![\d/-])\d[\d.]{4,14}\d(?![\d/-])/g)].map((m) => digits(m[0])).filter((d) => d.length >= 6 && d.length <= 11);
    code = found.sort((a, b) => Number(/^3\d{9}$/.test(a)) - Number(/^3\d{9}$/.test(b)))[0] ?? '';
  }
  return {
    ...(code ? { code: stripZeros(code) } : {}),
    ...(fullName ? { fullName: tidyName(fullName).slice(0, 150) } : {}),
    ...(groupName ? { groupName: groupName.slice(0, 120) } : {}),
  };
}
