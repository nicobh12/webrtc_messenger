# INFORME DE INVESTIGACIÓN: FUNDAMENTOS TEÓRICOS PARA EL DESARROLLO DE UN MENSAJERO WEBRTC EN UNA ARQUITECTURA DISTRIBUIDA

## PARTE I. MARCO TEÓRICO Y FUNDAMENTACIÓN TÉCNICA

### CAPÍTULO 1. Virtualización y arquitectura de contenedores (BLOQUE A)

#### 1.1. Concepto y evolución de la virtualización

La virtualización abstrae y desacopla los recursos físicos (CPU, memoria, almacenamiento y red) de los entornos de ejecución de software. Históricamente, la computación sobre hardware "bare-metal" generaba subutilización de recursos, rigidez operativa y dificultades de aislamiento entre procesos [1]. Las capas de abstracción permitieron subdividir un servidor físico en entornos independientes, transformando la administración de infraestructura en una gestión declarativa definida por software [2]. En sistemas distribuidos, la virtualización es la base para la replicación de nodos, el despliegue reproducible y el aislamiento de fallos. Existen dos paradigmas dominantes: virtualización completa basada en hipervisores (Máquinas Virtuales) y virtualización a nivel de sistema operativo (Contenedores) [3].

#### 1.2. Virtualización completa e Hipervisores (Tipo 1 y Tipo 2)

La virtualización completa se fundamenta en un hipervisor o Monitor de Máquinas Virtuales (VMM), que emula hardware completo para que cada MV ejecute su propio sistema operativo huésped (Guest OS) independiente del anfitrión (Host OS) [2]. Los hipervisores se clasifican en dos categorías:

- **Tipo 1 (Bare-Metal o Nativos):** se ejecutan directamente sobre el hardware sin SO anfitrión intermedio. Ejemplos: VMware ESXi, KVM, Microsoft Hyper-V [2]. Ofrecen máximo rendimiento y menor latencia de emulación, siendo el estándar en centros de datos.
- **Tipo 2 (Hosted o Alojados):** se ejecutan como aplicación sobre un SO anfitrión (Windows, Linux, macOS). Ejemplos: Oracle VirtualBox, VMware Workstation [4]. Las peticiones del Guest OS pasan por el hipervisor, el Host OS y el hardware, lo que introduce un mayor overhead computacional.

Cada MV encapsula la aplicación, sus dependencias y la imagen completa del SO huésped (kernel, controladores, servicios) [5]. El aislamiento a nivel de hardware es muy fuerte: un kernel panic en una MV no afecta a las demás. A cambio, implica imágenes de varios gigabytes, alta RAM reservada y arranques de decenas de segundos a minutos [1].

#### 1.3. Virtualización a nivel de Sistema Operativo: Contenedores Docker

La contenerización no emula hardware ni ejecuta múltiples kernels: comparte el kernel del anfitrión entre todos los contenedores aislados [3]. Un contenedor es un proceso liviano que encapsula exclusivamente el código de la aplicación, sus bibliotecas, binarios y archivos de configuración [5]. El aislamiento en el kernel de Linux se apoya en dos mecanismos:

1. **Namespaces:** aíslan la visibilidad de recursos por tipo: IPC, PID, NET, MNT y UTS.
2. **Control Groups (cgroups):** asignan y limitan el consumo de recursos (CPU, RAM, I/O) entre contenedores.

La arquitectura de Docker se compone de:

- **Docker Engine:** software cliente-servidor para crear y administrar contenedores; consta del proceso en segundo plano `dockerd`, una API REST y la CLI [5].
- **Imágenes:** plantillas de solo lectura en capas superpuestas inmutables (Overlay2); cada instrucción del `Dockerfile` crea una capa [4].
- **Contenedores:** instancias ejecutables de una imagen, con una capa de lectura/escritura añadida al arrancar.
- **Dockerfile:** archivo secuencial para construir imágenes reproducibles. Directivas: `FROM` (imagen base), `WORKDIR` (directorio de trabajo), `COPY`/`ADD` (transferencia de archivos), `RUN` (comandos de build), `EXPOSE` (puertos de escucha) y `CMD`/`ENTRYPOINT` (proceso principal) [4].

#### 1.4. Análisis Comparativo: Máquinas Virtuales vs. Contenedores

Para seleccionar la infraestructura de un sistema de comunicación en tiempo real distribuido se evalúan las diferencias estructurales [1]:


| Criterio de Comparación  | Máquinas Virtuales (Virtualización Completa)            | Contenedores Docker (Nivel de SO)                           |
| :------------------------ | :------------------------------------------------------- | :----------------------------------------------------------- |
| **Nivel de Abstracción** | Hardware y BIOS emulados mediante Hipervisor [2]      | Sistema Operativo y Kernel compartido [3]                 |
| **Encapsulación**        | Kernel completo + OS Huésped + Bibliotecas + App [5]  | Solo Código de App + Bibliotecas + Dependencias [3]       |
| **Aislamiento**          | Fuerte a nivel de hardware/kernel independiente [1]   | Aislamiento a nivel de procesos y namespaces de Linux [3] |
| **Consumo de Recursos**  | Alto (Gigabytes de RAM y almacenamiento) [5]          | Mínimo (Megabytes, comparte RAM del Host) [5]             |
| **Tiempo de Arranque**   | Lento (minutos u orden de decenas de segundos) [1]    | Casi instantáneo (milisegundos a segundos) [1]            |
| **Portabilidad**         | Limitada por formatos de hipervisor y tamaño (GB) [5] | Granular y universal (imágenes ligeras portables) [3]     |


#### 1.5. Arquitectura de Redes en Docker y Docker Compose

La conectividad se gestiona mediante controladores de red (network drivers) [6]:

1. **Bridge (predeterminado):** crea un puente virtual (ej. `docker0`) en el kernel anfitrión; cada contenedor recibe una IP privada en una subred aislada (ej. `172.17.0.0/16`). Los contenedores de la misma red se comunican entre sí, pero están aislados del exterior salvo mapeo de puertos [6].
2. **Host:** el contenedor comparte el stack de red del anfitrión, eliminando el overhead de NAT y logrando máximo rendimiento a costa del aislamiento de puertos [4].
3. **Overlay:** comunicación transparente entre contenedores en múltiples hosts (Swarm/Kubernetes) [6].
4. **None:** deshabilita la red, dejando solo loopback.

##### Exponer (`EXPOSE`) vs. Publicar (`PUBLISH`) Puertos

- **`EXPOSE` (Dockerfile):** mecanismo puramente documental; indica qué puertos escucha la aplicación internamente. No abre ni reenvía puertos al host [7].
- **`PUBLISH` (`-p` / directiva `ports`):** acción de ejecución que crea una regla de iptables en el host mapeando un puerto del host a uno del contenedor (ej. `8080:80`), haciéndolo accesible externamente [7].

##### Resolución de Nombres y DNS Interno de Docker

En redes personalizadas (incluidas las de Docker Compose), Docker integra un DNS embebido en el daemon (IP `127.0.0.11`) que permite a los contenedores descubrirse mediante sus nombres de servicio como FQDN, eliminando la necesidad de hardcodear IPs dinámicas [6].

##### Docker Compose

Docker Compose es una herramienta de orquestación declarativa para aplicaciones multicontenedor mediante un archivo `docker-compose.yml` [4], donde se declaran: `services` (contenedores, imágenes, variables y comandos), `networks` (redes virtuales aisladas) y `volumes` (almacenamiento persistente).

#### 1.6. Justificación Técnica del Despliegue en Contenedores

Para el mensajero WebRTC del laboratorio, el uso de Docker frente a Máquinas Virtuales se justifica por:

1. **Reproducibilidad y despliegue declarativo:** con `docker-compose up` se instancian dos nodos distribuidos en segundos, idénticos en cualquier SO y sin intervención manual [4].
2. **Eficiencia de recursos:** dos MVs completas consumirían varios GB de RAM y núcleos dedicados; los contenedores comparten el kernel y permiten ejecutar múltiples nodos en un mismo host [5].
3. **Aislamiento y enrutamiento por nombre:** Docker Compose simula dos nodos independientes con sus servidores de señalización en contenedores distintos, interconectados por una red privada con descubrimiento por nombre vía DNS embebido [6].

### CAPÍTULO 2. Fundamentos de WebRTC y establecimiento de conexiones (BLOQUE B)

#### 2.1. Concepto y Arquitectura de WebRTC

WebRTC (Web Real-Time Communication) es un marco tecnológico de código abierto estandarizado por el W3C (APIs de navegador) y el IETF (protocolos de red, grupo RTCWEB) [8]. Permite comunicación en tiempo real —audio, video y datos arbitrarios— directamente entre navegadores o dispositivos móviles sin plugins [8]. Para el transporte de medios adopta una arquitectura Peer-to-Peer (P2P) una vez establecida la sesión, a diferencia del modelo cliente-servidor web tradicional; esto minimiza la latencia, optimiza el ancho de banda de la infraestructura y mejora la confidencialidad mediante el cifrado obligatorio DTLS y SRTP [8], [9].

#### 2.2. Necesidad de la Señalización en Arquitecturas P2P

Antes de la conexión directa, los pares desconocen mutuamente su IP pública, las condiciones de red (firewalls, NATs) y las capacidades multimedia (códecs, resoluciones) [9]. Por ello WebRTC requiere una fase previa de **Señalización** a través de un servidor intermediario de acceso público. La especificación **no define un protocolo de señalización obligatorio** [10], lo que permite usar WebSockets, SIP, XMPP, MQTT o REST HTTP según la aplicación [4]. Por el canal de señalización viajan:

1. **Parámetros de sesión (SDP):** ofertas y respuestas que describen canales de audio/video/datos, transportes y códecs.
2. **Candidatos ICE:** rutas de red posibles (IPs y puertos local, server-reflexive y relay).
3. **Mensajes de control de sesión:** inicio, aceptación, rechazo o finalización de llamadas.

#### 2.3. El Rol de RTCPeerConnection y la Negociación SDP (Offer/Answer)

`RTCPeerConnection` es el componente central de la API WebRTC en el cliente: gestiona el ciclo de vida de la conexión, la asociación de pistas (`MediaStreamTrack`), el cifrado, el descubrimiento de rutas de red y el estado del canal [11]. La negociación de capacidades usa SDP (RFC 4566 / JSEP RFC 9429) con el modelo Oferta/Respuesta [8]:

1. **A** invoca `createOffer()`, generando el SDP con sus metadatos locales (códecs, resolución, canales) [11].
2. **A** aplica `setLocalDescription(offer)`; su estado pasa a `have-local-offer` [8].
3. **A** transmite la oferta a **B** por el canal de señalización (WebSocket).
4. **B** aplica `setRemoteDescription(offer)`; estado `have-remote-offer` [8].
5. **B** invoca `createAnswer()`, generando un SDP ajustado a la intersección de capacidades [8].
6. **B** aplica `setLocalDescription(answer)`; estado de vuelta a `stable` [8].
7. **B** envía el Answer por señalización.
8. **A** aplica `setRemoteDescription(answer)`; ambos quedan en `stable`, consolidando la sesión [8].

#### 2.4. Travesía de NAT e Infraestructura ICE: STUN y TURN

El principal obstáculo para conexiones P2P directas en Internet son los NAT y firewalls: la mayoría de equipos se encuentran en redes privadas no enrutables (`192.168.x.x`, `10.x.x.x`) y los routers NAT cambian los puertos dinámicamente durante la traducción [9]. WebRTC emplea el framework **ICE (RFC 8445)** con servidores **STUN** y **TURN** [9]:

- **STUN:** servidor liviano en la red pública que informa al cliente su IP pública y el puerto asignado por su NAT (candidate srflx). No retransmite medios; funciona en NATs sencillos (Full Cone, Restricted Cone) [9].
- **TURN:** cuando ambos nodos están tras firewalls restrictivos o NAT simétrico (el puerto mapeado cambia por cada destino), la conexión P2P directa es imposible [9]. TURN actúa como relay intermedio (Cliente A -&gt; TURN -&gt; Cliente B); aunque deja de ser P2P directo, la sesión permanece cifrada extremo a extremo con DTLS/SRTP [9].

ICE recopila tres tipos de candidatos [8], [9]:

- **Host:** IPs físicas o virtuales de las interfaces locales del dispositivo.
- **Server Reflexive (srflx):** IP pública y puerto asignados por el NAT, obtenidos vía STUN [8].
- **Relay:** IP y puerto asignados en el servidor TURN para cuando las rutas directas fallan [8].

##### Trickle ICE

Las primeras implementaciones esperaban a recopilar todos los candidatos antes de enviar el SDP, con demoras de varios segundos. Con **Trickle ICE** [9], cada candidato descubierto dispara el evento `icecandidate` y se envía inmediatamente al par, que lo aplica con `addIceCandidate(candidate)`; así las pruebas de conectividad se ejecutan en paralelo a la recolección y el establecimiento de la llamada es casi instantáneo [9].

#### 2.5. Diferencias Estructurales entre Pistas Multimedia y Canales de Datos

En una sesión establecida coexisten dos tipos de transporte:

1. **Pistas de medios (Media Streams/Tracks):** flujos continuos de audio/video mediante **SRTP** sobre UDP; priorizan baja latencia sobre entrega perfecta (un paquete perdido de video se descarta para no retrasar fotogramas) [12].
2. **Canales de datos (RTCDataChannel):** intercambio bidireccional de datos binarios o texto (chat, archivos, señalización in-band) mediante **SCTP** encapsulado sobre **DTLS** y UDP [13]; admiten modos fiable/ordenado (estilo TCP) o no fiable (estilo UDP).

### CAPÍTULO 3. Señalización y comunicación mediante WebSocket (BLOQUE C)

#### 3.1. Arquitectura del Servidor de Señalización en WebRTC

La señalización coordina el descubrimiento y la negociación de parámetros entre nodos [9]; al no imponer WebRTC una topología, esta se diseña según la escala del sistema. En el mensajero del laboratorio opera como intermediación de mensajes distribuida o centralizada [4]: el servidor mantiene un registro de clientes conectados (sesiones o salas), recibe los objetos JSON de ofertas (`offer`), respuestas (`answer`) y candidatos (`icecandidate`), y los enruta al destinatario [10].

#### 3.2. El Protocolo WebSocket (RFC 6455): Funcionamiento y Handshake HTTP Upgrade

WebSocket (RFC 6455) es un protocolo de capa de aplicación que proporciona canales **full-duplex, bidireccionales y persistentes** sobre una única conexión TCP [14]. Opera en los puertos web estándar (80/443 con TLS), garantizando compatibilidad con proxies [14]. La conexión inicia con un **Handshake HTTP Upgrade** [15]:

1. **Petición del cliente (HTTP GET)** con encabezados de actualización: `Upgrade: websocket`, `Connection: Upgrade`, `Sec-WebSocket-Key` y `Sec-WebSocket-Version: 13`.
2. **Validación y respuesta del servidor:** valida la clave concatenándola con el GUID estándar (`258EAFA5-E914-47DA-95CA-C5AB0DC85B11`), calcula su hash SHA-1 en Base64 (`Sec-WebSocket-Accept`) y responde `101 Switching Protocols`.
3. **Transición de protocolo:** la conexión TCP abandona HTTP y pasa al encuadre binario ligero de WebSocket; cliente y servidor transmiten tramas asíncronas sin headers HTTP [14].

#### 3.3. Comparativa Técnica de Alternativas de Comunicación en Tiempo Real


| Protocolo / Técnica          | Modelo de Dirección                  | Transporte Subyacente | Persistencia de Conexión       | Overhead por Mensaje             | Complejidad de Implementación | Casos de Uso Ideales                             |
| :---------------------------- | :------------------------------------ | :--------------------- | :------------------------------ | :-------------------------------- | :----------------------------- | :------------------------------------------------ |
| **HTTP Tradicional**         | Unidireccional (Request-Response)    | TCP                   | Transitoria / Reutilizable     | Muy Alto (Encabezados completos) | Muy Baja                      | Páginas, REST APIs, formularios [15]           |
| **HTTP Long Polling**        | Simula Bidireccional                 | TCP                   | Múltiples Peticiones continuas | Alto (Re-envío de headers)       | Media                         | Sistemas legados sin WebSocket [15]            |
| **Server-Sent Events (SSE)** | Unidireccional (Server -&gt; Client) | HTTP / TCP            | Conexión Única larga           | Bajo (`text/event-stream`)       | Baja                          | Dashboards, feeds, alertas [15]                |
| **WebSocket (RFC 6455)**     | Full-Duplex (Bidireccional)          | TCP (80/443)          | Persistente Única              | Mínimo (2-10 bytes framing)      | Media                         | Chat en tiempo real, señalización, juegos [15] |
| **MQTT**                     | Full-Duplex (Pub/Sub)                | TCP                   | Persistente                    | Muy Bajo                         | Alta en Web (proxy WS)        | IoT, redes restringidas [15]                   |
| **WebTransport**             | Full-Duplex Multiplexado             | HTTP/3 (UDP/QUIC)     | Persistente Multiplexada       | Muy Bajo                         | Alta (Experimental)           | Aplicaciones de ultra baja latencia [15]       |


Justificación frente a alternativas:

- **Frente a Polling/Long Polling:** el polling introduce latencia y consume recursos del servidor reenviando encabezados; WebSocket mantiene un solo socket con framing de pocos bytes [14].
- **Frente a SSE:** SSE es unidireccional (servidor -&gt; cliente); la señalización exige tráfico ascendente (ofers SDP, candidatos ICE), lo que obligaría a conexiones POST adicionales frente al canal bidireccional nativo de WebSocket [15].

#### 3.4. Diseño del Formato de Mensajes de Señalización

Los mensajes se estructuran en JSON fuertemente tipado. Esquemas representativos:

Registro de nodo:

```json
{
  "type": "register",
  "sender": "nodo_alfa",
  "roomId": "sala_utp_01"
}
```

Oferta SDP:

```json
{
  "type": "offer",
  "sender": "nodo_alfa",
  "target": "nodo_beta",
  "sdp": {
    "type": "offer",
    "sdp": "v=0\r\no=- 4239847239 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n..."
  }
}
```

Candidato ICE (Trickle ICE):

```json
{
  "type": "candidate",
  "sender": "nodo_alfa",
  "target": "nodo_beta",
  "candidate": {
    "candidate": "candidate:84216235 1 udp 2122260223 192.168.1.50 54321 typ host generation 0",
    "sdpMid": "0",
    "sdpMLineIndex": 0
  }
}
```

### CAPÍTULO 4. Medios: audio y video (BLOQUE D)

#### 4.1. APIs Multimedia en el Navegador: `MediaDevices` y `getUserMedia()`

La captura de audio y video local está estandarizada por la especificación W3C **Media Capture and Streams API** [16]; la puerta de entrada al hardware de medios es la interfaz `navigator.mediaDevices` [16].

#### 4.2. Modelo de Permisos y Restricciones de Seguridad: Contexto Seguro

El acceso a cámara y micrófono implica riesgos de privacidad, por lo que los navegadores imponen políticas estrictas [16]:

1. **Contexto seguro:** `navigator.mediaDevices` **solo está definido en un contexto seguro** [16]: HTTPS con certificado TLS válido, origen `localhost`/`127.0.0.1` o esquema `file://`. *Implicación crítica:* si la app se despliega en una IP privada sin HTTPS, `navigator.mediaDevices` será `undefined` y la captura quedará bloqueada [16].
2. **Consentimiento explícito:** `getUserMedia()` despliega la ventana de permisos nativa; si el usuario deniega, la promesa se rechaza con `NotAllowedError` [16].
3. **Permissions Policy:** en iFrames o dominios específicos se requiere habilitar mediante encabezados como `Permissions-Policy: camera=(self), microphone=(self)` [16].

#### 4.3. Captura Multimedia en Entornos Virtualizados y Contenedores Docker

Un contenedor Docker no accede directamente al hardware del host (cámaras USB, tarjetas de sonido) salvo mapeo explícito (`--device /dev/video0`) [4]. En una arquitectura WebRTC web estándar, **el contenedor solo ejecuta el servidor web y el de señalización** (Node.js, Python, etc.), mientras que **la captura `getUserMedia()` siempre ocurre en el cliente, en el navegador del usuario** [10]: el JavaScript descargado se ejecuta localmente y accede a los controladores locales sin importar dónde corra el servidor. Si el navegador se ejecutara *dentro* de una MV, sería necesario el passthrough de dispositivos USB del hipervisor (VirtualBox/VMware) [4].

#### 4.4. Integración de Pistas Multimedia en `RTCPeerConnection`

Las pistas obtenidas con `getUserMedia()` se adjuntan al `RTCPeerConnection` mediante `addTrack()`, que crea un `RTCRtpTransceiver` encargado del envío/recepción RTP de esa pista [8], [11]. En el receptor, el evento `ontrack` entrega la `MediaStreamTrack` para asignarla al elemento HTML vía `videoElement.srcObject = event.streams[0]` [10].

#### 4.5. Códecs de Audio y Video en WebRTC: VP8, VP9, H.264 y Opus

Un códec comprime el flujo bruto de audio/video en el emisor y lo descomprime en el receptor en tiempo real [4]. Las especificaciones IETF (RFC 7742 para video, RFC 7874 para audio) imponen códecs base obligatorios para todos los navegadores WebRTC [12]:

- **VP8 (video, mandatorio):** liberado por Google como royalty-free; compresión de buena calidad con consumo de CPU balanceado. Universal en plataformas WebRTC [12].
- **H.264 / AVC (video, Constrained Baseline Profile, mandatorio):** estándar industrial con aceleración por hardware en la mayoría de dispositivos móviles, reduciendo carga de CPU y batería; sujeto a patentes MPEG-LA [12].
- **VP9 (video, opcional/ampliamente soportado):** evolución de VP8; eficiencia \~50% superior a VP8, permite HD (720p/1080p) en ancho de banda limitado a costa de mayor CPU [12].
- **Opus (audio, mandatorio):** abierto y libre de royalties, combina SILK (voz) y CELT (música); tasa de bits adaptable de 6 kbps a 510 kbps, muestreo de 8 a 48 kHz y latencias de 5-20 ms [12].
- **G.711 (PCMA/PCMU, audio, mandatorio):** códec legacy PCM a 64 kbps, mantenido por interoperabilidad con PSTN/VoIP antiguos [12].

##### Matriz Comparativa de Códecs


| Códec     | Tipo  | Eficiencia de Compresión        | Consumo de CPU                | Compatibilidad en Navegadores      | Estado de Licencia                         |
| :--------- | :----- | :------------------------------- | :----------------------------- | :---------------------------------- | :------------------------------------------ |
| **Opus**  | Audio | Alta (Adaptable 6-510 kbps)     | Bajo a Medio                  | Universal (Mandatorio RFC 7874)    | Libre de Royalties / Código Abierto [12] |
| **VP8**   | Video | Media-Alta                      | Medio (Balanceado)            | Universal (Mandatorio RFC 7742)    | Libre de Royalties (Google) [12]         |
| **H.264** | Video | Media-Alta                      | Muy Bajo (Aceleración por HW) | Universal (Constrained Baseline)   | Sujeto a Patentes (MPEG-LA) [12]         |
| **VP9**   | Video | Muy Alta (\~50% superior a VP8) | Alto                          | Muy Amplia (Chrome, Firefox, Edge) | Libre de Royalties (Google) [12]         |


#### 4.6. Consideraciones de Ancho de Banda y Calidad

El consumo depende de resolución, FPS y complejidad del movimiento de la escena:

- **480p (VGA, 640x480, 30 FPS):** 500 kbps a 1 Mbps de video (VP8/H.264) más 30-50 kbps de audio Opus [4].
- **720p (HD, 1280x720, 30 FPS):** 1.5-2.5 Mbps de video VP8/H.264 (o 1.0-1.5 Mbps con VP9) más 50-64 kbps de audio [4].

### CAPÍTULO 5. Transferencia de datos mediante RTCDataChannel (BLOQUE E)

#### 5.1. Qué es `RTCDataChannel` y su Arquitectura de Protocolos

`RTCDataChannel` permite el intercambio bidireccional de baja latencia de datos arbitrarios (texto UTF-8 y binarios `ArrayBuffer`, `ArrayBufferView` o `Blob`) directamente entre pares [13]. Su pila de protocolos es [13]:

1. **UDP:** transporte sin conexión que atraviesa NATs tras el punching de ICE [10].
2. **DTLS:** confidencialidad, autenticidad e integridad sobre datagramas UDP, con claves derivadas de certificados autofirmados [13].
3. **SCTP (RFC 8831 / RFC 8832):** multiplexa hasta 65,534 canales virtuales, garantizando control de congestión, control de flujo y configurabilidad de la retransmisión [13].

#### 5.2. Modos de Transmisión: Fiable vs. No Fiable

Al crear el canal, el objeto `RTCDataChannelInit` permite configurar las garantías de transporte [8]:

1. **Fiable y ordenado (por defecto):** `{ ordered: true }` sin límites. Equivale a TCP: entrega completa, en orden y con retransmisiones automáticas. Caso de uso: transferencia de archivos, chat de texto, comandos de control [13].
2. **No fiable / parcialmente fiable:** `{ ordered: false, maxRetransmits: 0 }` (un solo intento de envío) o `{ maxPacketLifeTime: 500 }` (retransmite solo dentro de una ventana de 500 ms). *Regla:* especificar `maxRetransmits` y `maxPacketLifeTime` simultáneamente es un `TypeError` [8]. Caso de uso: telemetría de juegos, posiciones de cursor, datos sensoriales donde la frescura supera a la fiabilidad [15].

#### 5.3. Creación y Negociación de Canales de Datos

- **In-band (por defecto):** el par A llama a `createDataChannel("chatChannel", options)` y el anuncio viaja internamente por SCTP (RFC 8832); el par B lo recibe en el evento `ondatachannel` [13].
- **Out-of-band (pre-acordado):** se fija `{ negotiated: true, id: 5 }` en ambos pares; no viaja anuncio y la aplicación instancia el canal con la misma ID en ambos extremos [8].

#### 5.4. Transferencia de Archivos: Fragmentación, Reensamblaje y Control de Flujo

**Fragmentación (chunking):** aunque `RTCSctpTransport` define un `maxMessageSize` (típicamente 64-256 KB), enviar un `File` completo de 20 MB con `channel.send(file)` falla con `TypeError`/`OperationError` [8]. Los archivos se dividen en chunks de **16 KB (16384 bytes)**, tamaño universalmente seguro [4].

**Control de flujo:** un bucle que envía chunks sin pausa satura la cola en RAM del navegador (memory leak) y puede colapsar la pestaña. WebRTC ofrece tres elementos [13]:

1. **`bufferedAmount` (solo lectura):** bytes encolados con `send()` aún no transmitidos por el stack SCTP.
2. **`bufferedAmountLowThreshold`:** umbral configurable de "búfer bajo" (ej. 64 KB).
3. **Evento `bufferedamountlow`:** al descender `bufferedAmount` por debajo del umbral, el navegador dispara `onbufferedamountlow`; el emisor escucha este evento para reanudar el envío, logrando control de flujo y tasa óptima sin saturación [13].

**Reensamblaje y verificación de integridad:** en el receptor, cada chunk llega por `onmessage` como `ArrayBuffer` y se acumula ordenado en memoria [13]. Para verificar la integridad, el emisor calcula un hash **SHA-256** del archivo completo (`crypto.subtle.digest`) y lo envía en los metadatos iniciales; al finalizar, el receptor calcula el hash del `Blob` reensamblado y compara ambos. Si coinciden, el archivo es íntegro [4].

### CAPÍTULO 6. Selección de Tecnologías y Diseño de la Interfaz y Servidor (BLOQUE F)

#### 6.1. Selección y Justificación del Stack Tecnológico del Servidor

Aunque los medios viajan P2P, el servidor de señalización debe gestionar conexiones persistentes concurrentes y el enrutamiento de SDP y candidatos ICE con mínima latencia [4], [14]. Se evalúan dos alternativas:

**1. Node.js con Express y `ws`:** Node.js es un runtime de JavaScript sobre el motor V8 con I/O basada en eventos y un Event Loop monohilo no bloqueante [4], eficiente cuando la carga no es CPU-intensiva (transcodificación) sino la conmutación de miles de mensajes JSON por sockets de larga duración [14]. Ventajas: (a) homogeneidad de lenguaje cliente-servidor, compartiendo tipos, validaciones y serialización [4]; (b) la biblioteca `ws` implementa RFC 6455 con alto rendimiento y mínima memoria por socket [14]; (c) imágenes base oficiales livianas (`node:20-alpine`, &lt;150 MB) aceleran el despliegue en Docker Compose [4].

**2. Python con FastAPI/Asyncio y `websockets`:** ofrece concurrencia asíncrona vía `asyncio`, tipado con Pydantic y documentación OpenAPI automática [4], pero exige mantener dos stacks de lenguaje (JS cliente / Python servidor) y su serialización JSON pura es ligeramente inferior a V8 bajo alta densidad de mensajes.

**Decisión:** se selecciona **Node.js + Express + `ws`** por la velocidad de procesamiento de tramas WebSocket, la ligereza del contenedor resultante y la coherencia del modelo de eventos con la API cliente de WebRTC [4].

#### 6.2. Arquitectura de la Interfaz Cliente: HTML5/JavaScript Vanilla vs. Frameworks SPA

El cliente debe gestionar en paralelo el renderizado, las APIs nativas (`MediaDevices`, `RTCPeerConnection`, `RTCDataChannel`) y la manipulación del DOM ante eventos de red [16], [8].

**1. Vanilla JS + HTML5/CSS3:** sin frameworks ni build tools (Webpack, Vite, Babel); el código se ejecuta directamente en el navegador [4]. Ventajas: (a) cero dependencias ni transpilación [4]; (b) control directo del DOM y los streams mediante `videoElement.srcObject = mediaStream`, evitando problemas de sincronización de estado y re-renderizados de frameworks con Virtual DOM [10]; (c) bundle mínimo (unos pocos KB en `index.html`, `style.css`, `app.js`).

**2. Frameworks SPA (React, Vue, Angular):** introducen componentes, estado declarativo y Virtual DOM [4], pero (a) su ciclo de vida puede entrar en conflicto con los eventos asíncronos nativos (`ontrack`, `onicecandidate`), exigiendo referencias mutables (`useRef`) para evitar reconexiones por re-renderizados; y (b) imponen una cadena de build (npm, `node_modules`) que complica el repositorio.

**Decisión:** se selecciona **HTML5 + JavaScript nativo** para máxima transparencia pedagógica y observación directa de las APIs WebRTC sin abstracciones [4].

#### 6.3. Diseño Conceptual y Distribución Funcional de la Interfaz (UI/UX)

La interfaz se organiza en tres zonas dentro de un diseño adaptable (Responsive Layout) [4]:

**1. Zona multimedia de videollamada:**

- Cuadrícula de video: `<video id="localVideo" autoplay muted playsinline>` (vista previa local; `muted` evita el eco acústico) y `<video id="remoteVideo" autoplay playsinline>` (flujo remoto [10]); `playsinline` es obligatorio en ambos para impedir la reproducción a pantalla completa forzada en móviles (especialmente iOS/Safari).
- Panel de control: botones Iniciar/Colgar (creación de oferta o `RTCPeerConnection.close()`), Silenciar micrófono y Apagar cámara (mediante `track.enabled = !track.enabled`) [4].

**2. Zona de chat y señalización:**

- Indicador de estado: refleja la conexión WebSocket (`OPEN`/`CLOSED`) y el `connectionState` de la `RTCPeerConnection` (`new`, `connecting`, `connected`, `disconnected`) [4].
- Historial de mensajes con desplazamiento automático, renderizados desde el `RTCDataChannel` [13].
- Campo de entrada (`<input type="text">`) y envío del mensaje en JSON por el canal de datos.

**3. Zona de transferencia de archivos:**

- Selector `<input type="file">` para archivos de cualquier formato (incluyendo pruebas de 20 MB o más) [4].
- Barra de progreso `<progress id="fileProgress" value="0" max="100">` y métricas: velocidad (KB/s, MB/s), bytes transferidos y checksum **SHA-256** del archivo [4].

El prototipo navegable de la interfaz, actualmente sujeto a modificaciones durante el desarrollo, puede consultarse en el siguiente [enlace de Figma](https://www.figma.com/proto/orIeqD5DjMlehCby3SLezR/WebRTC?node-id=5-725&t=0JU9j7xVnPBt6FJm-1).

---

### CAPÍTULO 7. Especificación Formal de Arquitectura del Sistema Distribuido (BLOQUE G)

#### 7.1. Modelo UML de Componentes y Dependencias entre Módulos

La arquitectura se especifica con un **Diagrama de Componentes UML** de dos subsistemas: Servidor de Señalización (contenedor Docker) y Cliente Web (navegador) [4]. El diagrama refleja la implementación final, no el diseño inicial: incorpora la máquina de estados de llamada, la gestión de salas para llamadas grupales y el módulo de compartición de pantalla.

Componentes del servidor:

- `SignalingServer`: componente central Node.js/Express para conexiones HTTP/WebSocket, endpoints de control (`/health`, `/api/state`) y ciclo de vida del proceso.
- `WebSocketHandler`: handshake HTTP Upgrade (RFC 6455), pool de sockets de cliente (`/`) y de nodo (`/peer`), registro, presencia y enrutamiento dirigido [14].
- `RoomManager`: registro real de salas en memoria (`Map<roomId, { participants, createdBy, createdAt }>`) con `createRoom`, `joinRoom`, `leaveRoom`, `destroyRoom` y `roomParticipants`. Se activa **solo para llamadas grupales de 3 o más participantes**; el 1 a 1 no crea sala ni expone `roomId` al usuario. Cuando la sala queda vacía o con un solo participante, `leaveRoom`/`destroyRoom` la eliminan y el servidor notifica `room-participant-left` y `room-destroyed`.

Componentes del cliente:

- `MediaManager`: encapsula `navigator.mediaDevices`, `getUserMedia()` [16], [25], `getDisplayMedia()`, utilidades de pistas y `onScreenEnded`.
- `SignalingClient`: conexión WebSocket y envío/recepción JSON de ofertas, respuestas, candidatos y mensajes de control de llamada [4].
- `PeerConnectionManager`: gestiona una `RTCPeerConnection` por par, Perfect Negotiation, `addTrack`, `replaceVideoTrack`, `ontrack`, negociación SDP y estado de conexión [9], [23].
- `DataChannelManager`: crea y manipula el `RTCDataChannel` para chat en modo fiable y ordenado [13].
- `FileTransferManager`: fragmentación en chunks de 16 KiB, control de flujo con `bufferedAmount`/`bufferedAmountLowThreshold`, reensamblaje en `Blob` y verificación SHA-256 con `crypto.subtle.digest` [4], [13].
- `CallStateManager`: máquina de estados de llamada (`idle`, `calling`, `ringing`, `in-call`) que gestiona invitaciones, aceptación, rechazo, ocupado y colgado. Para el 1 a 1 mantiene un único `activePeer`; para el grupo coordina `activeRoom`, la lista de participantes y la promoción de una llamada 1 a 1 a sala.
- `ScreenShareManager`: captura con `getDisplayMedia`, sustitución de la pista de video con `replaceTrack`, restauración de la cámara al recibir `onended` y política de un solo compartidor (`remoteScreenSharer`).

```mermaid
classDiagram
direction TB

namespace ServidorSenalizacion {
    class SignalingServer {
        +start(port)
        +onConnection(ws)
        +health()
    }
    class WebSocketHandler {
        +handshake(req)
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
    }
    class SignalingClient {
        +connect(url)
        +send(msg)
        +onMessage(callback)
    }
    class PeerConnectionManager {
        +RTCPeerConnection pc
        +createOffer()
        +createAnswer()
        +addIceCandidate(candidate)
        +addLocalTracks(target, stream)
        +replaceVideoTrack(target, track)
    }
    class DataChannelManager {
        +RTCDataChannel channel
        +sendChat(msg)
        +onMessage(callback)
    }
    class FileTransferManager {
        +sendFile(file, target)
        +onChunk(chunk)
        +verifyHash(hash)
    }
    class CallStateManager {
        -Map callStates
        +startCall(target)
        +onInvite(from)
        +acceptCall()
        +rejectCall()
        +hangup()
    }
    class ScreenShareManager {
        +startScreenShare()
        +stopScreenShare()
        +onTrackEnded()
    }
}

SignalingServer --> WebSocketHandler : usa
WebSocketHandler --> RoomManager : delega salas 3+
SignalingClient --> PeerConnectionManager : señalización
SignalingClient --> CallStateManager : control de llamada
PeerConnectionManager --> DataChannelManager : crea canal
DataChannelManager --> FileTransferManager : transfiere
MediaManager --> PeerConnectionManager : addTrack()
CallStateManager --> PeerConnectionManager : crea/cierra PC
ScreenShareManager --> MediaManager : getDisplayMedia()
ScreenShareManager --> PeerConnectionManager : replaceVideoTrack()
SignalingClient ..> RoomManager : room-create / room-join (3+)
```

La arquitectura evolucionó durante la implementación. Se añadió una máquina de estados de llamada para gestionar invitación/aceptación/rechazo/colgado, y un `RoomManager` que solo se activa para llamadas grupales, preservando el flujo simplificado para 1 a 1. El 1 a 1 conserva un único `activePeer` y una `RTCPeerConnection`; la sala aparece únicamente cuando hay tres o más participantes, y una llamada 1 a 1 puede promoverse a grupal sin reiniciar los medios.

#### 7.2. Modelo UML de Despliegue en Nodos Virtualizados con Docker

La topología se formaliza mediante un **Diagrama de Despliegue UML** que ilustra nodos, redes y puertos [4].

**Entorno físico anfitrión:** hardware/Host OS con Docker Engine; navegadores web (Cliente A y B) en el SO anfitrión accediendo a las interfaces servidas por los nodos.

**Entorno virtualizado Docker:** dos contenedores independientes (`nodo-a` y `nodo-b`) construidos a partir de la misma imagen y conectados por la red bridge que Docker Compose crea por defecto (`webrtc_messenger_default`) [6], [20]:

1. **Nodo 1 (`nodo-a`):** imagen construida por `docker compose`, IP virtual dinámica asignada por la red bridge, puerto interno `3000` (`EXPOSE 3000`), publicado como `ports: ["3000:3000"]` [7], [21].
2. **Nodo 2 (`nodo-b`):** segunda instancia de la misma imagen, IP dinámica, puerto interno `3000`, publicado como `ports: ["3001:3000"]` [7], [21].

**Protocolos y puertos de conexión:**

- **Servidor-cliente (HTTP/WebSocket):** Cliente A en `http://localhost:3000` con WebSocket `ws://localhost:3000/`; Cliente B en `http://localhost:3001` con `ws://localhost:3001/`. El WebSocket del cliente se conecta a la raíz del mismo origen, no a una ruta `/signaling` separada.
- **Inter-nodo (WebSocket relay):** los contenedores se comunican por la red bridge resolviendo nombres vía DNS interno de Docker (`ws://nodo-b:3000/peer` y `ws://nodo-a:3000/peer`) [6]. El enlace se identifica con `?node=<nombre>` y transporta presencia, señalización, chat de fallback y mensajes de sala (`peer-room`).
- **P2P de medios y datos (SRTP/SCTP sobre UDP):** completada la señalización, audio, video y datos fluyen directamente cifrados sobre puertos UDP dinámicos negociados por ICE [9]; no usan los puertos `3000`/`3001`.

```mermaid
flowchart TB
subgraph HOST["Equipo Anfitrión (Host OS)"]
    direction TB

    subgraph BROWSERS["Navegadores Web"]
        CA["Cliente A\nhttp://localhost:3000"]
        CB["Cliente B\nhttp://localhost:3001"]
    end

    subgraph DOCKER["Docker Engine + Docker Compose"]
        direction LR
        subgraph NET["Red bridge por defecto: webrtc_messenger_default"]
            direction TB
            NA["nodo-a\nContenedor\nIP dinámica\nPuerto interno: 3000\nEXPOSE 3000"]
            NB["nodo-b\nContenedor\nIP dinámica\nPuerto interno: 3000\nEXPOSE 3000"]
            NA <-->|"ws://nodo-b:3000/peer\n(Señalización, presencia y salas)"| NB
        end

        NA -.->|"PUBLISH 3000:3000"| PORT_A["Puerto host: 3000"]
        NB -.->|"PUBLISH 3001:3000"| PORT_B["Puerto host: 3001"]
    end

    CA -->|"HTTP / WebSocket\nws://localhost:3000/"| PORT_A
    CB -->|"HTTP / WebSocket\nws://localhost:3001/"| PORT_B

    CA <-.->|"WebRTC P2P\nSRTP / SCTP sobre UDP\n(puertos dinámicos ICE)"| CB
end
```

#### 7.3. Diagramas UML de Funcionamiento: Secuencia y Estados

##### 1. Secuencia: Llamada 1 a 1 con control de llamada

La llamada 1 a 1 no crea sala. El cliente usa `CallStateManager` con un único `activePeer` y los mensajes de control `call-invite`, `call-accept`, `call-reject`, `call-busy` y `call-hangup`. El receptor **no captura medios, no crea la `RTCPeerConnection` y no recibe video** hasta que pulsa **Aceptar**.

1. **Invitación:** A captura cámara y micrófono con `getUserMedia()` para la vista previa local, pero aún no negocia SDP. Envía `call-invite` a B por WebSocket.
2. **Timbre:** B recibe `call-invite`, pasa a estado `ringing` y muestra la invitación. No llama a `getUserMedia`, no crea `RTCPeerConnection` y no añade pistas.
3. **Aceptación:** si B acepta, captura sus medios y envía `call-accept`. Si rechaza, envía `call-reject`; si ya está en otra llamada, `call-busy`.
4. **Negociación:** al recibir `call-accept`, A pasa a `in-call`, crea la `RTCPeerConnection`, añade sus pistas con `addTrack()` y genera la oferta. B hace lo mismo al recibir la oferta y responde con `answer`.
5. **Trickle ICE:** ambos intercambian candidatos por WebSocket y los aplican con `addIceCandidate()` [22].
6. **Medios:** solo entonces se establece el flujo SRTP directo A↔B. El servidor de señalización nunca ve audio ni video.
7. **Colgado:** cualquiera de los dos envía `call-hangup`; ambos cierran la `RTCPeerConnection`, detienen las pistas y vuelven a `idle`.

```mermaid
sequenceDiagram
autonumber
participant A as Cliente A (invitador)
participant SA as Servidor Señalización
participant B as Cliente B (invitado)

Note over A,B: Fase 1: Invitación (sin medios en B)
A->>A: getUserMedia() + vista previa local
A->>SA: {type: "call-invite", target: "B"}
SA->>B: {type: "call-invite", sender: "A"}
Note over B: Estado ringing
B->>B: Sin getUserMedia, sin PC, sin tracks

Note over A,B: Fase 2: Aceptación o rechazo
alt B acepta
    B->>B: getUserMedia()
    B->>SA: {type: "call-accept", target: "A"}
    SA->>A: {type: "call-accept", sender: "B"}
    Note over A: Estado in-call
    A->>A: ensurePeerConnection() + addTrack()
    A->>SA: {type: "offer", sdp: ...}
    SA->>B: {type: "offer", sdp: ...}
    B->>B: setRemoteDescription(offer) + addTrack()
    B->>SA: {type: "answer", sdp: ...}
    SA->>A: {type: "answer", sdp: ...}
    A->>A: setRemoteDescription(answer)
    par Trickle ICE
        A->>SA: `candidate` (ICE)
        SA->>B: `candidate` (ICE)
    and
        B->>SA: `candidate` (ICE)
        SA->>A: `candidate` (ICE)
    end
    Note over A,B: ICE completa
    A-->>B: SRTP (audio/video)
    B-->>A: SRTP (audio/video)
else B rechaza
    B->>SA: {type: "call-reject", reason: "declined"}
    SA->>A: {type: "call-reject"}
    Note over A: Vuelve a Idle
else B está ocupado
    B->>SA: {type: "call-busy"}
    SA->>A: {type: "call-busy"}
    Note over A: Vuelve a Idle
end

Note over A,B: Fase 3: Fin de llamada
A->>SA: {type: "call-hangup", target: "B"}
SA->>B: {type: "call-hangup", sender: "A"}
A->>A: close() + stop tracks
B->>B: close() + stop tracks
```

##### 2. Secuencia: Llamada grupal (mesh) con invitación

Cuando hay tres o más participantes, el cliente crea una sala con `room-create` y el servidor la registra en `RoomManager`. La invitación viaja como `room-invite`; el invitado acepta con `room-join` y el servidor responde `room-joined` con la lista de participantes. A partir de ahí, cada par mantiene su propia `RTCPeerConnection` (mesh).

1. **Sala existente:** c1 y c2 ya están en llamada (1 a 1 promovido a sala). 
2. **Invitación:** c1 envía `room-invite` con `roomId`, `owner` y `targets: [c3]`. El servidor valida que c1 pertenece a la sala y entrega la invitación a c3.
3. **Aceptación:** c3 pulsa **Aceptar**, captura sus medios y envía `room-join` dirigido al `owner`.
4. **Alta en la sala:** el servidor ejecuta `joinRoom(roomId, c3)`, responde a c3 con `room-joined` (participantes `[c1, c2, c3]`) y notifica a los participantes previos con `room-participant-joined` (`userId: c3`).
5. **Tracks desde c3:** c3 recorre la lista de `room-joined` y llama `addRoomPeer()` por cada participante: crea una `RTCPeerConnection` por par, añade sus pistas y negocia.
6. **Tracks hacia c3:** c1 y c2 reciben `room-participant-joined`, llaman `addRoomPeer(c3)` y añaden sus pistas. Perfect Negotiation resuelve la colisión si ambos lados ofertan a la vez.
7. **Mesh completo:** quedan tres conexiones directas c1↔c2, c1↔c3 y c2↔c3. No hay servidor de medios.
8. **Salida:** al colgar, el cliente envía `room-leave`; el servidor notifica `room-participant-left` y destruye la sala si queda un solo participante.

```mermaid
sequenceDiagram
autonumber
participant C1 as c1 (anfitrión)
participant S as Servidor Señalización
participant C2 as c2
participant C3 as c3 (invitado)

Note over C1,C2: Llamada 1 a 1 o sala ya activa
C1-->>C2: SRTP (PC c1-c2 existente)
C2-->>C1: SRTP (PC c1-c2 existente)

Note over C1,C3: Fase 1: Invitación a la sala
C1->>S: {type: "room-invite", roomId, owner: c1, targets: [c3]}
S->>C3: {type: "room-invite", roomId, sender: c1, participants: [c1, c2]}
Note over C3: Muestra invitación (aún sin tracks)

Note over C1,C3: Fase 2: Aceptación y alta en la sala
C3->>C3: getUserMedia()
C3->>S: {type: "room-join", roomId, target: c1}
S->>S: joinRoom(roomId, c3)
S->>C3: {type: "room-joined", participants: [c1, c2, c3]}
S->>C1: {type: "room-participant-joined", userId: c3}
S->>C2: {type: "room-participant-joined", userId: c3}

Note over C1,C3: Fase 3: Tracks en ambos sentidos
C3->>C1: offer + addTrack() (PC c3-c1)
C1->>C3: answer
C3->>C2: offer + addTrack() (PC c3-c2)
C2->>C3: answer
C1->>C3: offer + addTrack() (PC c1-c3)
C3->>C1: answer
C2->>C3: offer + addTrack() (PC c2-c3)
C3->>C2: answer

Note over C1,C3: Fase 4: Mesh completo
C1-->>C2: SRTP
C2-->>C1: SRTP
C1-->>C3: SRTP
C3-->>C1: SRTP
C2-->>C3: SRTP
C3-->>C2: SRTP
```

##### 3. Diagrama de estados de la llamada

`CallStateManager` modela el ciclo de vida de una llamada desde la perspectiva de un cliente. `Calling` es el estado del invitador; `Ringing` es el estado del invitado. La transición a `InCall` solo ocurre después de `call-accept` (o de `room-join` en una llamada grupal), nunca al recibir la invitación.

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

##### 4. Secuencia: Transferencia de archivo por fragmentos (chunks)

1. **Metadatos:** el emisor calcula el SHA-256 del archivo y envía `file-meta` por el canal fiable y ordenado con `transferId`, `name`, `size`, `mime` y `hash`. El `transferId` es único por archivo y destinatario, de modo que el multicast mantiene una transferencia independiente por par.
2. **Fragmentación:** el archivo se lee con `file.slice(offset, offset + 16384)` en chunks de **16 KiB**.
3. **Cabecera y binario:** antes de cada chunk se envía `file-chunk-meta` (`transferId`, `index`, `size`) y a continuación el `ArrayBuffer` binario. El receptor usa la cabecera para asociar el binario a la transferencia correcta.
4. **Control de flujo:** si `bufferedAmount > bufferedAmountLowThreshold` (64 KiB), el emisor pausa y espera el evento `bufferedamountlow` para reanudar [13].
5. **Fin y verificación:** al terminar se envía `file-end`; el receptor reensambla el `Blob`, comprueba el tamaño y el SHA-256. Si coincide, habilita la descarga. El límite es de **50 MiB por archivo**.

```mermaid
sequenceDiagram
autonumber
participant E as Emisor
participant DC as RTCDataChannel
participant R as Receptor

Note over E,R: Fase 1: Metadatos e integridad
E->>E: Calcular SHA-256 del archivo
E->>DC: {type: "file-meta", transferId, name, size, mime, hash}
DC->>R: Metadatos
R->>R: Crear buffer para transferId

Note over E,R: Fase 2: Chunks de 16 KiB con control de flujo
loop Mientras queden chunks
    E->>E: file.slice(offset, offset + 16384)
    E->>DC: {type: "file-chunk-meta", transferId, index, size}
    E->>DC: ArrayBuffer (16 KiB)
    DC->>R: Cabecera + binario
    R->>R: Asociar y acumular chunk
    alt bufferedAmount > 65536
        E->>E: Pausar envío
        DC-->>E: bufferedamountlow
        E->>E: Reanudar envío
    end
end

Note over E,R: Fase 3: Fin, reensamblaje y verificación
E->>DC: {type: "file-end", transferId}
DC->>R: Fin de transferencia
R->>R: Concatenar chunks en Blob
R->>R: Verificar tamaño y SHA-256
alt Hash coincide
    R->>R: Archivo íntegro → habilitar descarga
else Hash no coincide
    R->>R: Error de integridad
end
```

##### 5. Diagrama de Estados de la Conexión WebRTC

Cada `RTCPeerConnection` de la malla recorre esta máquina de estados de forma independiente. `RTCPeerConnection` recorre máquinas de estado formales [8]: señalización (`stable` -&gt; `have-local-offer`/`have-remote-offer` -&gt; `stable`) y conexión (`new` -&gt; `connecting` -&gt; `connected` -&gt; `disconnected`/`failed`/`closed`).

```mermaid
stateDiagram-v2
[*] --> new: RTCPeerConnection creada
new --> connecting: setLocalDescription + setRemoteDescription
connecting --> connected: ICE completa (candidatos válidos)
connecting --> failed: ICE falla (sin ruta)
connected --> disconnected: Pérdida temporal de red
disconnected --> connected: Reconexión ICE exitosa
disconnected --> failed: Timeout de reconexión
connected --> closed: close() invocado
failed --> closed: close() invocado
disconnected --> closed: close() invocado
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
    Flujos SRTP/SCTP activos
end note
```

#### 7.4. Cuadro Comparativo de Selección Tecnológica y Matriz de Decisiones


| Componente                 | Tecnología Seleccionada  | Alternativa Descartada | Motivo Técnico de la Elección                                                                          |
| :-------------------------- | :------------------------ | :---------------------- | :------------------------------------------------------------------------------------------------------ |
| **Plataforma Virtual**     | Contenedores Docker      | Máquinas Virtuales     | Menor consumo de RAM/CPU, arranque rápido y despliegue declarativo con Docker Compose [5]            |
| **Servidor Señalización**  | Node.js + Express + `ws` | Python + FastAPI       | Procesamiento asíncrono no bloqueante en V8 y coincidencia de lenguaje JS cliente-servidor [4]       |
| **Interfaz Cliente**       | Vanilla JS + HTML5       | React / Vue SPA        | Cero herramientas de build, tamaño mínimo de bundle y control directo de elementos `<video>` DOM [4] |
| **Protocolo Señalización** | WebSocket (RFC 6455)     | HTTP Polling / SSE     | Canal full-duplex bidireccional persistente sobre un único socket TCP sin overhead HTTP [15]         |
| **Transporte de Archivos** | RTCDataChannel (SCTP)    | HTTP Upload a Servidor | Chunks de 16 KiB, control de flujo (`bufferedAmount`), SHA-256 y verificación de integridad; comunicación P2P sin subir el archivo al servidor [13] |
| **Topología grupal**       | Mesh P2P (3–4 participantes) | SFU / MCU           | Sin servidor de medios, reutiliza la infraestructura de señalización existente y mantiene el cifrado extremo a extremo; el uplink y la CPU crecen con \(N-1\), aceptable en el laboratorio [4], [17] |
| **Llamada 1 a 1 vs grupal** | Máquina de estados simple para 1 a 1 + `RoomManager` para 3+ | Una sala única para todos los casos | El 1 a 1 conserva un `activePeer` y una sola `RTCPeerConnection`, sin `roomId` visible; la sala y el mesh solo se activan cuando aparece un tercer participante, y el 1 a 1 puede promoverse a grupal [4] |
| **Compartir pantalla**     | `replaceTrack()`          | `addTrack()`           | Sin renegociación SDP, un solo flujo de video y menor ancho de banda; la cámara se restaura al recibir `onended` y se aplica una política de un solo compartidor [8], [19] |

Las decisiones anteriores se validaron contra el código final. La malla se limita a 3–4 participantes porque el uplink y la CPU crecen con \(N-1\); el 1 a 1 conserva la máquina de estados simple y solo crea sala cuando se invita a un tercero; y compartir pantalla usa `replaceTrack` para no renegociar SDP ni duplicar el flujo de video. La transferencia de archivos mantiene el `RTCDataChannel` con chunks de 16 KiB, control de flujo y SHA-256, sin subir el archivo al servidor. Los códecs obligatorios de video y audio considerados en la negociación se documentan en [23] y [24].


#### 7.5. Análisis de Riesgos de Ingeniería y Estrategias de Mitigación

1. **Bloqueo de cámara/micrófono por falta de contexto seguro.** *Diagnóstico:* abrir la interfaz por IP privada (ej. `http://192.168.1.100:3000`) desactiva `navigator.mediaDevices` al no ser HTTPS ni `localhost` [16]. *Mitigación:* usar `http://localhost:3000` y `http://localhost:3001`, o certificados TLS autofirmados para acceso HTTPS.
2. **Desbordamiento de RAM por transferencia descontrolada de archivos.** *Diagnóstico:* enviar 20 MB en un bucle síncrono sin verificar la cola satura la memoria y colapsa la pestaña [13]. *Mitigación:* chunks de 16 KiB y control de flujo con `bufferedAmountLowThreshold` y `onbufferedamountlow` [13].
3. **Fallo de descubrimiento P2P por aislamiento de red Docker.** *Diagnóstico:* el NAT interno de las redes bridge puede impedir descubrir candidatos host válidos desde fuera de la red virtual [6]. *Mitigación:* configurar un servidor STUN público (`stun:stun.l.google.com:19302`) en la `RTCConfiguration` para obtener candidatos srflx [9].
4. **Eco acústico en pruebas en la misma PC.** *Diagnóstico:* dos pestañas en el mismo equipo reproducen el audio de la otra y realimentan el micrófono. *Mitigación:* usar auriculares, mutear un extremo y mantener `echoCancellation`, `noiseSuppression` y `autoGainControl` activos en `getUserMedia`.
5. **Saturación de CPU en mesh con 4+ participantes en la misma PC.** *Diagnóstico:* cada cliente codifica y decodifica \(N-1\) flujos; cuatro participantes en un solo equipo multiplican el consumo y degradan los FPS. *Mitigación:* limitar la malla a 3–4 participantes, bajar resolución/FPS según la cantidad de participantes (`bandwidthProfile`), cerrar las `RTCPeerConnection` de los pares que salen y usar equipos separados para las pruebas.
6. **Invitado recibe stream antes de aceptar.** *Diagnóstico:* si el invitador añadiera pistas al crear la `RTCPeerConnection`, el invitado recibiría video sin consentimiento. *Mitigación:* `CallStateManager` no crea la PC ni añade tracks hasta `call-accept`; el invitado no llama a `getUserMedia` hasta que pulsa **Aceptar**.
7. **IDs duplicados en el mismo nodo.** *Diagnóstico:* dos pestañas con el mismo `userId` rompen el enrutamiento y la presencia. *Mitigación:* `registerUser` rechaza el duplicado local con `duplicate-user-id`; entre nodos se resuelve por nombre lexicográfico y el cliente rechazado debe elegir otro identificador.
8. **Doble enlace entre nodos.** *Diagnóstico:* ambos nodos intentan conectarse y pueden coexistir un enlace entrante y uno saliente hacia el mismo par. *Mitigación:* `peerLinks` es `Map<nodeId, Set<socket>>`, `getPeerSocket` prefiere el enlace saliente y `sessionId`/`seq` descartan snapshots obsoletos. El enlace redundante se deja como respaldo y no se fuerza su cierre.

---

### CAPÍTULO 8. Arquitecturas Avanzadas para Videoconferencia Grupal y Transmisión de Pantalla (BLOQUE H - RETO)

#### 8.1. Evaluación Comparativa de Topologías Multi-usuario: Mesh, SFU y MCU

Escalar WebRTC de llamadas 1-a-1 a salas grupales (4+ participantes) exige elegir una topología de medios [17], [19]:

**1. Mesh (malla P2P full-mesh):** sin servidor de medios [17]; cada participante mantiene una `RTCPeerConnection` directa con cada otro miembro [4]. Para \(N\) participantes: \(C = \frac{N(N-1)}{2}\) conexiones totales (\(C=6\) para \(N=4\)), \(N-1\) flujos de subida por cliente y \(N-1\) de bajada. *Ventajas:* cero infraestructura de medios (solo señalización y STUN/TURN) [17] y cifrado extremo a extremo con latencia P2P mínima [19]. *Limitaciones:* el uplink crece \(O(N-1)\) por usuario y \(O(N^2)\) global [19] (para \(N=4\) en HD a 2 Mbps por flujo, 6 Mbps de subida, inaceptable en conexiones residenciales); cada cliente ejecuta \(N-1\) codificaciones paralelas con degradación de FPS y calentamiento [17]. Viabilidad: salas de 2 a 4 participantes [4].

**2. SFU (Selective Forwarding Unit):** servidor de medios centralizado que recibe cada flujo una única vez y, sin decodificar ni mezclar, reenvía las pistas según los encabezados RTP [17], [19]. Para \(N=4\): 1 flujo de subida por cliente (\(O(1)\)) y \(N-1\) flujos de bajada. *Ventajas:* escabilidad a decenas o cientos de usuarios [17]; soporte de simulcast (el cliente envía capas 720p/360p/180p y el SFU entrega la capa adecuada a cada receptor) [17]; bajo consumo de CPU en el servidor. *Limitación:* requiere desplegar y escalar servidores de medios (mediasoup, Janus, LiveKit) [17], [4].

**3. MCU (Multipoint Control Unit):** centraliza el procesamiento: decodifica todos los flujos, compone una única imagen mixta y recodifica un solo flujo para todos [17], [19]. Para \(N=4\): 1 flujo de subida y 1 flujo mixto de bajada por cliente (\(O(1)\)). *Ventaja:* requisitos mínimos en el cliente, ideal para dispositivos antiguos o ancho de banda muy limitado [17]. *Limitaciones:* consumo masivo de CPU/GPU en servidor por transcodificación en tiempo real y latencia adicional por el ciclo decodificar-componer-recodificar [17].

##### Matriz Comparativa de Arquitecturas Multipartes


| Criterio                        | Malla entre Pares (Mesh P2P)              | SFU (Selective Forwarding Unit)           | MCU (Multipoint Control Unit)               |
| :------------------------------- | :----------------------------------------- | :----------------------------------------- | :------------------------------------------- |
| **Flujos Subida (**\(N=4\)**)** | 3 flujos por cliente (\(O(N-1)\)) [4]   | 1 flujo por cliente (\(O(1)\)) [17]     | 1 flujo por cliente (\(O(1)\)) [17]       |
| **Flujos Bajada (**\(N=4\)**)** | 3 flujos por cliente (\(O(N-1)\)) [4]   | 3 flujos por cliente (\(O(N-1)\)) [17]  | 1 flujo mixto por cliente (\(O(1)\)) [17] |
| **Consumo CPU Cliente**         | Muy Alto (Múltiples codificadores) [17] | Medio (1 codificador + N decodificadores) | Mínimo (1 codificador + 1 decodificador)    |
| **Consumo CPU Servidor**        | Nulo (Solo señalización) [19]           | Bajo (Solo enrutamiento RTP)              | Muy Alto (Decodificación/Mezcla)            |
| **Latencia End-to-End**         | Mínima (Directa P2P) [19]               | Muy Baja (Relay directo RTP) [17]       | Media-Alta (Overhead de transcodificación)  |
| **Infraestructura Requerida**   | Ninguna (Servidor web básico) [19]      | Servidor de Medios (mediasoup/Janus)      | Servidor de Procesamiento Gráfico / GPU     |


#### 8.2. Integración de Servidores de Medios SFU en Entornos Virtualizados Docker

Opciones de servidor SFU: **mediasoup** (biblioteca Node.js/C++ de alto rendimiento y diseño modular), **Janus** (gateway WebRTC multipropósito en C, basado en plugins) y **LiveKit** (plataforma moderna en Go/Rust).

Integración de un SFU como `mediasoup` en el laboratorio:

1. **Servicio dedicado en `docker-compose.yml`:** servicio `sfu_node` corriendo mediasoup dentro de `webrtc_net`.
2. **Mapeo de puertos UDP:** abrir un rango amplio (ej. `40000-49999/udp`) en el host para el tráfico RTP/RTCP y simulcast.
3. **Señalización interna inter-servidor:** la señalización Node.js se comunica con mediasoup por IPC o WebSockets locales, coordinando la creación de `Routers`, `Transports`, `Producers` y `Consumers`.

#### 8.3. Arquitectura de Salas y Enrutamiento de Mensajes Dirigidos en Señalización

Para videollamadas grupales, la señalización evoluciona a un modelo **room-based** [4]:

**Gestión de estado de salas:** el servidor mantiene en memoria una estructura `Map<roomId, Set<clientSocket>>`. Evento `join-room`: registra al cliente y notifica `user-connected` con su ID a los existentes. Evento `leave-room`: remueve al usuario y emite `user-disconnected` para que los pares cierren sus `RTCPeerConnection`.

**Mensajes dirigidos (targeted signaling):** en Mesh cada par mantiene una conexión con cada miembro, por lo que los mensajes **no pueden enviarse en broadcast indiscriminado** [4]. Cada oferta o candidato debe incorporar atributos de enrutamiento:

```json
{
  "type": "offer",
  "sender": "cliente_D",
  "target": "cliente_A",
  "sdp": { ... }
}
```

El servidor inspecciona `"target"` y retransmite puntualmente al WebSocket correspondiente; si el destinatario reside en otro nodo Docker, el servidor origen enruta el mensaje al nodo destino por `webrtc_net` para su entrega final [4].

#### 8.4. Renegociación de Sesión, Conflicto de Colisión ("Glare") y el Patrón Perfect Negotiation

**El problema de la renegociación:** durante una llamada activa cambian las condiciones: encender la cámara, añadir una pista de pantalla o cambiar códec [18]. La API dispara `onnegotiationneeded`, indicando que debe generarse una nueva oferta SDP [8].

**El fenómeno "Glare":** en arquitectura P2P simétrica ambos extremos pueden renegociar a la vez; si A y B envían ofertas simultáneas: (1) ambos invocan `createOffer()` y `setLocalDescription(offer)`; (2) ambos pasan a `have-local-offer` [18]; (3) al llegar la oferta remota, `setRemoteDescription(offer)` en estado `have-local-offer` es una operación inválida que genera error o deadlock de señalización [8].

**La solución: patrón "Perfect Negotiation"** estandarizado por el W3C para resolver el Glare sin carreras de tiempo [8], [18], con tres principios:

- **A. Roles polite/impolite:** al conectar se asigna un rol booleano (ej. quien inició la sala: `polite = false`; quien se unió: `polite = true`) [18]. El par *polite* es deferente: ante colisión descarta su oferta y acepta la remota [8]; el *impolite* es dominante: ignora la oferta entrante y exige que el otro procese la suya [8].
- **B. Rollback:** cuando el par polite detecta colisión (`offerCollision = description.type === "offer" && (!readyForOffer)`), `setRemoteDescription(offer)` ejecuta un **rollback** interno que restaura la conexión de `have-local-offer` a `stable`, descartando la descripción local [18], [8]; luego aplica la oferta remota (`have-remote-offer`), responde con `createAnswer()` y, al volver a `stable`, `onnegotiationneeded` se dispara de nuevo para transmitir su cambio pendiente [8], [18].
- **C. Ignorar ofertas (par impolite):** el impolite marca `ignoreOffer = !polite && offerCollision` [8]; ante colisión retorna sin aplicar `setRemoteDescription` y descarta los candidatos ICE de la oferta ignorada para prevenir errores en el motor ICE [8].

#### 8.5. Captura y Transmisión de Pantalla: `getDisplayMedia()` frente a `getUserMedia()`

La captura de pantalla está estandarizada por la especificación W3C **Screen Capture API** [19] y se invoca con `navigator.mediaDevices.getDisplayMedia(constraints)` [4]. El navegador despliega una interfaz nativa para elegir la superficie a compartir: pantalla completa, ventana de aplicación o pestaña del navegador.

Diferencias estructurales frente a `getUserMedia()` [4]:

- **Origen de la fuente:** `getUserMedia()` accede a dispositivos físicos de hardware (cámara, micrófono) [16]; `getDisplayMedia()` accede a superficies de visualización virtuales generadas por software desde el gestor de ventanas del SO [19].
- **Gesto de usuario obligatorio:** `getDisplayMedia()` **exige User Activation** (ej. clic en un botón); invocarla programáticamente lanza `InvalidStateError` [4].
- **Finalización de la pista:** la pista incluye un control nativo del SO ("Dejar de compartir"); al pulsarlo, la `MediaStreamTrack` dispara `onended` [4], evento que la aplicación debe escuchar para limpiar la UI y restaurar la videollamada.

#### 8.6. Estrategias de Sustitución y Adición de Pistas: `replaceTrack()` frente a `addTrack()`

**Estrategia A: sustitución con `RTCRtpSender.replaceTrack(withTrack)`.** No cambia el número de transceptores ni de pistas acordadas: se obtiene el `RTCRtpSender` de la pista de cámara y se invoca `sender.replaceTrack(screenTrack)`, conmutando la fuente en la capa del emisor RTP de forma transparente [8]. *Ventajas:* **cero renegociación SDP** (sin nueva oferta/respuesta) y ancho de banda constante (un solo flujo de video) [8], [4]. *Inconveniente:* exclusión mutua: la cámara deja de transmitirse en el receptor mientras se comparte pantalla [4].

**Estrategia B: adición con `RTCPeerConnection.addTrack(screenTrack, stream)`.** La pista de pantalla se añade como segunda pista de video independiente, creando un nuevo `RTCRtpTransceiver` y activando inmediatamente `negotiationneeded` [8], [4]. *Ventaja:* transmisión simultánea (picture-in-picture): el receptor muestra cámara y pantalla en dos elementos `<video>` separados [4]. *Inconvenientes:* renegociación SDP obligatoria (nueva oferta/respuesta por señalización [4]), con riesgo de Glare si no se gestiona con Perfect Negotiation [18], y duplicación del ancho de banda de subida de video [4].

##### Cuadro Comparativo de Estrategias para Compartir Pantalla


| Criterio                      | Sustitución con `replaceTrack()`                       | Adición con `addTrack()`                                    |
| :----------------------------- | :------------------------------------------------------ | :----------------------------------------------------------- |
| **Renegociación SDP**         | **No requiere renegociación** (Sin Offer/Answer) [8] | **Requiere renegociación obligatoria** (Offer/Answer) [4] |
| **Visualización Simultánea**  | No (Cámara y Pantalla son mutuamente exclusivas) [4] | Sí (Permite ver Cámara + Pantalla a la vez) [4]           |
| **Consumo de Ancho de Banda** | Sostenido (1 solo flujo de video) [4]                | Duplicado (2 flujos simultáneos) [4]                      |
| **Riesgo de Glare**           | Nulo                                                   | Alto (si coincide con otra renegociación) [18]            |
| **Complejidad de Código**     | Muy Baja                                               | Media-Alta (Exige gestionar renegociación)                  |


---

## PARTE II. SÍNTESIS DE RESPUESTAS POR BLOQUE

### Bloque A. Contenedores, máquinas virtuales y redes

- **¿Qué diferencia hay entre virtualización completa (máquinas virtuales) y contenedores?**  
La virtualización completa virtualiza hardware mediante un hipervisor con un SO huésped completo por MV: aislamiento fuerte, pero alto consumo de RAM/disco (GB) y arranque lento [1]. Los contenedores virtualizan a nivel de SO compartiendo el kernel: arranque casi instantáneo, consumo mínimo (MB) y alta portabilidad [3].
- **¿Qué plataforma eligieron y por qué? ¿Qué ganan y qué pierden frente a la otra?**  
Se eligió **Docker**: se gana rapidez de despliegue, eficiencia de memoria y reproducibilidad declarativa con Compose [4]; se pierde el aislamiento de kernel independiente de las MVs [5].
- **¿Cómo se comunican dos nodos en una red virtual y cómo se encuentran por nombre?**  
Mediante una red privada (driver bridge) aislada; el DNS embebido de Docker resuelve los nombres de servicio a sus IPs internas dinámicas declaradas en Compose [6].
- **¿Qué diferencia hay entre una imagen y un contenedor? ¿Qué hace cada instrucción de un Dockerfile?**  
Una imagen es una plantilla de solo lectura por capas; un contenedor es su instancia ejecutable con capa de lectura/escritura [5]. `FROM` define la base, `WORKDIR` fija el directorio, `COPY` añade archivos, `RUN` ejecuta comandos de build, `EXPOSE` documenta puertos y `CMD` define el proceso principal [4].
- **¿Qué tipos de red ofrece Docker? ¿Cuál conviene aquí y por qué?**  
`bridge` (red aislada en un host), `host` (comparte la interfaz del anfitrión), `overlay` (multi-host) y `none` (sin red) [6]. Conviene `bridge` porque aísla la comunicación de los dos nodos en un entorno controlado del mismo host [6].
- **¿Cómo se encuentran dos contenedores por nombre? ¿Qué papel cumple el DNS interno?**  
Se solicita el nombre del servicio (ej. `http://nodo_beta:3000`); el DNS interno (IP `127.0.0.11`) intercepta la consulta y devuelve la IP asignada al contenedor [6].
- **¿Qué diferencia hay entre exponer y publicar un puerto?**  
`EXPOSE` es una declaración documental del Dockerfile sin acceso externo [7]; `PUBLISH` (`-p` / `ports`) crea reglas de redirección en el host, haciéndolo accesible desde fuera [7].
- **¿Qué resuelve Docker Compose y cómo se declaran servicios, redes, variables y volúmenes?**  
Resuelve la orquestación declarativa de aplicaciones multicontenedor con un único comando [4]; se declaran en `docker-compose.yml` bajo `services`, `networks`, `environment` y `volumes` [4].

### Bloque B. Comunicación en tiempo real

- **¿Qué es WebRTC y qué problema resuelve? ¿Qué organismos lo especifican?**  
Framework de comunicación P2P de audio, video y datos entre navegadores sin plugins [8]; lo especifican el W3C (APIs JavaScript) y el IETF (protocolos) [8].
- **¿Por qué se necesita un servidor de señalización si la comunicación es entre pares?**  
Porque los pares desconocen mutuamente IP, firewalls y códecs antes de conectar [9]. Por él viajan SDP (ofertas/respuestas), candidatos ICE y mensajes de control de sesión [9].
- **¿Qué son SDP, oferta y respuesta? ¿Cómo se establece una sesión?**  
SDP es el formato que describe códecs y capacidades del par [8]. A crea la oferta (`createOffer`), la fija localmente (`setLocalDescription`) y la envía; B la fija como remota (`setRemoteDescription`), crea la respuesta (`createAnswer`), la fija localmente y la envía; A la fija como remota [11].
- **¿Qué son ICE, STUN y TURN? ¿En qué escenarios se necesita cada uno?**  
ICE coordina el descubrimiento de rutas [9]. STUN se usa en NATs sencillos para descubrir IP/puerto públicos [9]; TURN en NATs simétricos o firewalls restrictivos, retransmitiendo el tráfico cifrado vía servidor intermedio [9].
- **¿Qué es NAT y por qué complica la conexión directa?**  
NAT mapea múltiples IP privadas a una IP pública [9]; oculta las IP reales y bloquea conexiones entrantes no solicitadas, impidiendo la conexión directa sin mapeo previo [9].

### Bloque C. Canal de señalización

- **¿Qué es WebSocket y en qué se diferencia de HTTP con peticiones periódicas?**  
Protocolo (RFC 6455) full-duplex y persistente sobre TCP [14]; elimina el overhead de peticiones/respuestas continuas y permite al servidor enviar datos al cliente instantáneamente [15].
- **¿Qué alternativas existen para la señalización? Comparen al menos dos.**  
SSE: flujo unidireccional servidor-cliente sobre HTTP; requiere HTTP POST separado para el tráfico ascendente [15]. MQTT: pub/sub muy liviano, ideal para IoT, pero requiere brokers y proxies en el navegador [15].
- **¿Qué formato tendrán sus mensajes de señalización?**  
JSON estructurado con `type` ("offer", "answer", "candidate"), `sender`, `target` y `payload` (objeto SDP o candidato ICE) [10].

### Bloque D. Medios: audio y video

- **¿Cómo accede un navegador a la cámara y al micrófono? ¿Qué permisos y restricciones aplican?**  
Vía `navigator.mediaDevices.getUserMedia(constraints)` [16]; exige contexto seguro (HTTPS, localhost o `file://`) y consentimiento explícito del usuario [16].
- **¿Por qué un contenedor no accede a la cámara del anfitrión? ¿Qué cambia en una MV? ¿Dónde ocurre la captura?**  
El contenedor está aislado del hardware del host [4]; una MV requeriría passthrough de USB si el navegador estuviera dentro de ella [4]. En nuestra arquitectura, la captura ocurre en el navegador del usuario en el host físico [10].
- **¿Qué es un códec? ¿Qué códecs negocian los navegadores? Comparen al menos tres.**  
Un códec comprime/descomprime medios en tiempo real [4]. VP8 (mandatorio, RFC 7742): balanceado y libre de royalties [12]; H.264 (mandatorio): aceleración por hardware pero con patentes [12]; Opus (mandatorio, RFC 7874): audio adaptable, eficiente y abierto [12].
- **¿Qué ancho de banda requiere una videollamada a 480p y a 720p?**  
480p (30 FPS): 500 kbps-1 Mbps de video más 30-50 kbps de audio [4]. 720p (30 FPS): 1.5-2.5 Mbps de video más 50-64 kbps de audio Opus [4].

### Bloque E. Transferencia de archivos y texto

- **¿Qué es un RTCDataChannel? ¿Qué diferencia hay entre un canal confiable y uno no confiable?**  
Interfaz WebRTC para datos binarios/texto entre pares vía SCTP sobre DTLS/UDP [13]. El confiable (`ordered: true`) garantiza entrega ordenada y sin pérdidas con retransmisiones (estilo TCP); el no confiable limita retransmisiones o tiempo de vida favoreciendo la latencia (estilo UDP) [13].
- **¿Por qué un archivo grande se debe fragmentar? ¿Cómo se controla el búfer?**  
Porque supera el `maxMessageSize` de SCTP y agota la memoria del navegador [8]; se controla monitoreando `bufferedAmount` y pausando hasta el evento `bufferedamountlow` al caer bajo `bufferedAmountLowThreshold` [13].
- **¿Qué alternativa existe enviando el archivo por HTTP vía servidor?**  
Subir por HTTP POST y que el otro cliente descargue [4]. Ventaja: persistencia en el servidor sin simultaneidad de participantes [4]. Desventaja: latencia, sobrecarga de ancho de banda y costo de almacenamiento frente a la P2P cifrada [13].
- **¿Cómo verifica el receptor que el archivo llegó completo e íntegro?**  
Compara el total de bytes recibidos con el tamaño esperado y calcula un hash SHA-256 del `Blob` reensamblado, comparándolo con el checksum enviado en los metadatos iniciales [4].

### Bloque F. Interfaz y servidor

- **¿Qué lenguaje y framework usarán para el servidor? Justifiquen.**  
Node.js + Express + `ws`, por el rendimiento asíncrono del motor V8, la baja latencia en I/O intensivo de señalización y la homogeneidad de lenguaje con el cliente [4].
- **¿La interfaz será HTML y JavaScript puro o usará un framework? Justifiquen.**  
HTML5 + JavaScript vanilla, para evitar el overhead de frameworks SPA, prescindir de transpiladores y controlar directamente los DOM y las APIs WebRTC [4].
- **Bosquejen la interfaz: zona de video, chat, botón de llamada y archivos.**  
Grid de video (`<video>` local y remoto con botones Mute/Cam/Call/Hangup), barra lateral de chat con historial y estado de conexión, y panel de archivos con selector, barra `<progress>` e indicadores SHA-256 [4]. [Prototipo en Figma](https://www.figma.com/proto/orIeqD5DjMlehCby3SLezR/WebRTC?node-id=5-725&t=0JU9j7xVnPBt6FJm-1)

### Bloque G. Arquitectura propuesta

- **Diagrama UML de componentes.**  
Separa el servidor (`SignalingServer`, `RoomManager`) del cliente (`MediaManager`, `PeerConnectionManager`, `SignalingClient`, `DataChannelManager`, `FileTransferManager`), describiendo interfaces y dependencias WebSocket/WebRTC [4].
- **Diagrama UML de despliegue.**  
Dos contenedores (`nodo_alfa`, `nodo_beta`) en la red bridge `webrtc_net`, publicando `3001:3000` y `3002:3000` hacia los navegadores del anfitrión, con canales P2P por UDP [4].
- **Diagramas UML de funcionamiento.**  
Secuencia 1: Offer/Answer/Trickle ICE vía WebSocket [8]; Secuencia 2: chunking de 16 KB con control de flujo `bufferedAmount` [13]; Estados: transiciones de `signalingState` y `connectionState` [8].
- **Tabla de tecnologías elegidas, alternativa descartada y motivo.**  
Node.js (vs. Python, afinidad JS), Vanilla JS (vs. React, simplicidad), WebSocket (vs. SSE, bidireccionalidad), Docker (vs. MVs, ligereza) y RTCDataChannel (vs. HTTP, P2P directa) [4].
- **Riesgos identificados y mitigación.**  
Bloqueo por Secure Contexts (HTTPS/localhost), desbordamiento de búfer en transferencia (`bufferedAmountLowThreshold`) y colisión de puertos en Docker (mapeo único) [4].

### Bloque H. Preguntas a investigar para el RETO

- **¿Qué diferencias hay entre malla, SFU y MCU? ¿Cuántas conexiones y flujos de subida con 4 participantes?**  
Malla: 6 conexiones P2P totales y 3 flujos de subida por cliente (\(O(N-1)\) por usuario, \(O(N^2)\) global); sin servidor de medios pero satura CPU y uplink del cliente. SFU: 4 conexiones cliente-SFU, 1 flujo de subida por cliente y 3 de bajada reenviados (\(O(1)\) subida); escala eficientemente con baja CPU de servidor. MCU: 4 conexiones cliente-MCU, 1 flujo de subida y 1 flujo mixto de bajada (\(O(1)\)), a costa de alto cómputo en servidor por transcodificación [17], [19].
- **¿Cómo diseñarán las salas y los mensajes dirigidos?**  
Mapa en memoria (`roomsMap`) en el servidor; los mensajes incluyen `sender` y `target`, permitiendo el enrutamiento puntual de ofertas, respuestas y candidatos entre pares de la malla [4].
- **¿Qué es la renegociación y el "glare"? ¿Cómo lo resuelve "perfect negotiation"?**  
La renegociación actualiza parámetros SDP al añadir/quitar pistas [8]; el Glare es la colisión de ofertas simultáneas [18]. Perfect Negotiation asigna roles: el par Polite ejerce rollback de su oferta y acepta la remota; el Impolite ignora la oferta colisionada [8].
- **¿Cómo funciona `getDisplayMedia()`, qué restricciones tiene y en qué se diferencia de `getUserMedia()`?**  
Captura superficies de pantalla del SO [19]; exige gesto de usuario y contexto seguro [19], y captura superficies de software en lugar de hardware físico (cámara/micrófono) [19].
- **¿Cuándo conviene `replaceTrack()` y cuándo `addTrack()` para compartir pantalla?**  
`replaceTrack()` para conmutar cámara por pantalla sin renegociar SDP ni variar el ancho de banda [8]; `addTrack()` para transmitir cámara y pantalla a la vez (PIP), asumiendo renegociación y doble ancho de banda [4].

---

## REFERENCIAS BIBLIOGRÁFICAS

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