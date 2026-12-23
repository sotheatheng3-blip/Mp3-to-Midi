export type InstrumentFamily =
  | 'piano'
  | 'guitar'
  | 'bass'
  | 'strings'
  | 'brass'
  | 'woodwind'
  | 'synth'
  | 'vocal'
  | 'drums';

export type StaffClef = 'treble' | 'bass' | 'grand' | 'percussion';

export interface MidiNote {
  id: string;
  pitch: number; // MIDI note number 21..108
  start: number; // seconds
  duration: number; // seconds
  velocity: number; // 1..127
}

export interface MidiTrack {
  id: string;
  name: string;
  instrumentFamily: InstrumentFamily;
  midiProgram: number; // GM Program 0..127
  midiChannel: number; // 0..15 (9 = percussion)
  clef: StaffClef;
  color: string;
  notes: MidiNote[];
  solo: boolean;
  muted: boolean;
  volume: number; // 0..1
}

export interface TimeSignature {
  numerator: number;
  denominator: number;
}

export interface TranscriptionProject {
  id: string;
  title: string;
  fileName: string;
  fileSizeBytes: number;
  durationSeconds: number;
  tempoBpm: number;
  detectedAudioBpm?: number;
  timeSignature: TimeSignature;
  keySignature: string;
  summary: string;
  tracks: MidiTrack[];
  createdAt: string;
}

export type ViewMode = 'piano-roll' | 'sheet-music' | 'split';

export type PlaybackSource = 'midi' | 'audio' | 'blend';
