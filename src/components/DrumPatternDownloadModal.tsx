import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, Download, Minus, Plus, X } from 'lucide-react';
import type { MidiTrack, TranscriptionProject } from '../types/midi';
import {
  downloadDrumPattern,
  generateDrumExportPayload,
  getDetectedDrumVoices,
  getTotalDrumBars,
  type DrumExportFormat,
  type DrumPatternRange,
  type DrumVoiceId,
} from '../utils/drumPatternExporter';

interface DrumPatternDownloadModalProps {
  isOpen: boolean;
  project: TranscriptionProject | null;
  drumTrack: MidiTrack | null;
  activeBpm?: number;
  onClose: () => void;
}

const FORMAT_OPTIONS: Array<{
  id: DrumExportFormat;
  label: string;
  ext: string;
  description: string;
}> = [
  {
    id: 'midi-single',
    label: 'MIDI Drum Track',
    ext: '.mid',
    description: 'Standard General MIDI Channel 10 pattern for any DAW',
  },
  {
    id: 'midi-split',
    label: 'Split Drum Stems',
    ext: '.mid',
    description: 'Multi-track MIDI with Kick, Snare, Hats & Crash separated',
  },
  {
    id: 'drum-tab',
    label: 'Drum Tablature',
    ext: '.txt',
    description: 'Readable bar-by-bar monospace percussion groove sheet',
  },
  {
    id: 'step-json',
    label: 'Step Sequencer Grid',
    ext: '.json',
    description: '16-step per-bar velocity grid & timestamp metadata',
  },
  {
    id: 'csv',
    label: 'Hit Event List',
    ext: '.csv',
    description: 'Spreadsheet table with bar, beat, 16th step & velocity',
  },
  {
    id: 'musicxml',
    label: 'Percussion Sheet',
    ext: '.musicxml',
    description: 'Notation score for MuseScore, Finale, Sibelius & Dorico',
  },
];

const RANGE_OPTIONS: Array<{ id: DrumPatternRange; label: string; minBarsRequired: number }> = [
  { id: 'full', label: 'Full Song', minBarsRequired: 1 },
  { id: '4-bars', label: '4 Bars', minBarsRequired: 3 },
  { id: '2-bars', label: '2 Bars', minBarsRequired: 2 },
  { id: '1-bar', label: '1 Bar', minBarsRequired: 1 },
];

export const DrumPatternDownloadModal: React.FC<DrumPatternDownloadModalProps> = ({
  isOpen,
  project,
  drumTrack,
  activeBpm,
  onClose,
}) => {
  const detectedVoices = useMemo(
    () => (drumTrack ? getDetectedDrumVoices(drumTrack) : []),
    [drumTrack]
  );

  const totalBars = useMemo(
    () => (project ? getTotalDrumBars(project) : 1),
    [project]
  );

  const defaultBpm = useMemo(() => {
    if (!project) return 120;
    return Math.round(activeBpm || project.tempoBpm || project.detectedAudioBpm || 120);
  }, [project, activeBpm]);

  const songBpm = useMemo(() => {
    if (!project) return 120;
    return Math.round(project.detectedAudioBpm || project.tempoBpm || 120);
  }, [project]);

  const [format, setFormat] = useState<DrumExportFormat>('midi-single');
  const [range, setRange] = useState<DrumPatternRange>('full');
  const [quantizeTo16th, setQuantizeTo16th] = useState(true);
  const [exportBpm, setExportBpm] = useState(defaultBpm);
  const [includedVoices, setIncludedVoices] = useState<DrumVoiceId[]>([]);
  const [downloadedName, setDownloadedName] = useState<string | null>(null);

  // Sync defaults whenever modal opens or track changes
  useEffect(() => {
    if (!isOpen || !drumTrack) return;
    setExportBpm(defaultBpm);
    setIncludedVoices(detectedVoices.map((v) => v.id));
    setRange('full');
    setDownloadedName(null);
  }, [isOpen, drumTrack, defaultBpm, detectedVoices]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const exportPayload = useMemo(() => {
    if (!isOpen || !project || !drumTrack) return null;
    return generateDrumExportPayload(project, drumTrack, {
      format,
      range,
      quantizeTo16th,
      exportBpm,
      includedVoices,
    });
  }, [isOpen, project, drumTrack, format, range, quantizeTo16th, exportBpm, includedVoices]);

  const previewBodyText = useMemo(() => {
    if (!exportPayload) return '';
    const lines = exportPayload.previewText.split('\n');
    const firstBarIdx = lines.findIndex((l) => l.startsWith('Bar 1'));
    return firstBarIdx >= 0 ? lines.slice(firstBarIdx).join('\n') : exportPayload.previewText;
  }, [exportPayload]);

  if (!isOpen || !project || !drumTrack || !exportPayload) return null;

  const toggleVoice = (voiceId: DrumVoiceId) => {
    setDownloadedName(null);
    setIncludedVoices((prev) =>
      prev.includes(voiceId) ? prev.filter((id) => id !== voiceId) : [...prev, voiceId]
    );
  };

  const handleDownload = () => {
    if (includedVoices.length === 0 || exportPayload.hitCount === 0) return;
    const result = downloadDrumPattern(project, drumTrack, {
      format,
      range,
      quantizeTo16th,
      exportBpm,
      includedVoices,
    });
    setDownloadedName(result.fileName);
  };

  const canDownload = includedVoices.length > 0 && exportPayload.hitCount > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drum-export-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <h3
              id="drum-export-modal-title"
              className="text-base font-semibold text-slate-900"
            >
              Download Drum Pattern
            </h3>
            <p className="text-xs text-slate-500 font-mono tabular-nums truncate">
              <span className="font-sans text-slate-700 font-medium">{project.title}</span>
              {' · '}
              <span className="font-sans">{drumTrack.name}</span>
              {' · '}
              <span>{totalBars} bars</span>
              {' · '}
              <span>{drumTrack.notes.length} hits</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drum pattern download options"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto studio-scroll px-5 py-4 space-y-5">
          {/* Format Selection */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">Export Format</div>
            <div
              className="grid grid-cols-1 sm:grid-cols-2 gap-2"
              role="radiogroup"
              aria-label="Drum pattern export format"
            >
              {FORMAT_OPTIONS.map((opt) => {
                const selected = format === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setFormat(opt.id);
                      setDownloadedName(null);
                    }}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-indigo-50/70 border-indigo-600'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          selected ? 'text-indigo-900' : 'text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </span>
                      <span
                        className={`text-[11px] font-mono ${
                          selected ? 'text-indigo-700 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {opt.ext}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-snug">
                      {opt.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Range & Timing Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 border-t border-slate-100">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">Pattern Range</div>
              <div
                className="flex flex-wrap gap-1.5"
                role="group"
                aria-label="Drum pattern bar range"
              >
                {RANGE_OPTIONS.map((opt) => {
                  const disabledOpt = totalBars < opt.minBarsRequired;
                  const active = range === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={disabledOpt}
                      aria-pressed={active}
                      onClick={() => {
                        setRange(opt.id);
                        setDownloadedName(null);
                      }}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        active
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">Tempo &amp; Grid</span>
                {exportBpm !== songBpm && (
                  <button
                    type="button"
                    onClick={() => {
                      setExportBpm(songBpm);
                      setDownloadedName(null);
                    }}
                    className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 underline underline-offset-2 cursor-pointer"
                  >
                    Reset ({songBpm} BPM)
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      setExportBpm((b) => Math.max(40, b - 2));
                      setDownloadedName(null);
                    }}
                    aria-label="Decrease export BPM"
                    className="px-2 py-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <div className="px-2.5 py-1 border-x border-slate-200 flex items-center gap-1 text-xs font-mono tabular-nums">
                    <input
                      type="number"
                      min={40}
                      max={240}
                      value={exportBpm}
                      aria-label="Export BPM"
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          setExportBpm(Math.max(40, Math.min(240, Math.round(v))));
                          setDownloadedName(null);
                        }
                      }}
                      className="w-10 text-center font-semibold text-slate-900 bg-transparent focus:outline-none"
                    />
                    <span className="text-slate-500">BPM</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setExportBpm((b) => Math.min(240, b + 2));
                      setDownloadedName(null);
                    }}
                    aria-label="Increase export BPM"
                    className="px-2 py-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={quantizeTo16th}
                    onChange={(e) => {
                      setQuantizeTo16th(e.target.checked);
                      setDownloadedName(null);
                    }}
                    className="w-3.5 h-3.5 rounded accent-indigo-600 cursor-pointer"
                  />
                  <span>Quantize 16th grid</span>
                </label>
              </div>
            </div>
          </div>

          {/* Drum Voice Filter */}
          <div className="space-y-2 pt-1 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Include Drum Voices ({includedVoices.length}/{detectedVoices.length})
              </span>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setIncludedVoices(detectedVoices.map((v) => v.id));
                    setDownloadedName(null);
                  }}
                  className="font-medium text-indigo-600 hover:text-indigo-800 cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIncludedVoices([]);
                    setDownloadedName(null);
                  }}
                  className="font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {detectedVoices.map((voice) => {
                const checked = includedVoices.includes(voice.id);
                return (
                  <label
                    key={voice.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'bg-white border-slate-300 text-slate-900'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleVoice(voice.id)}
                        className="w-3.5 h-3.5 rounded accent-indigo-600 cursor-pointer shrink-0"
                      />
                      <span className="truncate font-medium">{voice.label}</span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                      {voice.count}
                    </span>
                  </label>
                );
              })}
            </div>

            {includedVoices.length === 0 ? (
              <div
                role="alert"
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
              >
                <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                <span>Select at least one drum voice to export.</span>
              </div>
            ) : exportPayload.hitCount === 0 ? (
              <div
                role="alert"
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900"
              >
                <AlertCircle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>No hits for the selected voices in this bar range. Try selecting Full Song or more voices.</span>
              </div>
            ) : null}
          </div>

          {/* Live Pattern Preview */}
          <div className="space-y-1.5 pt-1 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700">Pattern Preview</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {exportPayload.fileName} · {exportPayload.exportedBars}{' '}
                {exportPayload.exportedBars === 1 ? 'bar' : 'bars'} · {exportPayload.hitCount} hits
              </span>
            </div>
            <pre className="bg-slate-900 text-slate-100 rounded-lg p-3 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-48 studio-scroll">
              {previewBodyText}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs min-h-[18px] flex items-center">
            {downloadedName ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>Downloaded {downloadedName}</span>
              </span>
            ) : (
              <span className="text-slate-500">
                Channel 10 GM percussion · {exportBpm} BPM
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={!canDownload}
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Drum Pattern</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
