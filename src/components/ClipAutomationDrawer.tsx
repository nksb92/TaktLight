import { Activity, ArrowRight, Plus, RotateCcw, Trash2, X } from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  clampAutomationValue,
  DIMMER_LANE_MAX,
  evaluateAutomationCurve,
  getClipAutomationCurve,
  presetBezierHandles,
  SPEED_VALUE_MAX,
  upsertClipAutomationCurve,
} from "../lib/automationLogic";
import type {
  AutomationCurveDef,
  AutomationKeyframeDef,
  AutomationTarget,
  ClipDef,
  KeyframeInterpolation,
} from "../lib/mixerLogic";
import { useTaktStore } from "../store/useTaktStore";

interface ClipAutomationDrawerProps {
  clip: ClipDef | null;
  clipLabel: string;
  target: AutomationTarget;
  onTargetChange: (target: AutomationTarget) => void;
  onUpdateCurves: (nextCurves: AutomationCurveDef[]) => void;
  onClose: () => void;
  playheadSec?: number;
  bpm?: number;
  timeUnit?: "beats" | "seconds";
}

type DragTarget =
  | { kind: "keyframe"; index: number }
  | { kind: "out_handle"; index: number }
  | { kind: "in_handle"; index: number };

const INTERP_OPTIONS: Array<{ value: KeyframeInterpolation; label: string }> = [
  { value: "linear", label: "Linear" },
  { value: "ease_in", label: "Ease In" },
  { value: "ease_out", label: "Ease Out" },
  { value: "ease_in_out", label: "Ease In-Out" },
  { value: "bezier", label: "Bezier" },
];

const PAD_LEFT = 44;
const PAD_RIGHT = 28;
const PAD_TOP = 14;
const PAD_BOTTOM = 24;
const VIEW_H = 168;
const PLOT_H = VIEW_H - PAD_TOP - PAD_BOTTOM;

export function ClipAutomationDrawer({
  clip,
  clipLabel,
  target,
  onTargetChange,
  onUpdateCurves,
  onClose,
  playheadSec,
  bpm = 120,
  timeUnit = "seconds",
}: ClipAutomationDrawerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const playheadLineRef = useRef<SVGLineElement | null>(null);
  const [svgWidth, setSvgWidth] = useState<number>(800);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [drag, setDrag] = useState<DragTarget | null>(null);

  const timelinePlaying = useTaktStore((s) => s.timelinePlaying);
  const storePlayheadSec = useTaktStore((s) => s.timelinePlayheadSec);
  const storePlayheadAnchorMs = useTaktStore((s) => s.timelinePlayheadAnchorMs);

  // Measure container width so SVG viewBox matches CSS pixels 1:1 (zero stretched text or dots)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const svgEl = svgRef.current;
      const w = Math.round(svgEl?.clientWidth || el.clientWidth - 16);
      if (w > 120) setSvgWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, []);

  const plotW = Math.max(100, svgWidth - PAD_LEFT - PAD_RIGHT);
  const safeBpm = Math.max(20, bpm || 120);
  const secPerBeat = 60 / safeBpm;
  const clipDur = Math.max(0.05, clip?.duration_sec ?? 4.0);
  const yMax = target === "dimmer" ? DIMMER_LANE_MAX : SPEED_VALUE_MAX;
  const accentColor = target === "dimmer" ? "#38bdf8" : "#f59e0b";
  const accentFill =
    target === "dimmer" ? "rgba(56, 189, 248, 0.14)" : "rgba(245, 158, 11, 0.14)";

  const activeCurve = useMemo(
    () => (clip ? getClipAutomationCurve(clip.automation_curves, target) : undefined),
    [clip, target],
  );

  const keyframes: AutomationKeyframeDef[] = useMemo(
    () => (activeCurve ? [...activeCurve.keyframes].sort((a, b) => a.time_sec - b.time_sec) : []),
    [activeCurve],
  );

  const safeSelectedIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < keyframes.length
      ? selectedIdx
      : keyframes.length > 0
        ? 0
        : null;
  const selectedKf = safeSelectedIdx !== null ? keyframes[safeSelectedIdx] : null;

  const commitKeyframes = useCallback(
    (nextKfs: AutomationKeyframeDef[]) => {
      if (!clip) return;
      onUpdateCurves(upsertClipAutomationCurve(clip.automation_curves, target, nextKfs));
    },
    [clip, onUpdateCurves, target],
  );

  const timeToX = useCallback(
    (t: number) => PAD_LEFT + (Math.max(0, Math.min(clipDur, t)) / clipDur) * plotW,
    [clipDur, plotW],
  );

  const valToY = useCallback(
    (v: number) => {
      const norm = Math.max(0, Math.min(1, v / yMax));
      return PAD_TOP + (1 - norm) * PLOT_H;
    },
    [yMax],
  );

  // Live 60fps playhead indicator inside the curve editor during playback
  useEffect(() => {
    const line = playheadLineRef.current;
    if (!line) return;
    const syncLine = (absSec: number) => {
      if (
        !clip ||
        absSec < clip.start_sec ||
        absSec > clip.start_sec + clipDur
      ) {
        line.style.display = "none";
        return;
      }
      const x = timeToX(absSec - clip.start_sec);
      line.setAttribute("x1", x.toFixed(1));
      line.setAttribute("x2", x.toFixed(1));
      line.style.display = "";
    };

    if (!timelinePlaying) {
      syncLine(playheadSec ?? storePlayheadSec);
      return;
    }

    let rafId: number | null = null;
    const tick = () => {
      const nowMs =
        typeof performance !== "undefined" ? performance.now() : Date.now();
      const elapsed = Math.max(0, (nowMs - storePlayheadAnchorMs) / 1000);
      syncLine(storePlayheadSec + elapsed);
      if (typeof requestAnimationFrame === "function") {
        rafId = requestAnimationFrame(tick);
      }
    };
    tick();
    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
    };
  }, [
    clip,
    clipDur,
    playheadSec,
    storePlayheadAnchorMs,
    storePlayheadSec,
    timeToX,
    timelinePlaying,
  ]);

  const clientToPlot = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return { timeSec: 0, value: 1 };
      const rect = svg.getBoundingClientRect();
      const sx = ((clientX - rect.left) / Math.max(1, rect.width)) * svgWidth;
      const sy = ((clientY - rect.top) / Math.max(1, rect.height)) * VIEW_H;
      const tFrac = Math.max(0, Math.min(1, (sx - PAD_LEFT) / plotW));
      const vFrac = Math.max(0, Math.min(1, 1 - (sy - PAD_TOP) / PLOT_H));
      return {
        timeSec: Number((tFrac * clipDur).toFixed(3)),
        value: Number(clampAutomationValue(target, vFrac * yMax).toFixed(3)),
      };
    },
    [clipDur, plotW, svgWidth, target, yMax],
  );

  const curvePathD = useMemo(() => {
    const curveObj: AutomationCurveDef = activeCurve ?? {
      target,
      keyframes: [
        { time_sec: 0, value: 1.0, interpolation: "linear" },
        { time_sec: clipDur, value: 1.0, interpolation: "linear" },
      ],
    };
    const steps = 120;
    const cmds: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * clipDur;
      const v = evaluateAutomationCurve(curveObj, t, 1.0);
      const x = timeToX(t).toFixed(1);
      const y = valToY(v).toFixed(1);
      cmds.push(i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`);
    }
    return cmds.join(" ");
  }, [activeCurve, clipDur, target, timeToX, valToY]);

  const areaPathD = useMemo(() => {
    const baseY = (PAD_TOP + PLOT_H).toFixed(1);
    const leftX = PAD_LEFT.toFixed(1);
    const rightX = (PAD_LEFT + plotW).toFixed(1);
    return `${curvePathD} L ${rightX} ${baseY} L ${leftX} ${baseY} Z`;
  }, [curvePathD, plotW]);

  const handleCanvasDoubleClick = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (!clip) return;
    const { timeSec, value } = clientToPlot(e.clientX, e.clientY);

    // Guard against adding a duplicate point on top of an existing keyframe
    const clickX = timeToX(timeSec);
    const clickY = valToY(value);
    const hitExisting = keyframes.findIndex((kf) => {
      const dx = timeToX(kf.time_sec) - clickX;
      const dy = valToY(kf.value) - clickY;
      return Math.hypot(dx, dy) < 12 || Math.abs(kf.time_sec - timeSec) < 0.02;
    });
    if (hitExisting !== -1) {
      setSelectedIdx(hitExisting);
      return;
    }

    const nextKfs: AutomationKeyframeDef[] =
      keyframes.length === 0
        ? [
            ...(timeSec > 0.02
              ? [{ time_sec: 0, value: 1.0, interpolation: "linear" as const }]
              : []),
            { time_sec: timeSec, value, interpolation: "linear" as const },
            ...(Math.abs(timeSec - clipDur) > 0.05
              ? [{ time_sec: Number(clipDur.toFixed(3)), value: 1.0, interpolation: "linear" as const }]
              : []),
          ]
        : [...keyframes, { time_sec: timeSec, value, interpolation: "linear" }];
    nextKfs.sort((a, b) => a.time_sec - b.time_sec);
    const insertedIdx = nextKfs.findIndex(
      (k) => Math.abs(k.time_sec - timeSec) < 1e-3 && Math.abs(k.value - value) < 1e-3,
    );
    commitKeyframes(nextKfs);
    if (insertedIdx >= 0) setSelectedIdx(insertedIdx);
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag || !clip) return;
    const { timeSec, value } = clientToPlot(e.clientX, e.clientY);

    if (drag.kind === "keyframe") {
      const idx = drag.index;
      if (idx < 0 || idx >= keyframes.length) return;
      const minT = idx > 0 ? keyframes[idx - 1].time_sec + 0.01 : 0;
      const maxT = idx < keyframes.length - 1 ? keyframes[idx + 1].time_sec - 0.01 : clipDur;
      const clampedT = Math.max(minT, Math.min(maxT, timeSec));
      const next = keyframes.map((kf, i) =>
        i === idx ? { ...kf, time_sec: Number(clampedT.toFixed(3)), value } : kf,
      );
      commitKeyframes(next);
      return;
    }

    if (drag.kind === "out_handle") {
      const idx = drag.index;
      const k0 = keyframes[idx];
      const k1 = keyframes[idx + 1];
      if (!k0 || !k1) return;
      const dt = Math.max(1e-4, k1.time_sec - k0.time_sec);
      const dv = k1.value - k0.value;
      const hx = Math.max(0.02, Math.min(0.98, (timeSec - k0.time_sec) / dt));
      const hy =
        Math.abs(dv) > 1e-4
          ? Math.max(-0.5, Math.min(1.5, (value - k0.value) / dv))
          : 0.33;
      const next = keyframes.map((kf, i) =>
        i === idx
          ? {
              ...kf,
              interpolation: "bezier" as const,
              out_handle: [Number(hx.toFixed(3)), Number(hy.toFixed(3))] as [number, number],
            }
          : kf,
      );
      commitKeyframes(next);
      return;
    }

    if (drag.kind === "in_handle") {
      const idx = drag.index;
      const k0 = keyframes[idx - 1];
      const k1 = keyframes[idx];
      if (!k0 || !k1) return;
      const dt = Math.max(1e-4, k1.time_sec - k0.time_sec);
      const dv = k1.value - k0.value;
      const hx = Math.max(0.02, Math.min(0.98, (timeSec - k0.time_sec) / dt));
      const hy =
        Math.abs(dv) > 1e-4
          ? Math.max(-0.5, Math.min(1.5, (value - k0.value) / dv))
          : 0.67;
      const next = keyframes.map((kf, i) =>
        i === idx
          ? {
              ...kf,
              in_handle: [Number(hx.toFixed(3)), Number(hy.toFixed(3))] as [number, number],
            }
          : kf,
      );
      commitKeyframes(next);
    }
  };

  const handlePointerUp = () => {
    setDrag(null);
  };

  const applyPreset = (presetId: string) => {
    if (!clip) return;
    const d = Number(clipDur.toFixed(3));
    const mid = Number((clipDur * 0.5).toFixed(3));
    if (target === "speed") {
      if (presetId === "build_up") {
        commitKeyframes([
          { time_sec: 0, value: 1.0, interpolation: "ease_in" },
          { time_sec: d, value: 3.5, interpolation: "linear" },
        ]);
      } else if (presetId === "ease_down") {
        commitKeyframes([
          { time_sec: 0, value: 3.0, interpolation: "ease_out" },
          { time_sec: d, value: 0.5, interpolation: "linear" },
        ]);
      } else if (presetId === "freeze_dip") {
        commitKeyframes([
          { time_sec: 0, value: 1.0, interpolation: "ease_in_out" },
          { time_sec: mid, value: 0.0, interpolation: "ease_in_out" },
          { time_sec: d, value: 2.0, interpolation: "linear" },
        ]);
      }
      setSelectedIdx(0);
    } else {
      if (presetId === "swell") {
        commitKeyframes([
          { time_sec: 0, value: 0.0, interpolation: "ease_in_out" },
          { time_sec: mid, value: 1.0, interpolation: "ease_in_out" },
          { time_sec: d, value: 0.0, interpolation: "linear" },
        ]);
      } else if (presetId === "ramp_in") {
        commitKeyframes([
          { time_sec: 0, value: 0.1, interpolation: "ease_in" },
          { time_sec: d, value: 1.0, interpolation: "linear" },
        ]);
      } else if (presetId === "duck_mid") {
        commitKeyframes([
          { time_sec: 0, value: 1.0, interpolation: "ease_in_out" },
          { time_sec: mid, value: 0.2, interpolation: "ease_in_out" },
          { time_sec: d, value: 1.0, interpolation: "linear" },
        ]);
      }
      setSelectedIdx(0);
    }
  };

  const handleAddKeyframeAtPlayhead = () => {
    if (!clip) return;
    const activeHead = playheadSec ?? storePlayheadSec;
    const relT =
      activeHead >= clip.start_sec && activeHead <= clip.start_sec + clipDur
        ? activeHead - clip.start_sec
        : clipDur * 0.5;
    const t = Number(Math.max(0, Math.min(clipDur, relT)).toFixed(3));
    if (keyframes.some((kf) => Math.abs(kf.time_sec - t) < 0.02)) {
      return;
    }
    const currentVal = activeCurve
      ? evaluateAutomationCurve(activeCurve, t, 1.0)
      : 1.0;
    const nextKfs: AutomationKeyframeDef[] =
      keyframes.length === 0
        ? [
            { time_sec: 0, value: 1.0, interpolation: "linear" },
            { time_sec: t, value: Number(currentVal.toFixed(3)), interpolation: "linear" },
            ...(Math.abs(t - clipDur) > 0.05
              ? [{ time_sec: Number(clipDur.toFixed(3)), value: 1.0, interpolation: "linear" as const }]
              : []),
          ]
        : [
            ...keyframes,
            { time_sec: t, value: Number(currentVal.toFixed(3)), interpolation: "linear" },
          ];
    nextKfs.sort((a, b) => a.time_sec - b.time_sec);
    commitKeyframes(nextKfs);
  };

  const handleDeleteSelected = () => {
    if (!clip || safeSelectedIdx === null) return;
    const next = keyframes.filter((_, i) => i !== safeSelectedIdx);
    commitKeyframes(next);
    setSelectedIdx(next.length > 0 ? Math.max(0, safeSelectedIdx - 1) : null);
  };

  const updateSelectedKf = (patch: Partial<AutomationKeyframeDef>) => {
    if (!clip || safeSelectedIdx === null) return;
    const next = keyframes.map((kf, i) => {
      if (i !== safeSelectedIdx) return kf;
      const merged = { ...kf, ...patch };
      if (patch.interpolation === "bezier" && !merged.out_handle) {
        const [p1] = presetBezierHandles("bezier");
        merged.out_handle = p1;
      }
      return merged;
    });
    commitKeyframes(next);
  };

  const yTicks =
    target === "dimmer" ? [0, 0.25, 0.5, 0.75, 1.0] : [0, 1, 2, 3, 4];

  const xTicks = useMemo(() => {
    const out: Array<{ t: number; label: string }> = [];
    const targetCount = Math.max(4, Math.min(16, Math.floor(plotW / 80)));
    if (timeUnit === "beats") {
      const totalBeats = clipDur / secPerBeat;
      const rawStep = totalBeats / targetCount;
      const beatSteps = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
      const stepBeats =
        beatSteps.find((s) => s >= rawStep) ?? beatSteps[beatSteps.length - 1];
      for (let b = 0; b * secPerBeat <= clipDur + 1e-4; b += stepBeats) {
        out.push({
          t: b * secPerBeat,
          label: `${Number(b.toFixed(2))}b`,
        });
      }
    } else {
      const rawStep = clipDur / targetCount;
      const secSteps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];
      const stepSec =
        secSteps.find((s) => s >= rawStep) ?? secSteps[secSteps.length - 1];
      for (let t = 0; t <= clipDur + 1e-4; t += stepSec) {
        out.push({
          t,
          label: `${Number(t.toFixed(2))}s`,
        });
      }
    }
    return out;
  }, [clipDur, plotW, secPerBeat, timeUnit]);

  const clipDurBeats = clipDur / secPerBeat;

  return (
    <div
      data-testid="clip-automation-drawer"
      className="border-t border-steel bg-pitch/95 flex flex-col select-none shrink-0"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-steel/70 bg-console/80">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Activity size={13} className="text-ember shrink-0" />
          <span
            title={clip ? clipLabel : "No Effect Clip Selected"}
            className="font-mono text-[11px] font-semibold text-frost truncate max-w-[200px]"
          >
            {clip ? clipLabel : "No Clip Selected"}
          </span>
          <div className="h-7 inline-flex items-center bg-pitch border border-steel rounded px-0.5 font-mono text-[10px]">
            <button
              type="button"
              data-testid="automation-tab-speed"
              aria-pressed={target === "speed"}
              onClick={() => {
                onTargetChange("speed");
                setSelectedIdx(null);
              }}
              className={`h-5 inline-flex items-center justify-center px-2 rounded transition-colors ${
                target === "speed"
                  ? "bg-ember/20 text-ember border border-ember"
                  : "text-fog hover:text-mist"
              }`}
            >
              Speed (0–4x)
            </button>
            <button
              type="button"
              data-testid="automation-tab-dimmer"
              aria-pressed={target === "dimmer"}
              onClick={() => {
                onTargetChange("dimmer");
                setSelectedIdx(null);
              }}
              className={`h-5 inline-flex items-center justify-center px-2 rounded transition-colors ${
                target === "dimmer"
                  ? "bg-cobalt/25 text-frost border border-cobalt"
                  : "text-fog hover:text-mist"
              }`}
            >
              Dimmer (0–100%)
            </button>
          </div>
        </div>

        {/* Presets & Actions */}
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
          {target === "speed" ? (
            <>
              <button
                type="button"
                data-testid="automation-preset-build"
                disabled={!clip}
                onClick={() => applyPreset("build_up")}
                className="h-7 inline-flex items-center justify-center gap-0.5 px-2 rounded border border-steel bg-pitch text-mist hover:border-ember hover:text-frost disabled:opacity-40"
              >
                <span>Build 1</span>
                <ArrowRight className="w-2.5 h-2.5" />
                <span>3.5x</span>
              </button>
              <button
                type="button"
                data-testid="automation-preset-ease"
                disabled={!clip}
                onClick={() => applyPreset("ease_down")}
                className="h-7 inline-flex items-center justify-center gap-0.5 px-2 rounded border border-steel bg-pitch text-mist hover:border-ember hover:text-frost disabled:opacity-40"
              >
                <span>Ease 3</span>
                <ArrowRight className="w-2.5 h-2.5" />
                <span>0.5x</span>
              </button>
              <button
                type="button"
                disabled={!clip}
                onClick={() => applyPreset("freeze_dip")}
                className="h-7 inline-flex items-center justify-center px-2 rounded border border-steel bg-pitch text-mist hover:border-ember hover:text-frost disabled:opacity-40"
              >
                Freeze Dip
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                data-testid="automation-preset-swell"
                disabled={!clip}
                onClick={() => applyPreset("swell")}
                className="h-7 inline-flex items-center justify-center px-2 rounded border border-steel bg-pitch text-mist hover:border-cobalt hover:text-frost disabled:opacity-40"
              >
                Swell
              </button>
              <button
                type="button"
                disabled={!clip}
                onClick={() => applyPreset("ramp_in")}
                className="h-7 inline-flex items-center justify-center px-2 rounded border border-steel bg-pitch text-mist hover:border-cobalt hover:text-frost disabled:opacity-40"
              >
                Ramp In
              </button>
              <button
                type="button"
                disabled={!clip}
                onClick={() => applyPreset("duck_mid")}
                className="h-7 inline-flex items-center justify-center px-2 rounded border border-steel bg-pitch text-mist hover:border-cobalt hover:text-frost disabled:opacity-40"
              >
                Mid Duck
              </button>
            </>
          )}
          <button
            type="button"
            data-testid="automation-add-keyframe"
            disabled={!clip}
            onClick={handleAddKeyframeAtPlayhead}
            className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-pine/60 bg-pine/15 text-frost hover:bg-pine/25 disabled:opacity-40"
            title="Add keyframe at playhead (or double-click curve)"
          >
            <Plus size={11} /> Keyframe
          </button>
          <button
            type="button"
            data-testid="automation-clear-curve"
            onClick={() => {
              commitKeyframes([]);
              setSelectedIdx(null);
            }}
            disabled={!clip || keyframes.length === 0}
            className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-pitch text-fog hover:text-frost hover:border-signal disabled:opacity-40"
            title="Reset curve to default flat 1.0"
          >
            <RotateCcw size={11} /> Clear
          </button>
          <button
            type="button"
            data-testid="automation-close-drawer"
            onClick={onClose}
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-frost hover:border-fog"
            title="Close Curve Editor"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Interactive SVG Curve Canvas (1:1 pixel viewBox via ResizeObserver) */}
      <div
        ref={containerRef}
        className="relative w-full h-[176px] bg-pitch px-2 py-1"
      >
        <svg
          ref={svgRef}
          data-testid="automation-curve-svg"
          viewBox={`0 0 ${svgWidth} ${VIEW_H}`}
          preserveAspectRatio="none"
          className={`w-full h-full ${clip ? "cursor-crosshair" : "opacity-60"}`}
          onDoubleClick={handleCanvasDoubleClick}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          {/* Horizontal grid & Y labels */}
          {yTicks.map((val) => {
            const y = valToY(val);
            const isUnity = target === "speed" && val === 1;
            return (
              <g key={val}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={PAD_LEFT + plotW}
                  y2={y}
                  stroke={isUnity ? "rgba(245, 158, 11, 0.35)" : "rgba(148, 163, 184, 0.14)"}
                  strokeDasharray={isUnity ? "4 3" : undefined}
                  strokeWidth={1}
                />
                <text
                  x={PAD_LEFT - 8}
                  y={y + 3}
                  textAnchor="end"
                  fill={isUnity ? "#fbbf24" : "#94a3b8"}
                  fontSize={10}
                  fontFamily="monospace"
                >
                  {target === "dimmer" ? `${Math.round(val * 100)}%` : `${val}x`}
                </text>
              </g>
            );
          })}

          {/* Vertical beat/time ticks */}
          {xTicks.map((tk, idx) => {
            const x = timeToX(tk.t);
            return (
              <g key={`${tk.t}-${idx}`}>
                <line
                  x1={x}
                  y1={PAD_TOP}
                  x2={x}
                  y2={PAD_TOP + PLOT_H}
                  stroke="rgba(148, 163, 184, 0.10)"
                  strokeWidth={1}
                />
                <text
                  x={x}
                  y={VIEW_H - 6}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize={10}
                  fontFamily="monospace"
                >
                  {tk.label}
                </text>
              </g>
            );
          })}

          {/* Shaded area + curve path (shows straight 1.0 baseline if clip has no curve) */}
          <path d={areaPathD} fill={accentFill} />
          <path
            d={curvePathD}
            fill="none"
            stroke={accentColor}
            strokeWidth={2}
          />

          {/* Live 60fps Local Playhead Indicator */}
          <line
            ref={playheadLineRef}
            data-testid="automation-playhead-line"
            x1={PAD_LEFT}
            y1={PAD_TOP}
            x2={PAD_LEFT}
            y2={PAD_TOP + PLOT_H}
            stroke="#ef4444"
            strokeWidth={1.75}
            strokeDasharray="3 2"
            style={{ display: "none" }}
          />

          {/* Cubic Bezier handles for segments in Bezier mode */}
          {clip &&
            keyframes.map((k0, i) => {
              const k1 = keyframes[i + 1];
              if (!k1 || k0.interpolation !== "bezier") return null;
              const [defP1, defP2] = presetBezierHandles("bezier");
              const p1 = k0.out_handle ?? defP1;
              const p2 = k1.in_handle ?? defP2;
              const dt = k1.time_sec - k0.time_sec;
              const dv = k1.value - k0.value;

              const x0 = timeToX(k0.time_sec);
              const y0 = valToY(k0.value);
              const x1 = timeToX(k1.time_sec);
              const y1 = valToY(k1.value);

              const h1x = timeToX(k0.time_sec + p1[0] * dt);
              const h1y = valToY(k0.value + p1[1] * dv);
              const h2x = timeToX(k0.time_sec + p2[0] * dt);
              const h2y = valToY(k0.value + p2[1] * dv);

              return (
                <g key={`bez-${i}`}>
                  <line
                    x1={x0}
                    y1={y0}
                    x2={h1x}
                    y2={h1y}
                    stroke="rgba(255,255,255,0.45)"
                    strokeWidth={1}
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={h1x}
                    cy={h1y}
                    r={4.5}
                    fill="#0f172a"
                    stroke="#34d399"
                    strokeWidth={1.5}
                    className="cursor-grab"
                    onDoubleClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      if (e.button === 2) return;
                      e.stopPropagation();
                      setSelectedIdx(i);
                      setDrag({ kind: "out_handle", index: i });
                    }}
                  />
                  <line
                    x1={x1}
                    y1={y1}
                    x2={h2x}
                    y2={h2y}
                    stroke="rgba(255,255,255,0.45)"
                    strokeWidth={1}
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={h2x}
                    cy={h2y}
                    r={4.5}
                    fill="#0f172a"
                    stroke="#34d399"
                    strokeWidth={1.5}
                    className="cursor-grab"
                    onDoubleClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      if (e.button === 2) return;
                      e.stopPropagation();
                      setSelectedIdx(i + 1);
                      setDrag({ kind: "in_handle", index: i + 1 });
                    }}
                  />
                </g>
              );
            })}

          {/* Keyframe Points */}
          {clip &&
            keyframes.map((kf, idx) => {
              const cx = timeToX(kf.time_sec);
              const cy = valToY(kf.value);
              const isSel = idx === safeSelectedIdx;
              return (
                <circle
                  key={`kf-${idx}`}
                  data-testid={`automation-kf-${idx}`}
                  cx={cx}
                  cy={cy}
                  r={isSel ? 6 : 4.5}
                  fill={isSel ? "#ffffff" : accentColor}
                  stroke={isSel ? accentColor : "#0f172a"}
                  strokeWidth={2}
                  className="cursor-grab"
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setSelectedIdx(idx);
                  }}
                  onPointerDown={(e) => {
                    if (e.button === 2) return;
                    e.stopPropagation();
                    setSelectedIdx(idx);
                    setDrag({ kind: "keyframe", index: idx });
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const next = keyframes.filter((_, i) => i !== idx);
                    commitKeyframes(next);
                    setSelectedIdx(next.length > 0 ? Math.max(0, idx - 1) : null);
                  }}
                />
              );
            })}
        </svg>
      </div>

      {/* Selected Keyframe Inspector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t border-steel/70 bg-console/60 font-mono text-[10px]">
        {!clip ? (
          <span className="text-fog">
            Select an effect clip to edit curves.
          </span>
        ) : selectedKf ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-fog">
              Keyframe #{(safeSelectedIdx ?? 0) + 1} / {keyframes.length}
            </span>
            <label className="flex items-center gap-1 text-mist">
              {timeUnit === "beats" ? "Beat" : "Time(s)"}
              <input
                type="number"
                data-testid="automation-kf-time-input"
                step={timeUnit === "beats" ? 0.25 : 0.05}
                min={0}
                max={timeUnit === "beats" ? Number(clipDurBeats.toFixed(2)) : clipDur}
                value={
                  timeUnit === "beats"
                    ? Number((selectedKf.time_sec / secPerBeat).toFixed(2))
                    : Number(selectedKf.time_sec.toFixed(3))
                }
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  if (Number.isFinite(raw)) {
                    const secVal = timeUnit === "beats" ? raw * secPerBeat : raw;
                    updateSelectedKf({
                      time_sec: Math.max(0, Math.min(clipDur, Number(secVal.toFixed(4)))),
                    });
                  }
                }}
                className="h-6 w-16 bg-pitch border border-steel rounded px-1.5 text-frost"
              />
            </label>
            <label className="flex items-center gap-1 text-mist">
              {target === "dimmer" ? "Dimmer(%)" : "Speed(x)"}
              <input
                type="number"
                data-testid="automation-kf-value-input"
                step={target === "dimmer" ? 5 : 0.1}
                min={0}
                max={target === "dimmer" ? 100 : SPEED_VALUE_MAX}
                value={
                  target === "dimmer"
                    ? Math.round(selectedKf.value * 100)
                    : Number(selectedKf.value.toFixed(2))
                }
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  if (Number.isFinite(raw)) {
                    const val = target === "dimmer" ? raw / 100 : raw;
                    updateSelectedKf({ value: clampAutomationValue(target, val) });
                  }
                }}
                className="h-6 w-16 bg-pitch border border-steel rounded px-1.5 text-frost"
              />
            </label>
            <label className="flex items-center gap-1 text-mist">
              Easing
              <select
                data-testid="automation-kf-interp-select"
                value={selectedKf.interpolation}
                onChange={(e) =>
                  updateSelectedKf({
                    interpolation: e.target.value as KeyframeInterpolation,
                  })
                }
                className="h-6 bg-pitch border border-steel rounded px-1.5 text-frost"
              >
                {INTERP_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              data-testid="automation-delete-kf"
              onClick={handleDeleteSelected}
              className="h-6 inline-flex items-center justify-center gap-1 px-2 rounded border border-signal/60 bg-signal/15 text-frost hover:bg-signal/30"
            >
              <Trash2 size={10} /> Delete Point
            </button>
          </div>
        ) : (
          <span className="text-fog">
            Double-click curve or click + Keyframe.
          </span>
        )}
      </div>
    </div>
  );
}
