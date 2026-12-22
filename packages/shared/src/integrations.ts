import type { AssetEventType } from './types';

export type ApiScope = 'lectura' | 'operacion' | 'gestion';
export const SCOPE_LABEL: Record<ApiScope, string> = {
  lectura: 'Solo lectura',
  operacion: 'Operación: prestar, recibir, reservar y trasladar',
  gestion: 'Gestión: además crea y cambia activos y personas',
};

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scope: ApiScope;
  createdAt: string;
  createdByName: string | null;
  lastUsedAt: string | null;
}

export const WEBHOOK_EVENTS = {
  'prestamo.creado': 'Se prestó un activo',
  'prestamo.devuelto': 'Se devolvió un activo',
  'prestamo.renovado': 'Se corrió la fecha de devolución',
  'prestamo.vencido': 'Un préstamo se venció',
  'reserva.creada': 'Se creó una reserva',
  'activo.creado': 'Se registró un activo',
  'activo.actualizado': 'Cambió un activo',
  'activo.baja': 'Se dio de baja un activo',
  'mantenimiento.iniciado': 'Entró a mantenimiento',
  'mantenimiento.terminado': 'Salió de mantenimiento',
  'traslado.despachado': 'Salió a otra sede',
  'traslado.recibido': 'Llegó a una sede',
  'activo.fuera_de_zona': 'Un activo salió de las zonas permitidas',
  'activo.en_zona': 'Un activo volvió a una zona permitida',
  'incidencia.abierta': 'Se abrió una incidencia (daño, pérdida, robo o falla)',
  'incidencia.cerrada': 'Se cerró una incidencia',
  'incidencia.asignada': 'Alguien quedó a cargo de una incidencia',
  'solicitud.creada': 'Alguien pidió un activo o una renovación',
  'solicitud.nivel_aprobado': 'Se aprobó un nivel de una solicitud con varios niveles',
  'solicitud.aprobada': 'Se aprobó una solicitud',
  'solicitud.rechazada': 'Se rechazó una solicitud',
  'reserva.cancelada': 'Se canceló una reserva',
  'persona.sancionada': 'Una persona recibió una sanción (bloqueo por devolver tarde o decisión del equipo)',
} as const;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;

/** Versión de la forma de los datos de cada evento. Sube si un evento cambia de forma; los anteriores no cambian. */
export const EVENT_VERSION = 1;

/** Entidad principal de cada evento: lo que va en `entidad` y `entidadId`. */
export type EventEntity = 'activo' | 'prestamo' | 'solicitud' | 'reserva' | 'persona' | 'incidencia';
export const eventEntity = (e: WebhookEvent): EventEntity => {
  const p = e.split('.')[0];
  return (p === 'mantenimiento' || p === 'traslado' ? 'activo' : p) as EventEntity;
};

/** Un evento de dominio, como lo entrega `GET /events` y el webhook. */
export interface DomainEvent {
  id: string;
  type: WebhookEvent;
  version: number;
  entity: EventEntity;
  entityId: string;
  assetId: string | null;
  borrowerId: string | null;
  loanId: string | null;
  actorName: string | null;
  payload: Record<string, unknown>;
  occurredAt: string;
}

export const EVENT_NAME: Record<AssetEventType, WebhookEvent> = {
  PRESTADO: 'prestamo.creado',
  DEVUELTO: 'prestamo.devuelto',
  RENOVADO: 'prestamo.renovado',
  RESERVADO: 'reserva.creada',
  CREADO: 'activo.creado',
  ACTUALIZADO: 'activo.actualizado',
  DADO_DE_BAJA: 'activo.baja',
  MANTENIMIENTO_INICIO: 'mantenimiento.iniciado',
  MANTENIMIENTO_FIN: 'mantenimiento.terminado',
  TRASLADO_SALIDA: 'traslado.despachado',
  TRASLADO_LLEGADA: 'traslado.recibido',
  SALIO_DE_ZONA: 'activo.fuera_de_zona',
  VOLVIO_A_ZONA: 'activo.en_zona',
  INCIDENCIA_ABIERTA: 'incidencia.abierta',
  INCIDENCIA_CERRADA: 'incidencia.cerrada',
};

export interface WebhookEndpoint {
  id: string;
  url: string;
  events: WebhookEvent[];
  isActive: boolean;
  createdAt: string;
}

export interface WebhookDelivery {
  id: string;
  event: string;
  status: 'pendiente' | 'entregado' | 'fallido';
  attempts: number;
  responseStatus: number | null;
  error: string | null;
  createdAt: string;
  nextAt: string | null;
}
