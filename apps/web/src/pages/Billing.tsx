import { useEffect, useState } from 'react';
import { CreditCard } from 'lucide-react';
import { PLAN_LABEL, type BillingProvider, type Organization, type PaidPlan, type Payment, type PlanOffer } from '@kustodia/shared';
import { api, type SessionInfo } from '../lib/api';
import { fmtCop, fmtDate, fmtDay } from '../lib/format';
import { Alert, Button, Card, inputCls, useLoad } from '../ui';

interface Summary {
  org: Organization;
  assetsUsed: number;
  hasCardSubscription: boolean;
  payments: Payment[];
  plans: PlanOffer[];
  providers: BillingProvider[];
  trialDays: number;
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

export function BillingCard({ info, onChange }: { info: SessionInfo; onChange: (s: SessionInfo) => void }) {
  const isOwner = info.user.role === 'owner';
  const { data, error, reload } = useLoad(() => api<Summary>('/billing'));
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
  };

  // Regreso de la pasarela: se confirma el pago y se limpia la dirección
  useEffect(() => {
    const back = paymentReturn(location.search);
    if (!back) return;
    history.replaceState(null, '', '/');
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

  if (error) return <Card><Alert>{error}</Alert></Card>;
  if (!data) return <Card className="text-sm text-slate-500">Cargando plan…</Card>;
  const { org, plans, providers, payments } = data;
  const b = org.billing;

  const pay = (provider: BillingProvider) =>
    run(async () => {
      const { url } = await api<{ url: string }>('/billing/checkout', { body: { plan: chosen, months: provider === 'stripe' ? 1 : months, provider } });
      location.assign(url);
    });
  const trial = (plan: PaidPlan) =>
    run(async () => applied((await api<Summary>('/billing/trial', { body: { plan } })).org, `Prueba de ${PLAN_LABEL[plan]} activada por ${data.trialDays} días.`));
  const changePlan = (plan: PaidPlan) => {
    if (!confirm(`¿Cambiar a ${PLAN_LABEL[plan]}? Se cobra o abona la diferencia en tu tarjeta ahora mismo.`)) return;
    run(async () => applied((await api<Summary>('/billing/change-plan', { body: { plan } })).org, `Ahora tienes el plan ${PLAN_LABEL[plan]}.`));
  };

  return (
    <Card className="space-y-4 text-sm md:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Plan {PLAN_LABEL[org.plan]}</h2>
          <p className="text-slate-600">
            {data.assetsUsed} de {org.assetLimit} activos
            {b.status === 'prueba' && ` · prueba gratis hasta el ${fmtDay(b.until)}`}
            {b.status === 'activa' && ` · ${b.provider === 'stripe' ? 'se renueva' : 'pagado hasta'} el ${fmtDay(b.until)}`}
            {b.status === 'cancelada' && ` · cancelado, activo hasta el ${fmtDay(b.until)}`}
          </p>
        </div>
        {isOwner && data.hasCardSubscription && (
          <Button variant="secondary" disabled={busy} onClick={() => run(async () => location.assign((await api<{ url: string }>('/billing/portal', { body: {} })).url))}>
            <CreditCard size={16} /> Administrar suscripción
          </Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => {
          const current = p.plan === org.plan;
          const paid = p.plan !== 'gratis' ? (p.plan as PaidPlan) : null;
          return (
            <div key={p.plan} className={`flex flex-col rounded-lg border p-3 ${current ? 'border-brand-600 bg-brand-50' : 'border-slate-200'}`}>
              <div className="font-semibold">{p.label}</div>
              <div className="mt-1 text-lg font-bold">{p.priceCop ? fmtCop(p.priceCop) : 'Gratis'}</div>
              <div className="text-xs text-slate-500">{p.priceCop ? 'al mes · ' : ''}hasta {p.assetLimit.toLocaleString('es-CO')} activos</div>
              {isOwner && paid && (
                <div className="mt-3 flex flex-col gap-1">
                  {data.hasCardSubscription ? (
                    !current && <Button variant="secondary" disabled={busy} onClick={() => changePlan(paid)}>Cambiar a {p.label}</Button>
                  ) : (
                    providers.length > 0 && (
                      <Button variant={chosen === paid ? 'primary' : 'secondary'} disabled={busy} onClick={() => setChosen(paid)}>
                        {current && b.status !== 'ninguna' ? (b.status === 'prueba' ? 'Comprar' : 'Renovar') : 'Elegir'}
                      </Button>
                    )
                  )}
                  {org.plan === 'gratis' && !b.trialUsed && paid !== 'empresarial' && (
                    <Button variant="ghost" disabled={busy} onClick={() => trial(paid)}>Probar {data.trialDays} días</Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {chosen && (
        <div className="space-y-3 rounded-lg bg-slate-50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Comprar {PLAN_LABEL[chosen]}</span>
            {providers.some((p) => p !== 'stripe') && (
              <select className={`${inputCls} max-w-60`} aria-label="Meses" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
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
          </div>
          <p className="text-xs text-slate-500">
            {providers.includes('wompi') && 'Con Wompi pagas por adelantado los meses que elijas. '}
            {providers.includes('stripe') && 'Con Stripe la suscripción se cobra cada mes hasta que la canceles.'}
          </p>
        </div>
      )}
      {!providers.length && <p className="text-slate-500">El pago en línea todavía no está configurado. Para ampliar el plan, contacta a ventas.</p>}
      {!isOwner && <p className="text-xs text-slate-500">Solo el dueño puede cambiar el plan.</p>}
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      {payments.length > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">Pagos ({payments.length})</summary>
          <ul className="mt-2 divide-y divide-slate-100">
            {payments.map((p) => (
              <li key={p.id} className="flex justify-between gap-2 py-1.5">
                <span>
                  {PLAN_LABEL[p.plan]} · {p.months} {p.months === 1 ? 'mes' : 'meses'}
                  <span className="block text-xs text-slate-500">{fmtDate(p.paidAt ?? p.createdAt)} · {p.reference}</span>
                </span>
                <span className="text-right">
                  {fmtCop(p.amountCop)}
                  <span className="block text-xs text-slate-500">{PAYMENT_STATUS[p.status]}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
