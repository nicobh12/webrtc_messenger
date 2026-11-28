'use strict';

const DEFAULT_CONSTRAINTS = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
  video: {
    width: { ideal: 1280 },
    height: { ideal: 720 },
  },
};

const CAPTURE_ERROR_MESSAGES = {
  NotAllowedError: 'Permiso de cámara/micrófono denegado',
  NotFoundError: 'No se encontró cámara o micrófono',
  NotReadableError: 'La cámara está en uso por otra aplicación',
  OverconstrainedError: 'No se pudo cumplir la resolución pedida',
};

export function isSupported() {
  return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

export async function getUserMedia(constraints = DEFAULT_CONSTRAINTS) {
  if (!isSupported()) {
    throw new Error(
      'Tu navegador no soporta captura de medios o no estás en un contexto seguro (HTTPS o localhost)'
    );
  }

  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (error) {
    const errorName = error?.name;
    const originalMessage = error?.message || String(error);
    const message =
      CAPTURE_ERROR_MESSAGES[errorName] ||
      `No se pudo acceder a la cámara o al micrófono: ${originalMessage}`;
    const captureError = new Error(message);
    captureError.cause = error;
    throw captureError;
  }
}

export function stopStream(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export function attachLocalVideo(videoElement, stream) {
  videoElement.srcObject = stream;
  const playPromise = videoElement.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch((error) => {
      console.warn('No se pudo iniciar la reproducción del video local:', error);
    });
  }
}

export function getAudioTrack(stream) {
  return stream?.getAudioTracks()[0] ?? null;
}

export function getVideoTrack(stream) {
  return stream?.getVideoTracks()[0] ?? null;
}

export function toggleTrack(track) {
  if (!track) return null;
  track.enabled = !track.enabled;
  return track.enabled;
}

export function getDisplayMedia() {
  throw new Error('TODO: Fase 5');
}

export function addTrack() {
  throw new Error('TODO: Fase 5');
}

export function onTrack() {
  throw new Error('TODO: Fase 5');
}

export function muteTrack() {
  throw new Error('TODO: Fase 5');
}
