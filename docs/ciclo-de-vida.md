# Ciclo de vida y valor del activo

Cada activo puede guardar (todo opcional, migración aditiva `005_ciclo_de_vida.sql`):

| Dato | Columna | Uso |
| --- | --- | --- |
| Valor de compra | `assets.value` (ya existía) | Base de la depreciación y del costo total |
| Fecha de compra | `purchased_on` | Desde cuándo se deprecia |
| Vida útil en meses | `useful_life_months` | Plazo de la depreciación (1 a 1.200) |
| Valor residual | `residual_value` | Lo que vale al final; no puede superar la compra |
| Garantía hasta | `warranty_until` | Estado de la garantía y aviso en el panel |

## Cálculo

`assetLifecycle` en `packages/shared/src/lifecycle.ts` (lo usan la API y las pruebas):

- **Valor en libros** por depreciación lineal: compra − (compra − residual) × fracción de la vida útil transcurrida
  (mes promedio de 30,44 días). Nunca baja del residual ni sube si la fecha de compra está en el futuro. Sin fecha,
  valor o vida útil no se calcula (no se inventa).
- **Garantía**: vigente, por vencer (30 días o menos, `WARRANTY_NOTICE_DAYS`) o vencida.
- **Costo de mantenimiento**: suma de `maintenance.cost` del activo. **Costo total** = compra + mantenimiento.

## Dónde se ve

- `GET /assets/:id` responde `lifecycle` junto al activo. `POST /assets` y `PATCH /assets/:id` aceptan
  `purchasedOn`, `warrantyUntil` (AAAA-MM-DD), `usefulLifeMonths` y `residualValue`; `null` los borra.
- `GET /assets?warranty=por_vencer|vencida` filtra la lista; en la web, `/activos?garantia=por_vencer`.
- El panel muestra «garantías que vencen este mes» a quien administra (`garantias_por_vencer`).
- Ficha 360° → Resumen → «Valor y garantía», con edición para quien administra.

Es parte de lo esencial (todos los planes): es un dato del activo, no una sección.
