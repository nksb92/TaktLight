import { AlertTriangle, X } from "lucide-react";
import { useModalA11y } from "../lib/useModalA11y";

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = true,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialogRef = useModalA11y(open, onCancel);
  if (!open) return null;

  return (
    <div
      data-testid="confirm-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="fixed inset-0 z-50 bg-void/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="confirm-modal"
        className="w-full max-w-md bg-slate-dark border border-steel rounded-panel shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 bg-pitch border-b border-steel">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${destructive ? "text-signal" : "text-ember"}`}
            />
            <h2 className="font-sans text-sm font-semibold text-frost">
              {title}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close confirmation dialog"
            onClick={onCancel}
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost hover:border-fog"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="px-4 py-3.5 text-xs font-sans text-mist leading-relaxed">
          {message}
        </div>

        <div className="px-4 py-2.5 bg-pitch border-t border-steel flex items-center justify-end gap-2">
          <button
            type="button"
            data-testid="confirm-modal-cancel-btn"
            onClick={onCancel}
            className="h-8 inline-flex items-center justify-center px-3 rounded border border-steel bg-ink text-mist hover:border-fog hover:text-frost font-mono text-xs"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid="confirm-modal-confirm-btn"
            onClick={onConfirm}
            className={`h-8 inline-flex items-center justify-center px-3 rounded border font-mono text-xs font-semibold text-frost ${
              destructive
                ? "bg-signal/85 border-signal hover:bg-signal"
                : "bg-ember border-ember hover:bg-burnt"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
