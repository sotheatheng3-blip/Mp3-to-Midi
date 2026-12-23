import React, { useMemo, useState } from 'react';
import { Printer, FileCode2 } from 'lucide-react';
import type { MidiNote, MidiTrack, TranscriptionProject } from '../types/midi';
import {
  getKeySignatureInfo,
  isTrackAudible,
  midiPitchToDiatonic,
  quantizeDurationToNotation,
} from '../utils/musicTheory';
import { downloadMusicXmlFile } from '../utils/musicXmlExporter';

interface SheetMusicProps {
  project: TranscriptionProject;
  currentTime: number;
  selectedTrackId: string | null;
  onSelectTrack: (trackId: string | null) => void;
  onSeek: (seconds: number) => void;
}

const MEASURES_PER_SYSTEM = 4;
const STAFF_LINE_GAP = 8; // 8px between staff lines -> 32px staff height
const CLEF_HEADER_WIDTH = 76;
const MEASURE_WIDTH = 220;
const SYSTEM_WIDTH = CLEF_HEADER_WIDTH + MEASURES_PER_SYSTEM * MEASURE_WIDTH + 24;

// Reference bottom line diatonic step:
// Treble clef: bottom line is E4 -> octave 4 * 7 + 2 = 30
// Bass clef: bottom line is G2 -> octave 2 * 7 + 4 = 18
const TREBLE_BOTTOM_STEP = 30;
const BASS_BOTTOM_STEP = 18;

function getDrumStaffOffset(pitch: number): { stepsFromBottom: number; isCross: boolean } {
  // Percussion 5-line staff (stepsFromBottom 0..8)
  if (pitch === 35 || pitch === 36) return { stepsFromBottom: 1, isCross: false }; // Kick -> bottom space
  if (pitch === 38 || pitch === 40) return { stepsFromBottom: 5, isCross: false }; // Snare -> 3rd space
  if (pitch === 42 || pitch === 44 || pitch === 46 || pitch >= 49) {
    return { stepsFromBottom: 9, isCross: true }; // Hi-hat / Crash -> above top line
  }
  return { stepsFromBottom: 4, isCross: false }; // Toms
}

function getEffectiveClef(track: MidiTrack): 'treble' | 'bass' | 'percussion' {
  if (track.instrumentFamily === 'drums' || track.clef === 'percussion') return 'percussion';
  if (track.clef === 'bass' || track.instrumentFamily === 'bass') return 'bass';
  if (track.clef === 'grand') {
    const avg =
      track.notes.reduce((sum, n) => sum + n.pitch, 0) / Math.max(1, track.notes.length);
    return avg < 57 ? 'bass' : 'treble';
  }
  return 'treble';
}

interface MeasureChord {
  beatOffset: number; // 0..beatsPerMeasure
  durationBeats: number;
  notes: MidiNote[];
}

function groupMeasureNotes(
  notes: MidiNote[],
  measureStartSec: number,
  measureEndSec: number,
  secPerBeat: number,
  beatsPerMeasure: number
): MeasureChord[] {
  const inMeasure = notes.filter(
    (n) => n.start >= measureStartSec - 0.04 && n.start < measureEndSec - 0.04
  );
  if (inMeasure.length === 0) return [];

  // Quantize onset to 16th-note grid (0.25 beat)
  const bucketMap = new Map<number, MidiNote[]>();
  for (const n of inMeasure) {
    const rawBeat = Math.max(0, (n.start - measureStartSec) / secPerBeat);
    const qBeat = Math.min(beatsPerMeasure - 0.25, Math.round(rawBeat * 4) / 4);
    const existing = bucketMap.get(qBeat) || [];
    existing.push(n);
    bucketMap.set(qBeat, existing);
  }

  return Array.from(bucketMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([beatOffset, group]) => {
      const avgDurBeats = group[0].duration / secPerBeat;
      return {
        beatOffset,
        durationBeats: Math.max(0.25, Math.min(beatsPerMeasure - beatOffset, avgDurBeats)),
        notes: group.sort((a, b) => a.pitch - b.pitch),
      };
    });
}

export const SheetMusic: React.FC<SheetMusicProps> = ({
  project,
  currentTime,
  selectedTrackId,
  onSelectTrack,
  onSeek,
}) => {
  const [scope, setScope] = useState<'all' | 'selected'>('all');

  const bpm = project.tempoBpm || 120;
  const beatsPerMeasure = project.timeSignature?.numerator || 4;
  const beatUnit = project.timeSignature?.denominator || 4;
  const secPerBeat = (60 / bpm) * (4 / beatUnit);
  const measureDurationSec = beatsPerMeasure * secPerBeat;
  const totalMeasures = Math.max(1, Math.ceil(project.durationSeconds / measureDurationSec));
  const totalSystems = Math.ceil(totalMeasures / MEASURES_PER_SYSTEM);

  const visibleTracks = useMemo(() => {
    if (scope === 'selected' && selectedTrackId) {
      const found = project.tracks.find((t) => t.id === selectedTrackId);
      if (found) return [found];
    }
    const audible = project.tracks.filter((t) => isTrackAudible(t, project.tracks));
    return audible.length > 0 ? audible : project.tracks;
  }, [project.tracks, scope, selectedTrackId]);

  const keyInfo = useMemo(() => getKeySignatureInfo(project.keySignature), [project.keySignature]);

  const currentMeasureIndex = Math.floor(currentTime / measureDurationSec);

  const singleSelectedTrack =
    scope === 'selected' && selectedTrackId
      ? project.tracks.find((t) => t.id === selectedTrackId)
      : undefined;

  return (
    <div className="h-full overflow-y-auto studio-scroll bg-slate-100 p-4 lg:p-8">
      <div className="max-w-[1040px] mx-auto bg-white border border-slate-200 rounded-xl p-6 lg:p-10 print-sheet">
        {/* Sheet Toolbar (hidden on print) */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 mb-6 border-b border-slate-200 no-print">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                scope === 'all'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
              }`}
            >
              Full Score ({visibleTracks.length === project.tracks.length ? 'All' : 'Audible'})
            </button>
            {project.tracks.map((track) => (
              <button
                key={track.id}
                type="button"
                onClick={() => {
                  onSelectTrack(track.id);
                  setScope('selected');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  scope === 'selected' && selectedTrackId === track.id
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{
                    backgroundColor:
                      scope === 'selected' && selectedTrackId === track.id ? '#FFFFFF' : track.color,
                  }}
                />
                <span>{track.name}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadMusicXmlFile(project, singleSelectedTrack)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Export MusicXML</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
          </div>
        </div>

        {/* Engraved Title Block */}
        <div className="text-center mb-8 space-y-1.5">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">{project.title}</h2>
          <p className="text-sm text-slate-600">
            {singleSelectedTrack ? `${singleSelectedTrack.name} Part` : 'Full Multi-Instrument Score'}
          </p>
          <div className="flex items-center justify-center gap-4 pt-1 text-xs font-mono text-slate-600 tabular-nums">
            <span>♩ = {project.tempoBpm} BPM</span>
            <span aria-hidden="true">·</span>
            <span>
              {beatsPerMeasure}/{beatUnit}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-sans">{project.keySignature}</span>
          </div>
        </div>

        {/* Engraved SVG Systems */}
        <div className="space-y-8">
          {Array.from({ length: totalSystems }).map((_, sysIdx) => {
            const firstMeasure = sysIdx * MEASURES_PER_SYSTEM;
            const measuresInSys = Math.min(MEASURES_PER_SYSTEM, totalMeasures - firstMeasure);
            const staffSpacing = 96;
            const topPadding = 34;
            const svgHeight = topPadding + visibleTracks.length * staffSpacing + 16;

            return (
              <svg
                key={sysIdx}
                viewBox={`0 0 ${SYSTEM_WIDTH} ${svgHeight}`}
                className="w-full h-auto overflow-visible"
                role="img"
                aria-label={`Music score system ${sysIdx + 1}`}
              >
                {/* System Left Brace / Barline connecting staves */}
                {visibleTracks.length > 1 && (
                  <line
                    x1={CLEF_HEADER_WIDTH - 68}
                    y1={topPadding}
                    x2={CLEF_HEADER_WIDTH - 68}
                    y2={topPadding + (visibleTracks.length - 1) * staffSpacing + STAFF_LINE_GAP * 4}
                    stroke="#0F172A"
                    strokeWidth={2.5}
                  />
                )}

                {/* Clickable Measure Hit Areas & Active Playhead Highlight */}
                {Array.from({ length: measuresInSys }).map((__, mOffset) => {
                  const mIdx = firstMeasure + mOffset;
                  const xStart = CLEF_HEADER_WIDTH + mOffset * MEASURE_WIDTH;
                  const isCurrentMeasure = mIdx === currentMeasureIndex;

                  return (
                    <g
                      key={mIdx}
                      onClick={() => onSeek(mIdx * measureDurationSec)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={xStart}
                        y={topPadding - 16}
                        width={MEASURE_WIDTH}
                        height={svgHeight - topPadding + 4}
                        fill={isCurrentMeasure ? 'rgba(79, 70, 229, 0.06)' : 'transparent'}
                        rx={4}
                      />
                      <text
                        x={xStart + 4}
                        y={topPadding - 14}
                        fontSize={10}
                        fontFamily="JetBrains Mono, monospace"
                        fill={isCurrentMeasure ? '#4F46E5' : '#64748B'}
                        fontWeight={isCurrentMeasure ? '600' : '400'}
                      >
                        {mIdx + 1}
                      </text>
                    </g>
                  );
                })}

                {/* Render Each Instrument Staff in this System */}
                {visibleTracks.map((track, tIdx) => {
                  const staffTopY = topPadding + tIdx * staffSpacing;
                  const staffBottomY = staffTopY + STAFF_LINE_GAP * 4;
                  const clef = getEffectiveClef(track);
                  const staffWidth = CLEF_HEADER_WIDTH + measuresInSys * MEASURE_WIDTH;

                  return (
                    <g key={track.id}>
                      {/* Part Name above first system */}
                      {sysIdx === 0 && (
                        <text
                          x={8}
                          y={staffTopY - 10}
                          fontSize={11}
                          fontWeight="600"
                          fill="#0F172A"
                        >
                          {track.name}
                        </text>
                      )}

                      {/* 5 Staff Lines */}
                      {[0, 1, 2, 3, 4].map((lineIdx) => {
                        const y = staffTopY + lineIdx * STAFF_LINE_GAP;
                        return (
                          <line
                            key={lineIdx}
                            x1={8}
                            y1={y}
                            x2={staffWidth}
                            y2={y}
                            stroke="#475569"
                            strokeWidth={0.9}
                          />
                        );
                      })}

                      {/* Clef Glyph */}
                      {clef === 'treble' && (
                        <text x={14} y={staffBottomY + 2} fontSize={38} fill="#0F172A">
                          𝄞
                        </text>
                      )}
                      {clef === 'bass' && (
                        <text x={14} y={staffTopY + 26} fontSize={28} fill="#0F172A">
                          𝄢
                        </text>
                      )}
                      {clef === 'percussion' && (
                        <g>
                          <rect x={20} y={staffTopY + 8} width={4} height={16} fill="#0F172A" />
                          <rect x={27} y={staffTopY + 8} width={4} height={16} fill="#0F172A" />
                        </g>
                      )}

                      {/* Key Signature Sharps/Flats */}
                      {clef !== 'percussion' &&
                        keyInfo.count > 0 &&
                        Array.from({ length: Math.min(4, keyInfo.count) }).map((__, kIdx) => (
                          <text
                            key={kIdx}
                            x={40 + kIdx * 7}
                            y={staffTopY + (kIdx % 2 === 0 ? 6 : 16)}
                            fontSize={13}
                            fill="#0F172A"
                          >
                            {keyInfo.isSharp ? '♯' : '♭'}
                          </text>
                        ))}

                      {/* Time Signature on System 0 */}
                      {sysIdx === 0 && (
                        <g>
                          <text
                            x={CLEF_HEADER_WIDTH - 16}
                            y={staffTopY + 14}
                            fontSize={15}
                            fontWeight="700"
                            textAnchor="middle"
                            fill="#0F172A"
                          >
                            {beatsPerMeasure}
                          </text>
                          <text
                            x={CLEF_HEADER_WIDTH - 16}
                            y={staffTopY + 30}
                            fontSize={15}
                            fontWeight="700"
                            textAnchor="middle"
                            fill="#0F172A"
                          >
                            {beatUnit}
                          </text>
                        </g>
                      )}

                      {/* Measures & Engraved Notes */}
                      {Array.from({ length: measuresInSys }).map((__, mOffset) => {
                        const mIdx = firstMeasure + mOffset;
                        const xStart = CLEF_HEADER_WIDTH + mOffset * MEASURE_WIDTH;
                        const xEnd = xStart + MEASURE_WIDTH;
                        const mStartSec = mIdx * measureDurationSec;
                        const mEndSec = mStartSec + measureDurationSec;
                        const chords = groupMeasureNotes(
                          track.notes,
                          mStartSec,
                          mEndSec,
                          secPerBeat,
                          beatsPerMeasure
                        );

                        const isLastMeasureOfPiece = mIdx === totalMeasures - 1;

                        return (
                          <g key={mIdx}>
                            {/* Measure Barline */}
                            <line
                              x1={xEnd}
                              y1={staffTopY}
                              x2={xEnd}
                              y2={staffBottomY}
                              stroke="#0F172A"
                              strokeWidth={isLastMeasureOfPiece ? 2.5 : 1}
                            />
                            {isLastMeasureOfPiece && (
                              <line
                                x1={xEnd - 5}
                                y1={staffTopY}
                                x2={xEnd - 5}
                                y2={staffBottomY}
                                stroke="#0F172A"
                                strokeWidth={1}
                              />
                            )}

                            {/* Whole Measure Rest if empty */}
                            {chords.length === 0 ? (
                              <rect
                                x={xStart + MEASURE_WIDTH / 2 - 6}
                                y={staffTopY + STAFF_LINE_GAP}
                                width={12}
                                height={4.5}
                                fill="#334155"
                              />
                            ) : (
                              chords.map((chord, cIdx) => {
                                const noteX =
                                  xStart + 18 + (chord.beatOffset / beatsPerMeasure) * (MEASURE_WIDTH - 34);
                                const { division, dotted } = quantizeDurationToNotation(
                                  chord.durationBeats
                                );
                                const isHollow = division === 'whole' || division === 'half';
                                const hasStem = division !== 'whole';
                                const hasFlag = division === 'eighth' || division === '16th';

                                const stepPositions = chord.notes.map((note) => {
                                  if (clef === 'percussion') {
                                    const d = getDrumStaffOffset(note.pitch);
                                    return {
                                      note,
                                      stepsFromBottom: d.stepsFromBottom,
                                      accidental: null as 'sharp' | null,
                                      isCross: d.isCross,
                                    };
                                  }
                                  const { step, accidental } = midiPitchToDiatonic(note.pitch);
                                  const refBottom =
                                    clef === 'bass' ? BASS_BOTTOM_STEP : TREBLE_BOTTOM_STEP;
                                  return {
                                    note,
                                    stepsFromBottom: step - refBottom,
                                    accidental,
                                    isCross: false,
                                  };
                                });

                                const minStep = Math.min(...stepPositions.map((s) => s.stepsFromBottom));
                                const maxStep = Math.max(...stepPositions.map((s) => s.stepsFromBottom));
                                const avgStep = (minStep + maxStep) / 2;
                                const stemUp = avgStep < 4;

                                const anyActive = chord.notes.some(
                                  (n) => currentTime >= n.start && currentTime <= n.start + n.duration
                                );
                                const inkColor = anyActive ? '#4F46E5' : '#0F172A';

                                const getStepY = (stepsFromBottom: number) =>
                                  staffBottomY - stepsFromBottom * (STAFF_LINE_GAP / 2);

                                return (
                                  <g key={cIdx}>
                                    {/* Stem */}
                                    {hasStem && (
                                      <line
                                        x1={stemUp ? noteX + 4.5 : noteX - 4.5}
                                        y1={getStepY(stemUp ? minStep : maxStep)}
                                        x2={stemUp ? noteX + 4.5 : noteX - 4.5}
                                        y2={
                                          stemUp
                                            ? getStepY(maxStep) - 24
                                            : getStepY(minStep) + 24
                                        }
                                        stroke={inkColor}
                                        strokeWidth={1.3}
                                      />
                                    )}

                                    {/* Flag for 8th/16th */}
                                    {hasStem && hasFlag && (
                                      <path
                                        d={
                                          stemUp
                                            ? `M ${noteX + 4.5} ${getStepY(maxStep) - 24} Q ${noteX + 12} ${getStepY(maxStep) - 16} ${noteX + 9} ${getStepY(maxStep) - 8}`
                                            : `M ${noteX - 4.5} ${getStepY(minStep) + 24} Q ${noteX + 3} ${getStepY(minStep) + 16} ${noteX} ${getStepY(minStep) + 8}`
                                        }
                                        fill="none"
                                        stroke={inkColor}
                                        strokeWidth={1.5}
                                      />
                                    )}

                                    {/* Noteheads, Ledger Lines, Accidentals */}
                                    {stepPositions.map((sp, spIdx) => {
                                      const ny = getStepY(sp.stepsFromBottom);
                                      const ledgerYs: number[] = [];
                                      if (sp.stepsFromBottom < 0) {
                                        for (let l = -2; l >= sp.stepsFromBottom; l -= 2) {
                                          ledgerYs.push(getStepY(l));
                                        }
                                      } else if (sp.stepsFromBottom > 8) {
                                        for (let l = 10; l <= sp.stepsFromBottom; l += 2) {
                                          ledgerYs.push(getStepY(l));
                                        }
                                      }

                                      return (
                                        <g key={spIdx}>
                                          {ledgerYs.map((ly, li) => (
                                            <line
                                              key={li}
                                              x1={noteX - 8}
                                              y1={ly}
                                              x2={noteX + 8}
                                              y2={ly}
                                              stroke="#475569"
                                              strokeWidth={1}
                                            />
                                          ))}

                                          {sp.accidental === 'sharp' && (
                                            <text
                                              x={noteX - 13}
                                              y={ny + 4}
                                              fontSize={12}
                                              fill={inkColor}
                                            >
                                              ♯
                                            </text>
                                          )}

                                          {sp.isCross ? (
                                            <g stroke={inkColor} strokeWidth={1.6}>
                                              <line x1={noteX - 4} y1={ny - 3.5} x2={noteX + 4} y2={ny + 3.5} />
                                              <line x1={noteX - 4} y1={ny + 3.5} x2={noteX + 4} y2={ny - 3.5} />
                                            </g>
                                          ) : (
                                            <ellipse
                                              cx={noteX}
                                              cy={ny}
                                              rx={4.8}
                                              ry={3.4}
                                              transform={`rotate(-18 ${noteX} ${ny})`}
                                              fill={isHollow ? '#FFFFFF' : inkColor}
                                              stroke={inkColor}
                                              strokeWidth={1.5}
                                            />
                                          )}

                                          {dotted && (
                                            <circle cx={noteX + 8.5} cy={ny - 1} r={1.6} fill={inkColor} />
                                          )}
                                        </g>
                                      );
                                    })}
                                  </g>
                                );
                              })
                            )}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
              </svg>
            );
          })}
        </div>
      </div>
    </div>
  );
};
