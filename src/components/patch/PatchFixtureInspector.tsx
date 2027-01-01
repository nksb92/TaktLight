import { ExternalLink, Move, Sun, Trash2 } from "lucide-react";
import { hasMovingHeadCapabilities } from "../../lib/movingHeadLogic";
import type { FixtureDetail } from "../../lib/oflBuilder";
import { useTaktStore } from "../../store/useTaktStore";
import {
  FIXTURE_ROLES,
  type FixtureCalibration,
  type FixtureInstance,
  type FixtureRole,
  formatFixtureRoleLabel,
  getFixtureFootprint,
  type ModeSwitchConflict,
  type WhiteMode,
} from "../../lib/patchLogic";
import { HelpTooltip } from "../HelpTooltip";
import { NumericSlider } from "../NumericSlider";
import { StageBoundsInspector } from "../RdmAndStageBoundsPanel";
import { ScrollArea } from "../ui";

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

function formatCompactFootprint(inst: FixtureInstance): string {
  const fp = getFixtureFootprint(inst);
  const head = `U${fp.head.universe}.${pad3(fp.head.startAddress)}–${pad3(fp.head.endAddress)}`;
  if (!fp.tail) return head;
  return `${head} + U${fp.tail.universe}.${pad3(fp.tail.startAddress)}–${pad3(fp.tail.endAddress)}`;
}

export interface PatchModeConflictState {
  fixtureId: string;
  targetMode: string;
  targetChannelCount: number;
  conflict: ModeSwitchConflict;
}

export interface PatchFixtureInspectorProps {
  rightPx: number;
  validSelectedIds: string[];
  selectedFixture: FixtureInstance | null;
  selectedDetail: FixtureDetail | null;
  selectedHasPanTilt: boolean;
  selectedSuggestedRole: FixtureRole | null;
  identifiedFixtureId: string | null;
  movingFixtureId: string | null;
  inspectorNameDraft: string;
  inspectorUniDraft: string;
  inspectorAddrDraft: string;
  batchCalDraft: FixtureCalibration;
  modeConflict: PatchModeConflictState | null;
  onClearMultiSelect: () => void;
  onBatchRoleChange: (role: FixtureRole | null) => void;
  onBatchCalFieldChange: (patch: Partial<FixtureCalibration>) => void;
  onBatchApplyFullCalibration: () => void;
  onBatchUnpatch: () => void;
  onInspectorNameChange: (val: string) => void;
  onCommitInspectorName: () => void;
  onCancelInspectorName: () => void;
  onToggleLocate: (fixtureId: string) => void;
  onUnpatchSingle: (fixtureId: string) => void;
  onInspectProfileInFixtures: (profileId: string) => void;
  onInspectorUniChange: (val: string) => void;
  onInspectorAddrChange: (val: string) => void;
  onCommitInspectorMove: () => void;
  onTogglePickOnGrid: (fixtureId: string) => void;
  onRequestModeSwitch: (modeName: string) => void;
  onResolveModeConflict: (
    strategy: "shift_following" | "move_to_next_free",
  ) => void;
  onCancelModeConflict: () => void;
  onUpdateRole: (fixtureId: string, role: FixtureRole | null) => void;
  onUpdateCalField: (patch: Partial<FixtureCalibration>) => void;
}

export function PatchFixtureInspector({
  rightPx,
  validSelectedIds,
  selectedFixture,
  selectedDetail,
  selectedHasPanTilt,
  selectedSuggestedRole,
  identifiedFixtureId,
  movingFixtureId,
  inspectorNameDraft,
  inspectorUniDraft,
  inspectorAddrDraft,
  batchCalDraft,
  modeConflict,
  onClearMultiSelect,
  onBatchRoleChange,
  onBatchCalFieldChange,
  onBatchApplyFullCalibration,
  onBatchUnpatch,
  onInspectorNameChange,
  onCommitInspectorName,
  onCancelInspectorName,
  onToggleLocate,
  onUnpatchSingle,
  onInspectProfileInFixtures,
  onInspectorUniChange,
  onInspectorAddrChange,
  onCommitInspectorMove,
  onTogglePickOnGrid,
  onRequestModeSwitch,
  onResolveModeConflict,
  onCancelModeConflict,
  onUpdateRole,
  onUpdateCalField,
}: PatchFixtureInspectorProps) {
  return (
    <aside
      aria-label="Fixture Inspector"
      data-testid="patch-inspector-pane"
      style={{ width: `${rightPx}px` }}
      className="w-full lg:w-auto lg:shrink-0 min-h-0 bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
    >
      <div className="px-3 py-2 border-b border-steel bg-ink flex items-center justify-between gap-2 shrink-0">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-frost truncate">
          {validSelectedIds.length > 1
            ? `${validSelectedIds.length} Fixtures Selected`
            : selectedFixture
              ? `Inspector · ${selectedFixture.id}`
              : "Fixture Inspector"}
        </h2>
        {validSelectedIds.length > 1 && (
          <button
            type="button"
            data-testid="batch-clear-selection-btn"
            onClick={onClearMultiSelect}
            className="h-6 px-2 rounded border border-steel bg-pitch font-mono text-[10px] text-fog hover:text-frost"
          >
            Single
          </button>
        )}
      </div>

      <ScrollArea className="flex-1 min-h-0 p-3">
        {validSelectedIds.length === 0 ? (
          <div className="py-10 text-center text-xs font-mono text-fog">
            Select a patched fixture.
          </div>
        ) : validSelectedIds.length > 1 ? (
          /* MULTI-SELECT BATCH INSPECTOR */
          <div
            data-testid="patch-batch-inspector"
            className="flex flex-col gap-3"
          >
            <div className="flex flex-col gap-1.5 bg-pitch border border-steel/70 rounded p-2.5">
              <label
                htmlFor="batch-role-select"
                className="font-mono text-[10px] uppercase text-fog"
              >
                Batch Auto-Pilot Category
              </label>
              <select
                id="batch-role-select"
                data-testid="batch-role-select"
                defaultValue=""
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "__noop") return;
                  onBatchRoleChange(raw ? (raw as FixtureRole) : null);
                }}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
              >
                <option value="__noop">Choose category to apply…</option>
                <option value="">Unassigned (Global)</option>
                {FIXTURE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {formatFixtureRoleLabel(r)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2.5 bg-pitch border border-steel/70 rounded p-2.5">
              <span className="font-mono text-[10px] uppercase text-fog font-semibold">
                Batch Calibration
              </span>
              <div className="flex flex-col gap-2">
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono text-[10px] text-fog">Gamma</span>
                  <NumericSlider
                    ariaLabel="Batch Gamma"
                    value={batchCalDraft.gamma}
                    defaultValue={2.2}
                    min={1}
                    max={4}
                    step={0.05}
                    precision={2}
                    onChange={(gamma) => onBatchCalFieldChange({ gamma })}
                  />
                </div>
                <label className="flex flex-col gap-0.5">
                  <span className="font-mono text-[10px] text-fog">
                    White Mode
                  </span>
                  <select
                    aria-label="Batch White Mode"
                    value={batchCalDraft.white_mode}
                    onChange={(e) =>
                      onBatchCalFieldChange({
                        white_mode: e.target.value as WhiteMode,
                      })
                    }
                    className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost"
                  >
                    <option value="replace">replace</option>
                    <option value="add">add</option>
                    <option value="off">off</option>
                  </select>
                </label>
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono text-[10px] text-fog">
                    Min Dimmer
                  </span>
                  <NumericSlider
                    ariaLabel="Batch Min Dimmer"
                    value={batchCalDraft.min_dimmer_dmx}
                    defaultValue={0}
                    min={0}
                    max={254}
                    step={1}
                    precision={0}
                    onChange={(v) =>
                      onBatchCalFieldChange({ min_dimmer_dmx: Math.round(v) })
                    }
                  />
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono text-[10px] text-fog">
                    Max Dimmer
                  </span>
                  <NumericSlider
                    ariaLabel="Batch Max Dimmer"
                    value={batchCalDraft.max_dimmer_dmx}
                    defaultValue={255}
                    min={1}
                    max={255}
                    step={1}
                    precision={0}
                    onChange={(v) =>
                      onBatchCalFieldChange({ max_dimmer_dmx: Math.round(v) })
                    }
                  />
                </div>
              </div>
              <button
                type="button"
                data-testid="batch-apply-calibration-btn"
                onClick={onBatchApplyFullCalibration}
                className="h-8 w-full rounded bg-ember hover:bg-burnt text-xs font-medium text-frost"
              >
                Apply Calibration to {validSelectedIds.length} Fixtures
              </button>
            </div>

            {(() => {
              const st = useTaktStore.getState();
              const selectedMovingHeads = st.showState.patch.filter(
                (fx) =>
                  validSelectedIds.includes(fx.id) &&
                  hasMovingHeadCapabilities(
                    st.fixtureDetailsCache[fx.profile],
                    fx.mode,
                  ).hasPanTilt,
              );
              if (selectedMovingHeads.length === 0) return null;
              return (
                <div className="bg-pitch border border-steel/70 rounded p-2.5">
                  <StageBoundsInspector
                    fixture={selectedMovingHeads[0]}
                    fixtures={selectedMovingHeads}
                  />
                </div>
              );
            })()}

            <button
              type="button"
              data-testid="batch-unpatch-btn"
              onClick={onBatchUnpatch}
              className="h-8 w-full inline-flex items-center justify-center gap-1.5 rounded border border-signal/70 bg-signal/20 hover:bg-signal/35 text-xs font-medium text-frost"
            >
              <Trash2 className="w-3.5 h-3.5 text-signal" />
              <span>Unpatch {validSelectedIds.length} Fixtures</span>
            </button>
          </div>
        ) : (
          selectedFixture && (
            /* SINGLE FIXTURE INSPECTOR */
            <div className="flex flex-col gap-3">
              {/* Name + Quick Locate/Unpatch */}
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="inspector-fixture-name"
                  className="font-mono text-[10px] uppercase text-fog"
                >
                  Fixture Name
                </label>
                <input
                  id="inspector-fixture-name"
                  data-testid="inspector-fixture-name-input"
                  type="text"
                  value={inspectorNameDraft}
                  onChange={(e) => onInspectorNameChange(e.target.value)}
                  onBlur={onCommitInspectorName}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onCommitInspectorName();
                    if (e.key === "Escape") onCancelInspectorName();
                  }}
                  className="h-7 bg-pitch border border-steel rounded px-2 text-xs font-sans text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                />
                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    type="button"
                    data-testid="inspector-locate-btn"
                    aria-pressed={identifiedFixtureId === selectedFixture.id}
                    onClick={() => onToggleLocate(selectedFixture.id)}
                    className={`h-7 inline-flex items-center justify-center gap-1 rounded border font-mono text-xs ${
                      identifiedFixtureId === selectedFixture.id
                        ? "bg-frost border-frost text-void font-semibold"
                        : "bg-ink border-steel text-mist hover:border-ember"
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    <span>
                      {identifiedFixtureId === selectedFixture.id
                        ? "Stop Locate"
                        : "Locate"}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="inspector-unpatch-btn"
                    onClick={() => onUnpatchSingle(selectedFixture.id)}
                    className="h-7 inline-flex items-center justify-center gap-1 rounded border border-signal/70 bg-signal/15 hover:bg-signal/30 font-mono text-xs text-frost"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-signal" />
                    <span>Unpatch</span>
                  </button>
                </div>
              </div>

              {/* Profile & Jump to Fixtures */}
              <div className="bg-pitch border border-steel/70 rounded p-2 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[10px] uppercase text-fog">
                    Profile
                  </span>
                  <span className="font-mono text-[10px] text-mist truncate">
                    {selectedDetail?.summary.name ?? selectedFixture.profile}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="inspector-open-in-fixtures-btn"
                  onClick={() =>
                    onInspectProfileInFixtures(selectedFixture.profile)
                  }
                  className="h-7 w-full inline-flex items-center justify-center gap-1.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember hover:text-frost"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Inspect / Edit Profile in Fixtures</span>
                </button>
              </div>

              {/* DMX Address & Move (commits on Enter, valid Blur, or Apply) */}
              <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] uppercase text-fog font-semibold">
                    DMX Address
                  </span>
                  <span className="font-mono text-[10px] text-ember">
                    {formatCompactFootprint(selectedFixture)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 items-end">
                  <label className="flex flex-col gap-0.5">
                    <span className="font-mono text-[10px] text-fog">Uni</span>
                    <input
                      aria-label="Fixture Universe"
                      data-testid="inspector-universe-input"
                      type="number"
                      min={1}
                      max={256}
                      value={inspectorUniDraft}
                      onChange={(e) => onInspectorUniChange(e.target.value)}
                      onBlur={onCommitInspectorMove}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onCommitInspectorMove();
                      }}
                      className="h-7 bg-ink border border-steel rounded px-1.5 text-xs font-mono text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="font-mono text-[10px] text-fog">Addr</span>
                    <input
                      aria-label="Fixture Address"
                      data-testid="inspector-address-input"
                      type="number"
                      min={1}
                      max={512}
                      value={inspectorAddrDraft}
                      onChange={(e) => onInspectorAddrChange(e.target.value)}
                      onBlur={onCommitInspectorMove}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onCommitInspectorMove();
                      }}
                      className="h-7 bg-ink border border-steel rounded px-1.5 text-xs font-mono text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                    />
                  </label>
                  <button
                    type="button"
                    data-testid="inspector-move-apply-btn"
                    onClick={onCommitInspectorMove}
                    className="h-7 inline-flex items-center justify-center rounded border border-steel bg-ink hover:border-ember text-xs font-mono text-frost"
                  >
                    Apply
                  </button>
                </div>
                <button
                  type="button"
                  data-testid="inspector-pick-grid-btn"
                  onClick={() => onTogglePickOnGrid(selectedFixture.id)}
                  className={`h-7 w-full inline-flex items-center justify-center gap-1.5 rounded border font-mono text-xs ${
                    movingFixtureId === selectedFixture.id
                      ? "border-ember bg-ember text-frost"
                      : "border-steel bg-ink text-mist hover:border-ember"
                  }`}
                >
                  <Move className="w-3 h-3" />
                  <span>
                    {movingFixtureId === selectedFixture.id
                      ? "Picking Grid Cell…"
                      : "Pick Address on Grid"}
                  </span>
                </button>
              </div>

              {/* In-Place DMX Mode Switcher */}
              <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-2">
                <label
                  htmlFor="inspector-dmx-mode"
                  className="font-mono text-[10px] uppercase text-fog font-semibold flex items-center justify-between"
                >
                  <span>DMX Mode</span>
                  <span className="text-ember">
                    {selectedFixture.channel_count}ch
                  </span>
                </label>
                <select
                  id="inspector-dmx-mode"
                  aria-label="Fixture DMX Mode"
                  data-testid="inspector-dmx-mode-select"
                  value={selectedFixture.mode}
                  onChange={(e) => onRequestModeSwitch(e.target.value)}
                  className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                >
                  {(selectedDetail?.expanded_modes ?? []).length > 0 ? (
                    (selectedDetail?.expanded_modes ?? []).map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name} ({m.channel_count}ch)
                      </option>
                    ))
                  ) : (
                    <option value={selectedFixture.mode}>
                      {selectedFixture.mode} ({selectedFixture.channel_count}ch)
                    </option>
                  )}
                </select>

                {modeConflict &&
                  modeConflict.fixtureId === selectedFixture.id && (
                    <div
                      data-testid="mode-switch-conflict-card"
                      className="rounded border border-ember bg-ember/15 p-2 flex flex-col gap-2 text-xs"
                    >
                      <div className="text-[11px] text-frost leading-snug">
                        <strong>{modeConflict.targetMode}</strong> (
                        {modeConflict.targetChannelCount}ch){" "}
                        {modeConflict.conflict.collidingFixtures.length > 0
                          ? `overlaps ${modeConflict.conflict.collidingFixtures
                              .map(
                                (c) =>
                                  `${c.name} (U${c.universe}.${pad3(c.address)})`,
                              )
                              .join(", ")}`
                          : "overflows channel 512"}
                        .
                      </div>
                      <div className="flex flex-col gap-1">
                        {!modeConflict.conflict.overflowsUniverseBoundary && (
                          <button
                            type="button"
                            data-testid="mode-switch-shift-btn"
                            onClick={() =>
                              onResolveModeConflict("shift_following")
                            }
                            className="h-7 w-full rounded bg-ember hover:bg-burnt text-xs font-medium text-frost"
                          >
                            Shift Following Fixtures
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="mode-switch-move-btn"
                          onClick={() =>
                            onResolveModeConflict("move_to_next_free")
                          }
                          className="h-7 w-full rounded border border-steel bg-ink hover:border-ember text-xs text-frost"
                        >
                          Move to Next Free Spot
                        </button>
                        <button
                          type="button"
                          data-testid="mode-switch-cancel-btn"
                          onClick={onCancelModeConflict}
                          className="h-7 w-full rounded border border-steel bg-pitch text-xs text-fog hover:text-mist"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
              </div>

              {/* Auto-Pilot Category */}
              <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1.5">
                <label
                  htmlFor="fixture-autopilot-role"
                  className="text-[10px] font-mono uppercase text-fog font-semibold flex items-center gap-1"
                >
                  <span>Auto-Pilot Category</span>
                  <HelpTooltip
                    testId="cal-help-autopilot-role"
                    text="Optional behavioral category for Energy Auto-Pilot (Wash, Pixel Bar, Blinder, Strobe). Leave Unassigned to keep global behavior."
                  />
                </label>
                <select
                  id="fixture-autopilot-role"
                  aria-label="Auto-Pilot Category"
                  data-testid="fixture-role-select"
                  value={selectedFixture.role ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    onUpdateRole(
                      selectedFixture.id,
                      raw ? (raw as FixtureRole) : null,
                    );
                  }}
                  className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                >
                  <option value="">Unassigned (Global)</option>
                  {FIXTURE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {formatFixtureRoleLabel(r)}
                    </option>
                  ))}
                </select>
                {!selectedFixture.role && selectedSuggestedRole && (
                  <button
                    type="button"
                    data-testid="fixture-apply-suggested-role"
                    onClick={() =>
                      onUpdateRole(selectedFixture.id, selectedSuggestedRole)
                    }
                    className="h-7 px-2 rounded border border-ember/60 bg-ember/15 hover:bg-ember/25 text-[11px] font-mono text-frost"
                  >
                    Use {formatFixtureRoleLabel(selectedSuggestedRole)}
                  </button>
                )}
              </div>

              {/* Dimmer & White Calibration (canonical NumericSlider controls) */}
              <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-2.5">
                <span className="font-mono text-[10px] uppercase text-fog font-semibold">
                  Dimmer &amp; White Calibration
                </span>

                <div className="flex flex-col gap-1">
                  <div className="text-[10px] font-mono uppercase text-fog flex items-center gap-1">
                    <span>Gamma</span>
                    <HelpTooltip
                      testId="cal-help-gamma"
                      text="Perceptual dimming curve exponent (1.0 = linear DMX, 2.2 = smooth LED curve)."
                    />
                  </div>
                  <NumericSlider
                    ariaLabel="Gamma"
                    value={selectedFixture.calibration.gamma}
                    defaultValue={2.2}
                    min={1.0}
                    max={4.0}
                    step={0.05}
                    precision={2}
                    onChange={(gamma) => onUpdateCalField({ gamma })}
                  />
                </div>

                <div className="flex flex-col gap-0.5">
                  <label
                    htmlFor="cal-white-mode"
                    className="text-[10px] font-mono uppercase text-fog flex items-center gap-1"
                  >
                    <span>White Mode</span>
                    <HelpTooltip
                      testId="cal-help-white-mode"
                      text="Controls how RGBW fixtures use their White LED: 'replace' moves shared RGB into W, 'add' boosts W alongside RGB, 'off' uses RGB only."
                    />
                  </label>
                  <select
                    id="cal-white-mode"
                    aria-label="White Mode"
                    value={selectedFixture.calibration.white_mode}
                    onChange={(e) =>
                      onUpdateCalField({
                        white_mode: e.target.value as WhiteMode,
                      })
                    }
                    className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                  >
                    <option value="replace">replace</option>
                    <option value="add">add</option>
                    <option value="off">off</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="text-[10px] font-mono uppercase text-fog flex items-center gap-1">
                    <span>Min Dimmer</span>
                    <HelpTooltip
                      testId="cal-help-min-dimmer"
                      text="Lowest non-zero DMX value (0–254) where LEDs visibly ignite."
                    />
                  </div>
                  <NumericSlider
                    ariaLabel="Min Dimmer DMX"
                    value={selectedFixture.calibration.min_dimmer_dmx}
                    defaultValue={0}
                    min={0}
                    max={254}
                    step={1}
                    precision={0}
                    onChange={(v) =>
                      onUpdateCalField({ min_dimmer_dmx: Math.round(v) })
                    }
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="text-[10px] font-mono uppercase text-fog flex items-center gap-1">
                    <span>Max Dimmer</span>
                    <HelpTooltip
                      testId="cal-help-max-dimmer"
                      text="Upper DMX ceiling (1–255) for dimmer output."
                    />
                  </div>
                  <NumericSlider
                    ariaLabel="Max Dimmer DMX"
                    value={selectedFixture.calibration.max_dimmer_dmx}
                    defaultValue={255}
                    min={1}
                    max={255}
                    step={1}
                    precision={0}
                    onChange={(v) =>
                      onUpdateCalField({ max_dimmer_dmx: Math.round(v) })
                    }
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="text-[10px] font-mono uppercase text-fog flex items-center gap-1">
                    <span>White Gain</span>
                    <HelpTooltip
                      testId="cal-help-white-gain"
                      text="Multiplier (0.0–2.0) applied to the derived White channel."
                    />
                  </div>
                  <NumericSlider
                    ariaLabel="White Gain"
                    value={selectedFixture.calibration.white_gain}
                    defaultValue={1.0}
                    min={0}
                    max={2.0}
                    step={0.05}
                    precision={2}
                    onChange={(white_gain) => onUpdateCalField({ white_gain })}
                  />
                </div>

                {selectedHasPanTilt && (
                  <StageBoundsInspector fixture={selectedFixture} />
                )}
              </div>
            </div>
          )
        )}
      </ScrollArea>
    </aside>
  );
}
