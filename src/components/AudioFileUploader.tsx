import React, { useCallback, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  FileAudio,
  Loader2,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import {
  ACCEPTED_AUDIO_INPUT_ATTRIBUTE,
  LARGE_DECODE_THRESHOLD_BYTES,
  MAX_AUDIO_DURATION_SECONDS,
  MAX_AUDIO_SIZE_MB,
  buildUnreadableAudioError,
  formatAudioDuration,
  formatFileSize,
  hasKnownAudioHeader,
  validateAudioDuration,
  validateAudioFileCount,
  validateAudioFileMeta,
  type AudioValidationError,
} from '../utils/audioValidation';
import {
  formatTransferRate,
  formatUploadEta,
  type UploadProgressState,
} from '../utils/audioUpload';
import { detectAudioBpm } from '../utils/musicTheory';

export interface ValidatedAudioMeta {
  name: string;
  sizeBytes: number;
  durationSeconds: number;
  formatLabel?: string;
}

export interface AudioFileUploaderProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  isProcessing: boolean;
  progressStage: string;
  uploadProgress?: UploadProgressState | null;
  selectedFileMeta: ValidatedAudioMeta | null;
  errorMessage: string | null;
  onFileAccepted: (
    file: File,
    decodedBuffer: AudioBuffer | null,
    durationSeconds: number,
    detectedAudioBpm?: number | null
  ) => void;
  onValidationError: (msg: string) => void;
  onClearError?: () => void;
  onCancelUpload?: () => void;
  canRetry?: boolean;
  onRetry?: () => void;
  onBusyChange?: (busy: boolean) => void;
}

function probeAudioMetadata(file: File): Promise<number> {
  return new Promise<number>((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    let settled = false;
    const finish = (duration: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    const timeoutId = window.setTimeout(() => finish(0), 6000);
    audio.onloadedmetadata = () => {
      const d = Number.isFinite(audio.duration) ? audio.duration : 0;
      finish(d);
    };
    audio.onerror = () => finish(0);
    audio.src = url;
  });
}

export async function probeAudioFile(
  file: File
): Promise<{ buffer: AudioBuffer | null; duration: number }> {
  // For large files (>25 MB up to 150 MB), probe duration via <audio> metadata first
  // to avoid duplicating huge PCM buffers in memory just to validate length.
  if (file.size > LARGE_DECODE_THRESHOLD_BYTES) {
    const metaDuration = await probeAudioMetadata(file);
    if (metaDuration > 0) {
      return { buffer: null, duration: metaDuration };
    }
  }

  try {
    const arrayBuf = await file.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      try {
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        const duration = decoded.duration;
        await ctx.close();
        return { buffer: decoded, duration };
      } catch {
        await ctx.close();
      }
    }
  } catch {
    // Fallback to <audio> element metadata probe
  }

  const fallbackDuration = await probeAudioMetadata(file);
  return { buffer: null, duration: fallbackDuration };
}

async function readFileHeaderBytes(file: File, length = 16): Promise<Uint8Array> {
  try {
    const slice = await file.slice(0, length).arrayBuffer();
    return new Uint8Array(slice);
  } catch {
    return new Uint8Array(0);
  }
}

export const AudioFileUploader: React.FC<AudioFileUploaderProps> = ({
  fileInputRef,
  isProcessing,
  progressStage,
  uploadProgress = null,
  selectedFileMeta,
  errorMessage,
  onFileAccepted,
  onValidationError,
  onClearError,
  onCancelUpload,
  canRetry = false,
  onRetry,
  onBusyChange,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [validatingName, setValidatingName] = useState<string | null>(null);
  const [localError, setLocalError] = useState<AudioValidationError | null>(null);
  const [lastValidated, setLastValidated] = useState<ValidatedAudioMeta | null>(null);
  const dragDepth = useRef(0);

  const reportError = useCallback(
    (err: AudioValidationError) => {
      setLocalError(err);
      setLastValidated(null);
      onValidationError(`${err.title}: ${err.message} ${err.hint}`.trim());
    },
    [onValidationError]
  );

  const clearErrors = useCallback(() => {
    setLocalError(null);
    onClearError?.();
  }, [onClearError]);

  const validateAndAccept = useCallback(
    async (files: FileList | File[]) => {
      if (isProcessing || isValidating) return;

      const countError = validateAudioFileCount(files.length);
      if (countError) {
        reportError(countError);
        return;
      }

      const file = files[0];
      if (!file) return;

      setLocalError(null);
      onClearError?.();

      // Step 1: Fast metadata check (format, non-empty, <= 150 MB) before reading bytes
      const metaCheck = validateAudioFileMeta({
        name: file.name,
        size: file.size,
        type: file.type,
      });
      if (!metaCheck.ok) {
        reportError(metaCheck.error);
        return;
      }

      // Step 2: Check duration (strictly under 5 minutes / 300 seconds)
      setIsValidating(true);
      setValidatingName(file.name);
      onBusyChange?.(true);

      try {
        const { buffer, duration } = await probeAudioFile(file);

        // Reject renamed/corrupted non-audio files when neither decoder nor <audio> can read them
        if (!buffer && duration <= 0) {
          const headerBytes = await readFileHeaderBytes(file, 16);
          if (!hasKnownAudioHeader(headerBytes)) {
            reportError(buildUnreadableAudioError(file.name));
            return;
          }
        }

        const durationCheck = validateAudioDuration(file.name, duration);
        if (!durationCheck.ok) {
          reportError(durationCheck.error);
          return;
        }

        const detectedBpm = buffer ? detectAudioBpm(buffer) : null;
        setLastValidated({
          name: file.name,
          sizeBytes: file.size,
          durationSeconds: duration,
          formatLabel: metaCheck.format.label,
        });
        onFileAccepted(file, buffer, duration, detectedBpm);
      } catch {
        reportError(buildUnreadableAudioError(file.name));
      } finally {
        setIsValidating(false);
        setValidatingName(null);
        onBusyChange?.(false);
      }
    },
    [isProcessing, isValidating, reportError, onClearError, onBusyChange, onFileAccepted]
  );

  const openFilePicker = useCallback(() => {
    if (!isProcessing && !isValidating) {
      fileInputRef.current?.click();
    }
  }, [isProcessing, isValidating, fileInputRef]);

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isProcessing || isValidating) return;
    dragDepth.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = isProcessing || isValidating ? 'none' : 'copy';
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setIsDragging(false);
    if (isProcessing || isValidating) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void validateAndAccept(e.dataTransfer.files);
    }
  };

  const handleDragEnd = () => {
    dragDepth.current = 0;
    setIsDragging(false);
  };

  const isBusy = isProcessing || isValidating;
  const phase = isValidating
    ? 'validating'
    : uploadProgress?.phase && uploadProgress.phase !== 'idle'
      ? uploadProgress.phase
      : isProcessing
        ? 'transcribing'
        : 'idle';

  const isUploadingPhase = isBusy && phase === 'uploading';
  const isTranscribingPhase = isBusy && phase === 'transcribing';
  const percent = isUploadingPhase
    ? Math.min(100, Math.max(0, Math.round(uploadProgress?.percent ?? 0)))
    : isTranscribingPhase
      ? 100
      : 0;

  const transferRateLabel = isUploadingPhase
    ? formatTransferRate(uploadProgress?.bytesPerSecond ?? 0)
    : '';
  const etaLabel = isUploadingPhase ? formatUploadEta(uploadProgress?.etaSeconds ?? null) : '';

  const loadedBytes = uploadProgress?.loadedBytes ?? 0;
  const totalBytes = uploadProgress?.totalBytes || selectedFileMeta?.sizeBytes || 0;

  const activeError =
    localError ??
    (errorMessage
      ? {
          code: 'unreadable-audio' as const,
          title: 'Upload failed',
          message: errorMessage,
          hint: '',
        }
      : null);

  const hasError = Boolean(activeError) && !isBusy;
  const wasCancelled = !isBusy && !hasError && uploadProgress?.phase === 'cancelled';

  const step1Done = isUploadingPhase || isTranscribingPhase;
  const step2Done = isTranscribingPhase;

  return (
    <div className="space-y-3" onDragEnd={handleDragEnd}>
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_AUDIO_INPUT_ATTRIBUTE}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            void validateAndAccept(files);
          }
          e.target.value = '';
        }}
      />

      <div
        role={isBusy ? 'region' : 'button'}
        tabIndex={isBusy ? undefined : 0}
        aria-label={isBusy ? 'Audio upload progress' : 'Upload audio file'}
        aria-busy={isBusy || undefined}
        aria-describedby={isBusy ? undefined : 'audio-uploader-limits'}
        onClick={isBusy ? undefined : openFilePicker}
        onKeyDown={
          isBusy
            ? undefined
            : (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openFilePicker();
                }
              }
        }
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`min-h-[260px] rounded-xl border-2 border-dashed transition-colors p-7 sm:p-8 flex flex-col items-center justify-center text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
          isDragging
            ? 'border-indigo-600 bg-indigo-50/75 cursor-copy'
            : isBusy
              ? 'border-indigo-200 bg-white cursor-default'
              : hasError
                ? 'border-red-300 bg-red-50/25 hover:border-indigo-400 hover:bg-slate-50/60 cursor-pointer'
                : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/60 cursor-pointer'
        }`}
      >
        {isBusy ? (
          <div className="max-w-md w-full space-y-4" aria-live="polite" data-testid="upload-progress-panel">
            <div className="w-12 h-12 mx-auto rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>

            <div>
              <h3 className="text-lg font-semibold text-slate-900">
                {isValidating
                  ? 'Validating audio file...'
                  : isUploadingPhase
                    ? `Uploading audio (${percent}%)`
                    : 'Transcribing instruments to MIDI'}
              </h3>
              <p className="text-sm text-slate-600 mt-1">
                {isValidating
                  ? `Checking format, size, and duration for ${validatingName || 'selected file'}...`
                  : isUploadingPhase
                    ? 'Transferring your recording securely for transcription...'
                    : progressStage || 'Analyzing harmonies, stems, and timing...'}
              </p>
            </div>

            {/* Phase Progress Stepper */}
            <div className="flex items-center justify-center gap-2 text-[11px] font-medium">
              <span
                className={`inline-flex items-center gap-1 ${
                  step1Done ? 'text-emerald-700' : 'text-indigo-700 font-semibold'
                }`}
              >
                {step1Done && <Check className="w-3 h-3" aria-hidden="true" />}
                Validate
              </span>
              <span className="text-slate-300" aria-hidden="true">→</span>
              <span
                className={`inline-flex items-center gap-1 ${
                  step2Done
                    ? 'text-emerald-700'
                    : isUploadingPhase
                      ? 'text-indigo-700 font-semibold'
                      : 'text-slate-400'
                }`}
              >
                {step2Done && <Check className="w-3 h-3" aria-hidden="true" />}
                Upload
              </span>
              <span className="text-slate-300" aria-hidden="true">→</span>
              <span
                className={`inline-flex items-center gap-1 ${
                  isTranscribingPhase ? 'text-indigo-700 font-semibold' : 'text-slate-400'
                }`}
              >
                Transcribe
              </span>
            </div>

            {/* Real Upload Progress Bar */}
            <div className="space-y-1.5 text-left">
              <div
                role="progressbar"
                aria-label={
                  isValidating
                    ? 'Validating audio file'
                    : isUploadingPhase
                      ? 'Audio upload progress'
                      : 'MIDI transcription in progress'
                }
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={isUploadingPhase || isTranscribingPhase ? percent : undefined}
                className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200"
              >
                <div
                  className={`h-full rounded-full transition-[width] duration-150 ${
                    isTranscribingPhase
                      ? 'bg-emerald-500 animate-pulse w-full'
                      : isValidating
                        ? 'bg-indigo-400 animate-pulse w-1/3'
                        : 'bg-indigo-600'
                  }`}
                  style={isUploadingPhase ? { width: `${percent}%` } : undefined}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-600">
                <span>
                  {isValidating
                    ? 'Checking file...'
                    : isUploadingPhase && totalBytes > 0
                      ? `${formatFileSize(loadedBytes)} / ${formatFileSize(totalBytes)}`
                      : isTranscribingPhase
                        ? 'Upload complete · Processing...'
                        : 'Preparing upload...'}
                </span>
                <span className="flex items-center gap-2 text-slate-500">
                  {transferRateLabel && <span>{transferRateLabel}</span>}
                  {etaLabel && <span>{etaLabel}</span>}
                  {isUploadingPhase && (
                    <span className="font-semibold text-indigo-700">{percent}%</span>
                  )}
                  {isTranscribingPhase && (
                    <span className="font-semibold text-emerald-700">100%</span>
                  )}
                </span>
              </div>
            </div>

            {!isValidating && selectedFileMeta && !lastValidated && (
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-slate-500 font-mono tabular-nums">
                <span className="truncate max-w-[200px] text-slate-700 font-sans font-medium">
                  {selectedFileMeta.name}
                </span>
                {selectedFileMeta.durationSeconds > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formatAudioDuration(selectedFileMeta.durationSeconds)}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{formatFileSize(selectedFileMeta.sizeBytes)}</span>
              </div>
            )}

            {!isValidating && onCancelUpload && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancelUpload();
                  }}
                  aria-label="Cancel upload"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 bg-white border border-slate-200 hover:border-red-200 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel Upload</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="max-w-md space-y-4 pointer-events-none">
            <div
              className={`w-12 h-12 mx-auto rounded-lg flex items-center justify-center transition-colors ${
                isDragging
                  ? 'bg-indigo-100 text-indigo-700'
                  : hasError
                    ? 'bg-red-50 text-red-600'
                    : 'bg-slate-100 text-slate-700'
              }`}
            >
              <Upload className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-lg font-semibold text-slate-900">
                {isDragging
                  ? 'Drop your audio file to validate and upload'
                  : 'Click to select a file from your drive or drag it here'}
              </h3>
              <p id="audio-uploader-limits" className="text-sm text-slate-600 text-balance">
                Supports MP3, WAV, OGG, AIFF, M4A, and AAC
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
                <span className="whitespace-nowrap">
                  Under {formatAudioDuration(MAX_AUDIO_DURATION_SECONDS)} ({MAX_AUDIO_DURATION_SECONDS}s)
                </span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">Max size {MAX_AUDIO_SIZE_MB} MB</span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <span className="whitespace-nowrap">Single file</span>
              </p>
            </div>

            <div className="pt-2">
              <span className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg">
                <FileAudio className="w-4 h-4" />
                {hasError ? 'Choose Another File' : 'Choose Audio File'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Inline Client-Side Validation Confirmation */}
      {isProcessing && lastValidated && (
        <div
          aria-live="polite"
          className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-medium truncate">{lastValidated.name}</span>
          </div>
          <div className="font-mono tabular-nums text-emerald-800 whitespace-nowrap shrink-0">
            {lastValidated.formatLabel ? `${lastValidated.formatLabel} · ` : ''}
            {lastValidated.durationSeconds > 0
              ? `${formatAudioDuration(lastValidated.durationSeconds)} · `
              : ''}
            {formatFileSize(lastValidated.sizeBytes)}
          </div>
        </div>
      )}

      {/* Subtle Cancellation Notice */}
      {wasCancelled && (
        <div
          role="status"
          aria-live="polite"
          className="px-4 py-3 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-between gap-3 text-xs text-slate-700"
        >
          <span>Upload cancelled. Drop or select another audio file whenever you are ready.</span>
          {onClearError && (
            <button
              type="button"
              onClick={onClearError}
              aria-label="Dismiss notice"
              className="p-1 text-slate-500 hover:text-slate-800 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Clear, Actionable Validation & Upload Error Banner */}
      {hasError && activeError && (
        <div
          role="alert"
          aria-live="assertive"
          className="p-4 rounded-lg bg-red-50 border border-red-200 flex flex-wrap items-start justify-between gap-3 text-sm text-red-900"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-semibold text-red-900 leading-snug">
                {activeError.title}
              </div>
              <p className="text-xs text-red-800 break-words leading-relaxed">
                {activeError.message}
              </p>
              {activeError.hint && (
                <p className="text-xs text-red-700 leading-relaxed">{activeError.hint}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canRetry && onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            )}
            <button
              type="button"
              onClick={clearErrors}
              aria-label="Dismiss error"
              className="p-1 text-red-500 hover:text-red-800 hover:bg-red-100 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
