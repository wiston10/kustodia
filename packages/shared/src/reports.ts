export type RetireKind = 'perdida' | 'robo' | 'dano' | 'obsoleto' | 'otro';
export const RETIRE_LABEL: Record<RetireKind, string> = {
  perdida: 'Se perdió',
  robo: 'Robo',
  dano: 'Daño sin arreglo',
  obsoleto: 'Obsoleto o vendido',
  otro: 'Otro motivo',
};
/** Bajas que cuentan como pérdida para la organización. */
export const LOSS_KINDS: RetireKind[] = ['perdida', 'robo', 'dano'];

export interface Metrics {
  from: string;
  to: string;
  bucket: 'day' | 'week' | 'month';
  totals: { loans: number; late: number; avgHours: number | null; maintenanceCost: number; losses: number; lossValue: number };
  periods: Array<{ start: string; loans: number; late: number }>;
  topAssets: Array<{ id: string; code: string; name: string; loans: number; hours: number }>;
  categories: Array<{ name: string; loans: number; late: number }>;
  sites: Array<{ id: string; name: string; assets: number; loans: number; late: number }>;
  losses: Array<{ id: string; code: string; name: string; kind: RetireKind; value: number | null; at: string }>;
}

export const REPORT_TYPES = ['inventario', 'prestamos', 'vencidos', 'mantenimiento', 'sedes', 'auditoria'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const REPORT_LABEL: Record<ReportType, string> = {
  inventario: 'Inventario',
  prestamos: 'Préstamos',
  vencidos: 'Vencidos hoy',
  mantenimiento: 'Mantenimiento',
  sedes: 'Comparación entre sedes',
  auditoria: 'Auditoría',
};

export interface AuditEntry {
  id: string;
  actorKind: 'usuario' | 'plataforma' | 'api' | 'portal' | 'kiosco';
  actorName: string;
  action: string;
  label: string;
  entityId: string | null;
  data: Record<string, unknown>;
  ip: string | null;
  at: string;
}

const AUDIT_LABEL: Record<string, string> = {
  'POST /auth/register': 'Creó la organización',
  'POST /auth/login': 'Inició sesión',
  'POST /auth/passkeys/login/verify': 'Inició sesión con biometría',
  'POST /auth/passkeys/register/verify': 'Vinculó un dispositivo con biometría',
  'DELETE /auth/passkeys/:id': 'Quitó un dispositivo con biometría',
  'PATCH /organization': 'Cambió datos o reglas de la organización',
  'POST /users': 'Agregó a alguien al equipo',
  'PATCH /users/:id': 'Cambió a alguien del equipo',
  'POST /categories': 'Creó una categoría',
  'PATCH /categories/:id': 'Cambió una categoría',
  'POST /sites': 'Creó una sede',
  'PATCH /sites/:id': 'Cambió una sede',
  'POST /transfers': 'Despachó un traslado',
  'POST /transfers/:id/receive': 'Recibió un traslado',
  'POST /transfers/:id/cancel': 'Canceló un traslado',
  'POST /assets': 'Registró un activo',
  'PATCH /assets/:id': 'Cambió un activo',
  'POST /assets/import': 'Importó activos',
  'POST /assets/:id/retire': 'Dio de baja un activo',
  'POST /assets/:id/maintenance': 'Envió un activo a mantenimiento',
  'POST /maintenance/:id/close': 'Terminó un mantenimiento',
  'POST /borrowers': 'Registró una persona',
  'PATCH /borrowers/:id': 'Cambió una persona',
  'POST /borrowers/import': 'Importó personas',
  'POST /sanctions': 'Sancionó a una persona',
  'POST /sanctions/:id/lift': 'Levantó una sanción',
  'POST /loans/checkout': 'Prestó un activo',
  'POST /loans/return': 'Recibió una devolución',
  'POST /loans/sync': 'Sincronizó operaciones sin conexión',
  'POST /loans/:id/renew': 'Renovó un préstamo',
  'POST /requests': 'Pidió una aprobación',
  'POST /requests/:id/approve': 'Aprobó una solicitud',
  'POST /requests/:id/reject': 'Rechazó una solicitud',
  'PATCH /portal/settings': 'Cambió el portal del prestatario',
  'POST /portal/requests': 'Pidió un activo',
  'POST /portal/requests/:id/cancel': 'Canceló su solicitud',
  'POST /portal/loans/:id/renew': 'Pidió renovar un préstamo',
  'POST /portal/loans/:id/damage': 'Reportó un daño',
  'POST /borrowers/:id/portal-link': 'Generó un acceso al portal',
  'POST /borrowers/:id/portal-logout': 'Cerró las sesiones del portal de una persona',
  'POST /kiosks': 'Creó un kiosco',
  'DELETE /kiosks/:id': 'Desactivó un kiosco',
  'POST /kiosk/checkout': 'Entregó un activo en autoservicio',
  'POST /kiosk/return': 'Recibió un activo en autoservicio',
  'POST /kiosk/requests': 'Pidió una aprobación desde el kiosco',
  'PATCH /location/settings': 'Cambió los ajustes de ubicación',
  'POST /zones': 'Creó una zona',
  'DELETE /zones/:id': 'Borró una zona',
  'POST /trackers': 'Puso un rastreador a un activo',
  'DELETE /trackers/:id': 'Quitó un rastreador',
  'POST /trackers/:id/simulate': 'Movió un rastreador simulado',
  'POST /lockers': 'Creó un locker',
  'DELETE /lockers/:id': 'Borró un locker',
  'PATCH /lockers/doors/:id': 'Cambió el activo de una puerta',
  'POST /lockers/doors/:id/open': 'Abrió una puerta de locker',
  'POST /kiosk/open': 'Volvió a abrir una puerta en el kiosco',
  'PATCH /branding': 'Cambió la marca',
  'PATCH /privacy': 'Cambió los ajustes de datos personales',
  'POST /privacy/policy': 'Publicó la política de datos',
  'POST /privacy/requests/:id/close': 'Respondió una solicitud de datos',
  'POST /borrowers/:id/consents': 'Registró la autorización de datos de una persona',
  'POST /borrowers/:id/consents/revoke': 'Retiró la autorización de datos de una persona',
  'POST /borrowers/:id/anonymize': 'Anonimizó a una persona',
  'POST /portal/consent': 'Autorizó el uso de sus datos',
  'POST /portal/privacy-requests': 'Hizo una solicitud sobre sus datos',
  'PATCH /assistant': 'Encendió o apagó el asistente con IA',
  'POST /reservations': 'Creó una reserva',
  'POST /reservations/:id/cancel': 'Canceló una reserva',
  'PATCH /notifications/settings': 'Cambió los avisos',
  'POST /notifications/test': 'Envió un aviso de prueba',
  'POST /billing/trial': 'Empezó la prueba gratis',
  'POST /billing/checkout': 'Inició un pago',
  'POST /billing/confirm': 'Confirmó un pago',
  'POST /billing/change-plan': 'Cambió de plan',
  'POST /billing/portal': 'Abrió el portal de pagos',
  'POST /api-keys': 'Creó una llave de API',
  'DELETE /api-keys/:id': 'Revocó una llave de API',
  'POST /webhooks': 'Creó un webhook',
  'PATCH /webhooks/:id': 'Cambió un webhook',
  'DELETE /webhooks/:id': 'Borró un webhook',
  'POST /webhooks/:id/test': 'Probó un webhook',
  'PATCH /platform/organizations/:id': 'Kustodia cambió la organización',
};
export const auditLabel = (action: string) => AUDIT_LABEL[action] ?? action;
