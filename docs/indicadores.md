# Indicadores entre sedes

Cada indicador tiene una **definición formal** en `packages/shared/src/kpis.ts` (`SITE_KPIS`). La API calcula con ella,
la web la muestra como ayuda y el informe descargable usa los mismos números. Si una definición cambia, cambia en un
solo lugar.

Está en **Informes › Entre sedes** (aparece cuando la organización tiene más de una sede). Necesita las secciones
`informes_exportacion` y `multisede` (plan Básico en adelante); no cambia la matriz de planes.

## Indicadores

| Indicador | Qué mide | Cálculo | Mejor |
| --- | --- | --- | --- |
| Activos | Activos de la sede que no están de baja, hoy | activos con estado distinto de baja | — |
| Disponibilidad | Activos que hoy se pueden usar (no en mantenimiento ni en traslado) | (disponibles + prestados) ÷ activos | alto |
| Uso | Parte del tiempo del periodo en que los activos estuvieron prestados | horas en préstamo dentro del periodo ÷ (activos × horas del periodo) | alto |
| Préstamos | Préstamos entregados desde la sede en el periodo | préstamos con entrega en el periodo | — |
| A tiempo | De los préstamos del periodo, los que no pasaron fecha límite + gracia | préstamos sin retraso ÷ préstamos del periodo | alto |
| Vencidos hoy | Préstamos que siguen afuera y ya pasaron fecha límite + gracia | préstamos abiertos vencidos | bajo |
| Incidencias abiertas | Incidencias abiertas o en curso, hoy | — | bajo |
| Tiempo de resolución | Promedio de horas entre abrir y cerrar las incidencias cerradas en el periodo | promedio (cierre − apertura) | bajo |
| Costo de mantenimiento | Costo de los mantenimientos que terminaron en el periodo | suma del costo | bajo |
| Pérdidas | Valor de las bajas por pérdida, robo o daño total en el periodo | suma del valor | bajo |
| Valor del inventario | Suma del valor registrado de los activos que no están de baja | suma del valor | — |

Reglas comunes:

- **A qué sede pertenece**: activos, incidencias, mantenimientos y pérdidas, por la sede actual del activo; préstamos,
  por la sede desde donde se entregaron. Los activos sin sede salen en una fila «Sin sede» (solo si hay).
- **Sin base no hay número**: si una sede no tiene activos o préstamos, la proporción sale «—» en vez de 0 %.
- El **Uso** toma los activos de hoy como base y solo la parte de cada préstamo que cae dentro del periodo.
- **Toda la organización** se calcula con las mismas definiciones sobre la suma (el tiempo de resolución se pondera por
  incidencias cerradas, no es el promedio de los promedios).
- **Mejor y peor**: se marcan solo en indicadores con dirección, con al menos dos sedes con dato y si no son todas iguales.

## API e informe

- `GET /api/v1/metrics/sites?days=90` devuelve `sites`, `total` y `definitions`. Las proporciones van de 0 a 1.
- `GET /api/v1/reports/sedes?format=xlsx|pdf&days=90` descarga la misma tabla (porcentajes de 0 a 100).
