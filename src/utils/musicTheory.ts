import type { InstrumentFamily, MidiNote, MidiTrack } from '../types/midi';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiPitchToName(pitch: number): string {
  const octave = Math.floor(pitch / 12) - 1;
  const name = NOTE_NAMES[((pitch % 12) + 12) % 12];
  return `${name}${octave}`;
}

export function midiPitchToFreq(pitch: number): number {
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

export function formatTimecode(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const tenths = Math.floor((s % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatDurationShort(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function isTrackAudible(track: MidiTrack, allTracks: MidiTrack[]): boolean {
  const anySolo = allTracks.some((t) => t.solo);
  if (anySolo) {
    return track.solo && !track.muted;
  }
  return !track.muted;
}

// Key signature accidentals count (positive = sharps, negative = flats)
export function getKeySignatureInfo(keySignature: string): { count: number; isSharp: boolean } {
  const normalized = keySignature.trim();
  const sharpMap: Record<string, number> = {
    'C Major': 0, 'A Minor': 0,
    'G Major': 1, 'E Minor': 1,
    'D Major': 2, 'B Minor': 2,
    'A Major': 3, 'F# Minor': 3,
    'E Major': 4, 'C# Minor': 4,
    'B Major': 5, 'G# Minor': 5,
    'F# Major': 6, 'D# Minor': 6,
  };
  const flatMap: Record<string, number> = {
    'F Major': 1, 'D Minor': 1,
    'Bb Major': 2, 'G Minor': 2,
    'Eb Major': 3, 'C Minor': 3,
    'Ab Major': 4, 'F Minor': 4,
    'Db Major': 5, 'Bb Minor': 5,
    'Gb Major': 6, 'Eb Minor': 6,
  };
  if (normalized in sharpMap) return { count: sharpMap[normalized], isSharp: true };
  if (normalized in flatMap) return { count: flatMap[normalized], isSharp: false };
  return { count: 0, isSharp: true };
}

// Convert MIDI pitch to diatonic staff step (C4 = 28)
// C=0, D=1, E=2, F=3, G=4, A=5, B=6 per octave
const PITCH_TO_DIATONIC: Array<{ stepOffset: number; accidental: 'sharp' | null }> = [
  { stepOffset: 0, accidental: null },    // C
  { stepOffset: 0, accidental: 'sharp' }, // C#
  { stepOffset: 1, accidental: null },    // D
  { stepOffset: 1, accidental: 'sharp' }, // D#
  { stepOffset: 2, accidental: null },    // E
  { stepOffset: 3, accidental: null },    // F
  { stepOffset: 3, accidental: 'sharp' }, // F#
  { stepOffset: 4, accidental: null },    // G
  { stepOffset: 4, accidental: 'sharp' }, // G#
  { stepOffset: 5, accidental: null },    // A
  { stepOffset: 5, accidental: 'sharp' }, // A#
  { stepOffset: 6, accidental: null },    // B
];

export function midiPitchToDiatonic(pitch: number): { step: number; accidental: 'sharp' | null } {
  const octave = Math.floor(pitch / 12) - 1;
  const pc = ((pitch % 12) + 12) % 12;
  const info = PITCH_TO_DIATONIC[pc];
  return {
    step: octave * 7 + info.stepOffset,
    accidental: info.accidental,
  };
}

export type RhythmicDivision = 'whole' | 'half' | 'quarter' | 'eighth' | '16th';

export interface QuantizedNoteGroup {
  startBeat: number; // relative to measure start (0..beatsPerMeasure)
  durationBeats: number;
  division: RhythmicDivision;
  dotted: boolean;
  notes: MidiNote[];
}

export function quantizeDurationToNotation(beats: number): { division: RhythmicDivision; dotted: boolean } {
  if (beats >= 3.5) return { division: 'whole', dotted: false };
  if (beats >= 2.75) return { division: 'half', dotted: true };
  if (beats >= 1.75) return { division: 'half', dotted: false };
  if (beats >= 1.35) return { division: 'quarter', dotted: true };
  if (beats >= 0.85) return { division: 'quarter', dotted: false };
  if (beats >= 0.65) return { division: 'eighth', dotted: true };
  if (beats >= 0.4) return { division: 'eighth', dotted: false };
  return { division: '16th', dotted: false };
}

export function extractWaveformPeaks(buffer: AudioBuffer, bucketCount: number): Float32Array {
  const peaks = new Float32Array(bucketCount);
  const channelData = buffer.getChannelData(0);
  const totalSamples = channelData.length;
  const step = Math.max(1, Math.floor(totalSamples / bucketCount));

  for (let i = 0; i < bucketCount; i++) {
    const start = i * step;
    const end = Math.min(totalSamples, start + step);
    let maxVal = 0;
    const stride = Math.max(1, Math.floor((end - start) / 64));
    for (let j = start; j < end; j += stride) {
      const abs = Math.abs(channelData[j]);
      if (abs > maxVal) maxVal = abs;
    }
    peaks[i] = maxVal;
  }
  return peaks;
}

export function getInstrumentFamilyLabel(family: InstrumentFamily): string {
  const labels: Record<InstrumentFamily, string> = {
    piano: 'Keys & Piano',
    guitar: 'Guitar',
    bass: 'Bass',
    strings: 'Strings',
    brass: 'Brass',
    woodwind: 'Woodwind',
    synth: 'Synth',
    vocal: 'Vocal / Lead',
    drums: 'Drums & Percussion',
  };
  return labels[family] || 'Instrument';
}

export function getBeatPosition(
  currentTimeSec: number,
  bpm: number,
  beatsPerBar: number
): { bar: number; beat: number } {
  const safeBpm = Math.max(40, Math.min(240, bpm || 120));
  const safeBeatsPerBar = Math.max(1, beatsPerBar || 4);
  const beatDur = 60 / safeBpm;
  const totalBeats = Math.floor(Math.max(0, currentTimeSec) / beatDur);
  return {
    bar: Math.floor(totalBeats / safeBeatsPerBar) + 1,
    beat: (totalBeats % safeBeatsPerBar) + 1,
  };
}

/**
 * Measure real song BPM from a decoded AudioBuffer using energy onset flux
 * and lag autocorrelation across 65..185 BPM.
 */
export function detectAudioBpm(buffer: AudioBuffer): number | null {
  try {
    const channel = buffer.getChannelData(0);
    const sampleRate = buffer.sampleRate;
    const maxSamples = Math.min(channel.length, Math.floor(sampleRate * 60));
    const frameSize = Math.max(256, Math.floor(sampleRate * 0.01)); // ~10ms frames
    const numFrames = Math.floor(maxSamples / frameSize);
    if (numFrames < 100) return null;

    const energies = new Float32Array(numFrames);
    for (let f = 0; f < numFrames; f++) {
      let sum = 0;
      const offset = f * frameSize;
      for (let i = 0; i < frameSize; i++) {
        const s = channel[offset + i];
        sum += s * s;
      }
      energies[f] = Math.sqrt(sum / frameSize);
    }

    // Half-wave rectified onset envelope
    const onsets = new Float32Array(numFrames);
    for (let f = 1; f < numFrames; f++) {
      const diff = energies[f] - energies[f - 1];
      onsets[f] = diff > 0 ? diff : 0;
    }

    const frameRate = sampleRate / frameSize;
    let bestBpm = 120;
    let bestScore = -1;

    for (let bpm = 65; bpm <= 185; bpm++) {
      const lagFrames = Math.round((60 / bpm) * frameRate);
      if (lagFrames <= 1 || lagFrames >= numFrames) continue;

      let corr = 0;
      const count = numFrames - lagFrames;
      for (let i = 0; i < count; i++) {
        corr += onsets[i] * onsets[i + lagFrames];
      }
      // Also reinforce double-beat (half-tempo lag) to suppress octave errors
      const doubleLag = lagFrames * 2;
      if (doubleLag < numFrames) {
        let corr2 = 0;
        const count2 = numFrames - doubleLag;
        for (let i = 0; i < count2; i++) {
          corr2 += onsets[i] * onsets[i + doubleLag];
        }
        corr = corr * 0.7 + corr2 * 0.3;
      }

      // Gentle perceptual prior centered around 115 BPM
      const prior = 1 - Math.abs(bpm - 115) * 0.0012;
      const score = (corr / Math.max(1, count)) * prior;
      if (score > bestScore) {
        bestScore = score;
        bestBpm = bpm;
      }
    }

    return bestScore > 0 ? bestBpm : null;
  } catch {
    return null;
  }
}

