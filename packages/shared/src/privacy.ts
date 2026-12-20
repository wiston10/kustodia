export interface PrivacySettings {
  contactName: string;
  contactEmail: string;
  contactAddress: string;
  contactPhone: string;
  /** Versión publicada; 0 si no hay política. */
  version: number;
  publishedAt: string | null;
  /** Las autorizaciones de versiones anteriores a esta ya no bastan. */
  minVersion: number;
  /** No prestar a quien no haya autorizado. */
  requireConsent: boolean;
  /** Días tras la devolución para borrar firmas y fotos de personas; null las conserva. */
  imageRetentionDays: number | null;
}
export const resolvePrivacy = (p: Partial<PrivacySettings> | null | undefined): PrivacySettings => ({
  contactName: '', contactEmail: '', contactAddress: '', contactPhone: '', version: 0, publishedAt: null, minVersion: 1, requireConsent: false, imageRetentionDays: null, ...(p ?? {}),
});

export type PrivacyRequestKind = 'consulta' | 'correccion' | 'supresion' | 'revocacion';
export const PRIVACY_KIND: Record<PrivacyRequestKind, string> = {
  consulta: 'Conocer mis datos',
  correccion: 'Corregir un dato',
  supresion: 'Borrar mis datos',
  revocacion: 'Retirar mi autorización',
};
/** Días hábiles para responder: consultas, art. 14; reclamos, art. 15 de la Ley 1581 de 2012. */
export const PRIVACY_DAYS: Record<PrivacyRequestKind, number> = { consulta: 10, correccion: 15, supresion: 15, revocacion: 15 };

export interface PrivacyRequest {
  id: string;
  borrowerId: string;
  borrowerName: string;
  kind: PrivacyRequestKind;
  detail: string | null;
  /** AAAA-MM-DD */
  dueOn: string;
  overdue: boolean;
  response: string | null;
  createdAt: string;
  closedAt: string | null;
}
export interface Consent {
  policyVersion: number;
  source: 'portal' | 'mostrador';
  guardianName: string | null;
  at: string;
  revokedAt: string | null;
  /** Vigente y de una versión que todavía basta. */
  valid: boolean;
}
export interface PrivacyCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
}

/**
 * Suma días hábiles a una fecha AAAA-MM-DD. Solo salta fines de semana, no festivos: la fecha que resulta
 * nunca es posterior al límite legal.
 */
export function addBusinessDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  while (n > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() % 6) n--;
  }
  return d.toISOString().slice(0, 10);
}

/** Borrador con el contenido mínimo del art. 2.2.2.25.3.1 del Decreto 1074 de 2015. La organización lo revisa y ajusta. */
export function policyTemplate(o: { orgName: string; contactName: string; contactEmail: string; contactAddress: string; contactPhone: string; location: boolean; imageRetentionDays: number | null; date: string }): string {
  const v = (s: string, what: string) => s || `[${what}]`;
  return `POLÍTICA DE TRATAMIENTO DE DATOS PERSONALES

1. Responsable
${o.orgName}. Dirección: ${v(o.contactAddress, 'dirección')}. Correo: ${v(o.contactEmail, 'correo')}. Teléfono: ${v(o.contactPhone, 'teléfono')}.

2. Qué datos usamos y para qué
Usamos tu nombre, documento o código, grupo o área, correo, teléfono y el historial de lo que pides prestado. También podemos guardar tu firma y una foto tuya al entregarte un activo.
Los usamos para prestar y recuperar activos, avisarte de vencimientos, responder tus solicitudes, aplicar las reglas de préstamo y llevar el inventario.${o.location ? '\nAlgunos activos tienen rastreador. Mientras los tengas, su ubicación puede mostrar dónde estás. La usamos solo para cuidar y recuperar el activo.' : ''}

3. Datos sensibles y de menores de edad
Las respuestas sobre datos sensibles y sobre datos de niñas, niños y adolescentes son opcionales. Si una foto o una firma se usara para reconocerte de forma automática sería un dato biométrico; no las usamos así. Por los menores de edad autoriza su representante legal, después de escuchar su opinión.

4. Quién más los ve
El personal autorizado de ${o.orgName} y los proveedores de tecnología que prestan el servicio por encargo nuestro, que pueden guardar los datos en servidores dentro o fuera de Colombia.

5. Tus derechos
Puedes conocer, actualizar y corregir tus datos; pedir prueba de tu autorización; saber cómo los hemos usado; retirar tu autorización o pedir que los borremos cuando no haya un deber legal o contractual de conservarlos; consultarlos gratis; y presentar quejas ante la Superintendencia de Industria y Comercio.

6. Cómo ejercerlos
Escribe a ${v(o.contactEmail, 'correo')} o usa el portal de préstamos, en la sección "Tus datos". Te atiende ${v(o.contactName, 'área o persona encargada')}. Respondemos las consultas en máximo 10 días hábiles y los reclamos en máximo 15 días hábiles. Si necesitamos más tiempo te lo diremos antes: hasta 5 días hábiles más para consultas y hasta 8 para reclamos.

7. Cuánto tiempo los guardamos
Mientras tengas relación con ${o.orgName} y el tiempo que exija la ley.${o.imageRetentionDays ? ` Las firmas y las fotos de personas se borran ${o.imageRetentionDays} días después de la devolución.` : ''}

8. Vigencia
Esta política rige desde el ${o.date}. Si cambia de forma importante te avisaremos antes.`;
}
