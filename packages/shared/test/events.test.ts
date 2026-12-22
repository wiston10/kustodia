import { describe, expect, it } from 'vitest';
import { EVENT_NAME, eventEntity, WEBHOOK_EVENTS, type WebhookEvent } from '../src';

describe('catálogo de eventos', () => {
  it('cada evento pertenece a una entidad conocida', () => {
    const entities = new Set(['activo', 'prestamo', 'solicitud', 'reserva', 'persona', 'incidencia']);
    for (const e of Object.keys(WEBHOOK_EVENTS) as WebhookEvent[]) expect(entities.has(eventEntity(e))).toBe(true);
  });
  it('mantenimiento y traslados son del activo', () => {
    expect(eventEntity('mantenimiento.iniciado')).toBe('activo');
    expect(eventEntity('traslado.recibido')).toBe('activo');
    expect(eventEntity('solicitud.nivel_aprobado')).toBe('solicitud');
  });
  it('todo lo del historial del activo tiene su evento en el catálogo', () => {
    for (const e of Object.values(EVENT_NAME)) expect(WEBHOOK_EVENTS[e]).toBeTruthy();
  });
});
