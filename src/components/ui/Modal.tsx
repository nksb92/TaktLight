import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useModalA11y } from "../../lib/useModalA11y";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  ariaLabel?: string;
  icon?: ReactNode;
  headerRight?: ReactNode;
  footer?: ReactNode;
  testId?: string;
  closeAriaLabel?: string;
  maxWidthClassName?: string;
  bodyClassName?: string;
  backdropClose?: boolean;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  ariaLabel,
  icon,
  headerRight,
  footer,
  testId,
  closeAriaLabel,
  maxWidthClassName = "max-w-md",
  bodyClassName = "p-4",
  backdropClose = true,
  children,
}: ModalProps) {
  const dialogRef = useModalA11y(open, onClose);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-void/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (backdropClose && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? title}
        data-testid={testId}
        className={`w-full ${maxWidthClassName} bg-slate-dark border border-steel rounded-panel shadow-2xl flex flex-col overflow-hidden`}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-slate border-b border-steel">
          <div className="flex items-center gap-2 font-mono text-xs font-semibold text-frost min-w-0">
            {icon}
            <span className="truncate">{title}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {headerRight}
            <button
              type="button"
              aria-label={closeAriaLabel ?? `Close ${title}`}
              onClick={onClose}
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className={bodyClassName}>{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 px-4 py-3 bg-slate border-t border-steel">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

