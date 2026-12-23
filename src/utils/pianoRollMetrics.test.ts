import test from 'node:test';
import assert from 'node:assert/strict';
import type { MidiTrack } from '../types/midi';
import {
  clampMixBalance,
  computeMidiDensityEnvelope,
  formatTrackMixSummary,
  getActiveNotesAtTime,
  getDrumLaneIndex,
  getMixBalanceLabel,
  getMixGainsFromSourceAndBalance,
} from './pianoRollMetrics';

function makeTrack(overrides: Partial<MidiTrack>): MidiTrack {
  return {
    id: overrides.id ?? 't1',
    name: overrides.name ?? 'Piano',
    instrumentFamily: overrides.instrumentFamily ?? 'piano',
    midiProgram: overrides.midiProgram ?? 0,
    midiChannel: overrides.midiChannel ?? 0,
    clef: overrides.clef ?? 'treble',
    color: overrides.color ?? '#6366F1',
    notes: overrides.notes ?? [],
    solo: overrides.solo ?? false,
    muted: overrides.muted ?? false,
    volume: overrides.volume ?? 0.85,
  };
}

test('getMixGainsFromSourceAndBalance produces equal-power crossfade gains', () => {
  assert.deepEqual(getMixGainsFromSourceAndBalance('audio', 0.5), { audio: 0.92, midi: 0 });
  assert.deepEqual(getMixGainsFromSourceAndBalance('midi', 0.5), { audio: 0, midi: 0.92 });

  const blendStart = getMixGainsFromSourceAndBalance('blend', 0);
  assert.equal(blendStart.audio, 0.92);
  assert.equal(blendStart.midi, 0);

  const blendMid = getMixGainsFromSourceAndBalance('blend', 0.5);
  assert.ok(Math.abs(blendMid.audio - blendMid.midi) < 0.001);
  assert.ok(blendMid.audio > 0.6 && blendMid.audio < 0.7);

  const blendEnd = getMixGainsFromSourceAndBalance('blend', 1);
  assert.equal(blendEnd.audio, 0);
  assert.equal(blendEnd.midi, 0.92);
});

test('clampMixBalance and getMixBalanceLabel handle edges cleanly', () => {
  assert.equal(clampMixBalance(-0.5), 0);
  assert.equal(clampMixBalance(1.8), 1);
  assert.equal(clampMixBalance(Number.NaN), 0.5);

  assert.equal(getMixBalanceLabel('audio', 0.2), '100% Audio');
  assert.equal(getMixBalanceLabel('midi', 0.2), '100% MIDI');
  assert.equal(getMixBalanceLabel('blend', 0.3), '70% Audio · 30% MIDI');
});

test('formatTrackMixSummary accurately counts soloed, muted, and audible tracks', () => {
  const base = [
    makeTrack({ id: 'p', name: 'Piano' }),
    makeTrack({ id: 'b', name: 'Bass', muted: true }),
    makeTrack({ id: 'd', name: 'Drums', instrumentFamily: 'drums', midiChannel: 9 }),
  ];
  assert.deepEqual(formatTrackMixSummary(base), {
    totalCount: 3,
    audibleCount: 2,
    soloCount: 0,
    mutedCount: 1,
    hasMixOverride: true,
  });

  const soloed = [
    makeTrack({ id: 'p', name: 'Piano', solo: true }),
    makeTrack({ id: 'b', name: 'Bass', solo: true, muted: true }),
    makeTrack({ id: 'd', name: 'Drums', instrumentFamily: 'drums', midiChannel: 9 }),
  ];
  assert.deepEqual(formatTrackMixSummary(soloed), {
    totalCount: 3,
    audibleCount: 1,
    soloCount: 2,
    mutedCount: 1,
    hasMixOverride: true,
  });
});

test('getActiveNotesAtTime respects solo/mute and tracks active melodic keys and drum lanes', () => {
  const tracks = [
    makeTrack({
      id: 'piano',
      color: '#6366F1',
      notes: [
        { id: 'n1', pitch: 60, start: 1.0, duration: 0.5, velocity: 100 },
        { id: 'n2', pitch: 64, start: 2.0, duration: 0.5, velocity: 100 },
      ],
    }),
    makeTrack({
      id: 'muted-bass',
      instrumentFamily: 'bass',
      color: '#10B981',
      muted: true,
      notes: [{ id: 'n3', pitch: 36, start: 1.0, duration: 0.5, velocity: 100 }],
    }),
    makeTrack({
      id: 'drums',
      instrumentFamily: 'drums',
      midiChannel: 9,
      color: '#F43F5E',
      notes: [{ id: 'd1', pitch: 38, start: 1.0, duration: 0.05, velocity: 110 }],
    }),
  ];

  // Drum hit uses >=0.12s visual window so transient hits stay visible on lanes
  const active = getActiveNotesAtTime(tracks, 1.08);
  assert.equal(active.notes.length, 2);
  assert.equal(active.pitchColors.get(60), '#6366F1');
  assert.equal(active.pitchColors.has(36), false);
  assert.ok(active.activeDrumLanes.has(getDrumLaneIndex(38)));
  assert.ok(active.midiEnergy > 0.3 && active.midiEnergy <= 1);
});

test('computeMidiDensityEnvelope normalizes peaks and ignores muted tracks', () => {
  const tracks = [
    makeTrack({
      id: 'piano',
      notes: [{ id: 'n1', pitch: 60, start: 0, duration: 0.5, velocity: 100 }],
    }),
    makeTrack({
      id: 'muted',
      muted: true,
      notes: [{ id: 'n2', pitch: 72, start: 1.5, duration: 0.5, velocity: 127 }],
    }),
  ];

  const env = computeMidiDensityEnvelope(tracks, 2.0, 20);
  assert.equal(env.length, 20);
  assert.equal(env[0], 1); // attack peak normalized to 1
  assert.ok(env[2] > 0 && env[2] < env[0]); // sustain lower than attack
  assert.equal(env[16], 0); // muted track contributes nothing
});
