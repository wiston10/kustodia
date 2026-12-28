<div align="center">

# Kustodia

**Préstamo y custodia de activos con QR.**
Para cualquier organización que presta cosas y necesita saber, en todo momento, quién las tiene.

`React 19` · `Fastify 5` · `MySQL / MariaDB 10.11` · `TypeScript` · `npm workspaces`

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
7. [Despliegue en Hostinger](#despliegue-en-hostinger)
8. [Cobro en línea](#cobro-en-línea)
9. [Avisos](#avisos)
10. [Funciones avanzadas](#funciones-avanzadas)
11. [API pública y webhooks](#api-pública-y-webhooks)
12. [Referencia de la API](#referencia-de-la-api)
13. [Seguridad](#seguridad)

## Qué hace

| Función | Detalle |
|---|---|
| **QR por activo y por persona** | `A:<código>` y `P:<código>`. Préstamo y devolución en dos escaneos desde el celular. |
| **Funciona sin internet** | La app abre sin conexión, reconoce activos y personas con una copia local, guarda las operaciones y las sincroniza al volver, sin duplicarlas. |
| **Reglas por organización** | Máximo de préstamos por persona, minutos de gracia y bloqueo automático por retraso. |
| **Reservas** | Calendario mensual. Impiden que otra persona se lleve el activo en ese horario. |
| **Fotos, daños y firma** | Fotos al entregar y al recibir, lista de daños y firma de quien recibe, obligatorias por categoría si se quiere. Todo queda en un acta imprimible. |
| **Mantenimiento** | Lo que vuelve dañado pasa solo a mantenimiento, con registro de arreglo, taller, fotos y costo. |
| **Varias sedes** | Activos por sede y traslados con despacho y recepción, completa o por partes. |
| **Avisos** | Correo y WhatsApp antes y después del vencimiento. |
| **Informes** | Métricas de uso, retrasos y pérdidas; descargas en Excel y PDF; registro de quién hizo qué. |
| **Importación** | Activos y personas desde Excel o CSV, con revisión antes de guardar. |
| **Registro y pagos** | Cada cliente crea su cuenta, prueba gratis y paga con Wompi o Stripe. |
| **Integraciones** | API con llaves y permisos, y webhooks firmados. |
| **Historial completo** | Quién tuvo cada activo, cuándo y en qué estado lo devolvió. |
| **Multi-organización** | Plantillas por sector, límite de activos por plan y consola de super admin. |
| **Acceso seguro** | Clave dinámica de 4 dígitos en el login y entrada con Face ID, Touch ID o huella. |
| **App instalable** | Se instala en iPhone, Android y computador desde el navegador y abre sin conexión. |

## Estructura del proyecto

```text
kustodia/
├── apps/
│   ├── api/          API REST (Fastify + TypeScript + MySQL)
│   └── web/          Aplicación React: panel, escáner con cámara, activos, personas, ajustes
├── desktop/          App de escritorio (Electron) para Windows, macOS y Linux
├── mobile/           App móvil para Android y iPhone
├── packages/
│   └── shared/       Tipos, reglas de préstamo, plantillas por sector y formato del QR
├── db/migrations/    Migraciones SQL, se aplican en orden
├── calidad/          Script que mide complejidad, duplicación y cobertura
├── docs/proyecto/    Diagramas UML, código limpio, normas ISO, pruebas y métricas
├── amplify.yml       Build de la web en AWS Amplify
└── .env.example      Plantilla de variables de entorno (el .env real nunca se sube)
```

## Instalación local paso a paso

### 1. Requisitos

| Herramienta | Versión | Para qué |
|---|---|---|
| [Node.js](https://nodejs.org) | 22 LTS (mínimo 20.6) | Ejecutar la API y la web. Trae `npm`. |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) | Reciente | Levantar MariaDB (MySQL) sin instalarla. |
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
openssl rand -hex 16     # para DB_PASSWORD
```

Las variables principales:

| Variable | Ejemplo | Descripción |
|---|---|---|
| `DB_USER` | `kustodia` | Usuario de la base de datos. |
| `DB_PASSWORD` | *(generada)* | Clave de la base de datos. |
| `DB_NAME` | `kustodia` | Nombre de la base de datos. |
| `DATABASE_URL` | `mysql://kustodia:CLAVE@127.0.0.1:3307/kustodia` | Debe usar **el mismo usuario y clave** de arriba. |
| `API_PORT` | `4000` | Puerto de la API. |
| `API_JWT_SECRET` | *(generado)* | Firma las sesiones. Nunca lo compartas. |
| `API_JWT_EXPIRES_IN` | `12h` | Duración de la sesión. |
| `ALLOW_SIGNUP` | `true` | Permite registrar organizaciones nuevas. |
| `DYNAMIC_CODE` | `true` | Pide la clave dinámica de 4 dígitos en el login. |
| `WEBAUTHN_RP_ID` | `localhost` | Dominio de la web para Face ID / huella, sin `https://`. |
| `WEBAUTHN_ORIGIN` | `http://localhost:3000` | URL exacta de la web (varias separadas por coma). |

> [!IMPORTANT]
> El archivo `.env` está en `.gitignore` y **nunca** debe subirse al repositorio.

### 4. Levantar MariaDB (MySQL) con Docker

```bash
source .env && docker run -d --name kustodia-db \
  -e MARIADB_USER=$DB_USER \
  -e MARIADB_PASSWORD=$DB_PASSWORD \
  -e MARIADB_DATABASE=$DB_NAME \
  -e MARIADB_ROOT_PASSWORD=$DB_PASSWORD \
  -p 3307:3306 mariadb:10.11 --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci
```

Usamos el puerto **3307** de tu equipo para no chocar con otro MySQL instalado. Es la misma base que usa el hosting
compartido de Hostinger. Las próximas veces basta con:

```bash
docker start kustodia-db
```

### 5. Crear las tablas

```bash
npm run migrate
```

Verás `==> aplicando 001_init.sql` y las que siguen, y al final `Migraciones al día.`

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
SUPERADMIN_NAME=cuenta \
SUPERADMIN_PASSWORD=contrasena \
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
  con el dominio del sitio; si cambias de dominio, cada usuario debe volver a activarlo.

### Instalar como app

- **iPhone / iPad:** abre la web en Safari → Compartir → **Agregar a inicio**.
- **Android:** Chrome → menú → **Instalar app**.
- **Computador:** Chrome o Edge → icono de instalar en la barra de direcciones.

La app instalada abre a pantalla completa, guarda la interfaz para abrir sin internet y el escáner sigue
encolando préstamos sin conexión.

## Pruebas y calidad

```bash
npm run typecheck   # Tipos en shared, api y web
npm run test        # shared, web y API contra una MariaDB real
npm run build       # Compila la API y la web
npm run coverage    # Pruebas con cobertura (deja el detalle en coverage/ de cada paquete)
npm test --prefix desktop   # App de escritorio
```

Los tests de la API crean y borran su propia base de datos. Necesitan `TEST_DATABASE_URL` en el `.env`, con un
usuario que pueda crear bases, por ejemplo `mysql://root:CLAVE@127.0.0.1:3307/mysql` (con el contenedor del paso 4, la clave
de root es la misma `DB_PASSWORD`).

La CI de GitHub (`.github/workflows/ci.yml`) corre en cada push y en cada pull request: levanta MariaDB, instala, revisa
tipos, ejecuta las pruebas, compila la API y la web, busca claves filtradas con gitleaks y construye las imágenes Docker.

## Solución de problemas

| Síntoma | Causa | Solución |
|---|---|---|
| `ECONNREFUSED 127.0.0.1:3307` | La base de datos no está corriendo. | `docker start kustodia-db` |
| `Access denied for user` (código `ER_ACCESS_DENIED_ERROR`) | La clave de `DATABASE_URL` no coincide con la del contenedor. | Iguala las claves en `.env`, o recrea el contenedor con `docker rm -f kustodia-db` y repite el paso 4. |
| `Unknown column` o error 500 al iniciar sesión | Faltan migraciones. | `npm run migrate` |
| `API_JWT_SECRET debe tener al menos 32 caracteres` | Secreto vacío o corto. | Genera uno con `openssl rand -hex 32`. |
| `El registro de nuevas organizaciones está deshabilitado` | `ALLOW_SIGNUP=false`. | Ponlo en `true` y reinicia la API. |
| `Unsupported URL Type "workspace:"` | Versión vieja del repo. | Actualiza el repo y corre `npm install`. |
| Puerto 3000 o 4000 ocupado | Otro proceso lo usa. | Ciérralo o cambia `API_PORT`. |

## Despliegue en Hostinger

Kustodia corre como **un solo sitio Node.js** en un plan de hosting compartido (Business o superior, sin VPS).
El mismo proceso sirve la API y la web, y usa la base MySQL (MariaDB) del plan.

```text
 Navegador ──▶ kustodia.tudominio.com (sitio Node.js)
                   ├─ /api/*  → API (Fastify)
                   └─ el resto → web (React) ──▶ MySQL del plan (127.0.0.1:3306)
 Cron de Hostinger (cada 5 min) ──▶ POST /api/v1/internal/jobs
```

Instalación en vivo: **https://kustodia.dunamis.host**.

### 1. Armar el paquete

```bash
node scripts/hostinger-paquete.mjs
```

Deja en `deploy/hostinger/` la API compilada, la web, las migraciones y un `package.json` mínimo. La carpeta
no se versiona. La entrada del sitio es `dist/start.cjs`, porque el servidor de Hostinger carga la app con
`require()`.

### 2. Crear el sitio y la base

1. En hPanel crea el sitio (o subdominio) como **Node.js**, con Node 22.
2. En **Bases de datos** crea una base MySQL y su usuario para ese sitio. Si la creas desde el asistente
   del sitio, Hostinger agrega solo `DATABASE_URL` y las variables `DB_*`. Si no, agrega
   `DATABASE_URL=mysql://USUARIO:CLAVE@127.0.0.1:3306/BASE`. Usa `127.0.0.1`, no `localhost`.

### 3. Variables del sitio

En **Node.js → Variables de entorno**:

| Variable | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `WEB_DIST_DIR` | `web` (la API sirve la web) |
| `MIGRATE_ON_START` | `true` (crea y actualiza las tablas al arrancar) |
| `JOBS_IN_PROCESS` | `false` (el sitio duerme cuando no hay visitas; las tareas las corre el cron) |
| `JOBS_TOKEN` | clave larga y aleatoria, al menos 32 caracteres |
| `API_JWT_SECRET` | clave larga y aleatoria, al menos 32 caracteres |
| `APP_URL`, `WEBAUTHN_ORIGIN` | `https://kustodia.tudominio.com` |
| `WEBAUTHN_RP_ID` | `kustodia.tudominio.com` |
| `ALLOW_SIGNUP`, `DYNAMIC_CODE` | `true` o `false` |

Más las de [cobro](#cobro-en-línea) y [avisos](#avisos) que uses. Genera las claves con `openssl rand -hex 32`.
No las guardes en el repositorio.

### 4. Subir

Sube el contenido de `deploy/hostinger/` (desde hPanel o con el CLI de Hostinger). Hostinger corre
`npm install` y arranca `dist/start.cjs`. La primera vez el arranque tarda unos segundos más, mientras crea
las tablas.

### 5. Cron de tareas

En **Avanzado → Cron jobs**, cada 5 minutos:

```bash
curl -fsS -m 100 -X POST -H 'x-jobs-token: TU_JOBS_TOKEN' https://kustodia.tudominio.com/api/v1/internal/jobs
```

Corre el vencimiento de planes, los avisos, los webhooks y la limpieza de fotos y posiciones. Sin la clave
responde 401.

### 6. Super admin

Desde tu equipo, con acceso remoto a la base activado en hPanel (**Bases de datos → MySQL remoto**):

```bash
DATABASE_URL=mysql://USUARIO:CLAVE@srvNNNN.hstgr.io:3306/BASE SUPERADMIN_EMAIL=... SUPERADMIN_PASSWORD=... SUPERADMIN_NAME=... npm run superadmin -w @kustodia/api
```

Desactiva el acceso remoto al terminar.

### Pasar datos de una instalación vieja con Postgres

Si ya tenías Kustodia con Postgres, `scripts/postgres-a-mysql.mjs` copia los datos una sola vez: primero `exportar` desde
el contenedor de Postgres a archivos JSON, y luego `importar` en la MySQL nueva (ya migrada y vacía). Las instrucciones
están al inicio del script.

### Alternativa: todo con Docker

En un servidor propio con Traefik, `docker compose up -d --build` levanta la base, la API y la web.

Para probarlo en tu equipo, en http://localhost:3000 y con pagos simulados:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

La API usa dos redes: `kustodia_internal`, donde está la base, y `salida`, que solo le sirve para llegar a internet (pagos, avisos y
webhooks).

> [!NOTE]
> La API corre tareas cada minuto: vence planes, envía avisos y entrega webhooks. En un hosting que duerme la app sin
> tráfico, como Hostinger, apágalas con `JOBS_IN_PROCESS=false` y córrelas con el [cron de tareas](#5-cron-de-tareas).

## Cobro en línea

Los planes están en `packages/shared/src/plans.ts` y los precios se cambian con `PLAN_PRICES_COP`. La prueba gratis dura
14 días. Al vencer un plan hay 3 días de gracia y luego la organización pasa a Gratis: no se borra nada, solo deja de
poder agregar activos por encima de su límite.

| Variable | Para qué |
|---|---|
| `APP_URL` | Dirección pública de la web. Los pagos regresan ahí. |
| `BILLING_SIMULATED` | `true` aprueba todos los pagos sin cobrar. Solo para probar: con claves reales la API no arranca. |
| `WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET` | Panel de Wompi, sección de desarrolladores. Con claves `pub_test_` es modo de prueba. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Panel de Stripe. Con claves `sk_test_` es modo de prueba. |

Configura estas direcciones en cada pasarela:

- Wompi, URL de eventos: `{APP_URL}/api/v1/billing/webhooks/wompi`
- Stripe, webhook: `{APP_URL}/api/v1/billing/webhooks/stripe`

Wompi cobra un mes cada vez que el cliente paga. Stripe renueva solo.

## Lector de carnet

En **Escanear** y en **Personas → Leer carnet** se puede identificar a alguien de tres maneras:

- **Cámara:** lee QR y códigos de barras (Code 128, Code 39, Codabar, EAN, PDF417 y otros). De la cédula colombiana con
  código PDF417 toma solo el documento y el nombre; la fecha de nacimiento, el RH y las huellas no se leen ni se guardan.
- **Lector USB o Bluetooth:** cualquiera que funcione como teclado y termine con Enter. No hay que tocar ningún campo.
- **Foto:** lee el nombre, el documento y el programa impresos. El reconocimiento corre en el navegador (archivos en
  `/ocr`, unos 6 MB la primera vez): la foto no sale del equipo. Siempre hay que revisar los datos antes de guardar.

Si el número del carnet no es el documento, queda en `cardCode` y sirve igual para prestar. Un carnet desconocido se puede
vincular a una persona que ya existe. La cámara exige `https` (o `localhost`).

## Avisos

Cada organización los enciende en **Ajustes → Avisos** y elige con cuánta anticipación. Con `NOTIFY_MODE=simulado` quedan
registrados pero no sale ningún mensaje; con `NOTIFY_MODE=real` se envían.

- **Correo:** completa `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `SMTP_FROM`.
- **WhatsApp:** usa la API oficial de Meta (`WHATSAPP_TOKEN` y `WHATSAPP_PHONE_ID`). Meta exige dos plantillas aprobadas,
  con cuatro parámetros en este orden: persona, activo, fecha y organización.

  | Plantilla | Texto sugerido |
  |---|---|
  | `kustodia_por_vencer` | Hola, {{1}}. Recuerda devolver {{2}} a más tardar el {{3}}. Gracias, {{4}}. |
  | `kustodia_vencido` | Hola, {{1}}. La devolución de {{2}} venció el {{3}}. Devuélvelo cuanto antes a {{4}}. |

Las personas deben haber aceptado recibir mensajes: pide esa autorización al registrarlas.

## Funciones avanzadas

Todo lo que depende de hardware o de servicios de otros tiene un **modo simulado** para probar sin comprar nada.

### Control

- **Aprobaciones:** en las categorías que lo exigen, el préstamo necesita una solicitud aprobada por quien tenga permiso.
- **Foto de quien recoge:** se puede exigir por categoría; se guarda con el préstamo.

### Autoservicio

- **Portal del prestatario** (`/portal/<organización>`): cada persona entra con un enlace mágico, ve lo que tiene, pide
  activos, reporta daños y maneja sus datos personales.
- **Kiosco** (`/kiosco`): una tablet en el mostrador donde la persona se identifica con su carnet y presta o devuelve sola.
  Se activa en **Sedes**.

### Inteligencia

- **Predicción de retrasos y pérdidas** y **sugerencia de compras**, calculadas con el historial, sin IA externa.
- **Asistente:** responde preguntas como "¿quién tiene el portátil 23?". Sin `ANTHROPIC_API_KEY` funciona en modo básico,
  sin enviar datos a nadie. Con la clave, cada organización decide en **Ajustes** si lo enciende, y hay un tope diario.

### Ubicación

En **Ubicación** se dibujan zonas (un punto y un radio) y se avisa por correo cuando un activo sale de ellas.

- Al prestar y devolver se puede guardar dónde estaba el teléfono, si la organización lo activa.
- **Rastreadores GPS o Bluetooth:** cada uno recibe un token `trk_…` (se muestra una sola vez) y envía posiciones a
  `POST /api/v1/trackers/ingest` con `Authorization: Bearer trk_…`. Los AirTag no sirven: Apple no deja leer su posición.
- Las posiciones se borran solas después de los días que elija la organización.

### Lockers inteligentes

En **Sedes** se registra cada locker y qué activo va en cada puerta. Con el driver `http`, Kustodia envía a la
dirección del locker un POST firmado igual que los webhooks (evento `locker.abrir`); con `simulado` solo lo registra. El
kiosco abre la puerta al prestar o devolver y deja reintentar si falla.

### Marca blanca

En **Ajustes → Tu marca**: nombre, logo (PNG, JPG o WebP) y color. El color debe tener buen contraste sobre blanco. Se ve
en la app, el portal y el kiosco.

**Dominio propio:** el super admin lo asigna en la consola de la plataforma. Antes hay que apuntar el dominio al servidor
de la web y ponerle certificado (en Hostinger, agregando el dominio al sitio Node.js). Con dominio propio la pantalla de entrada sale con
la marca de la organización.

### Datos personales (Habeas Data)

Herramientas para cumplir la Ley 1581 de 2012 en **Ajustes → Datos personales**. **No es un sello oficial ni reemplaza a un
abogado.**

- Política de tratamiento con un borrador en español; se publica en `/privacidad/<organización>` con su versión.
- Autorización de cada persona, en el portal o registrada por el personal, con representante legal para menores. Se
  puede exigir antes de prestar. Al publicar una versión que cambia los fines se puede pedir de nuevo.
- Solicitudes de consulta (10 días hábiles), corrección, supresión y revocación (15 días hábiles), con su fecha límite.
  Las fechas solo saltan fines de semana: si hay festivos, el plazo real es un poco más largo.
- Copia de los datos de una persona en JSON y **anonimización**, que borra nombre, documento, contacto, fotos, firmas y
  notas también del registro de auditoría.
- Borrado automático de firmas y fotos de personas pasado el tiempo que se elija.
- Si los activos de la organización superan 100.000 UVT, también hay que registrar las bases de datos ante la SIC.

### App de escritorio

La carpeta `desktop/` tiene la app de Windows, macOS y Linux. Los instaladores se descargan de
[Releases](https://github.com/wiston10/kustodia/releases). Ver [desktop/README.md](desktop/README.md).

### App para iPhone y Android

La carpeta `mobile/` empaqueta la web con Capacitor. Ver [mobile/README.md](mobile/README.md).

## API pública y webhooks

En **Ajustes → API para otros sistemas** se crean llaves con uno de tres permisos: lectura, operación o gestión. Ninguna
puede tocar el equipo, los pagos, las reglas, las llaves ni los webhooks.

```bash
curl -H "Authorization: Bearer $KUSTODIA_API_KEY" https://tu-dominio/api/v1/assets
```

La descripción completa está en `/api/v1/openapi.json`. Cada llave admite 120 peticiones por minuto (por cada copia de la API).

Los webhooks hacen `POST` con JSON a tu servidor:

```json
{
  "id": "evt_120",
  "evento": "prestamo.creado",
  "version": 1,
  "entidad": "prestamo",
  "entidadId": "…",
  "fecha": "2026-12-16T15:00:00.000Z",
  "datos": {
    "activo": { "id": "…", "codigo": "PORT-0001", "nombre": "Portátil" },
    "persona": { "id": "…", "codigo": "1001", "nombre": "Ana" },
    "prestamoId": "…",
    "detalle": {}
  }
}
```

Si tu sistema prefiere leer en vez de recibir, `GET /api/v1/events?after=<último id>` entrega los mismos eventos en
orden (ver [eventos.md](docs/eventos.md)).

La cabecera `X-Kustodia-Signature` trae `t=<segundos>,v1=<firma>`. Compruébala con el secreto que se muestra al crear el
webhook, sobre el cuerpo tal como llegó:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function esDeKustodia(cabecera, cuerpo, secreto) {
  const { t, v1 } = Object.fromEntries(cabecera.split(',').map((p) => p.split('=')));
  const firma = createHmac('sha256', secreto).update(`${t}.${cuerpo}`).digest();
  const recibida = Buffer.from(v1, 'hex');
  const reciente = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  return reciente && recibida.length === firma.length && timingSafeEqual(recibida, firma);
}
```

Responde con un código 2xx en menos de 10 segundos. Si no, se reintenta 7 veces durante casi dos días. Un mismo aviso puede
llegar más de una vez y en otro orden: usa `id` para no procesarlo dos veces. Tras 5 avisos seguidos sin entregar, el
webhook se apaga solo. Las direcciones deben ser `https` y públicas; `WEBHOOKS_ALLOW_PRIVATE=true` lo permite en desarrollo.

## Referencia de la API

Todas las rutas cuelgan de `/api/v1`.

| Área | Rutas principales |
|---|---|
| Sesión | `POST /auth/register`, `POST /auth/login`, `GET /auth/me` |
| Organización | `GET/PATCH /organization`, `GET/POST/PATCH /users`, `GET/POST/PATCH /categories` |
| Activos | `GET/POST /assets`, `GET/PATCH /assets/:id`, `GET /assets/by-code/:code`, `POST /assets/import`, `POST /assets/:id/retire`, `GET /assets/:id/history` |
| Personas | `GET/POST /borrowers`, `POST /borrowers/import`, `GET/PATCH /borrowers/:id`, `GET /borrowers/by-code/:code` |
| Préstamos | `POST /loans/checkout`, `POST /loans/return`, `POST /loans/sync`, `GET /loans?status=open\|overdue\|closed`, `GET /loans/:id` |
| Reservas | `GET /calendar`, `GET/POST /reservations`, `POST /reservations/:id/cancel` |
| Sanciones | `GET/POST /sanctions`, `POST /sanctions/:id/lift` |
| Mantenimiento | `POST /assets/:id/maintenance`, `POST /maintenance/:id/close`, `GET /maintenance`, `GET /assets/:id/maintenance` |
| Panel e informes | `GET /dashboard`, `GET /metrics`, `GET /reports/:type?format=xlsx\|pdf`, `GET /audit` |
| Sedes | `GET/POST /sites`, `PATCH /sites/:id`, `GET/POST /transfers`, `POST /transfers/:id/receive`, `POST /transfers/:id/cancel` |
| Cobro | `GET /public/plans`, `GET /billing`, `POST /billing/trial`, `POST /billing/checkout`, `POST /billing/confirm`, `POST /billing/change-plan`, `POST /billing/portal` |
| Avisos | `GET/PATCH /notifications/settings`, `POST /notifications/test`, `GET /notifications` |
| Integraciones | `GET/POST /api-keys`, `DELETE /api-keys/:id`, `GET/POST /webhooks`, `PATCH/DELETE /webhooks/:id`, `POST /webhooks/:id/test`, `GET /webhooks/:id/deliveries`, `GET /openapi.json` |
| Sin conexión | `GET /offline/snapshot`, `POST /loans/sync` |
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
- Cada cambio queda en un registro de auditoría que la base de datos no deja editar ni borrar. No guarda claves, fotos ni firmas.
- De las llaves de API solo se guarda su huella (SHA-256). Una llave nunca puede más que quien la creó.
- Los webhooks no pueden apuntar a la red interna ni siguen redirecciones.
- La copia para trabajar sin conexión solo lleva códigos y nombres, y se borra al salir.
- Ningún secreto va en el código: todo sale del `.env`, y la CI busca secretos con gitleaks.
- Cada usuario puede cerrar su sesión en todos sus equipos (Ajustes → Sesiones), y el dueño o un administrador puede cerrar
  las de alguien del equipo. El super admin también puede cerrar las suyas.
- La web se sirve con una política de contenido (CSP) que solo deja correr scripts del propio sitio.
- Los cambios comerciales que hace el super admin (plan, límites, excepciones, suspensión) piden motivo y quedan en un
  registro comercial con el antes y el después.

## Documentación del proyecto de calidad

- [Diagramas UML](docs/proyecto/uml.md)
- [Informe de código limpio](docs/proyecto/codigo-limpio.md)
- [Normas ISO 9001, 27001, 25010 y 29119](docs/proyecto/normas-iso.md)
- [Plan y evidencias de pruebas](docs/proyecto/pruebas.md)
- [Reporte métrico](docs/proyecto/reporte-metrico.md)

## Documentación técnica

- [Arquitectura](docs/arquitectura.md)
- [Planes y capacidades (entitlements)](docs/planes-y-entitlements.md)
- [Definiciones de métricas](docs/metricas.md)
- [Sistema de diseño de la web](docs/design-system.md)
- [Ciclo de vida y valor del activo](docs/ciclo-de-vida.md)
- [Incidencias](docs/incidencias.md)
- [Aprobaciones en varios niveles](docs/aprobaciones.md)
- [Eventos de dominio](docs/eventos.md)
- [Indicadores entre sedes](docs/indicadores.md)
- [Asistente: anomalías y resumen semanal](docs/asistente.md)
- [Consola comercial](docs/consola-comercial.md)
- [Reglas automáticas](docs/reglas.md)
