import React from 'react';
import { AlertTriangle, CloudUpload, X } from 'lucide-react';

export interface WorkspaceConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'primary' | 'danger';
  items?: string[];
  onConfirm: () => Promise<void> | void;
}

interface WorkspaceConfirmModalProps {
  action: WorkspaceConfirmAction | null;
  isBusy: boolean;
  onCancel: () => void;
  onExecute: () => void;
}

export const WorkspaceConfirmModal: React.FC<WorkspaceConfirmModalProps> = ({
  action,
  isBusy,
  onCancel,
  onExecute,
}) => {
  if (!action) return null;

  const isDanger = action.tone === 'danger';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="workspace-confirm-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isDanger ? 'bg-red-50 text-red-600' : 'bg-indigo-50 text-indigo-600'
              }`}
            >
              {isDanger ? (
                <AlertTriangle className="w-4 h-4" />
              ) : (
                <CloudUpload className="w-4 h-4" />
              )}
            </div>
            <h3
              id="workspace-confirm-title"
              className="text-sm font-semibold text-slate-900"
            >
              {action.title}
            </h3>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer disabled:opacity-50"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 text-sm text-slate-600 leading-relaxed">
          <p>{action.description}</p>
          {action.items && action.items.length > 0 && (
            <ul className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs font-mono text-slate-700">
              {action.items.map((item, idx) => (
                <li key={idx} className="truncate">
                  {item}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onExecute}
            className={`px-4 py-2 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
              isDanger
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {isBusy ? 'Working...' : action.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
