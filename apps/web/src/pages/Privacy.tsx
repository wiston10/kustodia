import { useState } from 'react';
import { CircleAlert, CircleCheck, Download, ShieldCheck, UserX } from 'lucide-react';
import { PRIVACY_KIND, type Consent, type PortalHome, type PrivacyCheck, type PrivacyRequest, type PrivacyRequestKind, type PrivacySettings } from '@kustodia/shared';
import { api, portalApi } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Alert, Button, Card, Empty, Field, inputCls, useLoad, confirmDialog, promptDialog } from '../ui';

const fmtDay = (d: string) => d.split('-').reverse().join('/');
function saveJson(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

interface PrivacyState {
  settings: PrivacySettings;
  checks: PrivacyCheck[];
  text: string | null;
  draft: string;
  path: string;
}

/** Habeas Data: política, autorizaciones, solicitudes y retención. */
export function PrivacyCard() {
  const s = useLoad(() => api<PrivacyState>('/privacy'));
  const reqs = useLoad(() => api<{ items: PrivacyRequest[] }>('/privacy/requests'));
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg({ kind: 'ok', text: ok });
      s.reload();
      reqs.reload();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  };
  const patch = (body: Partial<PrivacySettings>) => run(() => api('/privacy', { method: 'PATCH', body }), 'Guardado.');
  const d = s.data;
  if (!d) return s.error ? <Alert>{s.error}</Alert> : null;
  return (
    <Card className="space-y-5 text-sm md:col-span-2">
      <div>
        <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck size={18} className="text-brand-700" /> Datos personales (Habeas Data)</h2>
        <p className="mt-1 text-slate-600">Herramientas para cumplir la Ley 1581 de 2012. No es un sello oficial ni reemplaza a un abogado.</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {d.checks.map((c) => (
          <li key={c.key} className="flex items-start gap-2">
            {c.ok ? <CircleCheck size={18} className="mt-0.5 shrink-0 text-emerald-700" aria-label="Listo" /> : <CircleAlert size={18} className="mt-0.5 shrink-0 text-amber-700" aria-label="Falta" />}
            <span><span className="font-medium">{c.label}</span><span className="block text-xs text-slate-500">{c.detail}</span></span>
          </li>
        ))}
      </ul>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Requests items={reqs.data?.items ?? []} onClose={(id, response) => run(() => api(`/privacy/requests/${id}/close`, { body: { response } }), 'Respuesta guardada. La persona la ve en su portal.')} />
      <div className="grid gap-5 md:grid-cols-2">
        <Contact key={JSON.stringify(d.settings)} settings={d.settings} onSave={patch} />
        <div className="space-y-3">
          <h3 className="font-semibold">Reglas</h3>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={d.settings.requireConsent} onChange={(e) => patch({ requireConsent: e.target.checked })} />
            <span>No prestar a quien no haya autorizado el uso de sus datos</span>
          </label>
          <Field label="Borrar firmas y fotos de personas">
            <select className={inputCls} value={d.settings.imageRetentionDays ?? ''} onChange={async (e) => { const v = e.target.value; if (!v || (await confirmDialog({ title: '¿Borrar firmas y fotos antiguas?', description: `Cada día se borrarán, sin poder recuperarlas, las firmas y fotos de personas de préstamos devueltos hace más de ${v} días.`, confirmLabel: 'Sí, activar', danger: true }))) patch({ imageRetentionDays: v ? Number(v) : null }); }}>
              <option value="">Nunca</option>
              {[30, 90, 180, 365].map((n) => <option key={n} value={n}>{n} días después de la devolución</option>)}
            </select>
          </Field>
          <p className="text-xs text-slate-500">Si tu organización tiene activos totales por más de 100.000 UVT, también debes registrar tus bases de datos ante la SIC. Confírmalo con tu abogado o contador.</p>
        </div>
      </div>
      <Policy key={d.settings.version} state={d} onPublish={(text, renew) => run(() => api('/privacy/policy', { body: { text, renew } }), 'Política publicada.')} />
    </Card>
  );
}

function Contact({ settings, onSave }: { settings: PrivacySettings; onSave: (b: Partial<PrivacySettings>) => void }) {
  const [f, setF] = useState({ contactName: settings.contactName, contactEmail: settings.contactEmail, contactAddress: settings.contactAddress, contactPhone: settings.contactPhone });
  const row = (k: keyof typeof f, label: string, type = 'text') => (
    <Field label={label}><input className={inputCls} type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>
  );
  return (
    <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), onSave(f))}>
      <h3 className="font-semibold">Quién responde por los datos</h3>
      {row('contactName', 'Área o persona encargada')}
      {row('contactEmail', 'Correo', 'email')}
      {row('contactAddress', 'Dirección')}
      {row('contactPhone', 'Teléfono')}
      <Button variant="secondary">Guardar contacto</Button>
    </form>
  );
}

function Policy({ state, onPublish }: { state: PrivacyState; onPublish: (text: string, renew: boolean) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [renew, setRenew] = useState(false);
  const { version, publishedAt } = state.settings;
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">Política de tratamiento de datos</h3>
      <p className="text-slate-600">
        {version ? <>Versión {version}, publicada el {fmtDate(publishedAt)} <a className="font-medium text-brand-700 underline" href={state.path} target="_blank" rel="noreferrer">Verla como la ve el público</a></> : 'Todavía no hay una publicada.'}
      </p>
      {text === null ? (
        <div className="flex flex-wrap gap-2">
          {state.text && <Button variant="secondary" onClick={() => setText(state.text)}>Editar la actual</Button>}
          <Button variant={state.text ? 'ghost' : 'primary'} onClick={() => setText(state.draft)}>{state.text ? 'Empezar de un borrador nuevo' : 'Crear borrador'}</Button>
        </div>
      ) : (
        <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), onPublish(text, renew))}>
          <Alert kind="info">Es un borrador general. Revísalo con quien te asesora antes de publicarlo, sobre todo los fines, los proveedores y los tiempos.</Alert>
          <textarea className={inputCls} aria-label="Texto de la política" rows={14} required minLength={200} value={text} onChange={(e) => setText(e.target.value)} />
          {version > 0 && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={renew} onChange={(e) => setRenew(e.target.checked)} />
              <span>Pedir de nuevo la autorización a todos. Hazlo si cambian los fines o qué datos se usan.</span>
            </label>
          )}
          <div className="flex gap-2"><Button>Publicar</Button><Button type="button" variant="ghost" onClick={() => setText(null)}>Cancelar</Button></div>
        </form>
      )}
    </div>
  );
}

function Requests({ items, onClose }: { items: PrivacyRequest[]; onClose: (id: string, response: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [response, setResponse] = useState('');
  const pending = items.filter((r) => !r.closedAt);
  return (
    <div>
      <h3 className="mb-1 font-semibold">Solicitudes por responder ({pending.length})</h3>
      {pending.length === 0 && <p className="text-slate-500">Ninguna. Llegan desde el portal del prestatario.</p>}
      <ul className="divide-y divide-slate-100">
        {pending.map((r) => (
          <li key={r.id} className="space-y-2 py-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-medium">{r.borrowerName}</span>: {PRIVACY_KIND[r.kind].toLowerCase()}
                {r.detail && <p className="text-slate-600">{r.detail}</p>}
                <p className={`text-xs ${r.overdue ? 'font-semibold text-rose-700' : 'text-slate-500'}`}>{r.overdue ? 'El plazo venció' : 'Responde a más tardar'} el {fmtDay(r.dueOn)}</p>
              </div>
              <Button variant="secondary" onClick={() => (setOpen(open === r.id ? null : r.id), setResponse(''))}>Responder</Button>
            </div>
            {open === r.id && (
              <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), onClose(r.id, response), setOpen(null))}>
                {r.kind !== 'consulta' && <p className="text-xs text-slate-500">Responder no cambia los datos: haz primero el cambio en la ficha de la persona.</p>}
                <textarea className={inputCls} aria-label="Respuesta" rows={2} required minLength={3} value={response} onChange={(e) => setResponse(e.target.value)} />
                <Button>Enviar respuesta</Button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** En la ficha de la persona: autorización, copia de datos y anonimización. */
export function PersonPrivacy({ id, name, manage, onChange }: { id: string; name: string; manage: boolean; onChange: () => void }) {
  const d = useLoad(() => api<{ version: number; items: Consent[] }>(`/borrowers/${id}/consents`), [id]);
  const [adding, setAdding] = useState(false);
  const [guardian, setGuardian] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<unknown>, after = d.reload) => fn().then(() => (setError(null), setAdding(false), after()), (e) => setError((e as Error).message));
  const valid = d.data?.items.find((c) => c.valid);
  if (!d.data) return null;
  return (
    <div className="no-print space-y-2">
      <h3 className="font-semibold">Datos personales</h3>
      <p className="text-slate-600">
        {valid ? `Autorizó el ${fmtDate(valid.at)} (${valid.source === 'portal' ? 'en el portal' : 'registrado por el personal'}${valid.guardianName ? `, por medio de ${valid.guardianName}` : ''}).` : d.data.version ? 'No ha autorizado la política vigente.' : 'No hay una política publicada. Créala en Ajustes.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {!valid && d.data.version > 0 && <Button variant="secondary" onClick={() => setAdding(!adding)}>Registrar autorización</Button>}
        {manage && <Button variant="ghost" onClick={() => run(async () => saveJson(await api(`/borrowers/${id}/data-export`), 'datos-personales.json'))}><Download size={16} /> Copia de sus datos</Button>}
        {manage && valid && <Button variant="ghost" onClick={async () => (await confirmDialog('¿Registrar que retiró su autorización?')) && run(() => api(`/borrowers/${id}/consents/revoke`, { method: 'POST' }))}>Retiró la autorización</Button>}
        {manage && (
          <Button variant="ghost" className="text-rose-700" onClick={async () => (await promptDialog({ title: `Anonimizar a ${name}`, description: 'Se borrarán para siempre nombre, documento, contacto, fotos, firmas y notas. El historial de los activos queda sin su nombre. No lo hagas si debes conservar los datos por ley o por un contrato.', fields: [{ name: 'ok', label: 'Escribe BORRAR para seguir', required: true }], confirmLabel: 'Anonimizar', danger: true }))?.ok === 'BORRAR' && run(() => api(`/borrowers/${id}/anonymize`, { method: 'POST' }), onChange)}>
            <UserX size={16} /> Anonimizar
          </Button>
        )}
      </div>
      {adding && (
        <form className="space-y-2 rounded-lg bg-slate-50 p-3" onSubmit={(e) => (e.preventDefault(), run(() => api(`/borrowers/${id}/consents`, { body: { version: d.data!.version, guardianName: guardian } })))}>
          <p>Hazlo solo si la persona leyó la política y la aceptó, y guarda la prueba (un formato firmado, por ejemplo).</p>
          <Field label="Representante legal, si es menor de edad"><input className={inputCls} value={guardian} onChange={(e) => setGuardian(e.target.value)} /></Field>
          <Button>La leyó y la aceptó</Button>
        </form>
      )}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

/** En el portal: aceptar la política y ejercer los derechos. */
export function PortalPrivacy({ slug, privacy: p, onDone }: { slug: string; privacy: PortalHome['privacy']; onDone: (text: string) => void }) {
  const [kind, setKind] = useState<PrivacyRequestKind>('consulta');
  const [detail, setDetail] = useState('');
  const [minor, setMinor] = useState(false);
  const [guardian, setGuardian] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<unknown>, ok: string) => fn().then(() => (setError(null), setDetail(''), onDone(ok)), (e) => setError((e as Error).message));
  const link = <a className="font-medium text-brand-700 underline" href={`/privacidad/${encodeURIComponent(slug)}`} target="_blank" rel="noreferrer">política de datos</a>;
  return (
    <section>
      <h2 className="mb-2 font-semibold">Tus datos</h2>
      <Card className="space-y-3 text-sm">
        {p.version > 0 && !p.consented && (
          <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), run(() => portalApi('/portal/consent', { body: { version: p.version, guardianName: minor ? guardian : null } }), 'Gracias. Quedó registrada tu autorización.'))}>
            <p>Lee la {link}. Necesitamos tu autorización para usar tus datos como dice ahí. Las respuestas sobre datos sensibles, como las fotos, son opcionales.</p>
            <label className="flex items-center gap-2"><input type="checkbox" checked={minor} onChange={(e) => setMinor(e.target.checked)} /> Soy menor de edad</label>
            {minor && <Field label="Nombre de tu representante legal" hint="Esa persona debe leer la política y autorizar contigo."><input className={inputCls} required value={guardian} onChange={(e) => setGuardian(e.target.value)} /></Field>}
            <Button>La leí y autorizo</Button>
          </form>
        )}
        {p.version > 0 && p.consented && <p>Ya autorizaste el uso de tus datos según la {link}.</p>}
        <details>
          <summary className="cursor-pointer font-medium">Conocer, corregir o borrar mis datos</summary>
          <div className="mt-3 space-y-3">
            <Button type="button" variant="secondary" onClick={() => run(async () => saveJson(await portalApi('/portal/my-data'), 'mis-datos.json'), 'Descargaste una copia de tus datos.')}><Download size={16} /> Descargar mis datos</Button>
            <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), run(() => portalApi('/portal/privacy-requests', { body: { kind, detail } }), 'Solicitud enviada. Aquí verás la respuesta.'))}>
              <Field label="Quiero">
                <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as PrivacyRequestKind)}>{Object.entries(PRIVACY_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </Field>
              <Field label={kind === 'correccion' ? '¿Qué dato hay que corregir?' : 'Detalle (opcional)'}><textarea className={inputCls} rows={2} required={kind === 'correccion'} maxLength={1000} value={detail} onChange={(e) => setDetail(e.target.value)} /></Field>
              <Button>Enviar solicitud</Button>
            </form>
          </div>
        </details>
        {p.requests.map((r) => (
          <div key={r.id} className="border-t border-slate-100 pt-2">
            <span className="font-medium">{PRIVACY_KIND[r.kind]}</span> <span className="text-xs text-slate-500">{fmtDate(r.createdAt)}</span>
            <p className="text-slate-600">{r.response ?? `Te responderemos a más tardar el ${fmtDay(r.dueOn)}.`}</p>
          </div>
        ))}
        {error && <Alert>{error}</Alert>}
      </Card>
    </section>
  );
}

/** Página pública /privacidad/<organización>. */
export function PublicPolicy({ slug }: { slug: string }) {
  const p = useLoad(() => portalApi<{ orgName: string; version: number; text: string; publishedAt: string }>(`/public/privacy/${encodeURIComponent(slug)}`), [slug]);
  return (
    <main className="mx-auto max-w-3xl p-4 md:p-8">
      <Card>
        {p.error && <Empty>{p.error}</Empty>}
        {p.data && (
          <>
            <p className="text-sm text-slate-500">{p.data.orgName} · versión {p.data.version} · publicada el {fmtDate(p.data.publishedAt)}</p>
            <div className="mt-4 whitespace-pre-wrap text-sm leading-relaxed">{p.data.text}</div>
          </>
        )}
      </Card>
    </main>
  );
}
