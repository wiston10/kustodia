import { useState } from 'react';
import { MonitorSmartphone, UserRound } from 'lucide-react';
import type { Kiosk, PortalSettings } from '@kustodia/shared';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Alert, Button, Card, inputCls, QrImage, useLoad, confirmDialog } from '../ui';
import { useSites } from './Sites';

type PortalState = PortalSettings & { url: string; codesByEmail: boolean };

/** Enlace con QR que se muestra una sola vez. */
function AccessLink({ url, note, onClose }: { url: string; note: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      <p className="font-medium text-amber-900">{note}</p>
      <div className="flex flex-wrap items-center gap-3">
        <QrImage text={url} size={128} />
        <div className="min-w-0 flex-1 space-y-2">
          <input className={inputCls} readOnly aria-label="Enlace" value={url} onFocus={(e) => e.target.select()} />
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true), () => {})}>{copied ? 'Copiado' : 'Copiar'}</Button>
            <Button type="button" variant="ghost" onClick={onClose}>Listo</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PortalCard() {
  const s = useLoad(() => api<PortalState>('/portal/settings'));
  const [error, setError] = useState<string | null>(null);
  async function save(patch: Partial<PortalSettings>) {
    try {
      await api('/portal/settings', { method: 'PATCH', body: patch });
      setError(null);
      s.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><UserRound size={18} className="text-brand-700" /> Portal del prestatario</h2>
      <p className="text-slate-600">Cada persona ve sus préstamos, pide activos, renueva y reporta daños desde su celular.</p>
      {s.data && (
        <>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={s.data.enabled} onChange={(e) => save({ enabled: e.target.checked })} /> Portal encendido
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={s.data.autoApprove} onChange={(e) => save({ autoApprove: e.target.checked })} />
            <span>Aprobar solo, sin esperar respuesta, lo que no pide visto bueno</span>
          </label>
          {s.data.enabled && (
            <>
              <p>
                Dirección: <a className="break-all font-medium text-brand-700 underline" href={s.data.url} target="_blank" rel="noreferrer">{s.data.url}</a>
              </p>
              <Alert kind="info">
                {s.data.codesByEmail
                  ? 'Se entra con el documento y un código que llega al correo. Quien no tenga correo entra con un enlace que generas en su ficha.'
                  : 'El envío de correos no está configurado, así que cada persona entra con un enlace personal que generas en su ficha.'}
              </Alert>
            </>
          )}
        </>
      )}
      {(error ?? s.error) && <Alert>{error ?? s.error}</Alert>}
    </Card>
  );
}

export function KiosksCard() {
  const list = useLoad(() => api<{ items: Kiosk[] }>('/kiosks'));
  const sites = useSites();
  const active = sites.data?.items.filter((x) => x.isActive) ?? [];
  const [f, setF] = useState({ name: '', siteId: '' });
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
      setError(null);
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><MonitorSmartphone size={18} className="text-brand-700" /> Kioscos</h2>
      <p className="text-slate-600">Una tablet fija para pedir y devolver sin personal. Solo puede hacer eso: no muestra el inventario ni los datos de las personas.</p>
      {url && <AccessLink url={url} note="Abre este enlace en la tablet. Solo se muestra ahora." onClose={() => setUrl(null)} />}
      <ul className="divide-y divide-slate-100">
        {list.data?.items.map((k) => (
          <li key={k.id} className="flex items-center justify-between gap-2 py-2">
            <div>
              <div className="font-medium">{k.name}</div>
              <div className="text-xs text-slate-500">{k.siteName} · {k.lastSeenAt ? `último uso ${fmtDate(k.lastSeenAt)}` : 'sin activar'}</div>
            </div>
            <Button variant="ghost" onClick={async () => (await confirmDialog(`¿Desactivar "${k.name}"? La tablet dejará de funcionar.`)) && run(() => api(`/kiosks/${k.id}`, { method: 'DELETE' }))}>Desactivar</Button>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            setUrl((await api<{ url: string }>('/kiosks', { body: { name: f.name, ...(f.siteId ? { siteId: f.siteId } : {}) } })).url);
            setF({ name: '', siteId: '' });
          });
        }}
      >
        <input className={`${inputCls} flex-1`} aria-label="Nombre del kiosco" placeholder="Nombre, por ejemplo: Entrada" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        {active.length > 1 && (
          <select className={`${inputCls} flex-1`} aria-label="Sede" value={f.siteId} onChange={(e) => setF({ ...f, siteId: e.target.value })}>
            <option value="">Sede principal</option>
            {active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        <Button>Crear kiosco</Button>
      </form>
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

/** En la ficha de una persona: darle entrada al portal o cerrársela. */
export function PortalAccess({ borrowerId }: { borrowerId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const fail = (e: unknown) => setMsg({ kind: 'error', text: (e as Error).message });
  return (
    <div className="no-print space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => api<{ url: string }>(`/borrowers/${borrowerId}/portal-link`, { method: 'POST' }).then((r) => (setUrl(r.url), setMsg(null)), fail)}>
          <UserRound size={16} /> Acceso al portal
        </Button>
        <Button variant="ghost" onClick={() => api(`/borrowers/${borrowerId}/portal-logout`, { method: 'POST' }).then(() => (setUrl(null), setMsg({ kind: 'ok', text: 'Se cerraron sus sesiones y enlaces del portal.' })), fail)}>
          Cerrar sus sesiones
        </Button>
      </div>
      {url && <AccessLink url={url} note="Enlace personal. Sirve una vez y dura 7 días: entrégalo solo a esta persona." onClose={() => setUrl(null)} />}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
    </div>
  );
}
