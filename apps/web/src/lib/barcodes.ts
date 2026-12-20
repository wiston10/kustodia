import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

/** Códigos que se ven en carnets, documentos y etiquetas de inventario. */
const FORMATS: ReaderOptions['formats'] = ['QRCode', 'PDF417', 'Code128', 'Code39', 'Code93', 'Codabar', 'ITF', 'EAN13', 'EAN8', 'UPCA', 'UPCE', 'DataMatrix', 'Aztec'];
/** Sin dígito de control obligatorio: una lectura parcial parece válida, así que se exigen dos iguales seguidas. */
const WEAK = new Set(['Code39', 'Code39Std', 'Code39Ext', 'Codabar', 'ITF', 'ITF14']);

export interface CodeRead {
  text: string;
  bytes: Uint8Array;
  weak: boolean;
}

// El lector se sirve desde la propia app (y queda guardado para trabajar sin conexión), no desde internet
let ready: Promise<unknown> | null = null;
export const loadReader = () =>
  (ready ??= Promise.resolve(prepareZXingModule({ overrides: { locateFile: (f: string, prefix: string) => (f.endsWith('.wasm') ? wasmUrl : prefix + f) }, fireImmediately: true })).catch((e) => {
    ready = null;
    throw e;
  }));

/** El PDF417 de la cédula solo se lee casi derecho: se prueba con la imagen girada unos grados. */
const TILTS = [-2, 2, -4, 4, -6, 6, -8, 8];

async function decode(source: ImageData | Blob, options: ReaderOptions): Promise<CodeRead | null> {
  const found = await readBarcodes(source, { tryHarder: true, ...options });
  // Si el carnet trae varios códigos, el más completo suele ser el de los datos
  const best = found.filter((r) => r?.isValid && r.text && r.bytes).sort((a, b) => b.bytes.length - a.bytes.length)[0];
  return best ? { text: best.text, bytes: best.bytes, weak: WEAK.has(best.format) } : null;
}

type Drawable = HTMLVideoElement | HTMLImageElement | ImageBitmap;

/** Dibuja a lo sumo a maxWidth de ancho y con el giro pedido. */
function frame(canvas: HTMLCanvasElement, source: Drawable, width: number, height: number, maxWidth: number, degrees: number): ImageData {
  const scale = Math.min(1, maxWidth / width);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(source, -canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Lector para video: en cada cuadro busca cualquier código derecho y, además, una cédula en un ángulo distinto. */
export function videoReader() {
  const canvas = document.createElement('canvas');
  let turn = 0;
  return async (v: HTMLVideoElement): Promise<CodeRead | null> => {
    const grab = (degrees: number) => frame(canvas, v, v.videoWidth, v.videoHeight, 1280, degrees);
    return (await decode(grab(0), { formats: FORMATS, maxNumberOfSymbols: 1 })) ?? decode(grab(TILTS[turn++ % TILTS.length]), { formats: ['PDF417'], maxNumberOfSymbols: 1 });
  };
}

export async function readPhoto(file: Blob): Promise<CodeRead | null> {
  await loadReader();
  const direct = await decode(file, { formats: FORMATS, maxNumberOfSymbols: 4, tryInvert: true });
  if (direct) return direct;
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    for (const t of TILTS) {
      const hit = await decode(frame(canvas, image, image.width, image.height, 2400, t), { formats: ['PDF417'], maxNumberOfSymbols: 1 });
      if (hit) return hit;
    }
    return null;
  } finally {
    image.close();
  }
}
