# Arquitectura de Kustodia

Kustodia es un monolito modular: una API (Fastify) y una web (React) en el mismo repositorio, con una base MariaDB/MySQL.
No hay microservicios; cada dominio es un módulo dentro de la API.

## Piezas

| Pieza | Dónde | Notas |
| --- | --- | --- |
| API REST | `apps/api/src/app.ts`, módulos en `apps/api/src/modules/` | Todo bajo `/api/v1`. OpenAPI en `/api/v1/openapi.json`. |
| Base de datos | `db/migrations/*.sql`, migrador en `apps/api/src/db/migrate.ts` | MariaDB 10.11. Migraciones solo hacia adelante y aditivas; cada archivo dice cómo deshacerlo. |
| Capa SQL | `apps/api/src/db/db.ts` | El SQL se escribe con `$1…$n` y se traduce a `?`. Emula `UPDATE … RETURNING`. Conexión con `ANSI_QUOTES`. |
| Tareas periódicas | `apps/api/src/jobs.ts` | Vencimiento de planes, excepciones vencidas, avisos, webhooks y purgas. Candado `GET_LOCK` para correr una sola a la vez. En Hostinger las dispara un cron (`POST /api/v1/internal/jobs`). |
| Web | `apps/web/src` | React 19 + Vite + Tailwind 4. PWA con cola sin conexión para el escáner (`lib/offlineQueue.ts`). Rutas con dirección en `lib/router.ts`; componentes y tokens en `ui/` e `index.css` (ver [design-system.md](design-system.md)). |
| Compartido | `packages/shared/src` | Tipos, reglas puras, planes y capacidades. Lo usan la API y la web. |
| App móvil | `mobile/` | Envoltorio Capacitor de la web. |

## Multi-organización

- Cada tabla de negocio lleva `org_id`. La API toma la organización **siempre** del token (`req.user.orgId`), nunca del cuerpo.
- `apps/api/src/plugins/auth.ts` vuelve a leer en cada petición el rol, si el usuario y la organización están activos, y la
  versión de sesiones (`token_version`). Desactivar a alguien o cerrar sus sesiones corta el acceso al instante.
- Roles: `owner`, `admin`, `operador`, `consulta` (`ROLES.manage / operate / read`). Llaves de API con alcance que nunca supera
  el rol de quien las creó. Super admin con su propia sesión (`kind: 'platform'`).

## Capacidades comerciales (entitlements)

- Definición por plan: `packages/shared/src/entitlements.ts` (`PLAN_ENTITLEMENTS`). Es el único lugar con límites y secciones.
- Servicio: `apps/api/src/modules/entitlements.ts` — `getOrganizationEntitlements`, `hasFeature`, `canAccessModule`,
  `checkUsageLimit`, `getOrganizationUsage`, `assertAssetCapacity` y el `preHandler` `app.requireFeature('…')`.
- Excepciones por organización: tabla `org_entitlement_overrides` (motivo, vigencia, quién; se revocan, no se borran).
- `organizations.asset_limit` es una copia del límite efectivo (`syncAssetLimits` en `planService.ts`).
- Ver `docs/planes-y-entitlements.md`.

## Panel y centro de operaciones

`GET /dashboard` devuelve, además de las cifras, `attention`: lo que requiere intervención (préstamos vencidos, Habeas Data
por vencer, solicitudes pendientes, traslados en camino, mantenimiento abierto, reservas de las próximas 24 horas y
cercanía al límite del plan), con su gravedad y el caso más antiguo. Solo agrega lo que ya registran los módulos y cada
rol ve lo que puede resolver (`apps/api/src/modules/dashboard.ts`). Solo cuenta secciones que el plan incluye, y suma las
garantías que vencen en 30 días.

`GET /operations?siteId=` (`apps/api/src/modules/operations.ts`) es el **Centro de operaciones** (`/operaciones` en la web):
las mismas colas con sus casos (los primeros 25 y el total) más «vencen en las próximas 24 horas», filtradas por sede.
Cada cola declara qué rol la ve y qué sección del plan necesita; no tiene reglas propias. Las acciones de la pantalla
(recibir, entregar, aprobar, rechazar, recibir un traslado) usan los servicios de siempre, con sus permisos y reglas.
Se actualiza cada minuto.

**Incidencias** (`apps/api/src/modules/incidents.ts`, ver [incidencias.md](incidencias.md)): daños, pérdidas, robos y
fallas como casos con gravedad, responsable, fecha límite, bitácora y cierre. Se abren solas al recibir un activo dañado
y al aprobar un reporte de daño del portal, en la misma transacción que las origina.

**Aprobaciones en varios niveles** (`apps/api/src/modules/approvals.ts`, ver [aprobaciones.md](aprobaciones.md)): reglas
por categoría y valor que piden varios vistos buenos en orden sobre las solicitudes de siempre (`requests.ts`), con aviso
a quien le toca y escalamiento al dueño. Cada solicitud guarda la copia de sus niveles.

**Eventos de dominio** (`apps/api/src/modules/domainEvents.ts`, ver [eventos.md](eventos.md)): `emitEvent` es el único
punto por donde sale un hecho de negocio. Escribe en `domain_events` y encola los webhooks en la misma transacción;
`addEvent` (línea de tiempo del activo) lo llama por debajo. `GET /events` los entrega en orden con cursor.

**Indicadores entre sedes** (`compareSites` en `apps/api/src/modules/reports.ts`, ver [indicadores.md](indicadores.md)):
las definiciones viven en `packages/shared/src/kpis.ts`; la API solo cuenta por sede y `siteKpis` convierte lo contado
en indicadores, igual para la tabla, el total y el informe descargable.

## Seguridad web

- La web se sirve con la política `WEB_CSP` (`apps/api/src/lib/webSecurity.ts`). La misma está en `apps/web/nginx.conf`;
  una prueba (`apps/api/test/hosting.test.ts`) falla si difieren.
- Webhooks salientes protegidos contra SSRF (`apps/api/src/lib/safeRequest.ts`).
- Auditoría automática de toda escritura (`apps/api/src/modules/audit.ts`) y registro comercial (`billing_changes`).

## Pruebas

- `npm test` corre shared, web y API. La API usa una base MariaDB real por archivo de pruebas (`TEST_DATABASE_URL`).
- CI: `.github/workflows/ci.yml` con MariaDB 10.11.
