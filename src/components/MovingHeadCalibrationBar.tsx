import { Crosshair, FlipHorizontal2, Target, X } from "lucide-react";
import { useEffect } from "react";
import {
  applyCalibrationCaptureToBounds,
  formatPanTiltDegrees,
  type StageBoundCaptureEdge,
} from "../lib/movingHeadLogic";
import type { FixtureInstance } from "../lib/patchLogic";
import { useTaktStore } from "../store/useTaktStore";
import { Switch } from "./Switch";

export interface MovingHeadCalibrationBarProps {
  fixtures: FixtureInstance[];
  calibrating: boolean;
  onSetCalibrating: (active: boolean) => void;
  jogPos: { pan: number; tilt: number };
  onSetJogPos: (pan: number, tilt: number) => void;
  symmetricMirror: boolean;
  onSetSymmetricMirror: (enabled: boolean) => void;
  mirroredFixtureIds: string[];
  onToggleMirroredFixture: (fixtureId: string) => void;
}

/**
 * Live `Jog & Capture Min/Max` calibration control bar shared between Patch
 * (`StageBoundsInspector`) and Studio (`MovingHeadControlPanel`).
 *
 * Entering calibration drives a session-only open white + raw physical Pan/Tilt
 * preview (`RuntimeControl.calibration_preview`) bypassing StageBounds so operators
 * can aim physical beams at stage edges, capture limits (with optional opposing-truss
 * symmetric pan mirroring), and automatically restore normal show output on exit.
 */
export function MovingHeadCalibrationBar({
  fixtures,
  calibrating,
  onSetCalibrating,
  jogPos,
  onSetJogPos,
  symmetricMirror,
  onSetSymmetricMirror,
  mirroredFixtureIds,
  onToggleMirroredFixture,
}: MovingHeadCalibrationBarProps) {
  const setCalibrationPreview = useTaktStore((s) => s.setCalibrationPreview);
  const updateFixtureStageBounds = useTaktStore(
    (s) => s.updateFixtureStageBounds,
  );
  const fohShowLock = useTaktStore((s) => s.fohShowLock);

  const fixtureIdsKey = fixtures.map((f) => f.id).join(",");
  const mirroredKey = mirroredFixtureIds.join(",");

  // Sync live RuntimeControl.calibration_preview whenever active state or jog moves
  useEffect(() => {
    if (!calibrating || fixtures.length === 0) return;
    const activeMirrored = symmetricMirror ? mirroredFixtureIds : [];
    void setCalibrationPreview({
      fixture_ids: fixtures.map((f) => f.id),
      pan: jogPos.pan,
      tilt: jogPos.tilt,
      mirrored_pan_fixture_ids: activeMirrored,
    });
  }, [
    calibrating,
    fixtureIdsKey,
    mirroredKey,
    symmetricMirror,
    jogPos.pan,
    jogPos.tilt,
    setCalibrationPreview,
  ]);

  // Safety cleanup: always clear calibration preview on unmount or Escape
  useEffect(() => {
    if (!calibrating) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onSetCalibrating(false);
        void setCalibrationPreview(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [calibrating, onSetCalibrating, setCalibrationPreview]);

  useEffect(() => {
    return () => {
      if (useTaktStore.getState().calibrationPreview) {
        void useTaktStore.getState().setCalibrationPreview(null);
      }
    };
  }, []);

  if (fixtures.length === 0) return null;

  const handleToggleCalibrate = () => {
    if (calibrating) {
      onSetCalibrating(false);
      void setCalibrationPreview(null);
    } else {
      onSetCalibrating(true);
    }
  };

  const handleCaptureEdge = (edge: StageBoundCaptureEdge) => {
    for (const fx of fixtures) {
      const isMirrored =
        symmetricMirror && mirroredFixtureIds.includes(fx.id);
      const next = applyCalibrationCaptureToBounds(
        fx.stage_bounds,
        edge,
        jogPos.pan,
        jogPos.tilt,
        isMirrored,
      );
      void updateFixtureStageBounds(fx.id, next, `cal_${edge}_${fx.id}`);
    }
  };

  if (!calibrating) {
    return (
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="mh-calibrate-enter-btn"
          disabled={fohShowLock}
          onClick={handleToggleCalibrate}
          className="h-7 px-2.5 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[11px] inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors"
        >
          <Crosshair className="w-3.5 h-3.5 text-ember" />
          <span>
            Calibrate Limits
            {fixtures.length > 1 ? ` (${fixtures.length})` : ""}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="mh-calibrating-banner"
      className="rounded border border-ember bg-ember/15 p-2 flex flex-col gap-2 font-mono text-[10px]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-ember animate-pulse shrink-0" />
          <span className="text-frost font-semibold tracking-wider uppercase truncate">
            CALIBRATING · {fixtures.length}{" "}
            {fixtures.length === 1 ? "Head" : "Heads"}
          </span>
        </div>
        <button
          type="button"
          data-testid="mh-calibrate-exit-btn"
          onClick={handleToggleCalibrate}
          className="h-6 px-2 rounded bg-ink border border-ember text-frost hover:bg-ember/30 text-[10px] font-semibold inline-flex items-center justify-center gap-1 shrink-0"
        >
          <X className="w-3 h-3" />
          <span>Exit</span>
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] bg-pitch/80 border border-steel/60 rounded px-2 py-1">
        <span className="text-fog">
          Raw Pan{" "}
          <strong data-testid="mh-cal-raw-pan" className="text-frost">
            {Math.round(jogPos.pan * 100)}% ({formatPanTiltDegrees(jogPos.pan, 540)})
          </strong>
        </span>
        <span className="text-fog">
          Tilt{" "}
          <strong data-testid="mh-cal-raw-tilt" className="text-frost">
            {Math.round(jogPos.tilt * 100)}% ({formatPanTiltDegrees(jogPos.tilt, 270)})
          </strong>
        </span>
      </div>

      {/* Live Jog & Capture Min/Max Buttons */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          data-testid="mh-cal-set-pan-min"
          onClick={() => handleCaptureEdge("pan_min")}
          className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-frost inline-flex items-center justify-center gap-1"
        >
          <Target className="w-3 h-3 text-ember" />
          <span>Set Pan Min</span>
        </button>
        <button
          type="button"
          data-testid="mh-cal-set-pan-max"
          onClick={() => handleCaptureEdge("pan_max")}
          className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-frost inline-flex items-center justify-center gap-1"
        >
          <Target className="w-3 h-3 text-ember" />
          <span>Set Pan Max</span>
        </button>
        <button
          type="button"
          data-testid="mh-cal-set-tilt-min"
          onClick={() => handleCaptureEdge("tilt_min")}
          className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-frost inline-flex items-center justify-center gap-1"
        >
          <Target className="w-3 h-3 text-ember" />
          <span>Set Tilt Min</span>
        </button>
        <button
          type="button"
          data-testid="mh-cal-set-tilt-max"
          onClick={() => handleCaptureEdge("tilt_max")}
          className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-frost inline-flex items-center justify-center gap-1"
        >
          <Target className="w-3 h-3 text-ember" />
          <span>Set Tilt Max</span>
        </button>
      </div>

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="mh-cal-center-btn"
          onClick={() => onSetJogPos(0.5, 0.5)}
          className="h-6 px-2 rounded bg-ink border border-steel hover:border-ember text-mist inline-flex items-center justify-center"
        >
          Center Jog (50%)
        </button>
        {fixtures.length > 1 && (
          <Switch
            testId="mh-cal-symmetric-toggle"
            ariaLabel="Symmetric Pan Mirror"
            label="Symmetric Pan"
            checked={symmetricMirror}
            onChange={onSetSymmetricMirror}
          />
        )}
      </div>

      {/* Multi-fixture opposing truss mirror selector */}
      {fixtures.length > 1 && symmetricMirror && (
        <div
          data-testid="mh-cal-mirror-chips"
          className="flex flex-wrap items-center gap-1 pt-1 border-t border-ember/30"
        >
          <span className="text-[9px] text-fog inline-flex items-center gap-1 mr-1">
            <FlipHorizontal2 className="w-3 h-3 text-ember" />
            Mirror Pan:
          </span>
          {fixtures.map((fx) => {
            const isMirrored = mirroredFixtureIds.includes(fx.id);
            return (
              <button
                key={fx.id}
                type="button"
                data-testid={`mh-cal-mirror-chip-${fx.id}`}
                aria-pressed={isMirrored}
                onClick={() => onToggleMirroredFixture(fx.id)}
                className={`h-5 px-1.5 rounded border text-[9px] inline-flex items-center gap-1 ${
                  isMirrored
                    ? "bg-ember/25 border-ember text-frost font-semibold"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                <span>{fx.name}</span>
                {isMirrored && <span>INV</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
