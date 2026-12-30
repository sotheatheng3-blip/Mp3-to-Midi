import React from 'react';
import { Download, Volume2, VolumeX, Layers } from 'lucide-react';
import type { MidiTrack, TranscriptionProject } from '../types/midi';
import { getInstrumentFamilyLabel, isTrackAudible } from '../utils/musicTheory';
import { downloadMidiFile } from '../utils/midiExporter';
import {
  INSTRUMENT_PATCH_OPTIONS,
  findInstrumentPatchForTrack,
} from '../utils/pianoRollEditor';

interface TrackMixerProps {
  project: TranscriptionProject;
  targetBpm?: number;
  selectedTrackId: string | null;
  onSelectTrack: (trackId: string | null) => void;
  onToggleSolo: (trackId: string) => void;
  onToggleMute: (trackId: string) => void;
  onVolumeChange: (trackId: string, volume: number) => void;
  onClearAllSolo: () => void;
  onOpenDrumDownload?: () => void;
  onChangeTrackPatch?: (trackId: string, patchId: string) => void;
  onTransposeTrack?: (trackId: string, semitones: number) => void;
}

export const TrackMixer: React.FC<TrackMixerProps> = ({
  project,
  targetBpm,
  selectedTrackId,
  onSelectTrack,
  onToggleSolo,
  onToggleMute,
  onVolumeChange,
  onClearAllSolo,
  onOpenDrumDownload,
  onChangeTrackPatch,
  onTransposeTrack,
}) => {
  const anySolo = project.tracks.some((t) => t.solo);
  const soloCount = project.tracks.filter((t) => t.solo).length;
  const activeBpm = targetBpm || project.tempoBpm;
  const songBpm = project.detectedAudioBpm || project.tempoBpm;

  return (
    <aside className="w-full lg:w-[300px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
      {/* Song Summary Header */}
      <div className="p-4 border-b border-slate-200 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 leading-snug truncate" title={project.title}>
            {project.title}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 font-mono tabular-nums">
          <span>{Math.round(activeBpm)} BPM</span>
          {songBpm !== activeBpm && (
            <>
              <span aria-hidden="true">·</span>
              <span>Song {Math.round(songBpm)}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>
            {project.timeSignature.numerator}/{project.timeSignature.denominator}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-sans">{project.keySignature}</span>
        </div>
        {project.summary && (
          <p className="text-xs text-slate-600 leading-relaxed pt-0.5">{project.summary}</p>
        )}
      </div>

      {/* Tracks Header + Solo Reset */}
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <Layers className="w-3.5 h-3.5 text-slate-500" />
          <span>Detected Instruments ({project.tracks.length})</span>
        </div>

        {anySolo ? (
          <button
            type="button"
            onClick={onClearAllSolo}
            className="text-xs font-medium text-amber-700 hover:text-amber-900 underline underline-offset-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            Solo Off ({soloCount})
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onSelectTrack(null)}
            className={`text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
              selectedTrackId === null ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            All Parts
          </button>
        )}
      </div>

      {/* Track List */}
      <div className="flex-1 overflow-y-auto studio-scroll divide-y divide-slate-100">
        {project.tracks.map((track: MidiTrack) => {
          const audible = isTrackAudible(track, project.tracks);
          const isSelected = selectedTrackId === track.id;
          const isDrum = track.instrumentFamily === 'drums' || track.midiChannel === 9;
          const currentPatch = isDrum ? null : findInstrumentPatchForTrack(track);

          return (
            <div
              key={track.id}
              onClick={() => onSelectTrack(isSelected ? null : track.id)}
              className={`p-3.5 transition-colors cursor-pointer ${
                isSelected ? 'bg-indigo-50/60' : 'hover:bg-slate-50'
              } ${!audible ? 'opacity-65' : ''}`}
            >
              <div className="flex items-start justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-3 h-3 rounded-sm shrink-0"
                    style={{ backgroundColor: track.color }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate" title={track.name}>
                      {track.name}
                    </div>
                    <div className="text-xs text-slate-500 flex items-center gap-1.5 tabular-nums">
                      <span>{getInstrumentFamilyLabel(track.instrumentFamily)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{track.notes.length} notes</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  title={`Download ${track.name} MIDI (.mid)`}
                  aria-label={`Download ${track.name} MIDI`}
                  onClick={(e) => {
                    e.stopPropagation();
                    downloadMidiFile(project, track);
                  }}
                  className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Solo / Mute / Volume Controls */}
              <div
                className="flex items-center gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  aria-pressed={track.solo}
                  title={
                    track.solo
                      ? 'Turn off Solo to hear this part in the mix'
                      : 'Solo this instrument to hear it in isolation'
                  }
                  onClick={() => onToggleSolo(track.id)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    track.solo
                      ? 'bg-amber-500 border-amber-600 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-amber-400 hover:text-amber-700'
                  }`}
                >
                  {track.solo ? 'Solo On' : 'Solo'}
                </button>

                <button
                  type="button"
                  aria-pressed={track.muted}
                  title={track.muted ? 'Unmute instrument' : 'Mute instrument'}
                  onClick={() => onToggleMute(track.id)}
                  className={`p-1.5 text-xs font-semibold rounded border transition-colors shrink-0 cursor-pointer ${
                    track.muted
                      ? 'bg-slate-800 border-slate-800 text-white'
                      : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900'
                  }`}
                >
                  {track.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>

                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={track.volume}
                  aria-label={`${track.name} volume`}
                  onChange={(e) => onVolumeChange(track.id, Number(e.target.value))}
                  className="flex-1 h-1.5 accent-indigo-600 cursor-pointer"
                />
              </div>

              {/* Per-Track Instrument Patch Switcher & Transpose */}
              {!isDrum && (onChangeTrackPatch || onTransposeTrack) && (
                <div
                  className="mt-2.5 pt-2 border-t border-slate-100 space-y-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  {onChangeTrackPatch && currentPatch && (
                    <div className="flex items-center gap-1.5">
                      <label className="text-[11px] font-medium text-slate-500 shrink-0" htmlFor={`patch-${track.id}`}>
                        Sound
                      </label>
                      <select
                        id={`patch-${track.id}`}
                        aria-label={`${track.name} instrument patch`}
                        value={currentPatch.id}
                        onChange={(e) => onChangeTrackPatch(track.id, e.target.value)}
                        className="flex-1 min-w-0 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded px-2 py-1 focus:outline-none focus:border-indigo-400 cursor-pointer"
                      >
                        {INSTRUMENT_PATCH_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {onTransposeTrack && (
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-medium text-slate-500">Transpose</span>
                      <div
                        role="group"
                        aria-label={`Transpose ${track.name}`}
                        className="inline-flex items-center gap-1"
                      >
                        {[
                          { delta: -12, label: '-12', title: `Shift ${track.name} down 1 octave (-12 semitones)` },
                          { delta: -1, label: '-1', title: `Shift ${track.name} down 1 semitone` },
                          { delta: 1, label: '+1', title: `Shift ${track.name} up 1 semitone` },
                          { delta: 12, label: '+12', title: `Shift ${track.name} up 1 octave (+12 semitones)` },
                        ].map((btn) => (
                          <button
                            key={btn.delta}
                            type="button"
                            disabled={track.notes.length === 0}
                            title={btn.title}
                            aria-label={btn.title}
                            onClick={() => onTransposeTrack(track.id, btn.delta)}
                            className="px-1.5 py-0.5 text-[10px] font-mono font-semibold text-slate-700 bg-white border border-slate-200 hover:border-indigo-400 hover:text-indigo-700 rounded transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {isDrum && onOpenDrumDownload && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDrumDownload();
                  }}
                  className="mt-2.5 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Drum Pattern Options</span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Solo tip footer */}
      <div className="p-3.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-600 leading-relaxed">
        {anySolo
          ? 'Solo is active: listening to isolated instrument part(s). Click Solo Off to return to the full mix.'
          : 'Select a track to focus editing, or click Solo to isolate it in the mix.'}
      </div>
    </aside>
  );
};
