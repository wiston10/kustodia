import { useState } from 'react';
import { Palette } from 'lucide-react';
import { brandShades, colorProblem, type Branding } from '@kustodia/shared';
import { api, type SessionInfo } from '../lib/api';
import { readLogo } from '../lib/logo';
import { Alert, Button, Card, Field, inputCls } from '../ui';

/** Nombre con logo; sin marca, el de Kustodia. */
export function BrandMark({ branding, fallback = 'Kustodia', className = '' }: { branding: Branding | null | undefined; fallback?: string; className?: string }) {
  const name = branding?.name ?? fallback;
  return branding?.logo ? <img src={branding.logo} alt={name} className={`max-h-12 max-w-44 object-contain ${className}`} /> : <span className={className}>{name}</span>;
}

export function BrandingCard({ info, onChange }: { info: SessionInfo; onChange: (s: SessionInfo) => void }) {
  const saved = info.org.branding;
  const [f, setF] = useState({ name: saved.name ?? '', color: saved.color ?? '#0f766e', logo: saved.logo });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const problem = colorProblem(f.color);
  const shades = problem ? null : brandShades(f.color);
  async function save(body: Branding) {
    try {
      const branding = await api<Branding>('/branding', { method: 'PATCH', body });
      onChange({ ...info, org: { ...info.org, branding } });
      setF({ name: branding.name ?? '', color: branding.color ?? '#0f766e', logo: branding.logo });
      setMsg({ kind: 'ok', text: 'Marca guardada.' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><Palette size={18} className="text-brand-700" /> Tu marca</h2>
      <p className="text-slate-600">Se ve en la aplicación, el portal y los kioscos.</p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save({ name: f.name.trim() || null, color: f.color === '#0f766e' ? null : f.color, logo: f.logo });
        }}
      >
        <Field label="Nombre"><input className={inputCls} placeholder="Kustodia" minLength={2} maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="flex items-end gap-3">
          <Field label="Color principal"><input type="color" className="h-10 w-16 cursor-pointer rounded-lg border border-slate-300" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></Field>
          {shades && (
            <div className="flex items-center gap-2 pb-1">
              <span className="rounded-lg px-3 py-2 font-semibold text-white" style={{ background: shades['700'] }}>Botón</span>
              <span className="rounded-lg px-3 py-2 font-semibold" style={{ background: shades['50'], color: shades['700'] }}>Enlace</span>
            </div>
          )}
        </div>
        {problem && <Alert kind="warn">{problem}</Alert>}
        <div className="flex flex-wrap items-center gap-3">
          {f.logo && <img src={f.logo} alt="Logo actual" className="max-h-12 max-w-40 object-contain" />}
          <label className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2 font-semibold hover:bg-slate-50">
            {f.logo ? 'Cambiar logo' : 'Subir logo'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) readLogo(file).then((logo) => setF((x) => ({ ...x, logo })), (err) => setMsg({ kind: 'error', text: err.message }));
              }}
            />
          </label>
          {f.logo && <Button type="button" variant="ghost" onClick={() => setF({ ...f, logo: null })}>Quitar logo</Button>}
        </div>
        <div className="flex gap-2">
          <Button disabled={Boolean(problem)}>Guardar marca</Button>
          {(saved.name || saved.color || saved.logo) && <Button type="button" variant="ghost" onClick={() => save({ name: null, color: null, logo: null })}>Volver a la de Kustodia</Button>}
        </div>
      </form>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <p className="text-xs text-slate-500">¿Quieres tu propio dominio, como prestamos.tuempresa.com? Lo activa el administrador de la plataforma.</p>
    </Card>
  );
}
