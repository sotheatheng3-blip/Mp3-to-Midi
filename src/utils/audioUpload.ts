export type UploadPhase =
  | 'idle'
  | 'validating'
  | 'uploading'
  | 'transcribing'
  | 'complete'
  | 'cancelled'
  | 'error';

export interface UploadProgressState {
  phase: UploadPhase;
  percent: number; // 0..100
  loadedBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
  etaSeconds: number | null;
}

export class UploadCancelledError extends Error {
  constructor() {
    super('Upload cancelled.');
    this.name = 'UploadCancelledError';
  }
}

export class UploadTimeoutError extends Error {
  constructor(seconds: number) {
    super(
      `Upload and transcription timed out after ${seconds} seconds. Please check your connection and tap Retry.`
    );
    this.name = 'UploadTimeoutError';
  }
}

export function calculateUploadProgress(
  loadedBytes: number,
  totalBytes: number,
  elapsedMs: number
): Pick<UploadProgressState, 'percent' | 'loadedBytes' | 'totalBytes' | 'bytesPerSecond' | 'etaSeconds'> {
  const safeTotal = Math.max(0, Number.isFinite(totalBytes) ? totalBytes : 0);
  const safeLoaded = Math.max(0, Math.min(safeTotal || loadedBytes, Number.isFinite(loadedBytes) ? loadedBytes : 0));
  const percent =
    safeTotal > 0 ? Math.min(100, Math.max(0, Math.round((safeLoaded / safeTotal) * 100))) : 0;

  const elapsedSec = elapsedMs / 1000;
  const bytesPerSecond = elapsedSec >= 0.15 && safeLoaded > 0 ? safeLoaded / elapsedSec : 0;
  const remaining = Math.max(0, safeTotal - safeLoaded);
  const etaSeconds =
    bytesPerSecond > 0 && remaining > 0 ? Math.max(1, Math.ceil(remaining / bytesPerSecond)) : null;

  return {
    percent,
    loadedBytes: safeLoaded,
    totalBytes: safeTotal,
    bytesPerSecond,
    etaSeconds,
  };
}

export function formatTransferRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
  if (bytesPerSecond < 1024 * 1024) {
    return `${(bytesPerSecond / 1024).toFixed(0)} KB/s`;
  }
  return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatUploadEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `~${Math.ceil(seconds)}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.ceil(seconds % 60);
  return `~${mins}m ${String(secs).padStart(2, '0')}s left`;
}

export interface UploadRequestHandle<T> {
  promise: Promise<T>;
  abort: () => void;
}

/**
 * Uploads FormData via XMLHttpRequest so the UI can display real byte-level
 * upload progress, transfer rate, ETA, and clean cancellation.
 */
export function uploadAudioWithProgress<T>(
  url: string,
  formData: FormData,
  options: {
    totalBytesFallback?: number;
    timeoutMs?: number;
    onProgress?: (state: UploadProgressState) => void;
  } = {}
): UploadRequestHandle<T> {
  const timeoutMs = options.timeoutMs ?? 350_000;
  const timeoutSeconds = Math.round(timeoutMs / 1000);
  const fallbackTotal = Math.max(0, options.totalBytesFallback ?? 0);
  const startedAt = Date.now();
  const xhr = new XMLHttpRequest();

  const abort = () => {
    xhr.abort();
  };

  const promise = new Promise<T>((resolve, reject) => {
    options.onProgress?.({
      phase: 'uploading',
      percent: 0,
      loadedBytes: 0,
      totalBytes: fallbackTotal,
      bytesPerSecond: 0,
      etaSeconds: null,
    });

    xhr.open('POST', url, true);
    xhr.timeout = timeoutMs;
    xhr.responseType = 'text';

    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable && event.total > 0 ? event.total : fallbackTotal;
      const metrics = calculateUploadProgress(event.loaded, total, Date.now() - startedAt);
      options.onProgress?.({
        phase: metrics.percent >= 100 ? 'transcribing' : 'uploading',
        ...metrics,
      });
    };

    xhr.upload.onload = () => {
      options.onProgress?.({
        phase: 'transcribing',
        percent: 100,
        loadedBytes: fallbackTotal,
        totalBytes: fallbackTotal,
        bytesPerSecond: 0,
        etaSeconds: null,
      });
    };

    xhr.onload = () => {
      let parsed: (T & { error?: string }) | null = null;
      try {
        parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as T & { error?: string }) : null;
      } catch {
        parsed = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && parsed) {
        options.onProgress?.({
          phase: 'complete',
          percent: 100,
          loadedBytes: fallbackTotal,
          totalBytes: fallbackTotal,
          bytesPerSecond: 0,
          etaSeconds: null,
        });
        resolve(parsed);
      } else {
        const message =
          parsed?.error ||
          (xhr.status === 413
            ? 'File exceeds the 150 MB upload limit. Please select a smaller audio file.'
            : 'Failed to transcribe audio file.');
        reject(new Error(message));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error during upload. Please check your connection and tap Retry.'));
    };

    xhr.ontimeout = () => {
      reject(new UploadTimeoutError(timeoutSeconds));
    };

    xhr.onabort = () => {
      reject(new UploadCancelledError());
    };

    xhr.send(formData);
  });

  return { promise, abort };
}
