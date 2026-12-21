import { useEffect, useState, type ReactNode } from 'react';
import { Check, CreditCard, Mail, Minus } from 'lucide-react';
import {
  CORE_SECTIONS,
  FEATURE_DESCRIPTION,
  FEATURE_LABEL,
  limitFor,
  FEATURES,
  OVERRIDE_LABEL,
  PLAN_ENTITLEMENTS,
  PLAN_LABEL,
  type BillingProvider,
  type Organization,
  type OrganizationEntitlements,
  type PaidPlan,
  type Payment,
  type Plan,
  type PlanOffer,
  type SupportLevel,
} from '@kustodia/shared';
import { api, type SessionInfo } from '../lib/api';
import { fmtCop, fmtDate, fmtDay } from '../lib/format';
import { Alert, Badge, Button, Card, DataTable, inputCls, SkeletonRows, useLoad, confirmDialog, type Tone } from '../ui';

interface Summary {
  org: Organization;
  assetsUsed: number;
  hasCardSubscription: boolean;
  payments: Payment[];
  plans: PlanOffer[];
  providers: BillingProvider[];
  trialDays: number;
  salesContact: string | null;
}

const PROVIDER_LABEL: Record<BillingProvider, string> = {
  wompi: 'Pagar con PSE, Nequi o tarjeta (Wompi)',
  stripe: 'Suscribirme con tarjeta (Stripe)',
  simulado: 'Pago simulado (solo pruebas)',
};
const PAYMENT_STATUS = { pendiente: 'Pendiente', aprobado: 'Aprobado', rechazado: 'Rechazado' };

/** Lo que trae la pasarela al volver: /?pago=wompi&id=… o /?pago=stripe&session_id=… */
export function paymentReturn(search: string) {
  const q = new URLSearchParams(search);
  const kind = q.get('pago');
  return kind ? { kind, id: q.get('id') ?? q.get('session_id') } : null;
}

const STATUS: Record<Organization['billing']['status'], { label: string; tone: Tone }> = {
  ninguna: { label: 'Sin pago', tone: 'neutral' },
  prueba: { label: 'Prueba gratis', tone: 'info' },
  activa: { label: 'Activa', tone: 'success' },
  cancelada: { label: 'Cancelada', tone: 'warning' },
};
const SUPPORT_LABEL: Record<SupportLevel, string> = { comunidad: 'Comunidad', correo: 'Correo', prioritario: 'Prioritario', dedicado: 'Dedicado' };
const PAYMENT_TONE: Record<Payment['status'], Tone> = { pendiente: 'warning', aprobado: 'success', rechazado: 'danger' };

/** Plan y facturación: plan actual, uso, comparativa de planes, compra y pagos. */
export function BillingPage({ info, onChange }: { info: SessionInfo; onChange: (s: SessionInfo) => void }) {
  const isOwner = info.user.role === 'owner';
  const { data, error, reload } = useLoad(() => api<Summary>('/billing'));
  const ent = useLoad(() => api<OrganizationEntitlements>('/entitlements'));
  const [months, setMonths] = useState(1);
  const [chosen, setChosen] = useState<PaidPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  const applied = (org: Organization, text: string) => {
    onChange({ ...info, org });
    setChosen(null);
    setMsg({ kind: 'ok', text });
    reload();
    ent.reload();
  };

  // Regreso de la pasarela: se confirma el pago y se deja la dirección de esta página
  useEffect(() => {
    const back = paymentReturn(location.search);
    if (!back) return;
    history.replaceState({ route: { page: 'ajustes', section: 'plan' } }, '', '/ajustes/plan');
    if (back.kind === 'cancelado') return setMsg({ kind: 'info', text: 'No se hizo ningún cobro.' });
    run(async () => {
      if ((back.kind === 'wompi' || back.kind === 'stripe') && back.id) {
        const r = await api<Summary & { status: string }>('/billing/confirm', { body: { provider: back.kind, id: back.id } });
        if (r.status === 'aprobado') applied(r.org, `Pago aprobado. Ya tienes el plan ${PLAN_LABEL[r.org.plan]}.`);
        else if (r.status === 'pendiente') setMsg({ kind: 'info', text: 'Tu pago está en proceso. El plan se activa solo cuando el banco lo apruebe.' });
        else setMsg({ kind: 'error', text: 'El pago fue rechazado. No se hizo ningún cobro; puedes intentar de nuevo.' });
      } else {
        const r = await api<Summary>('/billing');
        applied(r.org, `Tu plan es ${PLAN_LABEL[r.org.plan]}.`);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Card className="p-0"><SkeletonRows rows={4} label="Cargando plan…" /></Card>;
  const { org, plans, providers, payments } = data;
  const b = org.billing;
  const status = STATUS[b.status];

  const pay = (provider: BillingProvider) =>
    run(async () => {
      const { url } = await api<{ url: string }>('/billing/checkout', { body: { plan: chosen, months: provider === 'stripe' ? 1 : months, provider } });
      location.assign(url);
    });
  const trial = (plan: PaidPlan) =>
    run(async () => applied((await api<Summary>('/billing/trial', { body: { plan } })).org, `Prueba de ${PLAN_LABEL[plan]} activada por ${data.trialDays} días.`));
  const changePlan = async (plan: PaidPlan) => {
    if (!(await confirmDialog({ title: `¿Cambiar a ${PLAN_LABEL[plan]}?`, description: 'Se cobra o abona la diferencia en tu tarjeta ahora mismo.', confirmLabel: 'Cambiar de plan' }))) return;
    run(async () => applied((await api<Summary>('/billing/change-plan', { body: { plan } })).org, `Ahora tienes el plan ${PLAN_LABEL[plan]}.`));
  };

  /** Botones de cada plan en la comparativa. */
  const actions = (p: PlanOffer) => {
    const current = p.plan === org.plan;
    const paid = p.plan !== 'gratis' ? (p.plan as PaidPlan) : null;
    if (!isOwner || !paid) return current ? <Badge tone="brand">Tu plan</Badge> : null;
    return (
      <div className="flex flex-col gap-1">
        {current && <Badge tone="brand" className="self-center">Tu plan</Badge>}
        {data.hasCardSubscription
          ? !current && (
              <Button variant="secondary" disabled={busy} onClick={() => changePlan(paid)}>
                Cambiar a {p.label}
              </Button>
            )
          : providers.length > 0 && (
              <Button variant={chosen === paid ? 'primary' : 'secondary'} disabled={busy} onClick={() => setChosen(paid)} aria-pressed={chosen === paid}>
                {current && b.status !== 'ninguna' ? (b.status === 'prueba' ? 'Comprar' : 'Renovar') : 'Elegir'}
              </Button>
            )}
        {org.plan === 'gratis' && !b.trialUsed && paid !== 'empresarial' && (
          <Button variant="ghost" disabled={busy} onClick={() => trial(paid)}>
            Probar {data.trialDays} días
          </Button>
        )}
      </div>
    );
  };

  const e = ent.data;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="space-y-3 lg:col-span-1">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Plan actual</div>
              <div className="text-2xl font-bold">{PLAN_LABEL[org.plan]}</div>
            </div>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
          <p className="text-sm text-ink-muted">
            {b.status === 'prueba' && `Prueba gratis hasta el ${fmtDay(b.until)}.`}
            {b.status === 'activa' && `${b.provider === 'stripe' ? 'Se renueva' : 'Pagado hasta'} el ${fmtDay(b.until)}.`}
            {b.status === 'cancelada' && `Cancelado: activo hasta el ${fmtDay(b.until)}.`}
            {b.status === 'ninguna' && (org.plan === 'gratis' ? 'Plan gratuito, sin fecha de vencimiento.' : 'Plan asignado por Kustodia.')}
          </p>
          <div className="flex flex-wrap gap-2">
            {isOwner && data.hasCardSubscription && (
              <Button variant="secondary" disabled={busy} onClick={() => run(async () => location.assign((await api<{ url: string }>('/billing/portal', { body: {} })).url))}>
                <CreditCard size={16} /> Administrar suscripción
              </Button>
            )}
            {data.salesContact && (
              <a
                href={data.salesContact}
                target={data.salesContact.startsWith('https:') ? '_blank' : undefined}
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-control border border-line-strong px-3 py-2 text-sm font-semibold hover:bg-surface-muted"
              >
                <Mail size={16} /> Contactar ventas
              </a>
            )}
          </div>
          {!isOwner && <p className="text-xs text-ink-subtle">Solo el dueño puede cambiar el plan.</p>}
        </Card>

        <Card className="space-y-3 lg:col-span-2">
          <h2 className="font-semibold">Uso de tu organización</h2>
          {!e ? (
            ent.error ? <Alert>{ent.error}</Alert> : <SkeletonRows rows={2} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Meter label="Activos" used={e.usage.assets} limit={e.entitlements.assetLimit} />
              <Meter label="Usuarios del equipo" used={e.usage.users} limit={e.entitlements.userLimit} />
              <Meter label="Sedes" used={e.usage.sites} limit={e.entitlements.siteLimit} />
              {e.entitlements.enabledFeatures.includes('asistente') && (
                <Meter label="Preguntas al asistente hoy" used={e.usage.assistantQuestionsToday} limit={e.entitlements.usageLimits.assistantQuestionsPerDay} />
              )}
            </div>
          )}
          {e && e.overLimit.length > 0 && (
            <Alert kind={e.overLimit.some((m) => e.usage[m] > (limitFor(e.entitlements, m) ?? Infinity)) ? 'warn' : 'info'}>
              Llegaste al límite de {e.overLimit.map((m) => OVER_LABEL[m]).join(' y ')} de tu plan. Puedes seguir usando lo que tienes; para agregar más, amplía el plan.
            </Alert>
          )}
          {e && e.overrides.length > 0 && (
            <div className="rounded-control bg-surface-muted p-3 text-sm">
              <div className="mb-1 font-medium">Condiciones especiales de tu cuenta</div>
              <ul className="space-y-0.5 text-ink-muted">
                {e.overrides.map((o, i) => (
                  <li key={i}>
                    {OVERRIDE_LABEL[o.kind]}
                    {o.key ? ` (${FEATURE_LABEL[o.key as keyof typeof FEATURE_LABEL] ?? o.key})` : ''}: {o.value === null ? 'sin límite' : typeof o.value === 'boolean' ? (o.value ? 'incluida' : 'no incluida') : o.value.toLocaleString('es-CO')}
                    {o.expiresAt ? ` · hasta el ${fmtDay(o.expiresAt)}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>

      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <Card className="p-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4">
          <h2 className="font-semibold">Compara los planes</h2>
          <span className="text-xs text-ink-subtle">Precios mensuales en pesos colombianos</span>
        </div>
        <div className="overflow-x-auto p-4 pt-3">
          <table className="w-full min-w-[40rem] text-sm">
            <caption className="sr-only">Comparativa de planes</caption>
            <thead>
              <tr>
                <th scope="col" className="w-1/3 pb-3 text-left font-medium text-ink-subtle">
                  <span className="sr-only">Característica</span>
                </th>
                {plans.map((p) => (
                  <th key={p.plan} scope="col" className={`rounded-t-card px-3 pb-3 pt-3 text-center align-bottom ${p.plan === org.plan ? 'bg-brand-50' : ''}`}>
                    <div className="font-semibold">{p.label}</div>
                    <div className="text-lg font-bold">{fmtCop(p.priceCop)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              <CompareRow label="Activos" plans={plans} current={org.plan} cell={(p) => <b>{p.assetLimit.toLocaleString('es-CO')}</b>} />
              <CompareRow label="Usuarios" plans={plans} current={org.plan} cell={(p) => limitCell(PLAN_ENTITLEMENTS[p.plan].userLimit)} />
              <CompareRow label="Sedes" plans={plans} current={org.plan} cell={(p) => limitCell(PLAN_ENTITLEMENTS[p.plan].siteLimit)} />
              <CompareRow
                label="Lo esencial"
                hint={CORE_SECTIONS.join(', ')}
                plans={plans}
                current={org.plan}
                cell={() => <span className="inline-flex items-center gap-1 text-success-700"><Check size={16} aria-hidden /> Incluido</span>}
              />
              {FEATURES.map((f) => (
                <CompareRow
                  key={f}
                  label={FEATURE_LABEL[f]}
                  hint={FEATURE_DESCRIPTION[f]}
                  plans={plans}
                  current={org.plan}
                  cell={(p) =>
                    PLAN_ENTITLEMENTS[p.plan].enabledFeatures.includes(f) ? (
                      <span className="inline-flex items-center gap-1 text-success-700"><Check size={16} aria-hidden /> Incluido</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-ink-subtle"><Minus size={16} aria-hidden /> <span className="sr-only">No incluido</span></span>
                    )
                  }
                />
              ))}
              <CompareRow
                label="Preguntas al asistente por día"
                plans={plans}
                current={org.plan}
                cell={(p) => (PLAN_ENTITLEMENTS[p.plan].enabledFeatures.includes('asistente') ? limitCell(PLAN_ENTITLEMENTS[p.plan].usageLimits.assistantQuestionsPerDay) : <Minus size={16} className="mx-auto text-ink-subtle" aria-label="No incluido" />)}
              />
              <CompareRow label="Soporte" plans={plans} current={org.plan} cell={(p) => SUPPORT_LABEL[PLAN_ENTITLEMENTS[p.plan].supportLevel]} />
              <tr>
                <td />
                {plans.map((p) => (
                  <td key={p.plan} className={`rounded-b-card px-3 py-3 text-center ${p.plan === org.plan ? 'bg-brand-50' : ''}`}>
                    {actions(p)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      {chosen && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Comprar {PLAN_LABEL[chosen]}</span>
            {providers.some((p) => p !== 'stripe') && (
              <select className={`${inputCls} max-w-60`} aria-label="Meses" value={months} onChange={(ev) => setMonths(Number(ev.target.value))}>
                {[1, 3, 6, 12].map((m) => (
                  <option key={m} value={m}>
                    {m} {m === 1 ? 'mes' : 'meses'} · {fmtCop(m * plans.find((p) => p.plan === chosen)!.priceCop)}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {providers.map((p) => (
              <Button key={p} variant={p === 'simulado' ? 'secondary' : 'primary'} disabled={busy} onClick={() => pay(p)}>
                {PROVIDER_LABEL[p]}
              </Button>
            ))}
            <Button variant="ghost" onClick={() => setChosen(null)}>Cancelar</Button>
          </div>
          <p className="text-xs text-ink-subtle">
            {providers.includes('wompi') && 'Con Wompi pagas por adelantado los meses que elijas. '}
            {providers.includes('stripe') && 'Con Stripe la suscripción se cobra cada mes hasta que la canceles.'}
          </p>
        </Card>
      )}
      {!providers.length && (
        <p className="text-sm text-ink-muted">
          El pago en línea todavía no está configurado.{data.salesContact ? ' Para ampliar el plan, usa «Contactar ventas».' : ' Para ampliar el plan, escríbele al equipo de Kustodia.'}
        </p>
      )}

      <Card className="p-0">
        <h2 className="px-4 pt-4 font-semibold">Pagos</h2>
        <DataTable
          caption="Pagos de la organización"
          rows={payments}
          rowKey={(p) => p.id}
          empty={<p className="px-4 py-6 text-sm text-ink-subtle">Todavía no hay pagos.</p>}
          columns={[
            { key: 'fecha', header: 'Fecha', cell: (p) => fmtDate(p.paidAt ?? p.createdAt), sort: (p) => p.paidAt ?? p.createdAt },
            { key: 'plan', header: 'Plan', cell: (p) => `${PLAN_LABEL[p.plan]} · ${p.months} ${p.months === 1 ? 'mes' : 'meses'}` },
            { key: 'ref', header: 'Referencia', cell: (p) => <span className="font-mono text-xs">{p.reference}</span>, hideOnMobile: true },
            { key: 'valor', header: 'Valor', align: 'right', cell: (p) => fmtCop(p.amountCop), sort: (p) => p.amountCop },
            { key: 'estado', header: 'Estado', cell: (p) => <Badge tone={PAYMENT_TONE[p.status]}>{PAYMENT_STATUS[p.status]}</Badge> },
          ]}
        />
      </Card>
    </div>
  );
}

const limitCell = (n: number | null) => (n === null ? <span className="text-ink-muted">Sin límite</span> : <b>{n.toLocaleString('es-CO')}</b>);

function CompareRow({ label, hint, plans, current, cell }: { label: string; hint?: string; plans: PlanOffer[]; current: Plan; cell: (p: PlanOffer) => ReactNode }) {
  return (
    <tr>
      <th scope="row" className="py-2 pr-3 text-left font-normal text-ink">
        {label}
        {hint && <div className="text-xs text-ink-subtle">{hint}</div>}
      </th>
      {plans.map((p) => (
        <td key={p.plan} className={`px-3 py-2 text-center ${p.plan === current ? 'bg-brand-50' : ''}`}>
          {cell(p)}
        </td>
      ))}
    </tr>
  );
}

/** Barra de uso. Sin límite muestra solo el número. */
const OVER_LABEL = { assets: 'activos', users: 'usuarios', sites: 'sedes' } as const;

function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  // Rojo solo si se pasó (por ejemplo tras bajar de plan); lleno o casi lleno en ámbar
  const tone = !limit ? 'bg-brand-600' : used > limit ? 'bg-danger-600' : pct >= 90 ? 'bg-warning-600' : 'bg-brand-600';
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-ink-muted">
          {used.toLocaleString('es-CO')}
          {limit === null ? ' · sin límite' : ` de ${limit.toLocaleString('es-CO')}`}
        </span>
      </div>
      {limit !== null && (
        <div className="mt-1.5 h-2 rounded-full bg-slate-100" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
          <div className={`h-2 rounded-full ${tone}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}
