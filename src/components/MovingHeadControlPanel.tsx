import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  Orbit,
  Plus,
  RotateCcw,
  Settings2,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  type BeamPaletteDef,
  formatPanTiltDegrees,
  type LiveBeamOverride,
  type MotionShape2D,
  type PositionPaletteDef,
  quantizeLinear16Bit,
  sampleMotion2DPreviewPoints,
} from "../lib/movingHeadLogic";
import { useTaktStore } from "../store/useTaktStore";
import { HelpLink } from "./HelpLink";
import { NumericSlider } from "./NumericSlider";

const MOTION_SHAPES: Array<{ id: MotionShape2D; label: string }> = [
  { id: "circle", label: "Circle" },
  { id: "figure8", label: "Figure-8" },
  { id: "lissajous", label: "Lissajous" },
];

const GOBO_SLOTS = [0, 1, 2, 3, 4, 5, 6] as const;

function slugId(prefix: string, name: string, existing: string[]): string {
  const base = `${prefix}_${name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "preset"}`;
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

export function MovingHeadControlPanel({
  syncedTarget,
}: {
  syncedTarget?: string;
} = {}) {
  const showState = useTaktStore((s) => s.showState);
  const livePositionOverrides = useTaktStore((s) => s.livePositionOverrides);
  const liveBeamOverrides = useTaktStore((s) => s.liveBeamOverrides);
  const setLivePositionOverride = useTaktStore((s) => s.setLivePositionOverride);
  const clearLivePositionOverride = useTaktStore((s) => s.clearLivePositionOverride);
  const setLiveBeamOverride = useTaktStore((s) => s.setLiveBeamOverride);
  const clearLiveBeamOverride = useTaktStore((s) => s.clearLiveBeamOverride);
  const upsertPositionPalette = useTaktStore((s) => s.upsertPositionPalette);
  const deletePositionPalette = useTaktStore((s) => s.deletePositionPalette);
  const upsertBeamPalette = useTaktStore((s) => s.upsertBeamPalette);
  const deleteBeamPalette = useTaktStore((s) => s.deleteBeamPalette);
  const upsertFxBlock = useTaktStore((s) => s.upsertFxBlock);
  const upsertScene = useTaktStore((s) => s.upsertScene);
  const triggerScene = useTaktStore((s) => s.triggerScene);

  const [target, setTarget] = useState<string>(syncedTarget || "all");
  useEffect(() => {
    if (syncedTarget && syncedTarget.trim()) {
      setTarget(syncedTarget);
    }
  }, [syncedTarget]);
  const [setupOpen, setSetupOpen] = useState<boolean>(true);
  const [posName, setPosName] = useState<string>("Center Stage");
  const [beamName, setBeamName] = useState<string>("Sharp Prism");
  const [motionShape, setMotionShape] = useState<MotionShape2D>("circle");
  const [motionRateBeats, setMotionRateBeats] = useState<number>(8);
  const [motionPanAmp, setMotionPanAmp] = useState<number>(0.25);
  const [motionTiltAmp, setMotionTiltAmp] = useState<number>(0.2);
  const [motionSpreadDeg, setMotionSpreadDeg] = useState<number>(90);
  const [lissajousX, setLissajousX] = useState<number>(2);
  const [lissajousY, setLissajousY] = useState<number>(3);
  const [motionName, setMotionName] = useState<string>("Stage Sweep");

  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<boolean>(false);

  const activePos = livePositionOverrides[target] ?? { pan: 0.5, tilt: 0.5 };
  const hasPosOverride = target in livePositionOverrides;
  const activeBeam: LiveBeamOverride = liveBeamOverrides[target] ?? {};
  const hasBeamOverride = target in liveBeamOverrides;

  const positionPalettes = showState.position_palettes ?? [];
  const beamPalettes = showState.beam_palettes ?? [];

  const [panCoarse, panFine] = quantizeLinear16Bit(activePos.pan);
  const [tiltCoarse, tiltFine] = quantizeLinear16Bit(activePos.tilt);

  const previewPath = useMemo(() => {
    const pts = sampleMotion2DPreviewPoints(
      motionShape,
      activePos.pan,
      activePos.tilt,
      motionPanAmp,
      motionTiltAmp,
      48,
      lissajousX,
      lissajousY,
      90,
    );
    return pts
      .map(
        ([px, py], idx) =>
          `${idx === 0 ? "M" : "L"} ${(px * 1000).toFixed(1)} ${((1 - py) * 1000).toFixed(1)}`,
      )
      .join(" ");
  }, [
    motionShape,
    activePos.pan,
    activePos.tilt,
    motionPanAmp,
    motionTiltAmp,
    lissajousX,
    lissajousY,
  ]);

  const updateXyFromClient = (clientX: number, clientY: number) => {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 100;
    const h = rect.height > 0 ? rect.height : 100;
    const pan = Math.max(0, Math.min(1, (clientX - rect.left) / w));
    const tilt = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / h));
    void setLivePositionOverride(target, pan, tilt);
  };

  const handlePadPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    if (typeof e.currentTarget.setPointerCapture === "function") {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // jsdom fallback
      }
    }
    updateXyFromClient(e.clientX, e.clientY);
  };

  const handlePadPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateXyFromClient(e.clientX, e.clientY);
  };

  const handlePadPointerUp = () => {
    draggingRef.current = false;
  };

  const handlePadKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    let nextPan = activePos.pan;
    let nextTilt = activePos.tilt;
    if (e.key === "ArrowLeft") nextPan -= step;
    else if (e.key === "ArrowRight") nextPan += step;
    else if (e.key === "ArrowUp") nextTilt += step;
    else if (e.key === "ArrowDown") nextTilt -= step;
    else return;
    e.preventDefault();
    void setLivePositionOverride(
      target,
      Math.max(0, Math.min(1, nextPan)),
      Math.max(0, Math.min(1, nextTilt)),
    );
  };

  const handleSavePositionPalette = () => {
    const label = posName.trim() || `Pos ${positionPalettes.length + 1}`;
    const pal: PositionPaletteDef = {
      id: slugId(
        "pos",
        label,
        positionPalettes.map((p) => p.id),
      ),
      name: label,
      pan: activePos.pan,
      tilt: activePos.tilt,
    };
    void upsertPositionPalette(pal);
  };

  const handleSaveBeamPalette = () => {
    const label = beamName.trim() || `Beam ${beamPalettes.length + 1}`;
    const pal: BeamPaletteDef = {
      id: slugId(
        "beam",
        label,
        beamPalettes.map((p) => p.id),
      ),
      name: label,
      zoom: activeBeam.zoom ?? 0.5,
      focus: activeBeam.focus ?? 0.5,
      iris: activeBeam.iris ?? 1.0,
      gobo_slot: activeBeam.gobo_slot ?? 0,
      gobo_rotation: activeBeam.gobo_rotation ?? 0,
      prism: activeBeam.prism ?? 0,
      prism_rotation: activeBeam.prism_rotation ?? 0,
      frost: activeBeam.frost ?? 0,
    };
    void upsertBeamPalette(pal);
  };

  const handleRecallBeamPalette = (bp: BeamPaletteDef) => {
    void setLiveBeamOverride(target, {
      zoom: bp.zoom ?? null,
      focus: bp.focus ?? null,
      iris: bp.iris ?? null,
      gobo_slot: bp.gobo_slot ?? null,
      gobo_rotation: bp.gobo_rotation ?? null,
      prism: bp.prism ?? null,
      prism_rotation: bp.prism_rotation ?? null,
      frost: bp.frost ?? null,
    });
  };

  const handleCreateMotionScene = async () => {
    const label = motionName.trim() || `${motionShape} Motion`;
    const blockId = slugId(
      "fx_motion",
      label,
      showState.fx_library.map((b) => b.id),
    );
    const sceneId = slugId(
      "sc_motion",
      label,
      showState.scenes.map((s) => s.id),
    );
    await upsertFxBlock({
      id: blockId,
      name: label,
      target_group: target,
      duration_beats: motionRateBeats,
      duration_sec: null,
      loop_block: true,
      elements: [
        {
          kind: "motion_2d",
          op: "ltp",
          shape: motionShape,
          center_pan: activePos.pan,
          center_tilt: activePos.tilt,
          pan_amplitude: motionPanAmp,
          tilt_amplitude: motionTiltAmp,
          rate_beats: motionRateBeats,
          speed_hz: null,
          rate_cycles: null,
          phase_deg: 0,
          phase_spread_deg: motionSpreadDeg,
          lissajous_ratio_x: lissajousX,
          lissajous_ratio_y: lissajousY,
          lissajous_phase_deg: 90,
          palette_ref: null,
          order: "linear",
        },
      ],
    });
    await upsertScene({
      id: sceneId,
      name: label,
      bank: "Motion",
      target_group: target,
      priority: 15,
      fade_in_sec: 0.4,
      fade_out_sec: 0.4,
      duration_value: motionRateBeats,
      duration_unit: "beats",
      block_refs: [blockId],
      timeline_ref: null,
    });
    await clearLivePositionOverride(target);
    await triggerScene(sceneId);
  };

  return (
    <div
      data-testid="moving-head-control-panel"
      className="p-3 flex flex-col gap-3 min-w-0"
    >
      {/* Target & Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-steel/60">
        <div className="flex items-center gap-1.5 min-w-0">
          <Crosshair className="w-3.5 h-3.5 text-ember shrink-0" />
          <span className="font-sans text-xs font-semibold text-frost truncate">
            Moving Heads — Static Position &amp; Beam
          </span>
          <HelpLink topic="movingHeads" />
          <button
            type="button"
            data-testid="mh-jump-motion-2d-btn"
            onClick={() => {
              useTaktStore.getState().setStudioLayout({ showInspector: true });
              window.dispatchEvent(new CustomEvent("taktlight:add-motion-2d-fx"));
            }}
            className="h-7 px-2 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[10px] inline-flex items-center gap-1 shrink-0 transition-colors"
            title="Add a procedural Circle / Figure-8 / Lissajous Motion 2D FX in the main FX Inspector"
          >
            <Orbit className="w-3 h-3 text-ember" />
            <span>+ Add Motion 2D FX</span>
          </button>
        </div>
        <div className="flex items-center gap-1.5 min-w-0">
          <label
            htmlFor="mh-target-select"
            className="font-mono text-[10px] uppercase text-fog shrink-0"
          >
            Target
          </label>
          <select
            id="mh-target-select"
            aria-label="Moving Head Target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="max-w-[165px] min-w-0 bg-ink border border-steel rounded px-2 py-1 font-mono text-xs text-frost focus:outline-none focus:border-ember truncate"
          >
            <option value="all">All Fixtures</option>
            {showState.groups.map((g) => (
              <option key={g.id} value={g.id}>
                Group: {g.name}
              </option>
            ))}
            {showState.patch.map((fx) => (
              <option key={fx.id} value={fx.id}>
                {fx.name} (U{fx.universe}.{String(fx.address).padStart(3, "0")})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Vertical Stack — fits cleanly inside Live I/O right sidebar without horizontal overflow */}
      <div className="flex flex-col gap-3 min-w-0">
        {/* Section 1: Interactive 2D XY Pad + Position Palettes */}
        <div className="bg-ink/70 border border-steel rounded-panel p-3 flex flex-col gap-2.5 min-w-0">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] uppercase tracking-wider text-mist font-semibold">
              2D Pan / Tilt XY Pad
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="mh-center-btn"
                onClick={() => void setLivePositionOverride(target, 0.5, 0.5)}
                className="px-2 py-0.5 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-mist"
              >
                Center
              </button>
              <button
                type="button"
                data-testid="mh-release-pos-btn"
                disabled={!hasPosOverride}
                onClick={() => void clearLivePositionOverride(target)}
                className="px-2 py-0.5 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-fog disabled:opacity-40 flex items-center gap-1"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Release
              </button>
            </div>
          </div>

          <div
            ref={padRef}
            role="slider"
            tabIndex={0}
            aria-label="Pan Tilt XY Pad"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(activePos.pan * 100)}
            data-testid="moving-head-xy-pad"
            onPointerDown={handlePadPointerDown}
            onPointerMove={handlePadPointerMove}
            onPointerUp={handlePadPointerUp}
            onKeyDown={handlePadKeyDown}
            className="relative aspect-square w-full max-w-[280px] mx-auto bg-pitch border border-steel rounded cursor-crosshair select-none touch-none focus:outline-none focus:border-ember overflow-hidden"
          >
            <svg
              viewBox="0 0 1000 1000"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              {/* High-resolution 10x10 fine grid */}
              {[100, 200, 300, 400, 600, 700, 800, 900].map((v) => (
                <g key={v}>
                  <line x1={v} y1="0" x2={v} y2="1000" stroke="#4A5A6A" strokeOpacity="0.22" strokeWidth="2" />
                  <line x1="0" y1={v} x2="1000" y2={v} stroke="#4A5A6A" strokeOpacity="0.22" strokeWidth="2" />
                </g>
              ))}
              {/* Center axes */}
              <line x1="500" y1="0" x2="500" y2="1000" stroke="#4A5A6A" strokeOpacity="0.55" strokeWidth="3" strokeDasharray="12 12" />
              <line x1="0" y1="500" x2="1000" y2="500" stroke="#4A5A6A" strokeOpacity="0.55" strokeWidth="3" strokeDasharray="12 12" />
              {setupOpen && (
                <path
                  d={previewPath}
                  fill="none"
                  stroke="#2255AA"
                  strokeOpacity="0.8"
                  strokeWidth="6"
                />
              )}
              <line
                x1={activePos.pan * 1000}
                y1="0"
                x2={activePos.pan * 1000}
                y2="1000"
                stroke="#FF5500"
                strokeOpacity="0.6"
                strokeWidth="4"
              />
              <line
                x1="0"
                y1={(1 - activePos.tilt) * 1000}
                x2="1000"
                y2={(1 - activePos.tilt) * 1000}
                stroke="#FF5500"
                strokeOpacity="0.6"
                strokeWidth="4"
              />
              <circle
                cx={activePos.pan * 1000}
                cy={(1 - activePos.tilt) * 1000}
                r="26"
                fill={hasPosOverride ? "#FF5500" : "#8898A8"}
                stroke="#F2F6FB"
                strokeWidth="6"
              />
            </svg>
          </div>

          <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="bg-pitch border border-steel/70 rounded px-2 py-1 flex items-center justify-between">
              <span className="text-fog">PAN</span>
              <span data-testid="mh-pan-readout" className="text-frost">
                {formatPanTiltDegrees(activePos.pan, 540)} ({panCoarse}/{panFine})
              </span>
            </div>
            <div className="bg-pitch border border-steel/70 rounded px-2 py-1 flex items-center justify-between">
              <span className="text-fog">TILT</span>
              <span data-testid="mh-tilt-readout" className="text-frost">
                {formatPanTiltDegrees(activePos.tilt, 270)} ({tiltCoarse}/{tiltFine})
              </span>
            </div>
          </div>

          {/* Quick Position Palette Recall */}
          {positionPalettes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-steel/50">
              {positionPalettes.map((pp) => (
                <button
                  key={pp.id}
                  type="button"
                  data-testid={`pos-palette-${pp.id}`}
                  onClick={() =>
                    void setLivePositionOverride(target, pp.pan, pp.tilt)
                  }
                  className="px-2 py-0.5 rounded bg-slate border border-steel text-[11px] font-mono text-mist hover:text-frost hover:bg-cobalt/30 hover:border-cobalt"
                >
                  {pp.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Section 2: Beam & Optical Traits + Beam Palettes */}
        <div className="bg-ink/70 border border-steel rounded-panel p-3 flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] uppercase tracking-wider text-mist font-semibold flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-cobalt" />
              Beam &amp; Optics
            </span>
            <button
              type="button"
              data-testid="mh-release-beam-btn"
              disabled={!hasBeamOverride}
              onClick={() => void clearLiveBeamOverride(target)}
              className="px-2 py-0.5 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-fog disabled:opacity-40 flex items-center gap-1"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              Release
            </button>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            <NumericSlider
              label="Zoom"
              layout="stacked"
              value={activeBeam.zoom ?? 0.5}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0.5}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => void setLiveBeamOverride(target, { zoom: v })}
            />
            <NumericSlider
              label="Focus"
              layout="stacked"
              value={activeBeam.focus ?? 0.5}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0.5}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => void setLiveBeamOverride(target, { focus: v })}
            />
            <NumericSlider
              label="Iris"
              layout="stacked"
              value={activeBeam.iris ?? 1.0}
              min={0}
              max={1}
              step={0.01}
              defaultValue={1.0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => void setLiveBeamOverride(target, { iris: v })}
            />
            <NumericSlider
              label="Frost"
              layout="stacked"
              value={activeBeam.frost ?? 0}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => void setLiveBeamOverride(target, { frost: v })}
            />
            <NumericSlider
              label="Prism"
              layout="stacked"
              value={activeBeam.prism ?? 0}
              min={0}
              max={1}
              step={0.01}
              defaultValue={0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) => void setLiveBeamOverride(target, { prism: v })}
            />
            <NumericSlider
              label="Prism Rot"
              layout="stacked"
              value={activeBeam.prism_rotation ?? 0}
              min={-1}
              max={1}
              step={0.05}
              defaultValue={0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) =>
                void setLiveBeamOverride(target, { prism_rotation: v })
              }
            />
            <NumericSlider
              label="Gobo Rot"
              layout="stacked"
              value={activeBeam.gobo_rotation ?? 0}
              min={-1}
              max={1}
              step={0.05}
              defaultValue={0}
              displayMultiplier={100}
              precision={0}
              unit="%"
              onChange={(v) =>
                void setLiveBeamOverride(target, { gobo_rotation: v })
              }
            />
          </div>

          {/* Gobo Slot Selector */}
          <div className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase text-fog">
              Gobo Wheel Slot
            </span>
            <div className="flex flex-wrap gap-1">
              {GOBO_SLOTS.map((slot) => {
                const selected = (activeBeam.gobo_slot ?? 0) === slot;
                return (
                  <button
                    key={slot}
                    type="button"
                    data-testid={`mh-gobo-slot-${slot}`}
                    onClick={() =>
                      void setLiveBeamOverride(target, { gobo_slot: slot })
                    }
                    className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                      selected
                        ? "bg-ember/25 border-ember text-frost font-semibold"
                        : "bg-pitch border-steel text-fog hover:text-mist"
                    }`}
                  >
                    {slot === 0 ? "Open" : `G${slot}`}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Beam Palette Recall */}
          {beamPalettes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-steel/50">
              {beamPalettes.map((bp) => (
                <button
                  key={bp.id}
                  type="button"
                  data-testid={`beam-palette-${bp.id}`}
                  onClick={() => handleRecallBeamPalette(bp)}
                  className="px-2 py-0.5 rounded bg-slate border border-steel text-[11px] font-mono text-mist hover:text-frost hover:bg-plum/30 hover:border-plum"
                >
                  {bp.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible Setup & Authoring Drawer (keeps Live focused on performance) */}
        <div className="bg-ink/50 border border-steel/70 rounded-panel overflow-hidden">
          <button
            type="button"
            data-testid="mh-setup-toggle-btn"
            aria-expanded={setupOpen}
            onClick={() => setSetupOpen((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-2 font-mono text-[11px] uppercase tracking-wider text-fog hover:text-frost hover:bg-slate/40 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Settings2 className="w-3.5 h-3.5" />
              Preset Authoring &amp; Motion FX Generator
            </span>
            {setupOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {setupOpen && (
            <div className="p-3 pt-1 flex flex-col gap-3 border-t border-steel/50">
              {/* Save / Manage Position Palettes */}
              <div className="flex flex-col gap-1.5">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Save Current Position Palette
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    aria-label="Position Palette Name"
                    value={posName}
                    onChange={(e) => setPosName(e.target.value)}
                    placeholder="Position name"
                    className="flex-1 min-w-0 bg-pitch border border-steel rounded px-2 py-1 text-xs font-sans text-frost focus:outline-none focus:border-ember"
                  />
                  <button
                    type="button"
                    data-testid="mh-save-pos-palette-btn"
                    onClick={handleSavePositionPalette}
                    className="px-2 py-1 rounded bg-ember hover:bg-burnt text-frost font-mono text-[11px] flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    Save
                  </button>
                </div>
                {positionPalettes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {positionPalettes.map((pp) => (
                      <div
                        key={pp.id}
                        className="flex items-center rounded bg-slate border border-steel overflow-hidden"
                      >
                        <span className="px-2 py-0.5 text-[10px] font-mono text-mist">
                          {pp.name}
                        </span>
                        <button
                          type="button"
                          aria-label={`Delete position palette ${pp.name}`}
                          onClick={() => void deletePositionPalette(pp.id)}
                          className="px-1 py-0.5 text-fog hover:text-signal border-l border-steel/60"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Save / Manage Beam Palettes */}
              <div className="flex flex-col gap-1.5 pt-2 border-t border-steel/50">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Save Current Beam Palette
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    aria-label="Beam Palette Name"
                    value={beamName}
                    onChange={(e) => setBeamName(e.target.value)}
                    placeholder="Beam preset name"
                    className="flex-1 min-w-0 bg-pitch border border-steel rounded px-2 py-1 text-xs font-sans text-frost focus:outline-none focus:border-ember"
                  />
                  <button
                    type="button"
                    data-testid="mh-save-beam-palette-btn"
                    onClick={handleSaveBeamPalette}
                    className="px-2 py-1 rounded bg-cobalt hover:bg-cobalt/80 text-frost font-mono text-[11px] flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    Save
                  </button>
                </div>
                {beamPalettes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {beamPalettes.map((bp) => (
                      <div
                        key={bp.id}
                        className="flex items-center rounded bg-slate border border-steel overflow-hidden"
                      >
                        <span className="px-2 py-0.5 text-[10px] font-mono text-mist">
                          {bp.name}
                        </span>
                        <button
                          type="button"
                          aria-label={`Delete beam palette ${bp.name}`}
                          onClick={() => void deleteBeamPalette(bp.id)}
                          className="px-1 py-0.5 text-fog hover:text-signal border-l border-steel/60"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Procedural Motion FX Generator */}
              <div className="flex flex-col gap-2.5 pt-2 border-t border-steel/50">
                <span className="font-mono text-[11px] uppercase tracking-wider text-mist font-semibold flex items-center gap-1.5">
                  <Orbit className="w-3.5 h-3.5 text-plum" />
                  Motion FX Oscillator
                </span>

                <div className="flex items-center gap-1 bg-pitch border border-steel rounded p-1">
                  {MOTION_SHAPES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      data-testid={`mh-shape-${s.id}`}
                      onClick={() => setMotionShape(s.id)}
                      className={`flex-1 px-2 py-1 rounded font-mono text-[11px] transition-colors ${
                        motionShape === s.id
                          ? "bg-plum/35 border border-plum text-frost font-semibold"
                          : "text-fog hover:text-mist border border-transparent"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                  <NumericSlider
                    label="Rate"
                    layout="stacked"
                    value={motionRateBeats}
                    min={1}
                    max={32}
                    step={1}
                    defaultValue={8}
                    precision={0}
                    unit="b"
                    onChange={setMotionRateBeats}
                  />
                  <NumericSlider
                    label="Spread"
                    layout="stacked"
                    value={motionSpreadDeg}
                    min={0}
                    max={360}
                    step={15}
                    defaultValue={90}
                    precision={0}
                    unit="°"
                    onChange={setMotionSpreadDeg}
                  />
                  <NumericSlider
                    label="Pan Amp"
                    layout="stacked"
                    value={motionPanAmp}
                    min={0}
                    max={0.5}
                    step={0.01}
                    defaultValue={0.25}
                    displayMultiplier={200}
                    precision={0}
                    unit="%"
                    onChange={setMotionPanAmp}
                  />
                  <NumericSlider
                    label="Tilt Amp"
                    layout="stacked"
                    value={motionTiltAmp}
                    min={0}
                    max={0.5}
                    step={0.01}
                    defaultValue={0.2}
                    displayMultiplier={200}
                    precision={0}
                    unit="%"
                    onChange={setMotionTiltAmp}
                  />
                  {motionShape === "lissajous" && (
                    <>
                      <NumericSlider
                        label="Ratio X"
                        layout="stacked"
                        value={lissajousX}
                        min={1}
                        max={6}
                        step={1}
                        defaultValue={2}
                        precision={0}
                        onChange={setLissajousX}
                      />
                      <NumericSlider
                        label="Ratio Y"
                        layout="stacked"
                        value={lissajousY}
                        min={1}
                        max={6}
                        step={1}
                        defaultValue={3}
                        precision={0}
                        onChange={setLissajousY}
                      />
                    </>
                  )}
                </div>

                <div className="flex flex-col gap-1.5 pt-2 border-t border-steel/50">
                  <input
                    type="text"
                    aria-label="Motion Scene Name"
                    value={motionName}
                    onChange={(e) => setMotionName(e.target.value)}
                    placeholder="Motion scene name"
                    className="w-full bg-pitch border border-steel rounded px-2 py-1 text-xs font-sans text-frost focus:outline-none focus:border-ember"
                  />
                  <button
                    type="button"
                    data-testid="mh-create-motion-scene-btn"
                    onClick={() => void handleCreateMotionScene()}
                    className="w-full px-3 py-1.5 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Create &amp; Trigger Motion Scene
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
