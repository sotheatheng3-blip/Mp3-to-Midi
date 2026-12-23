import React from 'react';
import { Link2, Unlink, Minus, Plus, RotateCcw } from 'lucide-react';
import { getBeatPosition } from '../utils/musicTheory';

interface TempoSyncControlProps {
  targetBpm: number;
  realSongBpm: number;
  beatsPerBar: number;
  currentTime: number;
  hasOriginalAudio: boolean;
  tempoSyncToAudio: boolean;
  compact?: boolean;
  onChangeTargetBpm: (bpm: number) => void;
  onToggleTempoSync: () => void;
  onResetToSongBpm: () => void;
}

export const TempoSyncControl: React.FC<TempoSyncControlProps> = ({
  targetBpm,
  realSongBpm,
  beatsPerBar,
  currentTime,
  hasOriginalAudio,
  tempoSyncToAudio,
  compact = false,
  onChangeTargetBpm,
  onToggleTempoSync,
  onResetToSongBpm,
}) => {
  const { bar, beat } = getBeatPosition(currentTime, realSongBpm, beatsPerBar);
  const speedRatio = targetBpm / Math.max(40, realSongBpm);
  const isAtSongBpm = Math.abs(targetBpm - realSongBpm) < 0.5;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Live Beat / Bar Position */}
      <div
        className="px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-md font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap shrink-0"
        title="Current measure and beat"
      >
        B{bar}.{beat}
      </div>

      {/* MIDI Tempo Stepper */}
      <div className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => onChangeTargetBpm(Math.max(40, targetBpm - 2))}
          title="Decrease MIDI tempo by 2 BPM"
          className="px-2 py-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <div className="px-2.5 py-1 flex items-center gap-1.5 border-x border-slate-200">
          <span className="text-[11px] font-medium text-slate-500">Tempo</span>
          <input
            type="number"
            min={40}
            max={240}
            value={Math.round(targetBpm)}
            aria-label="MIDI Tempo BPM"
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) {
                onChangeTargetBpm(Math.max(40, Math.min(240, Math.round(v))));
              }
            }}
            className="w-11 text-xs font-mono font-semibold text-slate-900 tabular-nums text-center bg-transparent focus:outline-none"
          />
          <span className="text-[11px] font-mono text-slate-500">BPM</span>
        </div>

        <button
          type="button"
          onClick={() => onChangeTargetBpm(Math.min(240, targetBpm + 2))}
          title="Increase MIDI tempo by 2 BPM"
          className="px-2 py-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Real Song BPM + Audio Tempo Sync */}
      <div className="flex items-center gap-1.5">
        {!compact && (
          <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
            Song: {Math.round(realSongBpm)} BPM
          </span>
        )}

        <button
          type="button"
          disabled={!hasOriginalAudio}
          aria-pressed={tempoSyncToAudio}
          onClick={onToggleTempoSync}
          title={
            tempoSyncToAudio
              ? 'MIDI tempo is synced to original audio playback rate'
              : 'MIDI tempo runs independently from original audio speed'
          }
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
            tempoSyncToAudio
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
              : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          {tempoSyncToAudio ? <Link2 className="w-3.5 h-3.5" /> : <Unlink className="w-3.5 h-3.5" />}
          <span>
            {tempoSyncToAudio
              ? compact
                ? `Synced (${Math.round(realSongBpm)})`
                : `Audio Sync (${speedRatio.toFixed(2)}x)`
              : 'Audio Sync Off'}
          </span>
        </button>

        {!isAtSongBpm && (
          <button
            type="button"
            onClick={onResetToSongBpm}
            title={`Snap MIDI tempo back to original song BPM (${Math.round(realSongBpm)} BPM)`}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>{Math.round(realSongBpm)}</span>
          </button>
        )}
      </div>
    </div>
  );
};
