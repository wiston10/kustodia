import { useEffect } from 'react';
import { brandShades, type Branding } from '@kustodia/shared';

/** Pinta la app con la marca de la organización; sin marca vuelve a la de Kustodia. */
export function applyBranding(b: Branding | null | undefined) {
  const root = document.documentElement.style;
  const shades = b?.color ? brandShades(b.color) : null;
  for (const k of ['50', '100', '600', '700', '800'] as const) {
    if (shades) root.setProperty(`--color-brand-${k}`, shades[k]);
    else root.removeProperty(`--color-brand-${k}`);
  }
  document.title = b?.name ?? 'Kustodia';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', b?.color ?? '#0f766e');
}

export function useBranding(b: Branding | null | undefined) {
  const { name, color } = b ?? {};
  useEffect(() => {
    applyBranding(b);
    return () => applyBranding(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, color]);
}
