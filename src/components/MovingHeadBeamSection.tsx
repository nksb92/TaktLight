import { RefreshCw, RotateCcw, Sliders } from "lucide-react";
import type { MouseEvent } from "react";
import type {
  BeamPaletteDef,
  LiveBeamOverride,
  TargetGoboWheelInfo,
} from "../lib/movingHeadLogic";
import type { BeamTraitName } from "./fx/movingHeadSceneHelpers";
import { NumericSlider } from "./NumericSlider";

export interface MovingHeadBeamSectionProps {
  activeBeam: LiveBeamOverride;
  hasBeamOverride: boolean;
  goboWheelInfo: TargetGoboWheelInfo;
  beamPalettes: ReadonlyArray<BeamPaletteDef>;
  selectedBeamPaletteId: string | null;
  onApplyBeamTrait: (trait: BeamTraitName, value: number) => void;
  onReleaseBeam: () => void;
  onRecallBeamPalette: (palette: BeamPaletteDef) => void;
  onUpdateBeamPalette: (palette: BeamPaletteDef) => void;
  onBeamPaletteContextMenu: (
    palette: BeamPaletteDef,
    e: MouseEvent<HTMLButtonElement>,
  ) => void;
}

export function MovingHeadBeamSection({
  activeBeam,
  hasBeamOverride,
  goboWheelInfo,
  beamPalettes,
  selectedBeamPaletteId,
  onApplyBeamTrait,
  onReleaseBeam,
  onRecallBeamPalette,
  onUpdateBeamPalette,
  onBeamPaletteContextMenu,
}: MovingHeadBeamSectionProps) {
  const selectedBeamPalette = selectedBeamPaletteId
    ? (beamPalettes.find((bp) => bp.id === selectedBeamPaletteId) ?? null)
    : null;

  return (
    <div className="bg-ink/70 border border-steel rounded-panel p-3 flex flex-col gap-2 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] uppercase tracking-wider text-mist font-semibold flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-fog" />
          Beam &amp; Optics
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {selectedBeamPalette && (
            <button
              type="button"
              data-testid="mh-update-beam-palette-btn"
              title={`Update "${selectedBeamPalette.name}" with current Beam settings`}
              onClick={() => onUpdateBeamPalette(selectedBeamPalette)}
              className="h-6 px-2 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-frost inline-flex items-center justify-center gap-1"
            >
              <RefreshCw className="w-2.5 h-2.5 text-ember" />
              <span>Update</span>
            </button>
          )}
          <button
            type="button"
            data-testid="mh-release-beam-btn"
            disabled={!hasBeamOverride}
            onClick={onReleaseBeam}
            className="h-6 px-2 rounded bg-slate border border-steel hover:border-ember text-[10px] font-mono text-fog disabled:opacity-40 inline-flex items-center justify-center gap-1"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>Release</span>
          </button>
        </div>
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
          onChange={(v) => onApplyBeamTrait("zoom", v)}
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
          onChange={(v) => onApplyBeamTrait("focus", v)}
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
          onChange={(v) => onApplyBeamTrait("iris", v)}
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
          onChange={(v) => onApplyBeamTrait("frost", v)}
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
          onChange={(v) => onApplyBeamTrait("prism", v)}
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
          onChange={(v) => onApplyBeamTrait("prism_rotation", v)}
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
          onChange={(v) => onApplyBeamTrait("gobo_rotation", v)}
        />
      </div>

      {goboWheelInfo.visible && (
        <div data-testid="mh-gobo-wheel-section" className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase text-fog">
            {goboWheelInfo.wheelName
              ? `Gobo Wheel · ${goboWheelInfo.wheelName}`
              : "Gobo Wheel Slot"}
          </span>
          <div className="flex flex-wrap gap-1">
            {goboWheelInfo.options.map((opt) => {
              const selected = (activeBeam.gobo_slot ?? 0) === opt.slotIndex;
              return (
                <button
                  key={opt.slotIndex}
                  type="button"
                  data-testid={`mh-gobo-slot-${opt.slotIndex}`}
                  title={opt.tooltip}
                  onClick={() => onApplyBeamTrait("gobo_slot", opt.slotIndex)}
                  className={`h-6 inline-flex items-center justify-center px-2 rounded font-mono text-[11px] border ${
                    selected
                      ? "bg-ember/25 border-ember text-frost font-semibold"
                      : "bg-pitch border-steel text-fog hover:text-mist"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {beamPalettes.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-steel/50">
          {beamPalettes.map((bp) => {
            const isActive = bp.id === selectedBeamPaletteId;
            return (
              <button
                key={bp.id}
                type="button"
                data-testid={`beam-palette-${bp.id}`}
                title={`Recall ${bp.name} · Right-click to Update or Delete`}
                onClick={() => onRecallBeamPalette(bp)}
                onContextMenu={(e) => onBeamPaletteContextMenu(bp, e)}
                className={`h-6 inline-flex items-center justify-center px-2 rounded border text-[11px] font-mono ${
                  isActive
                    ? "bg-ember/20 border-ember text-frost font-semibold"
                    : "bg-slate border-steel text-mist hover:text-frost hover:border-ember"
                }`}
              >
                {bp.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
