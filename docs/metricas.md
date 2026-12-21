# Definiciones de métricas

Definiciones tal como las calcula hoy la API. Cualquier indicador nuevo debe agregarse aquí antes de mostrarse.

| Métrica | Definición | Fuente |
| --- | --- | --- |
| Activos en uso del plan | Activos con estado distinto de `baja` | `countAssets` en `apps/api/src/modules/planService.ts` |
| Préstamos del periodo | Préstamos con entrega (`checked_out_at`) dentro de los últimos N días (90 por defecto), filtrables por sede | `GET /metrics` en `apps/api/src/modules/reports.ts` |
| Préstamo tarde | La devolución (o la hora actual, si sigue abierto) es posterior al vencimiento más los minutos de gracia de la política | `GET /metrics` |
| Tasa de retraso | Préstamos tarde ÷ préstamos del periodo | Se calcula en la web con `totals.late / totals.loans` |
| Tiempo medio de préstamo | Promedio, en horas, de devolución − entrega, solo de préstamos ya devueltos | `GET /metrics` (`avgHours`) |
| Uso por activo | Número de préstamos y horas prestadas por activo (abiertos cuentan hasta ahora); los 10 primeros | `GET /metrics` (`topAssets`) |
| Comparación entre sedes | Activos sin baja, préstamos y préstamos tarde por sede | `GET /metrics` (`sites`) |
| Costo de mantenimiento | Suma de `maintenance.cost` de mantenimientos **cerrados** en el periodo | `GET /metrics` |
| Pérdidas | Activos dados de baja por pérdida, robo o daño en el periodo, y la suma de su valor | `GET /metrics` |
| Vencidos (panel) | Préstamos abiertos cuyo vencimiento ya pasó, **sin** minutos de gracia | `GET /dashboard` |

## Para revisar

- "Vencido" en el panel no usa la gracia y "tarde" en los indicadores sí. Conviene unificar antes del Centro de operaciones.
- Utilización, disponibilidad y recursos infrautilizados por activo todavía no tienen definición ni cálculo.
