import { useEffect, useRef, useState } from 'react';
import { loadReader, videoReader } from '../lib/barcodes';

const PAUSE_MS = 120; // entre lecturas, para no calentar el celular
const REPEAT_MS = 2500;

/** Lector de QR y códigos de barras con la cámara trasera. Llama onCode una vez por lectura. */
export function CodeScanner({ onCode, active = true }: { onCode: (text: string, bytes: Uint8Array) => void; active?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const last = useRef({ text: '', at: 0 });
  const cb = useRef(onCode);
  cb.current = onCode;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    let unsure = '';
    const read = videoReader();

    const tick = async () => {
      const v = video.current;
      if (v && v.videoWidth && v.readyState === v.HAVE_ENOUGH_DATA) {
        const found = await read(v).catch(() => null);
        if (stopped) return;
        const now = Date.now();
        const sure = found && (!found.weak || found.text === unsure);
        unsure = found?.text ?? '';
        if (found && sure && (found.text !== last.current.text || now - last.current.at > REPEAT_MS)) {
          last.current = { text: found.text, at: now };
          navigator.vibrate?.(60);
          cb.current(found.text, found.bytes);
        }
      }
      if (!stopped) timer = window.setTimeout(tick, PAUSE_MS);
    };

    const noCamera = () => setError('No se pudo abrir la cámara. Revisa el permiso, usa un lector USB o escribe el código a mano.');
    if (!navigator.mediaDevices) noCamera();
    else
      navigator.mediaDevices
        .getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
        .then(async (s) => {
          if (stopped) return s.getTracks().forEach((t) => t.stop());
          stream = s;
          if (video.current) {
            video.current.srcObject = s;
            video.current.play().catch(() => {});
          }
          await loadReader().then(tick, () => setError('No se pudo cargar el lector de códigos. Revisa la conexión y vuelve a abrir esta pantalla.'));
        })
        .catch(noCamera);

    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [active]);

  if (error) return <p className="rounded-lg bg-slate-100 p-4 text-center text-sm text-slate-600">{error}</p>;
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      <video ref={video} playsInline muted className="aspect-[4/3] w-full object-cover" />
      <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/70" />
    </div>
  );
}
