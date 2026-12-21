export interface Branding {
  /** Nombre que se muestra en lugar de Kustodia. */
  name: string | null;
  /** Color principal, #rrggbb. */
  color: string | null;
  /** Imagen PNG, JPG o WebP como data URL. */
  logo: string | null;
}
export const resolveBranding = (b: Partial<Branding> | null | undefined): Branding => ({ name: null, color: null, logo: null, ...(b ?? {}) });

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);

/** Contraste con el blanco según WCAG (1 a 21). */
export function contrastOnWhite(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
/** El color va debajo de texto blanco y como texto sobre blanco: debe leerse. */
export function colorProblem(hex: string): string | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return 'El color debe tener la forma #0f766e.';
  return contrastOnWhite(hex) < 4.5 ? 'Ese color es muy claro: el texto no se leería. Elige uno más oscuro.' : null;
}
export const BRAND_SHADES = ['50', '100', '600', '700', '800', '900', '950'] as const;
export type BrandShade = (typeof BRAND_SHADES)[number];

/** Tonos de la interfaz a partir del color principal. 900 y 950 son el fondo oscuro del menú lateral. */
export function brandShades(hex: string): Record<BrandShade, string> {
  const c = rgb(hex);
  const white = [255, 255, 255];
  const black = [0, 0, 0];
  return {
    '50': toHex(mix(c, white, 0.94)),
    '100': toHex(mix(c, white, 0.85)),
    '600': toHex(mix(c, white, 0.12)),
    '700': hex.toLowerCase(),
    '800': toHex(mix(c, black, 0.2)),
    '900': toHex(mix(c, black, 0.45)),
    '950': toHex(mix(c, black, 0.65)),
  };
}
