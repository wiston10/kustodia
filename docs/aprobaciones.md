# Aprobaciones en varios niveles

Una regla de aprobación hace que ciertas solicitudes de préstamo o renovación necesiten varios vistos buenos, en orden.
Es parte de la sección `solicitudes` (desde el plan Básico) y no cambia la matriz comercial. Sin reglas, todo funciona
como antes: un visto bueno de quien administra.

## Reglas

Se configuran en **Ajustes › Organización › Aprobaciones en varios niveles** (dueño y administradores).

- **Cuándo aplica**: categoría (o cualquiera), valor del activo desde cierto monto (o cualquiera) y tipo de solicitud
  (préstamo, renovación o ambos).
- **Niveles** (de 1 a 5), cada uno respondido por: un administrador, el dueño o una persona concreta del equipo (que no
  sea de solo consulta).
- **Escalamiento** (opcional): si un nivel espera más de N horas, se avisa al dueño por correo y la solicitud queda
  marcada como escalada (urgente en el Centro de operaciones).
- Se aplica **la primera regla activa que coincide**, en el orden de la lista (se puede subir una regla o pausarla).

Cada solicitud guarda una copia de sus niveles al crearse: cambiar, pausar o borrar la regla no altera las solicitudes
en curso.

## Cómo se responde

- Cada nivel lo responde quien le toca. **El dueño puede responder cualquier nivel.**
- Aprobar un nivel pasa la solicitud al siguiente; aprobar el último la deja aprobada (con lo de siempre: reserva si
  vino del portal, nueva fecha si es renovación). **Rechazar en cualquier nivel termina la solicitud.**
- A quien le toca un nivel le llega un correo; cada aviso sale una sola vez (tarea periódica `aprobaciones`).
- En **Solicitudes** se ven los niveles (aprobado por quién, cuál espera, cuáles faltan) y el botón aparece solo a quien
  puede responder. Lo mismo en el **Centro de operaciones**.
- Las respuestas automáticas del portal no aplican a solicitudes con niveles: siempre responde una persona.

## Al entregar

Si una regla aplica a un activo, **entregarlo exige una solicitud aprobada en todos sus niveles**, también para quien
administra. Solo el dueño puede entregar sin ella. Si el plan ya no incluye solicitudes, las reglas no se exigen (y se
conservan para cuando vuelva).

## API

`GET/POST /approval-rules`, `PATCH/DELETE /approval-rules/:id` (quien administra). `GET /requests` y las respuestas de
`POST /requests`, `/requests/:id/approve` y `/requests/:id/reject` traen `approval` con los niveles, quién respondió,
si está escalada y si quien pregunta puede responder (`canDecide`). Código: `apps/api/src/modules/approvals.ts`,
`packages/shared/src/approvals.ts`; pruebas: `apps/api/test/approvals.test.ts`.

## Base de datos

Migración `db/migrations/007_aprobaciones.sql`, aditiva: tabla `approval_rules`, tabla `request_approvals` (quién aprobó
o rechazó cada nivel) y columnas nuevas en `requests`, vacías en las solicitudes anteriores. Trae al inicio cómo
deshacerla.
