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

const DISPLAY_CAPTURE_ERROR_MESSAGES = {
  NotAllowedError: 'Permiso para compartir pantalla denegado',
  NotFoundError: 'No se encontró una pantalla para compartir',
  NotReadableError: 'No se pudo leer la pantalla seleccionada',
  AbortError: 'El usuario canceló',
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

export function isDisplaySupported() {
  return Boolean(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
}

/**
 * El audio de pantalla queda desactivado; puede habilitarse con
 * { video: true, audio: true } en navegadores que soporten capturarlo.
 */
export async function getDisplayMedia(constraints = { video: true, audio: false }) {
  if (!isDisplaySupported()) {
    throw new Error('Tu navegador no soporta compartir pantalla');
  }

  try {
    return await navigator.mediaDevices.getDisplayMedia(constraints);
  } catch (error) {
    const errorName = error?.name;
    const originalMessage = error?.message || String(error);
    const message =
      DISPLAY_CAPTURE_ERROR_MESSAGES[errorName] ||
      `No se pudo compartir pantalla: ${originalMessage}`;
    const captureError = new Error(message);
    captureError.cause = error;
    throw captureError;
  }
}

export function getScreenTrack(stream) {
  return stream?.getVideoTracks()[0] ?? null;
}

export function onScreenEnded(track, callback) {
  track.addEventListener('ended', callback, { once: true });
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
