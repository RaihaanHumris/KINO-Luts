export interface RecordedVideoResult {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  width: number;
  height: number;
}

export interface VideoRecorderSession {
  hasAudio: boolean;
  mimeType: string;
  stop: () => Promise<RecordedVideoResult>;
  cancel: () => void;
}

const PREFERRED_MIME_TYPES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.4d002a,mp4a.40.2',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=h264,opus',
  'video/webm',
];

export function pickSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const type of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    } catch {
      // Ignore probe error
    }
  }
  return '';
}

export function getVideoExtension(mimeType: string): 'mp4' | 'webm' {
  return mimeType.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

export async function startCanvasVideoRecording(
  canvas: HTMLCanvasElement,
  options: { includeAudio: boolean; onAudioFallback?: () => void }
): Promise<VideoRecorderSession> {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof canvas.captureStream !== 'function'
  ) {
    throw new Error('Browser ini belum mendukung perekaman video langsung.');
  }

  const canvasStream = canvas.captureStream(30);
  const videoTracks = canvasStream.getVideoTracks();
  if (videoTracks.length === 0) {
    throw new Error('Gagal menangkap stream video dari viewfinder.');
  }

  let micStream: MediaStream | null = null;
  let hasAudio = false;

  if (
    options.includeAudio &&
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  ) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      hasAudio = micStream.getAudioTracks().length > 0;
    } catch {
      hasAudio = false;
      options.onAudioFallback?.();
    }
  }

  const combinedStream = new MediaStream([
    ...videoTracks,
    ...(micStream ? micStream.getAudioTracks() : []),
  ]);

  const preferredMime = pickSupportedVideoMimeType();
  let recorder: MediaRecorder;
  try {
    const recOptions: MediaRecorderOptions = {
      videoBitsPerSecond: 12_000_000,
      ...(preferredMime ? { mimeType: preferredMime } : {}),
    };
    recorder = new MediaRecorder(combinedStream, recOptions);
  } catch {
    recorder = preferredMime
      ? new MediaRecorder(combinedStream, { mimeType: preferredMime })
      : new MediaRecorder(combinedStream);
  }

  const chunks: Blob[] = [];
  const startedAt = performance.now();
  const recWidth = canvas.width;
  const recHeight = canvas.height;
  let cleanedUp = false;

  const cleanupTracks = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    videoTracks.forEach((t) => t.stop());
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
  };

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  // Request periodic data slices for lower memory pressure on long takes
  recorder.start(500);

  const resolvedMime = recorder.mimeType || preferredMime || 'video/webm';

  const stop = (): Promise<RecordedVideoResult> =>
    new Promise((resolve, reject) => {
      if (recorder.state === 'inactive') {
        cleanupTracks();
        const finalMime = recorder.mimeType || resolvedMime;
        const blob = new Blob(chunks, { type: finalMime });
        resolve({
          blob,
          mimeType: finalMime,
          durationSec: Math.max(1, (performance.now() - startedAt) / 1000),
          width: recWidth,
          height: recHeight,
        });
        return;
      }

      recorder.onstop = () => {
        cleanupTracks();
        const finalMime = recorder.mimeType || resolvedMime;
        const blob = new Blob(chunks, { type: finalMime });
        if (blob.size === 0) {
          reject(new Error('Rekaman video terlalu singkat atau kosong.'));
          return;
        }
        resolve({
          blob,
          mimeType: finalMime,
          durationSec: Math.max(1, (performance.now() - startedAt) / 1000),
          width: recWidth,
          height: recHeight,
        });
      };

      recorder.onerror = () => {
        cleanupTracks();
        reject(new Error('Terjadi kesalahan saat menyimpan rekaman video.'));
      };

      try {
        recorder.stop();
      } catch (err) {
        cleanupTracks();
        reject(err instanceof Error ? err : new Error('Gagal menghentikan rekaman.'));
      }
    });

  const cancel = () => {
    try {
      if (recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.stop();
      }
    } catch {
      // Ignore stop errors during cancel
    } finally {
      cleanupTracks();
    }
  };

  return {
    hasAudio,
    mimeType: resolvedMime,
    stop,
    cancel,
  };
}
