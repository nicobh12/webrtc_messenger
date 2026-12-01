# Documento Final — Mensajero WebRTC en Arquitectura Distribuida

**Título:** Mensajero WebRTC en Arquitectura Distribuida: chat, videollamada grupal y compartición de pantalla sobre contenedores Docker

**Autor:** Nicolle Bustamante Hernández 
**Asignatura:** Sistemas Distribuidos — Laboratorio de WebRTC  
**Institución:** Universidad Tecnológica de Pereira  
**Fecha:** 30 de noviembre de 2026  
---

## Tabla de contenido

1. Introducción
2. PARTE 1. MANUAL TÉCNICO
   - 1.1 Requisitos previos
   - 1.2 Estructura del proyecto
   - 1.3 Construcción de la imagen Docker
   - 1.4 Despliegue con Docker Compose
   - 1.5 Red y comunicación entre nodos
   - 1.6 Señalización WebSocket
   - 1.7 Chat 1 a 1 y multicast
   - 1.8 Videollamada 1 a 1
   - 1.9 Videollamada grupal en malla
   - 1.10 Compartir pantalla
   - 1.11 Transferencia de archivos
   - 1.12 Participantes, ancho de banda y bloqueo de compartición
   - 1.13 HTTPS autofirmado para acceso desde celular
   - 1.14 Problemas encontrados y soluciones
3. PARTE 2. MANUAL DE USUARIO
   - 2.1 Iniciar la aplicación
   - 2.2 Conectarse y ver el directorio
   - 2.3 Chatear 1 a 1
   - 2.4 Chatear con varios destinatarios
   - 2.5 Hacer una videollamada 1 a 1
   - 2.6 Hacer una videollamada grupal
   - 2.7 Compartir pantalla
   - 2.8 Enviar archivos
   - 2.9 Errores comunes y qué hacer
4. PARTE 3. EXPLICACIÓN DEL PROYECTO
   - 3.1 Arquitectura general y despliegue
   - 3.2 Diagrama de componentes
   - 3.3 Secuencia de la videollamada 1 a 1
   - 3.4 Secuencia de entrada a una sala grupal (RETO)
   - 3.5 Secuencia de transferencia de archivos
   - 3.6 Diagramas de estados
   - 3.7 Flujo de señalización, medios y datos
   - 3.8 Decisiones tomadas y cambios frente a la arquitectura de referencia
   - 3.9 Problemas resueltos
   - 3.10 RETO: llamada grupal y compartición de pantalla
5. Conclusiones y trabajo futuro
6. Referencias

---

## Introducción

Este documento describe el estado final del **Mensajero WebRTC en Arquitectura Distribuida**, una aplicación de comunicaciones en tiempo real compuesta por dos nodos Node.js desplegados con Docker Compose y un cliente web en JavaScript vanilla. El sistema permite chat uno a uno y multicast, videollamadas uno a uno, llamadas grupales en malla para tres o cuatro participantes, compartición de pantalla, transferencia de archivos por `RTCDataChannel` con verificación SHA-256, historial local de conversaciones, lista de participantes, control de resolución según el número de participantes y bloqueo de compartición simultánea de pantalla. El documento se organiza en tres partes: un **Manual Técnico** que reproduce paso a paso la construcción y el despliegue con evidencias reales del laboratorio; un **Manual de Usuario** orientado a la operación diaria; y una **Explicación del Proyecto** con los diagramas UML actualizados, las secuencias, los estados, la matriz de decisiones, los problemas resueltos y las respuestas al RETO del Bloque H. Todas las afirmaciones técnicas se contrastaron con el código de `server/` y `public/js/`; cuando una función no existe, se indica explícitamente como no implementada.

---

# PARTE 1. MANUAL TÉCNICO

El manual técnico describe cómo se construyó, desplegó y verificó el sistema. En este se documenta el proceso de construcción del proyecto, anexando evidencias de laboratorio, capturas de pantalla y logs de ejecución. 

## 1.1 Requisitos previos

El proyecto se ejecuta completamente en contenedores; las herramientas locales solo se necesitan para construir la imagen, clonar el repositorio, generar certificados o ejecutar el servidor sin Docker. Los contenedores comparten el kernel del host y se aíslan mediante namespaces [1], [3], [5]; en Windows se apoyan en WSL 2. Los requisitos son:

| Requisito | Versión observada o mínima | Uso dentro del proyecto |
| :--- | :--- | :--- |
| Docker Desktop con backend WSL 2 | Docker 29.9.3, Compose v5.7.0 | Construir la imagen y ejecutar `nodo-a` y `nodo-b`. |
| WSL 2 con Ubuntu | WSL 3.0.5.0, Ubuntu 2 | Terminal de trabajo y ejecución de comandos Docker/OpenSSL. |
| Node.js | `>=18` en `package.json`; imagen `node:18-alpine` | Ejecutar el servidor dentro de la imagen. En el host se observó Node v24.22.3, también compatible. |
| npm | 11.19.1 en el host | Instalar dependencias solo si se ejecuta sin Docker. |
| Git | 2.53.0 | Clonar y versionar el proyecto. |
| Navegador Chromium o Firefox | Versión actual | Cliente web con soporte de WebRTC, `getUserMedia` y `getDisplayMedia`. |
| OpenSSL | Incluido en Git Bash, WSL o distribución local | Generar `certs/server.key` y `certs/server.crt` para HTTPS. |
| Puertos libres | `3000` y `3001` en el host | Publicación de `nodo-a` y `nodo-b`. |

Comandos de verificación ejecutados en el entorno de laboratorio:

```bash
docker --version
docker compose version
wsl --version
node --version
npm --version
git --version
```

![Instalación de Docker Desktop con backend WSL 2](evidencias/instalacion_docker.png)

*Figura 1.1. Instalador de Docker Desktop. Se selecciona la instalación para todos los usuarios con backend WSL 2, que es el modo utilizado por el proyecto.*

![Versión de WSL y distribución Ubuntu](evidencias/wsl_instalacion.png)

*Figura 1.2. `wsl --version` reporta WSL 3.0.5.0 y `wsl --list --verbose` muestra Ubuntu en versión 2. WSL 1 no es compatible con la configuración del equipo.*

![Versiones de Docker y prueba hello-world](evidencias/hw_cmd.png)

*Figura 1.3. Docker 29.9.3 y Docker Compose v5.7.0. La ejecución de `hello-world` confirma que el cliente contacta al daemon, descarga la imagen y crea un contenedor.*

![Versiones de Node.js y npm en WSL](evidencias/npm_node_config.png)

*Figura 1.4. Node v24.22.3 y npm 11.19.1 instalados mediante `nvm` en WSL. La imagen Docker fija Node 18 para que el despliegue no dependa de la versión del host.*

![Versión de Git y estado del repositorio](evidencias/git_config.png)

*Figura 1.5. Git 2.53.0, rama `main`, remoto `github.com/nicobh12/webrtc_messenger` y listado parcial de la raíz del proyecto.*

> **Nota.** La captura de Git muestra un estado anterior del repositorio. La versión final añade `server/`, `public/`, `docker-compose.yml` y `Dockerfile`, que se describen en la sección 1.2.

## 1.2 Estructura del proyecto

La organización separa el servidor de señalización, el cliente web, la configuración de despliegue y la documentación:

```text
webrtc_messenger/
├── server/
│   ├── server.js          # HTTP/HTTPS, WebSocket, /health, /api/state, heartbeat
│   ├── signaling.js       # Registro, presencia, chat, llamadas, salas y enlaces /peer
│   └── rooms.js           # Estado en memoria: usuarios, salas, enlaces y presencia
├── public/
│   ├── index.html         # Interfaz: vídeo, chat, controles y plantillas
│   ├── css/
│   │   └── style.css      # Diseño, grid de vídeo, panel de participantes y estados
│   └── js/
│       ├── app.js         # Orquestación de UI, llamadas, salas, pantalla y archivos
│       ├── signaling.js   # WebSocket de señalización y Perfect Negotiation
│       ├── webrtc.js      # RTCPeerConnection, DataChannel y pistas
│       ├── chat.js        # Mensajes, multicast, historial y fallback
│       ├── media.js       # getUserMedia, getDisplayMedia y utilidades de pistas
│       └── fileTransfer.js# Chunks, control de flujo y SHA-256
├── certs/                 # Certificados TLS locales (no se versiona la clave)
├── docs/
│   ├── informe_investigacion_webrtc.md
│   ├── Documento_Final.md
│   ├── evidencias/
│   └── uml/
├── Dockerfile
├── docker-compose.yml
├── package.json
└── README.md
```

| Archivo | Responsabilidad real en el código |
| :--- | :--- |
| `server/server.js` | Crea el servidor HTTP o HTTPS según la existencia de certificados, sirve `public/`, monta `/health` y `/api/state`, acepta WebSocket en `/` y `/peer`, ejecuta el heartbeat cada 15 s y cierra ordenadamente con `SIGINT`/`SIGTERM`. |
| `server/signaling.js` | Valida y enruta `register`, `chat`, `chat-multicast`, `offer`/`answer`/`candidate`, controles `call-*` y mensajes `room-*`; mantiene los enlaces entre nodos, la deduplicación y los acuses. |
| `server/rooms.js` | Estructuras `Map` de usuarios locales/remotos, salas, enlaces y presencia; implementa `createRoom`, `joinRoom`, `leaveRoom`, `destroyRoom` y `roomParticipants`. |
| `public/js/app.js` | Máquina de estados de llamada, promoción de 1 a 1 a sala, panel de participantes, perfiles de resolución, compartición de pantalla y envío/recepción de archivos. |
| `public/js/webrtc.js` | Una `RTCPeerConnection` por par, Perfect Negotiation con roles `polite`/`impolite`, DataChannel `chat`, `addLocalTracks` y `replaceVideoTrack`. |
| `public/js/signaling.js` | Envía `offer`/`answer`/`candidate` por WebSocket y aplica rollback, cola de candidatos y validación de estados. |
| `public/js/chat.js` | Historial por conversación en `localStorage`, envío P2P con fallback WebSocket, multicast por destinatario y estados de entrega. |
| `public/js/media.js` | `getUserMedia` con cancelación de eco, `getDisplayMedia`, `stopStream`, `toggleTrack` y `onScreenEnded`. |
| `public/js/fileTransfer.js` | `sendFile`, `handleFileMessage`, chunks de 16 KiB, umbral de 64 KiB y verificación SHA-256. |
| `Dockerfile` | Imagen `node:18-alpine` con dependencias de producción y el servidor copiado. |
| `docker-compose.yml` | Dos servicios, puertos publicados, volúmenes, variables `PEER_NODES` y healthcheck. |


![Árbol del proyecto](evidencias/arbol_proyecto.png)

*Figura 1.6. Árbol de directorios del proyecto. La raíz contiene `Dockerfile`, `docker-compose.yml`, `package.json` y `README.md`. El servidor está en `server/`, el cliente web en `public/` y la documentación en `docs/`.*

## 1.3 Construcción de la imagen Docker

El `Dockerfile` es deliberadamente mínimo y aprovecha la caché de capas:

| Instrucción | Efecto |
| :--- | :--- |
| `FROM node:18-alpine` | Base Alpine con Node 18; imagen pequeña y reproducible. |
| `WORKDIR /app` | Directorio de trabajo dentro del contenedor. |
| `COPY package.json ./` | Copia primero el manifiesto para cachear la instalación. |
| `RUN npm install --omit=dev && npm cache clean --force` | Instala solo dependencias de producción (`express`, `ws`) y limpia la caché. |
| `COPY server ./server` | Copia el servidor de señalización. |
| `COPY public ./public` | Copia el cliente web. |
| `EXPOSE 3000` | Declaración documental del puerto interno; la publicación real la hace Compose. |
| `VOLUME ["/app/certs"]` | Punto de montaje para certificados TLS. |
| `CMD ["node", "server/server.js"]` | Proceso principal del contenedor. |

Una imagen de contenedor empaqueta la aplicación y sus dependencias en capas inmutables que se comparten entre `nodo-a` y `nodo-b` [1], [5]. La construcción se realiza con:

```bash
docker compose build
# o, en un solo paso:
docker compose up --build
```

El orden de las capas hace que un cambio en `server/` o `public/` no obligue a reinstalar `node_modules`; solo se reconstruyen las capas posteriores a `COPY package.json`. No existen dependencias de desarrollo declaradas, por lo que `--omit=dev` no elimina nada necesario para ejecutar el servidor.

![Construcción de la imagen y arranque de los dos nodos](evidencias/compose_log_f2.png)

*Figura 1.7. `docker compose up --build` completa las 15 capas de la imagen, construye `webrtc_messenger-nodo-a` y `webrtc_messenger-nodo-b`, crea la red y arranca ambos contenedores. Los logs muestran los dos servidores escuchando en el puerto 3000.*

La captura corresponde a una fase anterior del proyecto: el mensaje de chat que aparece en los logs se difundía a un cliente, mientras que la versión final enruta cada mensaje a un `target` concreto. El proceso de build y el arranque de los contenedores es el mismo.

## 1.4 Despliegue con Docker Compose

`docker-compose.yml` declara dos servicios construidos desde el mismo `Dockerfile`:

| Propiedad | `nodo-a` | `nodo-b` |
| :--- | :--- | :--- |
| `container_name` | `nodo-a` | `nodo-b` |
| `NODE_NAME` | `nodo-a` | `nodo-b` |
| `PORT` interno | `3000` | `3000` |
| `PEER_NODES` | `nodo-b` | `nodo-a` |
| `ports` | `3000:3000` | `3001:3000` |
| `volumes` | `./public:/app/public`, `./certs:/app/certs:ro` | Igual |
| `healthcheck` | `GET /health` cada 10 s, timeout 3 s, 3 reintentos, inicio 5 s | Igual |
| `restart` | `unless-stopped` | `unless-stopped` |

No se declara la sección `networks`: Docker Compose crea la red bridge por defecto del proyecto, cuyo nombre es `webrtc_messenger_default` [6], [20]. Ambos servicios se resuelven por su nombre (`nodo-a`, `nodo-b`) mediante el DNS interno de Docker, y la publicación de puertos se declara con el par `host:contenedor` [7], [21]. Los enlaces entre servidores usan `ws://nodo-b:3000/peer` y `ws://nodo-a:3000/peer`; nunca `localhost`, porque dentro de cada contenedor `localhost` apunta a sí mismo.

El healthcheck se adapta a HTTP o HTTPS: comprueba si existen `certs/server.key` y `certs/server.crt` y elige `http` o `https` en consecuencia; en HTTPS usa `rejectUnauthorized: false` porque el certificado es autofirmado. El volumen `./public` permite editar el cliente sin reconstruir la imagen, y `./certs:ro` monta los certificados en solo lectura.

Comandos de operación:

```bash
docker compose up --build -d      # construir y arrancar en segundo plano
docker compose ps                 # estado y puertos
docker compose logs -f            # logs de ambos nodos
docker compose logs -f nodo-a     # logs de un solo nodo
docker compose down               # detener y eliminar contenedores y red
```

![Contenedores nodo-a y nodo-b en Docker Desktop](evidencias/f2_contenedores.png)

*Figura 1.8. Docker Desktop muestra `nodo-a` publicado en `3000:3000` y `nodo-b` en `3001:3000`, ambos en ejecución. El nombre de la red por defecto aparece asociado al proyecto `webrtc_messenger`.*

![Arranque de Compose y logs de ambos nodos](evidencias/logs_mismo_nodo.png)

*Figura 1.9. `docker compose up -d` crea la red `webrtc_messenger_default` y arranca `nodo-a` y `nodo-b`. Los logs confirman que ambos servidores escuchan en el puerto 3000 y que los clientes se conectan por WebSocket. La captura es de la versión inicial; en la versión final el chat incluye `target` y se enruta de forma dirigida.*

## 1.5 Red y comunicación entre nodos

Los nodos se comunican por la red bridge mediante un WebSocket dedicado en la ruta `/peer` [14], [15]. El enlace se identifica con el parámetro `?node=<nombre>`:

```text
nodo-a  →  ws://nodo-b:3000/peer?node=nodo-a
nodo-b  →  ws://nodo-a:3000/peer?node=nodo-b
```

Si existen certificados, `buildPeerUrl` genera `wss://` y el cliente de nodo usa el certificado local como `ca`, con `checkServerIdentity` deshabilitado porque el certificado es autofirmado. El servidor rechaza una conexión sin `node` o un nodo que intente enlazarse consigo mismo.

El protocolo entre nodos es JSON y contiene los siguientes mensajes:

| Mensaje | Dirección | Función |
| :--- | :--- | :--- |
| `peer-hello` | Al establecer el enlace | Envía `node`, `sessionId`, `seq` y la lista de usuarios locales. |
| `peer-presence` | Nodo → nodo | Notifica `join` o `leave` de un usuario con un `seq` monotónico; los mensajes obsoletos se ignoran. |
| `peer-chat` | Nodo origen → nodo destino | Entrega un chat a un usuario local del nodo destino. No se reenvía a un tercer nodo. |
| `peer-ack` | Nodo destino → nodo origen | Confirma entrega o indica `offline`; el origen tiene un timeout de 5 s. |
| `peer-signal` | Nodo origen → nodo destino | Reenvía `offer`, `answer`, `candidate` y controles `call-*`. Tampoco se reenvía. |
| `peer-room` | Nodo origen → nodo destino | Transporta `room-create`, `room-join`, `room-invite`, `room-leave`, `room-destroy`, `room-participant-*`, `room-destroyed`, `room-error` y `room-busy`. |
| `peer-user-conflict` | Nodo → nodo | Resuelve un `userId` duplicado entre nodos por orden lexicográfico del nombre del nodo. |

El servidor mantiene `peerLinks` como `Map<nodeId, Set<socket>>`. Pueden coexistir un enlace entrante y uno saliente hacia el mismo nodo; `getPeerSocket` prefiere el saliente y deja el otro como respaldo. La reconexión es exponencial con jitter: 500 ms, 1 s, 2 s, 4 s, 8 s como máximo, más hasta 250 ms aleatorios. La caché `seenPeerMessages` deduplica `peer-chat` durante 60 s y se limpia cada 30 s. El heartbeat del servidor hace `ping` cada 15 s y termina los sockets que no responden con `pong`.

La Figura 1.9 (`logs_mismo_nodo.png`) evidencia el arranque de ambos nodos y la conexión de clientes por WebSocket.


## 1.6 Señalización WebSocket

El cliente abre un WebSocket contra el mismo origen de la página:

```js
const WS_PROTOCOL = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const WS_URL = `${WS_PROTOCOL}//${window.location.host}`;
```

El servidor acepta la conexión en `/` para clientes y en `/peer` para nodos. Tras el handshake HTTP Upgrade definido en RFC 6455 [14], el cliente envía `register` con su `userId`. El servidor valida el identificador con `^[A-Za-z0-9._-]{1,64}$`, rechaza duplicados locales o remotos y responde con `welcome`, que incluye el nodo, la sesión, el directorio y los enlaces activos. Después, cada cambio de presencia se difunde como `presence`.

La señalización WebRTC usa mensajes JSON con `type`, `sender`, `target` y `sdp` o `candidate`; el intercambio de descripciones y candidatos sigue el modelo de WebRTC 1.0 e ICE [8], [22]:

| Tipo | Campos principales | Enrutamiento |
| :--- | :--- | :--- |
| `offer` / `answer` | `sdp: { type, sdp }` | Directo si el destino es local; `peer-signal` si está en otro nodo. |
| `candidate` | `candidate` (objeto ICE o `null`) | Igual que `offer`/`answer`; los candidatos que llegan antes de la descripción remota se encolan. |
| `call-invite` | `target` | Control de llamada 1 a 1. |
| `call-accept` / `call-reject` / `call-hangup` / `call-busy` | `target`, `reason` opcional | Control de llamada 1 a 1. |
| `signal-error` | `signalType`, `target`, `reason` | Respuesta del servidor si el destino está `offline` o el enlace es `peer-unreachable`. |

La señalización **no usa acuses**: WebRTC reintenta y renegocia por sí mismo. El servidor solo valida el SDP/candidato y enruta; nunca interpreta medios. El tamaño máximo de mensaje WebSocket es 64 KiB, suficiente para SDP y candidatos, pero no para archivos (que viajan por `RTCDataChannel`). Un mensaje que no sea JSON válido recibe `error` con código `invalid-json`; un tipo desconocido recibe `unknown-type`.

El cliente aplica **Perfect Negotiation** [18]: el `userId` lexicográficamente menor es `polite`, el otro es `impolite`. Ante una colisión de ofertas, el `polite` hace rollback de su descripción local y acepta la remota; el `impolite` ignora la oferta y sus candidatos. Los candidatos recibidos antes de `setRemoteDescription` se guardan en `pendingCandidates` y se aplican después.

![Handshake WebSocket contra los puertos 3000 y 3001](evidencias/wscat_f2.png)

*Figura 1.11. `wscat` establece conexiones WebSocket contra `ws://localhost:3000` y `ws://localhost:3001` y envía texto plano. La captura de la versión inicial demuestra el handshake y la disponibilidad de ambos nodos; el cliente final usa la raíz `/` y mensajes JSON.*

![Captura de frames de señalización](evidencias/ws_frames_senalizacion.png)

*Figura 1.12. Registro de eventos de negociación y establecimiento de una conexión WebRTC entre dos pares (pc1 y pc2). Se observa el intercambio de mensajes SDP (offer y answer), la resolución de una colisión mediante rollback, el intercambio de candidatos ICE y el establecimiento exitoso de la conexión. Finalmente, se evidencia la recepción y apertura de un RTCDataChannel denominado chat.*

## 1.7 Chat 1 a 1 y multicast

El chat usa un `RTCDataChannel` etiquetado `chat`, fiable y ordenado (`ordered: true`), con `binaryType = 'arraybuffer'` [13]. El canal se crea durante la negociación de la `RTCPeerConnection`; el extremo `impolite` crea el canal local y el `polite` lo recibe por `ondatachannel`. El mismo canal transporta texto y archivos: los mensajes que empiezan por `{` y tienen `type` `file-*` se derivan a `fileTransfer.js`; los `ArrayBuffer` se tratan como chunks binarios.

El envío de un mensaje sigue esta secuencia:

1. El usuario selecciona uno o varios chips del directorio. Un clic normal reemplaza la selección; `Ctrl`/`Cmd` + clic añade o quita.
2. Al enviar, el cliente espera hasta 10 s a que el DataChannel esté abierto (`waitForDataChannel`).
3. Si el canal está abierto, envía `{ messageId, sender, text, timestamp }` por `RTCDataChannel` y marca el mensaje como `enviado por RTCDataChannel`.
4. Si el canal no abre o falla el envío, usa el WebSocket con `type: 'chat'` y marca `enviado por WebSocket (fallback)`.
5. El servidor entrega localmente o reenvía por `peer-chat`; el nodo destino responde `peer-ack` y el origen muestra `entregado · <nodo>` o un error (`offline`, `peer-unreachable`, `timeout`, `remote-error`).
6. En multicast, el cliente intenta el DataChannel con cada destinatario y envía por `chat-multicast` solo a los que fallaron. El servidor responde `chat-multicast-ack` con un resultado por destino; la interfaz muestra `para: A, B, C` y el conteo de entregas.

El historial se guarda por conversación en `localStorage` bajo la clave `webrtc-messenger.conversations`, con un máximo de 500 mensajes por usuario. La selección de destinatarios se guarda en `webrtc-messenger.targets` y el identificador en `webrtc-messenger.userId`. El historial es local al origen: `localhost:3000` y `localhost:3001` son orígenes distintos y no comparten `localStorage`. Los mensajes se limitan a 2000 caracteres.

![Chat y directorio con enrutamiento entre nodos](evidencias/chat_v1.png)

*Figura 1.13. Directorio con usuarios de `nodo-a` y `nodo-b`, mensajes con la etiqueta del nodo de origen y estados `entregado · nodo-a` / `entregado · nodo-b`. La captura es de la versión inicial, cuando el chat viajaba por WebSocket; la versión final conserva el directorio y añade el envío P2P con fallback.*

![Dos clientes conectados al mismo nodo](evidencias/chat_mismo_nodo.png)

*Figura 1.14. Dos clientes abiertos en el mismo nodo intercambian mensajes. La captura es de la versión inicial, cuando el chat viajaba por WebSocket; la captura muestra el comportamiento de difusión de esa etapa; en la versión final el servidor entrega solo al `target` indicado y el cliente intenta primero el `RTCDataChannel`.*


![Chat multicast con tres destinatarios](evidencias/chat_multicast_3.png)

*Figura 1.16. Chat multicast con tres destinatarios, dos en el mismo nodo y uno en otro nodo. La captura es de la versión inicial, cuando el chat viajaba por WebSocket; la versión final conserva el directorio y añade el envío P2P con fallback.*

## 1.8 Videollamada 1 a 1

La llamada 1 a 1 no crea sala ni expone un `roomId`. El cliente usa un único `activePeer` y una máquina de estados con cuatro valores: `idle`, `calling`, `ringing` e `in-call`.

1. El invitador selecciona un único destinatario y pulsa **Iniciar videollamada**. `startCall` verifica que no haya otra llamada, captura cámara y micrófono con `getUserMedia`, aplica el perfil de resolución y pasa a `calling`.
2. Envía `call-invite` por WebSocket. El receptor pasa a `ringing` y muestra el banner **«<usuario> te está llamando»** con **Aceptar** y **Rechazar**. En este estado **no** llama a `getUserMedia`, **no** crea la `RTCPeerConnection` y **no** añade pistas: no recibe vídeo antes de aceptar.
3. Si el receptor está ocupado, responde `call-busy`; si rechaza, `call-reject` con `reason: 'declined'`. El invitador vuelve a `idle` y detiene la cámara.
4. Si acepta, captura sus medios, envía `call-accept`, crea la `RTCPeerConnection`, añade sus pistas y queda en `in-call`. El invitador, al recibir `call-accept`, hace lo mismo. La negociación SDP se dispara con `onnegotiationneeded` y se resuelve con Perfect Negotiation [8], [9], [18].
5. `ontrack` asigna el `MediaStream` remoto al elemento `<video>` del par. El vídeo local está silenciado (`muted`) para evitar eco; el audio remoto se reproduce automáticamente. La captura usa `getUserMedia` con restricciones de audio y vídeo [16], [25], y los códecs negociados por el navegador cumplen los requisitos de audio y vídeo de WebRTC [12], [23], [24].
6. **Mutear** cambia `track.enabled` del audio; **Apagar cámara** cambia `track.enabled` del vídeo. No se renegocia SDP: el receptor ve el último frame o un vídeo congelado según el navegador, pero la pista sigue existiendo.
7. **Colgar** envía `call-hangup`, cierra la `RTCPeerConnection`, elimina las pistas locales y detiene el stream. El otro extremo recibe `call-hangup` y ejecuta la misma limpieza.

| Estado | Quién lo tiene | Significado | Medios |
| :--- | :--- | :--- | :--- |
| `idle` | Ambos | Sin llamada. | Sin captura. |
| `calling` | Invitador | Esperando aceptación. | Vista previa local; sin PC ni tracks remotos. |
| `ringing` | Invitado | Invitación recibida. | Sin captura; sin PC. |
| `in-call` | Ambos | Llamada aceptada y negociada. | SRTP en ambos sentidos. |

![Videollamada 1 a 1 entre PC y celular en la LAN](evidencias/videollamada_LAN_pc.png)

*Figura 1.17. Llamada 1 a 1 establecida entre la PC (`pc`, nodo-b) y el celular (`celular`, nodo-a). Se ven el vídeo local y el remoto, el directorio con ambos usuarios y los controles de mute, cámara y colgar.*

![Videollamada vista desde el celular](evidencias/videollamada_LAN_cel.jpeg)

*Figura 1.18. El celular accede por HTTPS a `10.28.240.117:3000`, aparece como `celular` en `nodo-a`, con enlace a `nodo-b`, y muestra el vídeo local y el de la PC. Es la misma sesión de la figura anterior vista desde el otro extremo.*

![Banner de llamada entrante](evidencias/banner_llamada_entrante.png)

*Figura 1.19. Banner «<usuario> te está llamando» con los botones **Aceptar** y **Rechazar**. El invitado aún no ha capturado medios.*

![Controles de mute y cámara](evidencias/controles_mute_camara.png)

*Figura 1.20. Controles **Mutear** y **Apagar cámara** en una llamada activa, con los estados alternos **Activar micrófono** y **Encender cámara**. La pista sigue existiendo aunque se deshabilite.*


## 1.9 Videollamada grupal en malla

La llamada grupal se activa cuando hay **tres o más participantes**. Hay dos formas de entrar a una sala:

- **Llamada grupal directa:** el usuario selecciona dos o más chips y pulsa **Iniciar videollamada**. `createGroupCall` captura medios, envía `room-create`, recibe `room-created` con el `roomId`, se une como propietario y envía `room-invite` a cada destinatario.
- **Promoción desde 1 a 1:** en una llamada 1 a 1, **Añadir participante** llama a `inviteParticipant`. Si no hay sala, `promoteToOneToOneToGroup` crea una, conserva el par existente e invita al nuevo usuario. La `RTCPeerConnection` c1–c2 no se reinicia; solo cambia la pertenencia a la sala.

El servidor mantiene las salas en memoria con `createRoom`, `joinRoom`, `leaveRoom`, `destroyRoom` y `roomParticipants`. La sala se destruye cuando queda vacía o con un solo participante, y el servidor notifica `room-participant-left` y `room-destroyed`.

| Mensaje | Emisor | Efecto |
| :--- | :--- | :--- |
| `room-create` | Cliente | Crea una sala y responde `room-created` con `roomId`, `owner` y participantes. |
| `room-invite` | Participante | Envía la invitación a uno o varios `targets`; incluye `roomId`, `owner` y participantes actuales. |
| `room-join` | Invitado | Añade al usuario a la sala; responde `room-joined` y notifica `room-participant-joined` a los presentes. |
| `room-leave` | Participante | Lo saca de la sala; notifica `room-participant-left`; destruye la sala si queda uno. |
| `room-destroy` | Propietario | Destruye la sala y notifica `room-destroyed`. |
| `room-busy` | Invitado | Informa al invitador de que no puede unirse porque está en otra llamada. |
| `room-error` | Servidor | `not-found`, `not-participant`, `invalid-targets`, `not-owner`, `create-failed`, `peer-unreachable` o `invalid-room`. |

El flujo de aceptación es el siguiente:

1. El invitado recibe `room-invite` y ve el chip **Llamada grupal · Unirse**. Aún no captura medios.
2. Al pulsar **Unirse**, `acceptRoomInvite` envía `room-join` al propietario, captura medios y crea una `RTCPeerConnection` por cada participante de la lista con `addRoomPeer`.
3. El servidor responde `room-joined` con la lista completa y notifica `room-participant-joined` a los participantes previos.
4. Cada participante previo ejecuta `addRoomPeer(roomId, nuevoUsuario)`: crea su PC, añade sus pistas y negocia. Perfect Negotiation resuelve la colisión si ambos lados ofertan a la vez.
5. La malla queda completa: con \(N\) participantes hay \(\frac{N(N-1)}{2}\) conexiones y cada cliente mantiene \(N-1\) flujos de subida y \(N-1\) de bajada.

Cuando un participante sale, el cliente actualiza `roomParticipants` y conserva `activeRoom` y el mismo `roomId`, aunque queden solo dos participantes. Una invitación posterior reutiliza esa sala con `room-invite`; no se migra el peer restante a `activePeer` ni se crea una sala nueva. Si solo queda un miembro, el servidor destruye la sala y el cliente finaliza la sesión al recibir `room-destroyed`. Unirse por ID usa `joinRoomById`, valida `^[A-Za-z0-9_-]{1,64}$` y espera `room-joined` con un timeout de 10 s.

La promoción parte de la llamada 1 a 1 documentada en las Figuras 1.17 y 1.18; el flujo completo de la sala se representa en la Figura 3.4.

![Sala grupal con tres participantes](evidencias/grupo_3_participantes.png)

*Figura 1.21. Sala de tres participantes en malla. El panel **Participantes** muestra los tres usuarios y el grid de vídeo refleja las conexiones c1–c2, c1–c3 y c2–c3.*

![Sala grupal con cuatro participantes](evidencias/reto_grupal_4.png)

*Figura 1.22. Sala de cuatro participantes con el grid completo. Es la evidencia principal del RETO: seis conexiones P2P y tres flujos de subida y bajada por cliente.*

## 1.10 Compartir pantalla

La compartición de pantalla está disponible solo durante una llamada activa (1 a 1 o grupal). El botón **Compartir pantalla** llama a `startScreenShare`:

1. Verifica que no se esté compartiendo ya, que no haya otro compartidor remoto y que la llamada siga activa.
2. Captura la pantalla con `getDisplayMedia({ video: true, audio: false })` [19]. El audio de pantalla **no está implementado**; para incluirlo habría que solicitar `audio: true` y añadir la pista de audio.
3. Obtiene la pista de vídeo de la cámara (`cameraTrack`) para poder restaurarla.
4. Para cada par de la llamada, llama a `replaceVideoTrack(peer, screenTrack)`, que localiza el `RTCRtpSender` de vídeo y ejecuta `sender.replaceTrack(screenTrack)`.
5. Muestra la pantalla en la vista local y registra `onScreenEnded` en la pista. Si el usuario pulsa **Dejar de compartir** en el diálogo nativo del sistema, la pista termina y `stopScreenShare` restaura la cámara.
6. Al detener, recorre los pares activos, vuelve a `replaceVideoTrack(peer, cameraTrack)`, detiene el stream de pantalla y actualiza la vista local.

**Bloqueo de compartición simultánea.** El cliente mantiene `remoteScreenSharer`, calculado a partir de las teselas remotas marcadas como pantalla. Si ya hay alguien compartiendo y el `userId` local es lexicográficamente mayor, la captura se detiene y se muestra «Otro participante está compartiendo; tu compartición se detuvo». Si el `userId` local es menor, se permite y el otro extremo debe detenerse al detectar el cambio. Es una política de **desempate lexicográfico**, no un bloqueo atómico del servidor: dos clics simultáneos pueden capturar brevemente y uno de los dos se detiene.

La Figura 1.23 muestra la compartición en la llamada grupal; las Figuras 1.24 a 1.26 detallan la vista local, la vista remota y el aviso de bloqueo.

![Compartición de pantalla en la llamada grupal](evidencias/screen_share.png)

*Figura 1.23. Compartición de pantalla desde el PC (`pc`, nodo-b) hacia el celular (`celular`, nodo-a). La vista local muestra la pantalla compartida y la remota muestra la misma pantalla en el celular. La captura es de la versión final, que mantiene el flujo de la versión inicial y añade el bloqueo lexicográfico.*

![Vista local durante la compartición de pantalla](evidencias/pantalla_compartida_local.png)

*Figura 1.24. Vista local durante la compartición: la pantalla sustituye a la cámara y el botón cambia a **Dejar de compartir**.*

![Pantalla compartida vista por el receptor](evidencias/pantalla_compartida_remota.png)

*Figura 1.25. Tesela remota agrandada con la clase `video-tile--screen-share`; el receptor ve la pantalla compartida sin audio.*

![Aviso de compartición simultánea](evidencias/aviso_bloqueo_pantalla.png)

*Figura 1.26. Aviso que aparece cuando un segundo participante intenta compartir mientras otro ya lo está haciendo.*

## 1.11 Transferencia de archivos

La transferencia usa el mismo `RTCDataChannel` fiable y ordenado del chat [13]. No hay fallback HTTP: si el canal P2P no está abierto, el archivo no se envía. El límite es de **50 MiB por archivo** y se valida tanto al seleccionar como al enviar y al recibir.

El protocolo es:

| Mensaje | Contenido | Función |
| :--- | :--- | :--- |
| `file-meta` | `transferId`, `name`, `size`, `mime`, `hash` | Anuncia el archivo y su SHA-256; el receptor crea el buffer. |
| `file-chunk-meta` | `transferId`, `index`, `size` | Identifica el chunk binario que viene a continuación. |
| Binario | `ArrayBuffer` de hasta 16 KiB | Datos del archivo. |
| `file-end` | `transferId` | Cierra la transferencia; el receptor reensambla y verifica. |

El emisor calcula el SHA-256 con `crypto.subtle.digest` antes de enviar. Después fragmenta con `file.slice(offset, offset + 16384)`, envía la cabecera y el binario, y controla la cola con `channel.bufferedAmount`. Si supera `65536` bytes, espera el evento `bufferedamountlow` antes de continuar. El receptor valida que el `index` sea consecutivo, que el tamaño coincida con `min(16384, size - recibido)` y que no se reciban chunks sin metadatos. Al recibir `file-end`, concatena los chunks en un `Blob`, calcula su SHA-256 y compara con el hash anunciado; solo si coincide habilita el enlace **Descargar archivo**.

La interfaz muestra una tarjeta por transferencia con nombre, tamaño, barra `<progress>`, porcentaje, velocidad aproximada, estado y hash. El historial de chat registra «Enviaste …» o «Recibiste …» y el resultado de la verificación. En multicast, cada destinatario recibe su propia transferencia con un `transferId` independiente y la tarjeta agrega el progreso de todos. La Figura 1.31 documenta una transferencia de 20 MB, dentro del límite de 50 MiB.

El archivo **no se persiste**: el `Blob` y su URL temporal viven en memoria durante la sesión. Tras recargar la página, el historial conserva el registro textual, pero el enlace de descarga ya no está disponible. Tampoco se guarda el archivo en el servidor.

![Transferencia de archivo desde el emisor](evidencias/interfaz_transferencia_sender_v1.png)

*Figura 1.27. Tarjeta de envío con nombre, tamaño, barra al 100 %, velocidad, estado «Enviado; a la espera de la verificación remota» y hash SHA-256. La captura muestra un archivo de 1.2 MB; el código admite hasta 50 MiB.*

![Transferencia verificada en el receptor](evidencias/interfaz_transferencia_receiver_v1.png.png)

*Figura 1.28. El receptor ve la tarjeta al 100 %, el estado «Verificado», el hash SHA-256 y el enlace **Descargar archivo**. La verificación se realizó sobre el `Blob` reensamblado.*

![Historial de archivos enviados y recibidos](evidencias/interfaz_transferencia_receiver_v2.png.png)

*Figura 1.29. Historial de conversación con mensajes «Enviaste» y «Recibiste», tamaños (430 KB, 448 KB, 2.9 MB) y marcas de verificación. La tarjeta inferior conserva el hash y el enlace de descarga de la última transferencia.*

![Segunda vista del emisor con archivo de 2.9 MB](evidencias/interfaz_transferencia_sender_v2.png.png)

*Figura 1.30. Otra transferencia desde el emisor: 2.9 MB, barra completa, estado `1/1 enviados`, hash SHA-256 y el botón de adjuntar del formulario. La captura es de una versión previa; la versión final conserva el mismo flujo y añade el resumen por destinatario.*

![Transferencia de un archivo de 20 MB](evidencias/transferencia_20MB.png)

*Figura 1.31. Transferencia de un archivo de 20 MB con la barra de progreso, la velocidad sostenida y el estado por destinatario. El tamaño queda por debajo del límite de 50 MiB.*

![Error de transferencia interrumpida](evidencias/transferencia_error.png)

*Figura 1.32. La transferencia se detuvo al 65 % y la interfaz muestra `0/1 enviados · fallo con pc2`. Es la evidencia del manejo de errores cuando el canal se cierra o el destinatario se desconecta.*

## 1.12 Participantes, ancho de banda y bloqueo de compartición

El panel **Participantes** solo se muestra cuando la llamada tiene **más de dos participantes**. `renderParticipantsPanel` calcula la lista con `getCallParticipantIds`, oculta el botón si hay dos o menos y muestra una fila por participante. Si un participante remoto está compartiendo pantalla, su fila incluye un icono de pantalla. El panel **Añadir participante** lista a los usuarios del directorio que aún no están en la llamada y permite invitarlos; también incluye el campo **ID para compartir** y **Unirse por ID**.

![Panel de participantes en una llamada grupal](evidencias/panel_participantes.png)

*Figura 1.33. Panel **Participantes** con una fila por usuario, el icono de pantalla del participante que comparte y los botones para invitar o unirse por ID.*

El control de ancho de banda se aplica sobre la pista local de vídeo con `track.applyConstraints`:

| Participantes en la llamada | Perfil | Resolución objetivo |
| :--- | :--- | :--- |
| 2 o menos | `default` | 1280 × 720 |
| 3 | `540p` | 960 × 540 |
| 4 o más | `480p` | 640 × 480 |

`applyBandwidthControl` se ejecuta al iniciar la llamada, al entrar o salir de una sala, al aceptar una invitación y al encender la cámara. Si el navegador no admite `applyConstraints`, se conserva la resolución actual y se emite una advertencia en consola. **No se usa `RTCRtpSender.setParameters()` ni `maxBitrate`**: el control es de resolución, no de bitrate explícito. El código deja comentado que en producción podría usarse `setParameters` con `maxBitrate`.

El bloqueo de compartición simultánea se apoya en `remoteScreenSharer` y en el desempate lexicográfico descrito en la sección 1.10. No hay un bloqueo en el servidor ni un mensaje de control; por tanto, la garantía es **blanda** y puede existir una ventana breve de solapamiento. El panel se despliega sobre la misma interfaz de llamada que se muestra en la Figura 1.17.

## 1.13 HTTPS autofirmado para acceso desde celular

`navigator.mediaDevices` solo está disponible en un **contexto seguro**: HTTPS o `localhost` [16], [25]. Si se abre la aplicación por `http://192.168.x.x:3000` desde un celular, la cámara y el micrófono quedan bloqueados. Para pruebas en la LAN se generan certificados autofirmados:

```bash
mkdir -p certs
openssl genrsa -out certs/server.key 2048
openssl req -new -key certs/server.key -out certs/server.csr
openssl x509 -req -days 365 -in certs/server.csr -signkey certs/server.key -out certs/server.crt
```

`server.js` comprueba si existen `certs/server.key` y `certs/server.crt`. Si ambos existen, crea un servidor HTTPS y el cliente usa `wss://`; si falta alguno, arranca en HTTP y registra el aviso «HTTPS no configurado; el celular no podrá acceder a la cámara». Los certificados se montan en ambos contenedores como `./certs:/app/certs:ro`. Los enlaces entre nodos también pasan a `wss://` y usan el certificado local como `ca`.

El navegador mostrará una advertencia porque el certificado es autofirmado; se acepta manualmente para continuar. Esto es aceptable en un laboratorio de red de confianza, pero **no** debe usarse como certificado público ni compartir `server.key`.

El acceso desde el celular por HTTPS se documenta en la Figura 1.18: el dispositivo aparece como `celular` en `nodo-a`, mantiene el enlace con `nodo-b` y participa en la videollamada. Esa misma captura evidencia que el contexto seguro habilita la cámara. La Figura 1.35 muestra la generación de los certificados con OpenSSL.

## 1.14 Problemas encontrados y soluciones

| Problema | Causa | Solución implementada |
| :--- | :--- | :--- |
| IDs duplicados | Dos pestañas o dos nodos registran el mismo `userId`; el enrutamiento se vuelve ambiguo. | `registerUser` rechaza duplicados locales con `duplicate-user-id`; entre nodos se resuelve por orden lexicográfico del nombre del nodo y se expulsa al perdedor. |
| Doble enlace entre nodos | Ambos nodos se conectan entre sí y coexisten un enlace entrante y uno saliente. | `peerLinks` es `Map<nodeId, Set<socket>>`; `getPeerSocket` prefiere el saliente y el otro queda como respaldo. `sessionId`/`seq` descartan snapshots obsoletos. |
| El invitado recibe vídeo antes de aceptar | Si el invitador añadiera pistas al crear la PC, el invitado recibiría medios sin consentimiento. | La PC y las pistas se crean solo tras `call-accept`; el invitado no llama a `getUserMedia` hasta pulsar **Aceptar**. |
| Eco acústico en la misma PC | Dos pestañas reproducen el audio de la otra y realimentan el micrófono. | `echoCancellation`, `noiseSuppression` y `autoGainControl` activos; usar auriculares o mutear un extremo. |
| Grid saturado con 4+ | Cada cliente codifica y decodifica \(N-1\) flujos; cuatro participantes en un equipo consumen CPU. | Malla limitada a 3–4 recomendados; perfiles 540p/480p; cierre de PCs de pares que salen. |
| `applyConstraints` no cambia el bitrate | La restricción ajusta resolución, no la tasa de bits del codificador. | Se documenta la limitación; en producción se usaría `RTCRtpSender.setParameters()` con `maxBitrate`. |
| Solapamiento al compartir pantalla | Dos clientes pueden pulsar **Compartir** casi a la vez; no hay bloqueo del servidor. | Desempate lexicográfico con `remoteScreenSharer`; uno de los dos detiene su captura. |
| Transferencia interrumpida | El destinatario se desconecta o el canal se cierra a mitad del envío. | El receptor valida orden y tamaño; el emisor muestra el error y el historial marca el fallo. |
| Puerto ocupado | Otro proceso usa `3000` o `3001`. | `docker compose` falla con `port is already allocated`; se detiene el proceso o se cambia el mapeo. |
| Cámara bloqueada por contexto inseguro | La página se abre por IP privada en HTTP. | Usar `localhost` o generar certificados y abrir por HTTPS. |

---

# PARTE 2. MANUAL DE USUARIO

Esta parte describe el uso de la aplicación desde el punto de vista de una persona que no necesita conocer el código. Se asume que los dos nodos están desplegados y que el usuario tiene un navegador actualizado.

## 2.1 Iniciar la aplicación

1. Abrir una terminal en la raíz del proyecto.
2. Ejecutar `docker compose up --build -d` y esperar a que ambos contenedores estén saludables (`docker compose ps`).
3. Abrir `http://localhost:3000` para el nodo A y `http://localhost:3001` para el nodo B. Si existen certificados, usar `https://` y aceptar la advertencia del certificado autofirmado.
4. La aplicación asigna un identificador `cliente-<token>` y lo guarda en `localStorage`. Se puede cambiar con el botón de lápiz del encabezado. También se puede fijar por URL: `?user=alice&target=bob`.
5. El encabezado muestra el ID, el nodo, el estado de los enlaces entre nodos y el estado de la conexión (`Conectando…`, `Conectado`, `Desconectado`).

El arranque de los contenedores y los puertos publicados se muestran en las Figuras 1.9 y 1.8, respectivamente. La interfaz inicial, con el identificador, el nodo y el estado de conexión, se muestra en la Figura 1.13.

## 2.2 Conectarse y ver el directorio

Al abrir la página, el cliente se registra por WebSocket y recibe `welcome` y `presence`. El **Directorio** muestra un chip por cada usuario conectado, con su nombre, el nodo al que pertenece y un punto de estado P2P. Los usuarios del otro nodo aparecen con el nombre de ese nodo (`nodo-a` o `nodo-b`).

- Un clic normal selecciona solo a ese usuario y reemplaza la selección anterior.
- `Ctrl` + clic (Windows/Linux) o `Cmd` + clic (macOS) añade o quita usuarios de la selección.
- La etiqueta **Para** muestra la selección actual (`para: alice, bob`).
- El indicador **P2P** junto al formulario muestra `sin destinatario`, `sin conectar`, `conectando…`, `conectado`, `fallido` o `desconectado`.

El directorio con usuarios de ambos nodos y el estado de entrega se muestra en la Figura 1.13. El encabezado con `Nodo`, `Enlaces` y `Conectado`, junto con el directorio que incluye a `celular` y a un cliente local, se aprecia en la Figura 1.17.

## 2.3 Chatear 1 a 1

1. Seleccionar un único chip del directorio.
2. Escribir el mensaje en el campo inferior y pulsar **Enviar**.
3. El mensaje aparece alineado a la derecha con el estado:
   - `enviado por RTCDataChannel` si el canal P2P estaba abierto.
   - `enviado por WebSocket (fallback)` si el canal no abrió en 10 s.
   - `entregado · <nodo>` cuando el nodo destino confirma.
   - `no entregado · <motivo>` si el destinatario está desconectado, el nodo es inalcanzable o vence el timeout.
4. El historial se guarda por conversación y se recupera al volver a seleccionar el mismo usuario. **Borrar historial** elimina la conversación activa del `localStorage`.
5. El indicador P2P permite saber si el mensaje viajará directamente por el canal de datos o si se usará el servidor como respaldo.

Los mensajes propios y remotos con la etiqueta del nodo y el estado de entrega se muestran en la Figura 1.13. El indicador `P2P: conectado`, que confirma que el DataChannel está abierto, se muestra en la Figura 1.15.

## 2.4 Chatear con varios destinatarios

1. Seleccionar el primer usuario con un clic normal.
2. Mantener `Ctrl`/`Cmd` y hacer clic en los demás chips.
3. Verificar que la etiqueta **Para** enumera todos los destinatarios.
4. Escribir el mensaje y pulsar **Enviar**. El mensaje se muestra una vez con la etiqueta `para: A, B, C`.
5. El estado resume las entregas: `enviado por RTCDataChannel a N/N`, `entregado a N/M` o `fallo con ...`. Si algún destinatario no tiene canal P2P, el cliente usa `chat-multicast` por WebSocket solo para ese subconjunto.


## 2.5 Hacer una videollamada 1 a 1

1. Seleccionar un único usuario en el directorio.
2. Pulsar **Iniciar videollamada**. El navegador pedirá permiso de cámara y micrófono.
3. En el otro extremo aparece el banner **«<usuario> te está llamando»** con **Aceptar** y **Rechazar**.
4. Si se acepta, ambos ven el vídeo local y el remoto. El botón **Colgar** termina la llamada.
5. **Mutear** activa o desactiva el micrófono; **Apagar cámara** activa o desactiva la pista de vídeo. Ninguno de los dos corta la llamada.
6. Si el otro extremo rechaza, la interfaz muestra «<usuario> rechazó la llamada»; si está ocupado, «<usuario> está ocupado».

El receptor **no recibe vídeo antes de aceptar**: la captura, la `RTCPeerConnection` y las pistas se crean al pulsar **Aceptar**. Si se rechaza, no se captura nada.

La llamada activa entre PC y celular, con vídeo local, vídeo remoto y controles de mute, cámara y colgar, se muestra en la Figura 1.17. La misma llamada vista desde el celular se muestra en la Figura 1.18.

## 2.6 Hacer una videollamada grupal

**Opción A: iniciar una llamada grupal desde el directorio.**

1. Seleccionar dos o más usuarios con `Ctrl`/`Cmd` + clic.
2. Pulsar **Iniciar videollamada**. El cliente crea una sala, se une como propietario y envía una invitación a cada seleccionado.
3. Cada invitado ve el chip **Llamada grupal · Unirse** y puede aceptar o rechazar.
4. Al aceptar, se une a la sala y se crea una conexión directa con cada participante.

**Opción B: añadir un participante a una llamada 1 a 1.**

1. Durante una llamada 1 a 1, pulsar **Añadir participante**.
2. Elegir un usuario de la lista y pulsar **Invitar**. La llamada se promueve a sala sin reiniciar la conexión existente.
3. El invitado recibe la invitación y se une cuando quiera.

**Otras acciones:**

- **Unirse por ID:** pulsar **Unirse por ID**, introducir el `roomId` compartido y pulsar **Unirse**. La operación espera 10 s; si la sala no existe, muestra «La llamada grupal ya no existe».
- **Rechazar y unirse después:** el chip de invitación permanece disponible; se puede rechazar el banner y usar **Unirse** más tarde, siempre que la sala siga activa.
- **Salir y volver a entrar:** **Salir** envía `room-leave`; los demás reciben `room-participant-left`. Si la sala queda con dos personas, el cliente conserva `activeRoom`, el `roomId` y la sesión de sala; nuevas invitaciones reutilizan esa sala. Si queda una, el servidor la destruye y notifica `room-destroyed`.
- **Ocupado:** si el invitado está en otra llamada, recibe `room-busy` y el invitador ve el aviso.

La Figura 2.1 muestra la invitación tal como la recibe el invitado, y la Figura 2.2 el campo para unirse con un `roomId` compartido.

![Invitación a una llamada grupal](evidencias/invitacion_grupal.png)

*Figura 2.1. El invitado ve el chip **Llamada grupal · Unirse** con el nombre del invitador y puede aceptar o rechazar sin capturar medios todavía.*

![Unirse a una sala por ID](evidencias/unirse_por_id.png)

*Figura 2.2. Campo **ID para compartir** y botón **Unirse por ID**. El `roomId` se comparte entre los participantes y se valida antes de enviar `room-join`.*

## 2.7 Compartir pantalla

1. Iniciar o aceptar una llamada.
2. Pulsar **Compartir pantalla**. El navegador muestra el selector nativo de superficie: pantalla completa, ventana o pestaña.
3. Elegir la superficie y confirmar. La vista local muestra la pantalla y el botón cambia a **Dejar de compartir**.
4. Para terminar, pulsar **Dejar de compartir** o usar el control nativo del sistema («Dejar de compartir»). En ambos casos se restaura la cámara.
5. Si otro participante está compartiendo, la aplicación muestra un aviso y no permite una segunda compartición simultánea. El desempate es lexicográfico y puede tardar un instante en estabilizarse.

La cámara y la pantalla son **mutuamente exclusivas**: mientras se comparte pantalla, la cámara no se transmite. No se captura audio de la pantalla.

## 2.8 Enviar archivos

1. Seleccionar uno o varios destinatarios.
2. Pulsar el botón de adjuntar (icono de clip) y elegir uno o varios archivos. Cada archivo debe pesar como máximo **50 MB**; si supera el límite, se muestra un aviso y no se adjunta.
3. Los archivos aparecen como chips con nombre y tamaño; se pueden quitar antes de enviar.
4. Pulsar **Enviar**. La tarjeta de transferencia muestra barra, porcentaje, velocidad, estado y hash SHA-256.
5. Al completarse, el emisor ve `1/1 enviados` o el resumen por destinatario; el receptor ve `Verificado` y el enlace **Descargar archivo**.
6. El historial registra «Enviaste …» o «Recibiste …» con la marca de verificación. El archivo no se guarda en el servidor ni en `localStorage`; tras recargar, el enlace de descarga desaparece.

Si el destinatario se desconecta o el canal se cierra, la transferencia se marca como fallida y se muestra el motivo. No hay reanudación automática: hay que volver a enviar el archivo.

El envío con barra de progreso y hash se muestra en la Figura 1.27; la recepción verificada y el enlace de descarga, en la Figura 1.28; el historial de archivos, en la Figura 1.29; y el error de transferencia al 65 %, en la Figura 1.32.

## 2.9 Errores comunes y qué hacer

| Error o síntoma | Causa probable | Solución |
| :--- | :--- | :--- |
| «Permiso de cámara/micrófono denegado» | El usuario bloqueó el permiso o el navegador lo denegó. | Revisar el candado de la barra de direcciones y conceder cámara y micrófono; recargar. |
| `navigator.mediaDevices` es `undefined` | La página se abrió por IP privada en HTTP (contexto inseguro). | Usar `localhost` o HTTPS con los certificados de la sección 1.13. |
| «No se puede asignar el ID … porque ya está ocupado» | Dos clientes usan el mismo `userId`. | Elegir otro identificador con el botón de lápiz o el parámetro `?user=`. |
| «Sin conexión con el servidor. Reintentando…» | El nodo se detuvo, el puerto no está publicado o el WebSocket se cerró. | Revisar `docker compose ps` y `docker compose logs`; esperar la reconexión automática. |
| «No hay enlace activo con el nodo …» | El enlace `/peer` entre nodos no está establecido. | Verificar `PEER_NODES` y que ambos contenedores estén en la misma red; revisar los logs. |
| «La llamada grupal ya no existe» | La sala se destruyó porque quedó vacía o con un solo participante. | Pedir un nuevo `roomId` o una nueva invitación. |
| «<usuario> está ocupado» | El invitado ya está en otra llamada. | Esperar a que termine o usar otro usuario. |
| Transferencia interrumpida | El destinatario se desconectó o el canal P2P se cerró. | Verificar la conexión y volver a enviar; el archivo no se reanuda. |
| El historial no aparece en el otro nodo | `localStorage` es por origen; `localhost:3000` y `localhost:3001` son orígenes distintos. | Es el comportamiento esperado; cada nodo conserva su propio historial. |
| `port is already allocated` | Otro proceso usa `3000` o `3001`. | Detener el proceso o cambiar el mapeo en `docker-compose.yml`. |
| El archivo supera el límite | Es mayor de 50 MB. | Dividirlo o usar otro medio; el límite se valida en cliente y receptor. |
| No se puede compartir pantalla | El navegador no soporta `getDisplayMedia` o no hay gesto de usuario. | Usar Chromium/Firefox actualizado y pulsar el botón directamente. |

---

# PARTE 3. EXPLICACIÓN DEL PROYECTO

Esta parte explica cómo está construido el sistema y por qué se tomaron las decisiones de diseño. Los diagramas se basan en el código final y en el Capítulo 7 del informe de investigación, actualizados para reflejar la máquina de estados de llamada, el `RoomManager` real, la compartición de pantalla con `replaceTrack` y el despliegue en dos contenedores.

## 3.1 Arquitectura general y despliegue

El sistema tiene tres planos:

1. **Plano de presentación:** el cliente web en HTML, CSS y JavaScript vanilla, servido por cada nodo. No hay bundler ni framework; el navegador carga módulos ES directamente.
2. **Plano de señalización:** dos servidores Node.js/Express con `ws`, desplegados como `nodo-a` y `nodo-b` en una red bridge de Docker Compose [4], [6], [20]. Se comunican por `/peer` con WebSocket y se resuelven por DNS interno.
3. **Plano de medios y datos:** una malla P2P de `RTCPeerConnection` entre navegadores [10], [11]. Audio y vídeo viajan por SRTP sobre UDP; chat y archivos por SCTP sobre DTLS/UDP. El servidor de señalización nunca ve los medios.

El cliente abre el WebSocket contra el mismo origen (`ws://` o `wss://`). Cada nodo publica su interfaz en el host: `nodo-a` en `3000:3000` y `nodo-b` en `3001:3000`. Los enlaces entre nodos usan los nombres de servicio (`ws://nodo-b:3000/peer?node=nodo-a`), nunca `localhost`. Si existen certificados, el servidor arranca en HTTPS y los enlaces pasan a `wss://`.

```mermaid
flowchart TB
    subgraph HOST["Equipo anfitrión (Host OS)"]
        direction TB
        subgraph BROWSERS["Navegadores web"]
            CA["Cliente A\nhttp://localhost:3000\no https://IP:3000"]
            CB["Cliente B\nhttp://localhost:3001\no https://IP:3001"]
        end

        subgraph DOCKER["Docker Engine + Docker Compose"]
            direction LR
            subgraph NET["Red bridge por defecto: webrtc_messenger_default"]
                direction TB
                NA["nodo-a\nPuerto interno 3000\nEXPOSE 3000"]
                NB["nodo-b\nPuerto interno 3000\nEXPOSE 3000"]
                NA <-->|"ws://nodo-b:3000/peer?node=nodo-a\n(wss si hay TLS)"| NB
            end
            NA -.->|"PUBLISH 3000:3000"| PA["Puerto host 3000"]
            NB -.->|"PUBLISH 3001:3000"| PB["Puerto host 3001"]
        end

        CA -->|"HTTP + WebSocket"| PA
        CB -->|"HTTP + WebSocket"| PB
        CA <-.->|"WebRTC P2P\nSRTP / SCTP sobre UDP\n(puertos ICE dinámicos)"| CB
    end
```

*Figura 3.1. Diagrama de despliegue. Dos contenedores de la misma imagen, red bridge por defecto, puertos 3000/3001 y enlace `/peer`. La señalización pasa por los nodos; los medios y datos van directos entre navegadores.*

## 3.2 Diagrama de componentes

El servidor se divide en `SignalingServer`, `WebSocketHandler` y `RoomManager`. El cliente se divide en `MediaManager`, `SignalingClient`, `PeerConnectionManager`, `DataChannelManager`, `FileTransferManager`, `CallStateManager` y `ScreenShareManager`.

- `RoomManager` es el registro real de `rooms.js`: `Map<roomId, { participants, createdBy, createdAt }>` con `createRoom`, `joinRoom`, `leaveRoom`, `destroyRoom` y `roomParticipants`. Solo se usa para llamadas de **tres o más** participantes.
- `CallStateManager` es la máquina de estados de `app.js` (`callStates`, `activePeer`, `activeRoom`). Para 1 a 1 mantiene un único par; para grupo coordina la sala y la lista de participantes.
- `ScreenShareManager` es la lógica de `startScreenShare`/`stopScreenShare`: captura, `replaceTrack`, restauración de cámara y política de un solo compartidor.
- `PeerConnectionManager` es `webrtc.js`: una PC por par, Perfect Negotiation, `addLocalTracks`, `replaceVideoTrack` y `ontrack`.
- `DataChannelManager` es el canal `chat` y su enlace con `FileTransferManager`.

```mermaid
classDiagram
direction TB

namespace ServidorSenalizacion {
    class SignalingServer {
        +start(port)
        +health()
        +apiState()
    }
    class WebSocketHandler {
        +handleClientConnection(socket)
        +handlePeerConnection(socket, url)
        +registerUser(userId)
        +routeSignal(sender, target, msg)
        +broadcastPresence()
    }
    class RoomManager {
        -Map rooms
        +createRoom(roomId, createdBy)
        +joinRoom(roomId, userId)
        +leaveRoom(roomId, userId)
        +destroyRoom(roomId)
        +roomParticipants(roomId)
    }
}

namespace ClienteWeb {
    class MediaManager {
        +getUserMedia()
        +getDisplayMedia()
        +getScreenTrack(stream)
        +onScreenEnded(track, callback)
        +toggleTrack(track)
    }
    class SignalingClient {
        +connect(url)
        +sendSignal(target, payload)
        +onSignal(message)
    }
    class PeerConnectionManager {
        +Map peerConnections
        +ensurePeerConnection(target)
        +addLocalTracks(target, stream)
        +replaceVideoTrack(target, track)
        +onRemoteTrack(target, callback)
    }
    class DataChannelManager {
        +Map dataChannels
        +waitForDataChannel(target, timeout)
        +bindDataChannel(target, channel)
        +handleDataChannelMessage(target, raw)
    }
    class FileTransferManager {
        +sendFile(file, target, channel)
        +handleFileMessage(target, data)
        +computeFileHash(file)
        +verifyBlobHash(blob, hash)
    }
    class CallStateManager {
        -Map callStates
        +startCall(target)
        +onCallInvite(message)
        +acceptCall()
        +rejectCall()
        +hangupCall()
    }
    class ScreenShareManager {
        +startScreenShare()
        +stopScreenShare()
        +onScreenEnded()
    }
}

SignalingServer --> WebSocketHandler : usa
WebSocketHandler --> RoomManager : delega salas 3+
SignalingClient --> PeerConnectionManager : offer / answer / candidate
SignalingClient --> CallStateManager : control de llamada
PeerConnectionManager --> DataChannelManager : crea canal
DataChannelManager --> FileTransferManager : transfiere
MediaManager --> PeerConnectionManager : addTrack()
CallStateManager --> PeerConnectionManager : crea y cierra PC
ScreenShareManager --> MediaManager : getDisplayMedia()
ScreenShareManager --> PeerConnectionManager : replaceVideoTrack()
SignalingClient ..> RoomManager : room-create / room-join
```

*Figura 3.2. Diagrama de componentes. El servidor solo señaliza y gestiona salas; el cliente concentra medios, datos, llamada y compartición de pantalla.*

## 3.3 Secuencia de la videollamada 1 a 1

La secuencia muestra el punto clave del diseño: **el receptor no recibe medios hasta aceptar**. El invitador captura para su vista previa, pero no negocia SDP hasta que llega `call-accept`. Si el receptor rechaza o está ocupado, no se crea ninguna `RTCPeerConnection`.

```mermaid
sequenceDiagram
autonumber
participant A as Cliente A (invitador)
participant S as Servidor de señalización
participant B as Cliente B (invitado)

Note over A,B: Fase 1: invitación sin medios en B
A->>A: getUserMedia() y vista previa local
A->>S: call-invite (target B)
S->>B: call-invite (sender A)
Note over B: Estado Ringing: sin getUserMedia, sin PC, sin tracks

Note over A,B: Fase 2: aceptación o rechazo
alt B acepta
    B->>B: getUserMedia()
    B->>S: call-accept (target A)
    S->>A: call-accept (sender B)
    Note over A: Estado InCall
    A->>A: ensurePeerConnection() + addLocalTracks()
    A->>S: offer (SDP)
    S->>B: offer (SDP)
    B->>B: setRemoteDescription(offer) + addLocalTracks()
    B->>S: answer (SDP)
    S->>A: answer (SDP)
    A->>A: setRemoteDescription(answer)
    par Trickle ICE
        A->>S: candidate
        S->>B: candidate
    and
        B->>S: candidate
        S->>A: candidate
    end
    Note over A,B: ICE completa: flujo SRTP directo
    A-->>B: audio y vídeo SRTP
    B-->>A: audio y vídeo SRTP
else B rechaza
    B->>S: call-reject
    S->>A: call-reject
    Note over A: vuelve a Idle
else B está ocupado
    B->>S: call-busy
    S->>A: call-busy
    Note over A: vuelve a Idle
end

Note over A,B: Fase 3: fin de llamada
A->>S: call-hangup (target B)
S->>B: call-hangup (sender A)
A->>A: close() + stop tracks
B->>B: close() + stop tracks
```

*Figura 3.3. Secuencia 1 a 1. La señalización viaja por WebSocket; los medios solo se negocian después de `call-accept` y luego fluyen directos entre A y B.*

## 3.4 Secuencia de entrada a una sala grupal (RETO)

Cuando c1 y c2 ya están en llamada, c1 invita a c3. El servidor crea o conserva la sala, c3 se une y ambos lados añaden pistas. La malla resultante tiene tres conexiones: c1↔c2, c1↔c3 y c2↔c3, un costo de red \(O(N^2)\) característico de las topologías en malla [17].

```mermaid
sequenceDiagram
autonumber
participant C1 as c1 (anfitrión)
participant C2 as c2
participant S as Servidor de señalización
participant C3 as c3 (invitado)

Note over C1,C2: Llamada 1 a 1 activa (PC c1-c2)
C1-->>C2: SRTP
C2-->>C1: SRTP

Note over C1,C3: Fase 1: promoción a sala e invitación
C1->>S: room-create
S->>C1: room-created (roomId, owner c1)
C1->>S: room-invite (roomId, targets [c2, c3])
S->>C2: room-invite (roomId, participants [c1])
S->>C3: room-invite (roomId, participants [c1, c2])
Note over C3: muestra la invitación, aún sin tracks

C2->>S: room-join (roomId, target c1)
S->>C2: room-joined (participants [c1, c2])
S->>C1: room-participant-joined (c2)

C3->>C3: getUserMedia()
C3->>S: room-join (roomId, target c1)
S->>C3: room-joined (participants [c1, c2, c3])
S->>C1: room-participant-joined (c3)
S->>C2: room-participant-joined (c3)

Note over C1,C3: Fase 2: malla completa, N-1 conexiones por cliente
C3->>C1: offer + addLocalTracks() (PC c3-c1)
C1->>C3: answer
C3->>C2: offer + addLocalTracks() (PC c3-c2)
C2->>C3: answer
C1->>C3: offer + addLocalTracks() (PC c1-c3)
C3->>C1: answer
C2->>C3: offer + addLocalTracks() (PC c2-c3)
C3->>C2: answer

Note over C1,C3: Medios P2P, el servidor solo reenvía señalización
C1-->>C2: SRTP
C2-->>C1: SRTP
C1-->>C3: SRTP
C3-->>C1: SRTP
C2-->>C3: SRTP
C3-->>C2: SRTP
```

*Figura 3.4. Secuencia de entrada a la sala. `room-invite` no añade pistas; c3 captura y negocia al aceptar, y c1/c2 reaccionan a `room-participant-joined`.*

## 3.5 Secuencia de transferencia de archivos

La transferencia combina metadatos, chunks binarios y verificación de integridad [13]. El control de flujo evita que `bufferedAmount` crezca sin límite y el hash SHA-256 detecta corrupción o reensamblaje incorrecto.

```mermaid
sequenceDiagram
autonumber
participant E as Emisor
participant DC as RTCDataChannel
participant R as Receptor

Note over E,R: Fase 1: metadatos e integridad
E->>E: computeFileHash(file) con SHA-256
E->>DC: file-meta (transferId, name, size, mime, hash)
DC->>R: file-meta
R->>R: crear buffer para transferId

Note over E,R: Fase 2: chunks de 16 KiB con control de flujo
loop Mientras offset < size
    E->>E: file.slice(offset, offset + 16384)
    E->>DC: file-chunk-meta (transferId, index, size)
    E->>DC: ArrayBuffer de 16 KiB
    DC->>R: cabecera + binario
    R->>R: validar orden y tamaño, acumular
    alt bufferedAmount > 65536
        E->>E: pausar envío
        DC-->>E: bufferedamountlow
        E->>E: reanudar envío
    end
end

Note over E,R: Fase 3: fin, reensamblaje y verificación
E->>DC: file-end (transferId)
DC->>R: file-end
R->>R: concatenar chunks en Blob
R->>R: verifyBlobHash(blob, hash)
alt hash coincide
    R->>R: habilitar descarga
else hash no coincide
    R->>R: error de integridad
end
```

*Figura 3.5. Secuencia de transferencia. El receptor solo habilita la descarga si el tamaño y el SHA-256 coinciden.*

## 3.6 Diagramas de estados

La llamada y cada `RTCPeerConnection` tienen máquinas de estado independientes. La primera modela la intención del usuario y el control de llamada; la segunda modela la conexión ICE/DTLS de un par concreto [11], [22].

```mermaid
stateDiagram-v2
    [*] --> Idle

    Idle --> Calling: startCall() + call-invite
    Calling --> InCall: call-accept recibido
    Calling --> Idle: call-reject / call-busy / cancelar

    Idle --> Ringing: call-invite recibido
    Ringing --> InCall: acceptCall() + call-accept
    Ringing --> Idle: rejectCall() / call-hangup remoto

    InCall --> Idle: hangup / call-hangup remoto / fallo ICE
    InCall --> InCall: room-invite + room-join (mesh)

    note right of Ringing
        Sin getUserMedia ni tracks
        hasta que el usuario acepta
    end note
    note right of InCall
        1 a 1: una PC y activePeer
        Grupal: una PC por par (mesh)
    end note
```

*Figura 3.6. Estados de la llamada. `Calling` es el invitador; `Ringing` es el invitado; `InCall` solo se alcanza tras aceptar.*

```mermaid
stateDiagram-v2
    [*] --> new: RTCPeerConnection creada
    new --> connecting: setLocalDescription + setRemoteDescription
    connecting --> connected: ICE completa
    connecting --> failed: ICE falla
    connected --> disconnected: pérdida temporal de red
    disconnected --> connected: reconexión ICE
    disconnected --> failed: timeout de reconexión
    connected --> closed: close()
    failed --> closed: close()
    disconnected --> closed: close()
    closed --> [*]

    note right of new
        signalingState: stable
        connectionState: new
    end note
    note right of connecting
        signalingState: have-local-offer
        o have-remote-offer
    end note
    note right of connected
        signalingState: stable
        SRTP y SCTP activos
    end note
```

*Figura 3.7. Estados de `RTCPeerConnection`. Cada par de la malla recorre esta máquina de forma independiente.*

## 3.7 Flujo de señalización, medios y datos

El sistema separa tres flujos que no comparten transporte [8], [14]. La señalización es el único flujo que siempre pasa por el servidor; los medios y los datos viajan directamente entre navegadores cuando ICE encuentra una ruta.

| Plano | Transporte | Protocolo y puerto | Cifrado | Contenido | ¿Pasa por el servidor? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Presentación | HTTP sobre TCP | `http://host:3000` o `:3001`, HTTPS si hay certificados | TLS si existe `certs/` | `index.html`, CSS y módulos ES | Sí, es estático |
| Señalización de cliente | WebSocket sobre TCP | `ws://host:3000/` o `wss://` en el mismo origen | TLS en `wss` | `register`, `presence`, `chat` de respaldo, `call-*`, `room-*`, `offer`/`answer`/`candidate` | Sí |
| Enlace entre nodos | WebSocket sobre TCP | `ws://nodo-b:3000/peer?node=nodo-a` | TLS en `wss` | `peer-hello`, `peer-presence`, `peer-chat`, `peer-ack`, `peer-signal`, `peer-room` | Sí, solo entre servidores |
| Medios | SRTP sobre UDP | Puertos ICE dinámicos | DTLS-SRTP obligatorio | Audio y vídeo | No, P2P |
| Datos | SCTP sobre DTLS/UDP | Puertos ICE dinámicos | DTLS | Chat y archivos por el canal `chat` | No, P2P |
| Descubrimiento ICE | STUN sobre UDP | `stun.l.google.com:19302` | Sin cifrado | Candidatos y dirección pública | No, servidor externo |
| Salud y estado | HTTP sobre TCP | `/health` y `/api/state` en el puerto interno | TLS si hay certificados | Estado del nodo, usuarios, enlaces y acuses pendientes | Sí, local |

El orden normal de una sesión es:

1. El navegador descarga la interfaz por HTTP o HTTPS.
2. Abre el WebSocket contra el mismo origen y envía `register`.
3. Recibe `welcome` y `presence`; el directorio queda poblado.
4. Al seleccionar un destinatario, el cliente intenta abrir el `RTCDataChannel`; si no lo logra en 10 s, el chat usa el WebSocket como respaldo.
5. Para una llamada, `call-invite` o `room-invite` viaja por el WebSocket; la captura y la `RTCPeerConnection` se crean solo al aceptar.
6. `offer`, `answer` y `candidate` se intercambian por el WebSocket; una vez que ICE y DTLS terminan, los medios y los datos van directos.
7. Al colgar o salir, `call-hangup` o `room-leave` limpian el estado y cierran las conexiones.

El servidor limita cada mensaje WebSocket a **64 KiB**, suficiente para SDP y candidatos, pero no para archivos. El chat de texto se limita a **2000 caracteres**; los archivos se fragmentan en bloques de **16 KiB**. La señalización WebRTC no usa acuses porque el propio protocolo renegocia y reintenta; el chat sí usa `chat-ack` y `peer-ack` con un timeout de 5 s.

No hay **TURN**: si dos clientes están detrás de NAT simétrico o de un cortafuegos que bloquea UDP, ICE puede fallar y no existe un relay de respaldo. En una red de laboratorio o en la misma LAN el funcionamiento es correcto; en Internet abierto la falta de TURN es una limitación real.

## 3.8 Decisiones tomadas y cambios frente a la arquitectura de referencia

La arquitectura de referencia del informe ya planteaba dos nodos en una red bridge y una topología de medios genérica. La implementación final concretó esa base e incorporó cambios que se justifican por los requisitos del laboratorio y por las pruebas realizadas.

| Decisión | Alternativa descartada | Motivo | Consecuencia o límite |
| :--- | :--- | :--- | :--- |
| Dos nodos con Docker Compose | Un solo servidor | El laboratorio exige una arquitectura distribuida y comunicación inter-nodo. | Hay que resolver presencia remota, conflictos de `userId` y enrutamiento entre nodos. |
| Node.js + Express + `ws` | Python, Java o Go | El cliente ya es JavaScript; un solo lenguaje reduce el cambio de contexto. | El servidor es de un solo hilo; suficiente para señalización, no para medios. |
| JavaScript vanilla con módulos ES | React, Vue o un bundler | No requiere compilación ni dependencias de frontend; el navegador carga los módulos. | La interfaz se organiza a mano y no hay tipado estático. |
| WebSocket para señalización | SSE o long polling | Es bidireccional, tiene baja latencia y encaja con el handshake de WebRTC. | Requiere gestionar reconexión, heartbeat y deduplicación. |
| `RTCDataChannel` para chat y archivos | Todo por HTTP o por WebSocket | Es P2P, ordenado y fiable; evita que el servidor cargue con los datos. | Si el canal no abre, el chat cae a WebSocket; los archivos no tienen respaldo. |
| Malla P2P para grupos | SFU o MCU | No hay servidor de medios ni infraestructura adicional; es suficiente para 3–4 participantes. | El uplink y la CPU crecen con \(N-1\) por cliente; no escala a salas grandes. |
| Perfect Negotiation | Roles fijos o renegociación manual | Resuelve el *glare* cuando ambos lados ofertan a la vez. | Hay que asignar roles `polite`/`impolite` de forma determinista. |
| `replaceTrack` para pantalla | `addTrack` de una segunda pista | Conmuta cámara por pantalla sin renegociar SDP ni duplicar el vídeo. | Cámara y pantalla son mutuamente exclusivas; no hay PIP. |
| `applyConstraints` para ancho de banda | `RTCRtpSender.setParameters` con `maxBitrate` | Es más simple y basta para bajar la resolución en grupos. | No controla la tasa de bits del codificador; es una aproximación. |
| Salas en memoria | Base de datos o Redis | Las llamadas son efímeras y el estado se reconstruye con presencia. | Si un nodo se reinicia, las salas y los usuarios locales se pierden. |
| Historial en `localStorage` | Historial en el servidor | Evita almacenar conversaciones en el servidor y no requiere cuentas. | Es por origen y por navegador; no se sincroniza entre dispositivos. |
| HTTPS autofirmado | HTTP plano | `getUserMedia` exige contexto seguro fuera de `localhost`. | El navegador muestra una advertencia y el certificado no es público. |
| Un solo STUN público | TURN propio | Es suficiente para LAN y redes domésticas típicas. | No hay relay para NAT simétrico ni para redes restrictivas. |
| Bloqueo lexicográfico de pantalla | Bloqueo atómico en el servidor | Evita añadir un mensaje de control y un estado de compartición en el servidor. | La garantía es blanda: dos clics simultáneos pueden solaparse un instante. |
| Colapsar la sala a 1 a 1 | Mantener la sala con dos | Evita una sala de dos y simplifica la interfaz. | Hay que conservar el par y reconstruir la sala si se vuelve a invitar. |

Los cambios más visibles frente a las primeras fases del proyecto son: el chat dejó de ser una difusión y pasó a tener `target`; el chat dejó de depender solo del WebSocket y pasó a intentar primero el `RTCDataChannel`; las salas se añadieron solo para tres o más; y se incorporaron la máquina de estados de llamada, el panel de participantes, los perfiles de resolución y la compartición de pantalla. El despliegue de dos nodos y el enlace `/peer` ya formaban parte de la arquitectura de referencia.

## 3.9 Problemas resueltos

| Problema | Síntoma | Causa | Solución en el código | Estado |
| :--- | :--- | :--- | :--- | :--- |
| Identificadores duplicados | Dos clientes reciben mensajes del mismo `userId` o el enrutamiento es ambiguo. | Dos pestañas o dos nodos registran el mismo identificador. | `registerUser` rechaza duplicados locales; `peer-user-conflict` resuelve entre nodos por orden lexicográfico y expulsa al perdedor. | Resuelto |
| Doble enlace entre nodos | Mensajes duplicados o presencia inconsistente. | Ambos nodos abren un enlace entrante y otro saliente. | `peerLinks` es `Map<nodeId, Set<socket>>`; `getPeerSocket` prefiere el saliente y el otro queda como respaldo. | Resuelto |
| *Glare* en la negociación | `setLocalDescription` falla o la llamada queda en un estado inconsistente. | Ambos pares ofertan a la vez al añadir pistas. | Perfect Negotiation con roles `polite`/`impolite`, rollback y cola de candidatos. | Resuelto |
| Vídeo antes de aceptar | El invitado recibe medios sin haber aceptado. | Se creaba la PC y se añadían pistas al invitar. | La captura, la PC y las pistas se crean solo tras `call-accept`. | Resuelto |
| Eco en la misma PC | El micrófono captura el audio del otro extremo. | Dos pestañas reproducen audio en los mismos altavoces. | `echoCancellation`, `noiseSuppression` y `autoGainControl`; recomendación de auriculares o mute. | Mitigado |
| Mensajes duplicados entre nodos | El mismo chat aparece dos veces. | Reintentos o enlaces redundantes. | Caché `seenPeerMessages` con TTL de 60 s y limpieza cada 30 s. | Resuelto |
| Presencia obsoleta | Un usuario sigue en el directorio después de salir. | Un `peer-presence` antiguo llega después de uno nuevo. | `seq` monotónico por nodo y descarte de snapshots con `sessionId` anterior. | Resuelto |
| Sockets muertos | El nodo mantiene conexiones que ya no responden. | Corte de red sin cierre limpio. | Heartbeat con `ping` cada 15 s y `terminate()` si no hay `pong`. | Resuelto |
| Desbordamiento de búfer en archivos | La transferencia se congela o el navegador acumula memoria. | El emisor envía chunks más rápido de lo que el canal drena. | `bufferedAmountLowThreshold` de 64 KiB y espera de `bufferedamountlow`. | Resuelto |
| Transferencia interrumpida | La tarjeta queda en un porcentaje intermedio. | El destinatario se desconecta o el canal se cierra. | El receptor valida orden y tamaño; el emisor marca el error y el historial registra el fallo. | Mitigado |
| Solapamiento de pantalla | Dos participantes comparten pantalla a la vez. | No hay bloqueo atómico en el servidor. | `remoteScreenSharer` y desempate lexicográfico; uno de los dos detiene la captura. | Parcial |
| El ancho de banda no baja | La resolución cambia, pero el bitrate sigue alto. | `applyConstraints` no fija `maxBitrate`. | Se documenta la limitación; en producción se usaría `setParameters`. | Limitación documentada |
| Puerto ocupado | `docker compose` falla con `port is already allocated`. | Otro proceso usa `3000` o `3001`. | Se detiene el proceso o se cambia el mapeo en `docker-compose.yml`. | Resuelto en operación |
| Cámara bloqueada | `navigator.mediaDevices` es `undefined`. | La página se abre por IP privada en HTTP. | HTTPS autofirmado o `localhost`. | Resuelto |
| Historial ausente en el otro nodo | Las conversaciones no aparecen al cambiar de puerto. | `localStorage` está separado por origen. | Se documenta como comportamiento esperado; cada nodo conserva su historial. | Limitación documentada |
| Sala con un solo participante | La sala queda abierta sin sentido. | Todos los demás salieron. | El manejador de `room-leave` destruye la sala si quedan uno o cero participantes y notifica `room-destroyed`. | Resuelto |
| Invitado ocupado | La invitación queda esperando indefinidamente. | El usuario ya está en otra llamada. | `room-busy` y `call-busy` informan al invitador. | Resuelto |
| Hash incorrecto | El archivo descargado no coincide con el original. | Chunks desordenados, truncados o corruptos. | El receptor compara el SHA-256 del `Blob` con el hash de `file-meta` y solo habilita la descarga si coincide. | Resuelto |
| ICE sin ruta | La llamada queda en `connecting` o falla. | NAT simétrico o UDP bloqueado; no hay TURN. | Se documenta la limitación; en LAN funciona con STUN. | Limitación documentada |

## 3.10 RETO: llamada grupal y compartición de pantalla

El RETO del Bloque H pedía extender el mensajero a llamadas de más de dos participantes y a la compartición de pantalla. La implementación cubre ambos requisitos con una topología de malla [17] y una política de un solo compartidor basada en `getDisplayMedia` y `replaceTrack` [19], y deja explícitas las funciones que no se implementaron.

### 3.10.1 Alcance implementado

| Requisito del RETO | Implementación real | Estado |
| :--- | :--- | :--- |
| Sala para tres o más participantes | `RoomManager` en `rooms.js` y mensajes `room-*` en `signaling.js`. | Implementado |
| Invitación, unión y salida | `room-invite`, `room-join`, `room-leave`, `room-destroy`, `room-participant-joined` y `room-participant-left`. | Implementado |
| Malla P2P | Una `RTCPeerConnection` por par con `addRoomPeer` y Perfect Negotiation. | Implementado para 3–4 |
| Promoción de 1 a 1 a grupo | `promoteToOneToOneToGroup` conserva el par existente y crea la sala. | Implementado |
| Persistencia de sala con dos participantes | Se conserva `activeRoom` y el mismo `roomId`; nuevas invitaciones reutilizan la sala. | Implementado |
| Compartición de pantalla | `getDisplayMedia` y `replaceVideoTrack` por cada par. | Implementado |
| Restauración de cámara | `cameraTrackBackup` y `replaceVideoTrack` al detener. | Implementado |
| Un solo compartidor | `remoteScreenSharer` y desempate lexicográfico. | Parcial, garantía blanda |
| Panel de participantes | `renderParticipantsPanel`, visible con más de dos. | Implementado |
| Perfiles de resolución | `applyBandwidthControl` con 720p, 540p y 480p. | Parcial, solo resolución |
| SFU o MCU | No hay servidor de medios. | No implementado |
| TURN | Solo STUN público. | No implementado |
| Audio de pantalla | `getDisplayMedia({ video: true, audio: false })`. | No implementado |
| Grabación de llamada | No hay `MediaRecorder`. | No implementado |
| Salas de más de cuatro | Sin límite duro, pero sin pruebas ni optimización. | No recomendado |

### 3.10.2 Respuestas a las preguntas del Bloque H

**1. ¿Qué diferencias hay entre malla, SFU y MCU? ¿Cuántas conexiones y flujos de subida con cuatro participantes?**

La malla conecta a cada participante con todos los demás; no hay servidor de medios y cada cliente codifica \(N-1\) flujos. Con \(N=4\) hay \(C = \frac{4 \cdot 3}{2} = 6\) conexiones P2P totales, 3 flujos de subida y 3 de bajada por cliente, y un costo global \(O(N^2)\) [17]. El SFU recibe un flujo por cliente y lo reenvía a los demás: con 4 participantes hay 4 conexiones cliente-SFU, 1 flujo de subida por cliente y 3 de bajada reenviados, con costo de red \(O(N)\) en el servidor y sin transcodificación. El MCU mezcla los flujos en el servidor: 4 conexiones cliente-MCU, 1 flujo de subida y 1 flujo mixto de bajada por cliente, a cambio de un costo alto de CPU por transcodificación. La malla es la más simple y la que se implementó; el SFU y el MCU quedan como trabajo futuro.

| Topología | Conexiones con \(N=4\) | Subida por cliente | Bajada por cliente | Servidor de medios | Escalabilidad |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Malla | 6 P2P | 3 flujos | 3 flujos | No | Baja, \(O(N^2)\) |
| SFU | 4 cliente-SFU | 1 flujo | 3 flujos reenviados | Sí, reenvía | Alta, \(O(N)\) |
| MCU | 4 cliente-MCU | 1 flujo | 1 flujo mezclado | Sí, transcodifica | Media, CPU alta |

**2. ¿Cómo se diseñaron las salas y los mensajes dirigidos?**

Las salas viven en un `Map` en memoria del servidor (`rooms`), con `participants`, `createdBy` y `createdAt`. Cada mensaje lleva `sender` y `target`; el servidor entrega en local si el destinatario está en el mismo nodo y reenvía por `peer-chat`, `peer-signal` o `peer-room` si está en el otro. La sala solo se usa para tres o más participantes; la llamada 1 a 1 se identifica con `activePeer` y no crea `roomId`. Los mensajes de sala se dirigen al propietario o a un participante concreto, y las notificaciones de entrada y salida se difunden solo a los miembros.

**3. ¿Qué es la renegociación y el *glare*? ¿Cómo lo resuelve Perfect Negotiation?**

La renegociación actualiza el SDP cuando se añaden o quitan pistas, por ejemplo al encender la cámara o al cambiar de cámara a pantalla. El *glare* es la colisión de ofertas simultáneas: ambos extremos llaman a `setLocalDescription` y las descripciones se cruzan. Perfect Negotiation asigna roles deterministas: el `userId` lexicográficamente menor es `polite` y el otro `impolite`. Ante una colisión, el `polite` hace rollback de su oferta local y acepta la remota; el `impolite` ignora la oferta colisionada y sus candidatos. Los candidatos que llegan antes de la descripción remota se encolan en `pendingCandidates` y se aplican después.

**4. ¿Cómo funciona `getDisplayMedia`, qué restricciones tiene y en qué se diferencia de `getUserMedia`?**

`getDisplayMedia` captura una superficie del sistema operativo: pantalla completa, ventana o pestaña [19]. Exige un gesto de usuario, un contexto seguro y el consentimiento explícito en el selector nativo; el usuario puede cancelar y se produce `AbortError`. `getUserMedia` captura hardware físico (cámara y micrófono) y sus permisos son persistentes por origen. En el proyecto, `getUserMedia` se usa para la llamada y `getDisplayMedia` solo para compartir pantalla, sin audio (`audio: false`). La pista de pantalla se pasa a `replaceVideoTrack` y se detiene al terminar.

**5. ¿Cuándo conviene `replaceTrack` y cuándo `addTrack` para compartir pantalla?**

`replaceTrack` conmuta la pista de vídeo de un `RTCRtpSender` existente sin renegociar SDP y sin cambiar el número de flujos; es lo adecuado cuando la pantalla sustituye a la cámara, como en este proyecto [8]. `addTrack` añade una pista nueva y obliga a renegociar; es lo adecuado si se quieren transmitir cámara y pantalla a la vez (por ejemplo, un PIP), asumiendo el doble de ancho de banda y una negociación adicional. La implementación eligió `replaceTrack` por simplicidad y porque la interfaz muestra una sola tesela de vídeo por participante.

### 3.10.3 Limitaciones del RETO

- **Escalabilidad:** la malla es viable para 3–4 participantes; con 5 o más el uplink y la CPU de cada cliente crecen linealmente y el sistema no está probado.
- **Sin SFU/MCU:** no hay servidor de medios, por lo que no se puede reducir el costo del cliente ni mezclar flujos.
- **Sin TURN:** las redes con NAT simétrico pueden no establecer la conexión; no hay relay.
- **Bloqueo de pantalla blando:** no hay mensaje de control ni estado de compartición en el servidor; la política es un desempate local.
- **Detección de pantalla heurística:** se basa en dimensiones y relación de aspecto, no en una señal explícita; una cámara 4K podría confundirse con una pantalla.
- **Sin audio de pantalla:** `getDisplayMedia` se solicita con `audio: false`.
- **Sin grabación:** no se implementó `MediaRecorder`.
- **Sin persistencia:** las salas y los archivos viven en memoria; al reiniciar se pierden.

Las Figuras 1.17 y 1.18 documentan la llamada 1 a 1 real entre PC y celular y sirven de base para la promoción a sala; el flujo completo de la sala se representa en la Figura 3.4 y el alcance implementado se resume en la sección 3.10.1.

---

# CONCLUSIONES Y TRABAJO FUTURO

## Conclusiones

El proyecto demuestra que es posible construir un mensajero con chat, videollamada, llamada grupal, compartición de pantalla y transferencia de archivos usando únicamente tecnologías web estándar y dos contenedores Docker. La separación entre señalización y medios es el eje de la arquitectura: el servidor Node.js solo enruta mensajes y mantiene presencia y salas, mientras que el audio, el vídeo, el chat y los archivos viajan por la malla P2P. Esa separación reduce la carga del servidor y explica por qué el sistema puede funcionar con dos nodos pequeños.

La implementación real difiere de las primeras fases del proyecto en aspectos que las pruebas obligaron a corregir: el chat pasó de difusión a enrutamiento dirigido; se añadió el `RTCDataChannel` con fallback a WebSocket; se incorporó Perfect Negotiation para resolver el *glare*; la llamada 1 a 1 se separó de las salas; y la compartición de pantalla se resolvió con `replaceTrack` en lugar de renegociar SDP. Estas decisiones no son teóricas: cada una responde a un problema observado en el laboratorio y está documentada en la sección 3.9.

El sistema tiene límites claros. La malla no escala más allá de tres o cuatro participantes; no hay TURN, SFU ni MCU; el control de ancho de banda ajusta resolución pero no bitrate; el bloqueo de compartición de pantalla es una garantía blanda; y el historial y los archivos no se persisten en el servidor. Reconocer estos límites es parte del resultado: el proyecto cumple el alcance del laboratorio y del RETO para 3–4 participantes, pero no pretende ser una plataforma de videoconferencia de producción.

La documentación se contrastó con el código y con las capturas disponibles. Cuando una función no existe, se marca como no implementada. Esa honestidad es preferible a atribuir al sistema comportamientos que no se pueden demostrar.

## Trabajo futuro

| Prioridad | Mejora | Motivo |
| :--- | :--- | :--- |
| Alta | Servidor TURN | Permitir llamadas fuera de la LAN y a través de NAT simétrico. |
| Alta | SFU para salas de 5 o más | Reducir el uplink y la CPU del cliente con un servidor de medios. |
| Alta | Mensaje de control `screen-share` | Sustituir la heurística y el desempate lexicográfico por un estado explícito. |
| Media | `setParameters` con `maxBitrate` | Controlar la tasa de bits, no solo la resolución. |
| Media | Persistencia de historial y archivos | Sincronizar conversaciones entre dispositivos y conservar descargas. |
| Media | Reanudación de transferencias | Evitar reenviar un archivo completo tras una interrupción. |
| Media | Audio de pantalla | Compartir sonido del sistema con `getDisplayMedia({ audio: true })`. |
| Media | Grabación con `MediaRecorder` | Guardar llamadas o clases. |
| Baja | Autenticación y cuentas | Evitar suplantación de `userId` y separar historiales. |
| Baja | Pruebas automatizadas | Cubrir señalización, salas, transferencia y reconexión. |
| Baja | Métricas de calidad | Usar `getStats()` para mostrar bitrate, jitter y pérdida. |
| Baja | PWA y notificaciones | Mejorar la experiencia en móvil. |

---

# REFERENCIAS

[1] Docker, «Docker overview», Docker Documentation, s. f. https://docs.docker.com/get-started/docker-overview/

[2] Microsoft, «Virtualización de Hyper-V en Windows Server y Windows», Microsoft Learn, s. f. https://learn.microsoft.com/es-es/windows-server/virtualization/hyper-v/overview

[3] Linux man-pages project, «namespaces(7) — Linux manual page», man7.org, 2026. https://man7.org/linux/man-pages/man7/namespaces.7.html

[4] Universidad Tecnológica de Pereira (UTP), «Laboratorio: Mensajero WebRTC en contenedores Docker o máquinas virtuales», Asignatura Sistemas Distribuidos, 2026.

[5] Docker, «What is a container?», Docker Documentation, s. f. https://docs.docker.com/get-started/docker-concepts/the-basics/what-is-a-container/

[6] Docker, «Networking in Compose», Docker Documentation, s. f. https://docs.docker.com/compose/how-tos/networking/

[7] Docker, «Port publishing and mapping», Docker Documentation, s. f. https://docs.docker.com/engine/network/port-publishing/

[8] W3C WebRTC Working Group, «WebRTC: Real-Time Communication in Browsers», W3C Recommendation Candidate, 2026.

[9] WebRTC Project, «Getting started with peer connections & Peer connections», WebRTC.org, 2026.

[10] W3C, «WebRTC: Real-Time Communication in Browsers», World Wide Web Consortium, 2025. https://www.w3.org/TR/webrtc/

[11] MDN Web Docs, «RTCPeerConnection - Web APIs», Mozilla Developer Network, 2026. https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection

[12] MDN Web Docs, «Codecs used by WebRTC - Media», Mozilla Developer Network, 2026.

[13] MDN Web Docs, «RTCDataChannel - Web APIs», Mozilla Developer Network, 2026.

[14] RFC Editor, «RFC 6455: The WebSocket Protocol», Internet Engineering Task Force (IETF), 2011.

[15] MDN Web Docs, «WebSocket API (WebSockets) - Web APIs», Mozilla Developer Network, 2026. https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API

[16] MDN Web Docs, «MediaDevices: getUserMedia() method - Web APIs», Mozilla Developer Network, 2025.

[17] Mittal, D., «Design of WebRTC based Real Time Streaming System», Indian Institute of Technology Kharagpur, 2020. https://divyang-mittal.github.io/papers/BTP_1.pdf

[18] W3C WebRTC Working Group, «WebRTC 1.0: Real-Time Communication Between Browsers - Section 10.7 Perfect Negotiation Example», World Wide Web Consortium, 2026.

[19] W3C WebRTC Working Group, «Screen Capture API - W3C Recommendation», World Wide Web Consortium, 2026.

[20] Docker, «Networking overview», Docker Documentation, s. f. https://docs.docker.com/engine/network/

[21] Docker, «Compose file reference», Docker Documentation, s. f. https://docs.docker.com/reference/compose-file/

[22] IETF, «RFC 8445: Interactive Connectivity Establishment (ICE)», Internet Engineering Task Force, 2018. https://www.rfc-editor.org/rfc/rfc8445

[23] IETF, «RFC 7742: WebRTC Video Processing and Codec Requirements», Internet Engineering Task Force, 2016. https://www.rfc-editor.org/rfc/rfc7742

[24] IETF, «RFC 7874: WebRTC Audio Codec and Processing Requirements», Internet Engineering Task Force, 2016. https://www.rfc-editor.org/rfc/rfc7874

[25] W3C, «Media Capture and Streams», W3C Candidate Recommendation, 2025. https://www.w3.org/TR/mediacapture-streams/
