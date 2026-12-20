import { useEffect, useRef, useState } from 'react';
import { Camera, Eraser } from 'lucide-react';
import { compressPhoto } from './lib/photos';
import { Button } from './ui';

/** Hasta 4 fotos comprimidas; tocar una la quita. */
export function PhotoInput({ photos, onChange, label = 'Fotos del estado', max = 4 }: { photos: string[]; onChange: (p: string[]) => void; label?: string; max?: number }) {
  async function add(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, max - photos.length);
    e.target.value = '';
    onChange([...photos, ...(await Promise.all(files.map((f) => compressPhoto(f))))]);
  }
  return (
    <div>
      <div className="mb-1 text-sm font-medium text-slate-700">{label} {max > 1 && `(${photos.length}/${max})`}</div>
      <div className="flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <button key={i} type="button" onClick={() => onChange(photos.filter((_, j) => j !== i))} title="Quitar">
            <img src={p} className="h-16 w-16 rounded object-cover" alt={`Foto ${i + 1}`} />
          </button>
        ))}
        {photos.length < max && (
          <label className="flex h-16 w-16 cursor-pointer items-center justify-center rounded border-2 border-dashed border-slate-300 text-slate-400">
            <Camera size={20} />
            <span className="sr-only">Agregar foto</span>
            <input type="file" accept="image/*" capture="environment" className="hidden" multiple={max > 1} onChange={add} />
          </label>
        )}
      </div>
    </div>
  );
}

/** Fotos guardadas; tocar una la amplía. */
export function PhotoStrip({ photos }: { photos: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!photos.length) return <p className="text-sm text-slate-500">Sin fotos.</p>;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <button key={i} type="button" onClick={() => setOpen(p)}>
            <img src={p} className="h-24 w-24 rounded-lg object-cover" alt={`Foto ${i + 1}`} />
          </button>
        ))}
      </div>
      {open && (
        <button type="button" aria-label="Cerrar foto" className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setOpen(null)}>
          <img src={open} className="max-h-full max-w-full rounded-lg" alt="Foto ampliada" />
        </button>
      )}
    </>
  );
}

/** Firma con el dedo, lápiz o ratón. Entrega un PNG al levantar el trazo. */
export function SignaturePad({ value, onChange }: { value: string; onChange: (png: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    if (!value) canvas.current?.getContext('2d')!.clearRect(0, 0, canvas.current.width, canvas.current.height);
  }, [value]);

  const point = (e: React.PointerEvent) => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height] as const;
  };
  const down = (e: React.PointerEvent) => {
    canvas.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = canvas.current!.getContext('2d')!;
    ctx.lineWidth = 3;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f172a';
    const [x, y] = point(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y);
    ctx.stroke();
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = canvas.current!.getContext('2d')!;
    ctx.lineTo(...point(e));
    ctx.stroke();
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    onChange(canvas.current!.toDataURL('image/png'));
  };
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-sm">
        <span className="font-medium text-slate-700">Firma de quien recibe</span>
        {value && (
          <Button type="button" variant="ghost" className="py-0.5" onClick={() => onChange('')}>
            <Eraser size={14} /> Borrar
          </Button>
        )}
      </div>
      <canvas
        ref={canvas}
        width={600}
        height={200}
        aria-label="Espacio para firmar"
        className="aspect-[3/1] w-full touch-none rounded-lg border-2 border-dashed border-slate-300 bg-white"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
    </div>
  );
}
