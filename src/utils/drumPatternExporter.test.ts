import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoPreviewProject } from './demoAudioGenerator';
import {
  ALL_DRUM_VOICES,
  buildDrumPatternCsv,
  buildDrumStepPattern,
  buildDrumTabText,
  buildSplitDrumMidiBytes,
  classifyDrumPitch,
  findDrumTrack,
  generateDrumExportPayload,
  getDetectedDrumVoices,
  prepareDrumPattern,
} from './drumPatternExporter';

test('classifyDrumPitch maps GM percussion pitches accurately', () => {
  assert.equal(classifyDrumPitch(36), 'kick');
  assert.equal(classifyDrumPitch(35), 'kick');
  assert.equal(classifyDrumPitch(38), 'snare');
  assert.equal(classifyDrumPitch(40), 'snare');
  assert.equal(classifyDrumPitch(42), 'closed-hh');
  assert.equal(classifyDrumPitch(44), 'closed-hh');
  assert.equal(classifyDrumPitch(46), 'open-hh');
  assert.equal(classifyDrumPitch(49), 'crash');
  assert.equal(classifyDrumPitch(47), 'toms');
});

test('getDetectedDrumVoices lists active drum voices in canonical order', () => {
  const project = buildDemoPreviewProject('autumn-etude');
  const drumTrack = findDrumTrack(project);
  assert.ok(drumTrack, 'Expected demo project to contain a drum track');

  const voices = getDetectedDrumVoices(drumTrack);
  const ids = voices.map((v) => v.id);
  assert.deepEqual(ids, ['crash', 'open-hh', 'closed-hh', 'snare', 'toms', 'kick']);
  assert.ok(voices.every((v) => v.count > 0));
});

test('prepareDrumPattern slices bar ranges, filters voices, and quantizes to 16th grid', () => {
  const project = buildDemoPreviewProject('sunday-groove'); // 10s @ 120 BPM = 5 bars
  const drumTrack = findDrumTrack(project)!;

  // Add a slightly off-grid kick hit at 0.13s (nearest 16th @ 120BPM = 0.125s)
  const perturbedTrack = {
    ...drumTrack,
    notes: [
      ...drumTrack.notes,
      { id: 'offgrid', pitch: 36, start: 0.13, duration: 0.15, velocity: 100 },
    ],
  };

  const prepared = prepareDrumPattern(project, perturbedTrack, {
    format: 'midi-single',
    range: '2-bars',
    quantizeTo16th: true,
    exportBpm: 120,
    includedVoices: ['kick', 'snare'],
  });

  assert.equal(prepared.totalBars, 5);
  assert.equal(prepared.exportedBars, 2);
  assert.equal(prepared.preparedProject.durationSeconds, 4);

  // Should contain only kick and snare inside first 2 bars (0 <= t < 4.0)
  for (const note of prepared.preparedTrack.notes) {
    const voice = classifyDrumPitch(note.pitch);
    assert.ok(voice === 'kick' || voice === 'snare');
    assert.ok(note.start >= 0 && note.start < 4);
  }

  // Off-grid note at 0.13s quantized to 0.125s
  const quantizedHit = prepared.preparedTrack.notes.find((n) => n.id === 'offgrid');
  assert.ok(quantizedHit);
  assert.equal(quantizedHit.start, 0.125);
});

test('prepareDrumPattern scales timestamps when exporting at a custom BPM', () => {
  const project = buildDemoPreviewProject('sunday-groove'); // 120 BPM
  const drumTrack = findDrumTrack(project)!;

  const prepared = prepareDrumPattern(project, drumTrack, {
    format: 'midi-single',
    range: '1-bar',
    quantizeTo16th: false,
    exportBpm: 60, // half speed -> 1 bar becomes 4.0s instead of 2.0s
    includedVoices: ALL_DRUM_VOICES,
  });

  assert.equal(prepared.exportedBars, 1);
  assert.equal(prepared.preparedProject.tempoBpm, 60);
  assert.equal(prepared.preparedProject.durationSeconds, 4);
  const snareHit = prepared.preparedTrack.notes.find((n) => n.pitch === 38);
  assert.ok(snareHit);
  // Beat 2 was at 0.5s in 120 BPM -> 1.0s in 60 BPM
  assert.equal(snareHit.start, 1);
});

test('buildSplitDrumMidiBytes produces valid SMF Type 1 MIDI with one MTrk per active voice', () => {
  const project = buildDemoPreviewProject('sunday-groove');
  const drumTrack = findDrumTrack(project)!;
  const prepared = prepareDrumPattern(project, drumTrack, {
    format: 'midi-split',
    range: '2-bars',
    quantizeTo16th: true,
    exportBpm: 120,
    includedVoices: ['kick', 'snare', 'closed-hh'],
  });

  const bytes = buildSplitDrumMidiBytes(prepared.preparedProject, prepared.preparedTrack);
  // Check "MThd" header
  assert.equal(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), 'MThd');
  // SMF Format 1 (bytes 8..9 = 0, 1)
  assert.equal((bytes[8] << 8) | bytes[9], 1);
  // Track count = 1 conductor + 3 active drum stems = 4
  assert.equal((bytes[10] << 8) | bytes[11], 4);
});

test('generateDrumExportPayload produces tab, step JSON, CSV, and MusicXML outputs', () => {
  const project = buildDemoPreviewProject('autumn-etude');
  const drumTrack = findDrumTrack(project)!;

  const prepared = prepareDrumPattern(project, drumTrack, {
    format: 'drum-tab',
    range: '2-bars',
    quantizeTo16th: true,
    exportBpm: 120,
    includedVoices: ['kick', 'snare', 'closed-hh'],
  });

  const tab = buildDrumTabText(prepared);
  assert.match(tab, /Midnight Etude — Drum Pattern/);
  assert.match(tab, /BD \|/);
  assert.match(tab, /SD \|/);
  assert.match(tab, /HH \|/);

  const stepJson = buildDrumStepPattern(prepared);
  assert.equal(stepJson.bars, 2);
  assert.equal(stepJson.stepsPerBar, 16);
  assert.equal(stepJson.pattern.length, 2);
  assert.equal(stepJson.pattern[0].lanes.kick.length, 16);

  const csv = buildDrumPatternCsv(prepared);
  const csvLines = csv.split('\n');
  assert.equal(csvLines[0], 'bar,beat,step_16th,time_seconds,voice,midi_pitch,velocity');
  assert.ok(csvLines.length > 5);

  const xmlPayload = generateDrumExportPayload(project, drumTrack, {
    format: 'musicxml',
    range: '2-bars',
    quantizeTo16th: true,
    exportBpm: 120,
    includedVoices: ['kick', 'snare'],
  });
  assert.equal(xmlPayload.fileName, 'midnight-etude-drums-2-bars.musicxml');
  assert.equal(typeof xmlPayload.content, 'string');
  assert.match(String(xmlPayload.content), /<score-partwise/);
});
