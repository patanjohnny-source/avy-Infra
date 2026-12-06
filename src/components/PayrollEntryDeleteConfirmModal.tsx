import React, { useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';

export interface PendingPayrollDeleteTarget {
  kind: 'advance' | 'settlement' | 'attendance';
  id: string;
  date?: string;
  employeeId?: string;
  title: string;
  summary: string;
  amountText?: string;
}

interface PayrollEntryDeleteConfirmModalProps {
  target: PendingPayrollDeleteTarget | null;
  onCancel: () => void;
  onConfirm: (target: PendingPayrollDeleteTarget) => Promise<void>;
}

export function PayrollEntryDeleteConfirmModal({
  target,
  onCancel,
  onConfirm,
}: PayrollEntryDeleteConfirmModalProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  if (!target) return null;

  const handleConfirm = async () => {
    setError('');
    setDeleting(true);
    try {
      await onConfirm(target);
      onCancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete entry.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payroll-del-title"
      data-testid="payroll-delete-confirm-modal"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-red-50/70">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
            <h3 id="payroll-del-title" className="text-sm font-semibold text-red-950">
              {target.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            aria-label="Cancel delete confirmation"
            className="p-1 text-slate-500 hover:text-slate-900 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
            <div className="font-medium text-slate-900">{target.summary}</div>
            {target.amountText && (
              <div className="font-mono font-bold text-red-700 text-sm">
                {target.amountText}
              </div>
            )}
          </div>

          <p className="text-slate-600 leading-relaxed">
            Removing this wrongly entered record immediately recalculates the employee&apos;s
            wages, advances, and net payable balance.
          </p>

          {error && (
            <div className="p-2.5 text-red-800 bg-red-50 border border-red-200 rounded font-medium">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onCancel}
              disabled={deleting}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={deleting}
              data-testid="confirm-delete-payroll-entry-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{deleting ? 'Deleting...' : 'Delete Entry'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
