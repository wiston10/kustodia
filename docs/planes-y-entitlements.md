# Planes y capacidades (entitlements)

## Reglas

1. El backend es la autoridad. La web solo muestra lo que responde `GET /api/v1/entitlements`.
2. Nunca escribir `plan === 'pro'` en el código. Se pregunta por la capacidad: `hasFeature`, `checkUsageLimit`,
   `app.requireFeature('asistente')`.
3. Los límites y secciones de cada plan viven solo en `packages/shared/src/entitlements.ts`.
4. Perder un plan nunca borra datos: solo bloquea crear más de lo permitido.

## Matriz de planes (aprobada el 21-dic-2026)

Cada plan incluye todo lo del anterior. Lo esencial está en todos: préstamos y devoluciones con QR, escáner, activos,
personas, lector de carnet, panel, calendario y avisos por correo.

| | Gratis | Básico | Pro | Empresarial |
| --- | --- | --- | --- | --- |
| Activos | 50 | 500 | 5.000 | 100.000 |
| Usuarios | 2 | 10 | 50 | sin límite |
| Sedes | 1 | 3 | sin límite | sin límite |
| Abre | lo esencial | reservas, renovaciones, solicitudes, mantenimiento, incidencias, importar desde Excel, informes con exportación, Habeas Data, varias sedes y traslados, avisos por WhatsApp | autoservicio (kiosco y portal), inteligencia, asistente con IA, ubicación GPS, API y webhooks, fotos y firmas obligatorias | lockers, marca blanca, exportar toda la auditoría |
| Preguntas al asistente por día | — | — | 100 | 1.000 |
| Soporte | comunidad | correo | correo | prioritario |

## Cómo se aplica

- **API**: `FEATURE_ROUTES` en `apps/api/src/modules/entitlements.ts` es el único mapa de rutas por sección. Al registrar
  cada ruta se le agrega la verificación, que responde `402 PLAN_FEATURE` con `feature` y `minimumPlan`
  («… no está incluido en tu plan. Está desde el plan …»). Así nadie abre una sección por fuera de la web.
- Las **llaves de API** solo funcionan si el plan incluye `api_webhooks`, en cualquier ruta.
- Lo que depende de un dato y no de la ruta se verifica en el servicio: encender WhatsApp, reglas de categoría (fotos,
  firma, foto de quien recoge → `fotos_firmas`; visto bueno → `solicitudes`), el informe `auditoria`, y el portal
  público (`/portal/org/:slug` responde que no existe sin `autoservicio`).
- Al prestar, las reglas de una sección que el plan ya no tiene no se exigen (fotos, firma, visto bueno, autorización de
  Habeas Data), y un activo devuelto dañado solo pasa a mantenimiento si el plan lo incluye (y solo abre una incidencia
  si incluye `incidencias`).
- El panel solo pide atender lo que el plan incluye.
- **Web**: `PlanProvider` (`apps/web/src/lib/plan.tsx`) lee `GET /entitlements` antes de pintar la app y guarda una copia
  para abrir sin internet. El menú muestra un candado en Solicitudes, Incidencias, Ubicación, Informes y Asistente; al entrar se ve
  qué hace la sección y el botón «Mejorar a …» (solo para quien administra; los demás ven a quién pedírselo). Dentro de
  las páginas, las piezas cerradas usan `Gate`, `LockedCard` y `LockedButton` (`apps/web/src/ui/Locked.tsx`).
- Los textos de cada sección (`FEATURE_LABEL`, `FEATURE_DESCRIPTION`) y lo que muestra la página principal
  (`apps/web/src/lib/planContents.ts`) salen de la misma matriz.

## Bajar o subir de plan

No se borra nada. Las secciones que se pierden quedan cerradas (la API responde «no incluido») y, al volver a subir,
aparecen tal como estaban: llaves de API, reglas de categorías, WhatsApp encendido, portal y kioscos. La marca blanca ya
aplicada se sigue viendo; solo se cierra su edición. Los límites bloquean crear más, nunca lo que ya existe.

La prueba de 14 días da todo lo del plan elegido al registrarse.

## Agregar una sección nueva

1. Agregarla a `FEATURES`, `FEATURE_LABEL` y `FEATURE_DESCRIPTION` y al plan que corresponda en `packages/shared`.
2. Agregar sus rutas a `FEATURE_ROUTES` (o `assertFeature` en el servicio si depende de un dato).
3. Cerrarla en la web con `Gate`/`LockedButton` o con `feature` en el menú.
4. Probarla en `apps/api/test/plans.test.ts`.

## Lo que no existe todavía (no se vende)

- Avisos por **SMS**: solo hay correo y WhatsApp.
- **Integración de calendario** (Google/Outlook): no está construida; no aparece en la matriz.
- La **auditoría inmutable** es de toda la instalación (migración opcional `002_auditoria_inmutable.opcional.sql`), no por
  organización: Empresarial ofrece exportar toda la auditoría.

## Excepciones comerciales

El super admin las da en `/plataforma` → Excepciones. Cada una tiene clase, valor, **motivo obligatorio**, vencimiento
opcional y autor. Una nueva de la misma clase reemplaza a la anterior. Sobreviven al vencimiento y a los cambios de plan.
Escribir un límite en la columna "Límite" de la consola crea una excepción de activos.

## Registro comercial

`billing_changes` guarda, sin borrarse: cambios manuales del super admin (antes, después, motivo), excepciones creadas y
revocadas, suscripciones de tarjeta liberadas e incidencias de pago (por ejemplo, un pago de Wompi con un monto que no
coincide). Se consulta en `/plataforma` → Registro comercial.

## Cobro

- Wompi: pago anticipado de 1, 3, 6 o 12 meses. Stripe: suscripción mensual.
- Cambiar de plan respeta lo pagado: el tiempo restante se convierte por la razón de precios.
- Con una suscripción de tarjeta viva no se puede pagar por otro medio. Si Stripe ya la canceló, se libera sola.
- Un plan puesto a mano no se permite mientras haya suscripción de tarjeta: se cambia en Stripe.

## Pendiente de decisión comercial

- Si una organización que ya paga conserva todo hasta su próxima renovación cuando se enciendan las restricciones.
- Si bajar de plan con pago anticipado es inmediato (hoy) o al final del periodo.
- Si la gracia de 3 días aplica también al terminar la prueba gratis (hoy no).

## Plan y facturación en la web

Ajustes › Plan y facturación (`/ajustes/plan`) muestra el plan actual y su estado, el uso contra los límites
(`GET /entitlements`), la comparativa de planes sección por sección (tomada de `PLAN_ENTITLEMENTS`), la compra o renovación y los pagos. El botón «Contactar ventas»
aparece solo si se define `SALES_CONTACT_URL` (`mailto:` o un enlace `https://`).
