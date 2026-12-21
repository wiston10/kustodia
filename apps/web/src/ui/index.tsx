import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import type { AssetStatus } from '@kustodia/shared';
import { STATUS_LABEL } from '../lib/format';
import { Badge, type Tone } from './Badge';

export { Badge, type Tone } from './Badge';
export { DataTable, type Column } from './Table';
export { Tabs, tabPanelProps, type TabItem } from './Tabs';
export { DialogHost, confirmDialog, promptDialog, type PromptField } from './Dialog';
export { Toaster, toast } from './Toast';
export { Skeleton, SkeletonRows, EmptyState } from './Feedback';

/** Tarjeta base. Si `className` trae su propio relleno (p-0, p-6…), reemplaza al de por defecto. */
export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-card border border-line bg-surface shadow-card ${/(^|\s)p-\d/.test(className) ? '' : 'p-4'} ${className}`}>{children}</div>
);

export function Button({
  children,
  variant = 'primary',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' }) {
  const styles = {
    primary: 'bg-brand-700 text-white hover:bg-brand-800',
    secondary: 'bg-surface text-ink border border-line-strong hover:bg-surface-muted',
    danger: 'bg-danger-700 text-white hover:bg-danger-600',
    ghost: 'text-ink-muted hover:bg-slate-100',
  }[variant];
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-control px-3 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-subtle">{hint}</span>}
    </label>
  );
}

export { inputCls } from './styles';

const STATUS_TONE: Record<AssetStatus, Tone> = {
  disponible: 'success',
  prestado: 'info',
  mantenimiento: 'warning',
  traslado: 'violet',
  baja: 'neutral',
};

export const StatusBadge = ({ status }: { status: AssetStatus }) => <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'ok' | 'warn' | 'info'; children: ReactNode }) {
  const c = {
    error: 'bg-danger-50 text-danger-700 border-danger-100',
    ok: 'bg-success-50 text-success-700 border-success-100',
    warn: 'bg-warning-50 text-warning-700 border-warning-100',
    info: 'bg-info-50 text-info-700 border-info-100',
  }[kind];
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-control border px-3 py-2 text-sm ${c}`}>
      {children}
    </div>
  );
}

export function QrImage({ text, size = 160 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(text, { width: size * 2, margin: 1, errorCorrectionLevel: 'M' }).then(setSrc);
  }, [text, size]);
  return src ? <img src={src} width={size} height={size} alt={`QR ${text}`} /> : <div style={{ width: size, height: size }} />;
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold tracking-tight text-ink md:text-2xl">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="py-8 text-center text-sm text-ink-subtle">{children}</p>;

/** Carga datos y expone estado de carga, error y recarga. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn()
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1) };
}
export { LockedSection, LockedCard, LockedButton, Gate, explainLocked } from './Locked';
