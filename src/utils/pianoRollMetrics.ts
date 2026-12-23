import type { MidiNote, MidiTrack, PlaybackSource } from '../types/midi';
import { isTrackAudible } from './musicTheory';

export interface ActiveNoteEntry {
  note: MidiNote;
  track: MidiTrack;
}

export interface ActivePlaybackState {
  notes: ActiveNoteEntry[];
  pitchColors: Map<number, string>;
  activeDrumLanes: Set<number>;
  midiEnergy: number; // 0..1 normalized instantaneous energy from active notes
}

export interface TrackMixSummary {
  totalCount: number;
  audibleCount: number;
  soloCount: number;
  mutedCount: number;
  hasMixOverride: boolean;
}

export interface MixGains {
  audio: number;
  midi: number;
}

export function getDrumLaneIndex(pitch: number): number {
  if (pitch >= 49) return 0; // Crash / Ride
  if (pitch === 46) return 1; // Open Hi-Hat
  if (pitch === 42 || pitch === 44) return 2; // Closed / Pedal Hi-Hat
  if (pitch === 38 || pitch === 39 || pitch === 40) return 3; // Snare / Clap
  return 4; // Kick / Toms
}

export function clampMixBalance(balance: number): number {
  if (!Number.isFinite(balance)) return 0.5;
  return Math.max(0, Math.min(1, balance));
}

/**
 * Computes equal-power gain targets for original audio vs. synthesized MIDI.
 * balance = 0 means 100% original audio, 0.5 means balanced blend, 1 means 100% MIDI.
 */
export function getMixGainsFromSourceAndBalance(
  source: PlaybackSource,
  balance: number
): MixGains {
  if (source === 'audio') {
    return { audio: 0.92, midi: 0 };
  }
  if (source === 'midi') {
    return { audio: 0, midi: 0.92 };
  }
  const b = clampMixBalance(balance);
  const angle = b * (Math.PI / 2);
  return {
    audio: Number((Math.cos(angle) * 0.92).toFixed(4)),
    midi: Number((Math.sin(angle) * 0.92).toFixed(4)),
  };
}

export function getMixBalanceLabel(source: PlaybackSource, balance: number): string {
  if (source === 'audio') return '100% Audio';
  if (source === 'midi') return '100% MIDI';
  const b = clampMixBalance(balance);
  const midiPct = Math.round(b * 100);
  const audioPct = 100 - midiPct;
  return `${audioPct}% Audio · ${midiPct}% MIDI`;
}

export function formatTrackMixSummary(tracks: MidiTrack[]): TrackMixSummary {
  const soloCount = tracks.filter((t) => t.solo).length;
  const mutedCount = tracks.filter((t) => t.muted).length;
  const audibleCount = tracks.filter((t) => isTrackAudible(t, tracks)).length;
  return {
    totalCount: tracks.length,
    audibleCount,
    soloCount,
    mutedCount,
    hasMixOverride: soloCount > 0 || mutedCount > 0,
  };
}

/**
 * Finds all currently sounding audible MIDI notes at a given playback timestamp.
 * Uses the same active window for melodic notes and a minimum visual hit window for drums.
 */
export function getActiveNotesAtTime(
  tracks: MidiTrack[],
  timeSeconds: number
): ActivePlaybackState {
  const notes: ActiveNoteEntry[] = [];
  const pitchColors = new Map<number, string>();
  const activeDrumLanes = new Set<number>();
  let energySum = 0;

  for (const track of tracks) {
    if (!isTrackAudible(track, tracks)) continue;
    const isDrum = track.instrumentFamily === 'drums' || track.midiChannel === 9;
    const trackVol = Math.max(0, Math.min(1, track.volume));
    if (trackVol <= 0.001) continue;

    for (const note of track.notes) {
      const visualDur = isDrum ? Math.max(0.12, note.duration) : note.duration;
      if (timeSeconds >= note.start && timeSeconds <= note.start + visualDur) {
        notes.push({ note, track });
        if (isDrum) {
          activeDrumLanes.add(getDrumLaneIndex(note.pitch));
        } else {
          pitchColors.set(note.pitch, track.color);
        }
        energySum += (note.velocity / 127) * trackVol;
      }
    }
  }

  // Smooth soft-cap so chords hit high energy without pinning at 1 immediately on a single quiet note
  const midiEnergy = energySum <= 0 ? 0 : Math.min(1, 1 - Math.exp(-energySum * 0.65));
  return {
    notes,
    pitchColors,
    activeDrumLanes,
    midiEnergy,
  };
}

/**
 * Computes a normalized per-bucket MIDI activity envelope for visual comparison
 * directly over the original audio waveform.
 */
export function computeMidiDensityEnvelope(
  tracks: MidiTrack[],
  durationSeconds: number,
  bucketCount: number
): Float32Array {
  const safeBuckets = Math.max(1, Math.floor(bucketCount));
  const envelope = new Float32Array(safeBuckets);
  if (durationSeconds <= 0) return envelope;

  const secPerBucket = durationSeconds / safeBuckets;
  let maxVal = 0;

  for (const track of tracks) {
    if (!isTrackAudible(track, tracks)) continue;
    const isDrum = track.instrumentFamily === 'drums' || track.midiChannel === 9;
    const vol = Math.max(0, Math.min(1, track.volume));
    if (vol <= 0.001) continue;

    for (const note of track.notes) {
      const startBucket = Math.max(0, Math.floor(note.start / secPerBucket));
      const endSec = note.start + (isDrum ? Math.max(0.08, note.duration) : note.duration);
      const endBucket = Math.min(safeBuckets - 1, Math.floor(endSec / secPerBucket));
      const velWeight = (note.velocity / 127) * vol;

      for (let b = startBucket; b <= endBucket; b++) {
        // Accent note attacks so transients visually line up with audio peaks
        const attackBoost = b === startBucket ? 1.35 : 0.72;
        const val = envelope[b] + velWeight * attackBoost;
        envelope[b] = val;
        if (val > maxVal) maxVal = val;
      }
    }
  }

  if (maxVal > 0) {
    for (let i = 0; i < safeBuckets; i++) {
      envelope[i] = Math.min(1, envelope[i] / maxVal);
    }
  }

  return envelope;
}
