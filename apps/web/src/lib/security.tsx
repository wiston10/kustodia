import { API_BASE } from './api';
import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { inputCls } from '../ui';

interface Challenge {
  required: boolean;
  id?: string;
  code?: string;
  expiresInSeconds?: number;
}

/**
 * Clave dinámica del login: 4 dígitos emitidos por la API que cambian cada 45 s y son de un solo uso.
 * `fields()` devuelve lo que hay que mandar junto al correo y la clave.
 */
export function useDynamicCode() {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [value, setValue] = useState('');
  const [left, setLeft] = useState(0);

  const refresh = useCallback(async () => {
    setValue('');
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/dynamic-code`, { method: 'POST' });
      const c: Challenge = await res.json();
      setChallenge(c);
      setLeft(c.expiresInSeconds ?? 0);
    } catch {
      setChallenge(null);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!challenge?.required) return;
    const t = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [challenge]);

  useEffect(() => {
    // Se renueva un segundo antes de vencer para no enviar una clave vencida
    if (challenge?.required && left <= 1) refresh();
  }, [left, challenge, refresh]);

  const fields = () => (challenge?.required ? { dynamicCodeId: challenge.id, dynamicCode: value } : {});
  return { challenge, value, setValue, left, refresh, fields };
}

export function DynamicCodeField({ state }: { state: ReturnType<typeof useDynamicCode> }) {
  const { challenge, value, setValue, left } = state;
  if (!challenge?.required) return null;
  const total = challenge.expiresInSeconds ?? 45;
  const pct = Math.max(0, Math.min(1, left / total));
  const r = 14;
  const circ = 2 * Math.PI * r;
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
          <ShieldCheck size={15} className="text-brand-700" /> Clave dinámica
        </span>
        <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-white py-0.5 pl-0.5 pr-2.5 text-xs text-slate-600">
          <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden>
            <circle cx="17" cy="17" r={r} fill="none" stroke="#e2e8f0" strokeWidth="3" />
            <circle
              cx="17" cy="17" r={r} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"
              className="text-brand-600 transition-all duration-1000"
              strokeDasharray={circ} strokeDashoffset={circ * (1 - pct)} transform="rotate(-90 17 17)"
            />
            <text x="17" y="21" textAnchor="middle" className="fill-slate-700 text-[10px] font-bold">{Math.max(0, left)}s</text>
          </svg>
          Cambio automático
        </span>
      </div>
      <div className="flex gap-2">
        <div
          className="flex min-w-28 select-none items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 font-mono text-2xl font-bold tracking-[0.35em] text-emerald-400"
          aria-label={`Clave dinámica ${challenge.code?.split('').join(' ')}`}
        >
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
          {challenge.code}
        </div>
        <input
          className={`${inputCls} text-center font-mono text-lg tracking-[0.3em] placeholder:font-sans placeholder:text-sm placeholder:tracking-normal`}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{4}"
          maxLength={4}
          required
          placeholder="Digita los 4 números"
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
        />
      </div>
    </div>
  );
}

/** ¿Este dispositivo tiene Face ID, Touch ID, huella o Windows Hello disponible para la web? */
export function useBiometricsAvailable() {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!browserSupportsWebAuthn()) return;
    platformAuthenticatorIsAvailable().then(setOk).catch(() => setOk(false));
  }, []);
  return ok;
}

export { startAuthentication, startRegistration };

/** Nombre corto del dispositivo para listar las llaves vinculadas. */
export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Este dispositivo';
}

/** Traduce los errores del navegador al cancelar o rechazar la biometría. */
export function biometricError(e: unknown) {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError') return 'Se canceló la verificación con Face ID / huella.';
  if (name === 'InvalidStateError') return 'Este dispositivo ya está vinculado a tu cuenta.';
  return (e as Error)?.message || 'No se pudo usar Face ID / huella.';
}
