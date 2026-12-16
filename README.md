# Kustodia

**Préstamo y custodia de activos con QR, para cualquier organización que presta cosas y necesita saber quién las tiene.**

Portátiles y libros en colegios, herramientas y radios en empresas, sillas de ruedas y equipos biomédicos en salud,
sonido y cámaras en alquiler de eventos, bicicletas públicas en municipios, salas y lockers en coworkings.

## Qué hace

- **QR por activo** (`A:<código>`) y por persona (`P:<código>`): préstamo y devolución en dos escaneos.
- **Funciona sin internet**: el escáner guarda las operaciones y las sincroniza después, sin duplicar (idempotente).
- **Reglas por organización**: máximo de préstamos por persona, minutos de gracia, bloqueo automático por retraso.
- **Reservas** que impiden que otro se lleve el activo en ese horario.
- **Fotos del estado** al entregar y al recibir (obligatorias por categoría si se quiere).
- **Mantenimiento**: si vuelve dañado pasa solo a mantenimiento; se registra arreglo y costo.
- **Historial completo** de cada activo: quién lo tuvo, cuándo y en qué estado.
- **Multi-organización** con plantillas por sector y **límite de activos por plan** (modelo de suscripción).

## Estructura

```
apps/api/         API REST (Fastify + TypeScript + PostgreSQL)
apps/web/         Aplicación web React (panel, escáner con cámara y modo sin conexión, activos, personas, ajustes)
packages/shared/  Tipos, reglas de préstamo, plantillas por sector y formato del QR (@kustodia/shared)
db/migrations/    Migraciones SQL en orden
```

## Desarrollo

Requisitos: Node 20.6+ (con npm) y PostgreSQL 15+.

```bash
cp .env.example .env     # completa los valores; el .env nunca se sube
npm install
npm run migrate          # crea el esquema en DATABASE_URL
npm run dev:api          # http://localhost:4000/api/v1
npm run dev:web          # http://localhost:3000 (redirige /api a la API)
```

Con Docker: `docker compose up -d --build` (db, api y web detrás de Traefik).

Primera organización: `POST /api/v1/auth/register` con `organizationName`, `sector`
(`educacion`, `empresa`, `salud`, `eventos`, `municipio`, `coworking`, `otro`), `name`, `email` y `password`.

## Super admin de la plataforma

No hay cuentas por defecto. Para crear (o cambiar la clave de) un super admin:

```bash
SUPERADMIN_EMAIL=tu@correo.com SUPERADMIN_NAME="Tu nombre" SUPERADMIN_PASSWORD='clave-de-12-o-más' npm run superadmin
```

En Docker/App Runner: `node dist/createSuperadmin.js` con esas variables. Entra en `/plataforma` para ver todas las
organizaciones, cambiar su plan y límite de activos, o suspenderlas (pierden acceso de inmediato).

## Despliegue en AWS Amplify

Amplify publica solo la web. La API (`apps/api/Dockerfile`) va en App Runner o ECS y la base de datos en RDS PostgreSQL.

1. En Amplify conecta el repo, marca "monorepo" con la carpeta `apps/web` (usa `amplify.yml`) y define la variable `AMPLIFY_MONOREPO_APP_ROOT=apps/web`.
2. En "Rewrites and redirects" agrega, en este orden:
   - `/api/<*>` → `https://TU-API/api/<*>` (tipo 200, proxy): la web sigue llamando a `/api/v1` sin tocar CORS.
   - `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webmanifest)$)([^.]+$)/>` → `/index.html` (tipo 200): rutas de la SPA.
3. En la API define `DATABASE_URL`, `API_JWT_SECRET`, `API_JWT_EXPIRES_IN`, `ALLOW_SIGNUP` y `API_PORT=4000`. Al arrancar aplica las migraciones.

## Calidad

```bash
npm run typecheck
npm run test       # shared, web (cola sin conexión, CSV) y API contra un Postgres real (TEST_DATABASE_URL)
npm run build
```

La CI (`.github/workflows/ci.yml`) levanta Postgres y ejecuta tipos, tests, build y gitleaks en cada push.

## API v1

| Área | Rutas principales |
|---|---|
| Sesión | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` |
| Organización | `GET/PATCH /organization` (políticas), `GET/POST/PATCH /users`, `GET/POST/PATCH /categories` |
| Activos | `GET/POST /assets`, `GET/PATCH /assets/:id`, `GET /assets/by-code/:code`, `POST /assets/:id/retire`, `GET /assets/:id/history` |
| Personas | `GET/POST /borrowers`, `POST /borrowers/import`, `GET/PATCH /borrowers/:id`, `GET /borrowers/by-code/:code` |
| Préstamos | `POST /loans/checkout`, `POST /loans/return`, `POST /loans/sync`, `GET /loans?status=open\|overdue\|closed`, `GET /loans/:id` |
| Reservas | `GET/POST /reservations`, `POST /reservations/:id/cancel` |
| Sanciones | `GET/POST /sanctions`, `POST /sanctions/:id/lift` |
| Mantenimiento | `POST /assets/:id/maintenance`, `POST /maintenance/:id/close`, `GET /maintenance` |
| Panel | `GET /dashboard` |

Roles: `owner` (dueño), `admin`, `operador` (presta y devuelve) y `consulta` (solo lectura).

## Seguridad

- Contraseñas con bcrypt, sesiones JWT, bloqueo tras intentos fallidos y límite de peticiones en el login.
- Cada consulta se filtra por la organización del usuario; los tests verifican el aislamiento.
- Ningún secreto va en el código: todo sale del `.env`.
