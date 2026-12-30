import type { TranscriptionProject } from '../types/midi';
import { buildMidiBytes } from './midiExporter';
import { buildMusicXml } from './musicXmlExporter';

export interface LocalDriveRecord {
  id: string;
  title: string;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  durationSeconds: number;
  tempoBpm: number;
  trackCount: number;
  createdAt: string;
  hasAudioFile: boolean;
  project: TranscriptionProject;
}

export interface StorageQuotaInfo {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  persisted: boolean;
  backend: 'opfs' | 'indexeddb';
}

const DB_NAME = 'stemscore-local-drive';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_AUDIO = 'audio_files';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO)) {
        db.createObjectStore(STORE_AUDIO);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local drive database.'));
  });
}

async function hasOpfsSupport(): Promise<boolean> {
  try {
    if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
      return false;
    }
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

async function writeOpfsAudio(id: string, blob: Blob): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('audio-cache', { create: true });
  const fileHandle = await dir.getFileHandle(`${id}.bin`, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

async function readOpfsAudio(id: string): Promise<Blob | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('audio-cache', { create: false });
    const fileHandle = await dir.getFileHandle(`${id}.bin`, { create: false });
    return await fileHandle.getFile();
  } catch {
    return null;
  }
}

async function deleteOpfsAudio(id: string): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('audio-cache', { create: false });
    await dir.removeEntry(`${id}.bin`);
  } catch {
    // ignore if missing
  }
}

export async function getLocalDriveQuota(): Promise<StorageQuotaInfo> {
  const opfs = await hasOpfsSupport();
  let usageBytes = 0;
  let quotaBytes = 0;
  let persisted = false;

  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage || 0;
      quotaBytes = est.quota || 0;
    }
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // ignore estimate failures
  }

  return {
    supported: typeof indexedDB !== 'undefined' || opfs,
    usageBytes,
    quotaBytes,
    persisted,
    backend: opfs ? 'opfs' : 'indexeddb',
  };
}

export async function requestPersistentLocalStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

export async function listLocalDriveRecords(): Promise<LocalDriveRecord[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const store = tx.objectStore(STORE_PROJECTS);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = (req.result as LocalDriveRecord[]) || [];
      items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveProjectToLocalDrive(
  project: TranscriptionProject,
  audioFile: File | null
): Promise<LocalDriveRecord> {
  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }

  const useOpfs = await hasOpfsSupport();
  let savedAudio = false;

  if (audioFile) {
    if (useOpfs) {
      await writeOpfsAudio(project.id, audioFile);
      savedAudio = true;
    } else {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_AUDIO, 'readwrite');
        tx.objectStore(STORE_AUDIO).put(audioFile, project.id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      savedAudio = true;
    }
  }

  const record: LocalDriveRecord = {
    id: project.id,
    title: project.title,
    fileName: project.fileName,
    fileType: audioFile?.type || 'audio/wav',
    fileSizeBytes: project.fileSizeBytes,
    durationSeconds: project.durationSeconds,
    tempoBpm: project.tempoBpm,
    trackCount: project.tracks.length,
    createdAt: project.createdAt,
    hasAudioFile: savedAudio,
    project,
  };

  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return record;
}

export async function updateSavedProjectInLocalDrive(project: TranscriptionProject): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDatabase();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    const store = tx.objectStore(STORE_PROJECTS);
    const getReq = store.get(project.id);
    getReq.onsuccess = () => {
      const existing = getReq.result as LocalDriveRecord | undefined;
      if (!existing) {
        resolve();
        return;
      }
      const updated: LocalDriveRecord = {
        ...existing,
        title: project.title,
        tempoBpm: project.tempoBpm,
        trackCount: project.tracks.length,
        project,
      };
      store.put(updated);
    };
    getReq.onerror = () => resolve();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function loadAudioBlobFromLocalDrive(id: string): Promise<Blob | null> {
  const opfsBlob = await readOpfsAudio(id);
  if (opfsBlob) return opfsBlob;

  if (typeof indexedDB === 'undefined') return null;
  const db = await openDatabase();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_AUDIO, 'readonly');
    const req = tx.objectStore(STORE_AUDIO).get(id);
    req.onsuccess = () => resolve((req.result as Blob) || null);
    req.onerror = () => resolve(null);
  });
}

export async function deleteFromLocalDrive(id: string): Promise<void> {
  await deleteOpfsAudio(id);
  if (typeof indexedDB === 'undefined') return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_AUDIO], 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.objectStore(STORE_AUDIO).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// File System Access API (for writing directly to a visible OS folder when in a top-level browser tab)
export interface DirectoryHandleLike {
  name: string;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob | Uint8Array | string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

export function canUseNativeFolderPicker(): boolean {
  return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export async function pickLocalOsFolder(): Promise<{
  handle: DirectoryHandleLike | null;
  error: string | null;
}> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<DirectoryHandleLike>;
    }
  ).showDirectoryPicker;

  if (!picker) {
    return {
      handle: null,
      error:
        'Direct OS folder linking requires Chrome, Edge, or Opera desktop. Browser Local Drive (OPFS) is active automatically.',
    };
  }

  try {
    const handle = await picker({ mode: 'readwrite' });
    return { handle, error: null };
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { handle: null, error: null };
    }
    if (err instanceof DOMException && err.name === 'SecurityError') {
      return {
        handle: null,
        error:
          'Direct OS folder linking is blocked inside an embedded preview iframe. Open the Shared App URL in a new browser tab to link a desktop folder directly, or continue using Browser Local Drive (OPFS) which works here.',
      };
    }
    return {
      handle: null,
      error: err instanceof Error ? err.message : 'Could not open local folder picker.',
    };
  }
}

export async function writeProjectFilesToOsFolder(
  dirHandle: DirectoryHandleLike,
  project: TranscriptionProject,
  audioBlob: Blob | null
): Promise<void> {
  const safeBase =
    project.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'transcription';

  // Write multi-track MIDI (.mid)
  const midiBytes = buildMidiBytes(project);
  const midiHandle = await dirHandle.getFileHandle(`${safeBase}.mid`, { create: true });
  const midiWritable = await midiHandle.createWritable();
  await midiWritable.write(new Blob([midiBytes.buffer as ArrayBuffer], { type: 'audio/midi' }));
  await midiWritable.close();

  // Write MusicXML (.musicxml)
  const xml = buildMusicXml(project);
  const xmlHandle = await dirHandle.getFileHandle(`${safeBase}.musicxml`, { create: true });
  const xmlWritable = await xmlHandle.createWritable();
  await xmlWritable.write(xml);
  await xmlWritable.close();

  // Write original dropped audio file if available
  if (audioBlob) {
    const ext = project.fileName.includes('.') ? project.fileName.slice(project.fileName.lastIndexOf('.')) : '.wav';
    const audioHandle = await dirHandle.getFileHandle(`${safeBase}${ext}`, { create: true });
    const audioWritable = await audioHandle.createWritable();
    await audioWritable.write(audioBlob);
    await audioWritable.close();
  }
}
