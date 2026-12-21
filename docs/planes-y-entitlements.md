# Planes y capacidades (entitlements)

## Reglas

1. El backend es la autoridad. La web solo muestra lo que responde `GET /api/v1/entitlements`.
2. Nunca escribir `plan === 'pro'` en el código. Se pregunta por la capacidad: `hasFeature`, `checkUsageLimit`,
   `app.requireFeature('asistente')`.
3. Los límites y secciones de cada plan viven solo en `packages/shared/src/entitlements.ts`.
4. Perder un plan nunca borra datos: solo bloquea crear más de lo permitido.

## Estado actual: modo compatibilidad

Todos los planes abren todas las secciones y solo cambia el límite de activos (50 / 500 / 5.000 / 100.000), igual que antes
de existir esta capa. Usuarios, sedes y consumo quedan en `null` (sin límite) hasta una decisión comercial.

Hoy la API restringe por plan:

| Capacidad | Dónde se aplica |
| --- | --- |
| Límite de activos | `POST /assets`, `POST /assets/import`, cambio de plan y compra |
| Límite de usuarios | `POST /users`, reactivar un usuario |
| Límite de sedes | `POST /sites`, reactivar una sede |
| Sección `asistente` | `POST /assistant/ask` |
| Preguntas al asistente por día | `POST /assistant/ask` (si el plan no fija una, usa `ASSISTANT_DAILY_LIMIT`) |

Para restringir otra sección: agregar `app.requireFeature('<sección>')` a sus rutas de escritura, agregarla a
`ENFORCED_FEATURES` en `apps/api/src/modules/platform.ts` (para poder dar excepciones) y escribir su prueba.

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

- Repartición de secciones por plan.
- Límites de usuarios, sedes y consumo por plan.
- Si una organización que ya paga conserva todo hasta su próxima renovación cuando se enciendan las restricciones.
- Si bajar de plan con pago anticipado es inmediato (hoy) o al final del periodo.
- Si la gracia de 3 días aplica también al terminar la prueba gratis (hoy no).
