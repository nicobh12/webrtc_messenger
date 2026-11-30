'use strict';

export const FILE_CHUNK_SIZE = 16384;
export const FILE_BUFFER_THRESHOLD = 65536;
// Límite para transferencias de archivo: 50 MiB.
export const MAX_FILE_SIZE = 50 * 1024 * 1024;

const receptions = new Map();
const pendingChunks = new Map();

export async function computeFileHash(file) {
  const data = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function verifyBlobHash(blob, expectedHash) {
  return (await computeFileHash(blob)) === expectedHash;
}

function waitForBufferedAmountLow(channel) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      channel.removeEventListener('bufferedamountlow', onLow);
      channel.removeEventListener('close', onClose);
      channel.removeEventListener('error', onError);
    };
    const onLow = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(new Error('El canal P2P se cerró durante la transferencia.'));
    };
    const onError = () => {
      cleanup();
      reject(new Error('Falló el canal P2P durante la transferencia.'));
    };

    channel.addEventListener('bufferedamountlow', onLow, { once: true });
    channel.addEventListener('close', onClose, { once: true });
    channel.addEventListener('error', onError, { once: true });

    if (channel.readyState !== 'open') onClose();
    else if (channel.bufferedAmount <= FILE_BUFFER_THRESHOLD) onLow();
  });
}

export async function sendFile({
  file,
  target,
  channel,
  onProgress = () => {},
  onComplete = () => {},
  onError = () => {},
  onMeta = () => {},
}) {
  let transferId;
  try {
    if (!file || typeof file.slice !== 'function') {
      throw new TypeError('El archivo seleccionado no es válido.');
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new Error('El archivo supera el límite de 50 MB');
    }
    if (!channel || channel.readyState !== 'open') {
      throw new Error('El canal P2P no está abierto.');
    }

    transferId = crypto.randomUUID();
    const hash = await computeFileHash(file);
    if (channel.readyState !== 'open') {
      throw new Error('El canal P2P se cerró antes de iniciar la transferencia.');
    }

    channel.bufferedAmountLowThreshold = FILE_BUFFER_THRESHOLD;
    channel.send(
      JSON.stringify({
        type: 'file-meta',
        transferId,
        name: file.name,
        size: file.size,
        mime: file.type || 'application/octet-stream',
        hash,
      })
    );
    onMeta({
      transferId,
      hash,
      target,
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
    });

    let offset = 0;
    let index = 0;
    while (offset < file.size) {
      const chunk = await file.slice(offset, offset + FILE_CHUNK_SIZE).arrayBuffer();

      while (channel.bufferedAmount > FILE_BUFFER_THRESHOLD) {
        await waitForBufferedAmountLow(channel);
      }
      if (channel.readyState !== 'open') {
        throw new Error('El canal P2P se cerró durante la transferencia.');
      }

      channel.send(
        JSON.stringify({
          type: 'file-chunk-meta',
          transferId,
          index,
          size: chunk.byteLength,
        })
      );
      channel.send(chunk);

      offset += chunk.byteLength;
      index += 1;
      onProgress({
        loaded: offset,
        total: file.size,
        percent: Math.min(100, Math.round((offset / file.size) * 100)),
        transferId,
        target,
      });
    }

    if (channel.readyState !== 'open') {
      throw new Error('El canal P2P se cerró antes de finalizar la transferencia.');
    }
    channel.send(JSON.stringify({ type: 'file-end', transferId }));
    onComplete({ transferId, hash, target });
    return { transferId, hash };
  } catch (error) {
    onError(error instanceof Error ? error : new Error(String(error)), {
      transferId,
      target,
    });
    return null;
  }
}

function reportFileError(onError, error, details = {}) {
  onError(error instanceof Error ? error : new Error(String(error)), details);
}

export async function handleFileMessage({
  target,
  data,
  onMeta = () => {},
  onChunk = () => {},
  onEnd = () => {},
  onError = () => {},
}) {
  if (typeof data === 'string') {
    let message;
    try {
      message = JSON.parse(data);
    } catch (error) {
      reportFileError(onError, new Error(`Metadatos de archivo inválidos: ${error.message}`), {
        target,
      });
      return;
    }

    if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;

    const transferId = message.transferId;
    const key = `${target}:${transferId}`;

    if (message.type === 'file-meta') {
      if (
        typeof transferId !== 'string' ||
        !transferId ||
        typeof message.name !== 'string' ||
        !Number.isSafeInteger(message.size) ||
        message.size < 0 ||
        typeof message.hash !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(message.hash)
      ) {
        reportFileError(onError, new Error('Metadatos de archivo incompletos o inválidos.'), {
          target,
          transferId,
        });
        return;
      }
      if (message.size > MAX_FILE_SIZE) {
        reportFileError(onError, new Error('El archivo supera el límite de 50 MB'), {
          target,
          transferId,
        });
        return;
      }

      const reception = {
        target,
        transferId,
        name: message.name,
        size: message.size,
        mime: typeof message.mime === 'string' ? message.mime : 'application/octet-stream',
        hash: message.hash.toLowerCase(),
        chunks: [],
        received: 0,
        index: 0,
        pendingChunk: null,
      };
      const previous = receptions.get(key);
      if (previous?.pendingChunk && pendingChunks.get(target) === key) pendingChunks.delete(target);
      receptions.set(key, reception);
      onMeta({
        transferId,
        target,
        name: reception.name,
        size: reception.size,
        mime: reception.mime,
      });
      return;
    }

    if (message.type === 'file-chunk-meta') {
      const reception = receptions.get(key);
      if (
        !reception ||
        reception.pendingChunk ||
        !Number.isSafeInteger(message.index) ||
        message.index !== reception.index ||
        !Number.isSafeInteger(message.size) ||
        message.size < 1 ||
        message.size !== Math.min(FILE_CHUNK_SIZE, reception.size - reception.received) ||
        reception.received + message.size > reception.size
      ) {
        receptions.delete(key);
        if (pendingChunks.get(target) === key) pendingChunks.delete(target);
        reportFileError(onError, new Error('Chunk de archivo desconocido o fuera de orden.'), {
          transferId,
          target,
        });
        return;
      }
      reception.pendingChunk = { index: message.index, size: message.size };
      pendingChunks.set(target, key);
      return;
    }

    if (message.type === 'file-end') {
      const reception = receptions.get(key);
      if (
        !reception ||
        reception.pendingChunk ||
        reception.received !== reception.size
      ) {
        receptions.delete(key);
        if (pendingChunks.get(target) === key) pendingChunks.delete(target);
        reportFileError(onError, new Error('La transferencia terminó con datos incompletos.'), {
          transferId,
          target,
        });
        return;
      }

      try {
        const blob = new Blob(reception.chunks, { type: reception.mime });
        const verified = await verifyBlobHash(blob, reception.hash);
        await onEnd({
          transferId,
          target,
          blob,
          hash: reception.hash,
          verified,
          name: reception.name,
          size: reception.size,
        });
      } catch (error) {
        reportFileError(onError, error, { transferId, target });
      } finally {
        receptions.delete(key);
        if (pendingChunks.get(target) === key) pendingChunks.delete(target);
      }
    }
    return;
  }

  if (data instanceof ArrayBuffer) {
    const key = pendingChunks.get(target);
    const reception = key ? receptions.get(key) : null;
    if (!reception || !reception.pendingChunk) {
      reportFileError(onError, new Error('Se recibió un chunk sin sus metadatos.'), { target });
      return;
    }

    const chunk = new Uint8Array(data);
    if (chunk.byteLength !== reception.pendingChunk.size) {
      receptions.delete(key);
      reception.pendingChunk = null;
      pendingChunks.delete(target);
      reportFileError(onError, new Error('El tamaño del chunk recibido no coincide.'), {
        transferId: reception.transferId,
        target,
      });
      return;
    }

    reception.chunks.push(chunk);
    reception.received += chunk.byteLength;
    reception.index += 1;
    reception.pendingChunk = null;
    pendingChunks.delete(target);
    onChunk({
      transferId: reception.transferId,
      target,
      received: reception.received,
      total: reception.size,
    });
    return;
  }

  reportFileError(onError, new Error('Formato de mensaje de archivo no soportado.'), { target });
}
