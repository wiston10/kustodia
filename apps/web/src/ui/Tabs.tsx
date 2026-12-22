import { useEffect, useRef, type KeyboardEvent } from 'react';

export interface TabItem<K extends string> {
  key: K;
  label: string;
  count?: number;
}

/**
 * Pestañas accesibles (patrón tablist de WAI-ARIA): flechas, Inicio y Fin mueven el foco y activan.
 * El contenido lo pinta quien las usa; `idBase` une cada pestaña con su panel.
 */
export function Tabs<K extends string>({
  items,
  value,
  onChange,
  label,
  idBase = 'tabs',
  variant = 'line',
}: {
  items: TabItem<K>[];
  value: K;
  onChange: (k: K) => void;
  label: string;
  idBase?: string;
  variant?: 'line' | 'pill';
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // En el celular las pestañas se deslizan: la activa siempre queda a la vista
  const list = useRef<HTMLDivElement>(null);
  const index = items.findIndex((t) => t.key === value);
  useEffect(() => {
    const box = list.current;
    const tab = refs.current[index];
    if (box && tab && box.scrollWidth > box.clientWidth) box.scrollLeft = tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2;
  }, [index]);
  const move = (e: KeyboardEvent, i: number) => {
    const last = items.length - 1;
    const next = e.key === 'ArrowRight' ? (i === last ? 0 : i + 1) : e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (next < 0) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(items[next].key);
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      className={variant === 'line' ? 'relative mb-4 flex gap-1 overflow-x-auto border-b border-line' : 'mb-4 flex flex-wrap gap-2'}
    >
      {items.map((t, i) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            id={`${idBase}-tab-${t.key}`}
            aria-selected={active}
            aria-controls={`${idBase}-panel`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.key)}
            onKeyDown={(e) => move(e, i)}
            className={
              variant === 'line'
                ? `-mb-px flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition ${
                    active ? 'border-brand-700 text-brand-800' : 'border-transparent text-ink-muted hover:border-line-strong hover:text-ink'
                  }`
                : `flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium transition ${
                    active ? 'bg-brand-700 text-white' : 'border border-line bg-surface text-ink-muted hover:text-ink'
                  }`
            }
          >
            {t.label}
            {t.count ? (
              <span className={`rounded-full px-1.5 text-[11px] font-bold ${active && variant === 'pill' ? 'bg-white/20' : 'bg-slate-100 text-ink-muted'}`}>{t.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Panel que acompaña a <Tabs>. */
export const tabPanelProps = (idBase: string, active: string) => ({
  role: 'tabpanel' as const,
  id: `${idBase}-panel`,
  'aria-labelledby': `${idBase}-tab-${active}`,
  tabIndex: 0,
});
