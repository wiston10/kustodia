# Incidencias

Un daño, una pérdida, un robo o una falla de un activo se lleva como un caso: tiene gravedad, una persona del equipo a
cargo, una fecha límite, una bitácora y un cierre con resultado. Sección `incidencias`, incluida desde el plan Básico
(junto a Mantenimiento).

## Cómo se abren

- **Al recibir un activo dañado** (estado «Dañado» o con daños marcados): se abre sola, ligada al préstamo y a quien lo
  tenía, con los daños, las notas y las fotos de la devolución. Si además el activo pasó a mantenimiento, queda ligada a
  esa reparación.
- **Al aprobar un reporte de daño del portal**: el reporte se vuelve incidencia con lo que contó la persona y sus fotos.
- **A mano**, desde Incidencias o desde la pestaña Incidencias de la ficha del activo. Si el activo está prestado, queda
  ligada al préstamo y a quien lo tiene.

Cada una recibe un consecutivo por organización (`INC-1`, `INC-2`…).

## Gravedad y fecha límite

| Tipo | Gravedad sugerida |
| --- | --- |
| Pérdida, robo | Alta |
| Daño, falla | Media |
| Otro | Baja |

La fecha límite sale de la gravedad si nadie pone otra: **alta 2 días, media 7, baja 15**. Una incidencia abierta que
pasó su fecha queda **vencida** (en rojo). Las reglas están en `packages/shared/src/incidents.ts`.

## Seguimiento y cierre

- Estados: abierta → en curso → resuelta o descartada. Quien administra puede reabrir una cerrada, con motivo.
- Cambiar gravedad, responsable, estado o fecha deja una línea en la bitácora; las notas del equipo también.
- **Responsable**: solo alguien activo del equipo que pueda operar. Al asignarla, le llega un correo con el enlace.
- **Enviar a mantenimiento** desde la incidencia (si el plan incluye mantenimiento y el activo está disponible): abre la
  reparación ligada a ella y la pasa a «en curso».
- **Cerrar**: resultado (resuelta o descartada), cómo se resolvió y, si alguien tenía el activo, cuánto se le cobró.
- Abrir y cerrar quedan en la línea de tiempo del activo y salen por webhook (`incidencia.abierta`, `incidencia.cerrada`).

Una pérdida o un robo no dan de baja el activo solos: eso se sigue haciendo desde la ficha del activo, que pide motivo.

## Dónde se ven

- **Incidencias** en el menú: abiertas, cerradas o todas; filtro por gravedad, búsqueda (`INC-12`, activo, persona) y
  «solo las mías».
- **Centro de operaciones**: cola «Incidencias abiertas», urgente si hay una vencida o de gravedad alta.
- **Ficha del activo**: pestaña Incidencias.

## Permisos y datos personales

- Consulta ve; operador abre, asigna, anota, envía a mantenimiento y cierra; reabrir es de quien administra.
- Disponible con llaves de API (`/incidents`, en la documentación OpenAPI).
- Habeas Data: la descarga de datos de una persona incluye sus incidencias. Al anonimizarla se quitan el título, la
  descripción, las fotos y las notas del equipo de sus incidencias; el caso queda en el historial del activo.

## API

`GET /incidents`, `GET /incidents/:id` (con bitácora), `GET /incidents/assignees`, `POST /incidents`,
`PATCH /incidents/:id`, `POST /incidents/:id/notes`, `POST /incidents/:id/maintenance`, `POST /incidents/:id/close`,
`POST /incidents/:id/reopen`. Código: `apps/api/src/modules/incidents.ts`; pruebas: `apps/api/test/incidents.test.ts`.

## Base de datos

Migración `db/migrations/006_incidencias.sql`, aditiva: tablas `incidents` e `incident_notes`, y el tipo de aviso
`incidencia`. Trae al inicio cómo deshacerla.
