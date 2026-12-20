import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { Asset, Borrower } from '@kustodia/shared';
import { api, qs } from '../lib/api';
import { inputCls } from '../ui';

interface Option {
  id: string;
  title: string;
  detail: string;
}

/** Buscador con lista: escribe, elige uno. */
function SearchPick({ label, value, onPick, search }: { label: string; value: Option | null; onPick: (o: Option | null) => void; search: (q: string) => Promise<Option[]> }) {
  const [q, setQ] = useState('');
  const [options, setOptions] = useState<Option[] | null>(null);
  useEffect(() => {
    if (!q.trim()) return setOptions(null);
    let alive = true;
    const t = setTimeout(() => search(q).then((o) => alive && setOptions(o)).catch(() => alive && setOptions([])), 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-brand-600 bg-brand-50 px-3 py-2 text-sm">
        <span>
          {value.title} <span className="text-xs text-slate-500">{value.detail}</span>
        </span>
        <button type="button" aria-label={`Cambiar ${label}`} onClick={() => (onPick(null), setQ(''))}>
          <X size={16} />
        </button>
      </div>
    );
  }
  return (
    <div className="relative">
      <input className={inputCls} aria-label={label} placeholder="Busca por nombre o código" value={q} onChange={(e) => setQ(e.target.value)} />
      {options && (
        <ul className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {options.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Sin resultados.</li>}
          {options.map((o) => (
            <li key={o.id}>
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => (onPick(o), setOptions(null))}>
                {o.title} <span className="text-xs text-slate-500">{o.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export type Picked = Option;

export const assetOption = (a: Pick<Asset, 'id' | 'name' | 'code'>): Option => ({ id: a.id, title: a.name, detail: a.code });

export const AssetPick = (p: { value: Option | null; onPick: (o: Option | null) => void; filter?: Record<string, string> }) => (
  <SearchPick
    label="Activo" value={p.value} onPick={p.onPick}
    search={async (search) => (await api<{ items: Asset[] }>(`/assets${qs({ search, pageSize: 20, ...p.filter })}`)).items.map(assetOption)}
  />
);

export const BorrowerPick = (p: { value: Option | null; onPick: (o: Option | null) => void }) => (
  <SearchPick
    label="Persona" value={p.value} onPick={p.onPick}
    search={async (search) =>
      (await api<{ items: Borrower[] }>(`/borrowers${qs({ search, pageSize: 20 })}`)).items.filter((b) => b.isActive).map((b) => ({ id: b.id, title: b.fullName, detail: b.code }))
    }
  />
);
