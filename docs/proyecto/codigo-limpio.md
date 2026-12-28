# Informe de código limpio

Revisión del 28 de diciembre de 2026 sobre el commit `01c31c3` más la app de escritorio. Los números salen de
[`metricas.json`](metricas.json) y se repiten con `npm run metricas --prefix calidad`.

## Resultado por componente

| Criterio | API | Web | Compartido | Escritorio |
|---|---|---|---|---|
| Legibilidad: líneas por función (promedio) | 14,1 | 8,7 | 4,6 | 5,0 |
| Complejidad ciclomática media | 2,82 | 2,32 | 2,83 | 2,13 |
| Funciones con complejidad mayor que 10 | 33 de 921 | 46 de 1.572 | 7 de 138 | 0 de 39 |
| Código duplicado | 0,48 % | 0,58 % | 0 % | 0 % |
| Usos de `any` | 58 | 3 | 0 | no aplica (JavaScript) |
| Bloques `catch` o `if` vacíos | 0 | 0 | 0 | 0 |
| **Valoración** | Cumple con reservas | Cumple con reservas | Cumple | Cumple |

El APK de Android no se mide aparte: es una envoltura (Trusted Web Activity) sin lógica propia.

## Evidencias

**Nomenclatura significativa.** Las reglas se llaman por lo que hacen: `lateBlockDays`, `assertAssetCapacity`,
`resolvePolicy`, `decidirDestino`. Los valores fijos tienen nombre: `MAX_OFFLINE_AGE_MS`, `DEFAULT_POLICY`.

**Modularidad.** Cada dominio es un archivo en `apps/api/src/modules/`. Las reglas puras viven en `packages/shared/src/` y las
usan la API y la web. En la app de escritorio, las decisiones (`navegacion.cjs`, `ventana.cjs`) están separadas de Electron, y por eso
se prueban sin abrir una ventana.

**Manejo de errores.** `AppError` (`apps/api/src/lib/errors.ts`) une un código estable con su estado HTTP. Un único manejador en
`apps/api/src/app.ts` traduce los errores de negocio y de validación, y oculta el detalle de los inesperados:

```ts
if (!asset) throw new AppError('NOT_FOUND', `No existe un activo con el código ${input.assetCode}.`);
if (asset.status === 'baja') throw new AppError('NOT_AVAILABLE', 'El activo está dado de baja.');
```

**Ausencia de duplicidad.** 18 fragmentos repetidos en 22.700 líneas. Los límites de cada plan se definen una sola vez, en
`packages/shared/src/entitlements.ts`.

## Lo que falta mejorar

| Hallazgo | Dónde | Propuesta |
|---|---|---|
| Complejidad 51 y 42 | `apps/web/src/pages/Scan.tsx:37` y `:182` | Separar la lectura, la validación y el envío en funciones propias |
| Complejidad 42 | `apps/api/src/modules/loans.ts:82` (`checkout`) | Llevar cada grupo de reglas (activo, persona, reserva, evidencias) a su función |
| Complejidad 41 y 34 | `apps/web/src/pages/Assets.tsx:276` y `:25` | Dividir la ficha y la lista en componentes |
| 58 usos de `any` | API, sobre todo en filas de la base de datos | Tipar las filas en `mappers.ts` |

`checkout` concentra el mayor riesgo, porque reúne las reglas de préstamo. Está cubierto por las pruebas de `loans.test.ts`, así que
se puede dividir con respaldo.

## Comparación con el programa de partida

Kustodia nació de un sistema anterior de control de entregas con QR. La misma medición sobre ese código:

| Indicador | Programa anterior | Kustodia |
|---|---|---|
| Líneas de código | 37.363 | 22.747 |
| Archivo más grande | 8.789 líneas | 662 líneas |
| Complejidad media | 4,17 | 2,52 |
| Función más compleja | 188 | 51 |
| Funciones con complejidad mayor que 20 | 62 (3,3 %) | 20 (0,7 %) |
| Código duplicado | 2,88 % | 0,5 % |
| Bloques vacíos | 13 | 0 |
| Pruebas automáticas | 0 | 273 |
