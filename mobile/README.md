# App de Kustodia (Android e iPhone)

| Dónde | Qué se usa hoy | Costo |
|---|---|---|
| Android | APK firmado de `android-twa/`, que se descarga desde la página principal | Gratis |
| iPhone | La web instalada desde Safari con **Agregar a inicio** | Gratis |
| Google Play | El `.aab` de `android-twa/` | 25 USD, una vez |
| App Store | El proyecto `ios/` (Capacitor), sin publicar | 99 USD al año |

## Android: `android-twa/`

Abre https://kustodia.dunamis.host a pantalla completa con el navegador del teléfono (Trusted Web Activity). Los cambios
de la web llegan solos: **solo hay que compilar otro APK si cambian el nombre, el ícono, el dominio o la versión de Android**.
La huella, las descargas y el modo sin internet son los del navegador.

Compilar (Java 21 y el SDK de Android 36, con `ANDROID_HOME` definido):

```bash
cd mobile/android-twa
./gradlew assembleRelease bundleRelease
cp app/build/outputs/apk/release/app-release.apk ../../apps/web/public/descargas/kustodia.apk
```

Antes de cada versión nueva sube `versionCode` y `versionName` en `app/build.gradle`.

- **Llave de firma**: `mobile/firma/` (`kustodia.jks` y `firma.properties`), fuera de git. Guarda una copia segura: sin ella
  no se puede actualizar la app instalada.
- **Enlace con el dominio**: `apps/web/public/.well-known/assetlinks.json` lleva la huella SHA-256 de esa llave. Sin ese
  archivo publicado la app funciona, pero muestra la barra del navegador. Google Play firma con su propia llave: al
  publicar allí hay que agregar también esa huella.
- Al tener ficha en una tienda, define `PLAY_STORE_URL` o `APP_STORE_URL` y los botones de la página cambian solos.

## Capacitor (`ios/` y `android/`)

Alternativa con la web empaquetada dentro de la app, necesaria para la App Store. En Android usa el mismo identificador que
`android-twa/`, así que no se pueden tener las dos instaladas.

### Qué necesitas

- Node 22 o más nuevo.
- iOS: un Mac con Xcode. Para publicar, una cuenta de Apple Developer.
- Android: Android Studio y **Java 21** (Gradle 8.14 no funciona con Java 25 o 27).

### Compilar

La app no comparte dominio con la API, así que hay que decirle dónde está al compilar:

```bash
cd mobile
npm install
KUSTODIA_API_URL=https://api.tuempresa.com npm run ios      # abre Xcode
KUSTODIA_API_URL=https://api.tuempresa.com npm run android  # abre Android Studio
```

En la API agrega los orígenes de la app a `API_CORS_ORIGIN` (separados por coma):

```
API_CORS_ORIGIN=https://tu-web.com,capacitor://localhost,https://localhost
```

`capacitor://localhost` es la app de iPhone y `https://localhost` la de Android.

Para probar en el simulador de iPhone contra la API de tu Mac sirve `KUSTODIA_API_URL=http://localhost:4000`. Android no acepta una API sin https: usa una de pruebas con certificado.

### Permisos

- Cámara: escanear QR, códigos de barras y carnets, y tomar fotos (en `Info.plist` y `AndroidManifest.xml`).
- Ubicación mientras se usa: solo si la organización activa guardar dónde se presta.

### Antes de publicar en las tiendas

- Cambia `appId` en `capacitor.config.json` (hoy `co.kustodia.app`) por uno tuyo; no se puede cambiar después de publicar.
- Pon el ícono y la pantalla de inicio (`npx @capacitor/assets generate` con un ícono de 1024 px).
- Firma: en Xcode elige tu equipo; en Android crea una llave de firma y guárdala fuera del repositorio.
- Apple suele rechazar apps que son solo una web. Kustodia usa cámara y ubicación, que ayuda, pero cuenta con que la revisión pida más funciones propias del teléfono.
- El modo sin internet de la web usa un service worker, que dentro de la app no se instala. Las operaciones pendientes se guardan igual en el teléfono y se envían al volver la conexión.
