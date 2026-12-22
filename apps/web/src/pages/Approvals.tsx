import { useState } from 'react';
import { ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { MAX_APPROVAL_STEPS, REQUEST_KIND, stepLabel, type ApprovalRule, type ApprovalStep, type AssetCategory, type User } from '@kustodia/shared';
import { api } from '../lib/api';
import { fmtCop } from '../lib/format';
import { Alert, Badge, Button, Card, Field, confirmDialog, inputCls, toast, useLoad } from '../ui';

type StepChoice = 'admin' | 'owner' | `user:${string}`;
const toStep = (c: StepChoice): ApprovalStep => (c.startsWith('user:') ? { userId: c.slice(5) } : { role: c as 'admin' | 'owner' });

/** Reglas de aprobación multinivel: qué solicitudes piden varios vistos buenos, de quién y en qué orden. */
export function ApprovalRulesCard() {
  const rules = useLoad(() => api<{ items: ApprovalRule[] }>('/approval-rules'));
  const cats = useLoad(() => api<{ items: AssetCategory[] }>('/categories'));
  const users = useLoad(() => api<{ items: User[] }>('/users'));
  const team = users.data?.items.filter((u) => u.isActive && u.role !== 'consulta') ?? [];
  const [form, setForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const empty = { name: '', categoryId: '', minValue: '', prestamo: true, renovacion: true, escalate: '', steps: ['admin'] as StepChoice[] };
  const [f, setF] = useState(empty);

  const userName = (id: string) => team.find((u) => u.id === id)?.name ?? 'Persona del equipo';
  const label = (s: ApprovalStep) => ('userId' in s ? userName(s.userId) : stepLabel(s));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/approval-rules', {
        body: {
          name: f.name,
          categoryId: f.categoryId || null,
          minValue: f.minValue ? Number(f.minValue) : null,
          appliesTo: [...(f.prestamo ? ['prestamo'] : []), ...(f.renovacion ? ['renovacion'] : [])],
          steps: f.steps.map(toStep),
          escalateAfterHours: f.escalate ? Number(f.escalate) : null,
        },
      });
      setF(empty);
      setForm(false);
      setError(null);
      toast('Regla guardada.');
      rules.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const patch = async (r: ApprovalRule, body: object) => {
    try {
      await api(`/approval-rules/${r.id}`, { method: 'PATCH', body });
      rules.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };
  const list = rules.data?.items ?? [];

  return (
    <Card className="md:col-span-2">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Aprobaciones en varios niveles</h2>
        {!form && (
          <Button variant="secondary" onClick={() => setForm(true)}>
            <Plus size={16} aria-hidden /> Nueva regla
          </Button>
        )}
      </div>
      <p className="mb-3 text-xs text-ink-muted">
        Una solicitud de préstamo o renovación que coincide con una regla necesita cada visto bueno, en orden. Se aplica la primera regla que coincida; sin regla, basta el visto
        bueno de un administrador. Rechazar en cualquier nivel termina la solicitud y el dueño puede responder cualquier nivel.
      </p>
      {rules.error && <Alert>{rules.error}</Alert>}
      {list.length === 0 && !form && <p className="text-sm text-ink-subtle">No hay reglas: todas las solicitudes necesitan un solo visto bueno.</p>}
      <ol className="divide-y divide-line text-sm">
        {list.map((r, i) => (
          <li key={r.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5">
            <div className="min-w-[16rem] flex-1">
              <div className="font-medium">
                {i + 1}. {r.name} {!r.isActive && <Badge>Pausada</Badge>}
              </div>
              <div className="text-xs text-ink-muted">
                {r.appliesTo.map((k) => REQUEST_KIND[k]).join(' y ')} · {r.categoryName ?? 'cualquier categoría'}
                {r.minValue !== null ? ` · desde ${fmtCop(r.minValue)}` : ''}
                {r.escalateAfterHours ? ` · escala al dueño a las ${r.escalateAfterHours} h` : ''}
              </div>
              <ol className="mt-1 flex flex-wrap gap-1" aria-label="Niveles">
                {r.steps.map((s, k) => (
                  <li key={k}>
                    <Badge tone="brand">
                      {k + 1}. {label(s)}
                    </Badge>
                  </li>
                ))}
              </ol>
            </div>
            <div className="flex items-center gap-1">
              {i > 0 && (
                <Button variant="ghost" aria-label={`Subir ${r.name}`} onClick={async () => {
                    // Intercambia el orden con la de arriba
                    const prev = list[i - 1];
                    await api(`/approval-rules/${r.id}`, { method: 'PATCH', body: { position: prev.position } });
                    await patch(prev, { position: r.position === prev.position ? r.position + 1 : r.position });
                  }}>
                  <ArrowUp size={16} aria-hidden />
                </Button>
              )}
              <label className="inline-flex items-center gap-1 text-xs">
                <input type="checkbox" checked={r.isActive} onChange={(e) => patch(r, { isActive: e.target.checked })} /> Activa
              </label>
              <Button
                variant="ghost"
                aria-label={`Borrar ${r.name}`}
                onClick={async () => {
                  if (!(await confirmDialog({ title: `¿Borrar la regla «${r.name}»?`, description: 'Las solicitudes en curso siguen con sus niveles; las nuevas ya no la usan.', confirmLabel: 'Borrar', danger: true }))) return;
                  await api(`/approval-rules/${r.id}`, { method: 'DELETE' }).then(rules.reload, (e) => toast((e as Error).message, 'error'));
                }}
              >
                <Trash2 size={16} aria-hidden />
              </Button>
            </div>
          </li>
        ))}
      </ol>
      {form && (
        <form className="mt-3 grid gap-3 rounded-lg bg-surface-muted p-3 sm:grid-cols-2" onSubmit={save}>
          <Field label="Nombre de la regla">
            <input className={inputCls} required minLength={2} maxLength={120} placeholder="Equipos de alto valor" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Categoría">
            <select className={inputCls} value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
              <option value="">Cualquiera</option>
              {cats.data?.items.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Valor del activo desde (opcional)">
            <input className={inputCls} type="number" min={0} value={f.minValue} onChange={(e) => setF({ ...f, minValue: e.target.value })} />
          </Field>
          <Field label="Escalar al dueño si un nivel espera más de (horas, opcional)">
            <input className={inputCls} type="number" min={1} max={720} value={f.escalate} onChange={(e) => setF({ ...f, escalate: e.target.value })} />
          </Field>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 text-sm font-medium">Se aplica a</legend>
            <div className="flex gap-4 text-sm">
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={f.prestamo} onChange={(e) => setF({ ...f, prestamo: e.target.checked })} /> Préstamos
              </label>
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={f.renovacion} onChange={(e) => setF({ ...f, renovacion: e.target.checked })} /> Renovaciones
              </label>
            </div>
          </fieldset>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 text-sm font-medium">Niveles, en orden</legend>
            <ol className="space-y-2">
              {f.steps.map((s, k) => (
                <li key={k} className="flex items-center gap-2">
                  <span className="w-6 text-sm text-ink-muted">{k + 1}.</span>
                  <select
                    className={inputCls}
                    aria-label={`Nivel ${k + 1}`}
                    value={s}
                    onChange={(e) => setF({ ...f, steps: f.steps.map((x, j) => (j === k ? (e.target.value as StepChoice) : x)) })}
                  >
                    <option value="admin">Un administrador</option>
                    <option value="owner">El dueño</option>
                    {team.map((u) => (
                      <option key={u.id} value={`user:${u.id}`}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                  {f.steps.length > 1 && (
                    <Button type="button" variant="ghost" aria-label={`Quitar nivel ${k + 1}`} onClick={() => setF({ ...f, steps: f.steps.filter((_, j) => j !== k) })}>
                      <X size={16} aria-hidden />
                    </Button>
                  )}
                </li>
              ))}
            </ol>
            {f.steps.length < MAX_APPROVAL_STEPS && (
              <Button type="button" variant="ghost" className="mt-1" onClick={() => setF({ ...f, steps: [...f.steps, 'admin'] })}>
                <Plus size={16} aria-hidden /> Agregar nivel
              </Button>
            )}
          </fieldset>
          {error && (
            <div className="sm:col-span-2">
              <Alert>{error}</Alert>
            </div>
          )}
          <div className="flex gap-2 sm:col-span-2">
            <Button disabled={!f.prestamo && !f.renovacion}>Guardar regla</Button>
            <Button type="button" variant="ghost" onClick={() => (setForm(false), setError(null))}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
