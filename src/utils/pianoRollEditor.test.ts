import test from 'node:test';
import assert from 'node:assert/strict';
import type { MidiNote, MidiTrack } from '../types/midi';
import {
  addNoteToTrack,
  applyInstrumentPatchToTrack,
  cloneTracksSnapshot,
  createEditHistory,
  deleteNotesFromTrack,
  getSnapStepSeconds,
  pushHistory,
  quantizeTrackNotes,
  redoHistory,
  snapTimeSeconds,
  transposeTrackNotes,
  undoHistory,
  updateNoteInTrack,
} from './pianoRollEditor';

const sampleNotes: MidiNote[] = [
  { id: 'n1', pitch: 60, start: 0.13, duration: 0.42, velocity: 90 },
  { id: 'n2', pitch: 64, start: 0.52, duration: 0.3, velocity: 100 },
];

test('getSnapStepSeconds and snapTimeSeconds compute accurate beat-grid intervals', () => {
  assert.equal(getSnapStepSeconds(120, 'off'), 0);
  assert.equal(getSnapStepSeconds(120, '1/4'), 0.5);
  assert.equal(getSnapStepSeconds(120, '1/8'), 0.25);
  assert.equal(getSnapStepSeconds(120, '1/16'), 0.125);
  assert.equal(getSnapStepSeconds(120, '1/32'), 0.0625);

  assert.equal(snapTimeSeconds(0.13, 120, '1/16'), 0.125);
  assert.equal(snapTimeSeconds(0.13, 120, '1/8'), 0.25);
  assert.equal(snapTimeSeconds(-0.4, 120, '1/16'), 0);
  assert.equal(snapTimeSeconds(0.13, 120, 'off'), 0.13);
});

test('addNoteToTrack, updateNoteInTrack, and deleteNotesFromTrack clamp and sort immutably', () => {
  const { notes: added, note } = addNoteToTrack(sampleNotes, {
    pitch: 200,
    start: 0.05,
    duration: 0.01,
    velocity: 180,
    id: 'n3',
  });
  assert.equal(note.pitch, 108);
  assert.equal(note.duration, 0.04);
  assert.equal(note.velocity, 127);
  assert.equal(added.length, 3);
  assert.equal(added[0].id, 'n3');
  assert.equal(sampleNotes.length, 2);

  const updated = updateNoteInTrack(added, 'n1', { pitch: 10, start: -1, velocity: 0 });
  const n1 = updated.find((n) => n.id === 'n1');
  assert.ok(n1);
  assert.equal(n1.pitch, 21);
  assert.equal(n1.start, 0);
  assert.equal(n1.velocity, 1);

  const deleted = deleteNotesFromTrack(updated, ['n1', 'n3']);
  assert.deepEqual(
    deleted.map((n) => n.id),
    ['n2']
  );
});

test('quantizeTrackNotes snaps all notes or only selected notes to grid', () => {
  const all = quantizeTrackNotes(sampleNotes, 120, '1/8');
  assert.equal(all[0].start, 0.25);
  assert.equal(all[1].start, 0.5);

  const onlyFirst = quantizeTrackNotes(sampleNotes, 120, '1/16', {
    selectedIds: new Set(['n1']),
  });
  assert.equal(onlyFirst[0].start, 0.125);
  assert.equal(onlyFirst[1].start, 0.52);

  const withDur = quantizeTrackNotes(sampleNotes, 120, '1/8', { quantizeDuration: true });
  assert.equal(withDur[0].duration, 0.5);
});

test('transposeTrackNotes shifts pitch within valid MIDI range', () => {
  const up = transposeTrackNotes(sampleNotes, 12);
  assert.equal(up[0].pitch, 72);
  assert.equal(up[1].pitch, 76);

  const clamped = transposeTrackNotes([{ id: 'hi', pitch: 105, start: 0, duration: 0.5, velocity: 90 }], 12);
  assert.equal(clamped[0].pitch, 108);
});

test('applyInstrumentPatchToTrack updates family, midiProgram, and clef', () => {
  const track: MidiTrack = {
    id: 't1',
    name: 'Part 1',
    instrumentFamily: 'piano',
    midiProgram: 0,
    midiChannel: 0,
    clef: 'grand',
    color: '#6366F1',
    notes: sampleNotes,
    solo: false,
    muted: false,
    volume: 0.85,
  };
  const patched = applyInstrumentPatchToTrack(track, 'gm-33');
  assert.equal(patched.instrumentFamily, 'bass');
  assert.equal(patched.midiProgram, 33);
  assert.equal(patched.clef, 'bass');
  assert.equal(patched.notes.length, 2);
});

test('edit history supports push, undo, redo, and branching reset', () => {
  let history = createEditHistory<number>();
  history = pushHistory(history, 1);
  history = pushHistory(history, 2);

  const u1 = undoHistory(history, 3);
  assert.ok(u1);
  assert.equal(u1.snapshot, 2);

  const u2 = undoHistory(u1.history, u1.snapshot);
  assert.ok(u2);
  assert.equal(u2.snapshot, 1);
  assert.equal(undoHistory(u2.history, u2.snapshot), null);

  const r1 = redoHistory(u2.history, u2.snapshot);
  assert.ok(r1);
  assert.equal(r1.snapshot, 2);

  const branched = pushHistory(r1.history, 20);
  assert.equal(redoHistory(branched, 30), null);
});

test('cloneTracksSnapshot creates independent deep copies of notes', () => {
  const original: MidiTrack[] = [
    {
      id: 't1',
      name: 'Piano',
      instrumentFamily: 'piano',
      midiProgram: 0,
      midiChannel: 0,
      clef: 'grand',
      color: '#6366F1',
      notes: [{ id: 'n1', pitch: 60, start: 0, duration: 1, velocity: 90 }],
      solo: false,
      muted: false,
      volume: 0.9,
    },
  ];
  const copy = cloneTracksSnapshot(original);
  copy[0].notes[0].pitch = 72;
  assert.equal(original[0].notes[0].pitch, 60);
});
