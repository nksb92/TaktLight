import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useModalA11y } from "../lib/useModalA11y";
import { useTaktStore } from "../store/useTaktStore";

export type RigCheckFixtureStatus = "pass" | "issue";

const TEST_COLORS: Array<{
  id: string;
  label: string;
  hex: string | null;
  swatch: string;
}> = [
  { id: "white", label: "White", hex: null, swatch: "#FFFFFF" },
  { id: "red", label: "Red", hex: "#FF0000", swatch: "#FF2222" },
  { id: "green", label: "Green", hex: "#00FF00", swatch: "#22CC55" },
  { id: "blue", label: "Blue", hex: "#0000FF", swatch: "#2255FF" },
];

export function RigCheckModal({
  open,
  onClose,
  initialFixtureId,
  statusById: controlledStatusById,
  onStatusChange,
}: {
  open: boolean;
  onClose: () => void;
  initialFixtureId?: string | null;
  statusById?: Record<string, RigCheckFixtureStatus>;
  onStatusChange?: (
    updater: (
      prev: Record<string, RigCheckFixtureStatus>,
    ) => Record<string, RigCheckFixtureStatus>,
  ) => void;
}) {
  const patch = useTaktStore((s) => s.showState.patch);
  const setIdentifiedFixture = useTaktStore((s) => s.setIdentifiedFixture);
  const setQuickColorOverride = useTaktStore((s) => s.setQuickColorOverride);

  const [stepIdx, setStepIdx] = useState(0);
  const [colorIdx, setColorIdx] = useState(0);
  const [localStatusById, setLocalStatusById] = useState<
    Record<string, RigCheckFixtureStatus>
  >({});

  const statusById = controlledStatusById ?? localStatusById;
  const updateStatus = (
    updater: (
      prev: Record<string, RigCheckFixtureStatus>,
    ) => Record<string, RigCheckFixtureStatus>,
  ) => {
    if (onStatusChange) {
      onStatusChange(updater);
    } else {
      setLocalStatusById(updater);
    }
  };

  useEffect(() => {
    if (!open) return;
    if (initialFixtureId) {
      const idx = patch.findIndex((f) => f.id === initialFixtureId);
      setStepIdx(idx >= 0 ? idx : 0);
    } else {
      setStepIdx(0);
    }
  }, [initialFixtureId, open, patch]);

  const safeIdx = patch.length > 0 ? Math.min(stepIdx, patch.length - 1) : 0;
  const activeFixture = patch[safeIdx] ?? null;
  const activeColor = TEST_COLORS[colorIdx] ?? TEST_COLORS[0];

  const handleClose = () => {
    void setIdentifiedFixture(null);
    void setQuickColorOverride(null);
    onClose();
  };

  const dialogRef = useModalA11y(open, handleClose);

  // Drive real live Locate + Quick-Color test output for the currently inspected fixture
  useEffect(() => {
    if (!open || !activeFixture) return;
    void setIdentifiedFixture(activeFixture.id);
    void setQuickColorOverride(activeColor.hex);
  }, [
    open,
    activeFixture,
    activeColor.hex,
    setIdentifiedFixture,
    setQuickColorOverride,
  ]);

  // Clean up on unmount
  useEffect(() => {
    if (!open) return;
    return () => {
      void setIdentifiedFixture(null);
      void setQuickColorOverride(null);
    };
  }, [open, setIdentifiedFixture, setQuickColorOverride]);

  // Keyboard navigation: Left/Right step fixtures, Space cycles W/R/G/B
  useEffect(() => {
    if (!open || patch.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (tag === "SELECT" || tag === "INPUT") return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setStepIdx((cur) => (cur + 1) % patch.length);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setStepIdx((cur) => (cur - 1 + patch.length) % patch.length);
      } else if (e.key === " ") {
        e.preventDefault();
        setColorIdx((cur) => (cur + 1) % TEST_COLORS.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, patch.length]);

  if (!open) return null;

  const passCount = Object.values(statusById).filter((s) => s === "pass")
    .length;
  const issueCount = Object.values(statusById).filter((s) => s === "issue")
    .length;

  return (
    <div
      data-testid="rig-check-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      className="fixed inset-0 z-50 bg-void/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="60-Second Pre-Show Rig Check"
        data-testid="rig-check-modal"
        className="w-full max-w-lg bg-slate-dark border border-steel rounded-panel shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 bg-pitch border-b border-steel">
          <div className="flex items-center gap-2">
            <Sun className="w-4 h-4 text-ember" />
            <h2 className="font-sans text-sm font-semibold text-frost">
              60-Second Pre-Show Rig Check
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close Rig Check"
            onClick={handleClose}
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost hover:border-fog"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3">
          {!activeFixture ? (
            <p className="font-mono text-xs text-fog">
              Patch at least one fixture to run Rig Check.
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 bg-pitch border border-steel rounded p-3">
                <div className="flex flex-col gap-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-fog uppercase shrink-0">
                      Fixture {safeIdx + 1} / {patch.length}
                    </span>
                    <select
                      aria-label="Jump to Fixture"
                      data-testid="rig-check-fixture-jump-select"
                      value={activeFixture.id}
                      onChange={(e) => {
                        const idx = patch.findIndex(
                          (f) => f.id === e.target.value,
                        );
                        if (idx >= 0) setStepIdx(idx);
                      }}
                      className="h-6 max-w-[200px] bg-ink border border-steel rounded px-1.5 font-mono text-[11px] text-mist focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                    >
                      {patch.map((fx, i) => {
                        const st = statusById[fx.id];
                        const tag =
                          st === "issue" ? " [!]" : st === "pass" ? " [OK]" : "";
                        return (
                          <option key={fx.id} value={fx.id}>
                            {i + 1}. {fx.name} (U{fx.universe}.
                            {String(fx.address).padStart(3, "0")}){tag}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <span
                    data-testid="rig-check-fixture-name"
                    className="font-sans text-base font-semibold text-frost truncate"
                  >
                    {activeFixture.name}
                  </span>
                  <span className="font-mono text-[11px] text-mist">
                    U{activeFixture.universe}.
                    {String(activeFixture.address).padStart(3, "0")}–
                    {String(
                      activeFixture.address + activeFixture.channel_count - 1,
                    ).padStart(3, "0")}{" "}
                    · {activeFixture.mode}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-testid="rig-check-prev-btn"
                    onClick={() =>
                      setStepIdx(
                        (cur) => (cur - 1 + patch.length) % patch.length,
                      )
                    }
                    className="h-8 w-8 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-fog hover:text-frost"
                    aria-label="Previous fixture"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    data-testid="rig-check-next-btn"
                    onClick={() =>
                      setStepIdx((cur) => (cur + 1) % patch.length)
                    }
                    className="h-8 w-8 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-fog hover:text-frost"
                    aria-label="Next fixture"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* W / R / G / B Cycle Swatches */}
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Test Output
                </span>
                <div className="flex items-center gap-1.5">
                  {TEST_COLORS.map((c, idx) => (
                    <button
                      key={c.id}
                      type="button"
                      data-testid={`rig-check-color-${c.id}`}
                      aria-pressed={colorIdx === idx}
                      onClick={() => setColorIdx(idx)}
                      className={`h-7 px-2.5 rounded border font-mono text-[11px] inline-flex items-center justify-center gap-1.5 transition-colors ${
                        colorIdx === idx
                          ? "bg-slate border-ember text-frost font-semibold"
                          : "bg-ink border-steel text-mist hover:border-fog"
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-steel"
                        style={{ backgroundColor: c.swatch }}
                      />
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Pass / Issue Checkoff */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="rig-check-mark-pass"
                    onClick={() => {
                      updateStatus((prev) => ({
                        ...prev,
                        [activeFixture.id]: "pass",
                      }));
                      setStepIdx((cur) => (cur + 1) % patch.length);
                    }}
                    className={`h-8 px-3 rounded border font-mono text-xs inline-flex items-center justify-center gap-1.5 ${
                      statusById[activeFixture.id] === "pass"
                        ? "bg-pine/30 border-pine text-frost font-semibold"
                        : "bg-ink border-steel text-mist hover:border-pine"
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-pine" />
                    <span>Pass &amp; Next</span>
                  </button>
                  <button
                    type="button"
                    data-testid="rig-check-mark-issue"
                    onClick={() => {
                      updateStatus((prev) => ({
                        ...prev,
                        [activeFixture.id]: "issue",
                      }));
                      setStepIdx((cur) => (cur + 1) % patch.length);
                    }}
                    className={`h-8 px-3 rounded border font-mono text-xs inline-flex items-center justify-center gap-1.5 ${
                      statusById[activeFixture.id] === "issue"
                        ? "bg-signal/25 border-signal text-frost font-semibold"
                        : "bg-ink border-steel text-mist hover:border-signal"
                    }`}
                  >
                    <AlertCircle className="w-3.5 h-3.5 text-signal" />
                    <span>Flag Issue</span>
                  </button>
                </div>
                <span
                  data-testid="rig-check-summary"
                  className="font-mono text-[11px] text-fog"
                >
                  {passCount} OK · {issueCount} flagged
                </span>
              </div>
            </>
          )}
        </div>

        <div className="px-4 py-2.5 bg-pitch border-t border-steel flex items-center justify-end gap-2 font-mono">
          <button
            type="button"
            data-testid="rig-check-done-btn"
            onClick={handleClose}
            className="h-8 inline-flex items-center justify-center px-3 rounded border border-ember bg-ember text-frost text-xs font-semibold hover:bg-burnt"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
