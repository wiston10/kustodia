import { useRef, useState } from 'react';
import { Camera, CheckCircle2, PenLine, Trash2 } from 'lucide-react';
import { DAMAGE_LABEL, DAMAGE_TYPES, fixKeyboardLayout, parseCard, parseScan, SECTOR_TEMPLATES, type Asset, type AssetCategory, type AssetStatus, type CardData, type Condition, type DamageType, type Loan, type LocationSettings, type Organization, type Sanction } from '@kustodia/shared';
import { queue } from '../App';
import { PhotoInput, SignaturePad } from '../capture';
import { api, ApiError } from '../lib/api';
import { CONDITION_LABEL, fmtDate } from '../lib/format';
import { here } from '../lib/geo';
import { useKeyboardScanner } from '../lib/keyboardScanner';
import { findAsset, snapshot } from '../lib/offlineData';
import { newClientId } from '../lib/offlineQueue';
import { findPerson, type FoundPerson } from '../lib/readCard';
import { Alert, Button, Card, Field, inputCls, PageHeader, StatusBadge, useLoad } from '../ui';
import { usePlan } from '../lib/plan';
import { CardPhotoButton, PersonFromCard } from './PersonFromCard';
import { CodeScanner } from './Scanner';

/** Lo que se sabe del activo escaneado, venga del servidor o de la copia sin conexión. */
interface Seen {
  name: string;
  status: AssetStatus;
  categoryId: string | null;
  holder: string | null;
  offline: boolean;
}
type Mode = 'prestar' | 'devolver';
type Result = { kind: 'ok' | 'queued' | 'error' | 'warn'; text: string };

/** Datos ya conocidos al llegar desde una reserva o desde el Centro de operaciones (para recibir). */
export interface ScanPreset {
  assetCode: string;
  borrowerCode?: string;
  dueAt?: string;
  mode?: Mode;
}

export function ScanPage({ org, onQueued, preset, canManage }: { canManage: boolean; org: Organization; onQueued: () => void; preset?: ScanPreset }) {
  const [mode, setMode] = useState<Mode>(preset?.mode ?? 'prestar');
  const [assetCode, setAssetCode] = useState(preset?.assetCode ?? '');
  const [borrowerCode, setBorrowerCode] = useState(preset?.borrowerCode ?? '');
  const [assetInfo, setAssetInfo] = useState<Seen | null>(null);
  const [person, setPerson] = useState<{ fullName: string; blocked: boolean } | null>(null);
  const [newCard, setNewCard] = useState<CardData | null>(null);
  const lookup = useRef(0);
  const [condition, setCondition] = useState<Condition | ''>('');
  const [dueAt, setDueAt] = useState(preset?.dueAt ?? '');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [damages, setDamages] = useState<DamageType[]>([]);
  const [signature, setSignature] = useState('');
  const [wantsSignature, setWantsSignature] = useState(false);
  const [personPhoto, setPersonPhoto] = useState<string[]>([]);
  const [askApproval, setAskApproval] = useState(false);
  const cats = useLoad(() =>
    api<{ items: AssetCategory[] }>('/categories').catch(async (e) => {
      const snap = await snapshot();
      if (!snap) throw e;
      return { items: snap.categories };
    })
  );
  const { has } = usePlan();
  const withLocation = has('ubicacion');
  const location = useLoad(() => (withLocation ? api<LocationSettings>('/location/settings').catch(() => null) : Promise.resolve(null)), [withLocation]);
  // Reglas que de verdad aplican: si el plan ya no incluye fotos y firmas o el visto bueno, la API no las exige
  const stored = cats.data?.items.find((c) => c.id === assetInfo?.categoryId);
  const proofs = has('fotos_firmas');
  const category = stored && {
    ...stored,
    requiresPhotos: stored.requiresPhotos && proofs,
    requiresSignature: stored.requiresSignature && proofs,
    requiresPersonPhoto: stored.requiresPersonPhoto && proofs,
    requiresApproval: stored.requiresApproval && has('solicitudes'),
  };
  const [camera, setCamera] = useState(!preset);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const reset = () => {
    setAssetCode('');
    setBorrowerCode('');
    setAssetInfo(null);
    setPerson(null);
    setNewCard(null);
    lookup.current++;
    setCondition('');
    setDueAt('');
    setNotes('');
    setPhotos([]);
    setDamages([]);
    setSignature('');
    setWantsSignature(false);
    setPersonPhoto([]);
    setAskApproval(false);
  };

  const toggleDamage = (d: DamageType) => {
    const next = damages.includes(d) ? damages.filter((x) => x !== d) : [...damages, d];
    setDamages(next);
    if (next.length && condition !== 'regular') setCondition('danado');
    if (!next.length) setCondition('');
  };

  /** Devuelve false solo si el servidor confirma que ese activo no existe. */
  async function lookupAsset(code: string): Promise<boolean> {
    setAssetCode(code);
    try {
      const { asset, currentLoan } = await api<{ asset: Asset; currentLoan: Loan | null }>(`/assets/by-code/${encodeURIComponent(code)}`);
      show({ name: asset.name, status: asset.status, categoryId: asset.categoryId ?? null, holder: currentLoan?.borrowerName ?? null, offline: false });
      return true;
    } catch (e) {
      const snap = e instanceof ApiError && e.isNetwork ? await snapshot() : null;
      const a = snap && findAsset(snap, queue.pending().map((q) => q.op), code);
      if (a) show({ ...a, offline: true });
      else setAssetInfo(null); // no existe o no está en la copia: se valida al enviar
      return !(e instanceof ApiError && e.status === 404);
    }
  }

  function show(seen: Seen) {
    setAssetInfo(seen);
    // Si el activo está prestado, lo natural es devolverlo
    if (seen.status === 'prestado') setMode('devolver');
  }

  function choosePerson(p: FoundPerson) {
    setBorrowerCode(p.code);
    setPerson(p);
    setNewCard(null);
  }

  async function lookupBorrower(card: CardData) {
    const turn = ++lookup.current; // si llega otra lectura mientras tanto, esta ya no cuenta
    setBorrowerCode(card.code);
    setPerson(null);
    setNewCard(null);
    try {
      const p = await findPerson(card.code);
      if (turn !== lookup.current) return;
      if (p) choosePerson(p);
      else setNewCard(card);
    } catch {
      // Sin red y fuera de la copia: se valida al enviar
    }
  }

  async function onScan(text: string, bytes?: Uint8Array) {
    const s = parseScan(text);
    const card = parseCard(text, bytes);
    if (!s && !card) return;
    setResult(null);
    if (s?.kind === 'activo') return void lookupAsset(s.code);
    if (s?.kind === 'prestatario' || card?.fullName) return mode === 'prestar' && card ? lookupBorrower(card) : undefined;
    if (!card) return setResult({ kind: 'error', text: 'Ese código no trae un número que sirva. Escribe el código o toma una foto del carnet.' });
    // Sin prefijo puede ser un activo o un carnet: si falta el activo se busca primero ahí
    if (assetCode) return mode === 'prestar' ? lookupBorrower(card) : undefined;
    if (!(await lookupAsset(card.code)) && mode === 'prestar' && !borrowerCode) {
      const p = await findPerson(card.code).catch(() => null);
      if (p) {
        setAssetCode('');
        choosePerson(p);
      }
    }
  }
  useKeyboardScanner(onScan, !newCard);

  /** Lo escrito (o leído con un lector USB) dentro de un campo. */
  function typed(field: 'activo' | 'persona', raw: string) {
    const text = fixKeyboardLayout(raw.trim());
    if (!text) return;
    const s = parseScan(text)!;
    if (s.kind === 'activo' || (s.kind === 'desconocido' && field === 'activo')) {
      if (field === 'persona') setBorrowerCode('');
      return void lookupAsset(s.code);
    }
    if (field === 'activo') setAssetCode('');
    if (field === 'persona' && person && text === borrowerCode) return; // ya está resuelta
    lookupBorrower(parseCard(text) ?? { code: s.code });
  }
  // Enter sale del campo para que la siguiente lectura no se pegue a continuación
  const leaveOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur();

  async function submit() {
    if (!assetCode || (mode === 'prestar' && !borrowerCode)) return;
    // Se revisa aquí porque sin conexión el servidor lo rechazaría después, cuando la persona ya se fue.
    if (mode === 'prestar' && category?.requiresPhotos && !photos.length) return setResult({ kind: 'error', text: `La categoría ${category.name} exige una foto al prestar.` });
    if (mode === 'prestar' && category?.requiresSignature && !signature) return setResult({ kind: 'error', text: `La categoría ${category.name} exige la firma de quien recibe.` });
    if (mode === 'prestar' && category?.requiresPersonPhoto && !personPhoto.length) return setResult({ kind: 'error', text: `La categoría ${category.name} exige una foto de quien recoge.` });
    setBusy(true);
    setResult(null);
    setAskApproval(false);
    // Sin permiso o sin señal la operación sigue: la ubicación es un extra
    const point = location.data?.captureOnLoan ? await here(4_000) : null;
    const clientId = newClientId();
    const occurredAt = new Date().toISOString();
    const common = {
      assetCode,
      clientId,
      ...(condition ? { condition } : {}),
      ...(notes ? { notes } : {}),
      photos,
      ...(point ? { position: point } : {}),
    };
    const body =
      mode === 'prestar'
        ? { ...common, borrowerCode, ...(signature ? { signature } : {}), ...(personPhoto[0] ? { personPhoto: personPhoto[0] } : {}), ...(dueAt ? { dueAt: new Date(dueAt).toISOString() } : {}) }
        : { ...common, damages };
    try {
      if (mode === 'prestar') {
        const loan = await api<Loan>('/loans/checkout', { body });
        setResult({ kind: 'ok', text: `Prestado a ${loan.borrowerName}. Debe devolverse el ${fmtDate(loan.dueAt)}.` });
      } else {
        const r = await api<{ loan: Loan; sanction: Sanction | null; sentToMaintenance: boolean; movedTo: string | null }>('/loans/return', { body });
        const extra = [
          r.sanction ? `${r.loan.borrowerName} quedó bloqueado hasta el ${fmtDate(r.sanction.endsAt)} por devolver tarde.` : '',
          r.sentToMaintenance ? 'El activo pasó a mantenimiento.' : '',
          r.movedTo ? `El activo queda ahora en la sede ${r.movedTo}.` : '',
        ].filter(Boolean);
        setResult({ kind: extra.length ? 'warn' : 'ok', text: [`Devuelto por ${r.loan.borrowerName}.`, ...extra].join(' ') });
      }
      reset();
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork && mode === 'prestar' && category?.requiresApproval && !canManage) {
        setResult({ kind: 'error', text: 'Sin conexión no se puede comprobar el visto bueno. Entrega este activo cuando vuelva internet.' });
      } else if (e instanceof ApiError && e.isNetwork) {
        try {
          await queue.add(mode === 'prestar' ? { type: 'checkout', occurredAt, ...(body as any) } : { type: 'return', occurredAt, ...(body as any) });
          onQueued();
          setResult({ kind: 'queued', text: 'Sin conexión: quedó guardado y se enviará automáticamente.' });
          reset();
        } catch {
          setResult({ kind: 'error', text: 'Sin conexión, y este equipo no tiene espacio para guardar la operación. Anótala y regístrala después.' });
        }
      } else {
        setAskApproval(e instanceof ApiError && e.code === 'APPROVAL_REQUIRED');
        setResult({ kind: 'error', text: (e as Error).message });
      }
    } finally {
      setBusy(false);
    }
  }

  async function requestApproval() {
    setBusy(true);
    try {
      await api('/requests', { body: { assetCode, borrowerCode, ...(notes ? { note: notes } : {}), ...(dueAt ? { endsAt: new Date(dueAt).toISOString() } : {}) } });
      setAskApproval(false);
      setResult({ kind: 'ok', text: 'Solicitud enviada. Cuando un administrador la apruebe, vuelve a oprimir "Registrar préstamo".' });
    } catch (e) {
      setResult({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const rejected = queue.rejected();

  return (
    <>
      <PageHeader title="Escanear" />
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-slate-200 p-1 text-sm font-semibold">
        {(['prestar', 'devolver'] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)} className={`rounded-md py-2 capitalize ${mode === m ? 'bg-white shadow' : 'text-slate-600'}`}>
            {m}
          </button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          {camera ? <CodeScanner onCode={onScan} active={!newCard} /> : null}
          <Button variant="ghost" className="mt-2" onClick={() => setCamera(!camera)}>
            <Camera size={16} /> {camera ? 'Apagar cámara' : 'Usar cámara'}
          </Button>
        </div>

        <Card className="space-y-3">
          <Field label="Activo" hint="Escanea su QR o código de barras, o escribe el código.">
            <input className={inputCls} value={assetCode} onChange={(e) => setAssetCode(e.target.value)} onKeyDown={leaveOnEnter} onBlur={(e) => typed('activo', e.target.value)} />
          </Field>
          {assetInfo && (
            <div className="rounded-lg bg-slate-50 p-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium">{assetInfo.name}</span>
                <StatusBadge status={assetInfo.status} />
              </div>
              {assetInfo.holder && <div className="text-xs text-slate-500">Lo tiene {assetInfo.holder}</div>}
              {assetInfo.offline && <div className="text-xs text-amber-700">Según la última copia guardada en este equipo.</div>}
            </div>
          )}

          {mode === 'prestar' && (
            <>
              <Field label="Persona" hint="Escanea su carnet o escribe su código o documento.">
                <input className={inputCls} value={borrowerCode} onChange={(e) => (setBorrowerCode(e.target.value), setPerson(null), setNewCard(null))} onKeyDown={leaveOnEnter} onBlur={(e) => typed('persona', e.target.value)} />
              </Field>
              {person && (
                <p className={`text-sm ${person.blocked ? 'font-medium text-rose-700' : 'text-slate-600'}`}>
                  {person.fullName}
                  {person.blocked ? ': tiene un bloqueo activo' : ''}
                </p>
              )}
              {!person && !newCard && <CardPhotoButton onRead={(r) => (r.person ? choosePerson(r.person) : (setBorrowerCode(r.card.code), setNewCard(r.card)))} />}
              {newCard && <PersonFromCard key={newCard.code} card={newCard} groupLabel={SECTOR_TEMPLATES[org.sector].groupLabel} onDone={choosePerson} onCancel={() => (setNewCard(null), setBorrowerCode(''))} />}
              <Field label="Devolver a más tardar" hint="Vacío = el tiempo de la categoría.">
                <input className={inputCls} type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
              </Field>
            </>
          )}

          <Field label="Estado del activo">
            <select className={inputCls} value={condition} onChange={(e) => setCondition(e.target.value as Condition)}>
              <option value="">{mode === 'prestar' ? 'Como está registrado' : 'Igual que al prestarlo'}</option>
              {Object.entries(CONDITION_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Observaciones">
            <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {mode === 'devolver' && (
            <fieldset className="text-sm">
              <legend className="mb-1 font-medium text-slate-700">¿Tiene daños?</legend>
              <div className="grid grid-cols-2 gap-1.5">
                {DAMAGE_TYPES.map((d) => (
                  <label key={d} className="flex items-center gap-2">
                    <input type="checkbox" checked={damages.includes(d)} onChange={() => toggleDamage(d)} /> {DAMAGE_LABEL[d]}
                  </label>
                ))}
              </div>
              {damages.length > 0 && photos.length === 0 && <p className="mt-1 text-xs text-amber-700">Toma al menos una foto del daño: queda en el acta y en mantenimiento.</p>}
            </fieldset>
          )}
          <PhotoInput photos={photos} onChange={setPhotos} />
          {mode === 'prestar' && category?.requiresPersonPhoto && <PhotoInput photos={personPhoto} onChange={setPersonPhoto} label="Foto de quien recoge" max={1} />}
          {mode === 'prestar' && (wantsSignature || category?.requiresSignature) && <SignaturePad value={signature} onChange={setSignature} />}
          {mode === 'prestar' && !wantsSignature && !category?.requiresSignature && (
            <Button type="button" variant="ghost" onClick={() => setWantsSignature(true)}>
              <PenLine size={16} /> Pedir firma
            </Button>
          )}

          <Button className="w-full py-3 text-base" disabled={busy || !assetCode || (mode === 'prestar' && (!borrowerCode || !!newCard))} onClick={submit}>
            <CheckCircle2 size={18} /> {mode === 'prestar' ? 'Registrar préstamo' : 'Registrar devolución'}
          </Button>
          {result && <Alert kind={result.kind === 'queued' ? 'info' : result.kind}>{result.text}</Alert>}
          {askApproval && (
            <Button variant="secondary" className="w-full" disabled={busy} onClick={requestApproval}>
              Pedir visto bueno
            </Button>
          )}
        </Card>
      </div>

      {rejected.length > 0 && (
        <Card className="mt-4">
          <h2 className="mb-2 font-semibold text-rose-700">Operaciones sin conexión que el servidor rechazó</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {rejected.map((q) => (
              <li key={q.op.clientId} className="flex items-center justify-between gap-2 py-2">
                <div>
                  <div>
                    {q.op.type === 'checkout' ? 'Préstamo' : 'Devolución'} de {q.op.assetCode} · {fmtDate(q.op.occurredAt)}
                  </div>
                  <div className="text-xs text-rose-700">{q.error}</div>
                </div>
                <Button variant="ghost" aria-label="Descartar" onClick={() => queue.discard(q.op.clientId).then(() => (onQueued(), setResult(null)))}>
                  <Trash2 size={16} />
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="mt-4 text-xs text-slate-500">Organización: {org.name}</p>
    </>
  );
}
