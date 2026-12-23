import React from 'react';
import { Play, Pause, SkipBack, Repeat, Download, ZoomIn, ZoomOut, CloudUpload, ExternalLink, Loader2 } from 'lucide-react';
import type { PlaybackSource, TranscriptionProject, ViewMode } from '../types/midi';
import { formatTimecode } from '../utils/musicTheory';
import { downloadMidiFile } from '../utils/midiExporter';
import { TempoSyncControl } from './TempoSyncControl';

interface TransportBarProps {
  project: TranscriptionProject;
  hasOriginalAudio: boolean;
  isPlaying: boolean;
  currentTime: number;
  loopEnabled: boolean;
  playbackSource: PlaybackSource;
  viewMode: ViewMode;
  zoomX: number;
  targetBpm: number;
  tempoSyncToAudio: boolean;
  onTogglePlay: () => void;
  onRewind: () => void;
  onToggleLoop: () => void;
  onChangePlaybackSource: (source: PlaybackSource) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onZoomChange: (nextZoom: number) => void;
  onChangeTargetBpm: (bpm: number) => void;
  onToggleTempoSync: () => void;
  onResetToSongBpm: () => void;
  hasWorkspaceToken?: boolean;
  isCloudSyncing?: boolean;
  lastSyncedSheetUrl?: string | null;
  onSaveToGoogleWorkspace?: () => void;
  hasDrumTrack?: boolean;
  onOpenDrumDownload?: () => void;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  project,
  hasOriginalAudio,
  isPlaying,
  currentTime,
  loopEnabled,
  playbackSource,
  viewMode,
  zoomX,
  targetBpm,
  tempoSyncToAudio,
  onTogglePlay,
  onRewind,
  onToggleLoop,
  onChangePlaybackSource,
  onChangeViewMode,
  onZoomChange,
  onChangeTargetBpm,
  onToggleTempoSync,
  onResetToSongBpm,
  hasWorkspaceToken = false,
  isCloudSyncing = false,
  lastSyncedSheetUrl = null,
  onSaveToGoogleWorkspace,
  hasDrumTrack = false,
  onOpenDrumDownload,
}) => {
  const realSongBpm = project.detectedAudioBpm || project.tempoBpm || 120;

  return (
    <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-3 no-print">
      {/* Left: Transport, Timecode & Tempo Sync */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={onRewind}
          title="Return to beginning"
          className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
        >
          <SkipBack className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
          <span>{isPlaying ? 'Pause' : 'Play'}</span>
        </button>

        <button
          type="button"
          aria-pressed={loopEnabled}
          onClick={onToggleLoop}
          title="Toggle loop playback"
          className={`p-2 rounded-lg border transition-colors cursor-pointer ${
            loopEnabled
              ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
              : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          <Repeat className="w-4 h-4" />
        </button>

        <div className="px-3 py-1.5 bg-slate-900 text-slate-100 rounded-md font-mono text-xs tabular-nums whitespace-nowrap shrink-0">
          {formatTimecode(currentTime)}{' '}
          <span className="text-slate-400">/ {formatTimecode(project.durationSeconds)}</span>
        </div>

        <TempoSyncControl
          targetBpm={targetBpm}
          realSongBpm={realSongBpm}
          beatsPerBar={project.timeSignature?.numerator || 4}
          currentTime={currentTime}
          hasOriginalAudio={hasOriginalAudio}
          tempoSyncToAudio={tempoSyncToAudio}
          onChangeTargetBpm={onChangeTargetBpm}
          onToggleTempoSync={onToggleTempoSync}
          onResetToSongBpm={onResetToSongBpm}
        />
      </div>

      {/* Center: Audio vs MIDI A/B Comparison Switch */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="Playback source comparison">
          <button
            type="button"
            disabled={!hasOriginalAudio}
            onClick={() => onChangePlaybackSource('audio')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
              playbackSource === 'audio'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Original Audio
          </button>
          <button
            type="button"
            onClick={() => onChangePlaybackSource('midi')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              playbackSource === 'midi'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            MIDI Synth
          </button>
          <button
            type="button"
            disabled={!hasOriginalAudio}
            onClick={() => onChangePlaybackSource('blend')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
              playbackSource === 'blend'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Compare Blend
          </button>
        </div>

        {/* View Mode Switch */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="Workspace view mode">
          <button
            type="button"
            onClick={() => onChangeViewMode('piano-roll')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'piano-roll'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Piano Roll
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('sheet-music')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'sheet-music'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Music Sheet
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('split')}
            className={`hidden xl:inline-flex px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'split'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Split View
          </button>
        </div>
      </div>

      {/* Right: Zoom & Full MIDI Download */}
      <div className="flex flex-wrap items-center gap-2.5">
        {viewMode !== 'sheet-music' && (
          <div className="flex items-center border border-slate-200 rounded-lg bg-white">
            <button
              type="button"
              onClick={() => onZoomChange(Math.max(40, zoomX - 25))}
              title="Zoom out timeline"
              className="p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-mono text-slate-600 tabular-nums border-x border-slate-200">
              {Math.round((zoomX / 120) * 100)}%
            </span>
            <button
              type="button"
              onClick={() => onZoomChange(Math.min(320, zoomX + 25))}
              title="Zoom in timeline"
              className="p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        )}

        {onSaveToGoogleWorkspace && (
          <button
            type="button"
            disabled={isCloudSyncing}
            onClick={onSaveToGoogleWorkspace}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            title={
              hasWorkspaceToken
                ? 'Save .mid, .musicxml, and audio to Google Drive and log to Google Sheets'
                : 'Sign in with Google to save to Drive & Sheets'
            }
          >
            {isCloudSyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudUpload className="w-3.5 h-3.5" />
            )}
            <span>
              {isCloudSyncing
                ? 'Saving...'
                : hasWorkspaceToken
                  ? 'Save to Drive & Sheets'
                  : 'Connect Drive & Sheets'}
            </span>
          </button>
        )}

        {lastSyncedSheetUrl && (
          <a
            href={lastSyncedSheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <span>View Sheet</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}

        {hasDrumTrack && onOpenDrumDownload && (
          <button
            type="button"
            onClick={onOpenDrumDownload}
            aria-label="Open drum pattern download options"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:border-indigo-300 hover:text-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Drum Pattern</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => downloadMidiFile(project)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:border-slate-400 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Full MIDI (.mid)</span>
        </button>
      </div>
    </div>
  );
};
