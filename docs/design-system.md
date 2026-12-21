# Sistema de diseño de la web

La web de Kustodia usa un solo conjunto de tokens y componentes. Lo nuevo se construye con ellos; las pantallas
antiguas se pasan a medida que se tocan.

## Tokens (`apps/web/src/index.css`)

| Grupo | Tokens | Uso |
| --- | --- | --- |
| Marca de la organización | `brand-50` … `brand-950` | Botón principal, enlaces, foco, menú lateral (`brand-950`). La marca blanca los reemplaza en tiempo de ejecución (`lib/branding.ts` + `brandShades` en `packages/shared/src/branding.ts`). |
| Marca Kustodia | `turquesa-50` … `turquesa-950` | Página principal e ilustraciones. No cambia con la marca blanca. No usar `teal-*`. |
| Superficies | `canvas`, `surface`, `surface-muted`, `line`, `line-strong` | Fondo de la app, tarjetas, filas alternas, bordes. |
| Texto | `ink`, `ink-muted`, `ink-subtle` | Texto principal (carbón), secundario y de apoyo. Los tres cumplen AA sobre `surface`. |
| Estados | `success-*`, `warning-*`, `danger-*`, `info-*` (50, 100, 600, 700) | Texto 700 sobre fondo 50. El color nunca va solo: siempre con texto o icono. |
| Forma | `rounded-control`, `rounded-card`, `rounded-panel`; `shadow-card`, `shadow-raised`, `shadow-overlay` | Controles, tarjetas, diálogos. |

## Componentes (`apps/web/src/ui/`)

Se importan desde `../ui`.

- `Card`, `Button`, `Field`, `inputCls`, `Alert`, `PageHeader` (título, descripción y acciones).
- `DataTable`: columnas con `sort` opcional (`aria-sort`), `hideOnMobile`, fila clicable con un botón real en la primera columna, relleno de carga y estado vacío. Úsala para cualquier listado.
- `Tabs` + `tabPanelProps`: pestañas accesibles (flechas, Inicio, Fin). Variante `line` (secciones) o `pill` (filtros).
- `confirmDialog` y `promptDialog`: reemplazan a `confirm()` y `prompt()`. Se usan con `await`. Con un texto que empieza por Borrar, Quitar, Revocar o Desactivar, el botón sale en rojo.
- `toast(texto, tipo)`: avisos breves que no interrumpen.
- `Badge`, `StatusBadge`, `Skeleton`, `SkeletonRows`, `EmptyState` (icono, título, explicación y acción).

`DialogHost` y `Toaster` se montan una vez en `main.tsx`, para todas las raíces (app, plataforma, portal, kiosco).

## Navegación

- Cada pantalla tiene su dirección (`apps/web/src/lib/router.ts`): `/panel`, `/activos/:id`, `/ajustes/plan`… El botón Atrás funciona y se puede recargar.
- Se respetan `/?escanear` (acceso directo de la app instalada) y `/?pago=…` (regreso de Wompi y Stripe), que abre Ajustes › Plan y facturación.
- El menú agrupa en Operación, Inventario, Análisis y Administración. En el celular, cuatro accesos fijos y el resto en «Más».

## Accesibilidad

- Foco visible en todo control (`:focus-visible` con el color de la marca) y enlace «Saltar al contenido».
- Diálogos con `<dialog>` nativo: atrapan el foco y cierran con Esc.
- Revisión con axe-core (WCAG 2 A y AA) de las 16 pantallas principales sin errores al cierre de la Fase 1.
