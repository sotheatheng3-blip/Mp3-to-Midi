import React from 'react';
import { HardDrive, FolderOpen, Download, Trash2, Play, ShieldCheck, AlertCircle, CloudUpload } from 'lucide-react';
import type {
  DirectoryHandleLike,
  LocalDriveRecord,
  StorageQuotaInfo,
} from '../utils/localDriveStorage';
import { formatDurationShort } from '../utils/musicTheory';
import { downloadMidiFile } from '../utils/midiExporter';

interface LocalDrivePanelProps {
  records: LocalDriveRecord[];
  quota: StorageQuotaInfo | null;
  linkedFolder: DirectoryHandleLike | null;
  folderNotice: string | null;
  isLoadingRecordId: string | null;
  onConnectFolder: () => void;
  onRequestPersist: () => void;
  onOpenRecord: (record: LocalDriveRecord) => void;
  onSaveRecordToFolder: (record: LocalDriveRecord) => void;
  onSyncRecordToCloud?: (record: LocalDriveRecord) => void;
  onDeleteRecord: (id: string) => void;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const LocalDrivePanel: React.FC<LocalDrivePanelProps> = ({
  records,
  quota,
  linkedFolder,
  folderNotice,
  isLoadingRecordId,
  onConnectFolder,
  onRequestPersist,
  onOpenRecord,
  onSaveRecordToFolder,
  onSyncRecordToCloud,
  onDeleteRecord,
}) => {
  const usagePct =
    quota && quota.quotaBytes > 0
      ? Math.min(100, Math.max(0.5, (quota.usageBytes / quota.quotaBytes) * 100))
      : 0;

  return (
    <section
      id="local-drive"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      aria-label="Local drive storage"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <HardDrive className="w-4 h-4 text-indigo-600 shrink-0" />
            <h3>Local Drive Storage</h3>
          </div>
          <p className="text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-1.5">
            {quota ? (
              <>
                <span>{formatSize(quota.usageBytes)} used</span>
                <span aria-hidden="true">·</span>
                <span>{formatSize(quota.quotaBytes)} local quota</span>
                <span aria-hidden="true">·</span>
                <span className="font-sans">
                  {quota.backend === 'opfs' ? 'OPFS Local Disk' : 'IndexedDB Local Store'}
                </span>
                {quota.persisted && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans text-emerald-700 font-medium">Persistent</span>
                  </>
                )}
              </>
            ) : (
              <span>Checking local drive space...</span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {quota && !quota.persisted && (
            <button
              type="button"
              onClick={onRequestPersist}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Keep Persistent</span>
            </button>
          )}

          <button
            type="button"
            onClick={onConnectFolder}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              linkedFolder
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>
              {linkedFolder ? `Linked Folder: ${linkedFolder.name}` : 'Link Local Folder'}
            </span>
          </button>
        </div>
      </div>

      {/* Real Browser Local Quota Bar */}
      {quota && quota.quotaBytes > 0 && (
        <div className="px-5 py-2 bg-slate-50 border-b border-slate-200">
          <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-indigo-600 transition-all"
              style={{ width: `${usagePct}%` }}
            />
          </div>
        </div>
      )}

      {folderNotice && (
        <div className="px-5 py-3 bg-amber-50 border-b border-amber-200 flex items-start gap-2 text-xs text-amber-900">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>{folderNotice}</span>
        </div>
      )}

      {/* Saved Files List */}
      {records.length === 0 ? (
        <div className="px-5 py-8 text-center space-y-1.5">
          <p className="text-sm font-medium text-slate-800">
            No saved audio files on local drive yet
          </p>
          <p className="text-xs text-slate-500 max-w-xl mx-auto leading-relaxed">
            When you convert an audio file (up to 150 MB), StemScore automatically stores the audio file and its transcribed MIDI &amp; sheet music tracks on your local drive so you can reopen or export them anytime.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {records.map((rec) => {
            const loading = isLoadingRecordId === rec.id;
            return (
              <div
                key={rec.id}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {rec.title}
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-sans truncate max-w-[200px]">{rec.fileName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatSize(rec.fileSizeBytes)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDurationShort(rec.durationSeconds)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{rec.tempoBpm} BPM</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans">{rec.trackCount} tracks</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => onOpenRecord(rec)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>{loading ? 'Loading...' : 'Open Studio'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadMidiFile(rec.project)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>.mid</span>
                  </button>

                  {linkedFolder && (
                    <button
                      type="button"
                      onClick={() => onSaveRecordToFolder(rec)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Save to Folder</span>
                    </button>
                  )}

                  {onSyncRecordToCloud && (
                    <button
                      type="button"
                      onClick={() => onSyncRecordToCloud(rec)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CloudUpload className="w-3.5 h-3.5" />
                      <span>Drive &amp; Sheets</span>
                    </button>
                  )}

                  <button
                    type="button"
                    title="Delete from local drive to free space"
                    onClick={() => onDeleteRecord(rec.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
