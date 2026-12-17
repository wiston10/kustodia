<div align="center">

# Kustodia

**Préstamo y custodia de activos con QR.**
Para cualquier organización que presta cosas y necesita saber, en todo momento, quién las tiene.

`React 19` · `Fastify 5` · `PostgreSQL 16` · `TypeScript` · `npm workspaces`

</div>

---

Portátiles y libros en colegios, herramientas y radios en empresas, sillas de ruedas y equipos biomédicos en
hospitales, sonido y cámaras en alquiler de eventos, bicicletas públicas en municipios, salas y lockers en coworkings.
Kustodia resuelve lo mismo en todos: **entregar, recibir y rendir cuentas en dos escaneos.**

## Contenido

1. [Qué hace](#qué-hace)
2. [Estructura del proyecto](#estructura-del-proyecto)
3. [Instalación local paso a paso](#instalación-local-paso-a-paso)
4. [Primeras cuentas](#primeras-cuentas)
5. [Pruebas y calidad](#pruebas-y-calidad)
6. [Solución de problemas](#solución-de-problemas)
7. [Despliegue en AWS](#despliegue-en-aws)
8. [Referencia de la API](#referencia-de-la-api)
9. [Seguridad](#seguridad)

## Qué hace

| Función | Detalle |
|---|---|
| **QR por activo y por persona** | `A:<código>` y `P:<código>`. Préstamo y devolución en dos escaneos desde el celular. |
| **Funciona sin internet** | El escáner guarda las operaciones y las sincroniza al volver la conexión, sin duplicarlas. |
| **Reglas por organización** | Máximo de préstamos por persona, minutos de gracia y bloqueo automático por retraso. |
| **Reservas** | Impiden que otra persona se lleve el activo en ese horario. |
| **Fotos del estado** | Al entregar y al recibir; obligatorias por categoría si se quiere. |
| **Mantenimiento** | Lo que vuelve dañado pasa solo a mantenimiento, con registro de arreglo y costo. |
| **Historial completo** | Quién tuvo cada activo, cuándo y en qué estado lo devolvió. |
| **Multi-organización** | Plantillas por sector, límite de activos por plan y consola de super admin. |
| **Acceso seguro** | Clave dinámica de 4 dígitos en el login y entrada con Face ID, Touch ID o huella. |
| **App instalable** | Se instala en iPhone, Android y computador desde el navegador y abre sin conexión. |

## Estructura del proyecto

```text
kustodia/
├── apps/
│   ├── api/          API REST (Fastify + TypeScript + PostgreSQL)
│   └── web/          Aplicación React: panel, escáner con cámara, activos, personas, ajustes
├── packages/
│   └── shared/       Tipos, reglas de préstamo, plantillas por sector y formato del QR
├── db/migrations/    Migraciones SQL, se aplican en orden
├── amplify.yml       Build de la web en AWS Amplify
└── .env.example      Plantilla de variables de entorno (el .env real nunca se sube)
```

## Instalación local paso a paso

### 1. Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| [Node.js](https://nodejs.org) | 22 LTS (mínimo 20.6) | Ejecutar la API y la web. Trae `npm`. |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | Reciente | Levantar PostgreSQL sin instalarlo. |
| Git | Cualquiera | Clonar el repositorio. |

Comprueba que todo está listo:

```bash
node -v      # v22.x
npm -v
docker -v
```

### 2. Clonar e instalar dependencias

```bash
git clone https://github.com/wiston10/kustodia.git
cd kustodia
npm install
```

### 3. Configurar las variables de entorno

```bash
cp .env.example .env
```

Abre `.env` y completa los valores. Para el secreto JWT y la clave de la base de datos genera valores aleatorios:

```bash
openssl rand -hex 32     # para API_JWT_SECRET (mínimo 32 caracteres)
openssl rand -hex 16     # para POSTGRES_PASSWORD
```

Las variables principales:

| Variable | Ejemplo | Descripción |
|---|---|---|
| `POSTGRES_USER` | `kustodia` | Usuario de la base de datos. |
| `POSTGRES_PASSWORD` | *(generada)* | Clave de la base de datos. |
| `POSTGRES_DB` | `kustodia` | Nombre de la base de datos. |
| `DATABASE_URL` | `postgres://kustodia:CLAVE@localhost:5433/kustodia` | Debe usar **el mismo usuario y clave** de arriba. |
| `API_PORT` | `4000` | Puerto de la API. |
| `API_JWT_SECRET` | *(generado)* | Firma las sesiones. Nunca lo compartas. |
| `API_JWT_EXPIRES_IN` | `12h` | Duración de la sesión. |
| `ALLOW_SIGNUP` | `true` | Permite registrar organizaciones nuevas. |
| `DYNAMIC_CODE` | `true` | Pide la clave dinámica de 4 dígitos en el login. |
| `WEBAUTHN_RP_ID` | `localhost` | Dominio de la web para Face ID / huella, sin `https://`. |
| `WEBAUTHN_ORIGIN` | `http://localhost:3000` | URL exacta de la web (varias separadas por coma). |

> [!IMPORTANT]
> El archivo `.env` está en `.gitignore` y **nunca** debe subirse al repositorio.

### 4. Levantar PostgreSQL con Docker

```bash
source .env && docker run -d --name kustodia-db \
  -e POSTGRES_USER=$POSTGRES_USER \
  -e POSTGRES_PASSWORD=$POSTGRES_PASSWORD \
  -e POSTGRES_DB=$POSTGRES_DB \
  -p 5433:5432 postgres:16
```

Usamos el puerto **5433** de tu equipo para no chocar con otro Postgres instalado. Las próximas veces basta con:

```bash
docker start kustodia-db
```

### 5. Crear las tablas

```bash
npm run migrate
```

Verás `==> aplicando 001_init.sql`, `002_platform.sql`, `003_passkeys.sql` y al final `Migraciones al día.`

### 6. Arrancar la API y la web

En dos terminales:

```bash
npm run dev:api     # API en http://localhost:4000/api/v1
```

```bash
npm run dev:web     # Web en http://localhost:3000
```

Abre **http://localhost:3000**. La web redirige `/api` a la API automáticamente.

## Primeras cuentas

No existen usuarios ni contraseñas por defecto. Todas las cuentas las creas tú.

### Tu organización

1. Con `ALLOW_SIGNUP=true`, abre la web y entra en **Crear organización**.
2. Escribe el nombre, el sector, tu nombre, tu correo y una contraseña.
3. Ese primer usuario queda como **owner**. Desde **Ajustes** puede crear usuarios `admin`, `operador` o `consulta`.
4. En producción, cuando ya tengas tus organizaciones, cambia `ALLOW_SIGNUP=false` y reinicia la API.

Sectores disponibles: `educacion`, `empresa`, `salud`, `eventos`, `municipio`, `coworking` y `otro`.

### Super admin de la plataforma

El super admin ve todas las organizaciones, cambia su plan y su límite de activos, y puede suspenderlas.

```bash
SUPERADMIN_EMAIL=tu@correo.com \
SUPERADMIN_NAME="Tu nombre" \
SUPERADMIN_PASSWORD='una-clave-de-12-o-mas' \
npm run superadmin
```

Entra en **http://localhost:3000/plataforma**. Si vuelves a correr el comando con el mismo correo, se cambia la clave.

### Clave dinámica y Face ID / huella

- **Clave dinámica:** el login muestra 4 dígitos que la API cambia cada 45 segundos. Hay que copiarlos para entrar;
  cada clave sirve una sola vez. Frena robots y ataques automatizados. Se apaga con `DYNAMIC_CODE=false`.
- **Face ID / huella:** cada usuario lo activa en **Ajustes → Face ID / huella → Activar en este dispositivo**. Desde
  ahí, en el login aparece **Ingresar con Face ID / huella**, sin correo ni clave. Usa WebAuthn (passkeys): la
  biometría nunca sale del teléfono y la API solo guarda una llave pública.
- Face ID funciona en `localhost` y en sitios con **HTTPS**. En producción define `WEBAUTHN_RP_ID` y `WEBAUTHN_ORIGIN`
  con el dominio de Amplify; si cambias de dominio, cada usuario debe volver a activarlo.

### Instalar como app

- **iPhone / iPad:** abre la web en Safari → Compartir → **Agregar a inicio**.
- **Android:** Chrome → menú → **Instalar app**.
- **Computador:** Chrome o Edge → icono de instalar en la barra de direcciones.

La app instalada abre a pantalla completa, guarda la interfaz para abrir sin internet y el escáner sigue
encolando préstamos sin conexión.

## Pruebas y calidad

```bash
npm run typecheck   # Tipos en shared, api y web
npm run test        # shared, web y API contra un Postgres real
npm run build       # Compila la API y la web
```

Los tests de la API crean y borran su propia base de datos. Necesitan `TEST_DATABASE_URL` en el `.env`, con un
usuario que pueda crear bases, por ejemplo `postgres://kustodia:CLAVE@localhost:5433/postgres`.

La CI de GitHub (`.github/workflows/ci.yml`) levanta Postgres y ejecuta tipos, tests, build y gitleaks en cada push.

## Solución de problemas

| Síntoma | Causa | Solución |
|---|---|---|
| `ECONNREFUSED 127.0.0.1:5433` | La base de datos no está corriendo. | `docker start kustodia-db` |
| `password authentication failed` (código `28P01`) | La clave de `DATABASE_URL` no coincide con la del contenedor. | Iguala las claves en `.env`, o recrea el contenedor con `docker rm -f kustodia-db` y repite el paso 4. |
| `column "is_active" does not exist` o error 500 al iniciar sesión | Faltan migraciones. | `npm run migrate` |
| `API_JWT_SECRET debe tener al menos 32 caracteres` | Secreto vacío o corto. | Genera uno con `openssl rand -hex 32`. |
| `El registro de nuevas organizaciones está deshabilitado` | `ALLOW_SIGNUP=false`. | Ponlo en `true` y reinicia la API. |
| `Unsupported URL Type "workspace:"` | Versión vieja del repo. | Actualiza el repo y corre `npm install`. |
| Puerto 3000 o 4000 ocupado | Otro proceso lo usa. | Ciérralo o cambia `API_PORT`. |

## Despliegue en AWS

```text
 Navegador ──▶ AWS Amplify (web estática)
                   │  rewrite /api/*
                   ▼
              AWS App Runner (API en contenedor) ──▶ Amazon RDS (PostgreSQL 16)
```

### 1. Base de datos en Amazon RDS

1. Crea una instancia **PostgreSQL 16** en RDS.
2. Anota el endpoint, el usuario y la clave. Tu `DATABASE_URL` será
   `postgres://USUARIO:CLAVE@ENDPOINT:5432/kustodia`.
3. Permite el acceso desde App Runner en el grupo de seguridad (o usa un conector VPC).

### 2. API en AWS App Runner

Construye la imagen para la arquitectura de AWS y súbela a Amazon ECR:

```bash
docker build --platform linux/amd64 -f apps/api/Dockerfile -t kustodia-api .
docker tag kustodia-api:latest <CUENTA>.dkr.ecr.<REGION>.amazonaws.com/kustodia-api:latest
docker push <CUENTA>.dkr.ecr.<REGION>.amazonaws.com/kustodia-api:latest
```

> [!NOTE]
> En un Mac con chip Apple, `--platform linux/amd64` es obligatorio. Sin él, App Runner no puede arrancar la imagen.

Crea el servicio en App Runner con esa imagen y esta configuración:

| Ajuste | Valor |
|---|---|
| Puerto | `4000` |
| Health check | HTTP, ruta `/api/v1/health` |
| Variables | `DATABASE_URL`, `API_JWT_SECRET`, `API_JWT_EXPIRES_IN`, `ALLOW_SIGNUP`, `API_PORT=4000`, `WEBAUTHN_RP_ID` y `WEBAUTHN_ORIGIN` (dominio de Amplify) |

Al arrancar, la API aplica las migraciones sola. Para crear el super admin en AWS, ejecuta
`node dist/createSuperadmin.js` con las variables `SUPERADMIN_*` y la `DATABASE_URL` de RDS.

### 3. Web en AWS Amplify

1. Conecta el repositorio de GitHub en Amplify.
2. En **Build settings** usa estos valores. Si dejas el `amplify.yml` del repo, Amplify toma de ahí la
   configuración (modo monorepo con `AMPLIFY_MONOREPO_APP_ROOT=apps/web`) y el resultado es el mismo:

   | Ajuste | Valor |
   |---|---|
   | Carpeta raíz | `./` |
   | Instalar | `npm ci` |
   | Build | `npm run build -w apps/web` |
   | Carpeta de salida | `apps/web/dist` |

3. En **Rewrites and redirects** agrega estas reglas, en este orden:

   | Origen | Destino | Tipo |
   |---|---|---|
   | `/api/<*>` | `https://TU-API.awsapprunner.com/api/<*>` | `200 (Rewrite)` |
   | `</^[^.]+$\|\.(?!(css\|gif\|ico\|jpg\|js\|png\|txt\|svg\|woff\|woff2\|ttf\|map\|json\|webmanifest)$)([^.]+$)/>` | `/index.html` | `200 (Rewrite)` |

   La primera envía las llamadas de la web a la API, sin tocar CORS. La segunda deja que React maneje rutas
   como `/plataforma`.

### Alternativa: todo con Docker

En un servidor propio con Traefik, `docker compose up -d --build` levanta la base, la API y la web.

## Referencia de la API

Todas las rutas cuelgan de `/api/v1`.

| Área | Rutas principales |
|---|---|
| Sesión | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` |
| Organización | `GET/PATCH /organization`, `GET/POST/PATCH /users`, `GET/POST/PATCH /categories` |
| Activos | `GET/POST /assets`, `GET/PATCH /assets/:id`, `GET /assets/by-code/:code`, `POST /assets/:id/retire`, `GET /assets/:id/history` |
| Personas | `GET/POST /borrowers`, `POST /borrowers/import`, `GET/PATCH /borrowers/:id`, `GET /borrowers/by-code/:code` |
| Préstamos | `POST /loans/checkout`, `POST /loans/return`, `POST /loans/sync`, `GET /loans?status=open\|overdue\|closed`, `GET /loans/:id` |
| Reservas | `GET/POST /reservations`, `POST /reservations/:id/cancel` |
| Sanciones | `GET/POST /sanctions`, `POST /sanctions/:id/lift` |
| Mantenimiento | `POST /assets/:id/maintenance`, `POST /maintenance/:id/close`, `GET /maintenance` |
| Panel | `GET /dashboard` |
| Face ID / huella | `GET /auth/passkeys`, `POST /auth/passkeys/register/options`, `POST /auth/passkeys/register/verify`, `DELETE /auth/passkeys/:id`, `POST /auth/passkeys/login/options`, `POST /auth/passkeys/login/verify` |
| Clave dinámica | `POST /auth/dynamic-code` |
| Plataforma | `POST /platform/login`, `GET /platform/me`, `GET /platform/organizations`, `PATCH /platform/organizations/:id` |

**Roles:** `owner` (dueño), `admin`, `operador` (presta y devuelve) y `consulta` (solo lectura).

## Seguridad

- Contraseñas con bcrypt, sesiones JWT, bloqueo tras intentos fallidos y límite de peticiones en el login.
- Cada consulta se filtra por la organización del usuario; los tests verifican el aislamiento.
- El rol y el estado del usuario se leen de la base en cada petición: desactivar a alguien o suspender su
  organización corta el acceso al instante.
- La sesión del super admin está separada de la de las organizaciones y dura 4 horas.
- Ningún secreto va en el código: todo sale del `.env`, y la CI busca secretos con gitleaks.
