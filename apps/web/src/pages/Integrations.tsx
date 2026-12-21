import { useState } from 'react';
import { Copy, KeyRound, Trash2, Webhook } from 'lucide-react';
import { SCOPE_LABEL, WEBHOOK_EVENTS, type ApiKey, type ApiScope, type WebhookDelivery, type WebhookEndpoint, type WebhookEvent } from '@kustodia/shared';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Alert, Button, Card, Field, inputCls, useLoad, confirmDialog } from '../ui';

/** Un secreto que solo se ve una vez. */
export function Once({ label, value, onClose }: { label: string; value: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <p>{label} <b>Cópialo ahora: no se vuelve a mostrar.</b></p>
      <code className="block break-all rounded bg-white p-2 text-xs select-all">{value}</code>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true)).catch(() => {})}>
          <Copy size={16} /> {copied ? 'Copiado' : 'Copiar'}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>Ya lo guardé</Button>
      </div>
    </div>
  );
}

export function ApiKeysCard() {
  const keys = useLoad(() => api<{ items: ApiKey[] }>('/api-keys'));
  const [f, setF] = useState<{ name: string; scope: ApiScope }>({ name: '', scope: 'lectura' });
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
      setError(null);
      keys.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><KeyRound size={18} className="text-brand-700" /> API para otros sistemas</h2>
      <p className="text-slate-600">
        Conecta Kustodia con tu software. La <a className="font-medium text-brand-700 underline" href="/api/v1/openapi.json" target="_blank" rel="noreferrer">descripción de la API</a> está en formato OpenAPI y se puede abrir en Postman.
      </p>
      {created && <Once label="Esta es la llave." value={created} onClose={() => setCreated(null)} />}
      <ul className="divide-y divide-slate-100">
        {keys.data?.items.map((k) => (
          <li key={k.id} className="flex items-center justify-between gap-2 py-2">
            <div>
              <div className="font-medium">{k.name} <code className="text-xs text-slate-500">{k.prefix}…</code></div>
              <div className="text-xs text-slate-500">{SCOPE_LABEL[k.scope].split(':')[0]} · {k.lastUsedAt ? `último uso ${fmtDate(k.lastUsedAt)}` : 'sin usar'}</div>
            </div>
            <Button variant="ghost" onClick={async () => (await confirmDialog(`¿Revocar "${k.name}"? Lo que la use deja de funcionar.`)) && run(() => api(`/api-keys/${k.id}`, { method: 'DELETE' }))}>Revocar</Button>
          </li>
        ))}
      </ul>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            setCreated((await api<{ key: string }>('/api-keys', { body: f })).key);
            setF({ name: '', scope: 'lectura' });
          });
        }}
      >
        <input className={inputCls} aria-label="Nombre de la llave" placeholder="Nombre, por ejemplo: Sistema de nómina" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <select className={inputCls} aria-label="Permiso" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as ApiScope })}>
          {Object.entries(SCOPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <Button>Crear llave</Button>
      </form>
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

const ALL = Object.keys(WEBHOOK_EVENTS) as WebhookEvent[];

export function WebhooksCard() {
  const hooks = useLoad(() => api<{ items: WebhookEndpoint[] }>('/webhooks'));
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<WebhookEvent[]>(['prestamo.creado', 'prestamo.devuelto', 'prestamo.vencido']);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      setSecret((await api<{ secret: string }>('/webhooks', { body: { url, events } })).secret);
      setUrl('');
      setError(null);
      hooks.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card className="space-y-3 text-sm">
      <h2 className="flex items-center gap-2 font-semibold"><Webhook size={18} className="text-brand-700" /> Webhooks</h2>
      <p className="text-slate-600">Kustodia avisa a tu servidor cuando pasa algo, normalmente en menos de un minuto. Si no responde, lo reintenta durante casi dos días.</p>
      {secret && <Once label="Con este secreto tu servidor comprueba que el aviso viene de Kustodia." value={secret} onClose={() => setSecret(null)} />}
      <ul className="divide-y divide-slate-100">
        {hooks.data?.items.map((h) => <HookRow key={h.id} h={h} onChange={hooks.reload} />)}
      </ul>
      <form className="space-y-2" onSubmit={add}>
        <Field label="Dirección de tu servidor">
          <input className={inputCls} type="url" placeholder="https://tu-sistema.com/kustodia" required value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="mb-1 font-medium text-slate-700">Avisar cuando</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {ALL.map((ev) => (
              <label key={ev} className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={events.includes(ev)} onChange={(e) => setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))} /> {WEBHOOK_EVENTS[ev]}
              </label>
            ))}
          </div>
        </fieldset>
        <Button disabled={!events.length}>Agregar webhook</Button>
      </form>
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

function HookRow({ h, onChange }: { h: WebhookEndpoint; onChange: () => void }) {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [log, setLog] = useState<WebhookDelivery[] | null>(null);
  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }
  return (
    <li className="space-y-1 py-2">
      <div className="font-medium break-all">{h.url}</div>
      <div className="text-xs text-slate-500">{h.isActive ? '' : 'Apagado · '}{h.events.map((e) => WEBHOOK_EVENTS[e]).join(', ')}</div>
      <div className="-ml-2 flex flex-wrap">
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => run(async () => {
          const r = await api<{ ok: boolean; message: string }>(`/webhooks/${h.id}/test`, { body: {} });
          setMsg({ kind: r.ok ? 'ok' : 'error', text: r.message });
        })}>Probar</Button>
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => run(async () => setLog(log ? null : (await api<{ items: WebhookDelivery[] }>(`/webhooks/${h.id}/deliveries`)).items))}>Últimos envíos</Button>
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => run(async () => (await api(`/webhooks/${h.id}`, { method: 'PATCH', body: { isActive: !h.isActive } }), onChange()))}>{h.isActive ? 'Apagar' : 'Encender'}</Button>
        <Button variant="ghost" className="px-2 py-1 text-xs" aria-label="Borrar webhook" onClick={async () => (await confirmDialog('¿Borrar este webhook?')) && run(async () => (await api(`/webhooks/${h.id}`, { method: 'DELETE' }), onChange()))}><Trash2 size={14} /></Button>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {log && (log.length === 0 ? <p className="text-xs text-slate-500">Aún no hay envíos.</p> : (
        <ul className="space-y-1 text-xs text-slate-600">
          {log.map((d) => (
            <li key={d.id}>{fmtDate(d.createdAt)} · {WEBHOOK_EVENTS[d.event as WebhookEvent] ?? d.event} · {d.status === 'entregado' ? 'entregado' : `${d.status}: ${d.error ?? 'en cola'}`}</li>
          ))}
        </ul>
      ))}
    </li>
  );
}
