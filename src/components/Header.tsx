import React from 'react';

interface HeaderProps {
  hasProject: boolean;
  onNewUpload: () => void;
  onNavigateSection: (sectionId: string) => void;
  hasWorkspaceToken?: boolean;
  workspaceUserLabel?: string | null;
  onWorkspaceAction?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  hasProject,
  onNewUpload,
  onNavigateSection,
  hasWorkspaceToken = false,
  workspaceUserLabel = null,
  onWorkspaceAction,
}) => {
  return (
    <header className="w-full bg-white border-b border-slate-200 sticky top-0 z-30 no-print">
      <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => onNavigateSection('top')}
          className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-600 rounded"
        >
          StemScore
        </button>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => onNavigateSection('uploader')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Converter
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('workflow')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            How It Works
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('formats')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Formats
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('specifications')}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Specifications
          </button>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          {onWorkspaceAction && (
            <button
              type="button"
              onClick={onWorkspaceAction}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                hasWorkspaceToken
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
              }`}
              title={
                hasWorkspaceToken && workspaceUserLabel
                  ? `Connected to Drive & Sheets (${workspaceUserLabel})`
                  : 'Connect Google Drive & Google Sheets'
              }
            >
              <span>{hasWorkspaceToken ? 'Drive & Sheets Connected' : 'Drive & Sheets'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onNewUpload}
            className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 active:bg-indigo-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            {hasProject ? 'New Transcription' : 'Select Audio File'}
          </button>
        </div>
      </div>
    </header>
  );
};
