import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import type {
  KeyboardEvent,
  MouseEvent,
  PointerEvent,
  RefObject,
} from "react";
import {
  formatPanTiltDegrees,
  type PositionPaletteDef,
  quantizeLinear16Bit,
  type StageBounds,
} from "../lib/movingHeadLogic";
import type { FixtureInstance } from "../lib/patchLogic";
import { MovingHeadCalibrationBar } from "./MovingHeadCalibrationBar";
import { NumericSlider } from "./NumericSlider";
import { StageBoundsOverlayLayer } from "./StageBoundsPad";
import { Switch } from "./Switch";

export interface PadFixtureDot {
  id: string;
  pan: number;
  tilt: number;
  focused: boolean;
}

export interface MovingHeadAimingPadSectionProps {
  padRef: RefObject<HTMLDivElement>;
  targetMovingHeads: FixtureInstance[];
  focusedFixture: FixtureInstance | null;
  safeFocusedIndex: number;
  activePos: { pan: number; tilt: number };
  activePanFan: number;
  activeTiltFan: number;
  overrideCount: number;
  hasPosOverride: boolean;
  hasMotionBinding: boolean;
  previewPath: string | null;
  fixturePadDots: PadFixtureDot[];
  activeStageBounds: StageBounds | null;
  calibrating: boolean;
  onSetCalibrating: (v: boolean) => void;
  calJogPos: { pan: number; tilt: number };
  onSetCalJogPos: (pan: number, tilt: number) => void;
  calSymmetricMirror: boolean;
  onSetCalSymmetricMirror: (v: boolean) => void;
  calMirroredIds: string[];
  onToggleCalMirroredId: (id: string) => void;
  highlightActive: boolean;
  onSetHighlightActive: (v: boolean) => void;
  onStepFocusedHead: (delta: -1 | 1) => void;
  onResetFixtureOverrides: () => void;
  onChangeBounds: (next: StageBounds) => void;
  onPadPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
  onPadPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
  onPadPointerUp: () => void;
  onPadKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onCenter: () => void;
  onReleasePosition: () => void;
  onFanChange: (axis: "pan" | "tilt", val: number) => void;
  positionPalettes: ReadonlyArray<PositionPaletteDef>;
  selectedPosPalette: PositionPaletteDef | null;
  onRecallPositionPalette: (pp: PositionPaletteDef) => void;
  onUpdatePositionPalette: (pp: PositionPaletteDef) => void;
  onPositionPaletteContextMenu: (
    pp: PositionPaletteDef,
    e: MouseEvent<HTMLButtonElement>,
  ) => void;
}

export function MovingHeadAimingPadSection({
  padRef,
  targetMovingHeads,
  focusedFixture,
  safeFocusedIndex,
  activePos,
  activePanFan,
  activeTiltFan,
  overrideCount,
  hasPosOverride,
  hasMotionBinding,
  previewPath,
  fixturePadDots,
  activeStageBounds,
  calibrating,
  onSetCalibrating,
  calJogPos,
  onSetCalJogPos,
  calSymmetricMirror,
  onSetCalSymmetricMirror,
  calMirroredIds,
  onToggleCalMirroredId,
  highlightActive,
  onSetHighlightActive,
  onStepFocusedHead,
  onResetFixtureOverrides,
  onChangeBounds,
  onPadPointerDown,
  onPadPointerMove,
  onPadPointerUp,
  onPadKeyDown,
  onCenter,
  onReleasePosition,
  onFanChange,
  positionPalettes,
  selectedPosPalette,
  onRecallPositionPalette,
  onUpdatePositionPalette,
  onPositionPaletteContextMenu,
}: MovingHeadAimingPadSectionProps) {
  const [panCoarse, panFine] = quantizeLinear16Bit(activePos.pan);
  const [tiltCoarse, tiltFine] = quantizeLinear16Bit(activePos.tilt);

  return (
    <div className="bg-ink/70 border border-steel rounded-panel p-3 flex flex-col gap-2.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono text-[11px] uppercase tracking-wider text-mist font-semibold truncate">
            2D Pan / Tilt XY Pad
          </span>
          {hasMotionBinding && (
            <span
              data-testid="mh-motion-center-badge"
              className="h-5 px-1.5 rounded bg-ember/15 border border-ember/50 text-[10px] font-mono text-ember inline-flex items-center justify-center shrink-0"
            >
              MOTION 2D CENTER
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {selectedPosPalette && (
            <button
              type="button"
              data-testid="mh-update-pos-palette-btn"
              title={`Update "${selectedPosPalette.name}" with current Pan/Tilt, Fan, and Fixture Overrides`}
              onClick={() => onUpdatePositionPalette(selectedPosPalette)}
              className="h-6 px-2 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-frost inline-flex items-center justify-center gap-1"
            >
              <RefreshCw className="w-2.5 h-2.5 text-ember" />
              <span>Update</span>
            </button>
          )}
          <button
            type="button"
            data-testid="mh-center-btn"
            onClick={onCenter}
            className="h-6 px-2 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-mist inline-flex items-center justify-center"
          >
            Center
          </button>
          <button
            type="button"
            data-testid="mh-release-pos-btn"
            disabled={!hasPosOverride && overrideCount === 0}
            onClick={onReleasePosition}
            className="h-6 px-2 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-fog disabled:opacity-40 inline-flex items-center justify-center gap-1"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>Release</span>
          </button>
        </div>
      </div>

      <MovingHeadCalibrationBar
        fixtures={targetMovingHeads}
        calibrating={calibrating}
        onSetCalibrating={onSetCalibrating}
        jogPos={calJogPos}
        onSetJogPos={onSetCalJogPos}
        symmetricMirror={calSymmetricMirror}
        onSetSymmetricMirror={onSetCalSymmetricMirror}
        mirroredFixtureIds={calMirroredIds}
        onToggleMirroredFixture={onToggleCalMirroredId}
      />

      {targetMovingHeads.length > 0 && !calibrating && (
        <div
          data-testid="mh-highlight-bar"
          className="bg-pitch/80 border border-steel/70 rounded px-2 h-8 flex items-center justify-between gap-2 min-w-0"
        >
          <Switch
            checked={highlightActive}
            onChange={onSetHighlightActive}
            ariaLabel="Highlight Focused Moving Head"
            testId="mh-highlight-switch"
            label={
              <span className="font-mono text-[10px] uppercase text-mist">
                Highlight
              </span>
            }
          />
          {targetMovingHeads.length > 1 ? (
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                data-testid="mh-highlight-prev-btn"
                aria-label="Previous Moving Head"
                onClick={() => onStepFocusedHead(-1)}
                className="h-6 w-6 rounded bg-slate border border-steel hover:border-ember text-mist hover:text-frost inline-flex items-center justify-center shrink-0"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span
                data-testid="mh-highlight-focused-label"
                className="font-mono text-[10px] text-frost truncate max-w-[115px]"
              >
                {safeFocusedIndex + 1}/{targetMovingHeads.length} ·{" "}
                {focusedFixture?.name}
              </span>
              <button
                type="button"
                data-testid="mh-highlight-next-btn"
                aria-label="Next Moving Head"
                onClick={() => onStepFocusedHead(1)}
                className="h-6 w-6 rounded bg-slate border border-steel hover:border-ember text-mist hover:text-frost inline-flex items-center justify-center shrink-0"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <span className="font-mono text-[10px] text-fog truncate">
              {focusedFixture?.name}
            </span>
          )}
          {overrideCount > 0 && (
            <button
              type="button"
              data-testid="mh-reset-fixture-overrides-btn"
              title="Clear individual per-fixture position trims"
              onClick={onResetFixtureOverrides}
              className="h-6 px-1.5 rounded bg-slate border border-steel hover:border-ember font-mono text-[10px] text-mist inline-flex items-center justify-center shrink-0"
            >
              Trim ({overrideCount}) ×
            </button>
          )}
        </div>
      )}

      <div
        ref={padRef}
        role="slider"
        tabIndex={0}
        aria-label="Pan Tilt XY Pad"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(activePos.pan * 100)}
        data-testid="moving-head-xy-pad"
        onPointerDown={onPadPointerDown}
        onPointerMove={onPadPointerMove}
        onPointerUp={onPadPointerUp}
        onKeyDown={onPadKeyDown}
        className={`relative aspect-square w-full max-w-[280px] mx-auto bg-pitch border rounded cursor-crosshair select-none touch-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember overflow-hidden ${
          calibrating || highlightActive ? "border-ember" : "border-steel"
        }`}
      >
        {activeStageBounds && (
          <StageBoundsOverlayLayer
            bounds={activeStageBounds}
            interactive
            containerRef={padRef}
            onChangeBounds={onChangeBounds}
          />
        )}
        <svg
          viewBox="0 0 1000 1000"
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          {[100, 200, 300, 400, 600, 700, 800, 900].map((v) => (
            <g key={v}>
              <line x1={v} y1="0" x2={v} y2="1000" stroke="#4A5A6A" strokeOpacity="0.22" strokeWidth="2" />
              <line x1="0" y1={v} x2="1000" y2={v} stroke="#4A5A6A" strokeOpacity="0.22" strokeWidth="2" />
            </g>
          ))}
          <line x1="500" y1="0" x2="500" y2="1000" stroke="#4A5A6A" strokeOpacity="0.55" strokeWidth="3" strokeDasharray="12 12" />
          <line x1="0" y1="500" x2="1000" y2="500" stroke="#4A5A6A" strokeOpacity="0.55" strokeWidth="3" strokeDasharray="12 12" />
          {previewPath && (
            <path
              data-testid="mh-motion-preview-path"
              d={previewPath}
              fill="none"
              stroke="#2255AA"
              strokeOpacity="0.85"
              strokeWidth="6"
            />
          )}
          {fixturePadDots.map((dot) => (
            <circle
              key={dot.id}
              data-testid={`mh-pad-dot-${dot.id}`}
              cx={dot.pan * 1000}
              cy={(1 - dot.tilt) * 1000}
              r={dot.focused ? "20" : "14"}
              fill={dot.focused ? "#FF5500" : "#1A2535"}
              stroke={dot.focused ? "#F2F6FB" : "#8898A8"}
              strokeWidth="4"
            />
          ))}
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
            fill={
              hasPosOverride || hasMotionBinding || highlightActive
                ? "#FF5500"
                : "#8898A8"
            }
            stroke="#F2F6FB"
            strokeWidth="6"
          />
        </svg>
      </div>

      {!hasMotionBinding && !calibrating && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          <NumericSlider
            label="Pan Fan"
            layout="stacked"
            value={activePanFan}
            min={-1}
            max={1}
            step={0.01}
            defaultValue={0}
            displayMultiplier={100}
            precision={0}
            unit="%"
            onChange={(v) => onFanChange("pan", v)}
          />
          <NumericSlider
            label="Tilt Fan"
            layout="stacked"
            value={activeTiltFan}
            min={-1}
            max={1}
            step={0.01}
            defaultValue={0}
            displayMultiplier={100}
            precision={0}
            unit="%"
            onChange={(v) => onFanChange("tilt", v)}
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
        <div className="bg-pitch border border-steel/70 rounded px-2 h-7 flex items-center justify-between">
          <span className="text-fog">PAN</span>
          <span data-testid="mh-pan-readout" className="text-frost">
            {formatPanTiltDegrees(activePos.pan, 540)} ({panCoarse}/{panFine})
          </span>
        </div>
        <div className="bg-pitch border border-steel/70 rounded px-2 h-7 flex items-center justify-between">
          <span className="text-fog">TILT</span>
          <span data-testid="mh-tilt-readout" className="text-frost">
            {formatPanTiltDegrees(activePos.tilt, 270)} ({tiltCoarse}/{tiltFine})
          </span>
        </div>
      </div>

      {positionPalettes.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-steel/50">
          {positionPalettes.map((pp) => {
            const isSelected = selectedPosPalette?.id === pp.id;
            return (
              <button
                key={pp.id}
                type="button"
                data-testid={`pos-palette-${pp.id}`}
                title={`Recall ${pp.name} · Right-click to Update or Delete`}
                onClick={() => onRecallPositionPalette(pp)}
                onContextMenu={(e) => onPositionPaletteContextMenu(pp, e)}
                className={`h-6 inline-flex items-center justify-center px-2 rounded border text-[11px] font-mono ${
                  isSelected
                    ? "bg-ember/20 border-ember text-frost font-semibold"
                    : "bg-slate border-steel text-mist hover:text-frost hover:border-ember"
                }`}
              >
                {pp.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
