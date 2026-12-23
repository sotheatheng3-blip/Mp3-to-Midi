import type { MidiNote, MidiTrack, TranscriptionProject } from '../types/midi';

const DIVISIONS = 4; // 16th-note resolution per quarter note

const PITCH_CLASSES = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'D', alter: 1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'G', alter: 1 },
  { step: 'A', alter: 0 },
  { step: 'A', alter: 1 },
  { step: 'B', alter: 0 },
];

const KEY_FIFTHS: Record<string, number> = {
  'C Major': 0,
  'A Minor': 0,
  'G Major': 1,
  'E Minor': 1,
  'D Major': 2,
  'B Minor': 2,
  'A Major': 3,
  'F# Minor': 3,
  'E Major': 4,
  'C# Minor': 4,
  'F Major': -1,
  'D Minor': -1,
  'Bb Major': -2,
  'G Minor': -2,
  'Eb Major': -3,
  'C Minor': -3,
  'Ab Major': -4,
  'F Minor': -4,
};

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function durationToType(divisionsCount: number): string {
  if (divisionsCount >= 16) return 'whole';
  if (divisionsCount >= 8) return 'half';
  if (divisionsCount >= 4) return 'quarter';
  if (divisionsCount >= 2) return 'eighth';
  return '16th';
}

function buildPartMeasures(track: MidiTrack, project: TranscriptionProject): string {
  const bpm = project.tempoBpm || 120;
  const num = project.timeSignature?.numerator || 4;
  const den = project.timeSignature?.denominator || 4;
  const quarterSeconds = 60 / bpm;
  const divSeconds = quarterSeconds / DIVISIONS;
  const divsPerMeasure = Math.max(4, Math.round(num * (4 / den) * DIVISIONS));
  const totalMeasures = Math.max(1, Math.ceil(project.durationSeconds / (divsPerMeasure * divSeconds)));
  const fifths = KEY_FIFTHS[project.keySignature] ?? 0;

  let xml = '';
  for (let m = 0; m < totalMeasures; m++) {
    const mStartDiv = m * divsPerMeasure;
    const mEndDiv = mStartDiv + divsPerMeasure;
    xml += `    <measure number="${m + 1}">\n`;

    if (m === 0) {
      const clefSign = track.clef === 'bass' ? 'F' : track.clef === 'percussion' ? 'percussion' : 'G';
      const clefLine = track.clef === 'bass' ? 4 : track.clef === 'percussion' ? 2 : 2;
      xml += `      <attributes>\n`;
      xml += `        <divisions>${DIVISIONS}</divisions>\n`;
      xml += `        <key><fifths>${fifths}</fifths></key>\n`;
      xml += `        <time><beats>${num}</beats><beat-type>${den}</beat-type></time>\n`;
      xml += `        <clef><sign>${clefSign}</sign><line>${clefLine}</line></clef>\n`;
      xml += `      </attributes>\n`;
    }

    // Group quantized notes inside this measure
    const measureNotes = track.notes.filter((n) => {
      const startDiv = Math.round(n.start / divSeconds);
      return startDiv >= mStartDiv && startDiv < mEndDiv;
    });

    const byStart = new Map<number, MidiNote[]>();
    for (const note of measureNotes) {
      const startDiv = Math.min(mEndDiv - 1, Math.max(mStartDiv, Math.round(note.start / divSeconds)));
      const arr = byStart.get(startDiv) || [];
      arr.push(note);
      byStart.set(startDiv, arr);
    }

    const sortedStarts = Array.from(byStart.keys()).sort((a, b) => a - b);
    let cursor = mStartDiv;

    for (let idx = 0; idx < sortedStarts.length; idx++) {
      const startDiv = sortedStarts[idx];
      if (startDiv > cursor) {
        const restDur = startDiv - cursor;
        xml += `      <note><rest/><duration>${restDur}</duration><type>${durationToType(restDur)}</type></note>\n`;
        cursor = startDiv;
      }

      const chord = byStart.get(startDiv) || [];
      const nextStart = idx + 1 < sortedStarts.length ? sortedStarts[idx + 1] : mEndDiv;
      const rawDurDiv = Math.max(1, Math.round(chord[0].duration / divSeconds));
      const clampedDur = Math.max(1, Math.min(rawDurDiv, nextStart - startDiv));

      chord.forEach((n, cIdx) => {
        const pc = PITCH_CLASSES[((n.pitch % 12) + 12) % 12];
        const octave = Math.floor(n.pitch / 12) - 1;
        xml += `      <note>\n`;
        if (cIdx > 0) xml += `        <chord/>\n`;
        xml += `        <pitch><step>${pc.step}</step>${pc.alter ? `<alter>${pc.alter}</alter>` : ''}<octave>${octave}</octave></pitch>\n`;
        xml += `        <duration>${clampedDur}</duration>\n`;
        xml += `        <type>${durationToType(clampedDur)}</type>\n`;
        xml += `      </note>\n`;
      });

      cursor = startDiv + clampedDur;
    }

    if (cursor < mEndDiv) {
      const rem = mEndDiv - cursor;
      xml += `      <note><rest/><duration>${rem}</duration><type>${durationToType(rem)}</type></note>\n`;
    }

    xml += `    </measure>\n`;
  }
  return xml;
}

export function buildMusicXml(project: TranscriptionProject, singleTrack?: MidiTrack): string {
  const tracks = singleTrack ? [singleTrack] : project.tracks;

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n`;
  xml += `<score-partwise version="3.1">\n`;
  xml += `  <work><work-title>${escapeXml(project.title)}</work-title></work>\n`;
  xml += `  <part-list>\n`;
  tracks.forEach((t, idx) => {
    xml += `    <score-part id="P${idx + 1}"><part-name>${escapeXml(t.name)}</part-name></score-part>\n`;
  });
  xml += `  </part-list>\n`;

  tracks.forEach((t, idx) => {
    xml += `  <part id="P${idx + 1}">\n`;
    xml += buildPartMeasures(t, project);
    xml += `  </part>\n`;
  });

  xml += `</score-partwise>\n`;
  return xml;
}

export function downloadMusicXmlFile(project: TranscriptionProject, singleTrack?: MidiTrack) {
  const xml = buildMusicXml(project, singleTrack);
  const blob = new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' });
  const url = URL.createObjectURL(blob);
  const safeBase = (singleTrack ? `${project.title}-${singleTrack.name}` : project.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase || 'score'}.musicxml`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
