# Reglas automáticas

En **Ajustes › Integraciones › Reglas automáticas** (plan con API y webhooks) cada organización arma reglas
«cuando pase X, si el activo cumple Y, hacer Z», sin programar.

- **Cuando**: cualquier evento de dominio (ver [eventos](eventos.md)).
- **Si** (opcional): categoría, sede o valor mínimo del activo del evento.
- **Hacer**: avisar por correo (administradores, quien creó la cuenta o una persona del equipo), abrir una incidencia
  del activo (tipo y gravedad) o dejar una advertencia a la persona. Las acciones solo avisan o crean algo nuevo:
  ninguna borra ni cambia datos existentes.

Cómo corre (`apps/api/src/modules/automation.ts`, trabajo «reglas automáticas», cada minuto):

- Cada regla lee los eventos de su tipo en orden, con su propio cursor (`last_event_id`). Una regla nueva o reactivada
  empieza desde el último evento: no actúa sobre lo que pasó antes o mientras estaba apagada.
- `automation_runs` tiene una fila única por regla y evento: aunque corran varios procesos, nunca actúa dos veces.
  Cada fila dice si la acción se hizo, se omitió (p. ej. ya había una incidencia abierta del mismo tipo para ese
  activo) o falló, y se ve en «Qué hizo».
- No hay bucles: una incidencia no puede abrir otra incidencia y una sanción no genera otra advertencia.
- Hasta 50 reglas por organización. Solo administran el dueño y los administradores.

API: `GET/POST /api/v1/automations`, `PATCH/DELETE /api/v1/automations/:id`, `GET /api/v1/automations/:id/runs`.
Migración: `010_reglas.sql` (aditiva; los pasos para deshacerla están en el archivo).
