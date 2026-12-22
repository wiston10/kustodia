# Consola comercial

Arriba de la consola del super admin (`/plataforma`) hay un resumen del negocio (`GET /api/v1/platform/commercial`).
Las definiciones están en `packages/shared/src/commercial.ts`.

- **Ingreso mensual recurrente**: organizaciones que pagan hoy × precio mensual vigente de su plan (`PLAN_PRICES_COP`).
  Paga hoy = activa, plan pago, cobro `activa` y `plan_until` sin vencer. Pruebas y suspendidas no cuentan.
- **Cobrado en 30 días**: pagos aprobados de Wompi o Stripe en los últimos 30 días, frente a los 30 anteriores. Los
  pagos simulados no cuentan.
- **Por plan**: organizaciones, cuántas pagan y su ingreso mensual.
- **Pruebas por terminar** (7 días o menos), **renovaciones próximas** (planes pagos que vencen en 14 días o menos) y
  **cerca del límite** (usan el 80 % o más de sus activos: candidatas a subir de plan), con el correo del dueño.

Solo lee: no cambia precios, pagos ni pasarelas. Los cambios manuales siguen exigiendo motivo y quedan en el registro
comercial.
