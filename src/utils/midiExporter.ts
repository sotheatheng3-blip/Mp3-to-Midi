import type { MidiTrack, TranscriptionProject } from '../types/midi';

const PPQN = 480;

function writeVarLen(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  while ((v >>= 7) > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
  }
  return bytes;
}

function writeUint32(val: number): number[] {
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
}

function writeUint16(val: number): number[] {
  return [(val >>> 8) & 0xff, val & 0xff];
}

function encodeAscii(str: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out.push(code < 128 ? code : 63);
  }
  return out;
}

function buildTrackChunk(events: Array<{ tick: number; data: number[] }>): number[] {
  events.sort((a, b) => a.tick - b.tick);
  const body: number[] = [];
  let lastTick = 0;

  for (const ev of events) {
    const delta = Math.max(0, ev.tick - lastTick);
    lastTick = ev.tick;
    body.push(...writeVarLen(delta), ...ev.data);
  }

  // End of Track meta event
  body.push(0x00, 0xff, 0x2f, 0x00);

  return [
    0x4d, 0x54, 0x72, 0x6b, // "MTrk"
    ...writeUint32(body.length),
    ...body,
  ];
}

function secondsToTicks(seconds: number, bpm: number): number {
  const beatsPerSecond = bpm / 60;
  return Math.max(0, Math.round(seconds * beatsPerSecond * PPQN));
}

export function buildMidiBytes(project: TranscriptionProject, singleTrack?: MidiTrack): Uint8Array {
  const bpm = Math.max(40, Math.min(220, project.tempoBpm || 120));
  const microsecondsPerQuarter = Math.round(60_000_000 / bpm);
  const num = project.timeSignature?.numerator || 4;
  const den = project.timeSignature?.denominator || 4;
  const denPower = Math.max(0, Math.round(Math.log2(den)));

  const tracksToExport = singleTrack ? [singleTrack] : project.tracks;

  // Conductor / Tempo track (Track 0)
  const titleBytes = encodeAscii(singleTrack ? `${project.title} - ${singleTrack.name}` : project.title);
  const conductorEvents: Array<{ tick: number; data: number[] }> = [
    {
      tick: 0,
      data: [0xff, 0x03, titleBytes.length, ...titleBytes],
    },
    {
      tick: 0,
      data: [
        0xff,
        0x51,
        0x03,
        (microsecondsPerQuarter >>> 16) & 0xff,
        (microsecondsPerQuarter >>> 8) & 0xff,
        microsecondsPerQuarter & 0xff,
      ],
    },
    {
      tick: 0,
      data: [0xff, 0x58, 0x04, num & 0xff, denPower & 0xff, 24, 8],
    },
  ];

  const trackChunks: number[][] = [buildTrackChunk(conductorEvents)];

  for (const track of tracksToExport) {
    const channel = Math.max(0, Math.min(15, track.midiChannel)) & 0x0f;
    const nameBytes = encodeAscii(track.name);
    const events: Array<{ tick: number; data: number[] }> = [
      {
        tick: 0,
        data: [0xff, 0x03, nameBytes.length, ...nameBytes],
      },
    ];

    if (channel !== 9) {
      events.push({
        tick: 0,
        data: [0xc0 | channel, track.midiProgram & 0x7f],
      });
    }

    for (const note of track.notes) {
      const startTick = secondsToTicks(note.start, bpm);
      const durTicks = Math.max(24, secondsToTicks(note.duration, bpm));
      const pitch = Math.max(0, Math.min(127, Math.round(note.pitch)));
      const vel = Math.max(1, Math.min(127, Math.round(note.velocity)));

      events.push({
        tick: startTick,
        data: [0x90 | channel, pitch, vel],
      });
      events.push({
        tick: startTick + durTicks,
        data: [0x80 | channel, pitch, 0],
      });
    }

    trackChunks.push(buildTrackChunk(events));
  }

  const totalTracks = trackChunks.length;
  const header = [
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    ...writeUint32(6),
    ...writeUint16(1), // SMF Format 1 (multi-track synchronous)
    ...writeUint16(totalTracks),
    ...writeUint16(PPQN),
  ];

  const totalLength = header.length + trackChunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLength);
  let offset = 0;
  out.set(header, offset);
  offset += header.length;
  for (const chunk of trackChunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function downloadMidiFile(project: TranscriptionProject, singleTrack?: MidiTrack) {
  const bytes = buildMidiBytes(project, singleTrack);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/midi' });
  const url = URL.createObjectURL(blob);
  const safeBase = (singleTrack ? `${project.title}-${singleTrack.name}` : project.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase || 'transcription'}.mid`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
