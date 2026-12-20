import { codeVariants, parseCard, parseCardText, type Borrower, type CardData } from '@kustodia/shared';
import { api, ApiError } from './api';
import { readPhoto } from './barcodes';
import { findBorrower, snapshot } from './offlineData';
import { compressPhoto } from './photos';

export interface FoundPerson {
  id: string | null;
  code: string;
  fullName: string;
  blocked: boolean;
  offline: boolean;
}

/** Busca por documento, código o número de carnet. null = no está registrada. Sin red usa la copia del equipo. */
export async function findPerson(code: string): Promise<FoundPerson | null> {
  for (const c of codeVariants(code)) {
    try {
      const b = await api<Borrower>(`/borrowers/by-code/${encodeURIComponent(c)}`);
      return { id: b.id, code: b.code, fullName: b.fullName, blocked: !!b.blockedUntil, offline: false };
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.isNetwork) {
        const snap = await snapshot();
        const b = snap && codeVariants(code).map((v) => findBorrower(snap, v)).find(Boolean);
        if (b) return { id: null, ...b, offline: true };
        throw e;
      }
      if (e.status !== 404) throw e;
    }
  }
  return null;
}

/** Lee el texto de la foto en este mismo equipo: la imagen no se envía a ningún servidor. */
async function readText(photo: string): Promise<string> {
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  const base = `${location.origin}/ocr`;
  const worker = await createWorker('spa', OEM.LSTM_ONLY, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, workerBlobURL: false });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    return (await worker.recognize(photo)).data.text;
  } finally {
    await worker.terminate();
  }
}

export type CardPhoto = { person: FoundPerson; card: CardData } | { person: null; card: CardData };

/** Primero el código de barras o QR, que es exacto; solo si no basta se lee el texto impreso. */
export async function readCardPhoto(file: File): Promise<CardPhoto> {
  const read = await readPhoto(file).catch(() => null);
  const fromCode = read && parseCard(read.text, read.bytes);
  if (fromCode) {
    const person = await findPerson(fromCode.code);
    if (person || fromCode.fullName) return { person, card: fromCode };
  }
  const text = parseCardText(await readText(await compressPhoto(file, 1800, 0.92)));
  const card: CardData = {
    ...text,
    code: text.code ?? fromCode?.code ?? '',
    ...(fromCode && text.code && text.code !== fromCode.code ? { cardCode: fromCode.code } : {}),
  };
  return { person: card.code ? await findPerson(card.code) : null, card };
}
