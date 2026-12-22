# Asistente: anomalías y resumen semanal

Parte de la sección `asistente` (plan Pro en adelante). El tope de preguntas a la IA ya sale del plan
(`assistantQuestionsPerDay`: 100 en Pro, 1.000 en Empresarial, o la excepción de la organización).

## Fuera de lo normal (sin IA)

Reglas fijas en `packages/shared/src/anomalies.ts` (`ANOMALY_RULES`), calculadas en `apps/api/src/modules/anomalies.ts`:

| Regla | Avisa cuando |
| --- | --- |
| Incidencias repetidas | un activo tiene 3 o más incidencias en 90 días |
| Vencidos acumulados | una persona tiene 3 o más préstamos vencidos a la vez (urgente) |
| Vencido hace mucho | hay préstamos vencidos hace más de 30 días (urgente) |
| Caída de devoluciones a tiempo | una sede baja 20 puntos o más (últimos 30 días frente a los 60 anteriores, mínimo 5 préstamos en cada uno) |
| Pico de préstamos | 10 o más en 24 horas y al menos 3 veces el promedio diario del último mes |
| Costo de mantenimiento | los últimos 30 días cuestan 2 veces o más el promedio mensual de los 5 meses anteriores |

Se ven arriba de la página **Asistente**, con un botón que lleva a revisar cada caso. `GET /api/v1/assistant/anomalies`.

## Resumen semanal por correo

Se enciende en **Ajustes › Integraciones › Asistente** (apagado por defecto; migración 009). Sale cada lunes desde las
7:00 hora local, una vez por semana, al dueño y los administradores. Encenderlo no lo manda de inmediato: el primero
llega el lunes siguiente. Se arma sin IA (nada sale a otra empresa): préstamos, % a tiempo, vencidos, incidencias,
solicitudes pendientes, disponibilidad, cada sede y lo fuera de lo normal. «Ver cómo llega» muestra el de hoy
(`GET /api/v1/assistant/digest/preview`).

## Herramientas nuevas de la IA

`fuera_de_lo_normal`, `incidencias_abiertas` e `indicadores_por_sede` (solo leen). El modo básico, sin IA, también
responde «¿hay algo fuera de lo normal?», «¿qué incidencias hay?» e «indicadores de las sedes».
