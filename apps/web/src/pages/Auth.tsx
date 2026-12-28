import { useEffect, useState } from 'react';
import { ArrowLeft, Fingerprint } from 'lucide-react';
import { SECTOR_TEMPLATES, type Branding, type PublicPlans, type Sector } from '@kustodia/shared';
import { API_BASE, api, session, type SessionInfo } from '../lib/api';
import { useBranding } from '../lib/branding';
import { BrandMark } from './Branding';
import { biometricError, DynamicCodeField, startAuthentication, useBiometricsAvailable, useDynamicCode } from '../lib/security';
import { fmtCop } from '../lib/format';
import { Alert, Button, Card, Field, inputCls } from '../ui';

export function AuthPage({ onLogin }: { onLogin: (s: SessionInfo) => void }) {
  const [mode, setMode] = useState<'login' | 'registro'>(location.pathname.startsWith('/registro') ? 'registro' : 'login');
  const [form, setForm] = useState({ email: '', password: '', name: '', organizationName: '', sector: 'educacion' as Sector });
  const [skipped, setSkipped] = useState<string[]>([]); // categorías de la plantilla que no se quieren
  const [trialPlan, setTrialPlan] = useState<'' | 'basico' | 'pro'>(() => {
    // La página principal enlaza cada plan con /registro?plan=pro
    const p = new URLSearchParams(location.search).get('plan');
    return p === 'basico' || p === 'pro' ? p : '';
  });
  const [offer, setOffer] = useState<PublicPlans | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Con dominio propio la entrada sale con la marca de la organización y sin registro
  const [brand, setBrand] = useState<(Branding & { orgName: string | null }) | null>(null);
  useBranding(brand);
  const own = Boolean(brand?.orgName);
  const dynamic = useDynamicCode();
  const biometrics = useBiometricsAvailable();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    api<PublicPlans>('/public/plans').then(setOffer).catch(() => {});
    api<Branding & { orgName: string | null }>('/branding').then(setBrand).catch(() => {});
  }, []);
  const switchMode = (m: 'login' | 'registro') => {
    setMode(m);
    setError(null);
    history.replaceState(null, '', m === 'registro' ? '/registro' : '/entrar');
  };
  const template = SECTOR_TEMPLATES[form.sector].categories.map((c) => c.name);
  const signupOpen = offer?.signupOpen ?? true;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r =
        mode === 'login'
          ? await api('/auth/login', { body: { email: form.email, password: form.password, ...dynamic.fields() } })
          : await api('/auth/register', {
              body: { ...form, categories: template.filter((c) => !skipped.includes(c)), ...(trialPlan ? { trialPlan } : {}) },
            });
      session.set(r.token);
      if (mode === 'registro') history.replaceState(null, '', '/');
      onLogin({ user: r.user, org: r.org });
    } catch (err) {
      setError((err as Error).message);
      if (mode === 'login') dynamic.refresh(); // la clave dinámica es de un solo uso
    } finally {
      setBusy(false);
    }
  }

  async function loginWithBiometrics() {
    setBusy(true);
    setError(null);
    try {
      const { challengeId, options } = await api('/auth/passkeys/login/options', { body: {} });
      const response = await startAuthentication({ optionsJSON: options });
      const r = await api('/auth/passkeys/login/verify', { body: { challengeId, response } });
      session.set(r.token);
      onLogin({ user: r.user, org: r.org });
    } catch (err) {
      setError(biometricError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          {!brand?.logo && !own && <img src="/icon.svg" alt="" className="mx-auto mb-3 h-14 w-14" />}
          <h1 className="text-3xl font-extrabold text-brand-800"><BrandMark branding={brand} fallback={brand?.orgName ?? 'Kustodia'} className="mx-auto" /></h1>
          <p className="text-sm text-slate-600">Préstamo y custodia de activos con QR</p>
        </div>
        <Card>
          {!own && <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-sm font-semibold">
            {(['login', 'registro'] as const).map((m) => (
              <button key={m} type="button" onClick={() => switchMode(m)} className={`rounded-md py-2 ${mode === m ? 'bg-white shadow' : 'text-slate-500'}`}>
                {m === 'login' ? 'Ingresar' : 'Crear organización'}
              </button>
            ))}
          </div>}
          <form onSubmit={submit} className="space-y-3">
            {mode === 'registro' && (
              <>
                <Field label="Nombre de la organización">
                  <input className={inputCls} required value={form.organizationName} onChange={set('organizationName')} />
                </Field>
                <Field label="Sector" hint="Crea las categorías iniciales típicas de tu sector; luego puedes cambiarlas.">
                  <select className={inputCls} value={form.sector} onChange={(e) => (set('sector')(e), setSkipped([]))}>
                    {Object.values(SECTOR_TEMPLATES).map((t) => (
                      <option key={t.sector} value={t.sector}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <fieldset className="text-sm">
                  <legend className="mb-1 font-medium text-slate-700">Plantilla: categorías iniciales</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {template.map((c) => {
                      const on = !skipped.includes(c);
                      return (
                        <label key={c} className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs ${on ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300 text-slate-500'}`}>
                          <input type="checkbox" className="mr-1 align-middle" checked={on} onChange={() => setSkipped(on ? [...skipped, c] : skipped.filter((x) => x !== c))} />
                          {c}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                {offer && (
                  <fieldset className="text-sm">
                    <legend className="mb-1 font-medium text-slate-700">¿Con qué plan empiezas?</legend>
                    <div className="space-y-1.5">
                      {offer.plans.filter((p) => p.plan !== 'empresarial').map((p) => {
                        const value = p.plan === 'gratis' ? '' : (p.plan as 'basico' | 'pro');
                        return (
                          <label key={p.plan} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 ${trialPlan === value ? 'border-brand-600 bg-brand-50' : 'border-slate-200'}`}>
                            <input type="radio" name="plan" checked={trialPlan === value} onChange={() => setTrialPlan(value)} />
                            <span className="flex-1">
                              <b>{p.label}</b> · hasta {p.assetLimit.toLocaleString('es-CO')} activos
                              <span className="block text-xs text-slate-500">
                                {p.priceCop ? `${offer.trialDays} días gratis, luego ${fmtCop(p.priceCop)} al mes si decides comprarlo` : 'Sin costo y sin tarjeta'}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                )}
                <Field label="Tu nombre">
                  <input className={inputCls} required value={form.name} onChange={set('name')} />
                </Field>
              </>
            )}
            <Field label="Correo">
              <input className={inputCls} type="email" autoComplete="email" required value={form.email} onChange={set('email')} />
            </Field>
            <Field label="Contraseña" hint={mode === 'registro' ? 'Mínimo 8 caracteres, con letras y números.' : undefined}>
              <input
                className={inputCls}
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                value={form.password}
                onChange={set('password')}
              />
            </Field>
            {mode === 'login' && <DynamicCodeField state={dynamic} />}
            {error && <Alert>{error}</Alert>}
            {mode === 'registro' && !signupOpen && <Alert kind="info">El registro de nuevas organizaciones está cerrado por ahora.</Alert>}
            <Button className="w-full" disabled={busy || (mode === 'registro' && !signupOpen)}>
              {busy ? 'Un momento…' : mode === 'login' ? 'Ingresar' : 'Crear organización'}
            </Button>
          </form>
          {mode === 'login' && biometrics && !own && (
            <>
              <div className="my-4 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <span className="h-px flex-1 bg-slate-200" /> o con tu llave biométrica <span className="h-px flex-1 bg-slate-200" />
              </div>
              <Button type="button" variant="secondary" className="w-full border-brand-600 bg-brand-50 text-brand-800" disabled={busy} onClick={loginWithBiometrics}>
                <Fingerprint size={18} /> Ingresar con Face ID / huella
              </Button>
            </>
          )}
        </Card>
        {brand && !own && !API_BASE && (
          <a href="/" className="mx-auto mt-4 flex w-fit items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:text-brand-800">
            <ArrowLeft size={16} aria-hidden /> Volver a la página principal
          </a>
        )}
      </div>
    </div>
  );
}
