# Kustodia para escritorio

App de Windows, macOS y Linux hecha con [Electron](https://www.electronjs.org). Abre Kustodia en su propia ventana y usa
el mismo servidor que la web y el celular, así que los tres muestran siempre los mismos datos.

Además de la web, agrega: menú en español con atajos (Ctrl+1 a Ctrl+5), impresión, una sola ventana que recuerda su tamaño,
permiso de cámara solo para Kustodia, enlaces externos en el navegador del sistema y una pantalla de «sin conexión» que
reintenta sola.

## Instalar

En Windows, descarga de [Releases](https://github.com/wiston10/kustodia/releases) uno de los dos archivos:

- `Kustodia-Instalador-1.0.0.exe`: instala la app y crea el acceso directo.
- `Kustodia-Portable-1.0.0.exe`: se abre sin instalar nada.

La app no está firmada con un certificado de pago. Windows puede mostrar «Windows protegió su PC»: elige
**Más información → Ejecutar de todas formas**. En macOS, la primera vez ábrela desde **Ajustes del Sistema →
Privacidad y seguridad → Abrir de todas formas**.

## Desarrollar

Requiere Node 22 o más nuevo.

```bash
cd desktop
npm install
npm start                                      # abre kustodia.dunamis.host
KUSTODIA_URL=http://localhost:3000 npm start   # abre tu servidor local
npm test                                       # pruebas (no necesitan npm install)
```

`KUSTODIA_URL` también sirve con la app instalada, para una organización con su propio servidor. Solo acepta `https`, salvo
en `localhost`.

## Crear los instaladores

| Comando | Resultado en `dist/` | Dónde se corre |
|---|---|---|
| `npm run dist:win` | instalador y portable `.exe` | Windows (en Linux pide Wine) |
| `npm run dist:mac` | `.dmg` para Intel y Apple Silicon | macOS |
| `npm run dist:linux` | `.AppImage` | Linux |

GitHub los crea solo: al subir una etiqueta `v1.0.0`, `.github/workflows/instaladores.yml` compila los tres sistemas y
publica los archivos, junto con el APK, en Releases. No se guardan en git porque el instalador supera los 100 MB que GitHub
admite por archivo.

## Seguridad

La ventana trata la web como contenido remoto: `nodeIntegration` apagado, `contextIsolation` y `sandbox` encendidos. Solo
Kustodia y las páginas de pago de Wompi y Stripe se abren dentro; `file:`, `javascript:` y otros protocolos se bloquean. Las
reglas están en `src/navegacion.cjs`, con sus pruebas en `test/`.
