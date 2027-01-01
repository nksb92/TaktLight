import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { clampMenuCoords } from "./ContextMenu";

export type PopoverPlacement =
  | "bottom-start"
  | "bottom-end"
  | "top-start"
  | "top-end";

export interface PopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRef?: RefObject<HTMLElement | null>;
  placement?: PopoverPlacement;
  offset?: number;
  x?: number;
  y?: number;
  className?: string;
  paddingClassName?: string;
  testId?: string;
  role?: string;
  ariaLabel?: string;
  id?: string;
  children: ReactNode;
}

export function computePopoverCoords(opts: {
  anchorRect?: DOMRect | null;
  x?: number;
  y?: number;
  placement: PopoverPlacement;
  offset: number;
  popW: number;
  popH: number;
}): { left: number; top: number } {
  const { anchorRect, x, y, placement, offset, popW, popH } = opts;
  const vh = typeof window !== "undefined" ? window.innerHeight || 720 : 720;

  if (anchorRect) {
    const rawLeft = placement.endsWith("end")
      ? anchorRect.right - popW
      : anchorRect.left;
    let rawTop = placement.startsWith("top")
      ? anchorRect.top - popH - offset
      : anchorRect.bottom + offset;

    if (
      placement.startsWith("bottom") &&
      rawTop + popH > vh - 8 &&
      anchorRect.top - popH - offset >= 8
    ) {
      rawTop = anchorRect.top - popH - offset;
    } else if (
      placement.startsWith("top") &&
      rawTop < 8 &&
      anchorRect.bottom + offset + popH <= vh - 8
    ) {
      rawTop = anchorRect.bottom + offset;
    }

    return clampMenuCoords(rawLeft, rawTop, popW, popH);
  }

  return clampMenuCoords(x ?? 8, y ?? 8, popW, popH);
}

export function Popover({
  open,
  onClose,
  anchorRef,
  placement = "bottom-start",
  offset = 4,
  x,
  y,
  className = "",
  paddingClassName = "p-2.5",
  testId,
  role,
  ariaLabel,
  id,
  children,
}: PopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>(() =>
    computePopoverCoords({
      anchorRect: anchorRef?.current?.getBoundingClientRect() ?? null,
      x,
      y,
      placement,
      offset,
      popW: 240,
      popH: 180,
    }),
  );

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const popRect = popoverRef.current?.getBoundingClientRect();
      const anchorRect = anchorRef?.current?.getBoundingClientRect() ?? null;
      const popW = popRect && popRect.width > 0 ? popRect.width : 240;
      const popH = popRect && popRect.height > 0 ? popRect.height : 180;
      setPos(
        computePopoverCoords({
          anchorRect,
          x,
          y,
          placement,
          offset,
          popW,
          popH,
        }),
      );
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, anchorRef, placement, offset, x, y]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      const target = e.target;
      if (target instanceof Node) {
        if (popoverRef.current?.contains(target)) return;
        if (anchorRef?.current?.contains(target)) return;
      }
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("mousedown", onOutside);
    window.addEventListener("pointerdown", onOutside);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onOutside);
      window.removeEventListener("pointerdown", onOutside);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  return (
    <div
      ref={popoverRef}
      id={id}
      role={role}
      aria-label={ariaLabel}
      data-testid={testId}
      onMouseDown={(e: ReactMouseEvent) => e.stopPropagation()}
      onPointerDown={(e: ReactPointerEvent) => e.stopPropagation()}
      onClick={(e: ReactMouseEvent) => e.stopPropagation()}
      style={{ left: pos.left, top: pos.top }}
      className={`fixed z-50 bg-slate-dark border border-steel rounded-panel shadow-2xl ${paddingClassName} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
