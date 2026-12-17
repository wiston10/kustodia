import { useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { SECTOR_TEMPLATES, type Sector } from '@kustodia/shared';
import { api, session, type SessionInfo } from '../lib/api';
import { biometricError, DynamicCodeField, startAuthentication, useBiometricsAvailable, useDynamicCode } from '../lib/security';
import { Alert, Button, Card, Field, inputCls } from '../ui';

export function AuthPage({ onLogin }: { onLogin: (s: SessionInfo) => void }) {
  const [mode, setMode] = useState<'login' | 'registro'>('login');
  const [form, setForm] = useState({ email: '', password: '', name: '', organizationName: '', sector: 'educacion' as Sector });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dynamic = useDynamicCode();
  const biometrics = useBiometricsAvailable();
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r =
        mode === 'login'
          ? await api('/auth/login', { body: { email: form.email, password: form.password, ...dynamic.fields() } })
          : await api('/auth/register', { body: form });
      session.set(r.token);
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
          <img src="/icon.svg" alt="" className="mx-auto mb-3 h-14 w-14" />
          <h1 className="text-3xl font-extrabold text-brand-800">Kustodia</h1>
          <p className="text-sm text-slate-600">Préstamo y custodia de activos con QR</p>
        </div>
        <Card>
          <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-sm font-semibold">
            {(['login', 'registro'] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={`rounded-md py-1.5 ${mode === m ? 'bg-white shadow' : 'text-slate-500'}`}>
                {m === 'login' ? 'Ingresar' : 'Crear organización'}
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="space-y-3">
            {mode === 'registro' && (
              <>
                <Field label="Nombre de la organización">
                  <input className={inputCls} required value={form.organizationName} onChange={set('organizationName')} />
                </Field>
                <Field label="Sector" hint="Crea las categorías iniciales típicas de tu sector; luego puedes cambiarlas.">
                  <select className={inputCls} value={form.sector} onChange={set('sector')}>
                    {Object.values(SECTOR_TEMPLATES).map((t) => (
                      <option key={t.sector} value={t.sector}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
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
            <Button className="w-full" disabled={busy}>
              {busy ? 'Un momento…' : mode === 'login' ? 'Ingresar' : 'Crear y empezar gratis'}
            </Button>
          </form>
          {mode === 'login' && biometrics && (
            <>
              <div className="my-4 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <span className="h-px flex-1 bg-slate-200" /> o con tu llave biométrica <span className="h-px flex-1 bg-slate-200" />
              </div>
              <Button type="button" variant="secondary" className="w-full border-brand-600 bg-brand-50 text-brand-800" disabled={busy} onClick={loginWithBiometrics}>
                <Fingerprint size={18} /> Ingresar con Face ID / huella
              </Button>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
