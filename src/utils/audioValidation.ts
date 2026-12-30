export interface SupportedAudioFormat {
  id: 'mp3' | 'wav' | 'ogg' | 'aiff' | 'm4a' | 'aac';
  label: string;
  extensions: readonly string[];
  mimeTypes: readonly string[];
}

export const SUPPORTED_AUDIO_FORMATS: readonly SupportedAudioFormat[] = [
  {
    id: 'mp3',
    label: 'MP3',
    extensions: ['.mp3'],
    mimeTypes: ['audio/mpeg', 'audio/mp3'],
  },
  {
    id: 'wav',
    label: 'WAV',
    extensions: ['.wav'],
    mimeTypes: ['audio/wav', 'audio/wave', 'audio/x-wav'],
  },
  {
    id: 'ogg',
    label: 'OGG',
    extensions: ['.ogg'],
    mimeTypes: ['audio/ogg', 'application/ogg', 'audio/x-ogg'],
  },
  {
    id: 'aiff',
    label: 'AIFF',
    extensions: ['.aiff', '.aif'],
    mimeTypes: ['audio/aiff', 'audio/x-aiff'],
  },
  {
    id: 'm4a',
    label: 'M4A',
    extensions: ['.m4a'],
    mimeTypes: ['audio/mp4', 'audio/m4a', 'audio/x-m4a'],
  },
  {
    id: 'aac',
    label: 'AAC',
    extensions: ['.aac'],
    mimeTypes: ['audio/aac', 'audio/aacp', 'audio/x-aac'],
  },
] as const;

export const ACCEPTED_AUDIO_EXTENSIONS: readonly string[] = SUPPORTED_AUDIO_FORMATS.flatMap(
  (f) => f.extensions
);

export const ACCEPTED_AUDIO_INPUT_ATTRIBUTE = [
  ...ACCEPTED_AUDIO_EXTENSIONS,
  ...SUPPORTED_AUDIO_FORMATS.flatMap((f) => f.mimeTypes),
].join(',');

export const MAX_AUDIO_SIZE_MB = 150;
export const MAX_AUDIO_SIZE_BYTES = MAX_AUDIO_SIZE_MB * 1024 * 1024;
export const MAX_AUDIO_DURATION_SECONDS = 300; // strictly under 5 minutes
export const LARGE_DECODE_THRESHOLD_BYTES = 25 * 1024 * 1024; // probe metadata first above 25 MB

export type AudioValidationErrorCode =
  | 'multiple-files'
  | 'unsupported-format'
  | 'empty-file'
  | 'file-too-large'
  | 'duration-too-long'
  | 'unreadable-audio';

export interface AudioValidationError {
  code: AudioValidationErrorCode;
  title: string;
  message: string;
  hint: string;
  fileName?: string;
}

export type FileCheckResult =
  | { ok: true; format: SupportedAudioFormat }
  | { ok: false; error: AudioValidationError };

export type DurationCheckResult =
  | { ok: true }
  | { ok: false; error: AudioValidationError };

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatAudioDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getFileExtension(fileName: string): string {
  const trimmed = fileName.trim().toLowerCase();
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === trimmed.length - 1) return '';
  return trimmed.slice(lastDot);
}

export function normalizeMimeType(rawMime: string): string {
  return (rawMime || '').toLowerCase().split(';')[0].trim();
}

export function detectSupportedFormat(
  fileName: string,
  mimeType: string
): SupportedAudioFormat | null {
  const ext = getFileExtension(fileName);
  const cleanMime = normalizeMimeType(mimeType);

  if (ext) {
    const byExt = SUPPORTED_AUDIO_FORMATS.find((f) => f.extensions.includes(ext));
    if (byExt) return byExt;
    // Unknown extension: do not fall back to generic audio/* MIME (rejects .flac, .wma, .webm, etc.)
    return null;
  }

  if (cleanMime) {
    const byMime = SUPPORTED_AUDIO_FORMATS.find((f) => f.mimeTypes.includes(cleanMime));
    if (byMime) return byMime;
  }

  return null;
}

export function validateAudioFileCount(fileCount: number): AudioValidationError | null {
  if (fileCount > 1) {
    return {
      code: 'multiple-files',
      title: 'Please upload one file at a time',
      message: `You selected ${fileCount} files. This uploader accepts a single audio recording per transcription.`,
      hint: 'Drag and drop or select just one MP3, WAV, OGG, AIFF, M4A, or AAC file.',
    };
  }
  return null;
}

export function validateAudioFileMeta(file: {
  name: string;
  size: number;
  type: string;
}): FileCheckResult {
  const format = detectSupportedFormat(file.name, file.type);
  if (!format) {
    const ext = getFileExtension(file.name);
    const detectedLabel = ext
      ? `"${ext.toUpperCase()}"`
      : normalizeMimeType(file.type)
        ? `"${normalizeMimeType(file.type)}"`
        : 'unknown file type';

    return {
      ok: false,
      error: {
        code: 'unsupported-format',
        title: 'Unsupported audio format',
        message: `"${file.name}" (${detectedLabel}) is not supported.`,
        hint: 'Supported formats: MP3, WAV, OGG, AIFF (.aif / .aiff), M4A, and AAC.',
        fileName: file.name,
      },
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      ok: false,
      error: {
        code: 'empty-file',
        title: 'Audio file is empty',
        message: `"${file.name}" contains no audio data (0 B).`,
        hint: 'Choose a valid recording that has finished downloading or exporting.',
        fileName: file.name,
      },
    };
  }

  if (file.size > MAX_AUDIO_SIZE_BYTES) {
    return {
      ok: false,
      error: {
        code: 'file-too-large',
        title: `File exceeds ${MAX_AUDIO_SIZE_MB} MB limit`,
        message: `"${file.name}" is ${formatFileSize(file.size)}, which is over the ${MAX_AUDIO_SIZE_MB} MB maximum.`,
        hint: 'Compress the track to MP3/M4A/AAC or trim the clip before uploading.',
        fileName: file.name,
      },
    };
  }

  return { ok: true, format };
}

export function validateAudioDuration(
  fileName: string,
  durationSeconds: number
): DurationCheckResult {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
    return {
      ok: false,
      error: {
        code: 'unreadable-audio',
        title: 'Unable to read audio length',
        message: `Could not determine the duration of "${fileName}".`,
        hint: 'Ensure the file is not corrupted and is saved as standard MP3, WAV, OGG, AIFF, M4A, or AAC.',
        fileName,
      },
    };
  }

  if (durationSeconds >= MAX_AUDIO_DURATION_SECONDS) {
    return {
      ok: false,
      error: {
        code: 'duration-too-long',
        title: 'Audio must be under 5 minutes',
        message: `"${fileName}" is ${formatAudioDuration(durationSeconds)} (${Math.round(durationSeconds)}s). Audio files must be under 5:00 (${MAX_AUDIO_DURATION_SECONDS}s).`,
        hint: 'Trim the recording to under 5 minutes and try uploading again.',
        fileName,
      },
    };
  }

  return { ok: true };
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

/**
 * Lightweight header check used only when browser decoding cannot determine duration,
 * to reject clearly bogus/corrupted files (e.g., a .txt renamed to .mp3) while
 * still allowing valid audio containers whose codec may not decode locally.
 */
export function hasKnownAudioHeader(headerBytes: Uint8Array): boolean {
  if (headerBytes.length < 4) return false;

  // MP3: ID3 tag or MPEG audio frame sync
  if (asciiAt(headerBytes, 0, 3) === 'ID3') return true;
  if (headerBytes[0] === 0xff && (headerBytes[1] & 0xe0) === 0xe0) return true;

  // WAV: RIFF....WAVE
  if (asciiAt(headerBytes, 0, 4) === 'RIFF' && asciiAt(headerBytes, 8, 4) === 'WAVE') return true;

  // OGG: OggS
  if (asciiAt(headerBytes, 0, 4) === 'OggS') return true;

  // AIFF / AIFC: FORM....AIFF or FORM....AIFC
  if (
    asciiAt(headerBytes, 0, 4) === 'FORM' &&
    (asciiAt(headerBytes, 8, 4) === 'AIFF' || asciiAt(headerBytes, 8, 4) === 'AIFC')
  ) {
    return true;
  }

  // M4A / MP4 AAC: ISO BMFF "ftyp" box
  if (asciiAt(headerBytes, 4, 4) === 'ftyp') return true;

  // AAC: ADIF header or ADTS sync word
  if (asciiAt(headerBytes, 0, 4) === 'ADIF') return true;
  if (headerBytes[0] === 0xff && (headerBytes[1] & 0xf6) === 0xf0) return true;

  return false;
}

export function buildUnreadableAudioError(fileName: string): AudioValidationError {
  return {
    code: 'unreadable-audio',
    title: 'Could not read audio file',
    message: `"${fileName}" does not appear to be a valid or readable audio recording.`,
    hint: 'Verify the file is not corrupted or renamed from another format, then try again.',
    fileName,
  };
}
