import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  LocateFixed,
  MousePointer2,
  Pencil,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Wand2,
  Waves,
} from 'lucide-react';
import type { MidiNote, MidiTrack, PlaybackSource, TranscriptionProject } from '../types/midi';
import {
  extractWaveformPeaks,
  formatTimecode,
  isTrackAudible,
  midiPitchToName,
} from '../utils/musicTheory';
import {
  computeMidiDensityEnvelope,
  formatTrackMixSummary,
  getActiveNotesAtTime,
  getDrumLaneIndex,
  getMixBalanceLabel,
} from '../utils/pianoRollMetrics';
import {
  DEFAULT_NOTE_VELOCITY,
  MIN_NOTE_DURATION_SEC,
  SNAP_DIVISION_OPTIONS,
  addNoteToTrack,
  clampMidiPitch,
  clampMidiVelocity,
  deleteNotesFromTrack,
  getSnapStepSeconds,
  quantizeTrackNotes,
  snapTimeSeconds,
  updateNoteInTrack,
  type PianoRollTool,
  type SnapDivision,
} from '../utils/pianoRollEditor';

interface PianoRollProps {
  project: TranscriptionProject;
  audioBuffer: AudioBuffer | null;
  currentTime: number;
  isPlaying: boolean;
  zoomX: number;
  displayBpm?: number;
  selectedTrackId: string | null;
  playbackSource?: PlaybackSource;
  mixBalance?: number;
  onChangePlaybackSource?: (source: PlaybackSource) => void;
  onChangeMixBalance?: (balance: number) => void;
  getSignalLevels?: () => { audio: number; midi: number };
  onSeek: (seconds: number) => void;
  onAuditionNote: (pitch: number, track?: MidiTrack) => void;
  onToggleSolo: (trackId: string) => void;
  onToggleMute?: (trackId: string) => void;
  onClearAllSolo: () => void;
  onResetMix?: () => void;
  onSelectTrack?: (trackId: string | null) => void;
  onOpenDrumDownload?: () => void;
  // Interactive editing hooks (optional so preview stays clean/read-only)
  onCommitTracksEdit?: (updater: (tracks: MidiTrack[]) => MidiTrack[]) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
}

const MIN_PITCH = 24; // C1
const MAX_PITCH = 108; // C8
const ROW_HEIGHT = 16;
const PIANO_WIDTH = 80;
const WAVEFORM_HEIGHT = 72;
const VELOCITY_HEIGHT = 82;
const TOTAL_ROWS = MAX_PITCH - MIN_PITCH + 1;
const RESIZE_HANDLE_PX = 7;

const DRUM_LANES = [
  { id: 'crash', label: 'Crash', testPitch: 49 },
  { id: 'open-hh', label: 'Open HH', testPitch: 46 },
  { id: 'closed-hh', label: 'Closed HH', testPitch: 42 },
  { id: 'snare', label: 'Snare', testPitch: 38 },
  { id: 'kick', label: 'Kick', testPitch: 36 },
] as const;

const DRUM_ROW_HEIGHT = 18;
const DRUM_CANVAS_HEIGHT = DRUM_LANES.length * DRUM_ROW_HEIGHT;

function isBlackKey(pitch: number): boolean {
  const pc = pitch % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

interface NoteDragState {
  mode: 'move' | 'resize' | 'create';
  trackId: string;
  noteId: string;
  originTime: number;
  originPitch: number;
  pointerStartTime: number;
  pointerStartPitch: number;
  previewStart: number;
  previewDuration: number;
  previewPitch: number;
  velocity: number;
  didChange: boolean;
}

interface VelocityDragState {
  trackId: string;
  updates: Map<string, number>;
  lastVelocity: number;
  didChange: boolean;
}

export const PianoRoll: React.FC<PianoRollProps> = ({
  project,
  audioBuffer,
  currentTime,
  isPlaying,
  zoomX,
  displayBpm,
  selectedTrackId,
  playbackSource = 'midi',
  mixBalance = 0.5,
  onChangePlaybackSource,
  onChangeMixBalance,
  getSignalLevels,
  onSeek,
  onAuditionNote,
  onToggleSolo,
  onToggleMute,
  onClearAllSolo,
  onResetMix,
  onSelectTrack,
  onOpenDrumDownload,
  onCommitTracksEdit,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const velocityCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drumCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [hoveredInfo, setHoveredInfo] = useState<{
    note: MidiNote;
    track: MidiTrack;
    edge?: 'resize' | 'body';
  } | null>(null);
  const [hoveredPitch, setHoveredPitch] = useState<number | null>(null);
  const [activeAuditionPitch, setActiveAuditionPitch] = useState<number | null>(null);
  const [showDrumPattern, setShowDrumPattern] = useState(true);
  const [showMidiOverlay, setShowMidiOverlay] = useState(true);
  const [autoFollow, setAutoFollow] = useState(true);
  const [audioMeterLevel, setAudioMeterLevel] = useState(0);

  // Interactive editing state
  const isEditable = Boolean(onCommitTracksEdit);
  const [tool, setTool] = useState<PianoRollTool>('select');
  const [snapDivision, setSnapDivision] = useState<SnapDivision>('1/16');
  const [showVelocityLane, setShowVelocityLane] = useState<boolean>(isEditable);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(() => new Set());
  const [dragPreview, setDragPreview] = useState<NoteDragState | null>(null);
  const [velocityPreview, setVelocityPreview] = useState<VelocityDragState | null>(null);
  const dragStateRef = useRef<NoteDragState | null>(null);
  const velocityDragRef = useRef<VelocityDragState | null>(null);
  const isScrubbingRef = useRef(false);

  const activeBpm = displayBpm || project.tempoBpm || 120;
  const gridBpm = project.detectedAudioBpm || project.tempoBpm || 120;
  const hasOriginalAudio = Boolean(audioBuffer);
  const drumTrack = useMemo(
    () => project.tracks.find((t) => t.instrumentFamily === 'drums' || t.midiChannel === 9) || null,
    [project.tracks]
  );
  const mixSummary = useMemo(() => formatTrackMixSummary(project.tracks), [project.tracks]);

  // Which track receives newly drawn notes / velocity lane edits when "All Parts" is selected
  const activeEditTrack = useMemo(() => {
    if (selectedTrackId) {
      const explicit = project.tracks.find((t) => t.id === selectedTrackId);
      if (explicit) return explicit;
    }
    return (
      project.tracks.find(
        (t) =>
          isTrackAudible(t, project.tracks) &&
          t.instrumentFamily !== 'drums' &&
          t.midiChannel !== 9
      ) ||
      project.tracks.find((t) => t.instrumentFamily !== 'drums' && t.midiChannel !== 9) ||
      project.tracks[0] ||
      null
    );
  }, [project.tracks, selectedTrackId]);

  const totalWidth = Math.max(820, Math.ceil((project.durationSeconds + 1) * zoomX));
  const totalHeight = TOTAL_ROWS * ROW_HEIGHT;

  // Reset selected notes if project changes
  useEffect(() => {
    setSelectedNoteIds(new Set());
    dragStateRef.current = null;
    setDragPreview(null);
    velocityDragRef.current = null;
    setVelocityPreview(null);
  }, [project.id]);

  // Keep velocity lane visible flag in sync if editing becomes enabled
  useEffect(() => {
    if (!isEditable) setShowVelocityLane(false);
  }, [isEditable]);

  const waveformPeaks = useMemo(() => {
    if (!audioBuffer) return null;
    const bucketCount = Math.min(2400, Math.max(300, Math.floor(totalWidth / 2)));
    return extractWaveformPeaks(audioBuffer, bucketCount);
  }, [audioBuffer, totalWidth]);

  const midiEnvelope = useMemo(() => {
    const bucketCount = Math.min(1200, Math.max(160, Math.floor(totalWidth / 4)));
    return computeMidiDensityEnvelope(project.tracks, project.durationSeconds, bucketCount);
  }, [project.tracks, project.durationSeconds, totalWidth]);

  const activeState = useMemo(
    () => getActiveNotesAtTime(project.tracks, currentTime),
    [project.tracks, currentTime]
  );

  // Sample real-time Web Audio RMS meter during playback
  useEffect(() => {
    if (!isPlaying || !getSignalLevels) {
      setAudioMeterLevel(0);
      return;
    }
    const id = window.setInterval(() => {
      const levels = getSignalLevels();
      setAudioMeterLevel(levels.audio);
    }, 60);
    return () => window.clearInterval(id);
  }, [isPlaying, getSignalLevels]);

  const waveformInstantEnergy = useMemo(() => {
    if (!isPlaying || !waveformPeaks || !audioBuffer || audioBuffer.duration <= 0) return 0;
    const idx = Math.min(
      waveformPeaks.length - 1,
      Math.max(0, Math.floor((currentTime / audioBuffer.duration) * waveformPeaks.length))
    );
    return Math.min(1, waveformPeaks[idx] * 1.15);
  }, [isPlaying, waveformPeaks, audioBuffer, currentTime]);

  const displayAudioMeter = isPlaying
    ? Math.max(audioMeterLevel, playbackSource === 'midi' ? 0 : waveformInstantEnergy)
    : 0;
  const displayMidiMeter = activeState.midiEnergy;

  const activePitchLabels = useMemo(() => {
    if (activeState.notes.length === 0) return [];
    const seen = new Set<string>();
    for (const entry of activeState.notes) {
      const isDrum =
        entry.track.instrumentFamily === 'drums' || entry.track.midiChannel === 9;
      if (isDrum) {
        const lane = DRUM_LANES[getDrumLaneIndex(entry.note.pitch)];
        seen.add(lane.label);
      } else {
        seen.add(midiPitchToName(entry.note.pitch));
      }
    }
    return Array.from(seen);
  }, [activeState.notes]);

  // Delete selected notes helper
  const handleDeleteSelected = useCallback(() => {
    if (!onCommitTracksEdit || selectedNoteIds.size === 0) return;
    const ids = new Set(selectedNoteIds);
    onCommitTracksEdit((tracks) =>
      tracks.map((track) => {
        const nextNotes = deleteNotesFromTrack(track.notes, ids);
        return nextNotes === track.notes ? track : { ...track, notes: nextNotes };
      })
    );
    setSelectedNoteIds(new Set());
  }, [onCommitTracksEdit, selectedNoteIds]);

  // Quantize selected notes (or active track)
  const handleQuantize = useCallback(() => {
    if (!onCommitTracksEdit) return;
    const hasSelection = selectedNoteIds.size > 0;
    const targetTrackId = activeEditTrack?.id ?? null;
    if (!hasSelection && !targetTrackId) return;

    onCommitTracksEdit((tracks) =>
      tracks.map((track) => {
        if (!hasSelection && track.id !== targetTrackId) return track;
        const nextNotes = quantizeTrackNotes(track.notes, gridBpm, snapDivision, {
          selectedIds: hasSelection ? selectedNoteIds : undefined,
          maxDurationSeconds: project.durationSeconds,
        });
        return { ...track, notes: nextNotes };
      })
    );
  }, [onCommitTracksEdit, selectedNoteIds, activeEditTrack, gridBpm, snapDivision, project.durationSeconds]);

  // Keyboard Delete/Backspace for selected notes
  useEffect(() => {
    if (!isEditable) return;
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
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNoteIds.size > 0) {
        e.preventDefault();
        handleDeleteSelected();
      } else if (e.key === 'Escape' && selectedNoteIds.size > 0) {
        setSelectedNoteIds(new Set());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isEditable, selectedNoteIds, handleDeleteSelected]);

  // Commit pending drag/resize/create/velocity edits on global mouseup
  useEffect(() => {
    const onGlobalUp = () => {
      isScrubbingRef.current = false;

      const drag = dragStateRef.current;
      if (drag && onCommitTracksEdit) {
        dragStateRef.current = null;
        setDragPreview(null);

        if (drag.mode === 'create') {
          onCommitTracksEdit((tracks) =>
            tracks.map((track) => {
              if (track.id !== drag.trackId) return track;
              const { notes } = addNoteToTrack(track.notes, {
                id: drag.noteId,
                pitch: drag.previewPitch,
                start: drag.previewStart,
                duration: drag.previewDuration,
                velocity: drag.velocity,
              });
              return { ...track, notes };
            })
          );
          setSelectedNoteIds(new Set([drag.noteId]));
        } else if (drag.didChange) {
          onCommitTracksEdit((tracks) =>
            tracks.map((track) => {
              if (track.id !== drag.trackId) return track;
              return {
                ...track,
                notes: updateNoteInTrack(track.notes, drag.noteId, {
                  pitch: drag.previewPitch,
                  start: drag.previewStart,
                  duration: drag.previewDuration,
                }),
              };
            })
          );
        }
      }

      const vDrag = velocityDragRef.current;
      if (vDrag && onCommitTracksEdit) {
        velocityDragRef.current = null;
        setVelocityPreview(null);
        if (vDrag.didChange && vDrag.updates.size > 0) {
          const updates = new Map(vDrag.updates);
          onCommitTracksEdit((tracks) =>
            tracks.map((track) => {
              if (track.id !== vDrag.trackId) return track;
              let changed = false;
              const nextNotes = track.notes.map((n) => {
                const nextVel = updates.get(n.id);
                if (nextVel === undefined || nextVel === n.velocity) return n;
                changed = true;
                return { ...n, velocity: clampMidiVelocity(nextVel) };
              });
              return changed ? { ...track, notes: nextNotes } : track;
            })
          );
        }
      }
    };

    window.addEventListener('mouseup', onGlobalUp);
    return () => window.removeEventListener('mouseup', onGlobalUp);
  }, [onCommitTracksEdit]);

  // Center vertical scroll around the median melodic note pitch when project loads
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const melodicPitches = project.tracks
      .filter((t) => t.instrumentFamily !== 'drums' && t.midiChannel !== 9)
      .flatMap((t) => t.notes.map((n) => n.pitch));
    const allPitches =
      melodicPitches.length > 0
        ? melodicPitches
        : project.tracks.flatMap((t) => t.notes.map((n) => n.pitch));
    if (allPitches.length === 0) return;
    allPitches.sort((a, b) => a - b);
    const median = allPitches[Math.floor(allPitches.length / 2)];
    const targetY = (MAX_PITCH - median) * ROW_HEIGHT - container.clientHeight * 0.36;
    container.scrollTop = Math.max(0, targetY);
  }, [project.id]);

  // Auto-follow playhead horizontally during playback
  useEffect(() => {
    if (!isPlaying || !autoFollow) return;
    const container = scrollRef.current;
    if (!container) return;
    const playheadX = currentTime * zoomX;
    const visibleLeft = container.scrollLeft;
    const visibleWidth = container.clientWidth - PIANO_WIDTH;
    if (playheadX > visibleLeft + visibleWidth * 0.85 || playheadX < visibleLeft) {
      container.scrollLeft = Math.max(0, playheadX - visibleWidth * 0.2);
    }
  }, [currentTime, isPlaying, zoomX, autoFollow]);

  // Draw waveform + MIDI density overlay + beat ruler
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = totalWidth * dpr;
    canvas.height = WAVEFORM_HEIGHT * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, totalWidth, WAVEFORM_HEIGHT);

    ctx.fillStyle = '#0B1120';
    ctx.fillRect(0, 0, totalWidth, WAVEFORM_HEIGHT);

    const beatSec = 60 / gridBpm;
    const beatsPerBar = project.timeSignature?.numerator || 4;
    const totalBeats = Math.ceil(project.durationSeconds / beatSec) + 2;

    for (let b = 0; b <= totalBeats; b++) {
      const x = Math.round(b * beatSec * zoomX) + 0.5;
      const isBar = b % beatsPerBar === 0;
      ctx.strokeStyle = isBar ? 'rgba(148, 163, 184, 0.3)' : 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, isBar ? 0 : 18);
      ctx.lineTo(x, WAVEFORM_HEIGHT);
      ctx.stroke();

      if (isBar) {
        const barNum = Math.floor(b / beatsPerBar) + 1;
        ctx.fillStyle = '#94A3B8';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.fillText(String(barNum), x + 4, 12);
      }
    }

    const playheadX = currentTime * zoomX;

    if (waveformPeaks && audioBuffer) {
      const audioWidth = audioBuffer.duration * zoomX;
      const midY = WAVEFORM_HEIGHT * 0.62;
      const maxAmp = WAVEFORM_HEIGHT * 0.34;
      const stepX = audioWidth / waveformPeaks.length;

      ctx.fillStyle = 'rgba(99, 102, 241, 0.38)';
      ctx.beginPath();
      for (let i = 0; i < waveformPeaks.length; i++) {
        const x = i * stepX;
        if (x < playheadX) continue;
        const h = Math.max(1, waveformPeaks[i] * maxAmp);
        ctx.rect(x, midY - h, Math.max(1, stepX * 0.78), h * 2);
      }
      ctx.fill();

      ctx.fillStyle = 'rgba(129, 140, 248, 0.85)';
      ctx.beginPath();
      for (let i = 0; i < waveformPeaks.length; i++) {
        const x = i * stepX;
        if (x >= playheadX) break;
        const h = Math.max(1, waveformPeaks[i] * maxAmp);
        ctx.rect(x, midY - h, Math.max(1, stepX * 0.78), h * 2);
      }
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.font = '400 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('Timeline ruler (click or drag anywhere to seek)', 12, 46);
    }

    if (showMidiOverlay && midiEnvelope.length > 1 && project.durationSeconds > 0) {
      const envWidth = project.durationSeconds * zoomX;
      const stepX = envWidth / (midiEnvelope.length - 1);
      const baseY = WAVEFORM_HEIGHT - 2;
      const envHeight = WAVEFORM_HEIGHT * 0.62;

      ctx.beginPath();
      ctx.moveTo(0, baseY);
      for (let i = 0; i < midiEnvelope.length; i++) {
        const x = i * stepX;
        const y = baseY - midiEnvelope[i] * envHeight;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(envWidth, baseY);
      ctx.closePath();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < midiEnvelope.length; i++) {
        const x = i * stepX;
        const y = baseY - midiEnvelope[i] * envHeight;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, WAVEFORM_HEIGHT);
    ctx.stroke();

    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.moveTo(playheadX - 5, 0);
    ctx.lineTo(playheadX + 5, 0);
    ctx.lineTo(playheadX, 7);
    ctx.closePath();
    ctx.fill();
  }, [totalWidth, zoomX, project, gridBpm, waveformPeaks, audioBuffer, currentTime, showMidiOverlay, midiEnvelope]);

  // Draw Piano Roll Grid, Snap Lines & MIDI Notes (+ live drag preview)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = totalWidth * dpr;
    canvas.height = totalHeight * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, totalWidth, totalHeight);

    for (let p = MAX_PITCH; p >= MIN_PITCH; p--) {
      const row = MAX_PITCH - p;
      const y = row * ROW_HEIGHT;
      const black = isBlackKey(p);
      const isHoveredRow = hoveredPitch === p;
      const isActiveKeyRow = activeState.pitchColors.has(p);

      ctx.fillStyle = isHoveredRow
        ? '#1C2A44'
        : isActiveKeyRow
          ? '#162138'
          : black
            ? '#0D1425'
            : '#111A2E';
      ctx.fillRect(0, y, totalWidth, ROW_HEIGHT);

      const isOctaveC = p % 12 === 0;
      ctx.strokeStyle = isOctaveC ? 'rgba(148, 163, 184, 0.24)' : 'rgba(148, 163, 184, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y + ROW_HEIGHT - 0.5);
      ctx.lineTo(totalWidth, y + ROW_HEIGHT - 0.5);
      ctx.stroke();
    }

    const beatSec = 60 / gridBpm;
    const beatsPerBar = project.timeSignature?.numerator || 4;
    const snapStep = isEditable ? getSnapStepSeconds(gridBpm, snapDivision) : 0;

    if (snapStep > 0 && snapStep < beatSec && snapStep * zoomX >= 10) {
      const totalSteps = Math.ceil(project.durationSeconds / snapStep) + 2;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let s = 0; s <= totalSteps; s++) {
        const x = Math.round(s * snapStep * zoomX) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, totalHeight);
      }
      ctx.stroke();
    }

    const totalBeats = Math.ceil(project.durationSeconds / beatSec) + 2;
    for (let b = 0; b <= totalBeats; b++) {
      const x = Math.round(b * beatSec * zoomX) + 0.5;
      const isBar = b % beatsPerBar === 0;
      ctx.strokeStyle = isBar ? 'rgba(148, 163, 184, 0.24)' : 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, totalHeight);
      ctx.stroke();
    }

    const orderedTracks = [...project.tracks].sort((a, b) => {
      const aAud = isTrackAudible(a, project.tracks) ? 1 : 0;
      const bAud = isTrackAudible(b, project.tracks) ? 1 : 0;
      return aAud - bAud;
    });

    const drawNoteRect = (
      x: number,
      w: number,
      pitch: number,
      color: string,
      velocity: number,
      options: { audible: boolean; isFocused: boolean; isActive: boolean; isSelected: boolean; isHovered: boolean }
    ) => {
      if (pitch < MIN_PITCH || pitch > MAX_PITCH) return;
      const row = MAX_PITCH - pitch;
      const y = row * ROW_HEIGHT + 2;
      const h = ROW_HEIGHT - 4;
      const velFactor = 0.52 + (Math.max(1, Math.min(127, velocity)) / 127) * 0.48;
      const alpha = options.audible
        ? options.isFocused
          ? velFactor
          : velFactor * 0.52
        : 0.13;

      ctx.save();
      ctx.globalAlpha = options.isActive || options.isSelected ? 1 : alpha;
      ctx.fillStyle = color;

      const r = Math.min(3, w / 2);
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fill();

      if (options.audible && w >= 14) {
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(x + 1, y + 2, 2, Math.max(2, h - 4));
      }

      if (options.isSelected) {
        ctx.strokeStyle = '#FBBF24';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (options.isActive) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.75;
        ctx.stroke();
      } else if (options.isHovered) {
        ctx.strokeStyle = '#F8FAFC';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      } else if (options.audible) {
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 0.75;
        ctx.stroke();
      }

      // Subtle right resize grip marker for hovered/selected editable notes
      if (isEditable && w >= 16 && (options.isSelected || options.isHovered)) {
        ctx.fillStyle = options.isSelected ? '#FEF3C7' : 'rgba(255,255,255,0.75)';
        ctx.fillRect(x + w - 3, y + 3, 2, Math.max(2, h - 6));
      }
      ctx.restore();
    };

    for (const track of orderedTracks) {
      const audible = isTrackAudible(track, project.tracks);
      const isFocused = selectedTrackId === null || selectedTrackId === track.id;

      for (const note of track.notes) {
        const isDraggedNote =
          dragPreview && dragPreview.mode !== 'create' && dragPreview.noteId === note.id;
        const start = isDraggedNote ? dragPreview.previewStart : note.start;
        const duration = isDraggedNote ? dragPreview.previewDuration : note.duration;
        const pitch = isDraggedNote ? dragPreview.previewPitch : note.pitch;
        const vel =
          velocityPreview && velocityPreview.trackId === track.id
            ? velocityPreview.updates.get(note.id) ?? note.velocity
            : note.velocity;
        const isActive = audible && currentTime >= start && currentTime <= start + duration;
        const isSelected = selectedNoteIds.has(note.id);
        const isHovered = hoveredInfo?.note.id === note.id;

        drawNoteRect(start * zoomX, Math.max(4, duration * zoomX), pitch, track.color, vel, {
          audible,
          isFocused,
          isActive,
          isSelected,
          isHovered,
        });
      }
    }

    // Live draw-tool preview note
    if (dragPreview && dragPreview.mode === 'create') {
      const createTrack = project.tracks.find((t) => t.id === dragPreview.trackId);
      if (createTrack) {
        drawNoteRect(
          dragPreview.previewStart * zoomX,
          Math.max(4, dragPreview.previewDuration * zoomX),
          dragPreview.previewPitch,
          createTrack.color,
          dragPreview.velocity,
          { audible: true, isFocused: true, isActive: false, isSelected: true, isHovered: false }
        );
      }
    }

    const px = currentTime * zoomX;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, totalHeight);
    ctx.stroke();
  }, [
    project,
    gridBpm,
    totalWidth,
    totalHeight,
    zoomX,
    currentTime,
    selectedTrackId,
    hoveredPitch,
    hoveredInfo,
    activeState.pitchColors,
    isEditable,
    snapDivision,
    selectedNoteIds,
    dragPreview,
    velocityPreview,
  ]);

  // Draw Velocity Editing Lane
  useEffect(() => {
    const canvas = velocityCanvasRef.current;
    if (!canvas || !isEditable || !showVelocityLane || !activeEditTrack) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = totalWidth * dpr;
    canvas.height = VELOCITY_HEIGHT * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, totalWidth, VELOCITY_HEIGHT);

    ctx.fillStyle = '#090F1E';
    ctx.fillRect(0, 0, totalWidth, VELOCITY_HEIGHT);

    // Horizontal reference guides (100%, 50%, 25%)
    const padTop = 10;
    const padBottom = 6;
    const usableH = VELOCITY_HEIGHT - padTop - padBottom;
    for (const frac of [0.25, 0.5, 0.75, 1]) {
      const y = Math.round(padTop + usableH * (1 - frac)) + 0.5;
      ctx.strokeStyle = frac === 0.75 ? 'rgba(148, 163, 184, 0.14)' : 'rgba(148, 163, 184, 0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(totalWidth, y);
      ctx.stroke();
    }

    const beatSec = 60 / gridBpm;
    const beatsPerBar = project.timeSignature?.numerator || 4;
    const totalBeats = Math.ceil(project.durationSeconds / beatSec) + 2;
    for (let b = 0; b <= totalBeats; b++) {
      const x = Math.round(b * beatSec * zoomX) + 0.5;
      const isBar = b % beatsPerBar === 0;
      ctx.strokeStyle = isBar ? 'rgba(148, 163, 184, 0.18)' : 'rgba(148, 163, 184, 0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, VELOCITY_HEIGHT);
      ctx.stroke();
    }

    for (const note of activeEditTrack.notes) {
      const vel =
        velocityPreview && velocityPreview.trackId === activeEditTrack.id
          ? velocityPreview.updates.get(note.id) ?? note.velocity
          : note.velocity;
      const isSelected = selectedNoteIds.has(note.id);
      const x = note.start * zoomX + 3;
      const barH = Math.max(3, (vel / 127) * usableH);
      const yTop = padTop + usableH - barH;

      ctx.strokeStyle = isSelected ? '#FBBF24' : activeEditTrack.color;
      ctx.lineWidth = isSelected ? 3.5 : 2.5;
      ctx.beginPath();
      ctx.moveTo(x, VELOCITY_HEIGHT - padBottom);
      ctx.lineTo(x, yTop);
      ctx.stroke();

      ctx.fillStyle = isSelected ? '#FEF3C7' : activeEditTrack.color;
      ctx.beginPath();
      ctx.arc(x, yTop, isSelected ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
    }

    const px = currentTime * zoomX;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, VELOCITY_HEIGHT);
    ctx.stroke();
  }, [
    isEditable,
    showVelocityLane,
    activeEditTrack,
    totalWidth,
    zoomX,
    gridBpm,
    project.durationSeconds,
    project.timeSignature,
    selectedNoteIds,
    velocityPreview,
    currentTime,
  ]);

  // Draw MIDI Drums Pattern Strip
  useEffect(() => {
    const canvas = drumCanvasRef.current;
    if (!canvas || !drumTrack || !showDrumPattern) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = totalWidth * dpr;
    canvas.height = DRUM_CANVAS_HEIGHT * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, totalWidth, DRUM_CANVAS_HEIGHT);

    for (let r = 0; r < DRUM_LANES.length; r++) {
      ctx.fillStyle = activeState.activeDrumLanes.has(r)
        ? '#1E293B'
        : r % 2 === 0
          ? '#0F172A'
          : '#131C31';
      ctx.fillRect(0, r * DRUM_ROW_HEIGHT, totalWidth, DRUM_ROW_HEIGHT);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, (r + 1) * DRUM_ROW_HEIGHT - 0.5);
      ctx.lineTo(totalWidth, (r + 1) * DRUM_ROW_HEIGHT - 0.5);
      ctx.stroke();
    }

    const beatSec = 60 / gridBpm;
    const beatsPerBar = project.timeSignature?.numerator || 4;
    const totalSubBeats = Math.ceil(project.durationSeconds / (beatSec / 2)) + 2;

    for (let sb = 0; sb <= totalSubBeats; sb++) {
      const x = Math.round(sb * (beatSec / 2) * zoomX) + 0.5;
      const isBeat = sb % 2 === 0;
      const isBar = sb % (beatsPerBar * 2) === 0;
      ctx.strokeStyle = isBar
        ? 'rgba(148, 163, 184, 0.28)'
        : isBeat
          ? 'rgba(148, 163, 184, 0.14)'
          : 'rgba(148, 163, 184, 0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, DRUM_CANVAS_HEIGHT);
      ctx.stroke();
    }

    const audible = isTrackAudible(drumTrack, project.tracks);

    for (const note of drumTrack.notes) {
      const laneIdx = getDrumLaneIndex(note.pitch);
      const cx = note.start * zoomX;
      const cy = laneIdx * DRUM_ROW_HEIGHT + DRUM_ROW_HEIGHT / 2;
      const isActive =
        audible &&
        currentTime >= note.start &&
        currentTime <= note.start + Math.max(0.12, note.duration);
      const isSelected = selectedNoteIds.has(note.id);

      ctx.save();
      ctx.globalAlpha = isActive || isSelected ? 1 : audible ? 0.92 : 0.18;
      ctx.fillStyle = isActive ? '#FBBF24' : drumTrack.color;

      if (laneIdx <= 2) {
        ctx.beginPath();
        ctx.moveTo(cx + 5, cy - 5);
        ctx.lineTo(cx + 10, cy);
        ctx.lineTo(cx + 5, cy + 5);
        ctx.lineTo(cx, cy);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.roundRect(cx, cy - 5, Math.max(8, Math.min(18, note.duration * zoomX)), 10, 3);
        ctx.fill();
      }

      if (isActive || isSelected) {
        ctx.strokeStyle = isSelected ? '#FBBF24' : '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }

    const px = currentTime * zoomX;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, DRUM_CANVAS_HEIGHT);
    ctx.stroke();
  }, [drumTrack, showDrumPattern, totalWidth, zoomX, project, gridBpm, currentTime, activeState.activeDrumLanes, selectedNoteIds]);

  const hitTestNote = (
    x: number,
    y: number
  ): { note: MidiNote; track: MidiTrack; edge: 'resize' | 'body' } | null => {
    const time = x / zoomX;
    const pitch = MAX_PITCH - Math.floor(y / ROW_HEIGHT);

    for (let ti = project.tracks.length - 1; ti >= 0; ti--) {
      const track = project.tracks[ti];
      if (!isTrackAudible(track, project.tracks)) continue;
      for (let ni = track.notes.length - 1; ni >= 0; ni--) {
        const note = track.notes[ni];
        if (note.pitch !== pitch) continue;
        const noteX = note.start * zoomX;
        const noteW = Math.max(6, note.duration * zoomX);
        if (x >= noteX - 1 && x <= noteX + noteW + 2 && time >= note.start - 0.01) {
          const nearRightEdge = isEditable && noteW >= 14 && x >= noteX + noteW - RESIZE_HANDLE_PX;
          return { note, track, edge: nearRightEdge ? 'resize' : 'body' };
        }
      }
    }
    return null;
  };

  const handleWaveformPointer = (clientX: number) => {
    const el = waveformCanvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const relX = Math.max(0, clientX - rect.left);
    const sec = Math.min(project.durationSeconds, relX / zoomX);
    onSeek(sec);
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return; // Handled by onContextMenu
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rawTime = Math.max(0, x / zoomX);
    const pitch = clampMidiPitch(MAX_PITCH - Math.floor(y / ROW_HEIGHT));
    const hit = hitTestNote(x, y);

    if (hit) {
      onAuditionNote(hit.note.pitch, hit.track);
      if (!isEditable) return;

      if (e.shiftKey) {
        setSelectedNoteIds((prev) => {
          const next = new Set(prev);
          if (next.has(hit.note.id)) next.delete(hit.note.id);
          else next.add(hit.note.id);
          return next;
        });
      } else {
        setSelectedNoteIds(new Set([hit.note.id]));
      }

      if (onSelectTrack && selectedTrackId !== hit.track.id && hit.track.id) {
        onSelectTrack(hit.track.id);
      }

      const drag: NoteDragState = {
        mode: hit.edge === 'resize' ? 'resize' : 'move',
        trackId: hit.track.id,
        noteId: hit.note.id,
        originTime: hit.note.start,
        originPitch: hit.note.pitch,
        pointerStartTime: rawTime,
        pointerStartPitch: pitch,
        previewStart: hit.note.start,
        previewDuration: hit.note.duration,
        previewPitch: hit.note.pitch,
        velocity: hit.note.velocity,
        didChange: false,
      };
      dragStateRef.current = drag;
      setDragPreview(drag);
      return;
    }

    // Empty grid click
    if (isEditable && tool === 'draw' && activeEditTrack) {
      const snappedStart = snapTimeSeconds(rawTime, gridBpm, snapDivision);
      const step = getSnapStepSeconds(gridBpm, snapDivision);
      const defaultDur = Math.max(MIN_NOTE_DURATION_SEC, step > 0 ? step : 60 / gridBpm / 2);
      const newNoteId = `draw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      onAuditionNote(pitch, activeEditTrack);
      const drag: NoteDragState = {
        mode: 'create',
        trackId: activeEditTrack.id,
        noteId: newNoteId,
        originTime: snappedStart,
        originPitch: pitch,
        pointerStartTime: rawTime,
        pointerStartPitch: pitch,
        previewStart: snappedStart,
        previewDuration: defaultDur,
        previewPitch: pitch,
        velocity: DEFAULT_NOTE_VELOCITY,
        didChange: true,
      };
      dragStateRef.current = drag;
      setDragPreview(drag);
      return;
    }

    // Select mode empty click: deselect and seek
    if (selectedNoteIds.size > 0) setSelectedNoteIds(new Set());
    onSeek(Math.max(0, Math.min(project.durationSeconds, rawTime)));
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isEditable || !onCommitTracksEdit || !activeEditTrack) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (hitTestNote(x, y)) return;

    const rawTime = Math.max(0, x / zoomX);
    const snappedStart = snapTimeSeconds(rawTime, gridBpm, snapDivision);
    const step = getSnapStepSeconds(gridBpm, snapDivision);
    const duration = Math.max(MIN_NOTE_DURATION_SEC, step > 0 ? step : 60 / gridBpm / 2);
    const pitch = clampMidiPitch(MAX_PITCH - Math.floor(y / ROW_HEIGHT));
    const newId = `dbl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    onAuditionNote(pitch, activeEditTrack);
    onCommitTracksEdit((tracks) =>
      tracks.map((track) => {
        if (track.id !== activeEditTrack.id) return track;
        return {
          ...track,
          notes: addNoteToTrack(track.notes, {
            id: newId,
            pitch,
            start: snappedStart,
            duration,
            velocity: DEFAULT_NOTE_VELOCITY,
          }).notes,
        };
      })
    );
    setSelectedNoteIds(new Set([newId]));
  };

  const handleCanvasContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isEditable || !onCommitTracksEdit) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const hit = hitTestNote(e.clientX - rect.left, e.clientY - rect.top);
    if (!hit) return;
    e.preventDefault();
    onCommitTracksEdit((tracks) =>
      tracks.map((track) =>
        track.id === hit.track.id
          ? { ...track, notes: deleteNotesFromTrack(track.notes, [hit.note.id]) }
          : track
      )
    );
    setSelectedNoteIds((prev) => {
      if (!prev.has(hit.note.id)) return prev;
      const next = new Set(prev);
      next.delete(hit.note.id);
      return next;
    });
    setHoveredInfo(null);
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const time = Math.max(0, x / zoomX);
    const pitch = MAX_PITCH - Math.floor(y / ROW_HEIGHT);

    if (pitch >= MIN_PITCH && pitch <= MAX_PITCH) {
      setHoveredPitch(pitch);
    } else {
      setHoveredPitch(null);
    }

    const activeDrag = dragStateRef.current;
    if (activeDrag) {
      const clampedPitch = clampMidiPitch(pitch);
      let next: NoteDragState;
      if (activeDrag.mode === 'move') {
        const deltaT = time - activeDrag.pointerStartTime;
        const rawStart = Math.max(0, activeDrag.originTime + deltaT);
        const snappedStart = Math.min(
          Math.max(0, project.durationSeconds - MIN_NOTE_DURATION_SEC),
          snapTimeSeconds(rawStart, gridBpm, snapDivision)
        );
        const moved =
          Math.abs(snappedStart - activeDrag.originTime) > 0.001 ||
          clampedPitch !== activeDrag.originPitch;
        if (clampedPitch !== activeDrag.previewPitch) {
          const track = project.tracks.find((t) => t.id === activeDrag.trackId);
          onAuditionNote(clampedPitch, track);
        }
        next = {
          ...activeDrag,
          previewStart: snappedStart,
          previewPitch: clampedPitch,
          didChange: activeDrag.didChange || moved,
        };
      } else if (activeDrag.mode === 'resize') {
        const step = getSnapStepSeconds(gridBpm, snapDivision);
        const rawEnd = Math.max(activeDrag.originTime + MIN_NOTE_DURATION_SEC, time);
        const snappedEnd = step > 0 ? Math.max(activeDrag.originTime + step, snapTimeSeconds(rawEnd, gridBpm, snapDivision)) : rawEnd;
        const nextDur = Math.max(MIN_NOTE_DURATION_SEC, snappedEnd - activeDrag.originTime);
        next = {
          ...activeDrag,
          previewDuration: nextDur,
          didChange: activeDrag.didChange || Math.abs(nextDur - activeDrag.previewDuration) > 0.001,
        };
      } else {
        const step = getSnapStepSeconds(gridBpm, snapDivision);
        const snappedEnd = step > 0 ? snapTimeSeconds(time, gridBpm, snapDivision) : time;
        const minDur = Math.max(MIN_NOTE_DURATION_SEC, step > 0 ? step : 0.12);
        next = {
          ...activeDrag,
          previewDuration: Math.max(minDur, snappedEnd - activeDrag.originTime),
          didChange: true,
        };
      }
      dragStateRef.current = next;
      setDragPreview(next);
      return;
    }

    const hit = hitTestNote(x, y);
    setHoveredInfo(hit);
  };

  // Velocity lane pointer interactions
  const applyVelocityAtPointer = (clientX: number, clientY: number) => {
    const canvas = velocityCanvasRef.current;
    if (!canvas || !activeEditTrack) return;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const padTop = 10;
    const padBottom = 6;
    const usableH = VELOCITY_HEIGHT - padTop - padBottom;
    const ratio = 1 - Math.max(0, Math.min(1, (y - padTop) / usableH));
    const nextVel = clampMidiVelocity(Math.round(ratio * 126 + 1));

    // Find closest note stem within 14px horizontally
    let bestNote: MidiNote | null = null;
    let bestDist = 14;
    for (const note of activeEditTrack.notes) {
      const nx = note.start * zoomX + 3;
      const dist = Math.abs(nx - x);
      if (dist <= bestDist) {
        bestDist = dist;
        bestNote = note;
      }
    }
    if (!bestNote) return;

    const current = velocityDragRef.current || {
      trackId: activeEditTrack.id,
      updates: new Map<string, number>(),
      lastVelocity: nextVel,
      didChange: false,
    };
    current.updates.set(bestNote.id, nextVel);
    current.lastVelocity = nextVel;
    current.didChange = true;
    velocityDragRef.current = current;
    setVelocityPreview({
      trackId: current.trackId,
      updates: new Map(current.updates),
      lastVelocity: nextVel,
      didChange: true,
    });
  };

  const handleVelocityDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onCommitTracksEdit || !activeEditTrack) return;
    const canvas = velocityCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;

    let bestNote: MidiNote | null = null;
    let bestDist = 14;
    for (const note of activeEditTrack.notes) {
      const dist = Math.abs(note.start * zoomX + 3 - x);
      if (dist <= bestDist) {
        bestDist = dist;
        bestNote = note;
      }
    }
    if (!bestNote) return;
    const targetId = bestNote.id;
    onCommitTracksEdit((tracks) =>
      tracks.map((track) =>
        track.id === activeEditTrack.id
          ? { ...track, notes: updateNoteInTrack(track.notes, targetId, { velocity: DEFAULT_NOTE_VELOCITY }) }
          : track
      )
    );
  };

  // Drum lane click / draw / delete
  const findDrumHit = (x: number, y: number): MidiNote | null => {
    if (!drumTrack) return null;
    const laneIdx = Math.min(DRUM_LANES.length - 1, Math.max(0, Math.floor(y / DRUM_ROW_HEIGHT)));
    for (let i = drumTrack.notes.length - 1; i >= 0; i--) {
      const note = drumTrack.notes[i];
      if (getDrumLaneIndex(note.pitch) !== laneIdx) continue;
      const nx = note.start * zoomX;
      if (x >= nx - 4 && x <= nx + 18) return note;
    }
    return null;
  };

  const handleDrumCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = drumCanvasRef.current;
    if (!canvas || !drumTrack) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const laneIdx = Math.min(DRUM_LANES.length - 1, Math.max(0, Math.floor(y / DRUM_ROW_HEIGHT)));
    const lane = DRUM_LANES[laneIdx];
    const hit = findDrumHit(x, y);

    onAuditionNote(lane.testPitch, drumTrack);
    if (isEditable && onCommitTracksEdit && tool === 'draw' && !hit) {
      const snappedStart = snapTimeSeconds(Math.max(0, x / zoomX), gridBpm, snapDivision);
      const id = `drum-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      onCommitTracksEdit((tracks) =>
        tracks.map((t) =>
          t.id === drumTrack.id
            ? {
                ...t,
                notes: addNoteToTrack(t.notes, {
                  id,
                  pitch: lane.testPitch,
                  start: snappedStart,
                  duration: 0.14,
                  velocity: 105,
                }).notes,
              }
            : t
        )
      );
      setSelectedNoteIds(new Set([id]));
      return;
    }
    onSeek(Math.max(0, Math.min(project.durationSeconds, x / zoomX)));
  };

  const handleDrumContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isEditable || !onCommitTracksEdit || !drumTrack) return;
    const canvas = drumCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const hit = findDrumHit(e.clientX - rect.left, e.clientY - rect.top);
    if (!hit) return;
    e.preventDefault();
    onCommitTracksEdit((tracks) =>
      tracks.map((t) =>
        t.id === drumTrack.id ? { ...t, notes: deleteNotesFromTrack(t.notes, [hit.id]) } : t
      )
    );
  };

  const handleResetMix = () => {
    if (onResetMix) onResetMix();
    else onClearAllSolo();
  };

  const canvasCursorClass = dragPreview
    ? dragPreview.mode === 'resize'
      ? 'cursor-ew-resize'
      : dragPreview.mode === 'move'
        ? 'cursor-grabbing'
        : 'cursor-crosshair'
    : hoveredInfo
      ? hoveredInfo.edge === 'resize'
        ? 'cursor-ew-resize'
        : isEditable
          ? 'cursor-grab'
          : 'cursor-pointer'
      : tool === 'draw' && isEditable
        ? 'cursor-crosshair'
        : 'cursor-default';

  return (
    <div
      className="flex flex-col h-full bg-[#0B1120] text-slate-200 select-none"
      data-testid="interactive-piano-roll"
      data-audible-tracks={mixSummary.audibleCount}
      data-solo-tracks={mixSummary.soloCount}
      data-muted-tracks={mixSummary.mutedCount}
      data-playback-source={playbackSource}
      data-playing={isPlaying ? 'true' : 'false'}
      data-tool={tool}
      data-selected-notes={selectedNoteIds.size}
    >
      {/* Row 1: Track Solo & Mute Controls + Drum Actions */}
      <div className="px-3.5 py-2 bg-[#0F172A] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-medium text-slate-400 mr-1 whitespace-nowrap">
            Tracks{' '}
            <span className="font-mono tabular-nums text-slate-300">
              {mixSummary.audibleCount}/{mixSummary.totalCount}
            </span>
          </span>

          {project.tracks.map((track) => {
            const audible = isTrackAudible(track, project.tracks);
            const isSelected = selectedTrackId === track.id;

            return (
              <div
                key={track.id}
                className={`inline-flex items-center rounded-md border overflow-hidden transition-colors shrink-0 ${
                  track.solo
                    ? 'bg-amber-500/15 border-amber-400/80'
                    : track.muted
                      ? 'bg-slate-900/80 border-slate-700/80'
                      : isSelected
                        ? 'bg-indigo-500/15 border-indigo-400/70'
                        : 'bg-slate-800/70 border-slate-700'
                } ${!audible && !track.muted ? 'opacity-50' : ''}`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onSelectTrack
                      ? onSelectTrack(isSelected ? null : track.id)
                      : onToggleSolo(track.id)
                  }
                  aria-pressed={onSelectTrack ? isSelected : track.solo}
                  title={
                    onSelectTrack
                      ? `Focus ${track.name} for viewing and editing`
                      : `Toggle solo for ${track.name}`
                  }
                  className={`inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    track.muted
                      ? 'text-slate-500 line-through'
                      : track.solo
                        ? 'text-amber-100'
                        : 'text-slate-200 hover:text-white'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: track.color, opacity: audible ? 1 : 0.45 }}
                    aria-hidden="true"
                  />
                  <span>{track.name}</span>
                </button>

                <button
                  type="button"
                  aria-pressed={track.solo}
                  aria-label={`Solo ${track.name}`}
                  title={track.solo ? `Turn off solo for ${track.name}` : `Solo ${track.name}`}
                  onClick={() => onToggleSolo(track.id)}
                  className={`px-1.5 py-1 text-[10px] font-bold border-l border-slate-700/80 transition-colors cursor-pointer ${
                    track.solo
                      ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                      : 'text-slate-400 hover:text-amber-200 hover:bg-slate-700/70'
                  }`}
                >
                  S
                </button>

                {onToggleMute && (
                  <button
                    type="button"
                    aria-pressed={track.muted}
                    aria-label={`Mute ${track.name}`}
                    title={track.muted ? `Unmute ${track.name}` : `Mute ${track.name}`}
                    onClick={() => onToggleMute(track.id)}
                    className={`px-1.5 py-1 text-[10px] font-bold border-l border-slate-700/80 transition-colors cursor-pointer ${
                      track.muted
                        ? 'bg-rose-500 text-white hover:bg-rose-400'
                        : 'text-slate-400 hover:text-rose-200 hover:bg-slate-700/70'
                    }`}
                  >
                    M
                  </button>
                )}
              </div>
            );
          })}

          {mixSummary.hasMixOverride && (
            <button
              type="button"
              onClick={handleResetMix}
              className="inline-flex items-center gap-1 ml-1 px-2 py-1 text-xs font-medium text-amber-300 hover:text-white underline underline-offset-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Mix</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {drumTrack && (
            <button
              type="button"
              aria-pressed={showDrumPattern}
              onClick={() => setShowDrumPattern((v) => !v)}
              className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showDrumPattern
                  ? 'bg-rose-500/20 border-rose-400/60 text-rose-200'
                  : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              {showDrumPattern ? 'Drums: On' : 'Drums: Off'}
            </button>
          )}

          {drumTrack && onOpenDrumDownload && (
            <button
              type="button"
              onClick={onOpenDrumDownload}
              aria-label="Download drum pattern options"
              title="Download drum pattern (MIDI, Split Stems, Drum Tab, JSON, CSV, MusicXML)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-slate-600 bg-slate-800 text-slate-200 hover:border-indigo-400 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Pattern</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Edit Tools (when editable) + Real-Time Audio vs MIDI Compare Bar */}
      <div className="px-3.5 py-1.5 bg-[#0B1222] border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* Interactive Editing Toolbar Toggles */}
          {isEditable && (
            <div className="flex flex-wrap items-center gap-1.5 pr-2 border-r border-slate-700/80">
              <div
                role="group"
                aria-label="Piano roll editing tool"
                className="inline-flex items-center gap-0.5 p-0.5 bg-slate-900 border border-slate-700/80 rounded-md"
              >
                <button
                  type="button"
                  aria-pressed={tool === 'select'}
                  aria-label="Select and move notes"
                  title="Select / Move / Resize notes (double-click empty grid to add, right-click to delete)"
                  onClick={() => setTool('select')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    tool === 'select'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <MousePointer2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Select</span>
                </button>
                <button
                  type="button"
                  aria-pressed={tool === 'draw'}
                  aria-label="Draw new notes"
                  title="Draw new notes on grid (click and drag to set length)"
                  onClick={() => setTool('draw')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    tool === 'draw'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Pencil className="w-3 h-3" />
                  <span className="hidden sm:inline">Draw</span>
                </button>
              </div>

              <select
                aria-label="Beat grid snap"
                title="Snap note placement and edits to beat grid"
                value={snapDivision}
                onChange={(e) => setSnapDivision(e.target.value as SnapDivision)}
                className="px-1.5 py-0.5 text-[11px] font-mono font-medium bg-slate-900 border border-slate-700 rounded text-slate-200 focus:outline-none focus:border-indigo-400 cursor-pointer"
              >
                {SNAP_DIVISION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Snap {opt.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleQuantize}
                title={
                  selectedNoteIds.size > 0
                    ? `Quantize ${selectedNoteIds.size} selected note(s) to ${snapDivision === 'off' ? '1/16' : snapDivision}`
                    : `Quantize ${activeEditTrack?.name || 'track'} to ${snapDivision === 'off' ? '1/16' : snapDivision}`
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-slate-700 bg-slate-800/80 text-slate-200 hover:border-indigo-400 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Wand2 className="w-3 h-3" />
                <span>Quantize</span>
              </button>

              {selectedNoteIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleDeleteSelected}
                  aria-label="Delete selected notes"
                  title="Delete selected notes (Delete / Backspace)"
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-rose-500/50 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{selectedNoteIds.size}</span>
                </button>
              )}

              {onUndo && onRedo && (
                <div className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={onUndo}
                    aria-label="Undo edit"
                    title="Undo (Ctrl/Cmd+Z)"
                    className="p-1 rounded border border-slate-700 bg-slate-900 text-slate-300 hover:text-white hover:border-slate-500 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Undo2 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    disabled={!canRedo}
                    onClick={onRedo}
                    aria-label="Redo edit"
                    title="Redo (Ctrl/Cmd+Shift+Z)"
                    className="p-1 rounded border border-slate-700 bg-slate-900 text-slate-300 hover:text-white hover:border-slate-500 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Redo2 className="w-3 h-3" />
                  </button>
                </div>
              )}

              <button
                type="button"
                aria-pressed={showVelocityLane}
                onClick={() => setShowVelocityLane((v) => !v)}
                title="Show or hide velocity editing lane below piano roll"
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  showVelocityLane
                    ? 'bg-indigo-500/20 border-indigo-400/60 text-indigo-200'
                    : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Vel</span>
              </button>
            </div>
          )}

          {onChangePlaybackSource && (
            <div
              role="group"
              aria-label="Piano roll audio and MIDI comparison mode"
              className="inline-flex items-center gap-0.5 p-0.5 bg-slate-900 border border-slate-700/80 rounded-md"
            >
              {(['audio', 'blend', 'midi'] as PlaybackSource[]).map((mode) => {
                const disabled = mode !== 'midi' && !hasOriginalAudio;
                const label = mode === 'audio' ? 'Audio' : mode === 'blend' ? 'Blend' : 'MIDI';
                const active = playbackSource === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() => onChangePlaybackSource(mode)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                      active
                        ? mode === 'audio'
                          ? 'bg-indigo-600 text-white'
                          : mode === 'blend'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {onChangeMixBalance && hasOriginalAudio && playbackSource === 'blend' && (
            <div className="inline-flex items-center gap-2 text-[11px]">
              <span className="text-indigo-300 font-medium">Audio</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={mixBalance}
                aria-label="Audio to MIDI mix balance"
                onChange={(e) => onChangeMixBalance(Number(e.target.value))}
                className="w-20 sm:w-24 h-1.5 accent-emerald-400 cursor-pointer"
              />
              <span className="text-amber-300 font-medium">MIDI</span>
              <span className="hidden sm:inline font-mono tabular-nums text-slate-400">
                {getMixBalanceLabel(playbackSource, mixBalance)}
              </span>
            </div>
          )}

          <div className="inline-flex items-center gap-2 pl-0.5" aria-label="Real-time Audio and MIDI signal meters">
            <div className="inline-flex items-center gap-1" title="Original Audio signal level">
              <span className="text-[10px] font-mono font-semibold text-indigo-300">AUD</span>
              <div className="w-10 h-2 rounded-xs bg-slate-800 overflow-hidden border border-slate-700/70">
                <div
                  className="h-full bg-indigo-400 transition-[width] duration-75"
                  style={{ width: `${Math.round(displayAudioMeter * 100)}%` }}
                />
              </div>
            </div>
            <div className="inline-flex items-center gap-1" title="Active MIDI note energy">
              <span className="text-[10px] font-mono font-semibold text-amber-300">MID</span>
              <div className="w-10 h-2 rounded-xs bg-slate-800 overflow-hidden border border-slate-700/70">
                <div
                  className="h-full bg-amber-400 transition-[width] duration-75"
                  style={{ width: `${Math.round(displayMidiMeter * 100)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: Readout + View Toggles */}
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <div className="font-mono text-[11px] tabular-nums text-slate-400 min-h-[18px] flex items-center max-w-[320px] truncate">
            {velocityPreview ? (
              <span className="text-amber-200 font-semibold">
                Vel {velocityPreview.lastVelocity}
              </span>
            ) : hoveredInfo ? (
              <span className="text-slate-200 truncate">
                {midiPitchToName(hoveredInfo.note.pitch)} · {formatTimecode(hoveredInfo.note.start)} ·{' '}
                {hoveredInfo.note.duration.toFixed(2)}s · Vel {hoveredInfo.note.velocity}
              </span>
            ) : activePitchLabels.length > 0 && isPlaying ? (
              <span className="text-amber-200 truncate">
                Now: {activePitchLabels.slice(0, 4).join(' · ')}
                {activePitchLabels.length > 4 ? ` +${activePitchLabels.length - 4}` : ''}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-pressed={showMidiOverlay}
              onClick={() => setShowMidiOverlay((v) => !v)}
              title="Overlay transcribed MIDI energy curve on top of the audio waveform"
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                showMidiOverlay
                  ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                  : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              <Waves className="w-3 h-3" />
              <span>MIDI Overlay</span>
            </button>

            <button
              type="button"
              aria-pressed={autoFollow}
              onClick={() => setAutoFollow((v) => !v)}
              title={autoFollow ? 'Pause auto-follow scrolling' : 'Auto-follow playhead during playback'}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                autoFollow
                  ? 'bg-slate-700/80 border-slate-500 text-slate-100'
                  : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              <LocateFixed className="w-3 h-3" />
              <span>Follow</span>
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Piano Roll Viewport */}
      <div ref={scrollRef} className="flex-1 overflow-auto studio-scroll relative">
        <div style={{ width: PIANO_WIDTH + totalWidth }} className="relative">
          {/* Sticky Top Row: Corner + Waveform/MIDI Overlay Ruler */}
          <div className="sticky top-0 z-20 flex bg-[#0B1120] border-b border-slate-800">
            <div
              style={{ width: PIANO_WIDTH, height: WAVEFORM_HEIGHT }}
              className="sticky left-0 z-30 shrink-0 bg-[#0F172A] border-r border-slate-800 flex flex-col justify-between p-2"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-1 text-[10px] font-medium text-indigo-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" aria-hidden="true" />
                  <span>Audio</span>
                </div>
                {showMidiOverlay && (
                  <div className="flex items-center gap-1 text-[10px] font-medium text-amber-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                    <span>MIDI</span>
                  </div>
                )}
              </div>
              <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                {Math.round(activeBpm)} BPM
              </span>
            </div>

            <canvas
              ref={waveformCanvasRef}
              data-testid="waveform-compare-canvas"
              style={{ width: totalWidth, height: WAVEFORM_HEIGHT }}
              className="block cursor-ew-resize"
              onMouseDown={(e) => {
                isScrubbingRef.current = true;
                handleWaveformPointer(e.clientX);
              }}
              onMouseMove={(e) => {
                if (isScrubbingRef.current) handleWaveformPointer(e.clientX);
              }}
              onMouseUp={() => {
                isScrubbingRef.current = false;
              }}
            />
          </div>

          {/* Body: Sticky Left Piano Keys + Note Grid Canvas */}
          <div className="flex relative">
            <div
              style={{ width: PIANO_WIDTH, height: totalHeight }}
              className="sticky left-0 z-10 shrink-0 bg-[#0F172A] border-r border-slate-800"
            >
              {Array.from({ length: TOTAL_ROWS }).map((_, i) => {
                const pitch = MAX_PITCH - i;
                const black = isBlackKey(pitch);
                const isC = pitch % 12 === 0;
                const isAuditioning = activeAuditionPitch === pitch;
                const activeColor = activeState.pitchColors.get(pitch);
                const isHovered = hoveredPitch === pitch;
                const noteName = midiPitchToName(pitch);
                const trackForKey = activeEditTrack || project.tracks[0];

                return (
                  <button
                    key={pitch}
                    type="button"
                    aria-label={noteName}
                    data-active-key={activeColor ? 'true' : undefined}
                    onMouseDown={() => {
                      setActiveAuditionPitch(pitch);
                      onAuditionNote(pitch, trackForKey);
                    }}
                    onMouseUp={() => setActiveAuditionPitch(null)}
                    onMouseLeave={() => setActiveAuditionPitch(null)}
                    style={{
                      height: ROW_HEIGHT,
                      backgroundColor: isAuditioning
                        ? '#6366F1'
                        : activeColor
                          ? activeColor
                          : undefined,
                    }}
                    className={`w-full flex items-center justify-between px-2 text-[10px] font-mono border-b border-slate-800/70 transition-colors cursor-pointer ${
                      isAuditioning || activeColor
                        ? 'text-white font-semibold'
                        : isHovered
                          ? black
                            ? 'bg-slate-600 text-white'
                            : 'bg-indigo-100 text-indigo-950'
                          : black
                            ? 'bg-[#172036] text-slate-400 hover:bg-slate-700'
                            : 'bg-[#E2E8F0] text-slate-800 hover:bg-white'
                    }`}
                  >
                    <span
                      className={
                        black && !activeColor && !isAuditioning
                          ? 'w-3 h-2 bg-slate-900/60 rounded-xs'
                          : 'w-3'
                      }
                    />
                    <span className={isC || activeColor || isHovered ? 'font-semibold' : 'opacity-65'}>
                      {isC || isAuditioning || activeColor || isHovered ? noteName : ''}
                    </span>
                  </button>
                );
              })}
            </div>

            <canvas
              ref={canvasRef}
              data-testid="piano-roll-canvas"
              style={{ width: totalWidth, height: totalHeight }}
              className={`block ${canvasCursorClass}`}
              onMouseDown={handleCanvasMouseDown}
              onMouseMove={handleCanvasMouseMove}
              onMouseLeave={() => {
                if (!dragStateRef.current) {
                  setHoveredInfo(null);
                  setHoveredPitch(null);
                }
              }}
              onDoubleClick={handleCanvasDoubleClick}
              onContextMenu={handleCanvasContextMenu}
            />
          </div>

          {/* Sticky Bottom Container: Velocity Editing Lane + MIDI Drums Pattern Lanes */}
          <div className="sticky bottom-0 z-20">
            {isEditable && showVelocityLane && activeEditTrack && (
              <div className="flex bg-[#090F1E] border-t border-slate-700">
                <div
                  style={{ width: PIANO_WIDTH, height: VELOCITY_HEIGHT }}
                  className="sticky left-0 z-30 shrink-0 bg-[#0F172A] border-r border-slate-800 flex flex-col justify-between p-2"
                >
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-semibold text-slate-300">Velocity</div>
                    <div
                      className="text-[9px] text-slate-400 truncate flex items-center gap-1"
                      title={`Editing velocity for ${activeEditTrack.name}`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: activeEditTrack.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{activeEditTrack.name}</span>
                    </div>
                  </div>
                  <div className="text-[9px] font-mono text-slate-500 flex justify-between">
                    <span>1</span>
                    <span>127</span>
                  </div>
                </div>

                <canvas
                  ref={velocityCanvasRef}
                  data-testid="velocity-lane-canvas"
                  style={{ width: totalWidth, height: VELOCITY_HEIGHT }}
                  className="block cursor-ns-resize"
                  onMouseDown={(e) => applyVelocityAtPointer(e.clientX, e.clientY)}
                  onMouseMove={(e) => {
                    if (velocityDragRef.current) applyVelocityAtPointer(e.clientX, e.clientY);
                  }}
                  onDoubleClick={handleVelocityDoubleClick}
                />
              </div>
            )}

            {drumTrack && showDrumPattern && (
              <div className="flex bg-[#0B1120] border-t-2 border-slate-700">
                <div
                  style={{ width: PIANO_WIDTH, height: DRUM_CANVAS_HEIGHT }}
                  className="sticky left-0 z-30 shrink-0 bg-[#0F172A] border-r border-slate-800 flex flex-col"
                >
                  {DRUM_LANES.map((lane, laneIdx) => {
                    const isHit =
                      isTrackAudible(drumTrack, project.tracks) &&
                      activeState.activeDrumLanes.has(laneIdx);
                    return (
                      <button
                        key={lane.id}
                        type="button"
                        onClick={() => onAuditionNote(lane.testPitch, drumTrack)}
                        style={{ height: DRUM_ROW_HEIGHT }}
                        title={`Audition ${lane.label} (MIDI ${lane.testPitch})`}
                        className={`w-full px-2 flex items-center justify-between text-[10px] font-medium border-b border-slate-800/80 transition-colors cursor-pointer ${
                          isHit
                            ? 'bg-amber-500/25 text-amber-100 font-semibold'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-xs shrink-0"
                          style={{ backgroundColor: isHit ? '#FBBF24' : drumTrack.color }}
                        />
                        <span className="truncate">{lane.label}</span>
                      </button>
                    );
                  })}
                </div>

                <canvas
                  ref={drumCanvasRef}
                  data-testid="drum-lanes-canvas"
                  style={{ width: totalWidth, height: DRUM_CANVAS_HEIGHT }}
                  className={`block ${isEditable && tool === 'draw' ? 'cursor-crosshair' : 'cursor-pointer'}`}
                  onClick={handleDrumCanvasClick}
                  onContextMenu={handleDrumContextMenu}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
