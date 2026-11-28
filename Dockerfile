FROM node:18-alpine

WORKDIR /app

# Se copian primero los manifiestos para aprovechar la caché de capas de Docker.
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY server ./server
COPY public ./public

# Puerto interno del servidor HTTP/WebSocket (documental; se publica con Compose).
EXPOSE 3000
VOLUME ["/app/certs"]

CMD ["node", "server/server.js"]
