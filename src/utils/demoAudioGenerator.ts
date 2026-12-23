import type { MidiNote, TranscriptionProject } from '../types/midi';
import { midiPitchToFreq } from './musicTheory';

export interface DemoClipPreset {
  id: string;
  title: string;
  subtitle: string;
  durationSeconds: number;
}

export const DEMO_CLIP_PRESETS: DemoClipPreset[] = [
  {
    id: 'autumn-etude',
    title: 'Midnight Etude',
    subtitle: 'Piano, upright bass, lead melody & drum kit · 12s WAV',
    durationSeconds: 12,
  },
  {
    id: 'sunday-groove',
    title: 'Sunday Groove',
    subtitle: 'Electric keys, walking bass & drum kit · 10s WAV',
    durationSeconds: 10,
  },
];

const ETUDE_CHORDS = [
  { time: 0.0, bass: 45, triad: [57, 60, 64] },
  { time: 2.0, bass: 41, triad: [53, 57, 60] },
  { time: 4.0, bass: 48, triad: [60, 64, 67] },
  { time: 6.0, bass: 43, triad: [55, 59, 62] },
  { time: 8.0, bass: 45, triad: [57, 60, 64] },
  { time: 10.0, bass: 43, triad: [55, 59, 62] },
];

const ETUDE_MELODY: Array<[number, number, number]> = [
  [76, 0.5, 0.45],
  [79, 1.0, 0.45],
  [76, 1.5, 0.45],
  [77, 2.5, 0.45],
  [76, 3.0, 0.45],
  [72, 3.5, 0.45],
  [74, 4.5, 0.45],
  [72, 5.0, 0.45],
  [69, 5.5, 0.45],
  [71, 6.5, 0.9],
  [67, 7.5, 0.45],
  [72, 8.5, 0.45],
  [76, 9.0, 0.45],
  [79, 9.5, 0.45],
  [74, 10.5, 1.2],
];

function buildEtudeDrums(): MidiNote[] {
  // 120 BPM -> 0.5s per beat, 0.25s per 8th note, 24 beats across 12s (6 bars of 4/4)
  const notes: MidiNote[] = [];
  let idx = 0;
  for (let beat = 0; beat < 24; beat++) {
    const t = beat * 0.5;
    const beatInBar = beat % 4;
    const bar = Math.floor(beat / 4);

    // Crash cymbal on bar 1 & bar 5 downbeat
    if ((bar === 0 || bar === 4) && beatInBar === 0) {
      notes.push({ id: `etude-d-${idx++}`, pitch: 49, start: t, duration: 0.45, velocity: 95 });
    }

    // Kick on beat 1, and syncopated "& of 2" + beat 3
    if (beatInBar === 0 || beatInBar === 2) {
      notes.push({ id: `etude-d-${idx++}`, pitch: 36, start: t, duration: 0.2, velocity: 106 });
    }
    if (beatInBar === 1) {
      notes.push({ id: `etude-d-${idx++}`, pitch: 36, start: t + 0.25, duration: 0.18, velocity: 84 });
    }

    // Snare backbeat on 2 & 4
    if (beatInBar === 1 || beatInBar === 3) {
      notes.push({ id: `etude-d-${idx++}`, pitch: 38, start: t, duration: 0.16, velocity: 98 });
    }

    // 8th-note Hi-Hats (open hat on "& of 4" every 2nd bar)
    notes.push({ id: `etude-d-${idx++}`, pitch: 42, start: t, duration: 0.1, velocity: 76 });
    const isOpenHat = bar % 2 === 1 && beatInBar === 3;
    notes.push({
      id: `etude-d-${idx++}`,
      pitch: isOpenHat ? 46 : 42,
      start: t + 0.25,
      duration: isOpenHat ? 0.22 : 0.1,
      velocity: isOpenHat ? 88 : 68,
    });

    // Subtle tom fill at the end of bar 4 (beat 15)
    if (beat === 15) {
      notes.push({ id: `etude-d-${idx++}`, pitch: 47, start: t + 0.25, duration: 0.15, velocity: 90 });
    }
  }
  return notes;
}

const GROOVE_BASS_PITCHES = [36, 40, 43, 45, 41, 45, 48, 43];

export function buildDemoPreviewProject(presetId: string): TranscriptionProject {
  const isEtude = presetId === 'autumn-etude';

  if (isEtude) {
    const pianoNotes = ETUDE_CHORDS.flatMap((c, ci) =>
      c.triad.map((pitch, pi) => ({
        id: `etude-p-${ci}-${pi}`,
        pitch,
        start: Number((c.time + pi * 0.04).toFixed(3)),
        duration: 1.7,
        velocity: 88,
      }))
    );

    const bassNotes = ETUDE_CHORDS.map((c, ci) => ({
      id: `etude-b-${ci}`,
      pitch: c.bass,
      start: c.time,
      duration: 1.85,
      velocity: 96,
    }));

    const melodyNotes = ETUDE_MELODY.map(([pitch, start, duration], mi) => ({
      id: `etude-m-${mi}`,
      pitch,
      start,
      duration,
      velocity: 102,
    }));

    const drumNotes = buildEtudeDrums();

    return {
      id: 'preview-autumn-etude',
      title: 'Midnight Etude',
      fileName: 'Midnight_Etude.wav',
      fileSizeBytes: 529244,
      durationSeconds: 12,
      tempoBpm: 120,
      detectedAudioBpm: 120,
      timeSignature: { numerator: 4, denominator: 4 },
      keySignature: 'A Minor',
      summary:
        'Four detected instruments: acoustic piano harmony, upright bass, lead flute melody, and acoustic drum kit pattern.',
      createdAt: '2026-12-06T10:00:00.000Z',
      tracks: [
        {
          id: 'preview-track-piano',
          name: 'Acoustic Grand Piano',
          instrumentFamily: 'piano',
          midiProgram: 0,
          midiChannel: 0,
          clef: 'treble',
          color: '#4F46E5',
          notes: pianoNotes,
          solo: false,
          muted: false,
          volume: 0.85,
        },
        {
          id: 'preview-track-bass',
          name: 'Acoustic Bass',
          instrumentFamily: 'bass',
          midiProgram: 32,
          midiChannel: 1,
          clef: 'bass',
          color: '#0D9488',
          notes: bassNotes,
          solo: false,
          muted: false,
          volume: 0.9,
        },
        {
          id: 'preview-track-melody',
          name: 'Lead Flute Melody',
          instrumentFamily: 'woodwind',
          midiProgram: 73,
          midiChannel: 2,
          clef: 'treble',
          color: '#D97706',
          notes: melodyNotes,
          solo: false,
          muted: false,
          volume: 0.9,
        },
        {
          id: 'preview-track-etude-drums',
          name: 'Drum Kit',
          instrumentFamily: 'drums',
          midiProgram: 0,
          midiChannel: 9,
          clef: 'percussion',
          color: '#E11D48',
          notes: drumNotes,
          solo: false,
          muted: false,
          volume: 0.82,
        },
      ],
    };
  }

  // Sunday Groove 120 BPM, 10s
  const epNotes: MidiNote[] = [];
  const bassNotes: MidiNote[] = [];
  const drumNotes: MidiNote[] = [];

  for (let beat = 0; beat < 20; beat++) {
    const t = beat * 0.5;
    const beatInBar = beat % 4;
    bassNotes.push({
      id: `groove-b-${beat}`,
      pitch: GROOVE_BASS_PITCHES[beat % GROOVE_BASS_PITCHES.length],
      start: t,
      duration: 0.42,
      velocity: 95,
    });

    if (beatInBar === 0) {
      drumNotes.push({ id: `groove-d-crash-${beat}`, pitch: 49, start: t, duration: 0.4, velocity: 85 });
    }

    if (beat % 2 === 0) {
      drumNotes.push({ id: `groove-d-kick-${beat}`, pitch: 36, start: t, duration: 0.2, velocity: 110 });
    } else {
      drumNotes.push({ id: `groove-d-snare-${beat}`, pitch: 38, start: t, duration: 0.15, velocity: 100 });
      drumNotes.push({ id: `groove-d-kick-sync-${beat}`, pitch: 36, start: t + 0.25, duration: 0.16, velocity: 84 });
    }

    drumNotes.push({ id: `groove-d-hat-a-${beat}`, pitch: 42, start: t, duration: 0.1, velocity: 78 });
    drumNotes.push({
      id: `groove-d-hat-b-${beat}`,
      pitch: beatInBar === 3 ? 46 : 42,
      start: t + 0.25,
      duration: beatInBar === 3 ? 0.22 : 0.1,
      velocity: 74,
    });

    if (beat % 4 === 0) {
      [60, 64, 67, 71].forEach((p, i) => {
        epNotes.push({
          id: `groove-ep-${beat}-${i}`,
          pitch: p,
          start: t,
          duration: 1.6,
          velocity: 84,
        });
      });
    } else if (beat % 4 === 2) {
      [57, 60, 64, 67].forEach((p, i) => {
        epNotes.push({
          id: `groove-ep-${beat}-${i}`,
          pitch: p,
          start: t,
          duration: 0.85,
          velocity: 82,
        });
      });
    }
  }

  return {
    id: 'preview-sunday-groove',
    title: 'Sunday Groove',
    fileName: 'Sunday_Groove.wav',
    fileSizeBytes: 441044,
    durationSeconds: 10,
    tempoBpm: 120,
    detectedAudioBpm: 120,
    timeSignature: { numerator: 4, denominator: 4 },
    keySignature: 'C Major',
    summary: 'Three detected parts: electric piano seventh chords, walking bassline, and kick-snare drum kit.',
    createdAt: '2026-12-06T10:00:00.000Z',
    tracks: [
      {
        id: 'preview-track-ep',
        name: 'Electric Piano',
        instrumentFamily: 'piano',
        midiProgram: 4,
        midiChannel: 0,
        clef: 'treble',
        color: '#4F46E5',
        notes: epNotes,
        solo: false,
        muted: false,
        volume: 0.85,
      },
      {
        id: 'preview-track-groove-bass',
        name: 'Electric Bass',
        instrumentFamily: 'bass',
        midiProgram: 33,
        midiChannel: 1,
        clef: 'bass',
        color: '#0D9488',
        notes: bassNotes,
        solo: false,
        muted: false,
        volume: 0.9,
      },
      {
        id: 'preview-track-drums',
        name: 'Drum Kit',
        instrumentFamily: 'drums',
        midiProgram: 0,
        midiChannel: 9,
        clef: 'percussion',
        color: '#E11D48',
        notes: drumNotes,
        solo: false,
        muted: false,
        volume: 0.85,
      },
    ],
  };
}

function encodeWavFromBuffer(buffer: AudioBuffer): ArrayBuffer {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length * numChannels * 2;
  const arrayBuffer = new ArrayBuffer(44 + length);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, length, true);

  let offset = 44;
  const channels = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return arrayBuffer;
}

export async function renderDemoAudioBuffer(presetId: string): Promise<AudioBuffer> {
  const sampleRate = 22050;
  const isEtude = presetId === 'autumn-etude';
  const duration = isEtude ? 12 : 10;
  const offline = new OfflineAudioContext(1, sampleRate * duration, sampleRate);

  const noiseBuf = offline.createBuffer(1, sampleRate * 0.4, sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  const scheduleTone = (
    pitch: number,
    start: number,
    dur: number,
    type: OscillatorType,
    gainVal: number,
    cutoff = 2400
  ) => {
    const osc = offline.createOscillator();
    const filter = offline.createBiquadFilter();
    const gain = offline.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(midiPitchToFreq(pitch), start);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(gainVal, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(offline.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  };

  const scheduleDrum = (pitch: number, start: number) => {
    if (pitch === 36) {
      const osc = offline.createOscillator();
      const g = offline.createGain();
      osc.frequency.setValueAtTime(135, start);
      osc.frequency.exponentialRampToValueAtTime(44, start + 0.12);
      g.gain.setValueAtTime(0.32, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
      osc.connect(g);
      g.connect(offline.destination);
      osc.start(start);
      osc.stop(start + 0.22);
    } else if (pitch === 38) {
      const src = offline.createBufferSource();
      src.buffer = noiseBuf;
      const hp = offline.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1200;
      const g = offline.createGain();
      g.gain.setValueAtTime(0.2, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
      src.connect(hp);
      hp.connect(g);
      g.connect(offline.destination);
      src.start(start);
      src.stop(start + 0.15);
    } else if (pitch === 42 || pitch === 46 || pitch === 49) {
      const src = offline.createBufferSource();
      src.buffer = noiseBuf;
      const hp = offline.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = pitch === 49 ? 4500 : 6500;
      const g = offline.createGain();
      const decay = pitch === 49 ? 0.36 : pitch === 46 ? 0.2 : 0.05;
      g.gain.setValueAtTime(0.11, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + decay);
      src.connect(hp);
      hp.connect(g);
      g.connect(offline.destination);
      src.start(start);
      src.stop(start + decay + 0.02);
    }
  };

  if (isEtude) {
    for (const c of ETUDE_CHORDS) {
      scheduleTone(c.bass, c.time, 1.85, 'sawtooth', 0.2, 420);
      c.triad.forEach((p, idx) => scheduleTone(p, c.time + idx * 0.04, 1.7, 'triangle', 0.13, 2200));
    }
    for (const [p, t, d] of ETUDE_MELODY) {
      scheduleTone(p, t, d, 'sine', 0.2, 3200);
    }
    for (const dNote of buildEtudeDrums()) {
      scheduleDrum(dNote.pitch, dNote.start);
    }
  } else {
    for (let beat = 0; beat < 20; beat++) {
      const t = beat * 0.5;
      scheduleDrum(beat % 2 === 0 ? 36 : 38, t);
      scheduleDrum(42, t);
      scheduleDrum(beat % 4 === 3 ? 46 : 42, t + 0.25);
      scheduleTone(GROOVE_BASS_PITCHES[beat % GROOVE_BASS_PITCHES.length], t, 0.42, 'sawtooth', 0.2, 460);
      if (beat % 4 === 0) {
        [60, 64, 67, 71].forEach((p) => scheduleTone(p, t, 1.6, 'triangle', 0.12, 2000));
      } else if (beat % 4 === 2) {
        [57, 60, 64, 67].forEach((p) => scheduleTone(p, t, 0.85, 'triangle', 0.12, 2000));
      }
    }
  }

  return offline.startRendering();
}

export async function synthesizeDemoWavFile(presetId: string): Promise<File> {
  const rendered = await renderDemoAudioBuffer(presetId);
  const wavBuffer = encodeWavFromBuffer(rendered);
  const fileName = presetId === 'autumn-etude' ? 'Midnight_Etude.wav' : 'Sunday_Groove.wav';
  return new File([wavBuffer], fileName, { type: 'audio/wav' });
}
