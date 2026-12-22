# Eventos de dominio

Cada hecho de negocio queda registrado una sola vez como **evento**, en la misma transacción que el cambio: si el
cambio se deshace, el evento tampoco existe. De ese registro salen los **webhooks** y la **consulta de eventos por API**.
Es parte de la sección `api_webhooks` (plan Pro en adelante); la línea de tiempo del activo (`asset_events`) sigue igual.

## Catálogo

`GET /api/v1/events/catalog` devuelve la lista completa con su descripción, entidad y versión. Hoy:

| Entidad | Eventos |
| --- | --- |
| Préstamo | `prestamo.creado`, `prestamo.devuelto`, `prestamo.renovado`, `prestamo.vencido` |
| Reserva | `reserva.creada`, `reserva.cancelada` |
| Solicitud | `solicitud.creada`, `solicitud.nivel_aprobado`, `solicitud.aprobada`, `solicitud.rechazada` |
| Persona | `persona.sancionada` (manual o automática por devolver tarde) |
| Incidencia | `incidencia.abierta`, `incidencia.asignada`, `incidencia.cerrada` |
| Activo | `activo.creado`, `activo.actualizado`, `activo.baja`, `activo.fuera_de_zona`, `activo.en_zona`, `mantenimiento.*`, `traslado.*` |

El catálogo vive en `packages/shared/src/integrations.ts` (`WEBHOOK_EVENTS`); la entidad sale del prefijo
(`eventEntity`). Para agregar un evento: sumarlo ahí y emitirlo con `emitEvent` donde ocurre.

## Forma de un evento

```json
{
  "id": "evt_1532",
  "type": "solicitud.aprobada",
  "version": 1,
  "entity": "solicitud",
  "entityId": "…",
  "assetId": "…",
  "borrowerId": "…",
  "loanId": null,
  "actorName": "Bruno",
  "payload": { "tipo": "Préstamo", "origen": "portal", "desde": "…", "hasta": "…" },
  "occurredAt": "2026-12-22T09:00:00.000Z"
}
```

- `id` crece siempre: sirve de cursor. Los ids nuevos arrancan después de los que ya usaban los webhooks anteriores.
- `version` es la versión de la forma de `payload`. Si un día cambia de forma incompatible, sube el número.
- `assetId` puede venir vacío (por ejemplo, una advertencia manual a una persona).

## Leer eventos por API

Con una llave de permiso **gestión** (o una sesión de administrador):

```bash
# La primera vez: desde el principio
curl -H "Authorization: Bearer $KUSTODIA_API_KEY" "https://tu-dominio/api/v1/events?after=0&limit=500"
# Después: guarda "next" y pide lo que siga
curl -H "Authorization: Bearer $KUSTODIA_API_KEY" "https://tu-dominio/api/v1/events?after=evt_1532"
```

- Con `after` vienen en orden, del más viejo al más nuevo; sin `after`, lo más reciente primero (`before` pagina hacia
  atrás). Filtros: `type`, `entityId`, `limit` (1 a 500, 100 por defecto).
- Si no hay nada nuevo, `next` se queda igual, para volver a preguntar más tarde.
- Cada organización ve solo los suyos.

## Webhooks

Los webhooks reciben el mismo evento (mismo `id`), ahora con `version`, `entidad` y `entidadId` además de los campos de
siempre (`evento`, `fecha`, `datos`). Los campos anteriores no cambiaron. En eventos sin activo, `datos.activo` es `null`.

## Retención y privacidad

- Se guardan **180 días** (la tarea periódica de webhooks borra los más viejos).
- Al **anonimizar** a una persona, sus eventos quedan sin detalle (`payload` vacío).

## En la web

**Ajustes › Integraciones › Eventos**: lo último que pasó, con filtro por tipo y «Ver anteriores».
