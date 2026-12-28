# Plan y evidencias de pruebas

Organizado según ISO/IEC/IEEE 29119: política, niveles, diseño de casos, ejecución e informe.

## Estrategia

| Nivel | Qué prueba | Herramienta | Casos |
|---|---|---|---|
| Unitario | Reglas puras: política, QR, planes, indicadores | Vitest | 52 (`packages/shared/test`) |
| Unitario | Cola sin conexión, rutas, calendario y lector de la web | Vitest | 28 (`apps/web/test`) |
| Unitario | Navegación, permisos y ventana del escritorio | node:test | 10 (`desktop/test`) |
| Integración | API completa contra una MariaDB real por archivo | Vitest | 183 (`apps/api/test`) |
| Sistema | App de escritorio contra una API real, con datos de ejemplo | Playwright + Electron | 7 comprobaciones |

**Criterio de entrada:** los tipos compilan. **Criterio de salida:** todas las pruebas en verde, compilación correcta y ningún secreto
encontrado; si algo falla, no se despliega. Lo verifica `.github/workflows/ci.yml` en cada push y pull request.

## Diseño de casos

| Técnica (29119-4) | Ejemplo | Archivo |
|---|---|---|
| Partición de equivalencia | Login correcto, incorrecto y bloqueado | `apps/api/test/auth.test.ts` |
| Valores límite | Operaciones del futuro o de hace más de 7 días | `apps/api/test/loans.test.ts` |
| Transición de estados | Devolver dañado envía el activo a mantenimiento | `apps/api/test/loans.test.ts` |
| Tabla de decisión | Qué enlace se abre en la app, en el navegador o se bloquea | `desktop/test/navegacion.test.cjs` |
| Concurrencia | Dos escaneos simultáneos: solo uno gana | `apps/api/test/loans.test.ts` |
| Seguridad | Una organización no ve ni presta activos de otra | `apps/api/test/auth.test.ts` |

## Ejecución del 28 de diciembre de 2026

| Conjunto | Pruebas | Fallidas | Cobertura de líneas | Cobertura de ramas |
|---|---|---|---|---|
| Compartido | 52 | 0 | 93,94 % | 90,08 % |
| API | 183 | 0 | 93,04 % | 83,86 % |
| Web | 28 | 0 | 3,04 % | 71,79 % |
| Escritorio (módulos con reglas) | 10 | 0 | 100 % | 100 % |

En la web, las pruebas cubren la lógica de `lib/`; las pantallas no tienen pruebas automáticas. Es la brecha principal.

### Prueba de sistema del escritorio

| Comprobación | Resultado |
|---|---|
| Abre el panel de Kustodia con la sesión iniciada | Correcto |
| El menú «Ir a → Activos» cambia de pantalla | Correcto |
| Un enlace externo sale al navegador del sistema y la app no cambia de página | Correcto |
| La página no tiene acceso a Node | Correcto |
| Kustodia obtiene permiso de cámara | Correcto |
| Sin servidor muestra «No hay conexión con Kustodia» | Correcto |
| «Reintentar» vuelve a la página cuando el servidor regresa | Correcto |

Se hizo en Linux. Falta repetirla a mano con el instalador en un Windows real y con el APK en un teléfono.

![App de escritorio](evidencias/escritorio-activos.png)

![Pantalla sin conexión](evidencias/escritorio-sin-conexion.png)

## Repetir las pruebas

```bash
npm run typecheck
npm run coverage            # necesita TEST_DATABASE_URL, ver el README
npm test --prefix desktop
```
