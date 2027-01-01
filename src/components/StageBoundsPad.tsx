import { type PointerEvent, useRef, useState } from "react";
import {
  sanitizeStageBounds,
  type StageBounds,
} from "../lib/movingHeadLogic";

export type SafeZoneHandleKind =
  | "pan_min"
  | "pan_max"
  | "tilt_min"
  | "tilt_max"
  | "nw"
  | "ne"
  | "sw"
  | "se";

interface SafeZoneSvgOverlayProps {
  bounds: StageBounds;
  interactive?: boolean;
  onChangeBounds?: (next: StageBounds) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Renders the StageBounds safe-zone rectangle (dimmed out-of-bounds exclusion curtains,
 * crisp safe-zone border, invert/swap indicators, and optional draggable limit handles)
 * inside a `viewBox="0 0 1000 1000"` XY Pad SVG coordinate system.
 */
export function StageBoundsOverlayLayer({
  bounds,
  interactive = true,
  onChangeBounds,
  containerRef,
}: SafeZoneSvgOverlayProps) {
  const safe = sanitizeStageBounds(bounds);
  const [draggingHandle, setDraggingHandle] =
    useState<SafeZoneHandleKind | null>(null);
  const activeHandleRef = useRef<SafeZoneHandleKind | null>(null);

  const x0 = safe.pan_min * 1000;
  const x1 = safe.pan_max * 1000;
  const y0 = (1 - safe.tilt_max) * 1000;
  const y1 = (1 - safe.tilt_min) * 1000;
  const boxW = Math.max(2, x1 - x0);
  const boxH = Math.max(2, y1 - y0);
  const midX = (x0 + x1) / 2;
  const midY = (y0 + y1) / 2;

  const updateFromPointer = (
    handle: SafeZoneHandleKind,
    clientX: number,
    clientY: number,
  ) => {
    if (
      !onChangeBounds ||
      !containerRef.current ||
      !Number.isFinite(clientX) ||
      !Number.isFinite(clientY)
    )
      return;
    const rect = containerRef.current.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 100;
    const h = rect.height > 0 ? rect.height : 100;
    const pan = Math.max(0, Math.min(1, (clientX - rect.left) / w));
    const tilt = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / h));
    const minGap = 0.02;

    const next: StageBounds = { ...safe };
    if (handle === "pan_min" || handle === "nw" || handle === "sw") {
      next.pan_min = Math.min(pan, Math.max(0, safe.pan_max - minGap));
    }
    if (handle === "pan_max" || handle === "ne" || handle === "se") {
      next.pan_max = Math.max(pan, Math.min(1, safe.pan_min + minGap));
    }
    if (handle === "tilt_min" || handle === "sw" || handle === "se") {
      next.tilt_min = Math.min(tilt, Math.max(0, safe.tilt_max - minGap));
    }
    if (handle === "tilt_max" || handle === "nw" || handle === "ne") {
      next.tilt_max = Math.max(tilt, Math.min(1, safe.tilt_min + minGap));
    }
    onChangeBounds(sanitizeStageBounds(next));
  };

  const handlePointerDown =
    (handle: SafeZoneHandleKind) => (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button === 2) return;
      e.stopPropagation();
      e.preventDefault();
      activeHandleRef.current = handle;
      setDraggingHandle(handle);
      if (typeof e.currentTarget.setPointerCapture === "function") {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // jsdom fallback
        }
      }
      updateFromPointer(handle, e.clientX, e.clientY);
    };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!activeHandleRef.current) return;
    e.stopPropagation();
    updateFromPointer(activeHandleRef.current, e.clientX, e.clientY);
  };

  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!activeHandleRef.current) return;
    e.stopPropagation();
    activeHandleRef.current = null;
    setDraggingHandle(null);
  };

  const handles: Array<{
    kind: SafeZoneHandleKind;
    leftPct: number;
    topPct: number;
    label: string;
    cursor: string;
  }> = [
    {
      kind: "pan_min",
      leftPct: safe.pan_min * 100,
      topPct: ((1 - safe.tilt_max) + (1 - safe.tilt_min)) * 50,
      label: "Drag Pan Min limit",
      cursor: "cursor-ew-resize",
    },
    {
      kind: "pan_max",
      leftPct: safe.pan_max * 100,
      topPct: ((1 - safe.tilt_max) + (1 - safe.tilt_min)) * 50,
      label: "Drag Pan Max limit",
      cursor: "cursor-ew-resize",
    },
    {
      kind: "tilt_max",
      leftPct: (safe.pan_min + safe.pan_max) * 50,
      topPct: (1 - safe.tilt_max) * 100,
      label: "Drag Tilt Max limit",
      cursor: "cursor-ns-resize",
    },
    {
      kind: "tilt_min",
      leftPct: (safe.pan_min + safe.pan_max) * 50,
      topPct: (1 - safe.tilt_min) * 100,
      label: "Drag Tilt Min limit",
      cursor: "cursor-ns-resize",
    },
    {
      kind: "nw",
      leftPct: safe.pan_min * 100,
      topPct: (1 - safe.tilt_max) * 100,
      label: "Drag Pan Min and Tilt Max corner",
      cursor: "cursor-nwse-resize",
    },
    {
      kind: "ne",
      leftPct: safe.pan_max * 100,
      topPct: (1 - safe.tilt_max) * 100,
      label: "Drag Pan Max and Tilt Max corner",
      cursor: "cursor-nesw-resize",
    },
    {
      kind: "sw",
      leftPct: safe.pan_min * 100,
      topPct: (1 - safe.tilt_min) * 100,
      label: "Drag Pan Min and Tilt Min corner",
      cursor: "cursor-nesw-resize",
    },
    {
      kind: "se",
      leftPct: safe.pan_max * 100,
      topPct: (1 - safe.tilt_min) * 100,
      label: "Drag Pan Max and Tilt Min corner",
      cursor: "cursor-nwse-resize",
    },
  ];

  return (
    <>
      <svg
        data-testid="stage-bounds-safe-zone-svg"
        viewBox="0 0 1000 1000"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        {/* Shaded exclusion regions outside the safe-zone rectangle */}
        {x0 > 0 && (
          <rect
            x="0"
            y="0"
            width={x0}
            height="1000"
            fill="#0A0F18"
            fillOpacity="0.62"
          />
        )}
        {x1 < 1000 && (
          <rect
            x={x1}
            y="0"
            width={1000 - x1}
            height="1000"
            fill="#0A0F18"
            fillOpacity="0.62"
          />
        )}
        {y0 > 0 && (
          <rect
            x={x0}
            y="0"
            width={boxW}
            height={y0}
            fill="#0A0F18"
            fillOpacity="0.62"
          />
        )}
        {y1 < 1000 && (
          <rect
            x={x0}
            y={y1}
            width={boxW}
            height={1000 - y1}
            fill="#0A0F18"
            fillOpacity="0.62"
          />
        )}

        {/* Safe-zone rectangle */}
        <rect
          data-testid="stage-bounds-safe-zone-rect"
          x={x0}
          y={y0}
          width={boxW}
          height={boxH}
          fill="#1E6B35"
          fillOpacity="0.14"
          stroke="#1E6B35"
          strokeWidth="6"
          strokeDasharray="16 10"
        />

        {/* Subtle axis invert / swap direction indicators inside safe zone */}
        {safe.pan_invert && (
          <line
            x1={x1 - Math.min(80, boxW * 0.25)}
            y1={midY}
            x2={x0 + Math.min(80, boxW * 0.25)}
            y2={midY}
            stroke="#FF5500"
            strokeOpacity="0.5"
            strokeWidth="4"
          />
        )}
        {safe.tilt_invert && (
          <line
            x1={midX}
            y1={y0 + Math.min(80, boxH * 0.25)}
            x2={midX}
            y2={y1 - Math.min(80, boxH * 0.25)}
            stroke="#FF5500"
            strokeOpacity="0.5"
            strokeWidth="4"
          />
        )}
      </svg>

      {/* Compact Invert / Swap Status Badges */}
      {(safe.pan_invert || safe.tilt_invert || safe.pan_tilt_swap) && (
        <div
          data-testid="stage-bounds-flags-overlay"
          className="absolute top-1.5 left-1.5 flex items-center gap-1 pointer-events-none"
        >
          {safe.pan_invert && (
            <span className="h-4 px-1 rounded bg-void/90 border border-ember/60 font-mono text-[9px] text-frost inline-flex items-center">
              PAN INV
            </span>
          )}
          {safe.tilt_invert && (
            <span className="h-4 px-1 rounded bg-void/90 border border-ember/60 font-mono text-[9px] text-frost inline-flex items-center">
              TILT INV
            </span>
          )}
          {safe.pan_tilt_swap && (
            <span className="h-4 px-1 rounded bg-void/90 border border-ember/60 font-mono text-[9px] text-frost inline-flex items-center">
              SWAP
            </span>
          )}
        </div>
      )}

      {/* Draggable Edge & Corner Limit Handles */}
      {interactive &&
        onChangeBounds &&
        handles.map((h) => {
          const isCorner = h.kind.length === 2;
          const isDragging = draggingHandle === h.kind;
          return (
            <button
              key={h.kind}
              type="button"
              aria-label={h.label}
              data-testid={`stage-bounds-handle-${h.kind}`}
              onPointerDown={handlePointerDown(h.kind)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              style={{
                left: `clamp(6px, ${h.leftPct}%, calc(100% - 6px))`,
                top: `clamp(6px, ${h.topPct}%, calc(100% - 6px))`,
              }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-sm border transition-colors touch-none ${h.cursor} ${
                isCorner ? "w-2.5 h-2.5" : "w-3 h-3"
              } ${
                isDragging
                  ? "bg-ember border-frost scale-110 z-20"
                  : "bg-pine border-frost/90 hover:bg-ember z-10"
              }`}
            />
          );
        })}
    </>
  );
}

/**
 * Standalone interactive 2D Safe-Zone XY Pad for Patch's `StageBoundsInspector`.
 * Supports dragging limit handles directly AND live physical jogging when calibrating.
 */
export function StageBoundsPad({
  bounds,
  onChangeBounds,
  calibrating,
  jogPos,
  onJogPosition,
}: {
  bounds: StageBounds;
  onChangeBounds: (next: StageBounds) => void;
  calibrating: boolean;
  jogPos: { pan: number; tilt: number };
  onJogPosition: (pan: number, tilt: number) => void;
}) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const joggingRef = useRef(false);

  const jogFromClient = (clientX: number, clientY: number) => {
    if (
      !padRef.current ||
      !Number.isFinite(clientX) ||
      !Number.isFinite(clientY)
    )
      return;
    const rect = padRef.current.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 100;
    const h = rect.height > 0 ? rect.height : 100;
    const pan = Math.max(0, Math.min(1, (clientX - rect.left) / w));
    const tilt = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / h));
    onJogPosition(pan, tilt);
  };

  return (
    <div
      ref={padRef}
      data-testid="stage-bounds-xy-pad"
      onPointerDown={(e) => {
        if (e.button === 2) return;
        if (!calibrating) return;
        joggingRef.current = true;
        if (typeof e.currentTarget.setPointerCapture === "function") {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // jsdom fallback
          }
        }
        jogFromClient(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (!calibrating || !joggingRef.current) return;
        jogFromClient(e.clientX, e.clientY);
      }}
      onPointerUp={() => {
        joggingRef.current = false;
      }}
      className={`relative aspect-square w-full max-w-[240px] mx-auto bg-pitch border rounded select-none touch-none overflow-hidden ${
        calibrating
          ? "border-ember cursor-crosshair"
          : "border-steel cursor-default"
      }`}
    >
      <svg
        viewBox="0 0 1000 1000"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        {[200, 400, 600, 800].map((v) => (
          <g key={v}>
            <line
              x1={v}
              y1="0"
              x2={v}
              y2="1000"
              stroke="#4A5A6A"
              strokeOpacity="0.22"
              strokeWidth="2"
            />
            <line
              x1="0"
              y1={v}
              x2="1000"
              y2={v}
              stroke="#4A5A6A"
              strokeOpacity="0.22"
              strokeWidth="2"
            />
          </g>
        ))}
        <line
          x1="500"
          y1="0"
          x2="500"
          y2="1000"
          stroke="#4A5A6A"
          strokeOpacity="0.5"
          strokeWidth="3"
          strokeDasharray="10 10"
        />
        <line
          x1="0"
          y1="500"
          x2="1000"
          y2="500"
          stroke="#4A5A6A"
          strokeOpacity="0.5"
          strokeWidth="3"
          strokeDasharray="10 10"
        />
      </svg>

      <StageBoundsOverlayLayer
        bounds={bounds}
        interactive
        onChangeBounds={onChangeBounds}
        containerRef={padRef}
      />

      {calibrating && (
        <svg
          data-testid="stage-bounds-jog-crosshair"
          viewBox="0 0 1000 1000"
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          <line
            x1={jogPos.pan * 1000}
            y1="0"
            x2={jogPos.pan * 1000}
            y2="1000"
            stroke="#FF5500"
            strokeOpacity="0.7"
            strokeWidth="4"
          />
          <line
            x1="0"
            y1={(1 - jogPos.tilt) * 1000}
            x2="1000"
            y2={(1 - jogPos.tilt) * 1000}
            stroke="#FF5500"
            strokeOpacity="0.7"
            strokeWidth="4"
          />
          <circle
            cx={jogPos.pan * 1000}
            cy={(1 - jogPos.tilt) * 1000}
            r="24"
            fill="#FF5500"
            stroke="#F2F6FB"
            strokeWidth="6"
          />
        </svg>
      )}
    </div>
  );
}
