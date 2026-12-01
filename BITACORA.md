
# Bitácora de Desarrollo

---

### Entrada 1: 19 de noviembre de 2026

* **Tiempo estimado:** 3.5 horas
* **Actividades realizadas:**
  * Lectura de la guía del laboratorio (`Laboratorio_Mensajero_WebRTC_UTP.docx`) para identificar los requerimientos y entregables de la investigación.
  * Búsqueda de documentación técnica en fuentes oficiales como W3C, IETF, MDN, Docker Docs y RFCs.
  * Recopilación de aproximadamente 30 fuentes iniciales para construir la base teórica del informe.
  * Organización de las fuentes según los temas y bloques de investigación.

* **Uso de herramientas de IA:** Apoyo en la búsqueda, clasificación y organización inicial de documentación técnica.

---

### Entrada 2: 20 de noviembre de 2026

* **Tiempo estimado:** 5.0 horas
* **Actividades realizadas:**
  * Creación del borrador del informe de investigación en formato Markdown (`.md`).
  * Desarrollo de los fundamentos teóricos del **Bloque A**, relacionados con virtualización completa y contenerización, diferencias entre `EXPOSE` y `PUBLISH`, y resolución DNS en Docker Compose.
  * Redacción del **Bloque B**, abordando los fundamentos de WebRTC, SDP, el intercambio Offer/Answer y los mecanismos ICE, STUN y TURN.
  * Desarrollo del **Bloque C**, centrado en el canal de señalización mediante WebSocket, el handshake `101 Switching Protocols` y la estructura de los mensajes intercambiados en JSON.
  * Inicio del **Bloque D**, sobre captura multimedia mediante `getUserMedia`, contextos seguros (`HTTPS`/`localhost`) y códecs de audio y video.

* **Problemas y soluciones:**
  * Fue necesario profundizar en el funcionamiento de la negociación SDP, los mecanismos ICE y las diferencias entre WebSocket, HTTP Polling y Server-Sent Events (SSE).
  * Se consultaron las especificaciones RFC y la documentación técnica recopilada para aclarar estos conceptos y justificar las decisiones tecnológicas.

* **Uso de herramientas de IA:** **NotebookLM** para consultar las fuentes recopiladas, contrastar información técnica y apoyar la redacción de los Bloques A, B, C y D.

---

### Entrada 3: 21 de noviembre de 2026

* **Tiempo estimado:** 11.0 horas

* **Actividades realizadas:**

  * **Mañana:**
    * Finalización del **Bloque D**, incluyendo las restricciones de seguridad para el acceso a la cámara y al micrófono desde el navegador y el análisis de la captura multimedia en aplicaciones desplegadas con Docker.
    * Desarrollo del **Bloque E**, dedicado a `RTCDataChannel`, su arquitectura SCTP/DTLS/UDP y la transferencia de archivos mediante fragmentación en *chunks* de 16 KB.
    * Documentación del control de flujo mediante `bufferedAmount` y `onbufferedamountlow`, así como de la verificación de integridad mediante SHA-256.
    * Consolidación de los Bloques A a E como primera parte del marco teórico.

  * **Tarde:**
    * Desarrollo del **Bloque F**, correspondiente al stack tecnológico propuesto.
    * Elaboración del **Bloque G**, incluyendo el modelado UML, la matriz de decisiones tecnológicas y el análisis de riesgos.
    * Desarrollo del **Bloque H**, sobre arquitecturas Mesh, SFU y MCU, el patrón *Perfect Negotiation* y la API `getDisplayMedia`.

  * **Noche:**
    * Revisión general y síntesis del borrador Markdown para ajustarlo a los límites y requisitos de la guía del laboratorio.
    * Inicio del prototipado de la interfaz de usuario (UI/UX) mediante Figma, definiendo las zonas de videollamada, chat y transferencia de archivos.
    * Organización de la estructura del proyecto y creación de las carpetas `docs/` y `docs/uml`.
    * Conversión del documento Markdown a LaTeX y compilación del informe final en PDF (`Informe_Investigacion_WebRTC.pdf`).
    * Publicación de los entregables mediante *commit* y *push* a la rama principal del repositorio Git.

* **Problemas y soluciones:**
  * Durante la conversión a LaTeX surgieron algunos ajustes de formato, especialmente en tablas y diagramas.
  * Se realizaron correcciones directamente en el código fuente y ajustes de presentación hasta obtener una versión compilada y legible del documento.

* **Uso de herramientas de IA:**
  * **NotebookLM:** apoyo en la investigación, consulta de fuentes y organización de los fundamentos teóricos de los Bloques A a H.
  * **Agente Vibe:** apoyo en la síntesis y edición del borrador Markdown.
  * **Figma AI:** asistencia en la generación inicial del prototipo de interfaz.

---

### Entrada 4: 22 de noviembre de 2026

* **Tiempo estimado:** 4.0 horas

* **Actividades realizadas:**
  * **Configuración del entorno:**
    * Instalación y configuración de WSL2 como entorno para ejecutar Docker Desktop, habilitando su integración con Ubuntu.
    * Instalación de Docker Desktop y verificación de su funcionamiento mediante `docker run hello-world`.
    * Configuración de Node.js en Ubuntu (WSL) mediante NVM, instalando la versión 24.22.3.
    * Configuración de Git con autenticación SSH para trabajar con GitHub.
    * Creación del archivo `.gitattributes` para normalizar los finales de línea (LF/CRLF) entre Windows y Linux.

  * **Desarrollo de la Fase 2 (Infraestructura inicial):**
    * Revisión del informe de investigación para aplicar la arquitectura definida: dos nodos independientes (`nodo-a` y `nodo-b`) comunicados mediante WebSockets.
    * Creación de `package.json` e instalación de la dependencia `ws`.
    * Implementación de `server.js` con un servidor WebSocket en el puerto 3000, encargado de recibir mensajes y mostrarlos en los logs.
    * Configuración del `Dockerfile` utilizando `node:18-alpine`.
    * Elaboración de `docker-compose.yml` con los servicios `nodo-a` y `nodo-b`, utilizando la red predeterminada de Docker Compose y sus respectivos mapeos de puertos (`3000:3000` y `3001:3000`).
    * Configuración de variables de entorno para identificar cada nodo en los registros.
    * Creación del `README.md` con instrucciones para ejecutar y probar los servicios.
    * Construcción y ejecución de ambos contenedores mediante `docker compose up --build`, verificando que los dos servidores WebSocket iniciaran correctamente.

* **Problemas y soluciones:**
  * **Finales de línea (LF/CRLF):** Se solucionó mediante la creación de `.gitattributes`, estableciendo LF como formato normalizado.
  * **Autenticación de Git:** Se reemplazó la conexión HTTPS por SSH y se configuraron las claves correspondientes desde WSL.
  * **Ejecución de Node.js en WSL:** Se utilizó NVM para instalar y gestionar Node.js directamente desde Ubuntu.
  * **Pruebas de WebSocket:** Al intentar utilizar `wscat`, se identificó que no estaba instalado en el entorno. Se dejó pendiente su instalación para realizar las pruebas de conexión y recepción de mensajes.

* **Uso de herramientas de IA:**
  * **OpenCode:** Apoyo en la revisión de la arquitectura y en la implementación de los archivos iniciales de la Fase 2, incluyendo el servidor WebSocket y la configuración de Docker.

  ### Entrada 5: 25 de noviembre de 2026

* **Tiempo estimado:** 4.5 horas

* **Actividades realizadas:**
  * **Desarrollo de la interfaz de usuario (UI/UX):**
    * Implementación de la estructura HTML básica en `index.html`, basada en el prototipo de Figma.
    * Creación de `styles.css` para definir el estilo visual de la aplicación, cercano al prototipo generado en Figma.
    * Ajustes en la paleta de colores, tipografía, componentes y distribución general de la interfaz.
    * Comunicación entre clientes de un mismo nodo mediante WebSocket, permitiendo el envío y recepción de mensajes de chat.

  * **Pruebas de comunicación:**
    * Verificación de la conexión WebSocket entre clientes del mismo nodo, asegurando que los mensajes se transmiten correctamente.
    * Comprobación del envío, recepción y difusión de mensajes en formato JSON.
    * Revisión de los registros del servidor mediante Docker Compose para comprobar el funcionamiento de las conexiones y el intercambio de mensajes.
    
  * **Problemas y soluciones:**
    * Se modificó 'docker-compose.yml' para cargar correctamente los archivos estáticos de la interfaz de usuario, asegurando que `index.html` y `styles.css` se sirven desde el contenedor y por lo tanto se actualizan correctamente al realizar cambios en el código fuente.
    * Adaptación de la configuración del servidor para integrar Express y WebSocket en un mismo puerto, permitiendo servir los archivos estáticos de la interfaz y gestionar las conexiones en tiempo real desde el mismo nodo.

  * **Uso de herramientas de IA:**
    * **OpenCode:** Asistencia en la implementación de la interfaz de usuario y corrección de estilos CSS para obtener un diseño más fiel al prototipo de Figma.

### Entrada 6: 26 de noviembre de 2026

* **Tiempo estimado:** 5.0 horas

* **Actividades realizadas:**
  * **Comunicación entre nodos:**
    * Implementación de la comunicación entre clientes conectados a nodos diferentes, permitiendo el intercambio de mensajes entre ambos.
    * Ajuste de la lógica de señalización para identificar y enrutar los mensajes hacia el cliente destinatario correspondiente.
    * Implementación de la comunicación dirigida entre dos participantes específicos, evitando la difusión de mensajes a clientes que no forman parte de la conversación.

  * **Ajustes de interfaz:**
    * Modificación de la interfaz del chat para mostrar únicamente los mensajes correspondientes a la conversación entre los dos participantes.
    * Ajuste de la visualización de los mensajes enviados y recibidos para diferenciar correctamente a cada participante.
    * Corrección de la lógica de actualización de la interfaz para reflejar los mensajes intercambiados entre clientes.

* **Uso de herramientas de IA:**
  * **OpenCode:** Apoyo en la implementación de la comunicación entre nodos, el enrutamiento de mensajes hacia destinatarios específicos y los ajustes de la interfaz del chat.

  ### Entrada 7: 27 de noviembre de 2026

* **Tiempo estimado:** 5.0 horas

* **Actividades realizadas:**

  * **Persistencia de conversaciones:**
    * Implementación de un mecanismo de persistencia de chats mediante almacenamiento local en `localhost`, permitiendo conservar el historial de mensajes intercambiados entre los participantes.
    * Ajuste de la lógica de almacenamiento y recuperación de conversaciones para mantener los mensajes disponibles al actualizar o volver a cargar la aplicación.
    * Integración de la persistencia con el módulo de chat, asegurando que los mensajes enviados y recibidos se reflejen correctamente en el historial de cada conversación.

  * **Refactorización del servidor:**
    * Reorganización de la estructura y lógica de `server.js` para mantener una separación más clara de responsabilidades entre los componentes de la aplicación.
    * Ajuste de la implementación del servidor para alinearla con la arquitectura y distribución de componentes definida en el proyecto.
    * Revisión de la integración entre el servidor, el mecanismo de señalización y los componentes encargados de gestionar la comunicación entre los clientes.
    * Adaptación del flujo de intercambio de mensajes para mantener la coherencia con la arquitectura de comunicación planteada en el informe de investigación.

  * **Pruebas y ajustes:**
    * Verificación del funcionamiento de la persistencia de conversaciones y la recuperación del historial de mensajes.
    * Comprobación de la integración entre los componentes después de la reorganización del servidor.
    * Revisión del comportamiento general del chat para identificar posibles inconsistencias derivadas de los cambios realizados.

* **Uso de herramientas de IA:**
  * **OpenCode:** Apoyo en la refactorización del servidor, reorganización de la lógica de comunicación e implementación de la persistencia de conversaciones.
  * **GitHub Copilot:** Asistencia en la edición del código, ajustes de implementación y revisión de la integración entre los componentes del proyecto.

### Entrada 8: 28 de noviembre de 2026

* **Tiempo estimado:** 9.0 horas

* **Actividades realizadas:**
  * **Implementación de Video Local:**
    * Integración de la funcionalidad de captura de video local mediante la API `getUserMedia`, permitiendo a los usuarios transmitir su video en tiempo real.
    * Configuración de los permisos necesarios para acceder a la cámara y al micrófono, asegurando que la aplicación cumpla con las restricciones de seguridad del navegador.

  * **Pruebas de transmisión de video:**
    * Verificación del correcto funcionamiento de la captura de video local, asegurando que el flujo de video se muestre en la interfaz de usuario.

  * **Implementación de la comunicación de video entre nodos:**
    * Desarrollo de la lógica para permitir la transmisión de video entre clientes conectados a diferentes nodos, utilizando WebRTC y el canal de señalización previamente implementado.
    * Configuración de los flujos de video para que se muestren correctamente en la interfaz del chat, permitiendo a los usuarios ver el video del otro participante.

  * **Pruebas de comunicación de video:**
    * Realización de pruebas para verificar la transmisión de video entre nodos, asegurando que los flujos de video se establezcan correctamente y se muestren en la interfaz del chat.

  * **Implementación de certificados SSL:**
    * Configuración de certificados SSL para habilitar la comunicación segura mediante HTTPS, cumpliendo con los requisitos de seguridad del navegador para la transmisión de video.
  
  * ***Problemas y soluciones:**
    * No existía un mecanismo que asegurara la unicidad de los clientes en la comunicación de video, lo que generaba conflictos al intentar establecer la conexión entre nodos. Se implementó un sistema de identificación único para cada cliente, garantizando que los flujos de video se enruten correctamente hacia el destinatario correspondiente.
    * No se podía verificar la transmisión de audio debido a que ambas pestañas del navegador estaban en el mismo equipo, lo que impedía escuchar el audio del otro participante. Se implementó entonces el certificado SSL para permitir la comunicación segura y habilitar la transmisión de audio entre nodos.
  * **Problemas con el navegador Chrome:**
    * El segundo equipo de pruebas, incluso con el certificado SSL, no permitía acceder a la cámara y al micrófono desde el navegador. Se identificó que el navegador Chrome bloqueaba el acceso incluso tras aceptar los permisos. Se solucionó utilizando el navegador Firefox, que permitió acceder a la cámara y al micrófono correctamente, habilitando la transmisión de audio y video entre nodos.

  * **Uso de herramientas de IA:**
    * **GitHub Copilot:** Asistencia en la implementación de la captura de video local y en la configuración de permisos para acceder a la cámara y al micrófono.

### Entrada 9: 29 de noviembre de 2026

* **Tiempo estimado: 7 horas**

* **Actividades realizadas:**

* **Implementación de transferencia de archivos mediante WebRTC:**

  * Desarrollo de la funcionalidad de transferencia de archivos P2P utilizando el canal RTCDataChannel previamente implementado para el chat.

  * Implementación de la fragmentación de archivos en bloques (chunks) de 16 KB (16384 bytes), permitiendo transmitir archivos binarios sin necesidad de convertirlos a cadenas JSON.

  * Integración de un mecanismo de control de flujo mediante `bufferedAmount` y el evento `bufferedamountlow`, evitando saturar el canal de comunicación durante el envío de archivos.

  * Implementación del cálculo y verificación de integridad mediante SHA-256, tanto en el emisor como en el receptor, para comprobar que los archivos recibidos coincidan con los originales.

  * Desarrollo de la lógica de reensamblaje de los fragmentos recibidos y generación del archivo final mediante Blob, habilitando su descarga una vez verificada su integridad.

* **Mejoras en la interfaz de transferencia de archivos:**

  * Integración de un botón de adjuntar archivos (📎) directamente en la barra de entrada del chat.

  * Ajuste del comportamiento del botón de envío para permitir enviar archivos sin necesidad de escribir un mensaje de texto, manteniendo también la posibilidad de enviar ambos al mismo tiempo.

* **Historial y persistencia de transferencias:**

  * Integración de las transferencias de archivos en el historial de las conversaciones, diferenciando los archivos enviados de los recibidos.

  * Integración de estos registros con el mecanismo de persistencia existente mediante localStorage, permitiendo conservar el historial de transferencias incluso después de recargar la aplicación.

  * Se conservan únicamente sus metadatos, por lo que los registros permanecen disponibles aunque los archivos ya no puedan descargarse después de recargar la página.

* **Límite de tamaño y transferencias multicast:**

  * Implementación de un límite máximo de 50 MB por archivo, tanto en el emisor como en el receptor, para evitar transferencias que puedan comprometer el rendimiento de la aplicación.

  * Ampliación de la funcionalidad de envío para permitir transferir archivos a varios destinatarios seleccionados mediante el mecanismo de multicast del chat.

  * Implementación del envío independiente por cada destinatario, utilizando un identificador de transferencia diferente para cada archivo y cada conexión P2P.

* **Pruebas y ajustes:**

  * Verificación del envío y recepción de archivos entre dos clientes conectados mediante RTCDataChannel.

  * Comprobación de la integridad de los archivos recibidos.

  * Pruebas con diferentes tamaños de archivos para verificar el funcionamiento del control de flujo y el límite máximo establecido.

  * Verificación de la persistencia de los mensajes de transferencia en el historial después de recargar la aplicación.

  * Comprobación del envío de archivos a varios destinatarios.

  * Revisión del funcionamiento general del chat, el multicast de mensajes de texto y la videollamada después de integrar las nuevas funcionalidades.

* **Problemas y soluciones:**

  *  La transferencia de archivos inicialmente se gestionaba desde una sección independiente de la interfaz, por lo que se modificó la distribución del chat para integrar la selección de archivos directamente en la barra de entrada mediante un botón de adjuntar.

    Debido a que los archivos binarios no pueden almacenarse de manera adecuada en localStorage, se optó por persistir únicamente los metadatos de las transferencias, manteniendo el historial sin almacenar el contenido de los archivos.

    Se estableció un límite de 50 MB por archivo para controlar el consumo de memoria durante las operaciones de lectura, fragmentación y reensamblaje.

* Uso de herramientas de IA:

    GitHub Copilot: Apoyo en la implementación de la transferencia P2P de archivos mediante RTCDataChannel, integración del control de flujo y verificación de integridad SHA-256, así como en los ajustes de interfaz, persistencia del historial y envío multicast de archivos.

### Entrada 10: 30 de noviembre de 2026
* **Tiempo estimado:** 12 horas

* **Actividades realizadas:**
  * **Implementación de compartir pantalla mediante `getDisplayMedia`:**
    * Integración de la funcionalidad de compartir pantalla en la aplicación, permitiendo a los usuarios transmitir su pantalla en tiempo real.
    * Configuración de los permisos necesarios para acceder a la pantalla, asegurando que la aplicación cumpla con las restricciones de seguridad del navegador.
    * Implementación de la lógica para iniciar y detener la transmisión de pantalla, así como para mostrar el flujo de video compartido en la interfaz del chat.
    *Lógica para manejar dos clientes que intentan compartir al mismo tiempo (avisando al segundo que la pantalla ya está siendo compartida y no puede iniciar su transmisión hasta que el primero la detenga).

  * **Implementación de videollamada grupal mediante arquitectura Mesh:**
    * Desarrollo de la funcionalidad de videollamada grupal, permitiendo a varios usuarios conectados a diferentes nodos participar en una misma llamada.
    * Implementación de la lógica para gestionar múltiples conexiones P2P entre los participantes, utilizando la arquitectura Mesh definida en el informe de investigación.
    * Ajuste de la interfaz para mostrar los flujos de video de todos los participantes en la videollamada, permitiendo a los usuarios ver y escuchar a todos los demás.

  * **Correcciones al informe de investigación:**
    * Actualización de fuentes y referencias bibliográficas para incluir documentación válida y de calidad sobre WebRTC, `getDisplayMedia`, RTCDataChannel y arquitecturas de videollamada.
    * Inclusión de diagramas y descripciones adicionales para explicar la arquitectura Mesh y el flujo de señalización entre los participantes.

  * **Documentación de la implementación:**
    * Elaboración de la documentación técnica para describir la implementación de la funcionalidad de compartir pantalla y videollamada grupal, incluyendo detalles sobre la arquitectura, el flujo de señalización y la gestión de conexiones P2P.
    * Actualización del README.md del proyecto para reflejar los cambios realizados y proporcionar instrucciones claras sobre cómo utilizar las nuevas funcionalidades.

  * **Pruebas y ajustes:**
    * Verificación del funcionamiento de la transmisión de pantalla entre dos clientes, asegurando que el flujo de video se muestre correctamente en la interfaz del chat.
    * Comprobación de la videollamada grupal con varios participantes, asegurando que los flujos de video se establezcan correctamente y se muestren en la interfaz del chat.
    * Ajustes en la lógica de gestión de conexiones P2P para optimizar el rendimiento y la estabilidad de la videollamada grupal.
    * Limitación de resolución de video en la videollamada grupal para mejorar el rendimiento y reducir el consumo de ancho de banda, especialmente en conexiones con limitaciones de velocidad.

  * **Problemas y soluciones:**
    * Durante las pruebas de videollamada grupal, se identificó que la transmisión de video a varios participantes generaba un alto consumo de ancho de banda y afectaba el rendimiento de la aplicación. Se implementó un mecanismo para limitar la resolución de video en la videollamada grupal, mejorando el rendimiento y reduciendo el consumo de ancho de banda en conexiones con limitaciones de velocidad.
    * Se realizaron ajustes para asegurar que el área de video compartido se mostrara correctamente en la interfaz del chat, evitando superposiciones y garantizando una visualización clara de todos los flujos de video.

  * **Uso de herramientas de IA:**
    * **GitHub Copilot:** Asistencia en la implementación de la funcionalidad de compartir pantalla mediante `getDisplayMedia`, así como en la gestión de videollamadas grupales y la optimización del rendimiento de la aplicación.

