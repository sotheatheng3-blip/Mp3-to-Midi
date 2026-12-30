import React, { useState } from 'react';
import {
  Cloud,
  ExternalLink,
  FileAudio,
  FolderOpen,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Sheet,
  Trash2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  CatalogEntryRow,
  CatalogSpreadsheetInfo,
  DriveAudioFile,
  DriveFolderInfo,
} from '../utils/googleDriveSheets';
import { GoogleSignInButton } from './GoogleSignInButton';

interface GoogleWorkspacePanelProps {
  user: User | null;
  hasToken: boolean;
  isSigningIn: boolean;
  isLoadingData: boolean;
  importingDriveFileId: string | null;
  folderInfo: DriveFolderInfo | null;
  spreadsheetInfo: CatalogSpreadsheetInfo | null;
  driveFiles: DriveAudioFile[];
  catalogRows: CatalogEntryRow[];
  workspaceNotice: string | null;
  workspaceError: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onRefresh: (searchQuery?: string) => void;
  onImportDriveAudio: (file: DriveAudioFile) => void;
  onRequestDeleteDriveFile: (file: DriveAudioFile) => void;
  onRequestClearCatalogRow: (row: CatalogEntryRow) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatIsoDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const GoogleWorkspacePanel: React.FC<GoogleWorkspacePanelProps> = ({
  user,
  hasToken,
  isSigningIn,
  isLoadingData,
  importingDriveFileId,
  folderInfo,
  spreadsheetInfo,
  driveFiles,
  catalogRows,
  workspaceNotice,
  workspaceError,
  onSignIn,
  onSignOut,
  onRefresh,
  onImportDriveAudio,
  onRequestDeleteDriveFile,
  onRequestClearCatalogRow,
}) => {
  const [activeTab, setActiveTab] = useState<'drive' | 'sheets'>('drive');
  const [searchQuery, setSearchQuery] = useState('');

  return (
    <section
      id="google-workspace"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      aria-label="Google Drive and Google Sheets connection"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Cloud className="w-4 h-4 text-indigo-600 shrink-0" />
            <h3>Google Drive &amp; Google Sheets</h3>
          </div>
          <p className="text-xs text-slate-500">
            {hasToken && user
              ? `Connected as ${user.displayName || user.email || 'Google user'} · Import audio from Drive and sync MIDI logs to Sheets`
              : user
                ? `Signed in as ${user.email || user.displayName}. Reconnect to access your Google Drive files and Sheets catalog.`
                : 'Sign in with Google to import large audio files from Google Drive, save MIDI & sheet music exports to Drive, and log tracks in Google Sheets.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasToken ? (
            <>
              {folderInfo && (
                <a
                  href={folderInfo.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Drive Folder</span>
                  <ExternalLink className="w-3 h-3 text-slate-400" />
                </a>
              )}

              {spreadsheetInfo && (
                <a
                  href={spreadsheetInfo.spreadsheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Sheet className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Open Sheet</span>
                  <ExternalLink className="w-3 h-3 text-emerald-600" />
                </a>
              )}

              <button
                type="button"
                disabled={isLoadingData}
                onClick={() => onRefresh(searchQuery)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </>
          ) : (
            <GoogleSignInButton
              onClick={onSignIn}
              disabled={isSigningIn}
              label={
                isSigningIn
                  ? 'Connecting...'
                  : user
                    ? 'Reconnect Google Drive & Sheets'
                    : 'Sign in with Google'
              }
            />
          )}
        </div>
      </div>

      {workspaceError && (
        <div className="px-5 py-3 bg-red-50 border-b border-red-200 text-xs text-red-800">
          {workspaceError}
        </div>
      )}

      {workspaceNotice && (
        <div className="px-5 py-3 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-900">
          {workspaceNotice}
        </div>
      )}

      {!hasToken ? (
        <div className="px-5 py-6 grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50/60 text-xs text-slate-600">
          <div className="flex items-start gap-2.5">
            <FolderOpen className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-800">Google Drive Audio Import &amp; Backup</div>
              <p className="mt-0.5 leading-relaxed">
                Pick MP3, WAV, M4A, OGG, AIFF, or AAC files directly from your Google Drive and save transcribed <code>.mid</code>, <code>.musicxml</code>, and audio files into a dedicated Drive folder.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <Sheet className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-800">Google Sheets Transcription Catalog</div>
              <p className="mt-0.5 leading-relaxed">
                Automatically log each converted song&apos;s title, BPM, key signature, time signature, detected instruments, and direct Drive file links into your spreadsheet.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div>
          {/* Sub-navigation & Search */}
          <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('drive')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  activeTab === 'drive'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Drive Audio Files ({driveFiles.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('sheets')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  activeTab === 'sheets'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Google Sheets Catalog ({catalogRows.length})
              </button>
            </div>

            {activeTab === 'drive' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onRefresh(searchQuery);
                }}
                className="flex items-center gap-1.5"
              >
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search Drive audio..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500 w-48 sm:w-56"
                  />
                </div>
                <button
                  type="submit"
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg cursor-pointer"
                >
                  Find
                </button>
              </form>
            )}
          </div>

          {activeTab === 'drive' ? (
            driveFiles.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                {isLoadingData
                  ? 'Loading audio files from Google Drive...'
                  : 'No audio files found in your Google Drive matching this filter. Upload MP3, WAV, M4A, OGG, AIFF, or AAC files to Drive or convert a track to back it up here.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto studio-scroll">
                {driveFiles.map((file) => {
                  const isImporting = importingDriveFileId === file.id;
                  const tooLarge = file.sizeBytes > 150 * 1024 * 1024;
                  return (
                    <div
                      key={file.id}
                      className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <FileAudio className="w-4 h-4 text-indigo-600 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {file.name}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-1.5">
                            <span>{formatBytes(file.sizeBytes)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans">{formatIsoDate(file.modifiedTime)}</span>
                            {tooLarge && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-sans text-amber-700">Over 150 MB limit</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {file.webViewLink && (
                          <a
                            href={file.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
                          >
                            View
                          </a>
                        )}
                        <button
                          type="button"
                          disabled={isImporting || Boolean(importingDriveFileId) || tooLarge}
                          onClick={() => onImportDriveAudio(file)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {isImporting && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{isImporting ? 'Importing...' : 'Import & Convert'}</span>
                        </button>
                        <button
                          type="button"
                          title="Delete file from Google Drive"
                          onClick={() => onRequestDeleteDriveFile(file)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : catalogRows.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              {isLoadingData
                ? 'Reading Google Sheets catalog...'
                : 'No transcriptions logged in your Google Sheets catalog yet. Open a converted song in the studio and click "Save to Drive & Sheets".'}
            </div>
          ) : (
            <div className="overflow-x-auto max-h-72 overflow-y-auto studio-scroll">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <tr>
                    <th className="px-4 py-2.5">Song</th>
                    <th className="px-3 py-2.5">BPM</th>
                    <th className="px-3 py-2.5">Key</th>
                    <th className="px-3 py-2.5">Tracks</th>
                    <th className="px-3 py-2.5">Drive Exports</th>
                    <th className="px-3 py-2.5 text-right">Row</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {catalogRows.map((row) => (
                    <tr key={row.rowNumber} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 max-w-[220px]">
                        <div className="font-semibold text-slate-900 truncate">{row.title}</div>
                        <div className="text-[11px] text-slate-500 truncate">{row.fileName}</div>
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700">
                        {row.bpm || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {row.keySignature || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 max-w-[180px] truncate" title={row.instruments}>
                        {row.trackCount ? `${row.trackCount} (${row.noteCount || 0} notes)` : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {row.midiLink && (
                            <a
                              href={row.midiLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-indigo-600 hover:underline font-medium"
                            >
                              MIDI
                            </a>
                          )}
                          {row.sheetMusicLink && (
                            <a
                              href={row.sheetMusicLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-indigo-600 hover:underline font-medium"
                            >
                              MusicXML
                            </a>
                          )}
                          {row.audioLink && (
                            <a
                              href={row.audioLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-slate-600 hover:underline"
                            >
                              Audio
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          title="Clear this row from Google Sheets"
                          onClick={() => onRequestClearCatalogRow(row)}
                          className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
