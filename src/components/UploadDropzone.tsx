import React, { useState } from 'react';
import { Music2, Sliders, FileText } from 'lucide-react';
import type { TranscriptionProject } from '../types/midi';
import { DEMO_CLIP_PRESETS, synthesizeDemoWavFile } from '../utils/demoAudioGenerator';
import { detectAudioBpm } from '../utils/musicTheory';
import {
  validateAudioDuration,
  validateAudioFileMeta,
} from '../utils/audioValidation';
import type { UploadProgressState } from '../utils/audioUpload';
import { AudioFileUploader, probeAudioFile } from './AudioFileUploader';
import { ConverterPreview } from './ConverterPreview';

export { probeAudioFile };

interface UploadDropzoneProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  isProcessing: boolean;
  progressStage: string;
  uploadProgress?: UploadProgressState | null;
  selectedFileMeta: { name: string; sizeBytes: number; durationSeconds: number } | null;
  errorMessage: string | null;
  onFileAccepted: (
    file: File,
    decodedBuffer: AudioBuffer | null,
    durationSeconds: number,
    detectedAudioBpm?: number | null
  ) => void;
  onValidationError: (msg: string) => void;
  onClearError?: () => void;
  onCancelUpload?: () => void;
  canRetry?: boolean;
  onRetry?: () => void;
  onOpenPreviewStudio: (project: TranscriptionProject, audioBuffer: AudioBuffer | null) => void;
  localDrivePanel?: React.ReactNode;
  googleWorkspacePanel?: React.ReactNode;
}

export const UploadDropzone: React.FC<UploadDropzoneProps> = ({
  fileInputRef,
  isProcessing,
  progressStage,
  uploadProgress = null,
  selectedFileMeta,
  errorMessage,
  onFileAccepted,
  onValidationError,
  onClearError,
  onCancelUpload,
  canRetry = false,
  onRetry,
  onOpenPreviewStudio,
  localDrivePanel,
  googleWorkspacePanel,
}) => {
  const [probingFile, setProbingFile] = useState(false);
  const [generatingDemoId, setGeneratingDemoId] = useState<string | null>(null);

  const handleLoadDemo = async (presetId: string) => {
    if (isProcessing || probingFile || generatingDemoId) return;
    setGeneratingDemoId(presetId);
    onClearError?.();
    try {
      const wavFile = await synthesizeDemoWavFile(presetId);
      const metaCheck = validateAudioFileMeta({
        name: wavFile.name,
        size: wavFile.size,
        type: wavFile.type,
      });
      if (!metaCheck.ok) {
        onValidationError(`${metaCheck.error.title}: ${metaCheck.error.message}`);
        return;
      }
      const { buffer, duration } = await probeAudioFile(wavFile);
      const durationCheck = validateAudioDuration(wavFile.name, duration);
      if (!durationCheck.ok) {
        onValidationError(`${durationCheck.error.title}: ${durationCheck.error.message}`);
        return;
      }
      const detectedBpm = buffer ? detectAudioBpm(buffer) : null;
      onFileAccepted(wavFile, buffer, duration, detectedBpm);
    } catch {
      onValidationError('Failed to synthesize demo WAV audio.');
    } finally {
      setGeneratingDemoId(null);
    }
  };

  return (
    <div id="top" className="max-w-[1200px] mx-auto px-6 py-10 md:py-12 space-y-8">
      {/* Studio Intro Row */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="max-w-2xl">
          <p className="text-sm font-medium text-indigo-600 mb-2">
            Audio to MIDI &amp; Music Sheet Studio
          </p>
          <h1
            className="text-3xl lg:text-[2.5rem] font-bold tracking-tight text-slate-900 leading-[1.12]"
            style={{ textWrap: 'balance' }}
          >
            Turn any recording into separate MIDI tracks and sheet music
          </h1>
        </div>

        <div className="lg:text-right space-y-1 text-xs text-slate-600 shrink-0">
          <div className="font-mono font-medium text-slate-800">
            MP3 · WAV · OGG · AIFF · M4A · AAC
          </div>
          <div className="font-mono text-slate-500 tabular-nums">
            Under 5 min (&lt;300s) · Max 150 MB
          </div>
        </div>
      </section>

      {/* Preview Piano Roll & Sound Playback directly over the MIDI Converter */}
      <ConverterPreview
        disabled={isProcessing || probingFile}
        onOpenFullStudio={onOpenPreviewStudio}
      />

      {/* Primary MIDI Converter Dropzone */}
      <section id="uploader" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">
            Convert Your Audio File
          </h2>
          <span className="text-xs text-slate-500">
            AI creates a separate MIDI track for each detected instrument
          </span>
        </div>

        <div>
          <AudioFileUploader
            fileInputRef={fileInputRef}
            isProcessing={isProcessing}
            progressStage={progressStage}
            uploadProgress={uploadProgress}
            selectedFileMeta={selectedFileMeta}
            errorMessage={errorMessage}
            onFileAccepted={onFileAccepted}
            onValidationError={onValidationError}
            onClearError={onClearError}
            onCancelUpload={onCancelUpload}
            canRetry={canRetry}
            onRetry={onRetry}
            onBusyChange={setProbingFile}
          />

          {/* Synthesized real WAV test clips */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs font-medium text-slate-500">
              No file ready? Generate &amp; transcribe a studio WAV sample:
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {DEMO_CLIP_PRESETS.map((preset) => {
                const busy = generatingDemoId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isProcessing || probingFile || Boolean(generatingDemoId)}
                    onClick={() => void handleLoadDemo(preset.id)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    title={preset.subtitle}
                  >
                    {busy ? 'Synthesizing...' : preset.title}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {googleWorkspacePanel}

      {localDrivePanel}

      {/* Capabilities & Workflow */}
      <section id="workflow" className="mt-16 pt-12 border-t border-slate-200">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <Music2 className="w-4 h-4 text-indigo-600 shrink-0" />
              <h3>Real transcriptions: Hear audio become MIDI</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Open the synchronized piano roll with your original audio waveform overlaid above the grid. Switch instantly between Original Audio, MIDI Synth, or a 50/50 Blend to verify every note against the recording.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <Sliders className="w-4 h-4 text-indigo-600 shrink-0" />
              <h3>From a full song to separate MIDI tracks</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              AI separates piano, guitar, bass, vocals, strings, and percussion into dedicated tracks. Click Solo on any instrument in the mixer or piano roll to hear it in isolation, then turn off Solo to hear it in the mix.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
              <h3>Engraved music sheet &amp; multi-track export</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Inspect your transcription as engraved sheet music with treble, bass, grand, or percussion staves synced to playback. Print directly to PDF or download standard multi-track .mid and .musicxml files.
            </p>
          </div>
        </div>
      </section>

      {/* Formats & Specifications */}
      <section id="formats" className="mt-14 pt-10 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-10">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Accepted Audio Inputs</h3>
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-sm">
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Compressed Lossy</span>
              <span className="font-mono text-xs text-slate-600">MP3 · M4A · AAC · OGG</span>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Uncompressed PCM</span>
              <span className="font-mono text-xs text-slate-600">WAV · AIFF (.aif / .aiff)</span>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Output Deliverables</span>
              <span className="font-mono text-xs text-slate-600">SMF Type 1 (.mid) · MusicXML · PDF</span>
            </div>
          </div>
        </div>

        <div id="specifications">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Studio Specifications</h3>
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-sm">
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Maximum Audio Duration</span>
              <span className="font-mono text-xs text-slate-600 tabular-nums">Under 5 minutes (&lt;300 seconds)</span>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Maximum File Size</span>
              <span className="font-mono text-xs text-slate-600 tabular-nums">150 MB</span>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">MIDI Resolution</span>
              <span className="font-mono text-xs text-slate-600 tabular-nums">480 PPQN · 16 Channels</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
