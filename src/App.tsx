import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type {
  MidiTrack,
  PlaybackSource,
  TranscriptionProject,
  ViewMode,
} from './types/midi';
import { StudioPlaybackEngine } from './utils/audioSynth';
import { Header } from './components/Header';
import { UploadDropzone, probeAudioFile } from './components/UploadDropzone';
import { TransportBar } from './components/TransportBar';
import { TrackMixer } from './components/TrackMixer';
import { PianoRoll } from './components/PianoRoll';
import { SheetMusic } from './components/SheetMusic';
import { LocalDrivePanel } from './components/LocalDrivePanel';
import { GoogleWorkspacePanel } from './components/GoogleWorkspacePanel';
import { DrumPatternDownloadModal } from './components/DrumPatternDownloadModal';
import {
  WorkspaceConfirmModal,
  type WorkspaceConfirmAction,
} from './components/WorkspaceConfirmModal';
import { detectAudioBpm } from './utils/musicTheory';
import { findDrumTrack } from './utils/drumPatternExporter';
import {
  UploadCancelledError,
  uploadAudioWithProgress,
  type UploadProgressState,
} from './utils/audioUpload';
import { MAX_AUDIO_DURATION_SECONDS } from './utils/audioValidation';
import {
  applyInstrumentPatchToTrack,
  cloneTracksSnapshot,
  createEditHistory,
  pushHistory,
  redoHistory,
  transposeTrackNotes,
  undoHistory,
  type EditHistory,
} from './utils/pianoRollEditor';
import {
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  initGoogleWorkspaceAuth,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
} from './utils/googleWorkspaceAuth';
import {
  clearCatalogRow,
  deleteDriveFile,
  downloadDriveAudioAsFile,
  findOrCreateCatalogSpreadsheet,
  findOrCreateStemScoreFolder,
  listDriveAudioFiles,
  readCatalogRows,
  syncProjectToDriveAndSheets,
  type CatalogEntryRow,
  type CatalogSpreadsheetInfo,
  type DriveAudioFile,
  type DriveFolderInfo,
} from './utils/googleDriveSheets';
import {
  deleteFromLocalDrive,
  getLocalDriveQuota,
  listLocalDriveRecords,
  loadAudioBlobFromLocalDrive,
  pickLocalOsFolder,
  requestPersistentLocalStorage,
  saveProjectToLocalDrive,
  updateSavedProjectInLocalDrive,
  writeProjectFilesToOsFolder,
  type DirectoryHandleLike,
  type LocalDriveRecord,
  type StorageQuotaInfo,
} from './utils/localDriveStorage';

export default function App() {
  const [project, setProject] = useState<TranscriptionProject | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressStage, setProgressStage] = useState('');
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [selectedFileMeta, setSelectedFileMeta] = useState<{
    name: string;
    sizeBytes: number;
    durationSeconds: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Playback & Workspace UI state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [playbackSource, setPlaybackSource] = useState<PlaybackSource>('midi');
  const [mixBalance, setMixBalance] = useState<number>(0.5);
  const [viewMode, setViewMode] = useState<ViewMode>('piano-roll');
  const [zoomX, setZoomX] = useState(120);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [targetBpm, setTargetBpm] = useState(120);
  const [tempoSyncToAudio, setTempoSyncToAudio] = useState(true);
  const [editHistory, setEditHistory] = useState<EditHistory<MidiTrack[]>>(() =>
    createEditHistory<MidiTrack[]>()
  );
  const projectRef = useRef<TranscriptionProject | null>(null);
  const editHistoryRef = useRef<EditHistory<MidiTrack[]>>(editHistory);
  const autoSaveTimerRef = useRef<number | null>(null);
  projectRef.current = project;
  editHistoryRef.current = editHistory;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const engineRef = useRef<StudioPlaybackEngine | null>(null);
  const lastUploadRef = useRef<{
    file: File;
    decodedBuffer: AudioBuffer | null;
    durationSeconds: number;
    detectedAudioBpm?: number | null;
  } | null>(null);
  const activeUploadAbortRef = useRef<(() => void) | null>(null);
  const [canRetryUpload, setCanRetryUpload] = useState(false);

  // Local drive storage state
  const [driveRecords, setDriveRecords] = useState<LocalDriveRecord[]>([]);
  const [driveQuota, setDriveQuota] = useState<StorageQuotaInfo | null>(null);
  const [linkedFolder, setLinkedFolder] = useState<DirectoryHandleLike | null>(null);
  const [folderNotice, setFolderNotice] = useState<string | null>(null);
  const [loadingRecordId, setLoadingRecordId] = useState<string | null>(null);

  // Google Drive & Google Sheets state
  const [workspaceUser, setWorkspaceUser] = useState<User | null>(null);
  const [hasWorkspaceToken, setHasWorkspaceToken] = useState(false);
  const [isSigningInWorkspace, setIsSigningInWorkspace] = useState(false);
  const [workspaceLoadingData, setWorkspaceLoadingData] = useState(false);
  const [importingDriveFileId, setImportingDriveFileId] = useState<string | null>(null);
  const [driveFolderInfo, setDriveFolderInfo] = useState<DriveFolderInfo | null>(null);
  const [catalogSheetInfo, setCatalogSheetInfo] = useState<CatalogSpreadsheetInfo | null>(null);
  const [driveAudioFiles, setDriveAudioFiles] = useState<DriveAudioFile[]>([]);
  const [catalogRows, setCatalogRows] = useState<CatalogEntryRow[]>([]);
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [lastSyncedSheetUrl, setLastSyncedSheetUrl] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<WorkspaceConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [showDrumExportModal, setShowDrumExportModal] = useState(false);
  const currentAudioBlobRef = useRef<Blob | null>(null);

  const refreshLocalDrive = useCallback(async () => {
    try {
      const [recs, q] = await Promise.all([listLocalDriveRecords(), getLocalDriveQuota()]);
      setDriveRecords(recs);
      setDriveQuota(q);
    } catch {
      // ignore local storage init errors
    }
  }, []);

  useEffect(() => {
    void refreshLocalDrive();
  }, [refreshLocalDrive]);

  const loadWorkspaceData = useCallback(async (token: string, searchQuery = '') => {
    setWorkspaceLoadingData(true);
    setWorkspaceError(null);
    try {
      const folder = await findOrCreateStemScoreFolder(token);
      setDriveFolderInfo(folder);
      const [sheet, audioFiles] = await Promise.all([
        findOrCreateCatalogSpreadsheet(token, folder.id),
        listDriveAudioFiles(token, searchQuery),
      ]);
      setCatalogSheetInfo(sheet);
      setDriveAudioFiles(audioFiles);
      const rows = await readCatalogRows(token, sheet);
      setCatalogRows(rows);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        clearWorkspaceAccessToken();
        setHasWorkspaceToken(false);
        setWorkspaceError('Your Google session expired. Please sign in again to continue.');
      } else {
        setWorkspaceError(
          err instanceof Error ? err.message : 'Unable to load Google Drive and Sheets data.'
        );
      }
    } finally {
      setWorkspaceLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initGoogleWorkspaceAuth(
      (user, token) => {
        setWorkspaceUser(user);
        setHasWorkspaceToken(Boolean(token));
        void loadWorkspaceData(token);
      },
      (user) => {
        setWorkspaceUser(user);
        setHasWorkspaceToken(false);
        if (!user) {
          setDriveFolderInfo(null);
          setCatalogSheetInfo(null);
          setDriveAudioFiles([]);
          setCatalogRows([]);
        }
      }
    );
    return unsubscribe;
  }, [loadWorkspaceData]);

  // Initialize playback engine once
  useEffect(() => {
    const engine = new StudioPlaybackEngine({
      onTimeUpdate: (t) => setCurrentTime(t),
      onEnded: () => setIsPlaying(false),
    });
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  const scheduleAutoSaveProject = useCallback((nextProject: TranscriptionProject) => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void updateSavedProjectInLocalDrive(nextProject);
    }, 500);
  }, []);

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, []);

  const resetEditHistory = useCallback(() => {
    const empty = createEditHistory<MidiTrack[]>();
    editHistoryRef.current = empty;
    setEditHistory(empty);
  }, []);

  const handleCommitTracksEdit = useCallback(
    (updater: (tracks: MidiTrack[]) => MidiTrack[]) => {
      const current = projectRef.current;
      if (!current) return;
      const before = cloneTracksSnapshot(current.tracks);
      const nextTracks = updater(current.tracks);
      if (nextTracks === current.tracks) return;

      const nextHistory = pushHistory(editHistoryRef.current, before);
      editHistoryRef.current = nextHistory;
      setEditHistory(nextHistory);

      const nextProject: TranscriptionProject = { ...current, tracks: nextTracks };
      projectRef.current = nextProject;
      setProject(nextProject);
      engineRef.current?.updateTracks(nextTracks);
      scheduleAutoSaveProject(nextProject);
    },
    [scheduleAutoSaveProject]
  );

  const handleUndoEdit = useCallback(() => {
    const current = projectRef.current;
    if (!current) return;
    const result = undoHistory(editHistoryRef.current, cloneTracksSnapshot(current.tracks));
    if (!result) return;
    editHistoryRef.current = result.history;
    setEditHistory(result.history);

    const nextProject: TranscriptionProject = { ...current, tracks: result.snapshot };
    projectRef.current = nextProject;
    setProject(nextProject);
    engineRef.current?.updateTracks(result.snapshot);
    scheduleAutoSaveProject(nextProject);
  }, [scheduleAutoSaveProject]);

  const handleRedoEdit = useCallback(() => {
    const current = projectRef.current;
    if (!current) return;
    const result = redoHistory(editHistoryRef.current, cloneTracksSnapshot(current.tracks));
    if (!result) return;
    editHistoryRef.current = result.history;
    setEditHistory(result.history);

    const nextProject: TranscriptionProject = { ...current, tracks: result.snapshot };
    projectRef.current = nextProject;
    setProject(nextProject);
    engineRef.current?.updateTracks(result.snapshot);
    scheduleAutoSaveProject(nextProject);
  }, [scheduleAutoSaveProject]);

  // Global keyboard shortcuts when a project is open: Space (play/pause), Cmd/Ctrl+Z (undo), Cmd/Ctrl+Shift+Z or Ctrl+Y (redo)
  useEffect(() => {
    if (!project) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedoEdit();
        else handleUndoEdit();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedoEdit();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (isPlaying) {
          engineRef.current?.pause();
          setIsPlaying(false);
        } else {
          engineRef.current?.play();
          setIsPlaying(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [project, isPlaying, handleUndoEdit, handleRedoEdit]);

  const handleFileAccepted = useCallback(
    async (
      file: File,
      decodedBuffer: AudioBuffer | null,
      durationSeconds: number,
      detectedAudioBpm?: number | null
    ) => {
      lastUploadRef.current = {
        file,
        decodedBuffer,
        durationSeconds,
        detectedAudioBpm,
      };
      setCanRetryUpload(false);
      setErrorMessage(null);
      setIsProcessing(true);
      setUploadProgress({
        phase: 'uploading',
        percent: 0,
        loadedBytes: 0,
        totalBytes: file.size,
        bytesPerSecond: 0,
        etaSeconds: null,
      });
      setSelectedFileMeta({
        name: file.name,
        sizeBytes: file.size,
        durationSeconds,
      });
      setProgressStage('Uploading audio and separating detected instruments...');

      const stageTimer = window.setTimeout(() => {
        setProgressStage('Transcribing polyphonic notes, timing, and key signature...');
      }, 3500);

      try {
        const formData = new FormData();
        formData.append('audio', file);
        if (durationSeconds > 0) {
          formData.append('durationSeconds', String(durationSeconds));
        }

        const handle = uploadAudioWithProgress<{ project?: TranscriptionProject }>(
          '/api/transcribe',
          formData,
          {
            totalBytesFallback: file.size,
            timeoutMs: 350_000,
            onProgress: (state) => {
              setUploadProgress(state);
              if (state.phase === 'uploading') {
                setProgressStage('Transferring audio file to the transcription studio...');
              } else if (state.phase === 'transcribing') {
                setProgressStage('Transcribing polyphonic notes, timing, and key signature...');
              }
            },
          }
        );
        activeUploadAbortRef.current = handle.abort;

        const data = await handle.promise;
        activeUploadAbortRef.current = null;

        if (!data.project) {
          throw new Error('Failed to transcribe audio file.');
        }

        const songBpm = detectedAudioBpm || data.project.tempoBpm || 120;
        const enrichedProject: TranscriptionProject = {
          ...data.project,
          detectedAudioBpm: songBpm,
        };

        lastUploadRef.current = null;
        currentAudioBlobRef.current = file;
        setCanRetryUpload(false);
        setLastSyncedSheetUrl(null);
        setUploadProgress(null);
        engineRef.current?.pause(0);
        setIsPlaying(false);
        setCurrentTime(0);
        setAudioBuffer(decodedBuffer);
        setProject(enrichedProject);
        resetEditHistory();
        setSelectedTrackId(null);
        setPlaybackSource('midi');
        setMixBalance(0.5);
        setViewMode('piano-roll');
        setTargetBpm(enrichedProject.tempoBpm);
        setTempoSyncToAudio(true);

        engineRef.current?.setAudioBuffer(decodedBuffer);
        engineRef.current?.setProject(enrichedProject);
        engineRef.current?.setPlaybackSource('midi');
        engineRef.current?.setMixBalance(0.5);
        engineRef.current?.setTempoConfig(enrichedProject.tempoBpm, true);

        // Persist dropped large audio file + transcription to Local Drive Storage
        saveProjectToLocalDrive(enrichedProject, file)
          .then(async () => {
            await refreshLocalDrive();
            if (linkedFolder) {
              await writeProjectFilesToOsFolder(linkedFolder, enrichedProject, file);
            }
          })
          .catch(() => {});
      } catch (err: unknown) {
        activeUploadAbortRef.current = null;
        if (err instanceof UploadCancelledError) {
          setCanRetryUpload(false);
          setErrorMessage(null);
          setUploadProgress({
            phase: 'cancelled',
            percent: 0,
            loadedBytes: 0,
            totalBytes: file.size,
            bytesPerSecond: 0,
            etaSeconds: null,
          });
        } else {
          setUploadProgress(null);
          setCanRetryUpload(Boolean(lastUploadRef.current));
          setErrorMessage(
            err instanceof Error
              ? err.message
              : 'An unexpected error occurred during transcription.'
          );
        }
      } finally {
        clearTimeout(stageTimer);
        setIsProcessing(false);
        setProgressStage('');
      }
    },
    [linkedFolder, refreshLocalDrive]
  );

  const handleCancelUpload = useCallback(() => {
    activeUploadAbortRef.current?.();
  }, []);

  const handleConnectFolder = useCallback(async () => {
    setFolderNotice(null);
    const res = await pickLocalOsFolder();
    if (res.handle) {
      setLinkedFolder(res.handle);
      setFolderNotice(
        `Linked local drive folder "${res.handle.name}". New conversions and saved projects can be written directly into this folder.`
      );
    } else if (res.error) {
      setFolderNotice(res.error);
    }
  }, []);

  const handleRequestPersist = useCallback(async () => {
    const ok = await requestPersistentLocalStorage();
    await refreshLocalDrive();
    setFolderNotice(
      ok
        ? 'Persistent local drive storage enabled so your browser retains large saved audio files.'
        : 'Browser local storage is active. You can also link a visible OS folder when opened in a standalone browser tab.'
    );
  }, [refreshLocalDrive]);

  const handleOpenSavedRecord = useCallback(async (record: LocalDriveRecord) => {
    setLoadingRecordId(record.id);
    setFolderNotice(null);
    try {
      const blob = await loadAudioBlobFromLocalDrive(record.id);
      let decoded: AudioBuffer | null = null;
      if (blob) {
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          try {
            const arr = await blob.arrayBuffer();
            decoded = await ctx.decodeAudioData(arr);
          } finally {
            await ctx.close();
          }
        } catch {
          decoded = null;
        }
      }

      currentAudioBlobRef.current = blob;
      setLastSyncedSheetUrl(null);
      engineRef.current?.pause(0);
      setIsPlaying(false);
      setCurrentTime(0);
      setErrorMessage(null);
      setAudioBuffer(decoded);
      setProject(record.project);
      resetEditHistory();
      setSelectedTrackId(null);
      setPlaybackSource('midi');
      setMixBalance(0.5);
      setViewMode('piano-roll');
      setTargetBpm(record.project.tempoBpm || 120);
      setTempoSyncToAudio(true);

      engineRef.current?.setAudioBuffer(decoded);
      engineRef.current?.setProject(record.project);
      engineRef.current?.setPlaybackSource('midi');
      engineRef.current?.setMixBalance(0.5);
      engineRef.current?.setTempoConfig(record.project.tempoBpm || 120, true);
    } finally {
      setLoadingRecordId(null);
    }
  }, []);

  const handleSaveRecordToFolder = useCallback(
    async (record: LocalDriveRecord) => {
      if (!linkedFolder) return;
      try {
        const blob = await loadAudioBlobFromLocalDrive(record.id);
        await writeProjectFilesToOsFolder(linkedFolder, record.project, blob);
        setFolderNotice(
          `Saved "${record.title}" (.mid, .musicxml${blob ? ', audio' : ''}) into "${linkedFolder.name}".`
        );
      } catch (err: unknown) {
        setFolderNotice(
          err instanceof Error ? err.message : 'Failed to write files to the linked folder.'
        );
      }
    },
    [linkedFolder]
  );

  const handleDeleteRecord = useCallback(
    async (id: string) => {
      await deleteFromLocalDrive(id);
      await refreshLocalDrive();
    },
    [refreshLocalDrive]
  );

  const handleWorkspaceSignIn = useCallback(async (): Promise<string | null> => {
    setIsSigningInWorkspace(true);
    setWorkspaceError(null);
    setWorkspaceNotice(null);
    try {
      const { user, accessToken } = await signInWithGoogleWorkspace(false);
      setWorkspaceUser(user);
      setHasWorkspaceToken(true);
      await loadWorkspaceData(accessToken);
      return accessToken;
    } catch (err: unknown) {
      setWorkspaceError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.'
      );
      return null;
    } finally {
      setIsSigningInWorkspace(false);
    }
  }, [loadWorkspaceData]);

  const handleWorkspaceSignOut = useCallback(async () => {
    await signOutGoogleWorkspace();
    setWorkspaceUser(null);
    setHasWorkspaceToken(false);
    setDriveFolderInfo(null);
    setCatalogSheetInfo(null);
    setDriveAudioFiles([]);
    setCatalogRows([]);
    setWorkspaceNotice(null);
    setWorkspaceError(null);
    setLastSyncedSheetUrl(null);
  }, []);

  const handleImportDriveAudio = useCallback(
    async (driveFile: DriveAudioFile) => {
      const token = getWorkspaceAccessToken();
      if (!token) {
        setWorkspaceError('Please reconnect Google Drive & Sheets first.');
        return;
      }
      setImportingDriveFileId(driveFile.id);
      setWorkspaceError(null);
      try {
        const audioFile = await downloadDriveAudioAsFile(token, driveFile);
        const { buffer, duration } = await probeAudioFile(audioFile);
        if (duration > MAX_AUDIO_DURATION_SECONDS) {
          throw new Error(
            `This Google Drive audio file exceeds the 4-minute (${MAX_AUDIO_DURATION_SECONDS} seconds) limit.`
          );
        }
        const detectedBpm = buffer ? detectAudioBpm(buffer) : null;
        await handleFileAccepted(audioFile, buffer, duration, detectedBpm);
      } catch (err: unknown) {
        const status = (err as { status?: number })?.status;
        if (status === 401) {
          clearWorkspaceAccessToken();
          setHasWorkspaceToken(false);
          setWorkspaceError('Your Google session expired. Please sign in again.');
        } else {
          setWorkspaceError(
            err instanceof Error ? err.message : 'Could not import audio file from Google Drive.'
          );
        }
      } finally {
        setImportingDriveFileId(null);
      }
    },
    [handleFileAccepted]
  );

  const handleRequestSaveToWorkspace = useCallback(
    async (targetProject: TranscriptionProject, explicitAudioBlob?: Blob | null) => {
      let token = getWorkspaceAccessToken();
      if (!token) {
        token = await handleWorkspaceSignIn();
        if (!token) return;
      }

      const audioBlob = explicitAudioBlob !== undefined ? explicitAudioBlob : currentAudioBlobRef.current;
      const safeBase = (targetProject.title || 'stemscore-project')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'stemscore-project';

      const items = [
        `Drive Folder: StemScore Transcriptions`,
        `MIDI File: ${safeBase}.mid`,
        `Music Sheet: ${safeBase}.musicxml`,
        ...(audioBlob ? [`Audio File: ${targetProject.fileName}`] : []),
        `Google Sheet: Append row to "StemScore Audio-to-MIDI Catalog"`,
      ];

      setConfirmAction({
        title: 'Save to Google Drive & Google Sheets?',
        description: `This will upload "${targetProject.title}" exports to your Google Drive folder and append a new row to your catalog spreadsheet.`,
        confirmLabel: 'Save to Drive & Sheets',
        tone: 'primary',
        items,
        onConfirm: async () => {
          const activeToken = getWorkspaceAccessToken();
          if (!activeToken) {
            throw new Error('Google session expired. Please sign in again.');
          }
          setIsCloudSyncing(true);
          setWorkspaceError(null);
          try {
            const result = await syncProjectToDriveAndSheets(
              activeToken,
              targetProject,
              audioBlob
            );
            setDriveFolderInfo(result.folder);
            setCatalogSheetInfo(result.spreadsheet);
            setLastSyncedSheetUrl(result.spreadsheet.spreadsheetUrl);
            setWorkspaceNotice(
              `Saved "${targetProject.title}" to Google Drive (${result.folder.name}) and logged it to Google Sheets.`
            );
            await loadWorkspaceData(activeToken);
          } finally {
            setIsCloudSyncing(false);
          }
        },
      });
    },
    [handleWorkspaceSignIn, loadWorkspaceData]
  );

  const handleSyncLocalRecordToCloud = useCallback(
    async (record: LocalDriveRecord) => {
      const blob = await loadAudioBlobFromLocalDrive(record.id);
      await handleRequestSaveToWorkspace(record.project, blob);
    },
    [handleRequestSaveToWorkspace]
  );

  const handleRequestDeleteDriveFile = useCallback(
    (driveFile: DriveAudioFile) => {
      setConfirmAction({
        title: 'Delete audio file from Google Drive?',
        description: `Are you sure you want to permanently delete "${driveFile.name}" from your Google Drive? This action cannot be undone.`,
        confirmLabel: 'Delete from Drive',
        tone: 'danger',
        items: [driveFile.name],
        onConfirm: async () => {
          const token = getWorkspaceAccessToken();
          if (!token) {
            throw new Error('Google session expired. Please sign in again.');
          }
          await deleteDriveFile(token, driveFile.id);
          setWorkspaceNotice(`Deleted "${driveFile.name}" from Google Drive.`);
          await loadWorkspaceData(token);
        },
      });
    },
    [loadWorkspaceData]
  );

  const handleRequestClearCatalogRow = useCallback(
    (row: CatalogEntryRow) => {
      if (!catalogSheetInfo) return;
      setConfirmAction({
        title: 'Remove entry from Google Sheets?',
        description: `Clear row #${row.rowNumber} ("${row.title}") from "${catalogSheetInfo.title}"? The files already stored in Google Drive will not be deleted.`,
        confirmLabel: 'Clear Sheet Row',
        tone: 'danger',
        items: [`Row ${row.rowNumber}: ${row.title} (${row.fileName || 'no file'})`],
        onConfirm: async () => {
          const token = getWorkspaceAccessToken();
          if (!token) {
            throw new Error('Google session expired. Please sign in again.');
          }
          await clearCatalogRow(token, catalogSheetInfo, row.rowNumber);
          setWorkspaceNotice(`Cleared row #${row.rowNumber} from Google Sheets.`);
          await loadWorkspaceData(token);
        },
      });
    },
    [catalogSheetInfo, loadWorkspaceData]
  );

  const handleExecuteConfirm = useCallback(async () => {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      await confirmAction.onConfirm();
      setConfirmAction(null);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        clearWorkspaceAccessToken();
        setHasWorkspaceToken(false);
        setWorkspaceError('Your Google session expired. Please sign in again.');
      } else {
        setWorkspaceError(
          err instanceof Error ? err.message : 'Google Workspace action failed.'
        );
      }
      setConfirmAction(null);
    } finally {
      setConfirmBusy(false);
    }
  }, [confirmAction]);

  const handleRetryLastUpload = useCallback(() => {
    const last = lastUploadRef.current;
    if (!last || isProcessing) return;
    void handleFileAccepted(
      last.file,
      last.decodedBuffer,
      last.durationSeconds,
      last.detectedAudioBpm
    );
  }, [handleFileAccepted, isProcessing]);

  const handleNewUpload = useCallback(() => {
    engineRef.current?.pause(0);
    setIsPlaying(false);
    setCurrentTime(0);
    if (project) {
      setProject(null);
      setAudioBuffer(null);
      setSelectedTrackId(null);
      setErrorMessage(null);
    } else {
      fileInputRef.current?.click();
    }
  }, [project]);

  const handleNavigateSection = useCallback(
    (sectionId: string) => {
      if (project) {
        engineRef.current?.pause(0);
        setIsPlaying(false);
        setProject(null);
        setAudioBuffer(null);
      }
      window.setTimeout(() => {
        if (sectionId === 'top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
        }
      }, 50);
    },
    [project]
  );

  const handleTogglePlay = useCallback(() => {
    if (!engineRef.current || !project) return;
    if (isPlaying) {
      engineRef.current.pause();
      setIsPlaying(false);
    } else {
      engineRef.current.play();
      setIsPlaying(true);
    }
  }, [isPlaying, project]);

  const handleRewind = useCallback(() => {
    engineRef.current?.seek(0);
    setCurrentTime(0);
  }, []);

  const handleSeek = useCallback((seconds: number) => {
    engineRef.current?.seek(seconds);
    setCurrentTime(seconds);
  }, []);

  const handleToggleLoop = useCallback(() => {
    setLoopEnabled((prev) => {
      const next = !prev;
      engineRef.current?.setLoop(next);
      return next;
    });
  }, []);

  const handleChangePlaybackSource = useCallback((source: PlaybackSource) => {
    setPlaybackSource(source);
    engineRef.current?.setPlaybackSource(source);
  }, []);

  const handleChangeMixBalance = useCallback((balance: number) => {
    setMixBalance(balance);
    engineRef.current?.setMixBalance(balance);
  }, []);

  const getSignalLevels = useCallback(
    () => engineRef.current?.getSignalLevels() ?? { audio: 0, midi: 0 },
    []
  );

  const updateTracks = useCallback((updater: (tracks: MidiTrack[]) => MidiTrack[]) => {
    setProject((prev) => {
      if (!prev) return prev;
      const nextTracks = updater(prev.tracks);
      engineRef.current?.updateTracks(nextTracks);
      return { ...prev, tracks: nextTracks };
    });
  }, []);

  const handleToggleSolo = useCallback(
    (trackId: string) => {
      updateTracks((tracks) =>
        tracks.map((t) => (t.id === trackId ? { ...t, solo: !t.solo } : t))
      );
    },
    [updateTracks]
  );

  const handleClearAllSolo = useCallback(() => {
    updateTracks((tracks) => tracks.map((t) => ({ ...t, solo: false })));
  }, [updateTracks]);

  const handleResetMix = useCallback(() => {
    updateTracks((tracks) => tracks.map((t) => ({ ...t, solo: false, muted: false })));
  }, [updateTracks]);

  const handleToggleMute = useCallback(
    (trackId: string) => {
      updateTracks((tracks) =>
        tracks.map((t) => (t.id === trackId ? { ...t, muted: !t.muted } : t))
      );
    },
    [updateTracks]
  );

  const handleVolumeChange = useCallback(
    (trackId: string, volume: number) => {
      updateTracks((tracks) =>
        tracks.map((t) => (t.id === trackId ? { ...t, volume } : t))
      );
    },
    [updateTracks]
  );

  const handleAuditionNote = useCallback(
    (pitch: number, track?: MidiTrack) => {
      const targetTrack = track || project?.tracks.find((t) => t.id === selectedTrackId) || project?.tracks[0];
      engineRef.current?.auditionNote(pitch, targetTrack?.instrumentFamily || 'piano');
    },
    [project, selectedTrackId]
  );

  const handleChangeTrackPatch = useCallback(
    (trackId: string, patchId: string) => {
      handleCommitTracksEdit((tracks) =>
        tracks.map((t) => (t.id === trackId ? applyInstrumentPatchToTrack(t, patchId) : t))
      );
    },
    [handleCommitTracksEdit]
  );

  const handleTransposeTrack = useCallback(
    (trackId: string, semitones: number) => {
      handleCommitTracksEdit((tracks) =>
        tracks.map((t) =>
          t.id === trackId ? { ...t, notes: transposeTrackNotes(t.notes, semitones) } : t
        )
      );
    },
    [handleCommitTracksEdit]
  );

  const handleOpenPreviewStudio = useCallback(
    (previewProj: TranscriptionProject, previewBuf: AudioBuffer | null) => {
      currentAudioBlobRef.current = null;
      setLastSyncedSheetUrl(null);
      engineRef.current?.pause(0);
      setIsPlaying(false);
      setCurrentTime(0);
      setErrorMessage(null);
      setAudioBuffer(previewBuf);
      setProject(previewProj);
      resetEditHistory();
      setSelectedTrackId(null);
      setPlaybackSource('midi');
      setMixBalance(0.5);
      setViewMode('piano-roll');
      setTargetBpm(previewProj.tempoBpm || 120);
      setTempoSyncToAudio(true);

      engineRef.current?.setAudioBuffer(previewBuf);
      engineRef.current?.setProject(previewProj);
      engineRef.current?.setPlaybackSource('midi');
      engineRef.current?.setMixBalance(0.5);
      engineRef.current?.setTempoConfig(previewProj.tempoBpm || 120, true);
    },
    []
  );

  const handleChangeTargetBpm = useCallback(
    (nextBpm: number) => {
      setTargetBpm(nextBpm);
      engineRef.current?.setTempoConfig(nextBpm, tempoSyncToAudio);
    },
    [tempoSyncToAudio]
  );

  const handleToggleTempoSync = useCallback(() => {
    setTempoSyncToAudio((prev) => {
      const next = !prev;
      engineRef.current?.setTempoConfig(targetBpm, next);
      return next;
    });
  }, [targetBpm]);

  const handleResetToSongBpm = useCallback(() => {
    if (!project) return;
    const songBpm = project.detectedAudioBpm || project.tempoBpm || 120;
    setTargetBpm(songBpm);
    engineRef.current?.setTempoConfig(songBpm, tempoSyncToAudio);
  }, [project, tempoSyncToAudio]);

  const activeDrumTrack = findDrumTrack(project);

  return (
    <div
      className={
        project
          ? 'min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-slate-50 text-slate-900'
          : 'min-h-screen flex flex-col bg-slate-50 text-slate-900'
      }
    >
      <Header
        hasProject={Boolean(project)}
        onNewUpload={handleNewUpload}
        onNavigateSection={handleNavigateSection}
        hasWorkspaceToken={hasWorkspaceToken}
        workspaceUserLabel={workspaceUser?.email || workspaceUser?.displayName || null}
        onWorkspaceAction={() => {
          if (project) {
            void handleRequestSaveToWorkspace({ ...project, tempoBpm: targetBpm });
          } else if (!hasWorkspaceToken) {
            void handleWorkspaceSignIn();
          } else {
            handleNavigateSection('google-workspace');
          }
        }}
      />

      {!project ? (
        <main className="flex-1">
          <UploadDropzone
            fileInputRef={fileInputRef}
            isProcessing={isProcessing}
            progressStage={progressStage}
            uploadProgress={uploadProgress}
            selectedFileMeta={selectedFileMeta}
            errorMessage={errorMessage}
            onFileAccepted={handleFileAccepted}
            onValidationError={(msg) => {
              setCanRetryUpload(false);
              setUploadProgress(null);
              setErrorMessage(msg);
            }}
            onClearError={() => {
              setCanRetryUpload(false);
              setUploadProgress(null);
              setErrorMessage(null);
            }}
            onCancelUpload={handleCancelUpload}
            canRetry={canRetryUpload}
            onRetry={handleRetryLastUpload}
            onOpenPreviewStudio={handleOpenPreviewStudio}
            googleWorkspacePanel={
              <GoogleWorkspacePanel
                user={workspaceUser}
                hasToken={hasWorkspaceToken}
                isSigningIn={isSigningInWorkspace}
                isLoadingData={workspaceLoadingData}
                importingDriveFileId={importingDriveFileId}
                folderInfo={driveFolderInfo}
                spreadsheetInfo={catalogSheetInfo}
                driveFiles={driveAudioFiles}
                catalogRows={catalogRows}
                workspaceNotice={workspaceNotice}
                workspaceError={workspaceError}
                onSignIn={() => void handleWorkspaceSignIn()}
                onSignOut={() => void handleWorkspaceSignOut()}
                onRefresh={(q) => {
                  const token = getWorkspaceAccessToken();
                  if (token) void loadWorkspaceData(token, q);
                }}
                onImportDriveAudio={(file) => void handleImportDriveAudio(file)}
                onRequestDeleteDriveFile={handleRequestDeleteDriveFile}
                onRequestClearCatalogRow={handleRequestClearCatalogRow}
              />
            }
            localDrivePanel={
              <LocalDrivePanel
                records={driveRecords}
                quota={driveQuota}
                linkedFolder={linkedFolder}
                folderNotice={folderNotice}
                isLoadingRecordId={loadingRecordId}
                onConnectFolder={() => void handleConnectFolder()}
                onRequestPersist={() => void handleRequestPersist()}
                onOpenRecord={(rec) => void handleOpenSavedRecord(rec)}
                onSaveRecordToFolder={(rec) => void handleSaveRecordToFolder(rec)}
                onSyncRecordToCloud={(rec) => void handleSyncLocalRecordToCloud(rec)}
                onDeleteRecord={(id) => void handleDeleteRecord(id)}
              />
            }
          />
        </main>
      ) : (
        <main className="flex-1 lg:min-h-0 flex flex-col lg:overflow-hidden">
          <TransportBar
            project={{ ...project, tempoBpm: targetBpm }}
            hasOriginalAudio={Boolean(audioBuffer)}
            isPlaying={isPlaying}
            currentTime={currentTime}
            loopEnabled={loopEnabled}
            playbackSource={playbackSource}
            viewMode={viewMode}
            zoomX={zoomX}
            targetBpm={targetBpm}
            tempoSyncToAudio={tempoSyncToAudio}
            onTogglePlay={handleTogglePlay}
            onRewind={handleRewind}
            onToggleLoop={handleToggleLoop}
            onChangePlaybackSource={handleChangePlaybackSource}
            onChangeViewMode={setViewMode}
            onZoomChange={setZoomX}
            onChangeTargetBpm={handleChangeTargetBpm}
            onToggleTempoSync={handleToggleTempoSync}
            onResetToSongBpm={handleResetToSongBpm}
            hasWorkspaceToken={hasWorkspaceToken}
            isCloudSyncing={isCloudSyncing}
            lastSyncedSheetUrl={lastSyncedSheetUrl}
            onSaveToGoogleWorkspace={() =>
              void handleRequestSaveToWorkspace({ ...project, tempoBpm: targetBpm })
            }
            hasDrumTrack={Boolean(activeDrumTrack)}
            onOpenDrumDownload={() => setShowDrumExportModal(true)}
          />

          <div className="flex-1 flex flex-col lg:flex-row lg:min-h-0 lg:overflow-hidden">
            <TrackMixer
              project={project}
              targetBpm={targetBpm}
              selectedTrackId={selectedTrackId}
              onSelectTrack={setSelectedTrackId}
              onToggleSolo={handleToggleSolo}
              onToggleMute={handleToggleMute}
              onVolumeChange={handleVolumeChange}
              onClearAllSolo={handleClearAllSolo}
              onOpenDrumDownload={() => setShowDrumExportModal(true)}
              onChangeTrackPatch={handleChangeTrackPatch}
              onTransposeTrack={handleTransposeTrack}
            />

            <div className="flex-1 flex flex-col xl:flex-row min-w-0 lg:min-h-0 lg:overflow-hidden">
              {(viewMode === 'piano-roll' || viewMode === 'split') && (
                <div
                  className={`${
                    viewMode === 'split'
                      ? 'xl:w-1/2 min-h-[460px] xl:min-h-0 xl:h-full border-b xl:border-b-0 xl:border-r border-slate-300'
                      : 'w-full min-h-[480px] lg:min-h-0 lg:h-full'
                  } min-w-0`}
                >
                  <PianoRoll
                    project={project}
                    audioBuffer={audioBuffer}
                    currentTime={currentTime}
                    isPlaying={isPlaying}
                    zoomX={zoomX}
                    displayBpm={targetBpm}
                    selectedTrackId={selectedTrackId}
                    playbackSource={playbackSource}
                    mixBalance={mixBalance}
                    onChangePlaybackSource={handleChangePlaybackSource}
                    onChangeMixBalance={handleChangeMixBalance}
                    getSignalLevels={getSignalLevels}
                    onSeek={handleSeek}
                    onAuditionNote={handleAuditionNote}
                    onToggleSolo={handleToggleSolo}
                    onToggleMute={handleToggleMute}
                    onClearAllSolo={handleClearAllSolo}
                    onResetMix={handleResetMix}
                    onSelectTrack={setSelectedTrackId}
                    onOpenDrumDownload={() => setShowDrumExportModal(true)}
                    onCommitTracksEdit={handleCommitTracksEdit}
                    canUndo={editHistory.past.length > 0}
                    canRedo={editHistory.future.length > 0}
                    onUndo={handleUndoEdit}
                    onRedo={handleRedoEdit}
                  />
                </div>
              )}

              {(viewMode === 'sheet-music' || viewMode === 'split') && (
                <div
                  className={`${
                    viewMode === 'split' ? 'xl:w-1/2 h-1/2 xl:h-full' : 'w-full h-full'
                  } min-w-0 min-h-0`}
                >
                  <SheetMusic
                    project={{ ...project, tempoBpm: targetBpm }}
                    currentTime={currentTime}
                    selectedTrackId={selectedTrackId}
                    onSelectTrack={setSelectedTrackId}
                    onSeek={handleSeek}
                  />
                </div>
              )}
            </div>
          </div>
        </main>
      )}

      <WorkspaceConfirmModal
        action={confirmAction}
        isBusy={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) setConfirmAction(null);
        }}
        onExecute={() => void handleExecuteConfirm()}
      />

      <DrumPatternDownloadModal
        isOpen={showDrumExportModal}
        project={project}
        drumTrack={activeDrumTrack}
        activeBpm={targetBpm}
        onClose={() => setShowDrumExportModal(false)}
      />
    </div>
  );
}
