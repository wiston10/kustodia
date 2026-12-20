import { useEffect, useState } from 'react';
import { LogOut, PackageSearch, RefreshCw, Search, TriangleAlert } from 'lucide-react';
import { REQUEST_KIND, REQUEST_STATUS, type Branding, type PortalAsset, type PortalHome } from '@kustodia/shared';
import { PhotoInput } from '../capture';
import { ApiError, portalApi, portalSession, qs } from '../lib/api';
import { fmtDate, relative } from '../lib/format';
import { useBranding } from '../lib/branding';
import { BrandMark } from './Branding';
import { PortalPrivacy } from './Privacy';
import { Alert, Button, Card, Empty, Field, inputCls, useLoad } from '../ui';

type Home = PortalHome & { orgName: string };
type LoanRow = Home['loans'][number];

/** Portal del prestatario: /portal/<organización>. Se entra con un enlace personal o con documento y código. */
export function PortalApp({ slug }: { slug: string }) {
  const brand = useLoad(() => portalApi<Branding>(`/branding${qs({ slug })}`), [slug]).data;
  useBranding(brand);
  const [signedIn, setSignedIn] = useState(false);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = location.hash.slice(1);
    if (!token) {
      setSignedIn(Boolean(portalSession.token));
      return setChecking(false);
    }
    history.replaceState(null, '', location.pathname); // que el enlace no quede en el historial
    portalApi<{ token: string }>('/portal/link', { body: { token } })
      .then((r) => {
        portalSession.set(r.token);
        setSignedIn(true);
      })
      .catch((e) => {
        setError((e as Error).message);
        setSignedIn(Boolean(portalSession.token));
      })
      .finally(() => setChecking(false));
  }, []);

  const leave = () => {
    portalSession.clear();
    setSignedIn(false);
  };
  if (checking) return <p className="p-8 text-center text-slate-500">Cargando…</p>;
  return (
    <main className="mx-auto min-h-screen max-w-2xl p-4">
      {brand?.logo && <div className="mb-4 text-center"><BrandMark branding={brand} className="mx-auto" /></div>}
      {error && !signedIn && <div className="mb-3"><Alert>{error}</Alert></div>}
      {signedIn ? <PortalHomePage slug={slug} onLeave={leave} /> : <PortalLogin slug={slug} onLogin={(t) => (portalSession.set(t), setError(null), setSignedIn(true))} />}
    </main>
  );
}

function PortalLogin({ slug, onLogin }: { slug: string; onLogin: (token: string) => void }) {
  const org = useLoad(() => portalApi<{ name: string; codesByEmail: boolean }>(`/portal/org/${encodeURIComponent(slug)}`), [slug]);
  const [document, setDocument] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!sent) setSent((await portalApi<{ message: string }>('/portal/code', { body: { slug, document } })).message);
      else onLogin((await portalApi<{ token: string }>('/portal/login', { body: { slug, document, code } })).token);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (org.error) return <Card className="mt-16"><Empty>{org.error}</Empty></Card>;
  if (!org.data) return null;
  return (
    <Card className="mx-auto mt-16 max-w-sm space-y-4">
      <div className="text-center">
        <h1 className="text-xl font-bold">{org.data.name}</h1>
        <p className="text-sm text-slate-500">Tus préstamos y solicitudes</p>
      </div>
      {org.data.codesByEmail ? (
        <form onSubmit={submit} className="space-y-3">
          <Field label="Tu documento o código">
            <input className={inputCls} required autoComplete="username" value={document} onChange={(e) => (setDocument(e.target.value), setSent(null))} />
          </Field>
          {sent && (
            <>
              <Alert kind="info">{sent}</Alert>
              <Field label="Código de 6 números">
                <input className={inputCls} required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
              </Field>
            </>
          )}
          <Button className="w-full" disabled={busy}>{sent ? 'Entrar' : 'Enviarme un código'}</Button>
          {sent && <button type="button" className="w-full text-sm text-slate-500 underline" onClick={() => setSent(null)}>Pedir otro código</button>}
        </form>
      ) : (
        <Alert kind="info">Para entrar, pide tu enlace personal donde te prestan los activos.</Alert>
      )}
      {error && <Alert>{error}</Alert>}
    </Card>
  );
}

function PortalHomePage({ slug, onLeave }: { slug: string; onLeave: () => void }) {
  const home = useLoad(() =>
    portalApi<Home>('/portal/me').catch((e) => {
      if (e instanceof ApiError && e.status === 401) onLeave();
      throw e;
    })
  );
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const done = (text: string) => {
    setMsg({ kind: 'ok', text });
    setAsking(false);
    home.reload();
  };
  const h = home.data;
  if (home.error && !h) return <Alert>{home.error}</Alert>;
  if (!h) return <p className="p-8 text-center text-slate-500">Cargando…</p>;
  const needsConsent = h.privacy.version > 0 && !h.privacy.consented;
  return (
    <div className="space-y-4 pb-8">
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm text-slate-500">{h.orgName}</p>
          <h1 className="truncate text-xl font-bold">{h.person.fullName}</h1>
        </div>
        <Button variant="ghost" onClick={onLeave}><LogOut size={16} /> Salir</Button>
      </header>
      {h.person.blockedUntil && (
        <Alert kind="warn">No puedes recibir préstamos {h.person.blockedUntil.startsWith('9999') ? 'por ahora. Habla con el personal.' : `hasta el ${fmtDate(h.person.blockedUntil)}.`}</Alert>
      )}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {needsConsent && <PortalPrivacy slug={slug} privacy={h.privacy} onDone={done} />}

      <section>
        <h2 className="mb-2 font-semibold">Lo que tienes</h2>
        {h.loans.length === 0 ? <Card><Empty>No tienes nada prestado.</Empty></Card> : <div className="space-y-2">{h.loans.map((l) => <PortalLoan key={l.id} loan={l} onDone={done} />)}</div>}
      </section>

      {h.reservations.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Reservado para ti</h2>
          <Card className="p-0">
            <ul className="divide-y divide-slate-100 text-sm">
              {h.reservations.map((r) => (
                <li key={r.id} className="px-4 py-3">
                  <div className="font-medium">{r.assetName}</div>
                  <div className="text-slate-500">Recógelo desde el {fmtDate(r.startsAt)} y devuélvelo el {fmtDate(r.endsAt)}</div>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Pedir un activo</h2>
          <Button variant={asking ? 'ghost' : 'primary'} onClick={() => setAsking(!asking)}><PackageSearch size={16} /> {asking ? 'Cerrar' : 'Buscar'}</Button>
        </div>
        {asking && <Catalog onDone={done} />}
      </section>

      {h.requests.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Tus solicitudes</h2>
          <Card className="p-0">
            <ul className="divide-y divide-slate-100 text-sm">
              {h.requests.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-2 px-4 py-3">
                  <div>
                    <div className="font-medium">{r.assetName}</div>
                    <div className="text-xs text-slate-500">{REQUEST_KIND[r.kind]} · {fmtDate(r.createdAt)}</div>
                    {r.decisionNote && <div className="text-slate-600">{r.decisionNote}</div>}
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-semibold">{r.kind === 'dano' ? (r.status === 'pendiente' ? 'Enviado' : 'Revisado') : REQUEST_STATUS[r.status]}</div>
                    {r.status === 'pendiente' && (
                      <button className="text-xs text-slate-500 underline" onClick={() => portalApi(`/portal/requests/${r.id}/cancel`, { method: 'POST' }).then(() => done('Solicitud cancelada.'), (e) => setMsg({ kind: 'error', text: e.message }))}>
                        Cancelar
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      {!needsConsent && <PortalPrivacy slug={slug} privacy={h.privacy} onDone={done} />}
    </div>
  );
}

const answer = (status: string, ok: string) => (status === 'aprobada' ? ok : 'Solicitud enviada. Aquí verás la respuesta.');

function PortalLoan({ loan: l, onDone }: { loan: LoanRow; onDone: (text: string) => void }) {
  const [open, setOpen] = useState<'renovar' | 'dano' | null>(null);
  const [endsAt, setEndsAt] = useState('');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (open === 'renovar') {
        const r = await portalApi<{ status: string }>(`/portal/loans/${l.id}/renew`, { body: { endsAt: new Date(endsAt).toISOString() } });
        onDone(answer(r.status, 'Listo, quedó renovado.'));
      } else {
        await portalApi(`/portal/loans/${l.id}/damage`, { body: { note, photos } });
        onDone('Gracias por avisar. El personal ya lo puede ver.');
      }
      setOpen(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Card className="space-y-2 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{l.assetName}</div>
          <div className="text-xs text-slate-500">{l.assetCode}</div>
        </div>
        <div className={`text-right ${l.isOverdue ? 'font-semibold text-rose-700' : 'text-slate-600'}`}>
          {l.isOverdue ? 'Venció' : 'Devuélvelo'} {relative(l.dueAt)}
          <div className="text-xs font-normal text-slate-500">{fmtDate(l.dueAt)}</div>
        </div>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => (setOpen(open === 'renovar' ? null : 'renovar'), setError(null))}><RefreshCw size={16} /> Renovar</Button>
        <Button variant="ghost" onClick={() => (setOpen(open === 'dano' ? null : 'dano'), setError(null))}><TriangleAlert size={16} /> Reportar daño</Button>
      </div>
      {open && (
        <form onSubmit={send} className="space-y-2 border-t border-slate-100 pt-2">
          {open === 'renovar' ? (
            <Field label="¿Hasta cuándo lo necesitas?">
              <input className={inputCls} type="datetime-local" required value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
            </Field>
          ) : (
            <>
              <Field label="¿Qué pasó?">
                <textarea className={inputCls} rows={2} required minLength={3} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <PhotoInput photos={photos} onChange={setPhotos} label="Fotos del daño" />
            </>
          )}
          <Button>Enviar</Button>
          {error && <Alert>{error}</Alert>}
        </form>
      )}
    </Card>
  );
}

function Catalog({ onDone }: { onDone: (text: string) => void }) {
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<PortalAsset | null>(null);
  const [f, setF] = useState({ startsAt: '', endsAt: '', note: '' });
  const [error, setError] = useState<string | null>(null);
  const list = useLoad(() => portalApi<{ items: PortalAsset[] }>(`/portal/assets${qs({ search })}`), [search]);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await portalApi<{ status: string }>('/portal/requests', {
        body: { assetId: picked!.id, startsAt: new Date(f.startsAt).toISOString(), endsAt: new Date(f.endsAt).toISOString(), note: f.note },
      });
      onDone(answer(r.status, 'Listo, quedó reservado para ti.'));
    } catch (err) {
      setError((err as Error).message);
    }
  }
  if (picked)
    return (
      <Card>
        <form onSubmit={send} className="space-y-3">
          <p className="font-semibold">{picked.name}</p>
          {picked.requiresApproval && <Alert kind="info">Este activo necesita el visto bueno de un administrador.</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Lo recoges"><input className={inputCls} type="datetime-local" required value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field>
            <Field label="Lo devuelves"><input className={inputCls} type="datetime-local" required value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></Field>
          </div>
          <Field label="¿Para qué lo necesitas? (opcional)"><input className={inputCls} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <div className="flex gap-2">
            <Button>Pedir</Button>
            <Button type="button" variant="ghost" onClick={() => (setPicked(null), setError(null))}>Volver</Button>
          </div>
          {error && <Alert>{error}</Alert>}
        </form>
      </Card>
    );
  return (
    <Card className="space-y-2">
      <div className="relative">
        <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
        <input className={`${inputCls} pl-9`} autoFocus aria-label="Buscar activo" placeholder="Nombre o categoría" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {list.error && <Alert>{list.error}</Alert>}
      {list.data?.items.length === 0 && <Empty>No encontramos nada con esa búsqueda.</Empty>}
      <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto text-sm">
        {list.data?.items.map((a) => (
          <li key={a.id}>
            <button className="flex w-full items-center justify-between gap-2 px-1 py-2.5 text-left hover:bg-slate-50" onClick={() => setPicked(a)}>
              <span>
                <span className="font-medium">{a.name}</span>
                <span className="block text-xs text-slate-500">{[a.categoryName, a.siteName].filter(Boolean).join(' · ')}</span>
              </span>
              <span className={`shrink-0 text-xs font-semibold ${a.status === 'disponible' ? 'text-emerald-700' : 'text-slate-500'}`}>{a.status === 'disponible' ? 'Disponible' : 'En uso'}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
