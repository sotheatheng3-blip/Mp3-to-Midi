import type { MidiNote, MidiTrack, TranscriptionProject } from '../types/midi';
import { buildMidiBytes } from './midiExporter';
import { buildMusicXml } from './musicXmlExporter';

export type DrumVoiceId = 'kick' | 'snare' | 'closed-hh' | 'open-hh' | 'crash' | 'toms';

export type DrumExportFormat =
  | 'midi-single'
  | 'midi-split'
  | 'drum-tab'
  | 'step-json'
  | 'csv'
  | 'musicxml';

export type DrumPatternRange = 'full' | '4-bars' | '2-bars' | '1-bar';

export interface DrumExportOptions {
  format: DrumExportFormat;
  range: DrumPatternRange;
  quantizeTo16th: boolean;
  exportBpm: number;
  includedVoices: DrumVoiceId[];
}

export interface DrumVoiceMeta {
  id: DrumVoiceId;
  label: string;
  trackName: string;
  shortCode: string;
  count: number;
}

export interface DrumStepPatternData {
  title: string;
  tempoBpm: number;
  timeSignature: string;
  bars: number;
  stepsPerBar: number;
  voices: Array<{ id: DrumVoiceId; label: string; shortCode: string }>;
  pattern: Array<{
    bar: number;
    lanes: Record<string, number[]>;
  }>;
  events: Array<{
    bar: number;
    beat: number;
    step16th: number;
    timeSeconds: number;
    voice: DrumVoiceId;
    voiceLabel: string;
    pitch: number;
    velocity: number;
  }>;
}

export interface PreparedDrumPattern {
  preparedProject: TranscriptionProject;
  preparedTrack: MidiTrack;
  totalBars: number;
  exportedBars: number;
  stepsPerBar: number;
  stepDurationSec: number;
  hitCount: number;
}

export interface DrumExportPayload {
  fileName: string;
  mimeType: string;
  content: Uint8Array | string;
  previewText: string;
  hitCount: number;
  exportedBars: number;
  totalBars: number;
}

const VOICE_ORDER: Array<{
  id: DrumVoiceId;
  label: string;
  trackName: string;
  shortCode: string;
}> = [
  { id: 'crash', label: 'Crash / Cymbal', trackName: 'Crash & Cymbals', shortCode: 'CC' },
  { id: 'open-hh', label: 'Open Hi-Hat', trackName: 'Open Hi-Hat', shortCode: 'OH' },
  { id: 'closed-hh', label: 'Closed Hi-Hat', trackName: 'Closed Hi-Hat', shortCode: 'HH' },
  { id: 'snare', label: 'Snare', trackName: 'Snare Drum', shortCode: 'SD' },
  { id: 'toms', label: 'Toms / Perc', trackName: 'Toms & Percussion', shortCode: 'TM' },
  { id: 'kick', label: 'Kick', trackName: 'Kick Drum', shortCode: 'BD' },
];

export const ALL_DRUM_VOICES: DrumVoiceId[] = VOICE_ORDER.map((v) => v.id);

export function classifyDrumPitch(pitch: number): DrumVoiceId {
  const p = Math.round(pitch);
  if (p === 35 || p === 36) return 'kick';
  if (p === 37 || p === 38 || p === 39 || p === 40) return 'snare';
  if (p === 42 || p === 44) return 'closed-hh';
  if (p === 46) return 'open-hh';
  if (p >= 49 && p <= 59) return 'crash';
  return 'toms';
}

export function findDrumTrack(project: TranscriptionProject | null | undefined): MidiTrack | null {
  if (!project) return null;
  return (
    project.tracks.find(
      (t) =>
        t.instrumentFamily === 'drums' ||
        t.midiChannel === 9 ||
        t.clef === 'percussion'
    ) || null
  );
}

export function getDetectedDrumVoices(drumTrack: MidiTrack): DrumVoiceMeta[] {
  const counts = new Map<DrumVoiceId, number>();
  for (const note of drumTrack.notes) {
    const voice = classifyDrumPitch(note.pitch);
    counts.set(voice, (counts.get(voice) || 0) + 1);
  }
  return VOICE_ORDER.filter((meta) => (counts.get(meta.id) || 0) > 0).map((meta) => ({
    ...meta,
    count: counts.get(meta.id) || 0,
  }));
}

export function getTotalDrumBars(project: TranscriptionProject): number {
  const sourceBpm = Math.max(40, Math.min(240, project.detectedAudioBpm || project.tempoBpm || 120));
  const num = project.timeSignature?.numerator || 4;
  const den = project.timeSignature?.denominator || 4;
  const beatSec = (60 / sourceBpm) * (4 / den);
  const barSec = num * beatSec;
  return Math.max(1, Math.ceil((project.durationSeconds - 0.05) / barSec));
}

function toSafeSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'drum-pattern'
  );
}

export function prepareDrumPattern(
  project: TranscriptionProject,
  drumTrack: MidiTrack,
  options: DrumExportOptions
): PreparedDrumPattern {
  const sourceBpm = Math.max(40, Math.min(240, project.detectedAudioBpm || project.tempoBpm || 120));
  const exportBpm = Math.max(40, Math.min(240, Math.round(options.exportBpm || sourceBpm)));
  const num = project.timeSignature?.numerator || 4;
  const den = project.timeSignature?.denominator || 4;

  const sourceBeatSec = (60 / sourceBpm) * (4 / den);
  const sourceBarSec = num * sourceBeatSec;
  const totalBars = getTotalDrumBars(project);

  const requestedBars =
    options.range === '1-bar'
      ? 1
      : options.range === '2-bars'
        ? 2
        : options.range === '4-bars'
          ? 4
          : totalBars;
  const exportedBars = Math.max(1, Math.min(totalBars, requestedBars));
  const sourceCutoffSec = exportedBars * sourceBarSec;

  const exportBeatSec = (60 / exportBpm) * (4 / den);
  const exportBarSec = num * exportBeatSec;
  const stepsPerBar = Math.max(4, Math.round(num * (4 / den) * 4));
  const stepDurationSec = exportBarSec / stepsPerBar;
  const tempoScale = sourceBpm / exportBpm;
  const totalExportSec = exportedBars * exportBarSec;

  const voiceSet = new Set<DrumVoiceId>(options.includedVoices);

  const filteredNotes: MidiNote[] = [];
  for (const note of drumTrack.notes) {
    if (note.start < 0 || note.start >= sourceCutoffSec - 0.015) continue;
    const voice = classifyDrumPitch(note.pitch);
    if (!voiceSet.has(voice)) continue;

    let scaledStart = note.start * tempoScale;
    const scaledDuration = Math.max(0.05, note.duration * tempoScale);

    if (options.quantizeTo16th) {
      const stepIdx = Math.round(scaledStart / stepDurationSec);
      const maxStepIdx = exportedBars * stepsPerBar - 1;
      scaledStart = Math.max(0, Math.min(maxStepIdx, stepIdx)) * stepDurationSec;
    }

    filteredNotes.push({
      ...note,
      start: Number(scaledStart.toFixed(4)),
      duration: Number(Math.min(scaledDuration, Math.max(0.05, totalExportSec - scaledStart)).toFixed(4)),
    });
  }

  filteredNotes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);

  const preparedTrack: MidiTrack = {
    ...drumTrack,
    midiChannel: 9,
    clef: 'percussion',
    notes: filteredNotes,
  };

  const preparedProject: TranscriptionProject = {
    ...project,
    tempoBpm: exportBpm,
    detectedAudioBpm: exportBpm,
    durationSeconds: Number(totalExportSec.toFixed(3)),
    tracks: [preparedTrack],
  };

  return {
    preparedProject,
    preparedTrack,
    totalBars,
    exportedBars,
    stepsPerBar,
    stepDurationSec,
    hitCount: filteredNotes.length,
  };
}

export function buildSplitDrumMidiBytes(
  preparedProject: TranscriptionProject,
  preparedTrack: MidiTrack
): Uint8Array {
  const splitTracks: MidiTrack[] = [];
  for (const meta of VOICE_ORDER) {
    const notes = preparedTrack.notes.filter((n) => classifyDrumPitch(n.pitch) === meta.id);
    if (notes.length === 0) continue;
    splitTracks.push({
      ...preparedTrack,
      id: `${preparedTrack.id}-${meta.id}`,
      name: meta.trackName,
      midiChannel: 9,
      midiProgram: 0,
      notes,
    });
  }

  const splitProject: TranscriptionProject = {
    ...preparedProject,
    tracks: splitTracks.length > 0 ? splitTracks : [preparedTrack],
  };
  return buildMidiBytes(splitProject);
}

export function buildDrumStepPattern(prepared: PreparedDrumPattern): DrumStepPatternData {
  const { preparedProject, preparedTrack, exportedBars, stepsPerBar, stepDurationSec } = prepared;
  const num = preparedProject.timeSignature?.numerator || 4;
  const den = preparedProject.timeSignature?.denominator || 4;
  const activeVoices = getDetectedDrumVoices(preparedTrack);

  const pattern: DrumStepPatternData['pattern'] = [];
  for (let b = 0; b < exportedBars; b++) {
    const lanes: Record<string, number[]> = {};
    for (const v of activeVoices) {
      lanes[v.id] = Array.from({ length: stepsPerBar }, () => 0);
    }
    pattern.push({ bar: b + 1, lanes });
  }

  const events: DrumStepPatternData['events'] = [];

  for (const note of preparedTrack.notes) {
    const voice = classifyDrumPitch(note.pitch);
    const meta = VOICE_ORDER.find((m) => m.id === voice);
    const globalStep = Math.max(
      0,
      Math.min(exportedBars * stepsPerBar - 1, Math.round(note.start / stepDurationSec))
    );
    const barIndex = Math.floor(globalStep / stepsPerBar);
    const stepInBar = globalStep % stepsPerBar;
    const stepsPerBeat = Math.max(1, Math.round(stepsPerBar / num));
    const beatInBar = Math.floor(stepInBar / stepsPerBeat) + 1;

    if (pattern[barIndex]?.lanes[voice]) {
      pattern[barIndex].lanes[voice][stepInBar] = Math.max(
        pattern[barIndex].lanes[voice][stepInBar],
        note.velocity
      );
    }

    events.push({
      bar: barIndex + 1,
      beat: beatInBar,
      step16th: stepInBar + 1,
      timeSeconds: Number(note.start.toFixed(3)),
      voice,
      voiceLabel: meta?.label || 'Drum',
      pitch: note.pitch,
      velocity: note.velocity,
    });
  }

  return {
    title: preparedProject.title,
    tempoBpm: preparedProject.tempoBpm,
    timeSignature: `${num}/${den}`,
    bars: exportedBars,
    stepsPerBar,
    voices: activeVoices.map((v) => ({ id: v.id, label: v.label, shortCode: v.shortCode })),
    pattern,
    events,
  };
}

export function buildDrumTabText(prepared: PreparedDrumPattern): string {
  const stepData = buildDrumStepPattern(prepared);
  const stepsPerBeat = Math.max(1, Math.round(stepData.stepsPerBar / (prepared.preparedProject.timeSignature?.numerator || 4)));

  const lines: string[] = [
    `${stepData.title} — Drum Pattern`,
    `Tempo: ${stepData.tempoBpm} BPM · Time: ${stepData.timeSignature} · Bars: ${stepData.bars} · Hits: ${stepData.events.length}`,
    '',
  ];

  if (stepData.voices.length === 0) {
    lines.push('(No drum hits matched the current voice selection.)');
    return lines.join('\n');
  }

  for (const barEntry of stepData.pattern) {
    // Beat count header
    let countLine = '    ';
    for (let s = 0; s < stepData.stepsPerBar; s++) {
      if (s % stepsPerBeat === 0) {
        countLine += String(Math.floor(s / stepsPerBeat) + 1);
      } else {
        countLine += '.';
      }
    }
    lines.push(`Bar ${barEntry.bar}`);
    lines.push(countLine);

    for (const v of stepData.voices) {
      const steps = barEntry.lanes[v.id] || [];
      const rowChars = steps
        .map((vel) => {
          if (vel <= 0) return '-';
          if (v.id === 'crash' || v.id === 'closed-hh') return vel >= 100 ? 'X' : 'x';
          if (v.id === 'open-hh') return 'O';
          return vel >= 100 ? 'O' : 'o';
        })
        .join('');
      lines.push(`${v.shortCode} |${rowChars}|`);
    }
    lines.push('');
  }

  lines.push('Legend: CC=Crash/Cymbal, OH=Open Hi-Hat, HH=Closed Hi-Hat, SD=Snare, TM=Toms, BD=Kick (uppercase = accent)');
  return lines.join('\n');
}

export function buildDrumPatternCsv(prepared: PreparedDrumPattern): string {
  const stepData = buildDrumStepPattern(prepared);
  const rows = ['bar,beat,step_16th,time_seconds,voice,midi_pitch,velocity'];
  for (const ev of stepData.events) {
    rows.push(
      `${ev.bar},${ev.beat},${ev.step16th},${ev.timeSeconds.toFixed(3)},"${ev.voiceLabel}",${ev.pitch},${ev.velocity}`
    );
  }
  return rows.join('\n');
}

export function generateDrumExportPayload(
  project: TranscriptionProject,
  drumTrack: MidiTrack,
  options: DrumExportOptions
): DrumExportPayload {
  const prepared = prepareDrumPattern(project, drumTrack, options);
  const slug = toSafeSlug(project.title);
  const rangeSuffix = options.range === 'full' ? 'drums' : `drums-${options.range}`;
  const previewText = buildDrumTabText(prepared);

  if (options.format === 'midi-single') {
    const bytes = buildMidiBytes(prepared.preparedProject, prepared.preparedTrack);
    return {
      fileName: `${slug}-${rangeSuffix}.mid`,
      mimeType: 'audio/midi',
      content: bytes,
      previewText,
      hitCount: prepared.hitCount,
      exportedBars: prepared.exportedBars,
      totalBars: prepared.totalBars,
    };
  }

  if (options.format === 'midi-split') {
    const bytes = buildSplitDrumMidiBytes(prepared.preparedProject, prepared.preparedTrack);
    return {
      fileName: `${slug}-${rangeSuffix}-split-stems.mid`,
      mimeType: 'audio/midi',
      content: bytes,
      previewText,
      hitCount: prepared.hitCount,
      exportedBars: prepared.exportedBars,
      totalBars: prepared.totalBars,
    };
  }

  if (options.format === 'step-json') {
    const json = JSON.stringify(buildDrumStepPattern(prepared), null, 2);
    return {
      fileName: `${slug}-${rangeSuffix}-pattern.json`,
      mimeType: 'application/json',
      content: json,
      previewText,
      hitCount: prepared.hitCount,
      exportedBars: prepared.exportedBars,
      totalBars: prepared.totalBars,
    };
  }

  if (options.format === 'csv') {
    const csv = buildDrumPatternCsv(prepared);
    return {
      fileName: `${slug}-${rangeSuffix}-hits.csv`,
      mimeType: 'text/csv;charset=utf-8',
      content: csv,
      previewText,
      hitCount: prepared.hitCount,
      exportedBars: prepared.exportedBars,
      totalBars: prepared.totalBars,
    };
  }

  if (options.format === 'musicxml') {
    const xml = buildMusicXml(prepared.preparedProject, prepared.preparedTrack);
    return {
      fileName: `${slug}-${rangeSuffix}.musicxml`,
      mimeType: 'application/vnd.recordare.musicxml+xml',
      content: xml,
      previewText,
      hitCount: prepared.hitCount,
      exportedBars: prepared.exportedBars,
      totalBars: prepared.totalBars,
    };
  }

  return {
    fileName: `${slug}-${rangeSuffix}-tab.txt`,
    mimeType: 'text/plain;charset=utf-8',
    content: previewText,
    previewText,
    hitCount: prepared.hitCount,
    exportedBars: prepared.exportedBars,
    totalBars: prepared.totalBars,
  };
}

export function downloadDrumPattern(
  project: TranscriptionProject,
  drumTrack: MidiTrack,
  options: DrumExportOptions
): { fileName: string; hitCount: number; exportedBars: number } {
  const payload = generateDrumExportPayload(project, drumTrack, options);
  const blobPart: BlobPart =
    payload.content instanceof Uint8Array
      ? (payload.content.buffer as ArrayBuffer)
      : payload.content;
  const blob = new Blob([blobPart], { type: payload.mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = payload.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return {
    fileName: payload.fileName,
    hitCount: payload.hitCount,
    exportedBars: payload.exportedBars,
  };
}
