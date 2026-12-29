# Proxyboy

Proxy de debugging HTTP/HTTPS multiplataforma (macOS, Windows y Linux), inspirado en Proxyman.
Hecho con **Electron + Node.js**, sin servicios externos: todo corre en tu máquina.

![Proxyboy: requests agrupados por app, con el inspector abajo](docs/screenshots/main.png)

**Contenido:** [Funcionalidades](#funcionalidades) · [Instalación](#instalación) · [Primeros pasos](#primeros-pasos) ·
[Simulador de iOS](#simulador-de-ios) · [Emulador Android](#emulador-android-o-teléfono-por-usb) ·
[Celular por Wi-Fi](#celular-por-wi-fi) · [Reglas](#reglas) · [Escenarios](#escenarios) · [Consola](#consola) · [Tests](#tests)

## Funcionalidades

- **Captura HTTP y HTTPS** (MITM con CA local generada en tu equipo).
- **SSL Proxying por dominio** con comodines (`*.example.com`) o para todo; el resto pasa como túnel sin descifrar.
- **Inspector** de request/response lado a lado: headers, query, body (Pretty JSON / Raw / Hex / imágenes), cookies, raw y timing. Descomprime gzip, deflate, br y zstd.
- **Apps**: cada request muestra qué app lo hizo, con su ícono (Chrome, Slack, curl…). Las apps del **simulador de iOS** aparecen con su nombre, ícono y dispositivo (ej. "Mi App · iPhone 17 Pro · iOS 26.2"). Los celulares conectados por Wi-Fi se identifican por User-Agent.
- **Tabla configurable como Proxyman**: clic en una columna para ordenar (asc/desc), arrastrar para moverla, arrastrar el borde para cambiar el ancho (doble clic lo restablece) y clic derecho en el encabezado para elegir columnas (URL, Host, Path, Cliente, Code, Estado, Fecha, Hora, Duración, tamaños, SSL, Editado, IPs, Query GraphQL…). Se recuerda entre sesiones.
- **Sidebar** con Apps (expandibles por dominio), dominios, fijados, filtros por tipo (JSON, imágenes, errores…) y búsqueda (`-texto` excluye).
- **Repetir** y **Editar y repetir** (doble clic), **Nuevo request** (⌘/Ctrl+N).
- **Copiar como cURL**, copiar URL/body, **exportar HAR**.
- **HTTP/2** hacia el cliente y hacia el servidor (negociado por ALPN), con trailers: funciona con **gRPC**.
- **Vista Protobuf / gRPC sin esquema**: decodifica los mensajes (campos numerados, anidados, repetidos).
- **WebSockets**: se ven los mensajes enviados/recibidos (JSON formateado, binarios en hex).
- **Comparar** dos requests (diff de request y response).
- **Reglas** (⌘/Ctrl+⌥+L), todas con método + URL con comodines:
  - **Map Local**: mockeá respuestas (status, headers, body). Se puede crear desde un request capturado.
  - **Map Remote**: redirigí requests a otro servidor (ej. `https://api.example.com/*` → `http://localhost:8080`).
  - **Breakpoints**: pausá el request y/o la response para editar método, URL, status, headers y body antes de seguir, o abortar.
  - **Scripts**: JavaScript con `onRequest` / `onResponse` que modifica el tráfico al vuelo; `console.log` aparece en la pestaña Info.
  - **Block List**: corta conexiones a URLs que coincidan.
- **Escenarios**: sets de respuestas por casuística, cargados desde archivos JSON y elegidos desde el menú.
- **Proxy del sistema** con un clic (se desactiva solo al salir).
- **Instalación del certificado** en el sistema (macOS llavero / Windows almacén del usuario) y página `http://proxy.boy` para bajarlo desde el celular.
- Hacia los servidores confía en las CAs del sistema operativo además de las de Node: funciona con inspección TLS corporativa (Netskope, Zscaler…).
- Modo consola sin UI.

## Instalación

Necesitás **Node.js 18+** y `git`.

```bash
git clone https://github.com/alekandrov/proxyboy.git
```

```bash
cd proxyboy && npm install
```

```bash
npm start
```

### Ícono en Aplicaciones (macOS)

```bash
npm run install-app
```

Crea **Proxyboy.app** en Aplicaciones (aparece en Launchpad y Spotlight). Corre el código de este repo: después de un `git pull`
alcanza con reabrirla. Si actualizás Electron (`npm install`), volvé a correr el comando.

## Primeros pasos

Al abrir Proxyboy se activa solo el **proxy del sistema** (`127.0.0.1:9090`) y se desactiva al cerrarlo
(se puede cambiar en **SSL**). Si Proxyboy se cierra de golpe y te quedás sin internet, desactivalo a mano:

```bash
networksetup -setwebproxystate Wi-Fi off && networksetup -setsecurewebproxystate Wi-Fi off
```

1. **Certificado → Instalar y confiar** (una sola vez por compu; macOS pide tu contraseña). Cada compu genera su propia CA.
2. **Elegí qué descifrar.** Por defecto el HTTPS pasa como túnel (se ve el dominio pero no el contenido). Opciones:
   - clic derecho sobre una app → *Habilitar SSL Proxying para todo el tráfico de…* (lo más práctico),
   - clic derecho sobre un dominio,
   - o patrones en **SSL** (ej. `*.example.com`).
3. **Reiniciá la app que querés ver.** Las apps reutilizan las conexiones abiertas antes de activar el proxy:
   si no aparecen requests nuevos, cerrala y abrila. Proxyboy avisa arriba de la lista cuando detecta una app con
   conexiones directas que no pasan por el proxy.

Atajos: **↑/↓** recorren la lista (Shift agrega a la selección), **⌘A** selecciona todo lo visible, **⌫** borra los
seleccionados, **⌘F** busca, **⌘C** copia la URL, doble clic edita y repite el request.

**Seguir último** (arriba a la derecha de la lista) selecciona el último request y avanza solo con cada uno nuevo, así ves
las llamadas y sus respuestas sin tocar el mouse. Respeta los filtros: con una app elegida, sigue solo los de esa app.
Con la lista ordenada por hora se queda en la punta: arriba si lo más nuevo está arriba, abajo si está abajo.
Se apaga con el mismo botón o al elegir otra fila.

Reglas, Certificado, SSL, Nuevo request y Comparar se abren en **ventanas propias**: se pueden mover por toda la pantalla
(o a otro monitor) mientras seguís viendo el tráfico.

![Clic derecho sobre una app del simulador](docs/screenshots/app-menu.png)

## Simulador de iOS

El simulador usa la red de la Mac, así que **pasa por el proxy del sistema** sin configurar nada. Lo único que necesita
es confiar en el certificado: **cada simulador tiene su propio almacén**, que la Mac confíe en Proxyboy no alcanza.

1. Encendé el simulador (Xcode → Open Developer Tool → Simulator, o corré la app desde Xcode).
2. En Proxyboy: **Certificado → Instalar en simuladores iOS**. Lo instala en todos los simuladores encendidos con
   `xcrun simctl keychain <udid> add-root-cert` (no hace falta tocar Ajustes del simulador).
   También desde el clic derecho sobre la app: *Instalar certificado en iPhone…*.
3. En **Apps** aparece cada app del simulador con su nombre, ícono y dispositivo (ej. *Mi App · iPhone 17 Pro · iOS 26.2*).
   Clic derecho → **Habilitar SSL Proxying para todo el tráfico de Mi App**.
4. Clic derecho → **Reiniciar Mi App en el simulador** para que abra conexiones nuevas a través del proxy.

**Si no ves los requests:**
- *Aparecen como túnel (🔒 sin contenido):* falta habilitar SSL Proxying para la app o el dominio.
- *Aparecen con error SSL:* el simulador no tiene el certificado (paso 2). Si borraste o creaste un simulador nuevo, instalalo otra vez.
- *No aparecen:* la app sigue usando conexiones viejas (reiniciala) o el proxy del sistema está apagado (botón **Proxy del sistema**).
- *La app hace certificate pinning:* Proxyboy no puede descifrarla; hay que desactivar el pinning en el build de debug.

Un iPhone o iPad real se configura por Wi-Fi: ver [Celular por Wi-Fi](#celular-por-wi-fi).

![Certificado: simuladores de iOS y dispositivos Android](docs/screenshots/certificado.png)

## Emulador Android o teléfono por USB

Necesita `adb` (Android Studio → SDK platform-tools). Proxyboy lo busca en el `PATH`, en `ANDROID_HOME` y en la ubicación
por defecto del SDK (`~/Library/Android/sdk` en macOS). Abrí **Certificado**: en la sección **Android** aparecen los
emuladores encendidos y los teléfonos conectados por USB (con depuración USB activada).

### Opción 1 (recomendada): Proxyboy VPN

Tocá **Activar VPN** en el dispositivo:

1. Instala la app *Proxyboy VPN* en el dispositivo, le da el permiso de VPN (sin diálogo) y la conecta a Proxyboy.
2. La VPN toma **todo** el tráfico del sistema: también se ve el de apps que ignoran el proxy de Android (**Flutter, React Native**).
3. Cada request aparece con el nombre de la app que lo hizo y el dispositivo. El SSL Proxying por app funciona con el paquete
   (ej. `com.example.app`).

HTTP y HTTPS van a Proxyboy (el host sale del SNI o del header `Host`); el resto del TCP y el UDP salen directo, y QUIC
se bloquea para que las apps usen TCP. Lo que Proxyboy no descifra sale directo desde el dispositivo, como sin VPN.
Al cerrar Proxyboy se apaga la VPN.

### Opción 2: proxy HTTP de Android

Tocá **Proxy**: configura el proxy del dispositivo (`10.0.2.2:9090` en emuladores; en USB usa `adb reverse` y `127.0.0.1:9090`),
copia el certificado a `Descargas/proxyboy-ca.crt` y abre Ajustes. Las apps que ignoran el proxy (Flutter, React Native) no se ven.
Al cerrar Proxyboy se quita el proxy. El tráfico aparece como **Emulador Android** o **Android (USB)**.

### Certificado en Android

Para descifrar HTTPS la app tiene que confiar en el certificado de Proxyboy:

- **Emuladores con imagen *Google APIs*** (permiten `adb root`): *Activar VPN* instala la CA como certificado de usuario automáticamente.
- **Imágenes *Google Play* y teléfonos reales:** queda en `Descargas/proxyboy-ca.crt`. En el dispositivo:
  Ajustes → Seguridad → Más ajustes de seguridad → Encriptación y credenciales → Instalar un certificado → **Certificado de CA**.
- **La app tiene que confiar en CAs de usuario** (Android 7+). En el build de debug, `res/xml/network_security_config.xml`:

```xml
<network-security-config>
  <debug-overrides>
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </debug-overrides>
</network-security-config>
```

  y en el `AndroidManifest.xml`: `<application android:networkSecurityConfig="@xml/network_security_config" …>`.
- **Flutter** no usa el almacén de Android: hay que confiar en la CA desde el código de la app (solo en debug).

Después: clic derecho sobre la app en **Apps** → SSL Proxying, y reiniciá la app.

### Desde la terminal

Mismo resultado sin abrir la UI (usa la CA y el puerto de la app de escritorio, o `--data ~/.proxyboy` para la del modo consola):

```bash
npm run android
```

```bash
npm run android -- --serial emulator-5554
```

```bash
npm run android -- --stop
```

### ¿El emulador está en otra compu?

Lo más simple es instalar Proxyboy en esa compu (clonar el repo, `npm install`, `npm start`). Si no, en el emulador poné el
proxy apuntando a la IP de la compu donde corre Proxyboy (ej. `192.168.0.10:9090`) e instalá el certificado desde `http://proxy.boy`.

La app *Proxyboy VPN* está en `android-vpn/` y se compila con `android-vpn/build.sh` (SDK build-tools + JDK, sin Gradle);
el APK queda en `src/main/assets/proxyboy-vpn.apk`.

## Celular por Wi-Fi

1. Celular y compu en la misma red. En **Certificado → Celulares por Wi-Fi** está la dirección a usar (ej. `192.168.0.10:9090`).
2. En el celular: Wi-Fi → la red → Proxy → **Manual**, con esa IP y el puerto `9090`.
3. Abrí `http://proxy.boy` en el navegador del celular y descargá el certificado.
   - **iOS:** Ajustes → General → VPN y gestión de dispositivos → instalar el perfil. Después Ajustes → General →
     Información → **Confianza de certificados** → activar Proxyboy.
   - **Android:** instalarlo como *Certificado de CA* (ver [Certificado en Android](#certificado-en-android)).
4. Las apps del celular se identifican por User-Agent.

## Reglas

**Reglas** (⌘⌥L) se abre en su propia ventana. Los cambios **se aplican al instante**: no hay que guardar.
También se crean desde el clic derecho sobre un request (ej. *Map Local (mockear respuesta)…* copia la respuesta real).
En Map Local el body se ve como **Pretty** (JSON indentado y con colores) o **Raw** (una línea); lo que pegás respeta la vista elegida.

![Reglas: Map Local con body Pretty / Raw](docs/screenshots/reglas.png)

## Escenarios

Un **escenario** es un set de respuestas Map Local para probar una casuística de punta a punta, sin armar regla por regla.
Cada archivo JSON es una casuística con varios escenarios, y desde el menú **Escenarios** elegís cuál queda activo.
Las reglas del escenario activo tienen prioridad sobre tus reglas Map Local; **Sin escenario** las apaga.

- **Importar escenarios…** copia el archivo a la carpeta de escenarios. También podés dejarlo ahí a mano (**Abrir carpeta de escenarios**): Proxyboy recarga solo al detectar cambios (o con **Recargar**, ⌘/Ctrl+⌥+E).
- Corriendo desde el repo, la carpeta es `scenarios/`. Solo se versionan los ejemplos (`ejemplo-*.json`); cualquier otro archivo queda en el `.gitignore`, así tus escenarios con datos o URLs de tu proyecto no terminan en un commit. En la app empaquetada la carpeta es `<datos de la app>/scenarios`.
- El nombre del escenario activo aparece en el menú (`Escenario: Casuística › Escenario`).

```json
{
  "name": "Checkout",
  "baseUrl": "https://api.example.com",
  "shared": [{ "method": "GET", "url": "/1/status*", "body": { "ok": true } }],
  "scenarios": [
    {
      "id": "pago-ok",
      "name": "Pago aprobado",
      "description": "Se ve en el menú debajo del nombre",
      "rules": [
        { "method": "GET", "url": "/1/orders*", "body": [{ "id": "o-1", "dueDate": "{{date:+3d}}" }] },
        { "method": "POST", "url": "/1/payments", "status": 201, "body": { "status": "APPROVED" } }
      ]
    },
    {
      "id": "pago-error",
      "name": "Pago con error",
      "rules": [{ "method": "POST", "url": "/1/payments", "status": 500, "body": { "message": "boom" } }]
    }
  ]
}
```

- `url` admite comodines como cualquier regla. Si empieza con `/` se le antepone `baseUrl`.
- `body` puede ser JSON (objeto o lista) o un string. `status` por defecto es 200 y `headers` por defecto es `Content-Type: application/json`.
- `shared` (opcional) se suma a todos los escenarios del archivo.
- Fechas relativas a hoy, resueltas al activar el escenario: `{{date}}`, `{{date:+3d}}`, `{{date:-7d}}` → `2026-12-18`; `{{datetime:-3d}}` → `2026-12-12T00:00:00-03:00`.

## Consola

```bash
npm run proxy -- --port 9090 --ssl "*.example.com,api.otro.com"
```

## Empaquetar

```bash
npm run dist:mac
```

```bash
npm run dist:win
```

## Tests

```bash
npm test
```

Levanta servidores locales (HTTP, HTTPS, HTTP/2 estilo gRPC y WebSocket) y verifica captura, HTTPS interceptado,
HTTP/2 con trailers, túnel, gzip, Map Local, Map Remote, Block, breakpoints, scripts, WebSocket, repetir y HAR.

## Scripts: ejemplo

```js
async function onRequest(context, url, request) {
  request.headers['Authorization'] = 'Bearer token-de-prueba';
  return request;
}

async function onResponse(context, url, request, response) {
  const body = JSON.parse(response.body);
  body.feature_flag = true;
  response.body = body; // los objetos se serializan a JSON
  return response;
}
```

Los scripts corren en un sandbox de Node (`vm`) con timeout de 2 s. No es un aislamiento de seguridad: usá solo scripts propios.

## Estructura

| Archivo | Qué hace |
|---|---|
| `src/main/proxy.js` | Motor del proxy (HTTP/1.1 y HTTP/2, CONNECT/MITM, WebSocket, reglas, breakpoints, HAR) |
| `src/main/upstream.js` | Conexiones al servidor real (HTTP/1.1 y HTTP/2 con ALPN y sesiones reutilizables) |
| `src/main/rules.js` | Matching con comodines, Map Remote y sandbox de scripts |
| `src/main/scenarios.js` | Escenarios: carga de archivos JSON, fechas relativas y conversión a Map Local |
| `src/main/websocket.js` | Parser de frames WebSocket |
| `src/main/procinfo.js` | Identifica la app de cada conexión (lsof / netstat / ss + bundle, simulador iOS, User-Agent) |
| `src/main/android.js` | Emuladores y dispositivos Android vía adb (proxy, VPN, certificado, restaurar al salir) |
| `android-vpn/` | App Proxyboy VPN para Android |
| `src/main/ca.js` | CA raíz y certificados por host (node-forge) |
| `src/main/system.js` | Proxy del sistema y confianza del certificado por SO |
| `src/main/main.js` | Proceso principal de Electron e IPC |
| `src/renderer/*` | UI (HTML/CSS/JS sin frameworks, tabla virtualizada) |

Los datos (CA, configuración) se guardan en la carpeta de datos de la app (`~/Library/Application Support/proxyboy` en macOS, `%APPDATA%\proxyboy` en Windows). La clave privada de la CA nunca sale de tu equipo: no la compartas.

## Limitaciones conocidas
- Los mensajes gRPC comprimidos (`grpc-encoding: gzip`) se muestran sin decodificar.
- WebSocket sobre HTTP/2 (RFC 8441) no se intercepta: los clientes usan HTTP/1.1 para WebSocket.
- Para leer los mensajes WebSocket, Proxyboy quita la compresión `permessage-deflate` del handshake.
- Los requests con breakpoint o script se bufferizan completos (hasta 50 MB).
- Para identificar la app, el primer request de cada conexión local espera hasta 300 ms a que se resuelva el proceso (en la práctica corre en paralelo con el request al servidor).
- Probado en macOS. El código para Windows (proxy del sistema vía registro, certificado vía `certutil`) todavía no se probó en una máquina Windows.
