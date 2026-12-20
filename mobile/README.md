# App nativa de Kustodia (iOS y Android)

Es la misma web de `apps/web` dentro de [Capacitor](https://capacitorjs.com) 8. No hay otro código que mantener: cada cambio en la web llega a la app al volver a compilarla.

## Qué necesitas

- Node 22 o más nuevo.
- iOS: un Mac con Xcode. Para publicar, una cuenta de Apple Developer.
- Android: Android Studio y **Java 21** (Gradle 8.14 no funciona con Java 25 o 27).

## Compilar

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

## Permisos

- Cámara: escanear QR, códigos de barras y carnets, y tomar fotos (en `Info.plist` y `AndroidManifest.xml`).
- Ubicación mientras se usa: solo si la organización activa guardar dónde se presta.

## Antes de publicar en las tiendas

- Cambia `appId` en `capacitor.config.json` (hoy `co.kustodia.app`) por uno tuyo; no se puede cambiar después de publicar.
- Pon el ícono y la pantalla de inicio (`npx @capacitor/assets generate` con un ícono de 1024 px).
- Firma: en Xcode elige tu equipo; en Android crea una llave de firma y guárdala fuera del repositorio.
- Apple suele rechazar apps que son solo una web. Kustodia usa cámara y ubicación, que ayuda, pero cuenta con que la revisión pida más funciones propias del teléfono.
- El modo sin internet de la web usa un service worker, que dentro de la app no se instala. Las operaciones pendientes se guardan igual en el teléfono y se envían al volver la conexión.
