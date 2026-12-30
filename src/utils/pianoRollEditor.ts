import type { InstrumentFamily, MidiNote, MidiTrack, StaffClef } from '../types/midi';

export type SnapDivision = 'off' | '1/4' | '1/8' | '1/16' | '1/32';
export type PianoRollTool = 'select' | 'draw';

export const MIN_MIDI_PITCH = 21; // A0
export const MAX_MIDI_PITCH = 108; // C8
export const MIN_NOTE_DURATION_SEC = 0.04;
export const DEFAULT_NOTE_VELOCITY = 96;
export const DEFAULT_HISTORY_LIMIT = 50;

export interface InstrumentPatchOption {
  id: string;
  label: string;
  instrumentFamily: InstrumentFamily;
  midiProgram: number;
  clef: StaffClef;
}

export const INSTRUMENT_PATCH_OPTIONS: InstrumentPatchOption[] = [
  { id: 'gm-0', label: 'Acoustic Grand Piano', instrumentFamily: 'piano', midiProgram: 0, clef: 'grand' },
  { id: 'gm-4', label: 'Electric Piano', instrumentFamily: 'piano', midiProgram: 4, clef: 'grand' },
  { id: 'gm-24', label: 'Acoustic Guitar', instrumentFamily: 'guitar', midiProgram: 24, clef: 'treble' },
  { id: 'gm-29', label: 'Electric Guitar', instrumentFamily: 'guitar', midiProgram: 29, clef: 'treble' },
  { id: 'gm-32', label: 'Acoustic Bass', instrumentFamily: 'bass', midiProgram: 32, clef: 'bass' },
  { id: 'gm-33', label: 'Electric Bass', instrumentFamily: 'bass', midiProgram: 33, clef: 'bass' },
  { id: 'gm-40', label: 'Solo Violin', instrumentFamily: 'strings', midiProgram: 40, clef: 'treble' },
  { id: 'gm-48', label: 'Strings Ensemble', instrumentFamily: 'strings', midiProgram: 48, clef: 'treble' },
  { id: 'gm-56', label: 'Trumpet', instrumentFamily: 'brass', midiProgram: 56, clef: 'treble' },
  { id: 'gm-61', label: 'Brass Section', instrumentFamily: 'brass', midiProgram: 61, clef: 'treble' },
  { id: 'gm-65', label: 'Alto Saxophone', instrumentFamily: 'woodwind', midiProgram: 65, clef: 'treble' },
  { id: 'gm-73', label: 'Flute', instrumentFamily: 'woodwind', midiProgram: 73, clef: 'treble' },
  { id: 'gm-81', label: 'Synth Lead', instrumentFamily: 'synth', midiProgram: 81, clef: 'treble' },
  { id: 'gm-89', label: 'Synth Pad', instrumentFamily: 'synth', midiProgram: 89, clef: 'grand' },
  { id: 'gm-54', label: 'Lead Vocal Melody', instrumentFamily: 'vocal', midiProgram: 54, clef: 'treble' },
];

export const SNAP_DIVISION_OPTIONS: Array<{ value: SnapDivision; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: '1/4', label: '1/4' },
  { value: '1/8', label: '1/8' },
  { value: '1/16', label: '1/16' },
  { value: '1/32', label: '1/32' },
];

export function clampMidiPitch(pitch: number): number {
  return Math.max(MIN_MIDI_PITCH, Math.min(MAX_MIDI_PITCH, Math.round(pitch)));
}

export function clampMidiVelocity(velocity: number): number {
  return Math.max(1, Math.min(127, Math.round(velocity)));
}

export function getSnapStepSeconds(bpm: number, division: SnapDivision): number {
  if (division === 'off') return 0;
  const safeBpm = Math.max(30, Math.min(300, bpm || 120));
  const quarterSec = 60 / safeBpm;
  switch (division) {
    case '1/4':
      return quarterSec;
    case '1/8':
      return quarterSec / 2;
    case '1/16':
      return quarterSec / 4;
    case '1/32':
      return quarterSec / 8;
    default:
      return 0;
  }
}

export function snapTimeSeconds(time: number, bpm: number, division: SnapDivision): number {
  const safeTime = Math.max(0, time);
  const step = getSnapStepSeconds(bpm, division);
  if (step <= 0) return safeTime;
  return Math.max(0, Math.round(safeTime / step) * step);
}

export function createNoteId(prefix = 'note'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function sortMidiNotes(notes: MidiNote[]): MidiNote[] {
  return [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch || a.id.localeCompare(b.id));
}

export function addNoteToTrack(
  notes: MidiNote[],
  draft: { pitch: number; start: number; duration: number; velocity?: number; id?: string }
): { notes: MidiNote[]; note: MidiNote } {
  const note: MidiNote = {
    id: draft.id || createNoteId('edit'),
    pitch: clampMidiPitch(draft.pitch),
    start: Math.max(0, draft.start),
    duration: Math.max(MIN_NOTE_DURATION_SEC, draft.duration),
    velocity: clampMidiVelocity(draft.velocity ?? DEFAULT_NOTE_VELOCITY),
  };
  return { notes: sortMidiNotes([...notes, note]), note };
}

export function updateNoteInTrack(
  notes: MidiNote[],
  noteId: string,
  patch: Partial<Pick<MidiNote, 'pitch' | 'start' | 'duration' | 'velocity'>>
): MidiNote[] {
  let changed = false;
  const next = notes.map((note) => {
    if (note.id !== noteId) return note;
    changed = true;
    return {
      ...note,
      pitch: patch.pitch !== undefined ? clampMidiPitch(patch.pitch) : note.pitch,
      start: patch.start !== undefined ? Math.max(0, patch.start) : note.start,
      duration:
        patch.duration !== undefined
          ? Math.max(MIN_NOTE_DURATION_SEC, patch.duration)
          : note.duration,
      velocity: patch.velocity !== undefined ? clampMidiVelocity(patch.velocity) : note.velocity,
    };
  });
  return changed ? sortMidiNotes(next) : notes;
}

export function deleteNotesFromTrack(notes: MidiNote[], noteIds: Iterable<string>): MidiNote[] {
  const toDelete = new Set(noteIds);
  if (toDelete.size === 0) return notes;
  return notes.filter((n) => !toDelete.has(n.id));
}

export function quantizeTrackNotes(
  notes: MidiNote[],
  bpm: number,
  division: SnapDivision,
  options?: { selectedIds?: ReadonlySet<string>; maxDurationSeconds?: number; quantizeDuration?: boolean }
): MidiNote[] {
  const effectiveDivision: SnapDivision = division === 'off' ? '1/16' : division;
  const step = getSnapStepSeconds(bpm, effectiveDivision);
  if (step <= 0) return notes;

  const selectedIds = options?.selectedIds;
  const filterBySelection = selectedIds && selectedIds.size > 0;
  const maxDur = options?.maxDurationSeconds;
  const shouldQuantizeDur = options?.quantizeDuration ?? false;

  const next = notes.map((note) => {
    if (filterBySelection && !selectedIds.has(note.id)) return note;
    const rawSnappedStart = snapTimeSeconds(note.start, bpm, effectiveDivision);
    const snappedStart =
      maxDur !== undefined ? Math.min(Math.max(0, maxDur - MIN_NOTE_DURATION_SEC), rawSnappedStart) : rawSnappedStart;

    let duration = note.duration;
    if (shouldQuantizeDur) {
      duration = Math.max(step, Math.round(note.duration / step) * step);
    } else {
      duration = Math.max(MIN_NOTE_DURATION_SEC, duration);
    }
    if (maxDur !== undefined) {
      duration = Math.max(MIN_NOTE_DURATION_SEC, Math.min(duration, Math.max(MIN_NOTE_DURATION_SEC, maxDur - snappedStart)));
    }
    return {
      ...note,
      start: snappedStart,
      duration,
    };
  });

  return sortMidiNotes(next);
}

export function transposeTrackNotes(notes: MidiNote[], semitones: number): MidiNote[] {
  const delta = Math.round(semitones);
  if (delta === 0) return notes;
  return sortMidiNotes(
    notes.map((note) => ({
      ...note,
      pitch: clampMidiPitch(note.pitch + delta),
    }))
  );
}

export function findInstrumentPatchForTrack(track: Pick<MidiTrack, 'instrumentFamily' | 'midiProgram'>): InstrumentPatchOption {
  const byProgram = INSTRUMENT_PATCH_OPTIONS.find((opt) => opt.midiProgram === track.midiProgram);
  if (byProgram) return byProgram;
  const byFamily = INSTRUMENT_PATCH_OPTIONS.find((opt) => opt.instrumentFamily === track.instrumentFamily);
  return byFamily || INSTRUMENT_PATCH_OPTIONS[0];
}

export function applyInstrumentPatchToTrack(track: MidiTrack, patchId: string): MidiTrack {
  const patch = INSTRUMENT_PATCH_OPTIONS.find((opt) => opt.id === patchId);
  if (!patch) return track;
  return {
    ...track,
    instrumentFamily: patch.instrumentFamily,
    midiProgram: patch.midiProgram,
    clef: patch.clef,
  };
}

export interface EditHistory<T> {
  past: T[];
  future: T[];
}

export function createEditHistory<T>(): EditHistory<T> {
  return { past: [], future: [] };
}

export function pushHistory<T>(
  history: EditHistory<T>,
  snapshot: T,
  limit = DEFAULT_HISTORY_LIMIT
): EditHistory<T> {
  const nextPast = [...history.past, snapshot];
  if (nextPast.length > limit) {
    nextPast.splice(0, nextPast.length - limit);
  }
  return { past: nextPast, future: [] };
}

export function undoHistory<T>(
  history: EditHistory<T>,
  currentSnapshot: T
): { history: EditHistory<T>; snapshot: T } | null {
  if (history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [currentSnapshot, ...history.future],
    },
    snapshot: previous,
  };
}

export function redoHistory<T>(
  history: EditHistory<T>,
  currentSnapshot: T
): { history: EditHistory<T>; snapshot: T } | null {
  if (history.future.length === 0) return null;
  const next = history.future[0];
  return {
    history: {
      past: [...history.past, currentSnapshot],
      future: history.future.slice(1),
    },
    snapshot: next,
  };
}

export function cloneTracksSnapshot(tracks: MidiTrack[]): MidiTrack[] {
  return tracks.map((track) => ({
    ...track,
    notes: track.notes.map((note) => ({ ...note })),
  }));
}
