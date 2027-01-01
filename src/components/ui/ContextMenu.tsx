import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export interface ContextMenuProps {
  x: number;
  y: number;
  onClose: () => void;
  testId?: string;
  minWidthClassName?: string;
  children: ReactNode;
}

export function clampMenuCoords(
  x: number,
  y: number,
  menuW: number,
  menuH: number,
): { left: number; top: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth || 1280 : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight || 720 : 720;
  return {
    left: Math.max(8, Math.min(x, vw - Math.max(160, menuW) - 8)),
    top: Math.max(8, Math.min(y, vh - Math.max(48, menuH) - 8)),
  };
}

export function ContextMenu({
  x,
  y,
  onClose,
  testId,
  minWidthClassName = "min-w-[190px]",
  children,
}: ContextMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState(() => clampMenuCoords(x, y, 210, 220));

  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect();
    setPos(
      clampMenuCoords(
        x,
        y,
        rect && rect.width > 0 ? rect.width : 210,
        rect && rect.height > 0 ? rect.height : 220,
      ),
    );
  }, [x, y]);

  useEffect(() => {
    const onPointerOrClick = (e: Event) => {
      const target = e.target;
      if (
        ref.current &&
        target instanceof Node &&
        ref.current.contains(target)
      ) {
        return;
      }
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("mousedown", onPointerOrClick);
    window.addEventListener("click", onPointerOrClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerOrClick);
      window.removeEventListener("click", onPointerOrClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      data-testid={testId}
      onClick={(e: ReactMouseEvent) => e.stopPropagation()}
      onContextMenu={(e: ReactMouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{ left: pos.left, top: pos.top }}
      className={`fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 ${minWidthClassName} font-mono text-xs flex flex-col select-none`}
    >
      {children}
    </div>
  );
}

export interface ContextMenuItemProps {
  onClick: () => void;
  icon?: ReactNode;
  shortcut?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  testId?: string;
  ariaLabel?: string;
  title?: string;
  children: ReactNode;
}

export function ContextMenuItem({
  onClick,
  icon,
  shortcut,
  danger = false,
  disabled = false,
  testId,
  ariaLabel,
  title,
  children,
}: ContextMenuItemProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`h-7 w-full px-3 inline-flex items-center justify-between gap-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:bg-ink disabled:opacity-40 disabled:cursor-not-allowed ${
        danger
          ? "text-signal hover:bg-ink"
          : "text-mist hover:bg-ink hover:text-frost"
      }`}
    >
      <span className="inline-flex items-center gap-2 min-w-0 truncate">
        {icon !== undefined && (
          <span className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0">
            {icon}
          </span>
        )}
        <span className="truncate">{children}</span>
      </span>
      {shortcut !== undefined && (
        <span className="text-[10px] text-fog shrink-0">{shortcut}</span>
      )}
    </button>
  );
}

export function ContextMenuSeparator() {
  return <div role="separator" className="my-1 border-t border-steel/60" />;
}

export function ContextMenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-3 py-1 text-[9px] uppercase tracking-wider text-fog">
      {children}
    </div>
  );
}

export function createTouchLongPressHandlers(
  onOpen: (x: number, y: number) => void,
  holdMs = 450,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let startX = 0;
  let startY = 0;
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.pointerType !== "touch") return;
      clear();
      startX = e.clientX;
      startY = e.clientY;
      timer = setTimeout(() => {
        timer = null;
        onOpen(startX, startY);
      }, holdMs);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (timer === null) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
        clear();
      }
    },
    onPointerUp: clear,
    onPointerCancel: clear,
  };
}
