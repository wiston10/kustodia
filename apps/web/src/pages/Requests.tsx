import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { REQUEST_KIND, REQUEST_SOURCE, REQUEST_STATUS, type LoanRequest, type RequestApproval } from '@kustodia/shared';
import type { Route } from '../App';
import { PhotoStrip } from '../capture';
import { api, qs } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Alert, Badge, Button, Card, Empty, PageHeader, useLoad, promptDialog } from '../ui';

/** Lo que piden desde el mostrador, el portal o el kiosco, y que un administrador responde. */
export function RequestsPage({ go, can, onChange }: { go: (r: Route) => void; can: { manage: boolean }; onChange: () => void }) {
  const [status, setStatus] = useState<'pendiente' | 'todas'>('pendiente');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useLoad(() => api<{ items: LoanRequest[] }>(`/requests${qs({ status, pageSize: 100 })}`), [status]);

  async function answer(r: LoanRequest, action: 'approve' | 'reject') {
    const answerNote =
      action === 'reject'
        ? await promptDialog({
            title: 'Rechazar solicitud',
            fields: [{ name: 'note', label: '¿Por qué la rechazas?', type: 'textarea', hint: 'La persona verá este motivo.' }],
            confirmLabel: 'Rechazar',
            danger: true,
          })
        : { note: '' };
    if (!answerNote) return;
    const note = answerNote.note;
    setBusy(true);
    setError(null);
    try {
      await api(`/requests/${r.id}/${action}`, { body: { note } });
      list.reload();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Solicitudes" />
      <div className="mb-3 flex gap-2">
        {([['pendiente', 'Por responder'], ['todas', 'Todas']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setStatus(k)} className={`rounded-full px-3 py-1 text-sm font-medium ${status === k ? 'bg-brand-700 text-white' : 'border border-slate-200 bg-white text-slate-600'}`}>
            {label}
          </button>
        ))}
      </div>
      {(error ?? list.error) && <div className="mb-3"><Alert>{error ?? list.error}</Alert></div>}
      {!can.manage && <p className="mb-3 text-sm text-slate-600">Las responde un administrador, o la persona a la que le toca el nivel de aprobación.</p>}
      {list.data?.items.length === 0 && <Card><Empty>{status === 'pendiente' ? 'No hay nada por responder.' : 'Aún no hay solicitudes.'}</Empty></Card>}
      <div className="space-y-3">
        {list.data?.items.map((r) => (
          <Card key={r.id} className="text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-500">
                  {REQUEST_KIND[r.kind]} · {REQUEST_SOURCE[r.source]} · {fmtDate(r.createdAt)}
                </div>
                <div className="mt-0.5">
                  <button className="font-semibold text-brand-700" onClick={() => go({ page: 'activos', id: r.assetId })}>{r.assetName}</button> ({r.assetCode}) para{' '}
                  <button className="font-semibold text-brand-700" onClick={() => go({ page: 'personas', id: r.borrowerId })}>{r.borrowerName}</button>
                </div>
                {r.kind === 'prestamo' && r.source === 'portal' && <div>Del {fmtDate(r.startsAt)} al {fmtDate(r.endsAt)}</div>}
                {((r.kind === 'prestamo' && r.source !== 'portal') || r.kind === 'renovacion') && <div>Devolución: {fmtDate(r.endsAt)}</div>}
                {r.note && <p className="mt-1 text-slate-600">{r.note}</p>}
                {r.requestedByName && <p className="text-xs text-slate-500">La pidió {r.requestedByName}</p>}
                {r.approval && <ApprovalSteps a={r.approval} pending={r.status === 'pendiente'} />}
              </div>
              {r.status === 'pendiente' ? (
                (r.approval ? r.approval.canDecide : can.manage) && (
                  <div className="flex gap-2">
                    <Button disabled={busy} onClick={() => answer(r, 'approve')}>
                      <Check size={16} /> {r.kind === 'dano' ? 'Marcar como revisado' : r.approval && r.approval.level < r.approval.levels ? `Aprobar nivel ${r.approval.level}` : 'Aprobar'}
                    </Button>
                    {r.kind !== 'dano' && (
                      <Button variant="secondary" disabled={busy} onClick={() => answer(r, 'reject')}>
                        <X size={16} /> Rechazar
                      </Button>
                    )}
                  </div>
                )
              ) : (
                <div className="text-right text-xs text-slate-500">
                  <div className="font-semibold text-slate-700">{r.kind === 'dano' && r.status === 'aprobada' ? 'Revisado' : REQUEST_STATUS[r.status]}</div>
                  {r.decidedByName && <div>{r.decidedByName}, {fmtDate(r.decidedAt)}</div>}
                  {r.decisionNote && <div>{r.decisionNote}</div>}
                </div>
              )}
            </div>
            {r.photos.length > 0 && <div className="mt-2"><PhotoStrip photos={r.photos} /></div>}
          </Card>
        ))}
      </div>
    </>
  );
}

/** Niveles de visto bueno: los aprobados, el que espera (y a quién) y los que faltan. */
function ApprovalSteps({ a, pending }: { a: RequestApproval; pending: boolean }) {
  return (
    <div className="mt-2">
      <div className="mb-1 flex items-center gap-2 text-xs font-medium text-ink-muted">
        Aprobación en {a.levels} niveles
        {a.escalated && <Badge tone="danger">Escalada al dueño</Badge>}
      </div>
      <ol className="flex flex-wrap gap-1.5" aria-label="Niveles de aprobación">
        {a.steps.map((s, i) => {
          const waiting = pending && i + 1 === a.level;
          const tone = s.decision === 'aprobada' ? 'success' : s.decision === 'rechazada' ? 'danger' : waiting ? 'warning' : 'neutral';
          const state = s.decision === 'aprobada' ? `aprobó ${s.decidedByName ?? ''}` : s.decision === 'rechazada' ? `rechazó ${s.decidedByName ?? ''}` : waiting ? 'esperando' : 'después';
          return (
            <li key={i}>
              <Badge tone={tone}>
                {i + 1}. {s.label} · {state.trim()}
              </Badge>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
