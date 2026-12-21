import React from 'react';
import { CheckCircle2, AlertTriangle, AlertCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title?: string;
  message: string;
}

interface ToastProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-32px)] pointer-events-none"
    >
      {toasts.map((toast) => {
        let icon = <Info className="w-4 h-4 text-[var(--accent-hover)] shrink-0 mt-0.5" />;

        if (toast.type === 'success') {
          icon = <CheckCircle2 className="w-4 h-4 text-[var(--status-running)] shrink-0 mt-0.5" />;
        } else if (toast.type === 'error') {
          icon = <AlertCircle className="w-4 h-4 text-[var(--status-danger)] shrink-0 mt-0.5" />;
        } else if (toast.type === 'warning') {
          icon = <AlertTriangle className="w-4 h-4 text-[var(--status-warning)] shrink-0 mt-0.5" />;
        }

        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start gap-2.5 px-3 py-2.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
          >
            {icon}
            <div className="flex-1 min-w-0">
              {toast.title && (
                <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                  {toast.title}
                </div>
              )}
              <div className="text-[12px] text-[var(--text-secondary)] whitespace-pre-line leading-snug">
                {toast.message}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Bildirimi kapat"
              className="w-5 h-5 rounded-[4px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
