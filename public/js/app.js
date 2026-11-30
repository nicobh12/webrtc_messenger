'use strict';

import * as Media from './media.js';
import * as FileTransfer from './fileTransfer.js';
import { ICE_SERVERS, configureSignaling, onSignal, onSignalError, sendSignal } from './signaling.js';
import {
  P2P_STATE_LABELS,
  clearLastDisconnectedPeer,
  closeAllPeerConnections,
  closePeerConnection,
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
  toggleParticipants: document.getElementById('toggle-participants'),
  participantsPanel: document.getElementById('participants-panel'),
  participantsList: document.getElementById('participants-list'),
  screenRow: document.getElementById('screen-row'),
  localVideo: document.getElementById('local-video'),
  remoteVideos: document.getElementById('remote-videos'),
  remoteVideoTemplate: document.getElementById('remote-video-template'),
  incomingCall: document.getElementById('incoming-call'),
  incomingCallFrom: document.getElementById('incoming-call-from'),
  incomingGroupCall: document.getElementById('incoming-group-call'),
  incomingGroupCallText: document.getElementById('incoming-group-call-text'),
  acceptGroupCallButton: document.getElementById('accept-group-call'),
  rejectGroupCallButton: document.getElementById('reject-group-call'),
  acceptCallButton: document.getElementById('accept-call'),
  rejectCallButton: document.getElementById('reject-call'),
  startCallButton: document.getElementById('start-call'),
  hangupButton: document.getElementById('hangup'),
  addParticipantButton: document.getElementById('add-participant'),
  addParticipantPanel: document.getElementById('add-participant-panel'),
  closeAddParticipantButton: document.getElementById('close-add-participant'),
  addParticipantHint: document.getElementById('add-participant-hint'),
  addParticipantList: document.getElementById('add-participant-list'),
  roomIdShare: document.getElementById('room-id-share'),
  roomIdValue: document.getElementById('room-id-value'),
  copyRoomIdButton: document.getElementById('copy-room-id'),
  joinRoomIdInput: document.getElementById('join-room-id'),
  joinRoomButton: document.getElementById('join-room'),
  joinRoomByIdButton: document.getElementById('join-room-by-id-button'),
  groupInviteChip: document.getElementById('group-invite-chip'),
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
const roomParticipants = new Map();
const pendingInvites = new Map();
const roomOwners = new Map();
const collapsedRooms = new Set();
const pendingRoomJoins = new Map();
const mediaSupported = Media.isSupported();
let activeRoom = null;
let incomingGroupInviteRoomId = null;
let pendingRoomCreate = null;
let screenSharePeers = [];
let remoteScreenSharer = null;
let bandwidthProfile = 'default';

function updateVideoLayout() {
  // En grupales, #remote-videos aloja las filas y también la tarjeta local.
  const allRemoteTiles = [...remoteVideoElements.values()]
    .map((video) => video.closest('.video-tile'))
    .filter(Boolean);
  const screenTile = allRemoteTiles.find((tile) =>
    tile.classList.contains('video-tile--screen-share')
  ) ?? null;
  const detectedSharer = screenTile?.dataset.peerId ?? null;
  if (remoteScreenSharer !== detectedSharer) {
    remoteScreenSharer = detectedSharer;
    if (remoteScreenSharer && isSharingScreen && senderId > remoteScreenSharer) {
      stopScreenShare()
        .then(() => addSystemMessage('Otro participante está compartiendo; tu compartición se detuvo.'))
        .catch((error) => {
          addSystemMessage(`No se pudo detener la pantalla compartida: ${error.message}`);
        });
    }
  }

  const remoteTiles = allRemoteTiles.filter((tile) => tile !== screenTile);
  if (screenTile) {
    elements.screenRow.hidden = false;
    if (screenTile.parentElement !== elements.screenRow) {
      elements.screenRow.replaceChildren(screenTile);
    }
  } else {
    elements.screenRow.hidden = true;
    if (elements.screenRow.firstElementChild) {
      elements.remoteVideos.append(elements.screenRow.firstElementChild);
    }
  }
  elements.videoArea.classList.toggle('video-area--screen-share', Boolean(screenTile));
  const remoteCount = allRemoteTiles.length;
  const hasIncomingCall =
    incomingInviteFrom !== null || incomingGroupInviteRoomId !== null;
  const layoutClass =
    remoteCount === 0
      ? hasIncomingCall
        ? 'video-area--incoming'
        : 'video-area--idle'
      : remoteCount === 1 && !screenTile
        ? 'video-area--one-to-one'
        : 'video-area--group';

  elements.videoArea.classList.remove(
    'video-area--idle',
    'video-area--incoming',
    'video-area--one-to-one',
    'video-area--group',
  );
  elements.videoArea.classList.add(layoutClass);
  elements.videoArea.removeAttribute('data-rows');
  elements.videoArea.removeAttribute('data-cols');

  if (layoutClass === 'video-area--group') {
    const hasLocalVideo = Boolean(localStream);
    const total = remoteTiles.length + (hasLocalVideo ? 1 : 0);
    const rowCount = total > 0
      ? total <= 4 ? Math.ceil(total / 2) : Math.ceil(total / 3)
      : 0;
    const rowSizes = Array(rowCount).fill(Math.floor(total / Math.max(rowCount, 1)));
    for (let index = 0; index < total % Math.max(rowCount, 1); index += 1) {
      const rowIndex = rowCount === 2 ? rowCount - 1 - index : index;
      rowSizes[rowIndex] += 1;
    }

    const rows = Array.from(elements.remoteVideos.children).filter((child) =>
      child.classList.contains('video-row')
    );
    if (rows.length !== rowCount) {
      rows.splice(0, rows.length, ...Array.from({ length: rowCount }, () => {
        const row = document.createElement('div');
        row.className = 'video-row';
        return row;
      }));
      elements.remoteVideos.replaceChildren(...rows);
    }

    let remoteIndex = 0;
    rows.forEach((row, index) => {
      const localInRow = hasLocalVideo && index === rowCount - 1;
      const rowTiles = remoteTiles.slice(
        remoteIndex,
        remoteIndex + rowSizes[index] - (localInRow ? 1 : 0)
      );
      remoteIndex += rowTiles.length;
      if (localInRow) rowTiles.push(localVideoTile);

      if (
        row.children.length !== rowTiles.length ||
        rowTiles.some((tile, tileIndex) => row.children[tileIndex] !== tile)
      ) {
        row.replaceChildren(...rowTiles);
      }
    });

    if (rowCount > 0) {
      elements.videoArea.dataset.rows = String(rowCount);
      elements.videoArea.dataset.cols = String(Math.max(...rowSizes));
    }
  } else {
    remoteTiles.forEach((tile, index) => {
      if (elements.remoteVideos.children[index] !== tile) {
        elements.remoteVideos.insertBefore(
          tile,
          elements.remoteVideos.children[index] ?? null
        );
      }
    });
    elements.remoteVideos.querySelectorAll('.video-row').forEach((row) => row.remove());
    if (localVideoTile.parentElement !== elements.videoArea) {
      elements.videoArea.insertBefore(localVideoTile, elements.remoteVideos);
    }
  }

  elements.incomingCall.hidden = incomingInviteFrom === null;
  elements.incomingGroupCall.hidden = incomingGroupInviteRoomId === null;

  elements.incomingCallFrom.textContent = incomingInviteFrom ?? '';
  localVideoTile.classList.toggle(
    'video-tile--local-visible',
    Boolean(localStream) ||
      activePeer !== null ||
      activeRoom !== null ||
      incomingInviteFrom !== null ||
      incomingGroupInviteRoomId !== null
  );
  renderParticipantsPanel();
}

function isInGroupCall() {
  return activeRoom !== null;
}

function isInCall() {
  return activePeer !== null || activeRoom !== null;
}

function getCallParticipantIds() {
  if (activeRoom !== null) {
    return [...(roomParticipants.get(activeRoom) ?? [])];
  }
  if (activePeer !== null && callStates.get(activePeer) === 'in-call') {
    return [senderId, activePeer];
  }
  return [];
}

function renderParticipantsPanel() {
  const participants = getCallParticipantIds();
  const canShowParticipants = participants.length > 2;
  elements.toggleParticipants.hidden = !canShowParticipants;
  if (!canShowParticipants) {
    elements.participantsPanel.hidden = true;
    elements.toggleParticipants.setAttribute('aria-expanded', 'false');
  }

  elements.participantsList.replaceChildren();
  for (const participant of participants) {
    const row = document.createElement('li');
    row.className = 'participant-row';
    const name = document.createElement('span');
    name.textContent = participant === senderId ? `${participant} (tú)` : participant;
    row.append(name);

    if (
      (participant === senderId && isSharingScreen) ||
      (participant !== senderId && participant === remoteScreenSharer)
    ) {
      const screenIcon = document.createElement('span');
      screenIcon.className = 'participant-row__screen';
      screenIcon.textContent = '🖥️';
      screenIcon.setAttribute('aria-label', 'Comparte pantalla');
      row.append(screenIcon);
    }
    elements.participantsList.append(row);
  }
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
  video.addEventListener('resize', () => updateRemoteScreenHeuristic(video));
  video.addEventListener('loadedmetadata', () => updateRemoteScreenHeuristic(video));
  video.addEventListener('playing', () => updateRemoteScreenHeuristic(video));
  remoteVideoElements.set(target, video);
  updateVideoLayout();
  return video;
}

function showRemoteVideo(target, stream) {
  const video = remoteVideoElements.get(target) ?? createRemoteVideo(target);
  if (video.srcObject !== stream) {
    delete video.dataset.initialAspectRatio;
  }
  video.srcObject = stream;
  updateRemoteVideoTile(video, target, stream);

  const playPromise = video.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch((error) => {
      console.warn(`No se pudo reproducir el video remoto de ${target}:`, error);
    });
  }
}

function updateRemoteScreenHeuristic(video) {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return;

  const tile = video.closest('.video-tile');
  if (!tile) return;

  // Sin señalización, solo detectamos cambios de dimensiones relativos al primer frame.
  const aspectRatio = width / height;
  if (!video.dataset.initialAspectRatio) {
    video.dataset.initialAspectRatio = String(aspectRatio);
  }
  const initialAspectRatio = Number(video.dataset.initialAspectRatio);
  const isScreenShare =
    width > 1280 ||
    height > 720 ||
    Math.abs(aspectRatio - initialAspectRatio) >= 0.25;
  tile.classList.toggle('video-tile--screen-share', isScreenShare);

  if (isScreenShare) {
    tile.setAttribute('aria-label', `Pantalla compartida de ${video.dataset.peerId}`);
  } else {
    tile.setAttribute('aria-label', `Video del par ${video.dataset.peerId}`);
  }
  updateVideoLayout();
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
  bandwidthProfile = 'default';
  elements.localVideo.srcObject = null;
  localVideoTile.classList.remove('video-tile--local-active');
  updateVideoLayout();
  setControlLabel(elements.testCamera, 'Probar cámara');
  setControlLabel(elements.muteButton, 'Mutear');
  setControlLabel(elements.cameraButton, 'Apagar cámara');
  updateCallUI();
}

async function applyBandwidthControl() {
  const totalParticipants = activeRoom !== null
    ? roomParticipants.get(activeRoom)?.size ?? 1
    : activePeer !== null
      ? 2
      : 1;
  const targetProfile = totalParticipants <= 2
    ? 'default'
    : totalParticipants === 3
      ? '540p'
      : '480p';
  if (targetProfile === bandwidthProfile) return;

  const track = Media.getVideoTrack(localStream);
  if (!track || !track.enabled) return;
  if (typeof track.applyConstraints !== 'function') {
    console.warn(
      'El navegador no admite applyConstraints para el video local; se conserva la resolución actual. ' +
        'En producción puede usarse RTCRtpSender.setParameters() con maxBitrate.'
    );
    return;
  }

  const constraints = targetProfile === '540p'
    ? { width: { ideal: 960 }, height: { ideal: 540 } }
    : targetProfile === '480p'
      ? { width: { ideal: 640 }, height: { ideal: 480 } }
      : { width: { ideal: 1280 }, height: { ideal: 720 } };
  try {
    await track.applyConstraints(constraints);
    bandwidthProfile = targetProfile;
  } catch (error) {
    console.warn(
      `No se pudo aplicar el perfil de ancho de banda ${targetProfile}; se conserva la resolución actual. ` +
        'En producción puede usarse RTCRtpSender.setParameters() con maxBitrate.',
      error
    );
  }
}

// replaceTrack conserva un único flujo de video y evita otra oferta SDP.
// addTrack permitiría cámara y pantalla simultáneas, pero requiere renegociar
// y aumenta el ancho de banda; aquí son mutuamente exclusivas. El audio de
// pantalla puede añadirse con getDisplayMedia({ video: true, audio: true }).
function getCallPeers() {
  if (activeRoom !== null) {
    return [...(roomParticipants.get(activeRoom) ?? [])].filter((peer) => peer !== senderId);
  }
  return activePeer ? [activePeer] : [];
}

function isCallSessionActive(roomId, peer) {
  return roomId !== null
    ? activeRoom === roomId
    : activePeer === peer && callStates.get(peer) === 'in-call';
}

async function startScreenShare() {
  if (isSharingScreen) return;
  if (remoteScreenSharer !== null) {
    addSystemMessage('Ya hay alguien compartiendo pantalla. Espera a que termine.');
    return;
  }
  if (!isInCall() || (!activeRoom && callStates.get(activePeer) !== 'in-call')) {
    addSystemMessage('Inicia una llamada antes de compartir pantalla');
    return;
  }
  if (isStartingScreenShare || isStoppingScreenShare) return;
  if (!Media.isDisplaySupported()) {
    addSystemMessage('Tu navegador no soporta compartir pantalla');
    return;
  }

  const sessionRoom = activeRoom;
  const target = activePeer;
  const targets = getCallPeers();
  if (targets.length === 0) {
    addSystemMessage('No hay participantes conectados para compartir pantalla');
    return;
  }
  let capturedStream = null;
  let cameraTrack = null;
  const replacedTargets = [];
  isStartingScreenShare = true;
  updateCallUI();

  try {
    capturedStream = await Media.getDisplayMedia();
    if (!isCallSessionActive(sessionRoom, target)) {
      Media.stopStream(capturedStream);
      return;
    }
    if (remoteScreenSharer !== null && senderId > remoteScreenSharer) {
      Media.stopStream(capturedStream);
      addSystemMessage('Otro participante está compartiendo; tu compartición se detuvo.');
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

    for (const peer of targets) {
      if (!(await replaceVideoTrack(peer, screenTrack))) {
        throw new Error(`No se pudo reemplazar el video de ${peer}`);
      }
      replacedTargets.push(peer);
    }

    if (!isCallSessionActive(sessionRoom, target)) {
      await Promise.all(replacedTargets.map((peer) => replaceVideoTrack(peer, cameraTrack)));
      Media.stopStream(capturedStream);
      return;
    }

    screenStream = capturedStream;
    cameraTrackBackup = cameraTrack;
    screenSharePeers = targets;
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
    if (cameraTrack) {
      const restoreResults = await Promise.allSettled(
        replacedTargets.map((peer) => replaceVideoTrack(peer, cameraTrack))
      );
      for (const result of restoreResults) {
        if (result.status === 'rejected') {
          addSystemMessage(`No se pudo restaurar la cámara: ${result.reason.message}`);
        }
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
  const targets = screenSharePeers;
  isSharingScreen = false;
  isStoppingScreenShare = true;
  screenStream = null;
  cameraTrackBackup = null;
  screenSharePeers = [];
  updateCallUI();

  screenShareStopPromise = (async () => {
    try {
      if (trackToRestore) {
        const activePeers = new Set(getCallPeers());
        const restoreResults = await Promise.all(
          targets.filter((peer) => activePeers.has(peer)).map(async (peer) => ({
            peer,
            restored: await replaceVideoTrack(peer, trackToRestore),
          }))
        );
        for (const result of restoreResults) {
          if (!result.restored && directory.some((user) => user.userId === result.peer)) {
            addSystemMessage(`No se pudo restaurar la cámara de ${result.peer}`);
          }
        }
      }
    } catch (error) {
      addSystemMessage(`No se pudo restaurar la cámara: ${error.message}`);
    } finally {
      if (streamToStop) Media.stopStream(streamToStop);
      if (localStream) {
        Media.attachLocalVideo(elements.localVideo, localStream);
      } else {
        elements.localVideo.srcObject = null;
      }
      isStoppingScreenShare = false;
      remoteScreenSharer = [...remoteVideoElements.entries()].find(([, video]) =>
        video.closest('.video-tile')?.classList.contains('video-tile--screen-share')
      )?.[0] ?? null;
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

function sendRoomMessage(type, details = {}) {
  if (!registered || !socket || socket.readyState !== WebSocket.OPEN) {
    addSystemMessage('No hay conexión de señalización para controlar la llamada grupal.');
    return false;
  }

  try {
    socket.send(JSON.stringify({ type, ...details }));
    return true;
  } catch (error) {
    addSystemMessage(`No se pudo enviar el control de llamada grupal: ${error.message}`);
    return false;
  }
}

function requestRoomCreate() {
  if (pendingRoomCreate) return Promise.reject(new Error('Ya se está creando una llamada grupal.'));

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pendingRoomCreate = null;
      reject(new Error('El servidor no respondió al crear la llamada grupal.'));
    }, 10000);
    pendingRoomCreate = {
      resolve: (message) => {
        window.clearTimeout(timer);
        pendingRoomCreate = null;
        resolve(message);
      },
      reject: (error) => {
        window.clearTimeout(timer);
        pendingRoomCreate = null;
        reject(error);
      },
    };

    if (!sendRoomMessage('room-create')) {
      window.clearTimeout(timer);
      pendingRoomCreate = null;
      reject(new Error('No se pudo solicitar la creación de la llamada grupal.'));
    }
  });
}

function renderPendingInvites() {
  elements.groupInviteChip.replaceChildren();
  elements.groupInviteChip.hidden = pendingInvites.size === 0;
  if (pendingInvites.size === 0) {
    incomingGroupInviteRoomId = null;
    updateVideoLayout();
    return;
  }

  if (
    incomingGroupInviteRoomId === null ||
    !pendingInvites.has(incomingGroupInviteRoomId) ||
    pendingInvites.get(incomingGroupInviteRoomId).dismissed
  ) {
    incomingGroupInviteRoomId =
      [...pendingInvites].find(([, invite]) => !invite.dismissed)?.[0] ?? null;
  }

  for (const [roomId] of pendingInvites) {
    const chip = document.createElement('span');
    chip.textContent = 'Llamada grupal · ';
    const join = document.createElement('button');
    join.type = 'button';
    join.textContent = 'Unirse';
    join.addEventListener('click', () => {
      acceptRoomInvite(roomId).catch((error) => {
        addSystemMessage(`No se pudo unir a la llamada grupal: ${error.message}`);
      });
    });
    chip.append(join);
    elements.groupInviteChip.append(chip);
  }

  const invite = incomingGroupInviteRoomId
    ? pendingInvites.get(incomingGroupInviteRoomId)
    : null;
  if (invite) {
    const names = [...new Set(invite.participants)]
      .filter((userId) => userId !== senderId)
      .slice(0, 3);
    const remainder = Math.max(0, invite.participants.length - 1 - 2);
    const who = names.length > 1
      ? `${names.slice(0, 2).join(', ')}${remainder > 0 ? ` y ${remainder} más` : ''}`
      : names[0] || invite.from;
    elements.incomingGroupCallText.textContent = `${who} te invit${names.length > 1 ? 'aron' : 'ó'} a unirte`;
  }
  updateVideoLayout();
  updateCallUI();
}

function renderAddParticipantPanel() {
  const inActiveCall =
    activeRoom !== null ||
    (activePeer !== null && callStates.get(activePeer) === 'in-call');
  elements.addParticipantButton.hidden = !inActiveCall;
  elements.addParticipantPanel.hidden =
    elements.addParticipantPanel.hidden || (!inActiveCall && !elements.addParticipantPanel.dataset.joinMode);

  elements.addParticipantList.hidden = !inActiveCall;
  const participants =
    activeRoom !== null ? roomParticipants.get(activeRoom) ?? new Set() : new Set([senderId, activePeer]);
  elements.addParticipantHint.textContent = inActiveCall
    ? activeRoom
      ? 'Invita a alguien a esta llamada. La conexión de video es directa entre participantes.'
      : 'Comparte una invitación directa o invita a alguien para crear una llamada grupal.'
    : 'Introduce el ID que te compartieron para unirte a una llamada activa.';
  elements.roomIdShare.hidden = activeRoom === null;
  elements.roomIdValue.value = activeRoom ?? '';
  elements.addParticipantList.replaceChildren();

  const candidates = directory.filter(
    (user) => user.userId !== senderId && !participants.has(user.userId)
  );
  if (candidates.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'panel-heading__hint';
    empty.textContent = 'No hay otros usuarios disponibles para invitar.';
    elements.addParticipantList.append(empty);
  }

  for (const user of candidates) {
    const row = document.createElement('div');
    row.className = 'add-participant-row';
    const name = document.createElement('span');
    name.textContent = user.userId;
    const invite = document.createElement('button');
    invite.type = 'button';
    invite.textContent = 'Invitar';
    invite.disabled = !registered;
    invite.addEventListener('click', () => {
      inviteParticipant(user.userId).catch((error) => {
        addSystemMessage(`No se pudo invitar a ${user.userId}: ${error.message}`);
      });
    });
    row.append(name, invite);
    elements.addParticipantList.append(row);
  }
}

function updateCallUI() {
  const state = activePeer ? callStates.get(activePeer) : 'idle';
  const isCalling = state === 'calling';
  const isLiveCall =
    activeRoom !== null || (activePeer !== null && state === 'in-call');
  const isIncoming =
    incomingInviteFrom !== null || incomingGroupInviteRoomId !== null;

  const audioEnabled = Media.getAudioTrack(localStream)?.enabled !== false;
  const cameraEnabled = Media.getVideoTrack(localStream)?.enabled !== false;
  elements.startCallButton.hidden = isLiveCall || isIncoming;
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

  elements.hangupButton.hidden = !isLiveCall;
  elements.hangupButton.disabled = !isLiveCall || isHangingUp;
  elements.toggleScreenButton.hidden = !isLiveCall;
  elements.toggleScreenButton.disabled =
    !isLiveCall || isStartingScreenShare || isStoppingScreenShare;
  elements.hangupButton.title = activeRoom
    ? 'Salir de la llamada grupal sin desconectar a los demás'
    : 'Colgar la llamada activa';
  setControlLabel(elements.hangupButton, activeRoom ? 'Salir' : 'Colgar');
  elements.toggleScreenButton.classList.toggle('is-sharing', isSharingScreen);
  elements.acceptCallButton.disabled = isAcceptingCall;
  elements.rejectCallButton.disabled = false;
  elements.acceptGroupCallButton.disabled = incomingGroupInviteRoomId === null;
  elements.rejectGroupCallButton.disabled = incomingGroupInviteRoomId === null;
  elements.muteButton.disabled = !isLiveCall || !localStream;
  elements.cameraButton.disabled = !isLiveCall || !localStream;
  elements.testCamera.disabled =
    !mediaSupported || isStartingCall || isCalling || isLiveCall || isIncoming;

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
  renderParticipantsPanel();
  renderAddParticipantPanel();
}

function addRoomPeer(roomId, peerId) {
  if (!peerId || peerId === senderId || !localStream) return;
  registerRemoteTrackHandler(peerId);
  ensurePeerConnection(peerId);
  addLocalTracks(peerId, localStream);
  if (isSharingScreen && screenStream) {
    const screenTrack = Media.getScreenTrack(screenStream);
    if (screenTrack) {
      replaceVideoTrack(peerId, screenTrack).then((replaced) => {
        if (!replaced) addSystemMessage(`No se pudo compartir pantalla con ${peerId}.`);
      }).catch((error) => {
        addSystemMessage(`No se pudo compartir pantalla con ${peerId}: ${error.message}`);
      });
    }
  }
  roomParticipants.get(roomId)?.add(peerId);
}

async function inviteParticipant(userId) {
  const target = normalizeUserId(userId);
  if (!target || target === senderId || !isInCall()) return;

  if (activeRoom === null) {
    await promoteToOneToOneToGroup([target]);
    return;
  }

  const owner = roomOwners.get(activeRoom);
  if (!sendRoomMessage('room-invite', {
    roomId: activeRoom,
    target: owner,
    targets: [target],
  })) {
    throw new Error('No se pudo enviar la invitación.');
  }
}

async function promoteToOneToOneToGroup(targets) {
  if (activePeer === null || callStates.get(activePeer) !== 'in-call') return;
  const previousPeer = activePeer;
  for (const oldRoomId of [...collapsedRooms]) {
    if (!roomParticipants.get(oldRoomId)?.has(previousPeer)) continue;
    sendRoomMessage('room-leave', {
      roomId: oldRoomId,
      target: roomOwners.get(oldRoomId),
    });
    collapsedRooms.delete(oldRoomId);
    roomParticipants.delete(oldRoomId);
    roomOwners.delete(oldRoomId);
  }
  const room = await requestRoomCreate();
  const roomId = room.roomId;
  roomOwners.set(roomId, room.owner || senderId);
  roomParticipants.set(roomId, new Set([senderId, previousPeer]));
  activeRoom = roomId;
  activePeer = null;
  callStates.set(previousPeer, 'idle');
  updateVideoLayout();
  updateCallUI();

  const inviteTargets = [...new Set([previousPeer, ...targets])]
    .filter((target) => target && target !== senderId);
  for (const target of inviteTargets) {
    sendRoomMessage('room-invite', {
      roomId,
      target: roomOwners.get(roomId),
      targets: [target],
    });
  }

  elements.addParticipantPanel.hidden = true;
  updateVideoLayout();
  updateCallUI();
}

async function createGroupCall(targets) {
  const uniqueTargets = [...new Set(targets)]
    .map(normalizeUserId)
    .filter((target) => target && target !== senderId);
  if (uniqueTargets.length < 2) {
    if (uniqueTargets[0]) await startCall(uniqueTargets[0]);
    return;
  }
  if (isInCall() || incomingInviteFrom || incomingGroupInviteRoomId || isStartingCall) {
    addSystemMessage('Ya estás en una llamada.');
    return;
  }

  isStartingCall = true;
  updateCallUI();
  try {
    await ensureLocalStream();
    const room = await requestRoomCreate();
    const roomId = room.roomId;
    activeRoom = roomId;
    roomOwners.set(roomId, room.owner || senderId);
    roomParticipants.set(roomId, new Set([senderId]));
    updateVideoLayout();
    updateCallUI();

    for (const target of uniqueTargets) {
      sendRoomMessage('room-invite', {
        roomId,
        target: roomOwners.get(roomId),
        targets: [target],
      });
    }
  } catch (error) {
    addSystemMessage(`No se pudo iniciar la llamada grupal: ${error.message}`);
    if (localStream && !isInCall()) stopLocalStream();
  } finally {
    isStartingCall = false;
    updateCallUI();
  }
}

function onRoomCreated(message) {
  if (pendingRoomCreate) pendingRoomCreate.resolve(message);
}

function onRoomJoined(message) {
  const roomId = message.roomId;
  if (typeof roomId !== 'string') return;
  if (activeRoom !== roomId) {
    const pendingJoin = pendingRoomJoins.get(roomId);
    if (!pendingJoin) return;
    pendingJoin.resolve(message);
    return;
  }

  if (message.owner) roomOwners.set(roomId, message.owner);
  const participants = new Set(
    Array.isArray(message.participants) ? message.participants : []
  );
  participants.add(senderId);
  roomParticipants.set(roomId, participants);
  applyBandwidthControl();
  updateVideoLayout();
  updateCallUI();
}

function onRoomInvite(message) {
  const roomId = typeof message.roomId === 'string' ? message.roomId : null;
  const from = normalizeUserId(message.sender);
  if (!roomId || !from || from === senderId) return;
  const owner = normalizeUserId(message.owner) || from;
  roomOwners.set(roomId, owner);

  if (activeRoom === roomId) return;
  if (activePeer === from && callStates.get(from) === 'in-call') {
    const participants = new Set(
      Array.isArray(message.participants) ? message.participants : [from]
    );
    participants.add(senderId);
    activeRoom = roomId;
    roomParticipants.set(roomId, participants);
    activePeer = null;
    callStates.set(from, 'idle');
    applyBandwidthControl();
    sendRoomMessage('room-join', { roomId, target: owner });
    updateVideoLayout();
    updateCallUI();
    return;
  }

  if (isInCall() || incomingInviteFrom !== null || isStartingCall) {
    sendRoomMessage('room-busy', { roomId, target: from });
    return;
  }

  const participants = Array.isArray(message.participants)
    ? message.participants.map(normalizeUserId).filter(Boolean)
    : [from];
  pendingInvites.set(roomId, {
    from,
    participants: [...new Set([...participants, from])],
    owner,
    ts: Date.now(),
    dismissed: false,
  });
  incomingGroupInviteRoomId = roomId;
  renderPendingInvites();
}

async function acceptRoomInvite(roomId) {
  const invite = pendingInvites.get(roomId);
  if (!invite || isInCall() || incomingInviteFrom !== null) return;
  if (!registered || !mediaSupported) {
    addSystemMessage('No se puede unir a la llamada mientras no haya conexión o medios disponibles.');
    return;
  }

  try {
    const owner = roomOwners.get(roomId) || invite.owner || invite.from;
    activeRoom = roomId;
    roomOwners.set(roomId, owner);
    roomParticipants.set(
      roomId,
      new Set([...invite.participants, senderId])
    );
    incomingGroupInviteRoomId = null;
    pendingInvites.delete(roomId);
    if (!sendRoomMessage('room-join', { roomId, target: owner })) {
      throw new Error('No se pudo solicitar la entrada a la llamada.');
    }
    await ensureLocalStream();
    const participants = roomParticipants.get(roomId) ?? new Set();
    for (const participant of participants) {
      if (participant === senderId) continue;
      addRoomPeer(roomId, participant);
    }
    pendingInvites.delete(roomId);
    incomingGroupInviteRoomId = null;
    elements.addParticipantPanel.hidden = true;
    renderPendingInvites();
    await applyBandwidthControl();
    updateVideoLayout();
    updateCallUI();
  } catch (error) {
    if (activeRoom === roomId) {
      sendRoomMessage('room-leave', {
        roomId,
        target: roomOwners.get(roomId),
      });
      for (const participant of roomParticipants.get(roomId) ?? []) {
        if (participant === senderId) continue;
        try {
          removeLocalTracks(participant);
        } catch (removeError) {
          logP2P(`No se pudieron limpiar los tracks de ${participant}: ${removeError.message}`);
        }
      }
      activeRoom = null;
      roomParticipants.delete(roomId);
      roomOwners.delete(roomId);
      collapsedRooms.delete(roomId);
      clearRemoteVideos();
    }
    pendingInvites.set(roomId, { ...invite, dismissed: true });
    stopLocalStream();
    renderPendingInvites();
    addSystemMessage(`No se pudo unirse a la llamada grupal: ${error.message}`);
    updateCallUI();
  }
}

function rejectRoomInvite() {
  if (!incomingGroupInviteRoomId) return;
  const invite = pendingInvites.get(incomingGroupInviteRoomId);
  if (invite) invite.dismissed = true;
  incomingGroupInviteRoomId = null;
  renderPendingInvites();
}

function onRoomParticipantJoined(message) {
  if (activeRoom !== message.roomId) return;
  const userId = normalizeUserId(message.userId);
  if (!userId || userId === senderId) return;
  const participants = roomParticipants.get(message.roomId);
  if (!participants) return;
  participants.add(userId);
  try {
    addRoomPeer(message.roomId, userId);
  } catch (error) {
    addSystemMessage(`No se pudo conectar con ${userId}: ${error.message}`);
  }
  applyBandwidthControl();
  updateVideoLayout();
  updateCallUI();
}

function onRoomParticipantLeft(message) {
  if (activeRoom !== message.roomId) return;
  const roomId = activeRoom;
  const userId = normalizeUserId(message.userId);
  if (!userId || userId === senderId) return;
  const participants = roomParticipants.get(roomId);
  if (!participants) return;
  participants.delete(userId);
  try {
    removeLocalTracks(userId);
  } catch (error) {
    logP2P(`No se pudieron quitar los tracks locales de ${userId}: ${error.message}`);
  }
  closePeerConnection(userId);
  removeRemoteVideo(userId);
  callStates.set(userId, 'idle');

  if (participants.size <= 1) {
    roomParticipants.delete(roomId);
    roomOwners.delete(roomId);
    collapsedRooms.delete(roomId);
    activeRoom = null;
    activePeer = null;
    clearRemoteVideos();
    stopLocalStream();
    updateVideoLayout();
    updateCallUI();
    return;
  }

  if (participants.size === 2) {
    const remainingPeer = [...participants].find((participant) => participant !== senderId);
    collapsedRooms.add(roomId);
    activeRoom = null;
    activePeer = remainingPeer;
    callStates.set(remainingPeer, 'in-call');
    applyBandwidthControl();
    updateVideoLayout();
    updateCallUI();
    return;
  }

  applyBandwidthControl();
  updateVideoLayout();
  updateCallUI();
}

function onRoomDestroyed(message) {
  const roomId = message.roomId;
  if (typeof roomId !== 'string') return;
  pendingInvites.delete(roomId);
  if (incomingGroupInviteRoomId === roomId) incomingGroupInviteRoomId = null;
  renderPendingInvites();
  if (collapsedRooms.has(roomId)) {
    collapsedRooms.delete(roomId);
    roomParticipants.delete(roomId);
    roomOwners.delete(roomId);
    return;
  }
  if (activeRoom !== roomId) return;

  const participants = roomParticipants.get(roomId) ?? new Set();
  for (const participant of participants) {
    if (participant === senderId) continue;
    try {
      removeLocalTracks(participant);
    } catch (error) {
      logP2P(`No se pudieron limpiar los tracks de ${participant}: ${error.message}`);
    }
    closePeerConnection(participant);
  }
  roomParticipants.delete(roomId);
  roomOwners.delete(roomId);
  activeRoom = null;
  activePeer = null;
  clearRemoteVideos();
  stopLocalStream();
  updateVideoLayout();
  updateCallUI();
  addSystemMessage('La llamada grupal terminó');
}

function onRoomError(message) {
  if (pendingRoomCreate) {
    pendingRoomCreate.reject(new Error(message.reason || 'No se pudo crear la llamada.'));
  }
  const pendingJoin = message.roomId ? pendingRoomJoins.get(message.roomId) : null;
  if (pendingJoin) {
    pendingJoin.reject(new Error(message.reason || 'La llamada no está disponible.'));
    pendingRoomJoins.delete(message.roomId);
  }
  if (message.roomId && pendingInvites.has(message.roomId)) {
    pendingInvites.delete(message.roomId);
    if (incomingGroupInviteRoomId === message.roomId) incomingGroupInviteRoomId = null;
    renderPendingInvites();
  }
  if (message.reason === 'not-found') {
    addSystemMessage('La llamada grupal ya no existe.');
    if (activeRoom === message.roomId) {
      const participants = roomParticipants.get(activeRoom) ?? new Set();
      for (const participant of participants) {
        if (participant === senderId) continue;
        try {
          removeLocalTracks(participant);
        } catch (error) {
          logP2P(`No se pudieron limpiar los tracks de ${participant}: ${error.message}`);
        }
        closePeerConnection(participant);
      }
      roomParticipants.delete(activeRoom);
      roomOwners.delete(activeRoom);
      activeRoom = null;
      activePeer = null;
      clearRemoteVideos();
      stopLocalStream();
      updateCallUI();
    }
  } else {
    addSystemMessage(`No se pudo completar la acción grupal: ${message.reason || 'error'}`);
  }
}

function onRoomBusy(message) {
  const from = normalizeUserId(message.sender);
  if (from) addSystemMessage(`${from} está ocupado y no puede unirse a la llamada grupal.`);
}

async function joinRoomById() {
  const roomId = elements.joinRoomIdInput.value.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(roomId)) {
    addSystemMessage('Introduce un ID de llamada válido.');
    return;
  }
  if (isInCall() || incomingInviteFrom || !registered) {
    addSystemMessage('Debes estar libre y conectado para unirte a otra llamada.');
    return;
  }

  try {
    await ensureLocalStream();
    const pending = new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingRoomJoins.delete(roomId);
        reject(new Error('No se encontró la llamada o no se recibió respuesta.'));
      }, 10000);
      pendingRoomJoins.set(roomId, {
        resolve: (message) => {
          window.clearTimeout(timer);
          pendingRoomJoins.delete(roomId);
          resolve(message);
        },
        reject: (error) => {
          window.clearTimeout(timer);
          pendingRoomJoins.delete(roomId);
          reject(error);
        },
      });
    });
    if (!sendRoomMessage('room-join', { roomId })) {
      pendingRoomJoins.get(roomId)?.reject(new Error('No se pudo solicitar la entrada.'));
      pendingRoomJoins.delete(roomId);
      await pending;
    }
    const joined = await pending;
    activeRoom = roomId;
    roomOwners.set(roomId, joined.owner);
    roomParticipants.set(roomId, new Set(joined.participants));
    roomParticipants.get(roomId).add(senderId);
    onRoomJoined(joined);
    for (const participant of roomParticipants.get(roomId)) {
      if (participant === senderId) continue;
      try {
        addRoomPeer(roomId, participant);
      } catch (error) {
        addSystemMessage(`No se pudo conectar con ${participant}: ${error.message}`);
      }
    }
    await applyBandwidthControl();
    elements.joinRoomIdInput.value = '';
    elements.addParticipantPanel.hidden = true;
    elements.addParticipantPanel.dataset.joinMode = '';
    updateCallUI();
  } catch (error) {
    stopLocalStream();
    addSystemMessage(`No se pudo unir por ID: ${error.message}`);
  }
}

function registerRemoteTrackHandler(target) {
  onRemoteTrack(target, handleRemoteTrack);
}

function isBusy() {
  return (
    isInCall() ||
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
    await applyBandwidthControl();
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
  await applyBandwidthControl();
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
    await applyBandwidthControl();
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
    applyBandwidthControl();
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
  if (activeRoom !== null) {
    if (isHangingUp) return;
    const roomId = activeRoom;
    const participants = [...(roomParticipants.get(roomId) ?? [])];
    isHangingUp = true;
    updateCallUI();
    try {
      if (isSharingScreen || screenShareStopPromise) await stopScreenShare();
      if (activeRoom !== roomId) return;

      if (participants.length > 2) {
        pendingInvites.set(roomId, {
          from: roomOwners.get(roomId),
          participants: participants.filter((peer) => peer !== senderId),
          owner: roomOwners.get(roomId),
          ts: Date.now(),
          dismissed: true,
        });
      }
      sendRoomMessage('room-leave', {
        roomId,
        target: roomOwners.get(roomId),
      });
      for (const participant of participants) {
        if (participant === senderId) continue;
        try {
          removeLocalTracks(participant);
        } catch (error) {
          logP2P(`No se pudieron quitar los tracks locales de ${participant}: ${error.message}`);
        }
        closePeerConnection(participant);
      }

      roomParticipants.delete(roomId);
      roomOwners.delete(roomId);
      activeRoom = null;
      activePeer = null;
      clearRemoteVideos();
      stopLocalStream();
      renderPendingInvites();
      updateVideoLayout();
    } finally {
      isHangingUp = false;
      updateCallUI();
    }
    return;
  }

  const target = activePeer;
  if (!target || callStates.get(target) !== 'in-call' || isHangingUp) return;

  isHangingUp = true;
  updateCallUI();
  try {
    if (isSharingScreen || screenShareStopPromise) await stopScreenShare();
    if (activePeer !== target || callStates.get(target) !== 'in-call') return;

    sendCallControl('call-hangup', target);
    for (const roomId of [...collapsedRooms]) {
      if (!roomParticipants.get(roomId)?.has(target)) continue;
      sendRoomMessage('room-leave', {
        roomId,
        target: roomOwners.get(roomId),
      });
      collapsedRooms.delete(roomId);
      roomParticipants.delete(roomId);
      roomOwners.delete(roomId);
    }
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
  if (message.roomId) {
    onRoomParticipantLeft({ roomId: message.roomId, userId: from });
    return;
  }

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
  const disconnectedRoomId = activeRoom;
  const disconnectedRoomPeers =
    disconnectedRoomId === null
      ? []
      : [...(roomParticipants.get(disconnectedRoomId) ?? [])].filter(
          (target) => target !== senderId && !onlineTargets.has(target)
        );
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
  for (const target of disconnectedRoomPeers) {
    onRoomParticipantLeft({ roomId: disconnectedRoomId, userId: target });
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
    case 'room-created':
      onRoomCreated(message);
      break;
    case 'room-joined':
      onRoomJoined(message);
      break;
    case 'room-invite':
      onRoomInvite(message);
      break;
    case 'room-participant-joined':
      onRoomParticipantJoined(message);
      break;
    case 'room-participant-left':
      onRoomParticipantLeft(message);
      break;
    case 'room-destroyed':
      onRoomDestroyed(message);
      break;
    case 'room-error':
      onRoomError(message);
      break;
    case 'room-busy':
      onRoomBusy(message);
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
    const hadActiveCall = isInCall();
    closeAllPeerConnections();
    callStartAttempt += 1;
    isStartingCall = false;
    if (activePeer) callStates.set(activePeer, 'idle');
    if (incomingInviteFrom) callStates.set(incomingInviteFrom, 'idle');
    activePeer = null;
    activeRoom = null;
    roomParticipants.clear();
    roomOwners.clear();
    collapsedRooms.clear();
    for (const [roomId, pending] of pendingRoomJoins) {
      pending.reject(new Error('Se perdió la conexión de señalización.'));
      pendingRoomJoins.delete(roomId);
    }
    if (pendingRoomCreate) {
      pendingRoomCreate.reject(new Error('Se perdió la conexión de señalización.'));
    }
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
    await createGroupCall(targets);
    return;
  }

  await startCall(targets[0]);
});

elements.hangupButton.addEventListener('click', hangupCall);
elements.toggleParticipants.addEventListener('click', () => {
  elements.participantsPanel.hidden = !elements.participantsPanel.hidden;
  elements.toggleParticipants.setAttribute(
    'aria-expanded',
    String(!elements.participantsPanel.hidden)
  );
});
elements.addParticipantButton.addEventListener('click', () => {
  elements.addParticipantPanel.dataset.joinMode = '';
  elements.addParticipantPanel.hidden = !elements.addParticipantPanel.hidden;
  updateCallUI();
});
elements.joinRoomByIdButton.addEventListener('click', () => {
  elements.addParticipantPanel.dataset.joinMode = 'true';
  elements.addParticipantPanel.hidden = !elements.addParticipantPanel.hidden;
  updateCallUI();
});
elements.closeAddParticipantButton.addEventListener('click', () => {
  elements.addParticipantPanel.hidden = true;
  elements.addParticipantPanel.dataset.joinMode = '';
});
elements.copyRoomIdButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(elements.roomIdValue.value);
    addSystemMessage('ID de llamada copiado.');
  } catch (error) {
    addSystemMessage(`No se pudo copiar el ID de llamada: ${error.message}`);
  }
});
elements.joinRoomButton.addEventListener('click', joinRoomById);
elements.toggleScreenButton.addEventListener('click', () => {
  const action = isSharingScreen ? stopScreenShare() : startScreenShare();
  action.catch((error) => {
    addSystemMessage(`No se pudo cambiar la pantalla compartida: ${error.message}`);
  });
});
elements.acceptCallButton.addEventListener('click', acceptCall);
elements.rejectCallButton.addEventListener('click', rejectCall);
elements.acceptGroupCallButton.addEventListener('click', () => {
  if (!incomingGroupInviteRoomId) return;
  acceptRoomInvite(incomingGroupInviteRoomId).catch((error) => {
    addSystemMessage(`No se pudo unirse a la llamada grupal: ${error.message}`);
  });
});
elements.rejectGroupCallButton.addEventListener('click', rejectRoomInvite);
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
  if (enabled) applyBandwidthControl();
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
  if (activeRoom) {
    sendRoomMessage('room-leave', {
      roomId: activeRoom,
      target: roomOwners.get(activeRoom),
    });
  } else if (activePeer) {
    sendCallControl('call-hangup', activePeer);
    for (const roomId of collapsedRooms) {
      if (!roomParticipants.get(roomId)?.has(activePeer)) continue;
      sendRoomMessage('room-leave', {
        roomId,
        target: roomOwners.get(roomId),
      });
    }
  }
  const streamToStop = screenStream;
  screenStream = null;
  cameraTrackBackup = null;
  isSharingScreen = false;
  if (streamToStop) Media.stopStream(streamToStop);
  const peersToClean = activeRoom
    ? [...(roomParticipants.get(activeRoom) ?? [])].filter((peer) => peer !== senderId)
    : activePeer
      ? [activePeer]
      : [];
  for (const peer of peersToClean) {
    try {
      removeLocalTracks(peer);
    } catch (error) {
      logP2P(`No se pudieron quitar los tracks locales de ${peer} al cerrar: ${error.message}`);
    }
  }
  if (localStream) Media.stopStream(localStream);
  closeAllPeerConnections();
  socket?.close();
});

renderDirectory();
connect();
