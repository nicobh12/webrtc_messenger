'use strict';

import * as Media from './media.js';
import { ICE_SERVERS, configureSignaling, onSignal, onSignalError, sendSignal } from './signaling.js';
import {
  P2P_STATE_LABELS,
  clearLastDisconnectedPeer,
  closeAllPeerConnections,
  configureWebRTC,
  addLocalTracks,
  onRemoteTrack,
  lastDisconnectedPeer,
  logP2P,
  p2pStates,
  preparePeerForTarget,
  reconcilePeerConnections,
  removeLocalTracks,
  renderActiveP2PState,
} from './webrtc.js';
import {
  addSystemMessage,
  clearHistory,
  configureChat,
  loadConversations,
  onChat,
  onChatAck,
  onChatError,
  onChatMulticastAck,
  randomToken,
  readStorage,
  renderConversation,
  sendMessage,
  writeStorage,
} from './chat.js';

const WS_PROTOCOL = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const WS_URL = `${WS_PROTOCOL}//${window.location.host}`;
const RECONNECT_DELAY_MS = 2000;
const MAX_USER_ID_LENGTH = 64;
const USER_ID_PATTERN = new RegExp(`^[A-Za-z0-9._-]{1,${MAX_USER_ID_LENGTH}}$`);
const USER_STORAGE_KEY = 'webrtc-messenger.userId';
const TARGETS_STORAGE_KEY = 'webrtc-messenger.targets';
const PENDING_USER_ID_CHANGE_KEY = 'webrtc-messenger.pendingUserIdChange';

const STATUS_LABELS = {
  connecting: 'Conectando…',
  online: 'Conectado',
  offline: 'Desconectado',
};

const elements = {
  userId: document.getElementById('user-id'),
  nodeName: document.getElementById('node-name'),
  changeUser: document.getElementById('change-user'),
  status: document.getElementById('connection-status'),
  statusLabel: document.getElementById('connection-label'),
  peerStatus: document.getElementById('peer-status'),
  peerLabel: document.getElementById('peer-label'),
  messages: document.getElementById('chat-messages'),
  clearHistory: document.getElementById('clear-history'),
  emptyState: document.getElementById('chat-empty'),
  peerList: document.getElementById('peer-list'),
  form: document.getElementById('chat-form'),
  targetInput: document.getElementById('chat-target'),
  selectedTargetsLabel: document.getElementById('selected-targets-label'),
  input: document.getElementById('chat-input'),
  sendButton: document.getElementById('chat-send'),
  p2pState: document.getElementById('p2p-state'),
  p2pStateLabel: document.getElementById('p2p-state-label'),
  testCamera: document.getElementById('test-camera'),
  videoArea: document.getElementById('video-area'),
  localVideo: document.getElementById('local-video'),
  remoteVideos: document.getElementById('remote-videos'),
  remoteVideoTemplate: document.getElementById('remote-video-template'),
  incomingCall: document.getElementById('incoming-call'),
  incomingCallFrom: document.getElementById('incoming-call-from'),
  callButton: document.getElementById('btn-call'),
  hangupButton: document.getElementById('btn-hangup'),
  muteButton: document.getElementById('btn-mute'),
  cameraButton: document.getElementById('btn-camera'),
};
const localVideoTile = elements.localVideo.closest('.video-tile');
const remoteVideoElements = new Map();
const callStates = new Map();
const mediaSupported = Media.isSupported();

function updateVideoLayout() {
  const remoteCount = elements.remoteVideos.querySelectorAll('video').length;
  const hasIncomingCall = [...callStates.values()].some((state) => state === 'ringing');
  const layoutClass =
    remoteCount === 0
      ? hasIncomingCall
        ? 'video-area--incoming'
        : 'video-area--idle'
      : remoteCount === 1
        ? 'video-area--one-to-one'
        : remoteCount === 2
          ? 'video-area--group-3'
          : 'video-area--group-many';

  elements.videoArea.classList.remove(
    'video-area--idle',
    'video-area--incoming',
    'video-area--one-to-one',
    'video-area--group-3',
    'video-area--group-many'
  );
  elements.videoArea.classList.add(layoutClass);
  elements.incomingCall.hidden = !hasIncomingCall;

  const incomingTarget = [...callStates.entries()].find(([, state]) => state === 'ringing')?.[0];
  elements.incomingCallFrom.textContent = incomingTarget ?? '';
  localVideoTile.classList.toggle(
    'video-tile--local-visible',
    Boolean(localStream) ||
      callTargets.size > 0 ||
      [...callStates.values()].some((state) => state === 'ringing' || state === 'in-call')
  );
}

function setCallVisualState(target, state) {
  callStates.set(target, state);
  updateVideoLayout();
}

function normalizeUserId(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return USER_ID_PATTERN.test(id) ? id : null;
}

function resolveUserId() {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = normalizeUserId(params.get('user'));

  if (fromQuery) {
    writeStorage(USER_STORAGE_KEY, fromQuery);
    return fromQuery;
  }

  const stored = normalizeUserId(readStorage(USER_STORAGE_KEY));
  if (stored) return stored;

  const generated = `cliente-${randomToken()}`;
  writeStorage(USER_STORAGE_KEY, generated);
  return generated;
}

function readPendingUserIdChange() {
  try {
    return window.sessionStorage.getItem(PENDING_USER_ID_CHANGE_KEY);
  } catch (error) {
    console.warn('No se pudo leer el cambio pendiente de identificador:', error);
    return null;
  }
}

function savePendingUserIdChange(previousId) {
  try {
    window.sessionStorage.setItem(PENDING_USER_ID_CHANGE_KEY, previousId);
    return true;
  } catch (error) {
    console.warn('No se pudo guardar el cambio pendiente de identificador:', error);
    window.alert('No se pudo preparar el cambio de identificador. No se realizó ningún cambio.');
    return false;
  }
}

function clearPendingUserIdChange() {
  try {
    window.sessionStorage.removeItem(PENDING_USER_ID_CHANGE_KEY);
  } catch (error) {
    console.warn('No se pudo limpiar el cambio pendiente de identificador:', error);
  }
}

const senderId = resolveUserId();
const selectedTargets = new Set();
let socket = null;
let reconnectTimer = null;
let hasConnected = false;
let offlineNotified = false;
let isUnloading = false;
let registrationRejected = false;
let registered = false;
let directory = [];
let localStream = null;
let mediaRequest = null;
const callTargets = new Set();

function loadSelectedTargets() {
  const serialized = readStorage(TARGETS_STORAGE_KEY);
  if (!serialized) return;

  try {
    const savedTargets = JSON.parse(serialized);
    if (!Array.isArray(savedTargets)) {
      throw new TypeError('La selección guardada no tiene el formato esperado.');
    }

    for (const value of savedTargets) {
      const target = normalizeUserId(value);
      if (target) selectedTargets.add(target);
    }
  } catch (error) {
    console.warn('No se pudo cargar la selección de destinatarios:', error);
  }
}

function persistSelectedTargets() {
  writeStorage(TARGETS_STORAGE_KEY, JSON.stringify([...selectedTargets]));
}

function setConnectionState(state) {
  elements.status.dataset.state = state;
  elements.statusLabel.textContent = STATUS_LABELS[state] ?? state;

  const isOnline = state === 'online';
  elements.input.disabled = !isOnline;
  elements.targetInput.disabled = !isOnline;
  elements.sendButton.disabled = !isOnline;
}

function renderDirectory() {
  const others = directory.filter((user) => user.userId !== senderId);

  // Si el par desconectado vuelve a estar presente, se limpia el aviso.
  if (lastDisconnectedPeer && others.some((user) => user.userId === lastDisconnectedPeer)) {
    clearLastDisconnectedPeer();
  }

  const previousTarget = elements.targetInput.value.trim();
  const activeTarget = [...selectedTargets][0] ?? '';

  elements.peerList.replaceChildren();

  if (others.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'peer-list__empty';
    empty.textContent = 'No hay otros usuarios conectados.';
    elements.peerList.append(empty);
  }

  for (const user of others) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'peer-chip';
    chip.dataset.userId = user.userId;
    chip.setAttribute('aria-pressed', String(selectedTargets.has(user.userId)));
    chip.title =
      `Click: solo ${user.userId}; Ctrl/Cmd+click: añadir o quitar (nodo ${user.node})`;

    const name = document.createElement('span');
    name.textContent = user.userId;

    const node = document.createElement('span');
    node.className = 'peer-chip__node';
    node.textContent = user.node;

    const p2pDot = document.createElement('span');
    const dotState = p2pStates.get(user.userId) ?? 'new';
    p2pDot.className = 'p2p-dot';
    p2pDot.dataset.state = dotState;
    p2pDot.title = P2P_STATE_LABELS[dotState] ?? dotState;

    chip.append(name, node, p2pDot);
    chip.addEventListener('click', (event) => selectTarget(user.userId, event));

    elements.peerList.append(chip);
  }

  elements.targetInput.value = activeTarget;
  elements.selectedTargetsLabel.textContent =
    selectedTargets.size > 0 ? `para: ${[...selectedTargets].join(', ')}` : 'Selecciona destinatarios';

  renderActiveP2PState();

  if (previousTarget !== activeTarget) {
    renderConversation();
  }

  for (const target of selectedTargets) preparePeerForTarget(target);
}

function selectTarget(userId, event) {
  if (event.ctrlKey || event.metaKey) {
    if (selectedTargets.has(userId)) selectedTargets.delete(userId);
    else selectedTargets.add(userId);
  } else if (selectedTargets.has(userId)) {
    selectedTargets.delete(userId);
  } else {
    selectedTargets.clear();
    selectedTargets.add(userId);
  }

  persistSelectedTargets();
  renderDirectory();
  renderConversation();
  renderActiveP2PState();
  elements.input.focus();
}

function renderPeerStatus(peers) {
  const connected = Array.isArray(peers) ? peers : [];

  elements.peerStatus.dataset.state = connected.length > 0 ? 'connected' : 'local';
  elements.peerLabel.textContent =
    connected.length > 0 ? `Enlaces: ${connected.join(', ')}` : 'Sin enlaces';
}

function setControlLabel(button, label) {
  for (const child of button.childNodes) {
    if (child.nodeType !== Node.TEXT_NODE || !child.textContent.trim()) continue;
    child.textContent = label;
    return;
  }
}

function updateRemoteVideoTile(video, target, stream) {
  const tile = video.closest('.video-tile');
  const placeholder = tile.querySelector('.video-placeholder');
  const videoTrack = stream.getVideoTracks().find(
    (track) => track.readyState === 'live' && !track.muted
  );

  tile.dataset.peerId = target;
  tile.setAttribute('aria-label', `Video del par ${target}`);
  tile.querySelector('.video-tile__label').textContent = target;
  placeholder.querySelector('.video-placeholder__title').textContent = target;
  placeholder.querySelector('.video-placeholder__hint').textContent = videoTrack
    ? 'Video conectado'
    : 'Esperando video';
  tile.classList.toggle('video-tile--remote-active', Boolean(videoTrack));
}

function createRemoteVideo(target) {
  const tile = elements.remoteVideoTemplate.content.firstElementChild.cloneNode(true);
  const video = tile.querySelector('video');
  tile.setAttribute('aria-label', `Video del par ${target}`);
  tile.querySelector('.video-placeholder__title').textContent = target;
  tile.querySelector('.video-tile__label').textContent = target;
  elements.remoteVideos.append(tile);
  video.dataset.peerId = target;
  remoteVideoElements.set(target, video);
  updateVideoLayout();
  return video;
}

function showRemoteVideo(target, stream) {
  const video = remoteVideoElements.get(target) ?? createRemoteVideo(target);
  video.srcObject = stream;
  updateRemoteVideoTile(video, target, stream);

  const playPromise = video.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch((error) => {
      console.warn(`No se pudo reproducir el video remoto de ${target}:`, error);
    });
  }
  setCallVisualState(target, 'in-call');
}

function resetRemoteVideo(video) {
  const tile = video.closest('.video-tile');
  video.srcObject = null;
  delete video.dataset.peerId;
  tile.remove();
  updateVideoLayout();
}

function removeRemoteVideo(target) {
  const video = remoteVideoElements.get(target);
  if (!video) return;

  remoteVideoElements.delete(target);
  resetRemoteVideo(video);
  if (!callTargets.has(target)) setCallVisualState(target, 'idle');
}

function handleRemoteTrack(target, stream) {
  const hasLiveVideo = stream.getVideoTracks().some(
    (track) => track.readyState === 'live' && !track.muted
  );
  if (!hasLiveVideo) {
    setCallVisualState(target, 'in-call');
    removeRemoteVideo(target);
    return;
  }

  showRemoteVideo(target, stream);
}

function updateLocalPreview() {
  if (!localStream) return;
  Media.attachLocalVideo(elements.localVideo, localStream);
  localVideoTile.classList.add('video-tile--local-active');
  setControlLabel(elements.testCamera, 'Detener cámara');
  updateVideoLayout();
}

async function ensureLocalStream() {
  if (localStream) return localStream;
  if (!mediaRequest) mediaRequest = Media.getUserMedia();

  try {
    localStream = await mediaRequest;
    updateLocalPreview();
    return localStream;
  } finally {
    mediaRequest = null;
  }
}

function stopLocalStream() {
  if (localStream) Media.stopStream(localStream);
  localStream = null;
  elements.localVideo.srcObject = null;
  localVideoTile.classList.remove('video-tile--local-active');
  updateVideoLayout();
  setControlLabel(elements.testCamera, 'Probar cámara');
  setControlLabel(elements.muteButton, 'Mutear');
  setControlLabel(elements.cameraButton, 'Apagar cámara');
}

function setCallControls(active) {
  elements.callButton.disabled = !mediaSupported;
  elements.hangupButton.disabled = !active;
  elements.muteButton.disabled = !active || !localStream;
  elements.cameraButton.disabled = !active || !localStream;
  elements.testCamera.disabled = !mediaSupported || active;

  const audioEnabled = Media.getAudioTrack(localStream)?.enabled !== false;
  const cameraEnabled = Media.getVideoTrack(localStream)?.enabled !== false;
  setControlLabel(elements.callButton, active ? 'Añadir a llamada' : 'Iniciar llamada');
  setControlLabel(elements.muteButton, audioEnabled ? 'Mutear' : 'Activar micrófono');
  setControlLabel(elements.cameraButton, cameraEnabled ? 'Apagar cámara' : 'Encender cámara');
  setControlLabel(elements.testCamera, localStream ? 'Detener cámara' : 'Probar cámara');
  elements.muteButton.title = audioEnabled ? 'Mutear micrófono' : 'Activar micrófono';
  elements.cameraButton.title = cameraEnabled ? 'Apagar cámara' : 'Encender cámara';

  elements.callButton.title = active
    ? 'Añadir los peers seleccionados a la llamada'
    : 'Iniciar una llamada con los peers seleccionados';
}

function registerRemoteTrackHandler(target) {
  onRemoteTrack(target, handleRemoteTrack);
}

// ------------------------------------------------------------- WebRTC P2P

function onWelcome(message) {
  registered = true;
  if (readPendingUserIdChange()) clearPendingUserIdChange();
  elements.nodeName.textContent = message.node || '…';
  setConnectionState('online');
  onPresence(message);

  addSystemMessage(
    hasConnected
      ? `Sesión restablecida como ${message.userId} en ${message.node}.`
      : `Conectado como ${message.userId} en ${message.node}.`
  );

  hasConnected = true;
  offlineNotified = false;
  elements.input.focus();
}

function onPresence(message) {
  directory = Array.isArray(message.users) ? message.users : [];
  const onlineTargets = new Set(
    directory.filter((user) => user.userId !== senderId).map((user) => user.userId)
  );
  const disconnectedCallTargets = [...callTargets].filter((target) => !onlineTargets.has(target));
  const disconnectedVideoTargets = [...remoteVideoElements.keys()].filter(
    (target) => !onlineTargets.has(target)
  );
  let selectionChanged = false;
  for (const target of selectedTargets) {
    if (!onlineTargets.has(target)) {
      selectedTargets.delete(target);
      selectionChanged = true;
    }
  }
  if (selectionChanged) persistSelectedTargets();

  reconcilePeerConnections();
  for (const target of disconnectedCallTargets) {
    callTargets.delete(target);
    setCallVisualState(target, 'idle');
  }
  for (const target of disconnectedVideoTargets) removeRemoteVideo(target);
  if (disconnectedCallTargets.length > 0 && callTargets.size === 0) {
    stopLocalStream();
    setCallControls(false);
  }

  for (const user of directory) {
    if (user.userId !== senderId) registerRemoteTrackHandler(user.userId);
  }

  renderDirectory();
  renderPeerStatus(message.peers);
}

function handleIncomingMessage(raw) {
  if (typeof raw !== 'string') return;

  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return;
  }

  if (!message || typeof message !== 'object') return;

  switch (message.type) {
    case 'welcome':
      onWelcome(message);
      break;
    case 'presence':
      onPresence(message);
      break;
    case 'chat':
      onChat(message);
      break;
    case 'chat-ack':
      onChatAck(message);
      break;
    case 'chat-error':
      onChatError(message);
      break;
    case 'chat-multicast-ack':
      onChatMulticastAck(message);
      break;
    case 'offer':
      setCallVisualState(message.sender, 'ringing');
      onSignal(message).catch((error) => {
        logP2P(`Señal ${message.type} fallida: ${error.message}`);
        setCallVisualState(message.sender, 'idle');
      });
      break;
    case 'answer':
      setCallVisualState(message.sender, 'in-call');
      onSignal(message).catch((error) => {
        logP2P(`Señal ${message.type} fallida: ${error.message}`);
      });
      break;
    case 'candidate':
      onSignal(message).catch((error) => {
        logP2P(`Señal ${message.type} fallida: ${error.message}`);
      });
      break;
    case 'signal-error':
      onSignalError(message);
      break;
    case 'error':
      if (message.code === 'duplicate-user-id') {
        registrationRejected = true;
        const previousId = readPendingUserIdChange();
        if (previousId) {
          writeStorage(USER_STORAGE_KEY, previousId);
          if (readStorage(USER_STORAGE_KEY) === previousId) {
            clearPendingUserIdChange();
            window.alert(
              `No se puede asignar el ID "${senderId}" porque ya está ocupado. ` +
                `Se conserva "${previousId}".`
            );
            window.location.reload();
            return;
          }
        }

        window.alert(`No se puede asignar el ID "${senderId}" porque ya está ocupado.`);
      }
      addSystemMessage(`Error del servidor: ${message.detail || message.code}`);
      break;
    default:
      break;
  }
}

// ------------------------------------------------------------- Conexión WS

function connect() {
  window.clearTimeout(reconnectTimer);
  reconnectTimer = null;
  setConnectionState('connecting');

  socket = new WebSocket(WS_URL);

  socket.addEventListener('open', () => {
    registered = false;
    socket.send(JSON.stringify({ type: 'register', userId: senderId }));
  });

  socket.addEventListener('message', (event) => {
    handleIncomingMessage(event.data);
  });

  socket.addEventListener('close', () => {
    registered = false;

    if (isUnloading) return;

    setConnectionState('offline');
    if (registrationRejected) return;

    // Sin WebSocket no hay señalización: se cierran y limpian todas las pc.
    const hadActiveCall = callTargets.size > 0;
    closeAllPeerConnections();
    callTargets.clear();
    for (const target of [...remoteVideoElements.keys()]) removeRemoteVideo(target);
    callStates.clear();
    updateVideoLayout();
    if (hadActiveCall) {
      stopLocalStream();
      setCallControls(false);
      updateVideoLayout();
    }

    directory = [];
    renderDirectory();
    renderPeerStatus([]);

    if (!offlineNotified) {
      addSystemMessage('Sin conexión con el servidor. Reintentando…');
      offlineNotified = true;
    }

    reconnectTimer = window.setTimeout(connect, RECONNECT_DELAY_MS);
  });

  socket.addEventListener('error', () => {
    if (!isUnloading) {
      setConnectionState('offline');
    }
  });
}

// ----------------------------------------------------------------- Eventos


configureSignaling({ senderId, getSocket: () => socket, normalizeUserId });
configureWebRTC({
  elements,
  senderId,
  iceServers: ICE_SERVERS,
  getSocket: () => socket,
  isRegistered: () => registered,
  getDirectory: () => directory,
  sendSignal,
  onChat,
});
configureChat({
  elements,
  senderId,
  getSocket: () => socket,
  isRegistered: () => registered,
  normalizeUserId,
});

if (!mediaSupported) {
  addSystemMessage(
    'Tu navegador no soporta captura de medios o no estás en un contexto seguro (HTTPS o localhost)'
  );
  elements.testCamera.disabled = true;
  elements.testCamera.title =
    'La captura requiere un navegador compatible y un contexto seguro (HTTPS o localhost)';
}

setCallControls(false);
updateVideoLayout();
new MutationObserver(updateVideoLayout).observe(elements.remoteVideos, {
  childList: true,
  subtree: true,
});

elements.testCamera.addEventListener('click', async () => {
  if (localStream) {
    stopLocalStream();
    return;
  }

  elements.testCamera.disabled = true;
  try {
    await ensureLocalStream();
  } catch (error) {
    addSystemMessage(error.message);
  } finally {
    elements.testCamera.disabled = !mediaSupported || callTargets.size > 0;
  }
});

elements.callButton.addEventListener('click', async () => {
  const targets = [...selectedTargets].filter((target) => target !== senderId);
  if (targets.length === 0) {
    addSystemMessage('Selecciona al menos un peer antes de iniciar la llamada.');
    return;
  }

  elements.callButton.disabled = true;
  elements.testCamera.disabled = true;
  try {
    await ensureLocalStream();

    for (const target of targets) {
      try {
        registerRemoteTrackHandler(target);
        addLocalTracks(target, localStream);
        callTargets.add(target);
        setCallVisualState(target, 'in-call');
      } catch (error) {
        addSystemMessage(`No se pudo iniciar la llamada con ${target}: ${error.message}`);
      }
    }
  } catch (error) {
    addSystemMessage(error.message);
  } finally {
    setCallControls(callTargets.size > 0);
  }
});

elements.hangupButton.addEventListener('click', () => {
  for (const target of callTargets) {
    try {
      removeLocalTracks(target);
    } catch (error) {
      logP2P(`No se pudieron quitar los tracks locales de ${target}: ${error.message}`);
    }
  }

  callTargets.clear();
  for (const target of [...callStates.keys()]) setCallVisualState(target, 'idle');
  for (const target of [...remoteVideoElements.keys()]) removeRemoteVideo(target);
  stopLocalStream();
  setCallControls(false);
});

elements.muteButton.addEventListener('click', () => {
  const enabled = Media.toggleTrack(Media.getAudioTrack(localStream));
  if (enabled === null) {
    addSystemMessage('No hay un track de audio local para mutear.');
    return;
  }

  setControlLabel(elements.muteButton, enabled ? 'Mutear' : 'Activar micrófono');
  elements.muteButton.title = enabled ? 'Mutear micrófono' : 'Activar micrófono';
});

elements.cameraButton.addEventListener('click', () => {
  const enabled = Media.toggleTrack(Media.getVideoTrack(localStream));
  if (enabled === null) {
    addSystemMessage('No hay un track de video local para apagar.');
    return;
  }

  setControlLabel(elements.cameraButton, enabled ? 'Apagar cámara' : 'Encender cámara');
  elements.cameraButton.title = enabled ? 'Apagar cámara' : 'Encender cámara';
});

loadConversations();
loadSelectedTargets();

elements.userId.textContent = senderId;

const queryTarget = normalizeUserId(new URLSearchParams(window.location.search).get('target'));
if (queryTarget) {
  selectedTargets.clear();
  selectedTargets.add(queryTarget);
  persistSelectedTargets();
}

elements.changeUser.addEventListener('click', () => {
  const next = window.prompt('Nuevo identificador de usuario', senderId);
  if (next === null) return;

  const normalized = normalizeUserId(next);

  if (!normalized) {
    window.alert(
      'Usa solo letras, números, punto, guion o guion bajo (máximo ' +
        `${MAX_USER_ID_LENGTH} caracteres).`
    );
    return;
  }

  if (normalized === senderId) return;

  if (directory.some((user) => user.userId === normalized)) {
    window.alert(`No se puede asignar el ID "${normalized}" porque ya está ocupado.`);
    return;
  }

  if (!savePendingUserIdChange(senderId)) return;
  writeStorage(USER_STORAGE_KEY, normalized);
  if (readStorage(USER_STORAGE_KEY) !== normalized) {
    clearPendingUserIdChange();
    window.alert('No se pudo guardar el nuevo identificador. No se realizó el cambio.');
    return;
  }
  window.location.reload();
});

elements.form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (selectedTargets.size === 0) {
    addSystemMessage('Selecciona un destinatario.');
    return;
  }

  sendMessage({ text: elements.input.value, targets: [...selectedTargets] });
});
elements.clearHistory.addEventListener('click', clearHistory);

window.addEventListener('beforeunload', () => {
  isUnloading = true;
  window.clearTimeout(reconnectTimer);
  for (const target of callTargets) {
    try {
      removeLocalTracks(target);
    } catch (error) {
      logP2P(`No se pudieron quitar los tracks locales de ${target} al cerrar: ${error.message}`);
    }
  }
  if (localStream) Media.stopStream(localStream);
  closeAllPeerConnections();
  socket?.close();
});

renderDirectory();
connect();
