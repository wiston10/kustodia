# Reporte métrico

Corte: 28 de diciembre de 2026.

## Métricas de proyecto

| Indicador | Valor | Fuente |
|---|---|---|
| Periodo de construcción | 16 al 22 de diciembre de 2026 (7 días; 5 con commits) | historial de git |
| Commits en `main` | 16 | historial de git |
| Tareas de cimientos terminadas (Fase 0) | 11 de 11 | auditoría del 21 de diciembre |
| Tareas del sistema de diseño terminadas (Fase 1) | 9 de 9 | auditoría del 21 de diciembre |
| Ampliaciones previstas terminadas | 10 de 10 | `docs/` |
| Entornos entregados | 3 de 3 (web, escritorio, Android) | `apps/web`, `desktop`, `mobile` |

Las tareas no tenían una fecha comprometida, por eso se informa el avance y no la desviación en tiempo.

## Métricas de proceso

### Hallazgos por fase de detección

| Fase | Encontrados | Corregidos | Abiertos |
|---|---|---|---|
| Compilación (tipos en CI) | 1 | 1 | 0 |
| Pruebas automáticas en CI | 1 | 1 | 0 |
| Auditoría de código: seguridad | 8 | 3 | 5 |
| Auditoría de código: facturación | 8 | 6 | 2 |
| Revisión durante el desarrollo | 1 | 1 | 0 |
| Análisis de dependencias | 3 | 3 | 0 |
| Revisión de la interfaz | 10 | 10 | 0 |
| **Total** | **32** | **25 (78 %)** | **7** |

Medición sobre el commit `01c31c3` más la app de escritorio. Los 10 hallazgos de interfaz se corrigieron en cambios posteriores a ese commit.

Aparte, la búsqueda de secretos detuvo dos ejecuciones por textos de ejemplo en la documentación y las pruebas, y una ejecución
falló al descargar la imagen de la base de datos. No son defectos del producto.

**Abiertos.** Seguridad: segundo factor, contadores de intentos en memoria, borrado en cascada, SSO y registro inmutable opcional.
Facturación: momento en que se aplica una bajada de plan y precios de respaldo en la página pública.

### Integración continua y cobertura

| Indicador | Valor |
|---|---|
| Ejecuciones de CI | 19: 14 correctas y 5 fallidas (74 % de éxito) |
| Pruebas automáticas | 273, todas correctas |
| Cobertura de líneas: compartido / API / web | 93,94 % / 93,04 % / 3,04 % |
| Cobertura de líneas en conjunto (sin escritorio) | 46,3 % |

El promedio baja porque las pantallas de la web no tienen pruebas automáticas.

## Métricas de producto

| Indicador | API | Web | Compartido | Escritorio | Total |
|---|---|---|---|---|---|
| Líneas de código | 9.181 | 10.891 | 2.439 | 236 | 22.747 |
| Funciones | 921 | 1.572 | 138 | 39 | 2.670 |
| Complejidad media | 2,82 | 2,32 | 2,83 | 2,13 | 2,52 |
| Funciones con complejidad mayor que 10 | 33 | 46 | 7 | 0 | 86 (3,2 %) |
| Funciones con complejidad mayor que 20 | 7 | 12 | 1 | 0 | 20 (0,7 %) |
| Duplicación | 0,48 % | 0,58 % | 0 % | 0 % | 0,5 % |

**Densidad de hallazgos:** 32 ÷ 22,75 mil líneas = **1,41 por cada mil líneas**. Abiertos: 7 ÷ 22,75 = **0,31 por cada mil líneas**.

## Cómo se obtuvo

```bash
npm run coverage
npm install --prefix calidad
npm run metricas --prefix calidad   # escribe docs/proyecto/metricas.json
```

La complejidad la calcula ESLint, la duplicación jscpd y la cobertura V8. Los hallazgos se contaron a mano a partir de la auditoría,
las ejecuciones de GitHub Actions y las revisiones del proyecto.
