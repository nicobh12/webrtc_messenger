'use strict';

import * as Media from './media.js';
import * as FileTransfer from './fileTransfer.js';
import { ICE_SERVERS, configureSignaling, onSignal, onSignalError, sendSignal } from './signaling.js';
import {
  P2P_STATE_LABELS,
  clearLastDisconnectedPeer,
  closeAllPeerConnections,
  configureWebRTC,
  addLocalTracks,
  ensurePeerConnection,
  onRemoteTrack,
  lastDisconnectedPeer,
  logP2P,
  p2pStates,
  preparePeerForTarget,
  reconcilePeerConnections,
  removeLocalTracks,
  replaceVideoTrack,
  renderActiveP2PState,
  waitForDataChannel,
} from './webrtc.js';
import {
  appendFileMessage,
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
  acceptCallButton: document.getElementById('accept-call'),
  rejectCallButton: document.getElementById('reject-call'),
  startCallButton: document.getElementById('start-call'),
  hangupButton: document.getElementById('hangup'),
  muteButton: document.getElementById('btn-mute'),
  cameraButton: document.getElementById('btn-camera'),
  toggleScreenButton: document.getElementById('toggle-screen'),
  fileInput: document.getElementById('file-input'),
  attachFileButton: document.getElementById('attach-file'),
  attachmentPreview: document.getElementById('attachment-preview'),
  fileTransfers: document.getElementById('file-transfers'),
  fileTransferTemplate: document.getElementById('file-transfer-template'),
};
const localVideoTile = elements.localVideo.closest('.video-tile');
const remoteVideoElements = new Map();
const callStates = new Map();
const mediaSupported = Media.isSupported();

function updateVideoLayout() {
  const remoteCount = elements.remoteVideos.querySelectorAll('video').length;
  const hasIncomingCall = incomingInviteFrom !== null;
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

  elements.incomingCallFrom.textContent = incomingInviteFrom ?? '';
  localVideoTile.classList.toggle(
    'video-tile--local-visible',
    Boolean(localStream) || activePeer !== null || incomingInviteFrom !== null
  );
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
let activePeer = null;
let screenStream = null;
let cameraTrackBackup = null;
let isSharingScreen = false;
let isStartingScreenShare = false;
let isStoppingScreenShare = false;
let screenShareStopPromise = null;
let isHangingUp = false;
let incomingInviteFrom = null;
let isAcceptingCall = false;
let isStartingCall = false;
let callStartAttempt = 0;
let isSendingFiles = false;
let attachmentSequence = 0;
const selectedAttachments = [];
const fileTransferEntries = new Map();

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
  updateCallUI();
  updateComposerControls();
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
  updateComposerControls();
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

function formatFileSize(size) {
  if (size < 1024) return `${size} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = size / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

function formatTransferSpeed(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s';
  return `${formatFileSize(bytesPerSecond)}/s`;
}

function createFileTransferEntry({ target, name, size, direction }) {
  const card = elements.fileTransferTemplate.content.firstElementChild.cloneNode(true);
  const entry = {
    target,
    name,
    size,
    direction,
    card,
    progress: card.querySelector('progress'),
    percent: card.querySelector('.file-transfer__percent'),
    speed: card.querySelector('.file-transfer__speed'),
    status: card.querySelector('.file-transfer__status'),
    hash: card.querySelector('.file-transfer__hash'),
    download: card.querySelector('.file-transfer__download'),
    lastProgressAt: performance.now(),
    lastLoaded: 0,
  };

  card.querySelector('.file-transfer__name').textContent = name;
  card.querySelector('.file-transfer__size').textContent = formatFileSize(size);
  card.dataset.state = 'sending';
  elements.fileTransfers.prepend(card);
  return entry;
}

function setFileTransferProgress(entry, loaded, total, speedLoaded = loaded) {
  const percent = total === 0 ? 100 : Math.min(100, Math.round((loaded / total) * 100));
  const now = performance.now();
  const elapsedSeconds = Math.max((now - entry.lastProgressAt) / 1000, 0.001);
  const speed = (speedLoaded - entry.lastLoaded) / elapsedSeconds;

  entry.progress.value = percent;
  entry.percent.textContent = `${percent}%`;
  entry.speed.textContent = formatTransferSpeed(speed);
  entry.lastProgressAt = now;
  entry.lastLoaded = speedLoaded;
}

function updateComposerControls() {
  const hasContent = Boolean(elements.input.value.trim()) || selectedAttachments.length > 0;
  elements.sendButton.disabled = !registered || !hasContent;
  elements.attachFileButton.disabled = !registered || isSendingFiles;
  elements.fileInput.disabled = !registered || isSendingFiles;
}

function renderAttachmentPreview() {
  elements.attachmentPreview.replaceChildren();
  elements.attachmentPreview.hidden = selectedAttachments.length === 0;

  for (const attachment of selectedAttachments) {
    const chip = document.createElement('span');
    chip.className = 'attachment-chip';

    const name = document.createElement('span');
    name.className = 'attachment-chip__name';
    name.title = attachment.file.name;
    name.textContent = attachment.file.name;

    const size = document.createElement('span');
    size.className = 'attachment-chip__size';
    size.textContent = formatFileSize(attachment.file.size);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'attachment-chip__remove';
    remove.setAttribute('aria-label', `Quitar ${attachment.file.name}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      const index = selectedAttachments.findIndex((item) => item.id === attachment.id);
      if (index !== -1) selectedAttachments.splice(index, 1);
      renderAttachmentPreview();
    });

    chip.append(name, size, remove);
    elements.attachmentPreview.append(chip);
  }

  updateComposerControls();
}

function addSelectedFiles(files) {
  for (const file of files) {
    if (file.size > FileTransfer.MAX_FILE_SIZE) {
      addSystemMessage(`"${file.name}" supera el límite de 50 MB y no se adjuntó.`);
      continue;
    }
    selectedAttachments.push({ id: ++attachmentSequence, file });
  }
  elements.fileInput.value = '';
  renderAttachmentPreview();
}

async function sendSelectedFiles(files, targets) {
  isSendingFiles = true;
  updateComposerControls();
  try {
    const channels = new Map();
    const channelFailures = new Map();
    await Promise.all(
      targets.map(async (target) => {
        try {
          const channel = await waitForDataChannel(target, 10000);
          if (!channel || channel.readyState !== 'open') {
            throw new Error(`No se pudo abrir el canal P2P con ${target}.`);
          }
          channels.set(target, channel);
        } catch (error) {
          channelFailures.set(target, error);
        }
      })
    );

    for (const file of files) {
      const entry = createFileTransferEntry({
        target: targets.join(', '),
        name: file.name,
        size: file.size,
        direction: 'sent',
      });
      const targetProgress = new Map(
        targets.map((target) => [
          target,
          {
            loaded: 0,
            done: false,
            error: channelFailures.get(target) ?? null,
            transferId: null,
          },
        ])
      );
      const successfulTargets = [];
      const failedTargetNames = [];

      for (const [target, error] of channelFailures) {
        targetProgress.get(target).done = true;
        failedTargetNames.push(target);
        addSystemMessage(`No se pudo preparar el envío a ${target}: ${error.message}`);
      }

      const updateAggregate = () => {
        const states = [...targetProgress.values()];
        const actualLoaded = states.reduce((sum, state) => sum + state.loaded, 0);
        const total = file.size === 0 ? targets.length : file.size * targets.length;
        const aggregateLoaded =
          file.size === 0 ? successfulTargets.length : actualLoaded;
        setFileTransferProgress(entry, aggregateLoaded, total, actualLoaded);

        const completeCount = states.filter((state) => state.done).length;
        entry.status.textContent =
          completeCount === targets.length
            ? `${successfulTargets.length}/${targets.length} enviados`
            : `Enviando a ${completeCount}/${targets.length} destinatarios`;
      };

      updateAggregate();
      await Promise.all(
        [...channels].map(async ([target, channel]) => {
          const state = targetProgress.get(target);
          const result = await FileTransfer.sendFile({
            file,
            target,
            channel,
            onMeta: ({ transferId, hash }) => {
              state.transferId = transferId;
              fileTransferEntries.set(`${target}:${transferId}`, entry);
              entry.hash.textContent = `SHA-256: ${hash}`;
              updateAggregate();
            },
            onProgress: ({ loaded }) => {
              state.loaded = loaded;
              updateAggregate();
            },
            onComplete: ({ transferId, hash }) => {
              state.transferId = transferId;
              state.loaded = file.size;
              state.done = true;
              successfulTargets.push(target);
              entry.hash.textContent = `SHA-256: ${hash}`;
              updateAggregate();
            },
            onError: (error) => {
              state.done = true;
              state.error = error;
              failedTargetNames.push(target);
              addSystemMessage(`Error al enviar "${file.name}" a ${target}: ${error.message}`);
              updateAggregate();
            },
          });

          if (!result && !state.error) {
            state.done = true;
            state.error = new Error('La transferencia no se completó.');
            failedTargetNames.push(target);
            updateAggregate();
          }
        })
      );

      const failedTargets = [...new Set(failedTargetNames)];
      entry.card.dataset.state = failedTargets.length === 0 ? 'verified' : 'error';
      entry.status.textContent =
        `${successfulTargets.length}/${targets.length} enviados` +
        (failedTargets.length ? ` · fallo con ${failedTargets.join(', ')}` : '');

      for (const target of targets) {
        const state = targetProgress.get(target);
        appendFileMessage(target, {
          direction: 'outgoing',
          fileName: file.name,
          fileSize: file.size,
          verified: successfulTargets.includes(target),
          transferId: state.transferId,
          timestamp: Date.now(),
          targets,
          completedTargets: successfulTargets,
          failedTargets,
        });
      }
    }
  } finally {
    isSendingFiles = false;
    updateComposerControls();
  }
}

function onFileMeta({ target, transferId, name, size, mime, hash }) {
  const key = `${target}:${transferId}`;
  let entry = fileTransferEntries.get(key);
  if (!entry) {
    entry = createFileTransferEntry({ target, name, size, direction: 'received' });
    fileTransferEntries.set(key, entry);
  }
  entry.mime = mime;
  entry.hash.textContent = `SHA-256: ${hash ?? ''}`;
  entry.status.textContent = 'Recibiendo';
}

function onFileChunk({ target, transferId, received, total }) {
  const entry = fileTransferEntries.get(`${target}:${transferId}`);
  if (!entry) return;
  setFileTransferProgress(entry, received, total);
  entry.status.textContent = 'Recibiendo';
}

function onFileEnd({ target, transferId, blob, hash, verified, name, size }) {
  const key = `${target}:${transferId}`;
  let entry = fileTransferEntries.get(key);
  if (!entry) {
    entry = createFileTransferEntry({ target, name, size, direction: 'received' });
    fileTransferEntries.set(key, entry);
  }

  entry.hash.textContent = `SHA-256 ${verified ? 'verificado' : 'no coincide'}: ${hash}`;
  if (!verified) {
    entry.card.dataset.state = 'error';
    entry.status.textContent = 'Error de integridad; no se habilitó la descarga';
    addSystemMessage(`El archivo "${name}" de ${target} no superó la verificación SHA-256.`);
    return;
  }

  setFileTransferProgress(entry, size, size);
  entry.card.dataset.state = 'verified';
  entry.status.textContent = 'Verificado';
  entry.download.href = URL.createObjectURL(blob);
  entry.download.download = name;
  entry.download.hidden = false;
  appendFileMessage(target, {
    direction: 'incoming',
    fileName: name,
    fileSize: size,
    verified: true,
    transferId,
    timestamp: Date.now(),
    sender: target,
  });
  addSystemMessage(`Archivo "${name}" recibido de ${target} y verificado.`);
}

function onFileError(error, { target, transferId } = {}) {
  const entry = transferId ? fileTransferEntries.get(`${target}:${transferId}`) : null;
  if (entry) {
    entry.card.dataset.state = 'error';
    entry.status.textContent = error.message;
  }
  addSystemMessage(`Error en transferencia de archivo${target ? ` con ${target}` : ''}: ${error.message}`);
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
}

function handleRemoteTrack(target, stream) {
  const hasLiveVideo = stream.getVideoTracks().some(
    (track) => track.readyState === 'live' && !track.muted
  );
  if (!hasLiveVideo) {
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
  updateCallUI();
}

// replaceTrack conserva un único flujo de video y evita otra oferta SDP.
// addTrack permitiría cámara y pantalla simultáneas, pero requiere renegociar
// y aumenta el ancho de banda; aquí son mutuamente exclusivas. El audio de
// pantalla puede añadirse con getDisplayMedia({ video: true, audio: true }).
async function startScreenShare() {
  if (!activePeer || callStates.get(activePeer) !== 'in-call') {
    addSystemMessage('Inicia una llamada antes de compartir pantalla');
    return;
  }
  if (isStartingScreenShare || isSharingScreen || isStoppingScreenShare) return;
  if (!Media.isDisplaySupported()) {
    addSystemMessage('Tu navegador no soporta compartir pantalla');
    return;
  }

  const target = activePeer;
  let capturedStream = null;
  let cameraTrack = null;
  let replacedVideo = false;
  isStartingScreenShare = true;
  updateCallUI();

  try {
    capturedStream = await Media.getDisplayMedia();
    if (activePeer !== target || callStates.get(target) !== 'in-call') {
      Media.stopStream(capturedStream);
      return;
    }

    const screenTrack = Media.getScreenTrack(capturedStream);
    if (!screenTrack) {
      Media.stopStream(capturedStream);
      addSystemMessage('No se obtuvo pista de pantalla');
      return;
    }

    cameraTrack = Media.getVideoTrack(localStream);
    if (!cameraTrack) {
      Media.stopStream(capturedStream);
      addSystemMessage('No se encontró pista de cámara para restaurar');
      return;
    }

    const replaced = await replaceVideoTrack(target, screenTrack);
    if (!replaced) {
      Media.stopStream(capturedStream);
      addSystemMessage('No se pudo reemplazar el video');
      return;
    }
    replacedVideo = true;

    if (activePeer !== target || callStates.get(target) !== 'in-call') {
      await replaceVideoTrack(target, cameraTrack);
      Media.stopStream(capturedStream);
      return;
    }

    screenStream = capturedStream;
    cameraTrackBackup = cameraTrack;
    isSharingScreen = true;
    Media.attachLocalVideo(elements.localVideo, screenStream);
    Media.onScreenEnded(screenTrack, () => {
      stopScreenShare().catch((error) => {
        addSystemMessage(`No se pudo detener la pantalla compartida: ${error.message}`);
      });
    });
    if (screenTrack.readyState === 'ended') await stopScreenShare();
    updateVideoLayout();
  } catch (error) {
    if (
      replacedVideo &&
      cameraTrack &&
      activePeer === target &&
      callStates.get(target) === 'in-call'
    ) {
      try {
        await replaceVideoTrack(target, cameraTrack);
      } catch (restoreError) {
        addSystemMessage(`No se pudo restaurar la cámara: ${restoreError.message}`);
      }
    }
    if (capturedStream && capturedStream !== screenStream) {
      Media.stopStream(capturedStream);
    }
    addSystemMessage(error.message);
  } finally {
    isStartingScreenShare = false;
    updateCallUI();
  }
}

async function stopScreenShare() {
  if (screenShareStopPromise) return screenShareStopPromise;
  if (!isSharingScreen) return;

  const streamToStop = screenStream;
  const trackToRestore = cameraTrackBackup;
  const target = activePeer;
  isSharingScreen = false;
  isStoppingScreenShare = true;
  screenStream = null;
  cameraTrackBackup = null;
  updateCallUI();

  screenShareStopPromise = (async () => {
    try {
      if (target && trackToRestore) {
        const restored = await replaceVideoTrack(target, trackToRestore);
        if (
          !restored &&
          activePeer === target &&
          callStates.get(target) === 'in-call' &&
          directory.some((user) => user.userId === target)
        ) {
          addSystemMessage('No se pudo restaurar la cámara en la llamada');
        }
      }
    } catch (error) {
      if (
        activePeer === target &&
        callStates.get(target) === 'in-call' &&
        directory.some((user) => user.userId === target)
      ) {
        addSystemMessage(`No se pudo restaurar la cámara: ${error.message}`);
      }
    } finally {
      if (streamToStop) Media.stopStream(streamToStop);
      if (localStream) {
        Media.attachLocalVideo(elements.localVideo, localStream);
      } else {
        elements.localVideo.srcObject = null;
      }
      isStoppingScreenShare = false;
      updateVideoLayout();
      updateCallUI();
    }
  })();

  try {
    await screenShareStopPromise;
  } finally {
    screenShareStopPromise = null;
  }
}

function updateCallUI() {
  const state = activePeer ? callStates.get(activePeer) : 'idle';
  const isCalling = state === 'calling';
  const isInCall = state === 'in-call';
  const isIncoming = incomingInviteFrom !== null;

  const audioEnabled = Media.getAudioTrack(localStream)?.enabled !== false;
  const cameraEnabled = Media.getVideoTrack(localStream)?.enabled !== false;
  elements.startCallButton.hidden = isInCall || isIncoming;
  elements.startCallButton.disabled =
    !mediaSupported || (!registered && !isCalling) || isStartingCall;
  elements.startCallButton.classList.toggle('is-calling', isCalling);
  elements.startCallButton.setAttribute('aria-busy', String(isCalling));
  setControlLabel(
    elements.startCallButton,
    isCalling ? 'Cancelar llamada' : 'Iniciar videollamada'
  );
  elements.startCallButton.title = isCalling
    ? 'Cancelar la llamada pendiente'
    : 'Iniciar una videollamada con el destinatario seleccionado';

  elements.hangupButton.hidden = !isInCall;
  elements.hangupButton.disabled = !isInCall || isHangingUp;
  elements.toggleScreenButton.hidden = !isInCall;
  elements.toggleScreenButton.disabled =
    !isInCall || isStartingScreenShare || isStoppingScreenShare;
  elements.toggleScreenButton.classList.toggle('is-sharing', isSharingScreen);
  elements.acceptCallButton.disabled = isAcceptingCall;
  elements.rejectCallButton.disabled = false;
  elements.muteButton.disabled = !isInCall || !localStream;
  elements.cameraButton.disabled = !isInCall || !localStream;
  elements.testCamera.disabled =
    !mediaSupported || isStartingCall || isCalling || isInCall || isIncoming;

  setControlLabel(elements.muteButton, audioEnabled ? 'Mutear' : 'Activar micrófono');
  setControlLabel(elements.cameraButton, cameraEnabled ? 'Apagar cámara' : 'Encender cámara');
  setControlLabel(elements.testCamera, localStream ? 'Detener cámara' : 'Probar cámara');
  setControlLabel(
    elements.toggleScreenButton,
    isSharingScreen ? 'Dejar de compartir' : 'Compartir pantalla'
  );
  elements.muteButton.title = audioEnabled ? 'Mutear micrófono' : 'Activar micrófono';
  elements.cameraButton.title = cameraEnabled ? 'Apagar cámara' : 'Encender cámara';
  elements.toggleScreenButton.title = isSharingScreen
    ? 'Dejar de compartir pantalla'
    : 'Compartir pantalla durante la llamada';
}

function registerRemoteTrackHandler(target) {
  onRemoteTrack(target, handleRemoteTrack);
}

function isBusy() {
  return (
    activePeer !== null ||
    [...callStates.values()].some((state) => state === 'calling' || state === 'in-call')
  );
}

function sendCallControl(type, target, details = {}) {
  if (!registered || !socket || socket.readyState !== WebSocket.OPEN) {
    addSystemMessage('No hay conexión de señalización para controlar la llamada.');
    return false;
  }

  try {
    socket.send(JSON.stringify({ type, target, ...details }));
    return true;
  } catch (error) {
    addSystemMessage(`No se pudo enviar el control de llamada: ${error.message}`);
    return false;
  }
}

function clearRemoteVideos() {
  for (const target of [...remoteVideoElements.keys()]) removeRemoteVideo(target);
}

async function startCall(target) {
  const peerId = normalizeUserId(target);
  if (!peerId || peerId === senderId) {
    addSystemMessage('Selecciona un destinatario válido para la llamada.');
    return;
  }

  if (
    (callStates.get(peerId) ?? 'idle') !== 'idle' ||
    isBusy() ||
    incomingInviteFrom !== null ||
    isStartingCall
  ) {
    addSystemMessage('Ya estás en una llamada.');
    return;
  }

  if (!registered || !mediaSupported) {
    addSystemMessage('No se puede iniciar la llamada mientras no haya conexión o medios disponibles.');
    return;
  }

  const attempt = ++callStartAttempt;
  isStartingCall = true;
  updateCallUI();
  try {
    await ensureLocalStream();
  } catch (error) {
    if (attempt === callStartAttempt) {
      isStartingCall = false;
      updateCallUI();
    }
    addSystemMessage(error.message);
    return;
  }

  if (attempt !== callStartAttempt) return;
  isStartingCall = false;
  if (!registered || incomingInviteFrom !== null || activePeer !== null) {
    updateCallUI();
    return;
  }

  activePeer = peerId;
  callStates.set(peerId, 'calling');
  updateVideoLayout();
  updateCallUI();

  if (!sendCallControl('call-invite', peerId)) {
    activePeer = null;
    callStates.set(peerId, 'idle');
    stopLocalStream();
    updateCallUI();
  }
}

function cancelCall(target) {
  if (activePeer !== target || callStates.get(target) !== 'calling') return;

  sendCallControl('call-hangup', target);
  activePeer = null;
  callStates.set(target, 'idle');
  clearRemoteVideos();
  stopLocalStream();
  updateVideoLayout();
  updateCallUI();
}

function onCallInvite(message) {
  const from = normalizeUserId(message.sender);
  if (!from || from === senderId || incomingInviteFrom === from) return;

  if (isBusy() || incomingInviteFrom !== null || isStartingCall) {
    sendCallControl('call-busy', from);
    return;
  }

  incomingInviteFrom = from;
  callStates.set(from, 'ringing');
  updateVideoLayout();
  updateCallUI();
}

async function acceptCall() {
  const from = incomingInviteFrom;
  if (!from || isAcceptingCall) return;

  isAcceptingCall = true;
  updateCallUI();

  let accepted = false;
  try {
    await ensureLocalStream();
    if (incomingInviteFrom !== from) {
      if (activePeer === null) stopLocalStream();
      return;
    }

    if (!sendCallControl('call-accept', from)) {
      incomingInviteFrom = null;
      callStates.set(from, 'idle');
      stopLocalStream();
      updateVideoLayout();
      updateCallUI();
      return;
    }
    accepted = true;

    registerRemoteTrackHandler(from);
    ensurePeerConnection(from);
    addLocalTracks(from, localStream);
    incomingInviteFrom = null;
    activePeer = from;
    callStates.set(from, 'in-call');
    updateVideoLayout();
    updateCallUI();
  } catch (error) {
    sendCallControl(
      accepted ? 'call-hangup' : 'call-reject',
      from,
      accepted ? {} : { reason: 'media-error' }
    );
    try {
      removeLocalTracks(from);
    } catch (removeError) {
      logP2P(`No se pudieron limpiar los tracks de ${from}: ${removeError.message}`);
    }
    incomingInviteFrom = null;
    activePeer = null;
    callStates.set(from, 'idle');
    clearRemoteVideos();
    stopLocalStream();
    updateVideoLayout();
    updateCallUI();
    addSystemMessage(`No se pudo aceptar la llamada de ${from}: ${error.message}`);
  } finally {
    isAcceptingCall = false;
    updateCallUI();
  }
}

function rejectCall() {
  const from = incomingInviteFrom;
  if (!from) return;

  sendCallControl('call-reject', from, { reason: 'declined' });
  incomingInviteFrom = null;
  isAcceptingCall = false;
  callStates.set(from, 'idle');
  if (activePeer === null) stopLocalStream();
  updateVideoLayout();
  updateCallUI();
}

function onCallAccept(message) {
  const from = normalizeUserId(message.sender);
  if (!from || activePeer !== from || callStates.get(from) !== 'calling') return;

  try {
    registerRemoteTrackHandler(from);
    ensurePeerConnection(from);
    addLocalTracks(from, localStream);
    callStates.set(from, 'in-call');
    updateVideoLayout();
    updateCallUI();
  } catch (error) {
    sendCallControl('call-hangup', from);
    try {
      removeLocalTracks(from);
    } catch (removeError) {
      logP2P(`No se pudieron limpiar los tracks de ${from}: ${removeError.message}`);
    }
    activePeer = null;
    callStates.set(from, 'idle');
    clearRemoteVideos();
    stopLocalStream();
    updateCallUI();
    addSystemMessage(`No se pudo conectar la llamada con ${from}: ${error.message}`);
  }
}

function onCallReject(message) {
  const from = normalizeUserId(message.sender);
  if (!from || activePeer !== from || callStates.get(from) !== 'calling') return;

  activePeer = null;
  callStates.set(from, 'idle');
  stopLocalStream();
  updateCallUI();
  addSystemMessage(`${from} rechazó la llamada`);
}

function onCallBusy(message) {
  const from = normalizeUserId(message.sender);
  if (!from || activePeer !== from || callStates.get(from) !== 'calling') return;

  activePeer = null;
  callStates.set(from, 'idle');
  stopLocalStream();
  updateCallUI();
  addSystemMessage(`${from} está ocupado`);
}

async function hangupCall() {
  const target = activePeer;
  if (!target || callStates.get(target) !== 'in-call' || isHangingUp) return;

  isHangingUp = true;
  updateCallUI();
  try {
    if (isSharingScreen || screenShareStopPromise) await stopScreenShare();
    if (activePeer !== target || callStates.get(target) !== 'in-call') return;

    sendCallControl('call-hangup', target);
    try {
      removeLocalTracks(target);
    } catch (error) {
      logP2P(`No se pudieron quitar los tracks locales de ${target}: ${error.message}`);
    }

    activePeer = null;
    callStates.set(target, 'idle');
    clearRemoteVideos();
    stopLocalStream();
    updateVideoLayout();
  } finally {
    isHangingUp = false;
    updateCallUI();
  }
}

async function onCallHangup(message, { disconnected = false } = {}) {
  const from = normalizeUserId(message.sender);
  if (!from) return;

  const wasActivePeer = activePeer === from;
  const wasIncomingInvite = incomingInviteFrom === from;
  if (!wasActivePeer && !wasIncomingInvite) return;

  if (wasActivePeer && (isSharingScreen || screenShareStopPromise)) {
    callStates.set(from, 'idle');
    updateCallUI();
    await stopScreenShare();
    if (activePeer !== from && incomingInviteFrom !== from) return;
  }

  try {
    removeLocalTracks(from);
  } catch (error) {
    logP2P(`No se pudieron quitar los tracks locales de ${from}: ${error.message}`);
  }

  activePeer = null;
  incomingInviteFrom = null;
  isAcceptingCall = false;
  callStates.set(from, 'idle');
  clearRemoteVideos();
  stopLocalStream();
  updateVideoLayout();
  updateCallUI();

  if (wasActivePeer) {
    addSystemMessage(disconnected ? `${from} se desconectó` : `${from} colgó`);
  }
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
  const disconnectedActivePeer =
    activePeer && !onlineTargets.has(activePeer) ? activePeer : null;
  const disconnectedIncomingPeer =
    incomingInviteFrom && !onlineTargets.has(incomingInviteFrom) ? incomingInviteFrom : null;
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
  if (disconnectedActivePeer) {
    onCallHangup({ sender: disconnectedActivePeer }, { disconnected: true }).catch((error) => {
      addSystemMessage(`No se pudo limpiar la llamada: ${error.message}`);
    });
  } else if (disconnectedIncomingPeer) {
    incomingInviteFrom = null;
    callStates.set(disconnectedIncomingPeer, 'idle');
    updateVideoLayout();
    updateCallUI();
    addSystemMessage(`${disconnectedIncomingPeer} se desconectó`);
  }
  for (const target of disconnectedVideoTargets) removeRemoteVideo(target);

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
    case 'answer':
    case 'candidate':
      onSignal(message).catch((error) => {
        logP2P(`Señal ${message.type} fallida: ${error.message}`);
      });
      break;
    case 'call-invite':
      onCallInvite(message);
      break;
    case 'call-accept':
      onCallAccept(message);
      break;
    case 'call-reject':
      onCallReject(message);
      break;
    case 'call-hangup':
      onCallHangup(message).catch((error) => {
        addSystemMessage(`No se pudo limpiar la llamada: ${error.message}`);
      });
      break;
    case 'call-busy':
      onCallBusy(message);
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

  socket.addEventListener('close', async () => {
    registered = false;

    if (isUnloading) return;

    if (isSharingScreen || screenShareStopPromise) await stopScreenShare();
    setConnectionState('offline');
    if (registrationRejected) return;

    // Sin WebSocket no hay señalización: se cierran y limpian todas las pc.
    const hadActiveCall = activePeer !== null;
    closeAllPeerConnections();
    callStartAttempt += 1;
    isStartingCall = false;
    if (activePeer) callStates.set(activePeer, 'idle');
    if (incomingInviteFrom) callStates.set(incomingInviteFrom, 'idle');
    activePeer = null;
    incomingInviteFrom = null;
    isAcceptingCall = false;
    clearRemoteVideos();
    callStates.clear();
    if (hadActiveCall) {
      stopLocalStream();
    }
    updateVideoLayout();
    updateCallUI();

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
  onFileMeta,
  onFileChunk,
  onFileEnd,
  onFileError,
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

updateCallUI();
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
    updateCallUI();
  }
});

elements.startCallButton.addEventListener('click', async () => {
  if (activePeer && callStates.get(activePeer) === 'calling') {
    cancelCall(activePeer);
    return;
  }

  const targets = [...selectedTargets].filter((target) => target !== senderId);
  if (targets.length === 0) {
    addSystemMessage('Selecciona al menos un peer antes de iniciar la llamada.');
    return;
  }
  if (targets.length > 1) {
    addSystemMessage('Para llamada 1 a 1 selecciona un solo destinatario.');
    return;
  }

  await startCall(targets[0]);
});

elements.hangupButton.addEventListener('click', hangupCall);
elements.toggleScreenButton.addEventListener('click', () => {
  const action = isSharingScreen ? stopScreenShare() : startScreenShare();
  action.catch((error) => {
    addSystemMessage(`No se pudo cambiar la pantalla compartida: ${error.message}`);
  });
});
elements.acceptCallButton.addEventListener('click', acceptCall);
elements.rejectCallButton.addEventListener('click', rejectCall);
elements.attachFileButton.addEventListener('click', () => elements.fileInput.click());
elements.fileInput.addEventListener('change', () => addSelectedFiles([...elements.fileInput.files]));
elements.input.addEventListener('input', updateComposerControls);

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
  const files = selectedAttachments.map(({ file }) => file);
  const text = elements.input.value;
  if (!text.trim() && files.length === 0) return;

  const targets = [...selectedTargets].filter((target) => target !== senderId);
  if (targets.length === 0) {
    addSystemMessage('Selecciona al menos un destinatario.');
    return;
  }

  if (files.length > 0) {
    selectedAttachments.length = 0;
    renderAttachmentPreview();
    elements.fileInput.value = '';
    sendSelectedFiles(files, targets).catch((error) => {
      addSystemMessage(`No se pudieron procesar los archivos: ${error.message}`);
    });
  }

  if (text.trim()) {
    sendMessage({ text, targets });
    updateComposerControls();
  }
});
elements.clearHistory.addEventListener('click', clearHistory);

window.addEventListener('beforeunload', () => {
  isUnloading = true;
  window.clearTimeout(reconnectTimer);
  if (activePeer) sendCallControl('call-hangup', activePeer);
  const streamToStop = screenStream;
  screenStream = null;
  cameraTrackBackup = null;
  isSharingScreen = false;
  if (streamToStop) Media.stopStream(streamToStop);
  if (activePeer) {
    try {
      removeLocalTracks(activePeer);
    } catch (error) {
      logP2P(
        `No se pudieron quitar los tracks locales de ${activePeer} al cerrar: ${error.message}`
      );
    }
  }
  if (localStream) Media.stopStream(localStream);
  closeAllPeerConnections();
  socket?.close();
});

renderDirectory();
connect();
