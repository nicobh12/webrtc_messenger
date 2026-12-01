'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { WebSocket } = require('ws');
const rooms = require('./rooms');

const {
  NODE_NAME,
  SESSION_ID,
  MAX_USER_ID_LENGTH,
  localUsers,
  remoteUsers,
  createRoom,
  joinRoom,
  leaveRoom,
  getRoom,
  destroyRoom,
  roomParticipants,
  peerLinks,
  outboundPeers,
  remotePresence,
  clientSockets,
  normalizeUserId,
  truncate,
  directory,
  log,
  sendJson,
  broadcastPresence,
  sendToLocalUser,
  sendHello,
  registerUser,
  rejectLocalUser,
  unregisterUser,
  presencePayload,
} = rooms;
const PORT = Number(process.env.PORT) || 3000;
const PEER_PATH = '/peer';
const MAX_CHAT_LENGTH = 2000;
const MAX_MESSAGE_ID_LENGTH = 100;
const MAX_CALL_REASON_LENGTH = 100;
const ACK_TIMEOUT_MS = Number(process.env.ACK_TIMEOUT_MS) || 5000;
const RECONNECT_MIN_MS = Number(process.env.RECONNECT_MIN_MS) || 500;
const RECONNECT_MAX_MS = Number(process.env.RECONNECT_MAX_MS) || 8000;
const DEDUPE_TTL_MS = 60 * 1000;
const tlsKeyPath = path.resolve(
  process.env.TLS_KEY || path.join(__dirname, '..', 'certs', 'server.key')
);
const tlsCertPath = path.resolve(
  process.env.TLS_CERT || path.join(__dirname, '..', 'certs', 'server.crt')
);
const tlsEnabled = fs.existsSync(tlsKeyPath) && fs.existsSync(tlsCertPath);
const peerTlsOptions = tlsEnabled
  ? {
      ca: fs.readFileSync(tlsCertPath),
      checkServerIdentity: () => undefined,
    }
  : {};

const seenPeerMessages = new Map();
const pendingAcks = new Map();
const pendingMulticasts = new Map();
let shuttingDown = false;

function compareNodeIds(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function broadcastPeerPresence(event, userId) {
  const seq = rooms.incrementPresenceSeq();

  const payload = {
    type: 'peer-presence',
    node: NODE_NAME,
    sessionId: SESSION_ID,
    seq,
    event,
    userId,
    ts: Date.now(),
  };

  for (const sockets of peerLinks.values()) {
    for (const socket of sockets) {
      sendJson(socket, payload);
    }
  }
}

function rejectClientRegistration(socket, userId, detail) {
  sendJson(socket, {
    type: 'error',
    code: 'duplicate-user-id',
    detail,
    ts: Date.now(),
  });
  unregisterUser(socket);
  socket.close(1008, 'Identificador de usuario duplicado');
}

function registerFallbackUser(socket, userId) {
  const remoteNode = remoteUsers.get(userId);
  if (remoteNode) {
    rejectClientRegistration(
      socket,
      userId,
      `El identificador "${userId}" ya está registrado en el nodo "${remoteNode}".`
    );
    return false;
  }

  if (!registerUser(socket, userId)) {
    rejectClientRegistration(
      socket,
      userId,
      `El identificador "${userId}" ya está registrado en este nodo.`
    );
    return false;
  }

  return true;
}

function sendUserConflict(nodeId, userId, winnerNode) {
  for (const peerSocket of peerLinks.get(nodeId) ?? []) {
    sendJson(peerSocket, {
      type: 'peer-user-conflict',
      node: NODE_NAME,
      sessionId: SESSION_ID,
      userId,
      winnerNode,
      ts: Date.now(),
    });
  }
}

function resolveUserOwnership(userId, incomingNode) {
  const existingRemoteNode = remoteUsers.get(userId);
  const owners = new Set([NODE_NAME, incomingNode, existingRemoteNode].filter(Boolean));
  const winnerNode = [...owners].sort(compareNodeIds)[0];

  for (const nodeId of owners) {
    if (nodeId !== winnerNode && nodeId !== NODE_NAME) {
      sendUserConflict(nodeId, userId, winnerNode);
    }
  }

  if (winnerNode === NODE_NAME) {
    if (existingRemoteNode) remoteUsers.delete(userId);
    return;
  }

  remoteUsers.set(userId, winnerNode);
  if (localUsers.has(userId)) {
    rejectLocalUser(
      userId,
      `El identificador "${userId}" ya está registrado en el nodo "${winnerNode}".`
    );
  } else {
    broadcastPresence();
  }
}

function buildPeerUrl(nodeId) {
  return `${tlsEnabled ? 'wss' : 'ws'}://${nodeId}:${PORT}${PEER_PATH}`;
}

function addNodeQuery(rawUrl) {
  const url = new URL(rawUrl);
  url.searchParams.set('node', NODE_NAME);
  return url.toString();
}

function parsePeerTargets() {
  const targets = new Map();

  for (const nodeId of (process.env.PEER_NODES || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)) {
    if (normalizeUserId(nodeId) && nodeId !== NODE_NAME) {
      targets.set(nodeId, buildPeerUrl(nodeId));
    }
  }

  // PEER_URLS permite pruebas locales con "nodo-b=ws://127.0.0.1:4200/peer".
  for (const entry of (process.env.PEER_URLS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)) {
    const separator = entry.indexOf('=');

    if (separator === -1) {
      if (normalizeUserId(entry) && entry !== NODE_NAME) {
        targets.set(entry, buildPeerUrl(entry));
      }
      continue;
    }

    const nodeId = entry.slice(0, separator).trim();
    const url = entry.slice(separator + 1).trim();

    if (!normalizeUserId(nodeId) || nodeId === NODE_NAME) continue;
    if (!/^wss?:\/\//i.test(url)) {
      log(`PEER_URLS ignorado: URL inválida para ${nodeId}.`);
      continue;
    }

    if (tlsEnabled && /^ws:\/\//i.test(url)) {
      targets.set(nodeId, url.replace(/^ws:/i, 'wss:'));
    } else {
      targets.set(nodeId, url);
    }
  }

  return targets;
}

// --------------------------------------------------------------- Clientes

function handleClientConnection(socket, request) {
  socket.__kind = 'client';
  socket.__isAlive = true;
  socket.__userId = null;
  clientSockets.add(socket);

  const clientId = `${request.socket.remoteAddress}:${request.socket.remotePort}`;
  log(`Cliente conectado (${clientId}) en ${request.url}. Clientes: ${clientSockets.size}`);

  socket.on('message', (data, isBinary) => {
    if (isBinary) {
      log(`Mensaje binario ignorado de ${clientId} (${data.length} bytes).`);
      return;
    }

    const raw = data.toString();
    log(`Mensaje de ${clientId}: ${truncate(raw, 500)}`);

    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      sendJson(socket, {
        type: 'error',
        code: 'invalid-json',
        detail: 'El mensaje no es JSON válido.',
        ts: Date.now(),
      });
      return;
    }

    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      sendJson(socket, {
        type: 'error',
        code: 'invalid-message',
        detail: 'El mensaje debe ser un objeto JSON.',
        ts: Date.now(),
      });
      return;
    }

    handleClientMessage(socket, message, clientId);
  });

  socket.on('pong', () => {
    socket.__isAlive = true;
  });

  socket.on('close', (code, reason) => {
    clientSockets.delete(socket);
    const userId = socket.__userId;
    if (userId && (localUsers.get(userId)?.size ?? 0) <= 1) cleanupUserRooms(userId);
    unregisterUser(socket);

    const detail = reason.length > 0 ? reason.toString() : 'sin motivo';
    log(
      `Cliente desconectado (${clientId}). Código: ${code}. Motivo: ${detail}. ` +
        `Clientes: ${clientSockets.size}.`
    );
  });

  socket.on('error', (error) => {
    log(`Error en el socket de ${clientId}: ${error.message}`);
  });
}

function handleClientMessage(socket, message, clientId) {
  switch (message.type) {
    case 'register': {
      const userId = normalizeUserId(message.userId);

      if (!userId) {
        sendJson(socket, {
          type: 'error',
          code: 'invalid-user-id',
          detail:
            'Identificador inválido. Usa letras, números, punto, guion o guion bajo ' +
            `(máximo ${MAX_USER_ID_LENGTH} caracteres).`,
          ts: Date.now(),
        });
        return;
      }

      if (remoteUsers.has(userId)) {
        rejectClientRegistration(
          socket,
          userId,
          `El identificador "${userId}" ya está registrado en el nodo "${remoteUsers.get(userId)}".`
        );
        return;
      }

      if (!registerUser(socket, userId)) {
        rejectClientRegistration(
          socket,
          userId,
          `El identificador "${userId}" ya está registrado en este nodo.`
        );
      }
      return;
    }

    case 'chat':
      handleClientChat(socket, message, clientId);
      return;

    case 'chat-multicast':
      handleClientMulticast(socket, message, clientId);
      return;

    case 'call-invite':
    case 'call-accept':
    case 'call-reject':
    case 'call-hangup':
    case 'call-busy':
    case 'screen-share-start':
    case 'screen-share-stop':
      handleClientCallControl(socket, message, clientId);
      return;

    case 'room-create':
    case 'room-join':
    case 'room-leave':
    case 'room-destroy':
    case 'room-invite':
    case 'room-busy':
      handleClientRoom(socket, message, clientId);
      return;

    // WebRTC: el WebSocket solo transporta señalización (Bloque C).
    case 'offer':
    case 'answer':
    case 'candidate':
      handleClientSignal(socket, message, clientId);
      return;

    case 'who':
      sendJson(socket, presencePayload());
      return;

    default:
      sendJson(socket, {
        type: 'error',
        code: 'unknown-type',
        detail: `Tipo de mensaje no soportado: ${message.type ?? 'sin type'}.`,
        ts: Date.now(),
      });
  }
}

function chatError(socket, messageId, target, reason, detail) {
  sendJson(socket, {
    type: 'chat-error',
    messageId,
    target: target ?? null,
    reason,
    detail,
    node: NODE_NAME,
    ts: Date.now(),
  });

  log(
    `Chat ${messageId} no entregado (${reason})${target ? ` -> ${target}` : ''}: ${detail}`
  );
}

function handleClientChat(socket, message, clientId) {
  
  if (!socket.__userId) {
    const fallback =
      normalizeUserId(message.sender) || `anon-${crypto.randomBytes(3).toString('hex')}`;
    if (!registerFallbackUser(socket, fallback)) return;
  }

  const sender = socket.__userId;
  const target = normalizeUserId(message.target);
  const text =
    typeof message.text === 'string'
      ? truncate(message.text.trim(), MAX_CHAT_LENGTH)
      : '';
  const messageId =
    typeof message.messageId === 'string' && message.messageId.trim()
      ? truncate(message.messageId.trim(), MAX_MESSAGE_ID_LENGTH)
      : crypto.randomUUID();

  if (!target) {
    chatError(
      socket,
      messageId,
      null,
      'missing-target',
      'Falta el campo "target" o no es un identificador válido.'
    );
    return;
  }

  if (!text) {
    chatError(socket, messageId, target, 'empty-text', 'El campo "text" está vacío.');
    return;
  }

  log(`Chat ${messageId} de ${sender} (${clientId}) -> ${target}: ${truncate(text, 120)}`);

  deliverChat(sender, target, messageId, text, socket);
}

function deliverChat(sender, target, messageId, text, socket, multicastKey = null) {
  if (localUsers.has(target)) {
    const recipients = sendToLocalUser(target, {
      type: 'chat',
      messageId,
      sender,
      target,
      text,
      fromNode: NODE_NAME,
      ts: Date.now(),
    });

    if (recipients > 0) {
      if (!multicastKey) {
        sendJson(socket, {
          type: 'chat-ack',
          messageId,
          sender,
          target,
          targetNode: NODE_NAME,
          status: 'delivered',
          recipients,
          ts: Date.now(),
        });
      }
      log(`Chat ${messageId} entregado localmente a ${target} (${recipients} conexión/es).`);
      return { target, status: 'delivered', transport: 'websocket', targetNode: NODE_NAME };
    }
  }

  const targetNode = remoteUsers.get(target);

  if (!targetNode) {
    if (multicastKey) {
      return { target, status: 'offline', reason: 'offline' };
    }

    chatError(
      socket,
      messageId,
      target,
      'offline',
      `El usuario "${target}" no está conectado en ningún nodo.`
    );
    return { target, status: 'offline', reason: 'offline' };
  }

  const peerSocket = getPeerSocket(targetNode);

  if (!peerSocket) {
    if (multicastKey) {
      return { target, status: 'peer-unreachable', reason: 'peer-unreachable' };
    }

    chatError(
      socket,
      messageId,
      target,
      'peer-unreachable',
      `No hay enlace activo con el nodo "${targetNode}".`
    );
    return { target, status: 'peer-unreachable', reason: 'peer-unreachable' };
  }

  const key = `${sender}:${messageId}:${target}`;

  if (pendingAcks.has(key)) {
    log(`Chat ${messageId} ya está pendiente; se ignora el duplicado.`);
    return {
      target,
      status: multicastKey ? 'duplicate' : 'pending',
      reason: 'duplicate',
    };
  }

  const timer = setTimeout(() => {
    pendingAcks.delete(key);
    if (multicastKey) {
      resolveMulticastTarget(multicastKey, {
        target,
        status: 'timeout',
        reason: 'timeout',
      });
    } else {
      chatError(
        socket,
        messageId,
        target,
        'timeout',
        `El nodo "${targetNode}" no confirmó la entrega en ${ACK_TIMEOUT_MS} ms.`
      );
    }
  }, ACK_TIMEOUT_MS);
  timer.unref?.();

  pendingAcks.set(key, {
    socket,
    messageId,
    sender,
    target,
    targetNode,
    timer,
    multicastKey,
  });

  const sent = sendJson(peerSocket, {
    type: 'peer-chat',
    messageId,
    originNode: NODE_NAME,
    sender,
    target,
    text,
    hops: [NODE_NAME],
    ts: Date.now(),
  });

  if (!sent) {
    clearTimeout(timer);
    pendingAcks.delete(key);
    if (multicastKey) {
      return { target, status: 'peer-unreachable', reason: 'peer-unreachable' };
    }

    chatError(
      socket,
      messageId,
      target,
      'peer-unreachable',
      `No se pudo escribir en el enlace con "${targetNode}".`
    );
    return { target, status: 'peer-unreachable', reason: 'peer-unreachable' };
  }

  log(`Chat ${messageId} reenviado a ${targetNode} para ${target}.`);
  return { target, status: 'pending', targetNode };
}

function handleClientMulticast(socket, message, clientId) {
  if (!socket.__userId) {
    const fallback =
      normalizeUserId(message.sender) || `anon-${crypto.randomBytes(3).toString('hex')}`;
    if (!registerFallbackUser(socket, fallback)) return;
  }

  const sender = socket.__userId;
  const messageId =
    typeof message.messageId === 'string' && message.messageId.trim()
      ? truncate(message.messageId.trim(), MAX_MESSAGE_ID_LENGTH)
      : crypto.randomUUID();
  const rawTargets = message.targets;
  const targets = Array.isArray(rawTargets)
    ? rawTargets.map((target) => normalizeUserId(target))
    : [];
  const seenTargets = new Set();
  const invalidTargets =
    !Array.isArray(rawTargets) ||
    rawTargets.length === 0 ||
    targets.some((target) => {
      if (!target || target === sender || seenTargets.has(target)) return true;
      seenTargets.add(target);
      return false;
    });

  if (invalidTargets) {
    const results =
      Array.isArray(rawTargets) && rawTargets.length > 0
        ? rawTargets.map((target) => ({
            target,
            status: 'invalid',
            reason: 'invalid-targets',
          }))
        : [{ target: null, status: 'invalid', reason: 'invalid-targets' }];

    sendJson(socket, {
      type: 'chat-multicast-ack',
      messageId,
      sender,
      results,
      ts: Date.now(),
    });
    return;
  }

  const text =
    typeof message.text === 'string'
      ? truncate(message.text.trim(), MAX_CHAT_LENGTH)
      : '';

  if (!text) {
    sendJson(socket, {
      type: 'chat-multicast-ack',
      messageId,
      sender,
      results: targets.map((target) => ({
        target,
        status: 'invalid',
        reason: 'empty-text',
      })),
      ts: Date.now(),
    });
    return;
  }

  log(
    `Chat multicast ${messageId} de ${sender} (${clientId}) -> ` +
      `${targets.join(', ')}: ${truncate(text, 120)}`
  );

  const key = `${sender}:${messageId}`;
  const multicast = {
    socket,
    sender,
    messageId,
    targets,
    results: new Map(),
  };
  pendingMulticasts.set(key, multicast);

  for (const target of targets) {
    const result = deliverChat(sender, target, messageId, text, socket, key);
    if (result.status !== 'pending') resolveMulticastTarget(key, result);
  }
}

function resolveMulticastTarget(key, result) {
  const multicast = pendingMulticasts.get(key);
  if (!multicast || multicast.results.has(result.target)) return;

  multicast.results.set(result.target, result);

  if (multicast.results.size !== multicast.targets.length) return;

  pendingMulticasts.delete(key);
  sendJson(multicast.socket, {
    type: 'chat-multicast-ack',
    messageId: multicast.messageId,
    sender: multicast.sender,
    results: multicast.targets.map((target) => multicast.results.get(target)),
    ts: Date.now(),
  });
}

// ------------------------------------------------- Señalización WebRTC

/** Tipos de señalización aceptados desde un cliente (Bloque C). */

const SIGNAL_TYPES = new Set(['offer', 'answer', 'candidate']);
const CALL_CONTROL_TYPES = new Set([
  'call-invite',
  'call-accept',
  'call-reject',
  'call-hangup',
  'call-busy',
  // Estado explícito de compartición de pantalla. Se enruta por target igual
  // que el resto de controles: directo si es local o por peer-signal si no.
  'screen-share-start',
  'screen-share-stop',
]);

function isValidSignalPayload(message) {
  if (message.type === 'offer' || message.type === 'answer') {
    return Boolean(
      message.sdp &&
        typeof message.sdp === 'object' &&
        typeof message.sdp.type === 'string' &&
        typeof message.sdp.sdp === 'string'
    );
  }

  if (message.type === 'candidate') {
    return message.candidate === null || (message.candidate && typeof message.candidate === 'object');
  }

  return false;
}

function signalError(socket, message, target, reason, detail) {
  sendJson(socket, {
    type: 'signal-error',
    signalType: message.type,
    target: target ?? null,
    reason,
    detail,
    node: NODE_NAME,
    ts: Date.now(),
  });

  log(
    `Señal ${message.type} no entregada (${reason})${target ? ` -> ${target}` : ''}: ${detail}`
  );
}

/**
 * Enruta offer/answer/candidate igual que un chat: directo si el destinatario
 * está en este nodo o por "peer-signal" si vive en otro nodo.
 * La señalización no usa acks: WebRTC reintenta/reniega por sí mismo.
 */
function handleClientSignal(socket, message, clientId) {
  const sender = socket.__userId;

  if (!sender) {
    sendJson(socket, {
      type: 'error',
      code: 'not-registered',
      detail: 'La señalización WebRTC requiere registro previo.',
      ts: Date.now(),
    });
    return;
  }

  const target = normalizeUserId(message.target);

  if (!target || target === sender) {
    signalError(socket, message, target, 'invalid-target', 'Destinatario de señalización inválido.');
    return;
  }

  if (!isValidSignalPayload(message)) {
    signalError(
      socket,
      message,
      target,
      'invalid-signal',
      'La señal no contiene un SDP o un candidato ICE válido.'
    );
    return;
  }

  const signal = {
    type: message.type,
    sender,
    target,
    ts: Date.now(),
  };

  if (message.sdp) signal.sdp = message.sdp;
  if (message.candidate !== undefined) signal.candidate = message.candidate;

  // 1) Destinatario conectado a ESTE nodo: entrega directa.
  if (localUsers.has(target)) {
    const recipients = sendToLocalUser(target, { ...signal, fromNode: NODE_NAME });

    if (recipients > 0) {
      log(`Señal ${message.type} de ${sender} (${clientId}) -> ${target} (local).`);
      return;
    }
  }

  // 2) Destinatario en otro nodo: se enruta por el enlace de nodos.
  const targetNode = remoteUsers.get(target);

  if (!targetNode) {
    signalError(
      socket,
      message,
      target,
      'offline',
      `El usuario "${target}" no está conectado en ningún nodo.`
    );
    return;
  }

  const peerSocket = getPeerSocket(targetNode);

  if (!peerSocket) {
    signalError(
      socket,
      message,
      target,
      'peer-unreachable',
      `No hay enlace activo con el nodo "${targetNode}".`
    );
    return;
  }

  const sent = sendJson(peerSocket, {
    type: 'peer-signal',
    signalType: message.type,
    originNode: NODE_NAME,
    sender,
    target,
    sdp: message.sdp,
    candidate: message.candidate,
    ts: Date.now(),
  });

  if (!sent) {
    signalError(
      socket,
      message,
      target,
      'peer-unreachable',
      `No se pudo escribir en el enlace con "${targetNode}".`
    );
    return;
  }

  log(`Señal ${message.type} de ${sender} reenviada a ${targetNode} para ${target}.`);
}

function handleClientCallControl(socket, message, clientId) {
  const sender = socket.__userId;

  if (!sender) {
    sendJson(socket, {
      type: 'error',
      code: 'not-registered',
      detail: 'El control de llamada requiere registro previo.',
      ts: Date.now(),
    });
    return;
  }

  const target = normalizeUserId(message.target);
  if (!target || target === sender || !CALL_CONTROL_TYPES.has(message.type)) {
    sendJson(socket, {
      type: 'error',
      code: 'invalid-call-control',
      detail: 'Destinatario o control de llamada inválido.',
      ts: Date.now(),
    });
    return;
  }

  const control = {
    type: message.type,
    sender,
    target,
    ts: Date.now(),
  };
  if (message.type === 'call-reject' && typeof message.reason === 'string') {
    control.reason = truncate(message.reason, MAX_CALL_REASON_LENGTH);
  }
  // Un call-hangup de una sala de dos personas viaja con roomId para que el
  // otro extremo limpie la sala como si fuera una llamada 1 a 1.
  if (
    message.type === 'call-hangup' &&
    typeof message.roomId === 'string' &&
    /^[A-Za-z0-9_-]{1,64}$/.test(message.roomId)
  ) {
    control.roomId = message.roomId;
  }

  if (localUsers.has(target)) {
    const recipients = sendToLocalUser(target, { ...control, fromNode: NODE_NAME });
    if (recipients > 0) {
      log(`Control ${message.type} de ${sender} (${clientId}) -> ${target} (local).`);
      return;
    }
  }

  const targetNode = remoteUsers.get(target);
  if (!targetNode) {
    log(`Control ${message.type} de ${sender} no entregado: ${target} está desconectado.`);
    return;
  }

  const peerSocket = getPeerSocket(targetNode);
  if (!peerSocket) {
    log(`Control ${message.type} de ${sender} no entregado: enlace a ${targetNode} inactivo.`);
    return;
  }

  const sent = sendJson(peerSocket, {
    type: 'peer-signal',
    signalType: message.type,
    originNode: NODE_NAME,
    sender,
    target,
    roomId: control.roomId,
    reason: control.reason,
    ts: control.ts,
  });

  if (!sent) {
    log(`Control ${message.type} de ${sender} no entregado: no se pudo escribir a ${targetNode}.`);
    return;
  }

  log(`Control ${message.type} de ${sender} reenviado a ${targetNode} para ${target}.`);
}

function sendRoomToUser(userId, payload) {
  if (localUsers.has(userId) && sendToLocalUser(userId, { ...payload, fromNode: NODE_NAME }) > 0) {
    return true;
  }

  const targetNode = remoteUsers.get(userId);
  const peerSocket = targetNode ? getPeerSocket(targetNode) : null;
  if (!peerSocket) return false;

  return sendJson(peerSocket, {
    type: 'peer-room',
    roomType: payload.type,
    originNode: NODE_NAME,
    target: userId,
    roomId: payload.roomId,
    participants: payload.participants,
    targets: payload.targets,
    userId: payload.userId,
    reason: payload.reason,
    owner: payload.owner,
    delivery: true,
    ts: payload.ts ?? Date.now(),
    sender: payload.sender || payload.userId || payload.owner || NODE_NAME,
  });
}

function replyToRoomSender(socket, sender, payload) {
  if (socket) {
    sendJson(socket, payload);
  } else {
    sendRoomToUser(sender, payload);
  }
}

function notifyRoomParticipants(roomId, participants, payload) {
  for (const userId of participants) sendRoomToUser(userId, { ...payload, roomId });
}

function notifyRoomDestroyed(roomId, participants, owner = null) {
  const notified = new Set(participants);
  for (const user of directory()) notified.add(user.userId);
  notifyRoomParticipants(roomId, [...notified], {
    type: 'room-destroyed',
    roomId,
    owner,
    ts: Date.now(),
  });
}

function cleanupUserRooms(userId) {
  for (const [roomId, room] of [...rooms.rooms]) {
    if (!room.participants.has(userId)) continue;
    const previous = roomParticipants(roomId);
    const remaining = previous.filter((participant) => participant !== userId);
    leaveRoom(roomId, userId);
    notifyRoomParticipants(roomId, remaining, {
      type: 'room-participant-left',
      roomId,
      userId,
      owner: room.createdBy,
      ts: Date.now(),
    });
    if (remaining.length <= 1) {
      const ownerId = room.createdBy;
      destroyRoom(roomId);
      notifyRoomDestroyed(roomId, remaining, ownerId);
    }
  }
}

function routeRoomRequest(socket, message, sender, target) {
  const targetNode = remoteUsers.get(target);
  const peerSocket = targetNode ? getPeerSocket(targetNode) : null;
  if (!peerSocket) {
    replyToRoomSender(socket, sender, {
      type: 'room-error',
      roomId: message.roomId,
      reason: 'peer-unreachable',
    });
    return;
  }

  const sent = sendJson(peerSocket, {
    type: 'peer-room',
    roomType: message.type,
    originNode: NODE_NAME,
    sender,
    target,
    roomId: message.roomId,
    targets: message.targets,
    ts: Date.now(),
  });
  if (!sent) {
    replyToRoomSender(socket, sender, {
      type: 'room-error',
      roomId: message.roomId,
      reason: 'peer-unreachable',
    });
  }
}

function handleClientRoom(socket, message, clientId, senderOverride = null) {
  const sender = senderOverride || socket?.__userId;
  if (!sender) {
    sendJson(socket, {
      type: 'error',
      code: 'not-registered',
      detail: 'El control de llamada grupal requiere registro previo.',
      ts: Date.now(),
    });
    return;
  }

  if (message.type === 'room-create') {
    let roomId =
      typeof message.roomId === 'string' &&
      /^[A-Za-z0-9_-]{1,64}$/.test(message.roomId)
        ? message.roomId
        : crypto.randomUUID().slice(0, 8);
    while (getRoom(roomId)) roomId = crypto.randomUUID().slice(0, 8);
    if (!createRoom(roomId, sender) || !joinRoom(roomId, sender)) {
      replyToRoomSender(socket, sender, {
        type: 'room-error',
        roomId,
        reason: 'create-failed',
      });
      return;
    }

    replyToRoomSender(socket, sender, {
      type: 'room-created',
      roomId,
      owner: sender,
      participants: roomParticipants(roomId),
    });
    log(`Room ${roomId} creada por ${sender} (${clientId}).`);
    return;
  }

  if (message.type === 'room-busy') {
    const target = normalizeUserId(message.target);
    if (target && target !== sender) {
      sendRoomToUser(target, {
        type: 'room-busy',
        roomId: message.roomId,
        sender,
        ts: Date.now(),
      });
    }
    return;
  }

  const roomId =
    typeof message.roomId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(message.roomId)
      ? message.roomId
      : null;
  if (!roomId) {
    replyToRoomSender(socket, sender, {
      type: 'room-error',
      roomId: null,
      reason: 'invalid-room',
    });
    return;
  }

  const owner =
    normalizeUserId(message.target) ||
    (message.type === 'room-join' ? normalizeUserId(message.owner) : null);
  if (owner && owner !== sender && !getRoom(roomId)) {
    routeRoomRequest(socket, message, sender, owner);
    return;
  }

  const room = getRoom(roomId);
  if (!room) {
    const peers = [...peerLinks.keys()];
    if (!owner && peers.length > 0) {
      for (const nodeId of peers) {
        const peerSocket = getPeerSocket(nodeId);
        if (peerSocket) {
          sendJson(peerSocket, {
            type: 'peer-room',
            roomType: 'room-join',
            originNode: NODE_NAME,
            sender,
            target: sender,
            roomId,
            lookup: true,
            ts: Date.now(),
          });
        }
      }
      return;
    }
    replyToRoomSender(socket, sender, { type: 'room-error', roomId, reason: 'not-found' });
    return;
  }

  if (message.type === 'room-join') {
    const previous = roomParticipants(roomId);
    joinRoom(roomId, sender);
    const participants = roomParticipants(roomId);
    replyToRoomSender(socket, sender, {
      type: 'room-joined',
      roomId,
      owner: room.createdBy,
      participants,
    });
    if (!previous.includes(sender)) {
      notifyRoomParticipants(
        roomId,
        previous,
        {
          type: 'room-participant-joined',
          roomId,
          userId: sender,
          owner: room.createdBy,
          ts: Date.now(),
        }
      );
    }
    return;
  }

  if (message.type === 'room-invite') {
    if (!room.participants.has(sender)) {
      replyToRoomSender(socket, sender, {
        type: 'room-error',
        roomId,
        reason: 'not-participant',
      });
      return;
    }
    const targets = Array.isArray(message.targets)
      ? [...new Set(message.targets.map(normalizeUserId).filter((id) => id && id !== sender))]
      : [];
    if (targets.length === 0) {
      replyToRoomSender(socket, sender, {
        type: 'room-error',
        roomId,
        reason: 'invalid-targets',
      });
      return;
    }
    const invite = {
      type: 'room-invite',
      roomId,
      sender,
      owner: room.createdBy,
      participants: roomParticipants(roomId),
      targets,
      ts: Date.now(),
    };
    for (const target of targets) sendRoomToUser(target, invite);
    return;
  }

  if (message.type === 'room-leave') {
    if (!room.participants.has(sender)) return;
    const previous = roomParticipants(roomId);
    const remaining = previous.filter((userId) => userId !== sender);
    leaveRoom(roomId, sender);
    notifyRoomParticipants(roomId, remaining, {
      type: 'room-participant-left',
      roomId,
      userId: sender,
      owner: room.createdBy,
      ts: Date.now(),
    });
    if (remaining.length <= 1) {
      const ownerId = room.createdBy;
      destroyRoom(roomId);
      notifyRoomDestroyed(roomId, remaining, ownerId);
    }
    log(`Usuario ${sender} salió del room ${roomId}.`);
    return;
  }

  if (message.type === 'room-destroy') {
    if (room.createdBy !== sender) {
      replyToRoomSender(socket, sender, {
        type: 'room-error',
        roomId,
        reason: 'not-owner',
      });
      return;
    }
    const participants = roomParticipants(roomId);
    const ownerId = room.createdBy;
    destroyRoom(roomId);
    notifyRoomDestroyed(roomId, participants, ownerId);
  }
}

// -------------------------------------------------------- Mensajes de nodos

function isDuplicatePeerMessage(key) {
  const expiresAt = seenPeerMessages.get(key);
  return typeof expiresAt === 'number' && expiresAt > Date.now();
}

function markPeerMessageSeen(key) {
  seenPeerMessages.set(key, Date.now() + DEDUPE_TTL_MS);
}

function handlePeerMessage(socket, raw) {
  let message;

  try {
    message = JSON.parse(raw);
  } catch {
    log(`Mensaje no JSON del enlace ${socket.__nodeId}; se descarta.`);
    return;
  }

  if (!message || typeof message !== 'object' || Array.isArray(message)) return;

  switch (message.type) {
    case 'peer-hello':
      handlePeerHello(socket, message);
      break;
    case 'peer-presence':
      handlePeerPresence(socket, message);
      break;
    case 'peer-user-conflict':
      handlePeerUserConflict(socket, message);
      break;
    case 'peer-chat':
      handlePeerChat(socket, message);
      break;
    case 'peer-ack':
      handlePeerAck(socket, message);
      break;
    case 'peer-signal':
      handlePeerSignal(socket, message);
      break;
    case 'peer-room':
      handlePeerRoom(socket, message);
      break;
    default:
      log(`Mensaje peer desconocido de ${socket.__nodeId}: ${message.type}`);
  }
}

function handlePeerRoom(socket, message) {
  const originNode =
    typeof message.originNode === 'string' ? message.originNode : socket.__nodeId;
  const sender = normalizeUserId(message.sender);
  const target = normalizeUserId(message.target);
  const roomType = message.roomType;
  const allowedTypes = new Set([
    'room-created',
    'room-join',
    'room-joined',
    'room-leave',
    'room-destroy',
    'room-invite',
    'room-participant-joined',
    'room-participant-left',
    'room-destroyed',
    'room-error',
    'room-busy',
  ]);
  if (originNode !== socket.__nodeId || !sender || !target || !allowedTypes.has(roomType)) {
    log(`peer-room inválido de ${originNode}; se descarta.`);
    return;
  }

  if (message.lookup === true) {
    if (roomType === 'room-join' && getRoom(message.roomId)) {
      handleClientRoom(
        null,
        { ...message, type: roomType, target: undefined, owner: undefined },
        `lookup:${originNode}`,
        sender
      );
    }
    return;
  }

  if (!localUsers.has(target)) {
    log(`peer-room dirigido a un usuario no local (${target}); se descarta.`);
    return;
  }

  if (message.delivery === true) {
    sendToLocalUser(target, {
      type: roomType,
      roomId: message.roomId,
      sender,
      owner: message.owner,
      participants: message.participants,
      targets: message.targets,
      userId: message.userId,
      reason: message.reason,
      ts: message.ts,
      fromNode: originNode,
    });
    return;
  }

  handleClientRoom(
    null,
    {
      ...message,
      type: roomType,
      target: undefined,
    },
    `peer:${originNode}`,
    sender
  );
}

function handlePeerHello(socket, message) {
  const nodeId = socket.__nodeId;

  if (message.node !== nodeId) {
    log(
      `peer-hello inesperado: se esperaba "${nodeId}" y llegó "${message.node}". ` +
        'Se cierra el enlace.'
    );
    socket.close(1008, 'Nodo inesperado');
    return;
  }

  const users = Array.isArray(message.users)
    ? [...new Set(message.users.map(normalizeUserId).filter(Boolean))]
    : [];
  const sessionId = typeof message.sessionId === 'string' ? message.sessionId : 'desconocida';
  const seq = Number.isInteger(message.seq) ? message.seq : 0;
  const known = remotePresence.get(nodeId);

  if (known && known.sessionId === sessionId && seq < known.seq) {
    log(`peer-hello obsoleto de ${nodeId} (seq ${seq} < ${known.seq}); ignorado.`);
    return;
  }

  remotePresence.set(nodeId, { sessionId, seq });

  let changed = false;

  for (const [userId, node] of [...remoteUsers]) {
    if (node === nodeId && !users.includes(userId)) {
      remoteUsers.delete(userId);
      changed = true;
    }
  }

  for (const userId of users) {
    if (localUsers.has(userId) || (remoteUsers.has(userId) && remoteUsers.get(userId) !== nodeId)) {
      resolveUserOwnership(userId, nodeId);
    } else if (remoteUsers.get(userId) !== nodeId) {
      remoteUsers.set(userId, nodeId);
      changed = true;
    }
  }

  log(
    `peer-hello de ${nodeId} (sesión ${sessionId}, seq ${seq}): ` +
      `${users.length} usuario(s)${changed ? ' [directorio actualizado]' : ''}.`
  );

  broadcastPresence();
}

function handlePeerPresence(socket, message) {
  const nodeId = socket.__nodeId;

  if (message.node !== nodeId) return;

  const userId = normalizeUserId(message.userId);
  if (!userId) return;

  const sessionId = typeof message.sessionId === 'string' ? message.sessionId : 'desconocida';
  const seq = Number.isInteger(message.seq) ? message.seq : 0;
  const known = remotePresence.get(nodeId);

  if (!known || known.sessionId !== sessionId) {
    remotePresence.set(nodeId, { sessionId, seq });
  } else {
    if (seq <= known.seq) {
      log(`Presencia obsoleta de ${nodeId} (seq ${seq} <= ${known.seq}); ignorada.`);
      return;
    }
    known.seq = seq;
  }

  if (message.event === 'join') {
    if (localUsers.has(userId) || (remoteUsers.has(userId) && remoteUsers.get(userId) !== nodeId)) {
      resolveUserOwnership(userId, nodeId);
    } else if (remoteUsers.get(userId) !== nodeId) {
      remoteUsers.set(userId, nodeId);
      log(`Usuario "${userId}" conectado en ${nodeId}.`);
    }
  } else if (message.event === 'leave') {
    if (remoteUsers.get(userId) === nodeId) {
      remoteUsers.delete(userId);
      log(`Usuario "${userId}" desconectado de ${nodeId}.`);
      cleanupUserRooms(userId);
    }
  } else {
    log(`Evento de presencia desconocido de ${nodeId}: ${message.event}`);
    return;
  }

  broadcastPresence();
}

function handlePeerUserConflict(socket, message) {
  const nodeId = socket.__nodeId;
  const userId = normalizeUserId(message.userId);
  const winnerNode = normalizeUserId(message.winnerNode);
  const known = remotePresence.get(nodeId);

  if (
    message.node !== nodeId ||
    !winnerNode ||
    compareNodeIds(winnerNode, NODE_NAME) >= 0 ||
    (winnerNode !== nodeId && remoteUsers.get(userId) !== winnerNode) ||
    !userId ||
    (known && message.sessionId !== known.sessionId)
  ) {
    log(`Conflicto de usuario inválido o obsoleto recibido de ${nodeId}; ignorado.`);
    return;
  }

  if (!localUsers.has(userId)) return;

  remoteUsers.set(userId, nodeId);
  rejectLocalUser(
    userId,
    `El identificador "${userId}" ya está registrado en el nodo "${nodeId}".`
  );
  log(`Registro local de "${userId}" rechazado; pertenece al nodo "${nodeId}".`);
}

function handlePeerChat(socket, message) {
  const originNode =
    typeof message.originNode === 'string' ? message.originNode : socket.__nodeId;
  const messageId =
    typeof message.messageId === 'string'
      ? truncate(message.messageId.trim(), MAX_MESSAGE_ID_LENGTH)
      : '';
  const sender = normalizeUserId(message.sender);
  const target = normalizeUserId(message.target);
  const text =
    typeof message.text === 'string'
      ? truncate(message.text.trim(), MAX_CHAT_LENGTH)
      : '';

  if (!messageId || !sender || !target || !text) {
    log(`peer-chat inválido de ${originNode}; se descarta.`);
    return;
  }

  if (originNode !== socket.__nodeId) {
    log(
      `peer-chat con originNode "${originNode}" no coincide con el enlace ` +
        `"${socket.__nodeId}"; se descarta.`
    );
    return;
  }

  const key = `${originNode}:${messageId}`;

  if (isDuplicatePeerMessage(key)) {
    log(`peer-chat duplicado ${key}; se reenvía el ack sin volver a entregar.`);
    sendJson(socket, {
      type: 'peer-ack',
      messageId,
      sender,
      target,
      status: localUsers.has(target) ? 'delivered' : 'offline',
      targetNode: NODE_NAME,
      duplicate: true,
      ts: Date.now(),
    });
    return;
  }

  markPeerMessageSeen(key);

  const recipients = sendToLocalUser(target, {
    type: 'chat',
    messageId,
    sender,
    target,
    text,
    fromNode: originNode,
    ts: Number.isFinite(message.ts) ? message.ts : Date.now(),
  });

  const status = recipients > 0 ? 'delivered' : 'offline';

  sendJson(socket, {
    type: 'peer-ack',
    messageId,
    sender,
    target,
    status,
    targetNode: NODE_NAME,
    recipients,
    ts: Date.now(),
  });

  log(
    `peer-chat ${messageId} de ${originNode} para ${target}: ` +
      `${status} (${recipients} conexión/es).`
  );

  // Importante: un chat recibido de otro nodo NUNCA se reenvía.
  // Se entrega solo a sockets locales y se confirma; así no hay bucles.
}

/**
 * Reenvía señalización RTC y controles de llamada recibidos de otro nodo al usuario local.
 * Igual que peer-chat: un peer-signal NUNCA se reenvía a un tercer nodo.
 */
function handlePeerSignal(socket, message) {
  const originNode =
    typeof message.originNode === 'string' ? message.originNode : socket.__nodeId;
  const signalType = message.signalType;
  const sender = normalizeUserId(message.sender);
  const target = normalizeUserId(message.target);

  if (
    (!SIGNAL_TYPES.has(signalType) && !CALL_CONTROL_TYPES.has(signalType)) ||
    !sender ||
    !target
  ) {
    log(`peer-signal inválido de ${originNode}; se descarta.`);
    return;
  }

  if (originNode !== socket.__nodeId) {
    log(
      `peer-signal con originNode "${originNode}" no coincide con el enlace ` +
        `"${socket.__nodeId}"; se descarta.`
    );
    return;
  }

  const payload = {
    type: signalType,
    sender,
    target,
    fromNode: originNode,
    ts: Number.isFinite(message.ts) ? message.ts : Date.now(),
  };

  if (message.sdp) payload.sdp = message.sdp;
  if (message.candidate !== undefined) payload.candidate = message.candidate;
  if (signalType === 'call-reject' && typeof message.reason === 'string') {
    payload.reason = truncate(message.reason, MAX_CALL_REASON_LENGTH);
  }
  if (
    signalType === 'call-hangup' &&
    typeof message.roomId === 'string' &&
    /^[A-Za-z0-9_-]{1,64}$/.test(message.roomId)
  ) {
    payload.roomId = message.roomId;
  }

  const recipients = sendToLocalUser(target, payload);

  if (recipients === 0) {
    log(
      `peer-signal ${signalType} de ${originNode} para ${target}: ` +
        'destinatario no conectado; se descarta.'
    );
    return;
  }

  log(`peer-signal ${signalType} de ${originNode} para ${target}: entregado (${recipients}).`);

  // Importante: un peer-signal recibido de otro nodo NUNCA se reenvía.
}

function handlePeerAck(socket, message) {
  const messageId =
    typeof message.messageId === 'string' ? message.messageId.trim() : '';
  const sender = normalizeUserId(message.sender);
  const target = normalizeUserId(message.target);

  if (!messageId || !sender || !target) return;

  const key = `${sender}:${messageId}:${target}`;
  const pending = pendingAcks.get(key);

  if (!pending) {
    log(`peer-ack sin solicitud pendiente (${key}) desde ${socket.__nodeId}; ignorado.`);
    return;
  }

  clearTimeout(pending.timer);
  pendingAcks.delete(key);

  if (pending.multicastKey) {
    resolveMulticastTarget(pending.multicastKey, {
      target,
      status: message.status === 'delivered' ? 'delivered' : 'offline',
      reason: message.status === 'delivered' ? undefined : 'offline',
      transport: 'websocket',
      targetNode: message.targetNode || pending.targetNode,
    });
    return;
  }

  if (message.status === 'delivered') {
    sendJson(pending.socket, {
      type: 'chat-ack',
      messageId,
      sender,
      target: pending.target,
      targetNode: message.targetNode || pending.targetNode,
      status: 'delivered',
      ts: Date.now(),
    });
    log(
      `Chat ${messageId} confirmado por ${message.targetNode || pending.targetNode} ` +
        `para ${pending.target}.`
    );
    return;
  }

  chatError(
    pending.socket,
    messageId,
    pending.target,
    message.status === 'offline' ? 'offline' : 'remote-error',
    `El nodo "${message.targetNode || pending.targetNode}" no encontró conectado a ` +
      `"${pending.target}".`
  );
}

// ------------------------------------------------------ Enlaces entre nodos

function registerPeerSocket(socket) {
  const nodeId = socket.__nodeId;

  let sockets = peerLinks.get(nodeId);
  if (!sockets) {
    sockets = new Set();
    peerLinks.set(nodeId, sockets);
  }
  sockets.add(socket);

  log(
    `Enlace ${socket.__direction} con ${nodeId} establecido. ` +
      `Enlaces con ${nodeId}: ${sockets.size}.`
  );

  sendHello(socket);
  broadcastPresence();
}

function unregisterPeerSocket(socket) {
  const nodeId = socket.__nodeId;
  const sockets = peerLinks.get(nodeId);

  if (!sockets) return;

  sockets.delete(socket);

  if (sockets.size > 0) {
    log(
      `Enlace ${socket.__direction} con ${nodeId} cerrado; quedan ${sockets.size}.`
    );
    return;
  }

  peerLinks.delete(nodeId);
  remotePresence.delete(nodeId);

  let removed = 0;
  for (const [userId, node] of [...remoteUsers]) {
    if (node === nodeId) {
      remoteUsers.delete(userId);
      removed += 1;
    }
  }

  failPendingAcksForNode(nodeId);

  log(`Sin enlaces con ${nodeId}. Usuarios remotos eliminados: ${removed}.`);
  broadcastPresence();
}

function getPeerSocket(nodeId) {
  const sockets = peerLinks.get(nodeId);
  if (!sockets || sockets.size === 0) return null;

  for (const socket of sockets) {
    if (socket.__direction === 'outbound' && socket.readyState === WebSocket.OPEN) {
      return socket;
    }
  }

  for (const socket of sockets) {
    if (socket.readyState === WebSocket.OPEN) return socket;
  }

  return null;
}

function failPendingAcksForNode(nodeId) {
  for (const [key, pending] of [...pendingAcks]) {
    if (pending.targetNode !== nodeId) continue;

    clearTimeout(pending.timer);
    pendingAcks.delete(key);

    if (pending.multicastKey) {
      resolveMulticastTarget(pending.multicastKey, {
        target: pending.target,
        status: 'peer-unreachable',
        reason: 'peer-unreachable',
      });
      continue;
    }

    chatError(
      pending.socket,
      pending.messageId,
      pending.target,
      'peer-unreachable',
      `Se perdió el enlace con el nodo "${nodeId}".`
    );
  }
}

function handlePeerConnection(socket, request, url) {
  const nodeId = normalizeUserId(url.searchParams.get('node'));

  if (!nodeId) {
    log(`Conexión peer rechazada: falta el parámetro "node" (${request.url}).`);
    socket.close(1008, 'Falta el parámetro node');
    return;
  }

  if (nodeId === NODE_NAME) {
    log('Conexión peer rechazada: un nodo no puede enlazarse consigo mismo.');
    socket.close(1008, 'No se permite un enlace consigo mismo');
    return;
  }

  socket.__kind = 'peer';
  socket.__direction = 'inbound';
  socket.__nodeId = nodeId;
  socket.__isAlive = true;

  log(`Conexión peer entrante de ${nodeId} (${request.socket.remoteAddress}).`);

  socket.on('message', (data, isBinary) => {
    if (!isBinary) handlePeerMessage(socket, data.toString());
  });

  socket.on('pong', () => {
    socket.__isAlive = true;
  });

  socket.on('close', (code) => {
    unregisterPeerSocket(socket);
    log(`Enlace entrante con ${nodeId} cerrado (código ${code}).`);
  });

  socket.on('error', (error) => {
    log(`Error en el enlace entrante con ${nodeId}: ${error.message}`);
  });

  registerPeerSocket(socket);
}

function scheduleReconnect(nodeId) {
  if (shuttingDown) return;

  const state = outboundPeers.get(nodeId);
  if (!state || state.timer) return;

  state.attempts += 1;
  const exponent = Math.min(state.attempts - 1, 5);
  const delay =
    Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** exponent) +
    Math.floor(Math.random() * 250);

  log(`Reintentando enlace con ${nodeId} en ${delay} ms (intento ${state.attempts}).`);

  state.timer = setTimeout(() => {
    state.timer = null;
    connectToPeer(nodeId);
  }, delay);
  state.timer.unref?.();
}

function connectToPeer(nodeId) {
  if (shuttingDown) return;

  const state = outboundPeers.get(nodeId);
  if (!state) return;

  if (
    state.socket &&
    (state.socket.readyState === WebSocket.OPEN ||
      state.socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  let url;
  try {
    url = addNodeQuery(state.url);
  } catch (error) {
    log(`URL peer inválida para ${nodeId}: ${error.message}`);
    scheduleReconnect(nodeId);
    return;
  }

  log(`Conectando con ${nodeId} en ${url}...`);

  let socket;
  try {
    socket = new WebSocket(url, {
      handshakeTimeout: 5000,
      maxPayload: 64 * 1024,
      ...(url.toLowerCase().startsWith('wss:') ? peerTlsOptions : {}),
    });
  } catch (error) {
    log(`No se pudo crear el enlace con ${nodeId}: ${error.message}`);
    scheduleReconnect(nodeId);
    return;
  }

  state.socket = socket;
  socket.__kind = 'peer';
  socket.__direction = 'outbound';
  socket.__nodeId = nodeId;
  socket.__isAlive = true;

  socket.on('open', () => {
    state.attempts = 0;
    log(`Conexión saliente con ${nodeId} abierta.`);
    registerPeerSocket(socket);
  });

  socket.on('message', (data, isBinary) => {
    if (!isBinary) handlePeerMessage(socket, data.toString());
  });

  socket.on('pong', () => {
    socket.__isAlive = true;
  });

  socket.on('error', (error) => {
    log(`Error de enlace con ${nodeId}: ${error.message}`);
  });

  socket.on('close', (code) => {
    if (state.socket === socket) state.socket = null;
    unregisterPeerSocket(socket);
    log(`Enlace saliente con ${nodeId} cerrado (código ${code}).`);
    scheduleReconnect(nodeId);
  });
}

// --------------------------------------------------------- HTTP de control


rooms.setHooks({ broadcastPeerPresence });

for (const [nodeId, url] of parsePeerTargets()) {
  outboundPeers.set(nodeId, { url, socket: null, attempts: 0, timer: null });
}

function setShuttingDown(value) {
  shuttingDown = value;
}

module.exports = {
  seenPeerMessages,
  pendingAcks,
  handleClientConnection,
  handlePeerConnection,
  connectToPeer,
  setShuttingDown,
};
