# Mensajero WebRTC

Mensajero WebRTC desplegado sobre dos nodos Docker (`nodo-a` y `nodo-b`). Incluye:

- Chat de texto **P2P** mediante `RTCDataChannel`, con **fallback** por WebSocket.
- **Multicast de texto** a varios destinatarios.
- **Llamadas de audio y video 1 a 1** con `getUserMedia`, mute, apagado de cámara y colgado.
- **Transferencia P2P de archivos** por chunks de 16 KiB, control de flujo y verificación SHA-256, también con multicast.
- **HTTPS opcional** con certificados locales para usar cámara y micrófono desde la LAN.

El WebSocket se usa para registro, presencia, señalización WebRTC (`offer`/`answer`/`candidate`), control de llamadas y chat de fallback. El audio y el video viajan por SRTP y el chat/archivos por `RTCDataChannel`, directamente entre navegadores.

## 🎥 Demostración WebRTC

Se presenta la demostración del funcionamiento de la implementación WebRTC.

📹 [Ver demostración WebRTC en Google Drive](https://drive.google.com/drive/folders/1do_mfc0-UmvmOxr1kkq7U19DcEWu52Js?usp=drive_link)

## Arquitectura

```text
┌────────────────┐    HTTP/WS :3000     ┌─────────────────────┐
│ Navegador A    │ ───────────────────> │ nodo-a              │
│ (alice)        │ <─────────────────── │ HTTP + WS :3000     │
└───────┬────────┘  registro · presencia │ /peer <───────────┐ │
        │           SDP/ICE · fallback   └───────────────────┼─┘
        │                                                    │
        │  SRTP (audio/video)                                │ ws://nodo-b:3000/peer
        │  RTCDataChannel (chat/archivos)                    │ (DNS interno de Compose)
        │                                                    │
┌───────▼────────┐    HTTP/WS :3001     ┌───────────────────┴─┐
│ Navegador B    │ ───────────────────> │ nodo-b              │
│ (bob)          │ <─────────────────── │ HTTP + WS :3000     │
└────────────────┘  registro · presencia └─────────────────────┘
```

Cada nodo mantiene cuatro tipos de comunicación separados:

| Tipo | Ruta | Propósito |
|---|---|---|
| Socket de cliente | `/` | Navegadores: registro, presencia, señalización WebRTC, control de llamadas y chat de fallback. |
| Socket de nodo | `/peer?node=<nombre>` | Presencia distribuida, reenvío de señalización y entrega de chat entre nodos. |
| Canal P2P de datos | `RTCDataChannel` (`chat`) | Mensajes de chat y archivos entre navegadores. |
| Canal P2P de medios | SRTP sobre ICE/UDP | Audio y video de la llamada. |

Los sockets de nodo no se mezclan con los clientes: no aparecen en `localUsers`, no reciben chats por broadcast y no se cuentan como clientes en `/health`.

### Registro distribuido

Cada nodo conserva dos mapas:

- `localUsers`: usuarios conectados a este nodo (`userId → conexiones`).
- `remoteUsers`: usuarios conectados a otros nodos (`userId → nodo`).

Ejemplo con Alice y Carol en `nodo-a`, y Bob en `nodo-b`:

| Nodo | Usuarios locales | Usuarios remotos |
|---|---|---|
| `nodo-a` | `alice`, `carol` | `bob → nodo-b` |
| `nodo-b` | `bob` | `alice → nodo-a`, `carol → nodo-a` |

La presencia se sincroniza con `peer-hello` (snapshot completo al abrir un enlace) y `peer-presence` (eventos `join`/`leave`). Cada mensaje lleva `sessionId` y `seq` para descartar snapshots o eventos obsoletos cuando hay reconexiones o enlaces duplicados.

Los `userId` deben ser únicos entre los nodos conectados: el nodo rechaza un registro local duplicado y, si dos nodos aceptan el mismo ID durante una carrera, el nodo con nombre lexicográficamente menor conserva el registro. El cliente rechazado recibe `error` con `code: "duplicate-user-id"` y debe elegir otro ID.

### Chat 1 a 1 por `RTCDataChannel`

El chat 1 a 1 se negocia una sola vez por interlocutor y luego viaja directo entre navegadores:

1. Alice y Bob se registran por WebSocket. El directorio (`presence`) indica quién está conectado y en qué nodo.
2. El cliente crea una `RTCPeerConnection` por interlocutor con `ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }]`.
3. Se aplica **Perfect Negotiation**: el `userId` lexicográficamente menor es `polite`; el mayor es `impolite` y es quien crea el `RTCDataChannel` (`chat`, `{ ordered: true }`) para iniciar la negociación.
4. `offer`, `answer` y `candidate` viajan por el WebSocket del cliente. El nodo los entrega al destinatario local o los reenvía al nodo remoto como `peer-signal`.
5. Cuando el `RTCDataChannel` está `open`, cada mensaje se envía como JSON:

```json
{
  "messageId": "8f14e45f-ceea-467a-9f0b-2b1d1c9a7f00",
  "sender": "alice",
  "text": "hola Bob",
  "timestamp": 1795829542468
}
```

6. El receptor valida el JSON, fuerza `sender` al `userId` del par del canal (anti-suplantación) y reutiliza el mismo render del chat.
7. Si el destinatario no está en el directorio, el canal no abre en **10 s** o el envío falla, el mensaje se envía por WebSocket y se marca `enviado por WebSocket (fallback)`.

Reglas de la negociación:

- `polite` aplica **rollback** si recibe una oferta mientras tiene una oferta local pendiente.
- `impolite` **ignora** la oferta en colisión (`ignoreOffer`) y reintenta con la suya.
- Los `candidate` que llegan antes de la descripción remota se guardan en `pendingCandidates` y se aplican al fijarla.
- Una `answer` solo se acepta si el estado local es `have-local-offer`.
- Al cerrar el WebSocket se cierran todas las `RTCPeerConnection` y se limpian los mapas: sin señalización no hay sesión P2P.

Indicadores P2P en la interfaz:

| Punto | Estado | Significado |
|---|---|---|
| Gris | `new` | Aún no se intentó conectar con ese usuario. |
| Amarillo | `connecting` | Negociación ICE/SDP en curso. |
| Verde | `connected` | `RTCDataChannel` abierto; el chat va P2P. |
| Rojo | `failed` | La conexión falló (usuario desconectado o nodo inalcanzable). |

El indicador aparece junto al selector de destinatario y como punto en cada usuario del directorio.

### Llamada de audio y video 1 a 1

1. El usuario selecciona **un** destinatario y pulsa **Iniciar videollamada**.
2. El cliente pide cámara y micrófono con `getUserMedia` y muestra el video local.
3. Se envía `call-invite` por WebSocket. El receptor ve la invitación y puede **Aceptar** o **Rechazar**.
4. Si acepta, responde `call-accept`; ambos crean/usan la `RTCPeerConnection` del par, añaden las pistas locales con `addTrack` y reciben las remotas con `ontrack`.
5. Los controles permiten **Mutear**, **Apagar cámara** y **Colgar**.
6. Si el destinatario ya está en otra llamada, responde `call-busy` y el emisor vuelve a estado inactivo.

La llamada usa el mismo canal de señalización que el chat, pero los medios viajan por SRTP.

### Llamada grupal mesh

Selecciona dos o más destinatarios y pulsa **Iniciar videollamada** para crear una llamada grupal; también se puede añadir a alguien desde una llamada 1 a 1. Cada par establece su propia `RTCPeerConnection` (mesh), mientras el servidor solo conserva el identificador interno y el conjunto de participantes de cada llamada. El identificador se muestra únicamente en el panel para compartir o unirse por ID; no se presenta como el nombre de una sala.

La llamada grupal se crea al iniciar la invitación, aunque nadie la haya aceptado todavía; el vídeo P2P solo se negocia al aceptar/entrar. Rechazar una invitación conserva un acceso para unirse más tarde mientras la llamada siga activa. Al salir, se elimina únicamente al participante que salió. Si quedan dos participantes, sus clientes conservan el estado de sala y el mismo `roomId`, de modo que nuevas invitaciones reutilizan la sala; cuando queda una sola persona, el servidor destruye la llamada y notifica a los invitados pendientes.

Al salir o desconectarse, se cierran las conexiones P2P de ese participante. Si vuelve a unirse mientras la llamada existe, `ensurePeerConnection` las crea de nuevo. Compartir pantalla reemplaza la pista de vídeo en cada conexión de la malla.

### Transferencia P2P de archivos

Los archivos se envían por el `RTCDataChannel` existente, sin pasar por el servidor:

1. El emisor calcula el SHA-256 del archivo y envía `file-meta` (nombre, tamaño, MIME y hash).
2. El archivo se divide en chunks de **16 KiB**. Antes de cada chunk se envía `file-chunk-meta` y después el `ArrayBuffer` binario.
3. El control de flujo usa `bufferedAmount` y `bufferedAmountLowThreshold` (64 KiB): si el buffer supera el umbral, el emisor espera el evento `bufferedamountlow`.
4. Al terminar se envía `file-end`; el receptor reensambla el `Blob`, comprueba el tamaño y verifica el SHA-256.
5. Si el hash coincide, se habilita la descarga y se muestra la verificación en la interfaz.
6. Se permiten archivos de hasta **50 MiB** por archivo. El multicast usa un `transferId` independiente por archivo y destinatario; un fallo con un peer no detiene los demás.

El historial del chat persiste únicamente los metadatos de la transferencia (nombre, tamaño, dirección, resultado y destinatarios). El `Blob` y el enlace temporal de descarga no se guardan en `localStorage`, así que tras recargar permanece el registro, pero el archivo debe descargarse antes de cerrar o recargar la página.

### Enrutamiento de un mensaje

**Ruta normal (P2P):** Alice escribe a Bob → el cliente de Alice usa el `RTCDataChannel` abierto con Bob → Bob recibe el mensaje directamente. En este caso el servidor **no ve ningún `chat`**: solo `offer`/`answer`/`candidate`.

**Ruta de fallback (WebSocket):** si el canal P2P no está disponible, el mensaje sigue el enrutamiento:

1. Alice envía `chat` con `target: "bob"` a `nodo-a`.
2. `nodo-a` busca `bob` en `localUsers`; no está.
3. Lo busca en `remoteUsers` y obtiene `nodo-b`.
4. `nodo-a` envía `peer-chat` a `nodo-b` por el enlace `/peer`.
5. `nodo-b` busca `bob` en sus `localUsers`, entrega el `chat` por el socket de Bob y responde `peer-ack`.
6. `nodo-a` recibe el ack y confirma a Alice con `chat-ack` (`targetNode: "nodo-b"`).
7. Si Bob no está conectado, `nodo-a` responde `chat-error` con `reason: "offline"`.

La presencia sí se difunde, porque es información de directorio; el chat **nunca** se difunde a todos los clientes ni a todos los nodos.

### Anti-bucles y duplicados

- Un `peer-chat` o un `peer-signal` recibido de otro nodo se entrega solo a sockets locales y **nunca se reenvía** a un tercer nodo.
- Cada nodo guarda `originNode:messageId` durante 60 segundos; un `peer-chat` repetido se confirma con `peer-ack` marcado como `duplicate` sin volver a entregarlo.
- Los enlaces entre nodos son bidireccionales: ambos nodos intentan conectarse. Para enviar se prefiere el enlace saliente y el ack vuelve por el mismo socket.
- Cada mensaje cross-node tiene un timeout de confirmación (`ACK_TIMEOUT_MS`, 5 s por defecto); si vence, el cliente recibe `chat-error` con `reason: "timeout"`.

### Reconexión y heartbeat

- Cada nodo intenta reconectarse con backoff exponencial (500 ms → 8 s, con jitter).
- Cada 15 segundos se envía un ping WebSocket; si no hay pong, el socket se cierra y se dispara la reconexión.
- Al perder todos los enlaces con un nodo, se eliminan sus usuarios remotos y se fallan los mensajes pendientes hacia ese nodo.
- Al reconectar, `peer-hello` reenvía el snapshot de usuarios y el directorio se resincroniza automáticamente. Las conexiones P2P se restablecen cuando el usuario vuelve a estar presente.

## Requisitos

### Obligatorios

- **Docker Desktop** (Windows/macOS) o **Docker Engine** (Linux) con **Docker Compose v2**.
  - Comprobar: `docker --version` y `docker compose version`.
- **Navegador moderno con WebRTC**: Chrome, Edge o Firefox actuales.
- **Cámara y micrófono** para las llamadas (el chat y los archivos funcionan sin ellos).
- **Puertos libres en el host**: `3000` y `3001`.
- Para usar cámara/micrófono desde otro dispositivo de la LAN: **HTTPS** o `localhost`. En HTTP plano sobre una IP privada, `navigator.mediaDevices` no está disponible.

### Opcionales

- **OpenSSL** para generar certificados autofirmados (`certs/server.key` y `certs/server.crt`). En Windows puede usarse OpenSSL de Git Bash, WSL o una distribución de OpenSSL.
- **Node.js 18 o superior + npm** para ejecutar sin Docker o para usar `wscat`.
- Acceso a **STUN** (`stun.l.google.com:19302`, UDP) para establecer la conexión P2P. Si la red lo bloquea, el chat puede seguir por WebSocket, pero audio/video pueden fallar.

## Instrucciones de ejecución

### 1. Con Docker Compose (recomendado)

Desde la raíz del proyecto:

```bash
docker compose up --build
```

En segundo plano:

```bash
docker compose up --build -d
```

Comprobar el estado de los contenedores:

```bash
docker compose ps
```

Comprobar que el nodo responde:

```bash
curl http://localhost:3000/health
```

En PowerShell:

```powershell
Invoke-RestMethod http://localhost:3000/health
```

Abrir la interfaz:

- `http://localhost:3000` (nodo-a)
- `http://localhost:3001` (nodo-b)

Para una prueba rápida con dos usuarios:

- Alice: `http://localhost:3000/?user=alice&target=bob`
- Bob: `http://localhost:3001/?user=bob&target=alice`

El identificador también se guarda en `localStorage` y puede cambiarse con el botón ✎ de la barra superior.

### 2. HTTPS para cámara y micrófono desde la LAN

Sin certificados, el servidor arranca en HTTP y avisa que el acceso a la cámara desde celulares no estará disponible. Para habilitar HTTPS, desde la raíz del proyecto:

```bash
mkdir certs
openssl genrsa -out certs/server.key 2048
openssl req -new -key certs/server.key -out certs/server.csr
openssl x509 -req -days 365 -in certs/server.csr -signkey certs/server.key -out certs/server.crt
```

Docker monta `./certs` como solo lectura en ambos nodos. Reconstruye y reinicia:

```bash
docker compose down
docker compose up --build
```

Abrir en la PC:

- `https://localhost:3000`
- `https://localhost:3001`

Aceptar la advertencia del certificado autofirmado. Desde un celular conectado a la misma LAN:

- `https://IP_DE_TU_PC:3000`
- `https://IP_DE_TU_PC:3001`

Aceptar la advertencia y conceder permisos de cámara y micrófono. La IP LAN se obtiene con `ipconfig` en Windows o `ip addr` en Linux.

El cliente selecciona `wss://` automáticamente al abrir la página por HTTPS. Los enlaces entre nodos también usan `wss://` cuando ambos certificados están disponibles. Si necesitas rutas distintas, configura `TLS_KEY` y `TLS_CERT`; en Docker deben apuntar a archivos dentro del contenedor.

El certificado es autofirmado y sirve para desarrollo en una red de confianza; no lo uses como certificado público. No compartas ni subas `certs/server.key`.

### 3. Ejecución local sin Docker (opcional)

Requiere `npm install` y Node.js 18+.

En Bash/Linux/macOS:

```bash
# Terminal 1
PORT=4100 NODE_NAME=nodo-a PEER_URLS='nodo-b=ws://127.0.0.1:4200/peer' npm start

# Terminal 2
PORT=4200 NODE_NAME=nodo-b PEER_URLS='nodo-a=ws://127.0.0.1:4100/peer' npm start
```

En PowerShell:

```powershell
# Terminal 1
$env:PORT='4100'; $env:NODE_NAME='nodo-a'; $env:PEER_URLS='nodo-b=ws://127.0.0.1:4200/peer'; npm start

# Terminal 2
$env:PORT='4200'; $env:NODE_NAME='nodo-b'; $env:PEER_URLS='nodo-a=ws://127.0.0.1:4100/peer'; npm start
```

Abrir `http://localhost:4100` y `http://localhost:4200`. Si existen los certificados, se usarán automáticamente y las URLs serán `https://`.

### 4. Detener los servicios

```bash
docker compose down
```

Para eliminar también la imagen local:

```bash
docker compose down --rmi local
```

## Puertos y URLs

| Servicio | Puerto interno | Puerto del host | Interfaz | WebSocket del cliente |
|---|---|---|---|---|
| `nodo-a` | `3000` | `3000` | `http://localhost:3000` o `https://localhost:3000` | `ws://localhost:3000` o `wss://localhost:3000` |
| `nodo-b` | `3000` | `3001` | `http://localhost:3001` o `https://localhost:3001` | `ws://localhost:3001` o `wss://localhost:3001` |

| Comunicación | URL interna | Notas |
|---|---|---|
| Cliente → nodo | `/` | El WebSocket del navegador se conecta a la raíz del mismo origen. |
| Nodo ↔ nodo | `ws://nodo-b:3000/peer` y `ws://nodo-a:3000/peer` | Usa nombres DNS internos de Compose; nunca `localhost`. |
| Medios P2P | UDP dinámico negociado por ICE | SRTP; no usa los puertos 3000/3001. |
| Datos P2P | SCTP sobre DTLS/UDP | Chat y archivos; no usa los puertos 3000/3001. |

> `3000` y `3001` son los únicos puertos publicados por Compose. El puerto interno de ambos contenedores es `3000`.

## Uso de la interfaz

1. Abrir Alice en `http://localhost:3000/?user=alice&target=bob`.
2. Abrir Bob en `http://localhost:3001/?user=bob&target=alice`.
3. La barra superior muestra el ID, el nodo, el estado de los enlaces (`Enlaces: nodo-b`) y el estado de la conexión.
4. El panel **Directorio** lista los usuarios conectados y el nodo donde están; cada usuario muestra un punto con su estado P2P.
5. Para chatear con varios destinatarios, usar **Ctrl/Cmd + clic** sobre los usuarios del directorio. El campo **Para** muestra la selección.
6. Escribir el mensaje y pulsar **Enviar** o Enter. El mensaje propio muestra `enviado por RTCDataChannel` (P2P) o `enviado por WebSocket (fallback)`.
7. Adjuntar archivos con el botón 📎. Se pueden seleccionar varios archivos; cada uno se envía a todos los destinatarios seleccionados.
8. Para una videollamada, seleccionar **un solo** destinatario y pulsar **Iniciar videollamada**. El receptor acepta o rechaza. Durante la llamada se puede mutear, apagar la cámara o colgar.
9. El botón **Probar cámara** captura y muestra el video local sin iniciar una llamada.

> La llamada actual es 1 a 1. Si se seleccionan varios destinatarios, la llamada no se inicia; el chat y los archivos sí admiten multicast.

## Protocolo JSON

### Cliente → nodo

| `type` | Campos | Descripción |
|---|---|---|
| `register` | `userId` | Registra el socket con un identificador estable. |
| `who` | — | Solicita el directorio actual. |
| `offer` | `sender`, `target`, `sdp` | Oferta SDP para iniciar la sesión P2P. |
| `answer` | `sender`, `target`, `sdp` | Respuesta SDP a una oferta. |
| `candidate` | `sender`, `target`, `candidate` | Candidato ICE (trickle). |
| `chat` | `messageId`, `sender`, `target`, `text` | Mensaje dirigido **solo como fallback**. |
| `chat-multicast` | `messageId`, `sender`, `targets[]`, `text` | Mensaje de fallback a varios destinatarios. |
| `call-invite` | `sender`, `target` | Invita a una llamada 1 a 1. |
| `call-accept` | `sender`, `target` | Acepta la llamada. |
| `call-reject` | `sender`, `target`, `reason?` | Rechaza la llamada. |
| `call-hangup` | `sender`, `target` | Cuelga la llamada. |
| `call-busy` | `sender`, `target` | Indica que el destinatario está ocupado. |

### Nodo → cliente

| `type` | Campos | Descripción |
|---|---|---|
| `welcome` | `userId`, `node`, `users[]`, `peers[]` | Confirma el registro y entrega el directorio. |
| `presence` | `users[{ userId, node, local }]`, `peers[]` | Directorio actualizado. |
| `offer` / `answer` / `candidate` | `sender`, `target`, `sdp` \| `candidate`, `fromNode` | Señalización entregada al destinatario. |
| `signal-error` | `signalType`, `target`, `reason`, `detail`, `node` | Señal no entregada (`offline`, `peer-unreachable`, `invalid-target`, `invalid-signal`). |
| `chat` | `messageId`, `sender`, `target`, `text`, `fromNode` | Mensaje entregado por la ruta de fallback. |
| `chat-ack` | `messageId`, `target`, `targetNode`, `status` | Entrega confirmada por la ruta de fallback. |
| `chat-error` | `messageId`, `target`, `reason`, `detail` | Mensaje de fallback no entregado. |
| `chat-multicast-ack` | `messageId`, `sender`, `results[]` | Resultado por destinatario del multicast. |
| `call-invite` / `call-accept` / `call-reject` / `call-hangup` / `call-busy` | `sender`, `target`, `fromNode`, `reason?` | Control de llamada entregado al destinatario. |
| `error` | `code`, `detail` | Error de protocolo. |

Motivos de `chat-error`: `missing-target`, `empty-text`, `offline`, `peer-unreachable`, `timeout`, `remote-error`.

### Nodo ↔ nodo (`/peer`)

| `type` | Campos | Descripción |
|---|---|---|
| `peer-hello` | `node`, `sessionId`, `seq`, `users[]` | Saludo y snapshot de usuarios locales. |
| `peer-presence` | `node`, `sessionId`, `seq`, `event`, `userId` | Alta o baja de un usuario (`join`/`leave`). |
| `peer-signal` | `signalType`, `originNode`, `sender`, `target`, `sdp` \| `candidate` \| `reason?` | Reenvío de señalización WebRTC y control de llamadas entre nodos. |
| `peer-chat` | `messageId`, `originNode`, `sender`, `target`, `text`, `hops[]` | Mensaje de fallback a entregar en el nodo receptor. |
| `peer-ack` | `messageId`, `sender`, `target`, `status`, `targetNode`, `duplicate?` | Resultado de la entrega de fallback. |

Además se usan los frames `ping`/`pong` de WebSocket para detectar enlaces muertos.

### Mensajes por `RTCDataChannel`

| `type` | Campos | Descripción |
|---|---|---|
| `chat` | `messageId`, `sender`, `text`, `timestamp` | Mensaje de texto P2P. |
| `file-meta` | `transferId`, `name`, `size`, `mime`, `hash` | Metadatos e integridad del archivo. |
| `file-chunk-meta` | `transferId`, `index`, `size` | Cabecera del chunk que sigue. |
| `file-end` | `transferId` | Fin de la transferencia. |

Los chunks binarios se envían como `ArrayBuffer` inmediatamente después de `file-chunk-meta`.

### Ejemplos

Señalización (cliente → nodo):

```json
{
  "type": "offer",
  "sender": "bob",
  "target": "alice",
  "sdp": { "type": "offer", "sdp": "v=0\r\n..." }
}
```

Mensaje de chat por el `RTCDataChannel`:

```json
{
  "messageId": "8f14e45f-ceea-467a-9f0b-2b1d1c9a7f00",
  "sender": "alice",
  "text": "hola Bob",
  "timestamp": 1795829542468
}
```

Mensaje de chat por WebSocket (fallback):

```json
{
  "type": "chat",
  "messageId": "8f14e45f-ceea-467a-9f0b-2b1d1c9a7f00",
  "sender": "alice",
  "target": "bob",
  "text": "hola Bob"
}
```

## Estructura del proyecto

| Archivo | Descripción |
|---|---|
| `package.json` | Dependencias (`express` y `ws`). |
| `server/server.js` | Punto de entrada HTTP/HTTPS/WebSocket, rutas de control, heartbeat y ciclo de vida. |
| `server/rooms.js` | Directorio de usuarios, presencia local y helpers de estado. |
| `server/signaling.js` | Mensajería, multicast, control de llamadas, señalización WebRTC y enlaces entre nodos. |
| `Dockerfile` | Imagen `node:18-alpine`; copia `server/` y `public/`. |
| `docker-compose.yml` | Contenedores `nodo-a` y `nodo-b`, puertos, `PEER_NODES` y healthchecks. |
| `public/index.html` | Interfaz: zona de video, directorio, chat, archivos y controles de llamada. |
| `public/css/style.css` | Estilos responsive, grid de video, estados P2P y panel de archivos. |
| `public/js/app.js` | Registro, presencia, UI de llamada, archivos, multiselección y conexión WebSocket. |
| `public/js/webrtc.js` | `RTCPeerConnection` por par, Perfect Negotiation, `RTCDataChannel` y pistas. |
| `public/js/signaling.js` | Señalización del cliente y aplicación de `offer`/`answer`/`candidate`. |
| `public/js/chat.js` | Historial, envío P2P con fallback, multicast y acks. |
| `public/js/fileTransfer.js` | Chunks, control de flujo, SHA-256 y reensamblaje. |
| `public/js/media.js` | Captura de cámara/micrófono y utilidades de pistas. |
| `docs/informe_investigacion_webrtc.md` | Informe de investigación. |
| `docs/uml/*.mmd` | Diagramas de componentes, despliegue, estados y secuencias. |
| `BITACORA.md` | Bitácora de desarrollo. |
| `certs/` | Certificados TLS locales (no se versiona la clave privada). |

## Pruebas

### 1. Chat 1 a 1 por `RTCDataChannel`

Con ambos nodos activos, abrir:

- Alice: `http://localhost:3000/?user=alice&target=bob`
- Bob: `http://localhost:3001/?user=bob&target=alice`

Resultado esperado:

- El indicador de Alice y el de Bob pasan a **`P2P: conectado`** (punto verde).
- En la consola del navegador aparecen `[p2p] → offer`, `[p2p] → answer`, `[p2p] → candidate` y `[p2p] connectionState(<par>) = connected`.
- Al enviar un mensaje, Alice ve `enviado por RTCDataChannel` y Bob lo recibe.
- En los logs de los nodos **no aparece** un `"type":"chat"` para ese mensaje: solo `offer`, `answer` y `candidate`.

Comprobar que el mensaje no pasó por el servidor:

```bash
docker compose logs nodo-a | grep '"type":"chat"'
docker compose logs nodo-b | grep '"type":"chat"'
```

No debe haber líneas nuevas para el mensaje enviado por P2P. En su lugar deben verse señales:

```text
[nodo-b] Señal offer de bob reenviada a nodo-a para alice.
[nodo-a] peer-signal offer de nodo-b para alice: entregado (1).
[nodo-a] Señal answer de alice reenviada a nodo-b para bob.
[nodo-a] Señal candidate de alice reenviada a nodo-b para bob.
```

### 2. Fallback por WebSocket

El fallback es automático: se activa si el destinatario no está en el directorio, si el `RTCDataChannel` no abre en 10 s o si el envío falla. No hay un botón de la interfaz para forzarlo.

Para observarlo de forma controlada, se puede bloquear el tráfico WebRTC del navegador (por ejemplo, con una extensión o una política que impida `RTCPeerConnection`) o usar un navegador sin soporte WebRTC. Resultado esperado:

- Alice ve `enviado por WebSocket (fallback)` (en ámbar).
- Bob recibe el mensaje por la ruta WebSocket normal.
- En los logs de `nodo-a` aparece `"type":"chat"` y `reenviado a nodo-b`; en `nodo-b` aparece `peer-chat ... delivered`.
- Al confirmarse el `chat-ack`, el estado pasa a `entregado · nodo-b (fallback)`.

### 3. Llamada de audio y video 1 a 1

Con Alice y Bob conectados:

1. En Alice, seleccionar solo a Bob y pulsar **Iniciar videollamada**.
2. Aceptar la llamada en Bob y conceder permisos de cámara y micrófono.
3. Verificar que ambos ven el video local y el remoto.
4. Probar **Mutear**, **Apagar cámara** y **Colgar**.
5. Repetir la llamada desde un tercer usuario mientras Alice y Bob están en llamada: debe responder `call-busy`.

Si ambas pestañas están en el mismo equipo, usar auriculares o mutear un extremo para evitar eco.

### 4. Transferencia de archivos

1. Seleccionar uno o varios destinatarios en el directorio.
2. Adjuntar uno o varios archivos con 📎 y enviar.
3. Verificar la barra de progreso, la velocidad y el estado `verificado` con SHA-256.
4. Descargar el archivo desde el enlace del panel de transferencias.
5. Probar un archivo de más de 50 MiB: debe rechazarse con un mensaje de error.
6. Probar multicast con dos destinatarios: cada uno recibe su propia transferencia; si uno falla, el otro continúa.

### 5. Cierre de una pestaña

Con Alice y Bob conectados por P2P, cerrar la pestaña de Bob. Resultado esperado:

- El directorio de Alice se actualiza y Bob desaparece de la lista.
- El indicador de Alice pasa a `P2P: desconectado (bob)`.
- Los mapas `peerConnections`, `dataChannels` y `pendingCandidates` quedan vacíos en la consola de Alice.
- Los nodos registran `Usuario "bob" desconectado` y actualizan `remoteUsers`.

### 6. Dos clientes en el mismo nodo

Abrir dos pestañas en `http://localhost:3000`:

- `http://localhost:3000/?user=alice&target=carol`
- `http://localhost:3000/?user=carol&target=alice`

El chat también va por `RTCDataChannel`; la señalización no sale del nodo (`Señal offer de alice -> carol (local)`). Comprobar el registro:

```bash
curl http://localhost:3000/api/state
```

Debe incluir `alice` y `carol` en `localUsers`.

### 7. Presencia, reconexión y heartbeat

Detener `nodo-b`:

```bash
docker compose stop nodo-b
```

Esperar unos segundos y comprobar que `nodo-a` ya no tiene enlaces:

```bash
curl http://localhost:3000/api/state
```

`peers` debe quedar vacío y `remoteUsers` no debe contener a `bob`. Si Alice intenta escribir a Bob, el indicador pasa a `failed` y el envío usa WebSocket, que responde `chat-error` con `reason: "offline"` o `"peer-unreachable"`.

Volver a iniciar `nodo-b`:

```bash
docker compose start nodo-b
```

En pocos segundos los enlaces se restablecen (`attempts` vuelve a 0), `peer-hello` resincroniza el directorio y el chat P2P vuelve a funcionar sin reiniciar `nodo-a`.

### 8. Destinatario desconectado

Con ambos nodos activos, escribir desde Alice a un usuario inexistente (`nadie`). El servidor responde:

```json
{
  "type": "chat-error",
  "target": "nadie",
  "reason": "offline",
  "detail": "El usuario \"nadie\" no está conectado en ningún nodo."
}
```

La interfaz muestra `no entregado · destinatario desconectado`.

### 9. Prueba con `wscat` (opcional)

`wscat` sirve para probar la ruta de fallback y la señalización, no el `RTCDataChannel`, el audio/video ni los archivos.

Instalar:

```bash
npm install -g wscat
```

Registrar a Alice en `nodo-a`:

```bash
wscat -c ws://localhost:3000
```

```json
{"type":"register","userId":"alice"}
```

Registrar a Bob en `nodo-b` en otra terminal:

```bash
wscat -c ws://localhost:3001
```

```json
{"type":"register","userId":"bob"}
```

Alice envía un chat de fallback:

```json
{"type":"chat","messageId":"m-1","sender":"alice","target":"bob","text":"hola desde wscat"}
```

Bob debe recibir el `chat` y Alice debe recibir el `chat-ack` con `targetNode: "nodo-b"`.

## Logs

```bash
docker compose logs -f
```

O por nodo:

```bash
docker compose logs -f nodo-a
docker compose logs -f nodo-b
```

Líneas esperadas en un chat P2P:

```text
[nodo-b] Señal offer de bob reenviada a nodo-a para alice.
[nodo-a] peer-signal offer de nodo-b para alice: entregado (1).
[nodo-a] Señal answer de alice reenviada a nodo-b para bob.
[nodo-b] peer-signal answer de nodo-a para bob: entregado (1).
[nodo-a] Señal candidate de alice reenviada a nodo-b para bob.
```

Líneas esperadas en un chat de fallback:

```text
[nodo-a] Chat 8f14e45f... de alice (...) -> bob: hola Bob
[nodo-a] Chat 8f14e45f... reenviado a nodo-b para bob.
[nodo-b] peer-chat 8f14e45f... de nodo-a para bob: delivered (1 conexión/es).
[nodo-a] Chat 8f14e45f... confirmado por nodo-b para bob.
```

## Endpoints de control

| Endpoint | Descripción |
|---|---|
| `GET /health` | Estado, sesión, número de clientes, usuarios locales y peers conectados. |
| `GET /api/state` | Vista completa: clientes, `localUsers`, `remoteUsers`, enlaces, reintentos y acks pendientes. |

Ejemplo:

```bash
curl http://localhost:3000/health
```

```json
{
  "status": "ok",
  "node": "nodo-a",
  "sessionId": "4ce0191d36dd",
  "clients": 1,
  "users": 1,
  "peers": ["nodo-b"]
}
```

Con HTTPS:

```bash
curl -k https://localhost:3000/health
```

## Configuración

| Variable | Valor por defecto | Descripción |
|---|---|---|
| `PORT` | `3000` | Puerto interno HTTP/HTTPS/WebSocket. |
| `NODE_NAME` | `nodo-local` | Nombre del nodo. |
| `TLS_KEY` | `./certs/server.key` | Ruta a la clave privada TLS; relativa al directorio de ejecución o absoluta. |
| `TLS_CERT` | `./certs/server.crt` | Ruta al certificado TLS; relativa al directorio de ejecución o absoluta. |
| `PEER_NODES` | vacío | Nodos con los que abrir enlace, separados por coma. Compose usa `nodo-b`/`nodo-a`. |
| `PEER_URLS` | vacío | URLs explícitas para pruebas locales, p. ej. `nodo-b=ws://127.0.0.1:4200/peer`. |
| `ACK_TIMEOUT_MS` | `5000` | Espera máxima del `peer-ack`. |
| `HEARTBEAT_INTERVAL_MS` | `15000` | Intervalo de ping/pong. |
| `RECONNECT_MIN_MS` | `500` | Backoff mínimo de reconexión. |
| `RECONNECT_MAX_MS` | `8000` | Backoff máximo de reconexión. |

`PEER_NODES` usa los nombres DNS internos de Compose. En Docker, `nodo-a` resuelve `nodo-b` y viceversa; no se usa `localhost`, porque dentro de cada contenedor `localhost` es el propio contenedor.

El STUN está fijado en el cliente (`stun:stun.l.google.com:19302`). No hay servidor TURN en esta fase.

## Problemas conocidos

### Puertos y contenedores

- **`port is already allocated`**: los puertos `3000` o `3001` están ocupados en el host. Detén el proceso que los usa o cambia el mapeo en `docker-compose.yml`.
- **`docker-compose: command not found`**: este proyecto usa Compose v2 (`docker compose`, con espacio), no el binario antiguo `docker-compose`.
- **Los contenedores arrancan pero no se ven entre sí**: revisar que `PEER_NODES` use los nombres de servicio (`nodo-b`, `nodo-a`) y no `localhost`. Verificar con `docker compose logs`.

### Conexión P2P y medios

- **`Enlaces: sin enlaces`**: revisar que ambos contenedores estén activos y que `PEER_NODES` apunte al nombre correcto.
- **El indicador queda en `P2P: conectando…`**: revisar la consola del navegador. Si no aparecen candidatos ICE, la red está bloqueando STUN/UDP. 
- **NAT simétrico o cortafuegos restrictivo**: pueden impedir el P2P sin un servidor TURN. Este proyecto no incluye TURN; es una limitación conocida.
- **El audio/video no conecta pero el chat sí**: son canales distintos. El chat/archivos usan `RTCDataChannel`; los medios usan SRTP. Un bloqueo de UDP puede afectar a uno y no al otro.
- **Eco o realimentación**: si las dos pestañas están en el mismo equipo, mutea un extremo.

### Cámara, micrófono y HTTPS

- **`navigator.mediaDevices` es `undefined`**: la página no está en un contexto seguro. Usa `localhost` o HTTPS. En HTTP plano sobre una IP de LAN, la cámara y el micrófono quedan bloqueados por el navegador.
- **Permiso denegado (`NotAllowedError`)**: conceder permisos de cámara/micrófono en el navegador y recargar.
- **`NotFoundError`**: no se encontró cámara o micrófono.
- **`NotReadableError`**: la cámara está en uso por otra aplicación.
- **Advertencia de certificado autofirmado**: es esperada. Aceptar la excepción en el navegador. No usar este certificado en producción.
- **Chrome bloquea la cámara en la LAN incluso tras aceptar el certificado**: documentado en la bitácora. Probar con Firefox o instalar un certificado de confianza. No es un fallo del código.

### Chat, archivos e identificadores

- **Un mensaje de fallback queda en `timeout`**: el nodo destino no respondió en 5 s; revisar los logs de ambos nodos.
- **El destinatario aparece en el directorio pero el envío falla**: puede haber cambiado de nodo o desconectado entre la actualización de presencia y el envío; el servidor responde con `chat-error`.
- **Los identificadores distinguen mayúsculas y minúsculas** y solo admiten letras, números, punto, guion y guion bajo (máximo 64 caracteres).
- **ID duplicado**: el servidor rechaza el registro con `duplicate-user-id`; elegir otro identificador.
- **Archivo mayor de 50 MiB**: se rechaza. El límite es por archivo.
- **La descarga desaparece al recargar**: el `Blob` no se guarda en `localStorage`; solo se conservan los metadatos. Descargar antes de cerrar o recargar.
- **El historial no se comparte entre `localhost:3000` y `localhost:3001`**: son orígenes distintos y cada uno tiene su propio `localStorage`.
- **`wscat` no reproduce audio/video ni archivos**: solo sirve para señalización y chat de fallback.

**No incluido:** autenticación con contraseñas, servidor TURN y persistencia de archivos en el servidor.
