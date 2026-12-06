import { useEffect, useRef, useState } from "react";
import { useTaktStore } from "../store/useTaktStore";

/**
 * Minimal, read-only 2D stage visualizer for the Live Control tab.
 * Auto-fits around patched fixture cells with zero labels or editing chrome.
 */
export function LiveStagePreview2D() {
  const compiledCells = useTaktStore((s) => s.compiledCells);
  const cellPreviewRgbd = useTaktStore((s) => s.cellPreviewRgbd);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [resizeTick, setResizeTick] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    const bump = () => setResizeTick((t) => t + 1);
    let obs: ResizeObserver | null = null;
    if (container && typeof ResizeObserver !== "undefined") {
      obs = new ResizeObserver(bump);
      obs.observe(container);
    }
    window.addEventListener("resize", bump);
    return () => {
      obs?.disconnect();
      window.removeEventListener("resize", bump);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    const width = Math.max(80, Math.round(container.clientWidth || 320));
    const height = Math.max(80, Math.round(container.clientHeight || 190));

    const backingW = Math.round(width * dpr);
    const backingH = Math.round(height * dpr);
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    ctx.save();
    if (typeof ctx.setTransform === "function") {
      ctx.setTransform(backingW / width, 0, 0, backingH / height, 0, 0);
    } else {
      ctx.scale(dpr, dpr);
    }

    // Background
    ctx.fillStyle = "#080A0F";
    ctx.fillRect(0, 0, width, height);

    // Compute tight bounding box of cells in normalized [0..1] stage space
    let minX = 0;
    let maxX = 1;
    let minY = 0;
    let maxY = 1;
    if (compiledCells.length > 0) {
      minX = Infinity;
      maxX = -Infinity;
      minY = Infinity;
      maxY = -Infinity;
      for (const cell of compiledCells) {
        if (cell.canvas_xy[0] < minX) minX = cell.canvas_xy[0];
        if (cell.canvas_xy[0] > maxX) maxX = cell.canvas_xy[0];
        if (cell.canvas_xy[1] < minY) minY = cell.canvas_xy[1];
        if (cell.canvas_xy[1] > maxY) maxY = cell.canvas_xy[1];
      }
      const spanX = Math.max(0.18, maxX - minX);
      const spanY = Math.max(0.18, maxY - minY);
      const padX = spanX * 0.16;
      const padY = spanY * 0.18;
      minX -= padX;
      maxX += padX;
      minY -= padY;
      maxY += padY;
    }

    const spanX = Math.max(0.05, maxX - minX);
    const spanY = Math.max(0.05, maxY - minY);

    const pad = 14;
    const availW = Math.max(40, width - pad * 2);
    const availH = Math.max(40, height - pad * 2);
    const scale = Math.min(availW / spanX, availH / spanY);
    const drawW = spanX * scale;
    const drawH = spanY * scale;
    const ox = (width - drawW) / 2;
    const oy = (height - drawH) / 2;

    // Subtle background grid
    ctx.strokeStyle = "rgba(51, 65, 85, 0.2)";
    ctx.lineWidth = 1;
    const gridStep = Math.max(24, Math.min(48, Math.round(scale / 6)));
    for (let x = ox % gridStep; x < width; x += gridStep) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = oy % gridStep; y < height; y += gridStep) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Estimate cell size from nearest neighbor spacing so cells render large without overlapping
    let minSpacingPx = Math.min(drawW, drawH) / 5;
    if (compiledCells.length > 1) {
      let bestDistSq = Infinity;
      const sampleCount = Math.min(compiledCells.length, 64);
      for (let i = 0; i < sampleCount; i++) {
        const ax = compiledCells[i].canvas_xy[0];
        const ay = compiledCells[i].canvas_xy[1];
        for (let j = i + 1; j < sampleCount; j++) {
          const dx = (compiledCells[j].canvas_xy[0] - ax) * scale;
          const dy = (compiledCells[j].canvas_xy[1] - ay) * scale;
          const d2 = dx * dx + dy * dy;
          if (d2 > 4 && d2 < bestDistSq) {
            bestDistSq = d2;
          }
        }
      }
      if (Number.isFinite(bestDistSq)) {
        minSpacingPx = Math.sqrt(bestDistSq);
      }
    }

    const cellSize = Math.max(14, Math.min(34, minSpacingPx * 0.72));
    const half = cellSize / 2;

    for (let i = 0; i < compiledCells.length; i++) {
      const cell = compiledCells[i];
      const cx = ox + (cell.canvas_xy[0] - minX) * scale;
      const cy = oy + (cell.canvas_xy[1] - minY) * scale;

      const base = i * 4;
      const r = cellPreviewRgbd[base] ?? 0;
      const g = cellPreviewRgbd[base + 1] ?? 0;
      const b = cellPreviewRgbd[base + 2] ?? 0;
      const d = cellPreviewRgbd[base + 3] ?? 0;
      const alpha = d / 255;

      const rr = Math.round(r * alpha);
      const gg = Math.round(g * alpha);
      const bb = Math.round(b * alpha);

      if (alpha > 0.04) {
        ctx.save();
        ctx.shadowColor = `rgba(${r}, ${g}, ${b}, ${Math.min(0.9, alpha)})`;
        ctx.shadowBlur = Math.max(10, cellSize * 0.85);
        ctx.fillStyle = `rgb(${rr}, ${gg}, ${bb})`;
        ctx.fillRect(cx - half, cy - half, cellSize, cellSize);
        ctx.restore();
      } else {
        ctx.fillStyle = "#111622";
        ctx.fillRect(cx - half, cy - half, cellSize, cellSize);
      }

      ctx.strokeStyle =
        alpha > 0.05 ? "rgba(241, 245, 249, 0.5)" : "rgba(71, 85, 105, 0.5)";
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - half, cy - half, cellSize, cellSize);
    }

    ctx.restore();
  }, [compiledCells, cellPreviewRgbd, resizeTick]);

  return (
    <div
      ref={containerRef}
      data-testid="live-stage-preview-2d"
      className="relative w-full h-full min-h-[190px] rounded overflow-hidden border border-steel/70 bg-pitch"
    >
      <canvas ref={canvasRef} className="w-full h-full block" />
      {compiledCells.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center font-mono text-xs text-fog">
          No patched fixtures to visualize.
        </div>
      )}
    </div>
  );
}
