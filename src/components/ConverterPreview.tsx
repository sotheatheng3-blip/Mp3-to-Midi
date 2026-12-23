import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipBack, Repeat, Download, Maximize2 } from 'lucide-react';
import type { MidiTrack, PlaybackSource, TranscriptionProject } from '../types/midi';
import {
  DEMO_CLIP_PRESETS,
  buildDemoPreviewProject,
  renderDemoAudioBuffer,
} from '../utils/demoAudioGenerator';
import { StudioPlaybackEngine } from '../utils/audioSynth';
import { detectAudioBpm, formatTimecode } from '../utils/musicTheory';
import { downloadMidiFile } from '../utils/midiExporter';
import { findDrumTrack } from '../utils/drumPatternExporter';
import { PianoRoll } from './PianoRoll';
import { SheetMusic } from './SheetMusic';
import { TempoSyncControl } from './TempoSyncControl';
import { DrumPatternDownloadModal } from './DrumPatternDownloadModal';

interface ConverterPreviewProps {
  disabled?: boolean;
  onOpenFullStudio: (project: TranscriptionProject, audioBuffer: AudioBuffer | null) => void;
}

export const ConverterPreview: React.FC<ConverterPreviewProps> = ({
  disabled = false,
  onOpenFullStudio,
}) => {
  const [presetId, setPresetId] = useState<string>(DEMO_CLIP_PRESETS[0].id);
  const [previewProject, setPreviewProject] = useState<TranscriptionProject>(() =>
    buildDemoPreviewProject(DEMO_CLIP_PRESETS[0].id)
  );
  const [previewBuffer, setPreviewBuffer] = useState<AudioBuffer | null>(null);
  const [viewTab, setViewTab] = useState<'piano-roll' | 'sheet-music'>('piano-roll');
  const [playbackSource, setPlaybackSource] = useState<PlaybackSource>('midi');
  const [mixBalance, setMixBalance] = useState<number>(0.5);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [targetBpm, setTargetBpm] = useState<number>(120);
  const [tempoSyncToAudio, setTempoSyncToAudio] = useState<boolean>(true);
  const [showDrumExportModal, setShowDrumExportModal] = useState(false);

  const engineRef = useRef<StudioPlaybackEngine | null>(null);

  useEffect(() => {
    const engine = new StudioPlaybackEngine({
      onTimeUpdate: (t) => setCurrentTime(t),
      onEnded: () => setIsPlaying(false),
    });
    engine.setLoop(true);
    engine.setPlaybackSource('midi');
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Stop preview playback if parent starts converting a user file
  useEffect(() => {
    if (disabled && isPlaying) {
      engineRef.current?.pause();
      setIsPlaying(false);
    }
  }, [disabled, isPlaying]);

  // Sync preset project & render matching WAV AudioBuffer for waveform + real song BPM + A/B audio comparison
  useEffect(() => {
    let cancelled = false;
    const nextProject = buildDemoPreviewProject(presetId);
    engineRef.current?.pause(0);
    setIsPlaying(false);
    setCurrentTime(0);
    setSelectedTrackId(null);
    setMixBalance(0.5);
    setTargetBpm(nextProject.tempoBpm);
    setTempoSyncToAudio(true);
    setPreviewProject(nextProject);
    engineRef.current?.setProject(nextProject);
    engineRef.current?.setMixBalance(0.5);
    engineRef.current?.setTempoConfig(nextProject.tempoBpm, true);

    renderDemoAudioBuffer(presetId)
      .then((buf) => {
        if (cancelled) return;
        const detected = detectAudioBpm(buf) || nextProject.tempoBpm;
        setPreviewBuffer(buf);
        setPreviewProject((prev) => {
          const updated = { ...prev, detectedAudioBpm: detected };
          engineRef.current?.setProject(updated);
          engineRef.current?.setAudioBuffer(buf);
          engineRef.current?.setTempoConfig(updated.tempoBpm, true);
          return updated;
        });
      })
      .catch(() => {
        if (!cancelled) setPreviewBuffer(null);
      });

    return () => {
      cancelled = true;
    };
  }, [presetId]);

  const handleTogglePlay = useCallback(() => {
    if (!engineRef.current || disabled) return;
    if (isPlaying) {
      engineRef.current.pause();
      setIsPlaying(false);
    } else {
      engineRef.current.play();
      setIsPlaying(true);
    }
  }, [isPlaying, disabled]);

  const handleRewind = useCallback(() => {
    engineRef.current?.seek(0);
    setCurrentTime(0);
  }, []);

  const handleSeek = useCallback((sec: number) => {
    engineRef.current?.seek(sec);
    setCurrentTime(sec);
  }, []);

  const handleToggleLoop = useCallback(() => {
    setLoopEnabled((prev) => {
      const next = !prev;
      engineRef.current?.setLoop(next);
      return next;
    });
  }, []);

  const handleChangeSource = useCallback((source: PlaybackSource) => {
    setPlaybackSource(source);
    engineRef.current?.setPlaybackSource(source);
  }, []);

  const handleChangeMixBalance = useCallback((balance: number) => {
    setMixBalance(balance);
    engineRef.current?.setMixBalance(balance);
  }, []);

  const getSignalLevels = useCallback(
    () => engineRef.current?.getSignalLevels() ?? { audio: 0, midi: 0 },
    []
  );

  const handleChangeTargetBpm = useCallback(
    (nextBpm: number) => {
      setTargetBpm(nextBpm);
      engineRef.current?.setTempoConfig(nextBpm, tempoSyncToAudio);
    },
    [tempoSyncToAudio]
  );

  const handleToggleTempoSync = useCallback(() => {
    setTempoSyncToAudio((prev) => {
      const next = !prev;
      engineRef.current?.setTempoConfig(targetBpm, next);
      return next;
    });
  }, [targetBpm]);

  const handleResetToSongBpm = useCallback(() => {
    const songBpm = previewProject.detectedAudioBpm || previewProject.tempoBpm || 120;
    setTargetBpm(songBpm);
    engineRef.current?.setTempoConfig(songBpm, tempoSyncToAudio);
  }, [previewProject, tempoSyncToAudio]);

  const handleToggleSolo = useCallback((trackId: string) => {
    setPreviewProject((prev) => {
      const nextTracks = prev.tracks.map((t) =>
        t.id === trackId ? { ...t, solo: !t.solo } : t
      );
      engineRef.current?.updateTracks(nextTracks);
      return { ...prev, tracks: nextTracks };
    });
  }, []);

  const handleClearAllSolo = useCallback(() => {
    setPreviewProject((prev) => {
      const nextTracks = prev.tracks.map((t) => ({ ...t, solo: false }));
      engineRef.current?.updateTracks(nextTracks);
      return { ...prev, tracks: nextTracks };
    });
  }, []);

  const handleToggleMute = useCallback((trackId: string) => {
    setPreviewProject((prev) => {
      const nextTracks = prev.tracks.map((t) =>
        t.id === trackId ? { ...t, muted: !t.muted } : t
      );
      engineRef.current?.updateTracks(nextTracks);
      return { ...prev, tracks: nextTracks };
    });
  }, []);

  const handleResetMix = useCallback(() => {
    setPreviewProject((prev) => {
      const nextTracks = prev.tracks.map((t) => ({ ...t, solo: false, muted: false }));
      engineRef.current?.updateTracks(nextTracks);
      return { ...prev, tracks: nextTracks };
    });
  }, []);

  const handleAuditionNote = useCallback(
    (pitch: number, track?: MidiTrack) => {
      const target =
        track ||
        previewProject.tracks.find((t) => t.id === selectedTrackId) ||
        previewProject.tracks[0];
      engineRef.current?.auditionNote(pitch, target?.instrumentFamily || 'piano');
    },
    [previewProject, selectedTrackId]
  );

  const handleOpenStudio = useCallback(() => {
    engineRef.current?.pause(0);
    setIsPlaying(false);
    onOpenFullStudio(
      { ...previewProject, tempoBpm: targetBpm },
      previewBuffer
    );
  }, [previewProject, targetBpm, previewBuffer, onOpenFullStudio]);

  const realSongBpm = previewProject.detectedAudioBpm || previewProject.tempoBpm || 120;
  const drumTrack = findDrumTrack(previewProject);

  return (
    <section
      aria-label="Completed MIDI conversion preview"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Top Preview Header */}
      <div className="px-4 lg:px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div>
            <div className="text-sm font-semibold text-slate-900">
              Completed Conversion Preview
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-1.5">
              <span>Song {realSongBpm} BPM</span>
              <span aria-hidden="true">·</span>
              <span>
                {previewProject.timeSignature.numerator}/{previewProject.timeSignature.denominator}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">{previewProject.keySignature}</span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">{previewProject.tracks.length} tracks incl. MIDI Drums</span>
            </div>
          </div>

          <div
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            role="group"
            aria-label="Preview song preset"
          >
            {DEMO_CLIP_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setPresetId(preset.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  presetId === preset.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {preset.title}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            role="group"
            aria-label="Preview view tab"
          >
            <button
              type="button"
              onClick={() => setViewTab('piano-roll')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewTab === 'piano-roll'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Piano Roll &amp; Drums
            </button>
            <button
              type="button"
              onClick={() => setViewTab('sheet-music')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewTab === 'sheet-music'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Music Sheet
            </button>
          </div>

          {drumTrack && (
            <button
              type="button"
              onClick={() => setShowDrumExportModal(true)}
              aria-label="Open drum pattern download options"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-indigo-300 hover:text-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Drum Pattern</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => downloadMidiFile({ ...previewProject, tempoBpm: targetBpm })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download .mid</span>
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={handleOpenStudio}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Open Full Studio</span>
          </button>
        </div>
      </div>

      {/* Sound Playback, Tempo Sync & Comparison Transport Row */}
      <div className="px-4 lg:px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause MIDI preview' : 'Play MIDI preview'}
            className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            <span>{isPlaying ? 'Pause MIDI' : 'Play MIDI'}</span>
          </button>

          <button
            type="button"
            onClick={handleRewind}
            title="Return to start"
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors cursor-pointer"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            type="button"
            aria-pressed={loopEnabled}
            onClick={handleToggleLoop}
            title="Loop preview"
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              loopEnabled
                ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>

          <div className="px-2.5 py-1 bg-slate-900 text-slate-100 rounded font-mono text-xs tabular-nums whitespace-nowrap shrink-0">
            {formatTimecode(currentTime)}{' '}
            <span className="text-slate-400">/ {formatTimecode(previewProject.durationSeconds)}</span>
          </div>

          <TempoSyncControl
            targetBpm={targetBpm}
            realSongBpm={realSongBpm}
            beatsPerBar={previewProject.timeSignature.numerator}
            currentTime={currentTime}
            hasOriginalAudio={Boolean(previewBuffer)}
            tempoSyncToAudio={tempoSyncToAudio}
            compact
            onChangeTargetBpm={handleChangeTargetBpm}
            onToggleTempoSync={handleToggleTempoSync}
            onResetToSongBpm={handleResetToSongBpm}
          />
        </div>

        <div className="flex items-center gap-2">
          <div
            className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg"
            role="group"
            aria-label="Preview audio comparison source"
          >
            <button
              type="button"
              onClick={() => handleChangeSource('midi')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                playbackSource === 'midi'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              MIDI Synth
            </button>
            <button
              type="button"
              disabled={!previewBuffer}
              onClick={() => handleChangeSource('audio')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                playbackSource === 'audio'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Original Audio
            </button>
            <button
              type="button"
              disabled={!previewBuffer}
              onClick={() => handleChangeSource('blend')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                playbackSource === 'blend'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Compare Blend
            </button>
          </div>
        </div>
      </div>

      {/* Piano Roll + MIDI Drums Pattern or Sheet Music Preview Viewport */}
      <div className="h-[470px] w-full overflow-hidden">
        {viewTab === 'piano-roll' ? (
          <PianoRoll
            project={previewProject}
            audioBuffer={previewBuffer}
            currentTime={currentTime}
            isPlaying={isPlaying}
            zoomX={92}
            displayBpm={targetBpm}
            selectedTrackId={selectedTrackId}
            playbackSource={playbackSource}
            mixBalance={mixBalance}
            onChangePlaybackSource={handleChangeSource}
            onChangeMixBalance={handleChangeMixBalance}
            getSignalLevels={getSignalLevels}
            onSeek={handleSeek}
            onAuditionNote={handleAuditionNote}
            onToggleSolo={handleToggleSolo}
            onToggleMute={handleToggleMute}
            onClearAllSolo={handleClearAllSolo}
            onResetMix={handleResetMix}
            onSelectTrack={setSelectedTrackId}
            onOpenDrumDownload={() => setShowDrumExportModal(true)}
          />
        ) : (
          <SheetMusic
            project={{ ...previewProject, tempoBpm: targetBpm }}
            currentTime={currentTime}
            selectedTrackId={selectedTrackId}
            onSelectTrack={setSelectedTrackId}
            onSeek={handleSeek}
          />
        )}
      </div>

      <DrumPatternDownloadModal
        isOpen={showDrumExportModal}
        project={previewProject}
        drumTrack={drumTrack}
        activeBpm={targetBpm}
        onClose={() => setShowDrumExportModal(false)}
      />
    </section>
  );
};
