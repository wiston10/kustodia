import { useState } from 'react';
import { Camera, CheckCircle2, Trash2 } from 'lucide-react';
import { parseScan, type Asset, type Condition, type Loan, type Organization, type Sanction } from '@kustodia/shared';
import { queue } from '../App';
import { api, ApiError } from '../lib/api';
import { CONDITION_LABEL, fmtDate } from '../lib/format';
import { newClientId } from '../lib/offlineQueue';
import { compressPhoto } from '../lib/photos';
import { Alert, Button, Card, Field, inputCls, PageHeader, StatusBadge } from '../ui';
import { QrScanner } from './Scanner';

type Mode = 'prestar' | 'devolver';
type Result = { kind: 'ok' | 'queued' | 'error' | 'warn'; text: string };

export function ScanPage({ org, onQueued }: { org: Organization; onQueued: () => void }) {
  const [mode, setMode] = useState<Mode>('prestar');
  const [assetCode, setAssetCode] = useState('');
  const [borrowerCode, setBorrowerCode] = useState('');
  const [assetInfo, setAssetInfo] = useState<{ asset: Asset; currentLoan: Loan | null } | null>(null);
  const [condition, setCondition] = useState<Condition | ''>('');
  const [dueAt, setDueAt] = useState('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [camera, setCamera] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const reset = () => {
    setAssetCode('');
    setBorrowerCode('');
    setAssetInfo(null);
    setCondition('');
    setDueAt('');
    setNotes('');
    setPhotos([]);
  };

  async function lookupAsset(code: string) {
    setAssetCode(code);
    try {
      const info = await api(`/assets/by-code/${encodeURIComponent(code)}`);
      setAssetInfo(info);
      // Si el activo está prestado, lo natural es devolverlo
      if (info.asset.status === 'prestado') setMode('devolver');
    } catch {
      setAssetInfo(null); // sin conexión o no existe: se valida al enviar
    }
  }

  function onScan(text: string) {
    const s = parseScan(text);
    if (!s) return;
    setResult(null);
    if (s.kind === 'activo') return void lookupAsset(s.code);
    if (s.kind === 'prestatario') return setBorrowerCode(s.code);
    // Sin prefijo: llena primero el activo y luego la persona
    if (!assetCode) lookupAsset(s.code);
    else if (mode === 'prestar') setBorrowerCode(s.code);
  }

  async function addPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, 4 - photos.length);
    const out = await Promise.all(files.map((f) => compressPhoto(f)));
    setPhotos([...photos, ...out]);
    e.target.value = '';
  }

  async function submit() {
    if (!assetCode || (mode === 'prestar' && !borrowerCode)) return;
    setBusy(true);
    setResult(null);
    const clientId = newClientId();
    const occurredAt = new Date().toISOString();
    const common = {
      assetCode,
      clientId,
      ...(condition ? { condition } : {}),
      ...(notes ? { notes } : {}),
      photos,
    };
    const body =
      mode === 'prestar'
        ? { ...common, borrowerCode, ...(dueAt ? { dueAt: new Date(dueAt).toISOString() } : {}) }
        : common;
    try {
      if (mode === 'prestar') {
        const loan = await api<Loan>('/loans/checkout', { body });
        setResult({ kind: 'ok', text: `Prestado a ${loan.borrowerName}. Debe devolverse el ${fmtDate(loan.dueAt)}.` });
      } else {
        const r = await api<{ loan: Loan; sanction: Sanction | null; sentToMaintenance: boolean }>('/loans/return', { body });
        const extra = [
          r.sanction ? `${r.loan.borrowerName} quedó bloqueado hasta el ${fmtDate(r.sanction.endsAt)} por devolver tarde.` : '',
          r.sentToMaintenance ? 'El activo pasó a mantenimiento.' : '',
        ].filter(Boolean);
        setResult({ kind: extra.length ? 'warn' : 'ok', text: [`Devuelto por ${r.loan.borrowerName}.`, ...extra].join(' ') });
      }
      reset();
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork) {
        queue.add(
          mode === 'prestar'
            ? { type: 'checkout', occurredAt, ...(body as any) }
            : { type: 'return', occurredAt, ...(body as any) }
        );
        onQueued();
        setResult({ kind: 'queued', text: 'Sin conexión: quedó guardado y se enviará automáticamente.' });
        reset();
      } else {
        setResult({ kind: 'error', text: (e as Error).message });
      }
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
          {camera ? <QrScanner onCode={onScan} /> : null}
          <Button variant="ghost" className="mt-2" onClick={() => setCamera(!camera)}>
            <Camera size={16} /> {camera ? 'Apagar cámara' : 'Usar cámara'}
          </Button>
        </div>

        <Card className="space-y-3">
          <Field label="Activo" hint="Escanea su QR o escribe el código.">
            <input className={inputCls} value={assetCode} onChange={(e) => setAssetCode(e.target.value)} onBlur={(e) => e.target.value && lookupAsset(e.target.value)} />
          </Field>
          {assetInfo && (
            <div className="rounded-lg bg-slate-50 p-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium">{assetInfo.asset.name}</span>
                <StatusBadge status={assetInfo.asset.status} />
              </div>
              {assetInfo.currentLoan && (
                <div className="text-xs text-slate-500">
                  Lo tiene {assetInfo.currentLoan.borrowerName} desde {fmtDate(assetInfo.currentLoan.checkedOutAt)}
                </div>
              )}
            </div>
          )}

          {mode === 'prestar' && (
            <>
              <Field label="Persona" hint="Escanea su carnet o escribe su código o documento.">
                <input className={inputCls} value={borrowerCode} onChange={(e) => setBorrowerCode(e.target.value)} />
              </Field>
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
          <div>
            <div className="mb-1 text-sm font-medium text-slate-700">Fotos del estado ({photos.length}/4)</div>
            <div className="flex flex-wrap gap-2">
              {photos.map((p, i) => (
                <button key={i} onClick={() => setPhotos(photos.filter((_, j) => j !== i))} title="Quitar">
                  <img src={p} className="h-16 w-16 rounded object-cover" alt="" />
                </button>
              ))}
              {photos.length < 4 && (
                <label className="flex h-16 w-16 cursor-pointer items-center justify-center rounded border-2 border-dashed border-slate-300 text-slate-400">
                  <Camera size={20} />
                  <input type="file" accept="image/*" capture="environment" className="hidden" multiple onChange={addPhoto} />
                </label>
              )}
            </div>
          </div>

          <Button className="w-full py-3 text-base" disabled={busy || !assetCode || (mode === 'prestar' && !borrowerCode)} onClick={submit}>
            <CheckCircle2 size={18} /> {mode === 'prestar' ? 'Registrar préstamo' : 'Registrar devolución'}
          </Button>
          {result && <Alert kind={result.kind === 'queued' ? 'info' : result.kind}>{result.text}</Alert>}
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
                <Button variant="ghost" onClick={() => (queue.discard(q.op.clientId), onQueued(), setResult(null))}>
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
