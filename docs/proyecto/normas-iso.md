# Abordaje de normas ISO

Kustodia **aplica lineamientos** de estas normas; no está certificado en ninguna. Cada fila dice qué se hizo, dónde se comprueba y qué falta.

## ISO 9001: gestión de la calidad en el proceso

La edición vigente es ISO 9001:2026, publicada en septiembre de 2026, que reemplaza a la de 2015.

| Lineamiento | Cómo se aplicó | Evidencia | Brecha |
|---|---|---|---|
| Planificación | Auditoría inicial y trabajo por fases priorizadas | `docs/`, historial de git | Las fases no tenían fecha comprometida |
| Control de cambios | Migraciones aditivas con su reversión escrita; historial en git | `db/migrations/` | Los commits van directo a `main`, sin revisión de otra persona |
| Control de la calidad | Tipos, pruebas, compilación y búsqueda de secretos en cada push | `.github/workflows/ci.yml` | No bloquea la fusión con reglas de rama |
| Información documentada | Arquitectura, métricas y decisiones por tema | `docs/` | |
| Mejora | Los hallazgos se corrigen en el código y los de facturación quedaron con prueba | [Reporte métrico](reporte-metrico.md) | Falta un registro formal de no conformidades |

## ISO/IEC 27001:2022: seguridad de la información

| Control del anexo A | Cómo se aplicó | Evidencia |
|---|---|---|
| 5.15 Control de acceso | Cuatro roles; cada consulta se filtra por la organización de la sesión | `apps/api/src/plugins/auth.ts` |
| 5.34 Datos personales | Autorización, copia, anonimización y plazos de la Ley 1581 | `apps/api/src/modules/privacy.ts` |
| 8.5 Autenticación segura | bcrypt, bloqueo por intentos, clave dinámica y WebAuthn | `lib/password.ts`, `lib/loginThrottle.ts`, `modules/passkeys.ts` |
| 8.8 Vulnerabilidades técnicas | `npm audit` en cero para producción | commit `01c31c3` |
| 8.15 Registro | Auditoría automática de cada escritura, sin claves ni fotos | `modules/audit.ts` |
| 8.24 Criptografía | HTTPS, webhooks firmados con HMAC, llaves guardadas como SHA-256 | `modules/webhooks.ts`, `modules/apiKeys.ts` |
| 8.28 Codificación segura | Validación con Zod, consultas con parámetros, CSP, protección SSRF | `lib/webSecurity.ts`, `lib/safeRequest.ts` |

**Riesgos abiertos:** no hay segundo factor para el dueño ni el super admin; los contadores de intentos viven en memoria y se pierden al
reiniciar; el registro inmutable depende de que el hosting permita triggers; `ON DELETE CASCADE` borraría el historial si alguien
eliminara una organización a mano en la base.

## ISO/IEC 25010:2023: calidad del producto

| Característica | Evaluación | Evidencia |
|---|---|---|
| Adecuación funcional | Alta | 183 pruebas de integración sobre los flujos de negocio |
| Eficiencia de desempeño | Sin medir | Falta una prueba de carga |
| Compatibilidad | Alta | API REST con OpenAPI, webhooks, importación de Excel |
| Capacidad de interacción | Media | Diálogos accesibles y uso con teclado; faltan pruebas con usuarios |
| Fiabilidad | Media | Cola sin conexión sin duplicados; el 28 de diciembre el dominio estuvo suspendido |
| Seguridad | Alta, con riesgos abiertos | Tabla anterior |
| Mantenibilidad | Media-alta | Complejidad media 2,52 y duplicación 0,5 %; 20 funciones por dividir |
| Flexibilidad | Alta | Web, escritorio y Android con el mismo código; Docker y hosting compartido |
| Protección (safety) | No crítica | El sistema no controla equipos que pongan en riesgo a personas |

## ISO/IEC/IEEE 29119: pruebas de software

| Parte | Cómo se aplicó | Evidencia |
|---|---|---|
| 29119-1 Conceptos | Niveles unitario, de integración y de sistema | [Pruebas](pruebas.md) |
| 29119-2 Procesos | Criterios de entrada y salida; ejecución automática en CI | `.github/workflows/ci.yml` |
| 29119-3 Documentación | Plan, casos e informe de ejecución | [Pruebas](pruebas.md) |
| 29119-4 Técnicas | Equivalencia, límites, estados y tablas de decisión | [Pruebas](pruebas.md) |

**Brecha:** las pantallas de la web no tienen pruebas automáticas.
