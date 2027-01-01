import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  FolderOpen,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  evaluateGettingStartedProgress,
  GETTING_STARTED_STEPS,
  type GettingStartedStepDef,
  type GettingStartedStepId,
} from "../lib/gettingStartedLogic";
import { STARTER_SHOWS } from "../lib/starterShows";
import { useTaktStore } from "../store/useTaktStore";
import type { WorkspaceTab } from "../store/types";
import { ScrollArea } from "./ui";

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findSpotlightRect(selectors: string[]): SpotlightRect | null {
  if (typeof document === "undefined") return null;
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 4 && rect.height > 4) {
      return {
        top: Math.max(4, rect.top - 4),
        left: Math.max(4, rect.left - 4),
        width: rect.width + 8,
        height: rect.height + 8,
      };
    }
  }
  return null;
}

export function GettingStartedTour() {
  const open = useTaktStore((s) => s.gettingStartedOpen);
  const dismissed = useTaktStore((s) => s.gettingStartedDismissed);
  const openGettingStarted = useTaktStore((s) => s.openGettingStarted);
  const closeGettingStarted = useTaktStore((s) => s.closeGettingStarted);
  const activeTab = useTaktStore((s) => s.activeTab);
  const setActiveTab = useTaktStore((s) => s.setActiveTab);
  const showState = useTaktStore((s) => s.showState);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const fohShowLock = useTaktStore((s) => s.fohShowLock);
  const importShowXml = useTaktStore((s) => s.importShowXml);

  const [collapsed, setCollapsed] = useState(false);
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const [focusedStepId, setFocusedStepId] =
    useState<GettingStartedStepId | null>(null);
  const [visitedTabs, setVisitedTabs] = useState<Set<WorkspaceTab>>(
    () => new Set([activeTab]),
  );
  const [manualCompleted, setManualCompleted] = useState<
    Set<GettingStartedStepId>
  >(() => new Set());
  const [spotlightRect, setSpotlightRect] = useState<SpotlightRect | null>(
    null,
  );
  const [loadingStarter, setLoadingStarter] = useState(false);
  const autoCheckedRef = useRef(false);

  // Track visited workspaces for automatic checklist progress
  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  // Show-safe first-launch auto-trigger when 0 fixtures are patched
  useEffect(() => {
    if (autoCheckedRef.current) return;
    autoCheckedRef.current = true;
    if (!dismissed && !fohShowLock && showState.patch.length === 0) {
      openGettingStarted();
    }
  }, [dismissed, fohShowLock, openGettingStarted, showState.patch.length]);

  const progress = useMemo(
    () =>
      evaluateGettingStartedProgress({
        showState,
        activeScenes,
        visitedTabs,
        manualCompleted,
      }),
    [activeScenes, manualCompleted, showState, visitedTabs],
  );

  const focusedStep = useMemo(
    () =>
      GETTING_STARTED_STEPS.find((s) => s.id === focusedStepId) ?? null,
    [focusedStepId],
  );

  // Track & update spotlight bounding box while a step is focused
  useEffect(() => {
    if (!open || collapsed || fohShowLock || !focusedStep) {
      setSpotlightRect(null);
      return;
    }

    const refresh = () => {
      setSpotlightRect(findSpotlightRect(focusedStep.spotlightSelectors));
    };

    refresh();
    const t1 = window.setTimeout(refresh, 120);
    const t2 = window.setTimeout(refresh, 350);
    window.addEventListener("resize", refresh);
    window.addEventListener("scroll", refresh, true);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", refresh);
      window.removeEventListener("scroll", refresh, true);
    };
  }, [activeTab, collapsed, focusedStep, fohShowLock, open]);

  if (!open || fohShowLock) return null;

  const handleGoToStep = (
    step: GettingStartedStepDef,
    overrideTab?: WorkspaceTab,
  ) => {
    const dest = overrideTab ?? step.targetTab;
    setFocusedStepId(step.id);
    setActiveTab(dest);
    if (collapsed) setCollapsed(false);
  };

  const handleToggleStepDone = (stepId: GettingStartedStepId) => {
    setManualCompleted((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  };

  const handleLoadStarterShow = async () => {
    const starter = STARTER_SHOWS[0];
    if (!starter || loadingStarter) return;
    setLoadingStarter(true);
    try {
      await importShowXml(starter.xml);
      setFocusedStepId("studio_fx");
      setActiveTab("studio");
    } finally {
      setLoadingStarter(false);
    }
  };

  const handleDismiss = () => {
    setFocusedStepId(null);
    closeGettingStarted(dontShowAgain);
  };

  return (
    <>
      {/* Non-blocking spotlight highlight ring around target workspace control */}
      {spotlightRect && (
        <div
          data-testid="getting-started-spotlight"
          aria-hidden="true"
          style={{
            top: `${spotlightRect.top}px`,
            left: `${spotlightRect.left}px`,
            width: `${spotlightRect.width}px`,
            height: `${spotlightRect.height}px`,
          }}
          className="fixed z-30 pointer-events-none rounded-panel border-2 border-ember shadow-[0_0_0_3px_rgba(255,85,0,0.28),0_0_24px_rgba(255,85,0,0.35)] transition-all duration-150"
        />
      )}

      {/* Persistent floating Getting Started checklist drawer */}
      <aside
        aria-label="Getting Started Checklist"
        data-testid="getting-started-drawer"
        className="fixed bottom-16 right-4 z-40 w-[340px] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-9rem)] rounded-panel border border-steel bg-slate-dark shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-3 py-2 bg-ink border-b border-steel flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="w-4 h-4 text-ember shrink-0" />
            <span className="font-sans text-xs font-semibold text-frost truncate">
              Getting Started
            </span>
            <span
              data-testid="getting-started-progress-badge"
              className="h-5 px-1.5 rounded bg-pitch border border-steel font-mono text-[10px] text-mist inline-flex items-center justify-center shrink-0"
            >
              {progress.completedCount}/{progress.totalCount}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label={collapsed ? "Expand Getting Started" : "Collapse Getting Started"}
              data-testid="getting-started-collapse-btn"
              onClick={() => setCollapsed((v) => !v)}
              className="h-6 w-6 rounded border border-steel bg-slate-dark text-fog hover:text-frost hover:border-ember inline-flex items-center justify-center"
            >
              {collapsed ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              aria-label="Close Getting Started"
              data-testid="getting-started-close-btn"
              onClick={handleDismiss}
              className="h-6 w-6 rounded border border-steel bg-slate-dark text-fog hover:text-frost hover:border-ember inline-flex items-center justify-center"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {!collapsed && (
          <>
            <ScrollArea className="flex-1 min-h-0 p-2.5">
              <ol className="flex flex-col gap-2">
                {GETTING_STARTED_STEPS.map((step) => {
                  const done = progress.completed[step.id];
                  const isFocused = focusedStepId === step.id;
                  const isNext = progress.nextStepId === step.id;

                  return (
                    <li
                      key={step.id}
                      data-testid={`getting-started-step-${step.id}`}
                      data-completed={done ? "true" : "false"}
                      className={`rounded border p-2 flex flex-col gap-1.5 transition-colors ${
                        isFocused
                          ? "bg-ink border-ember"
                          : done
                            ? "bg-pitch/60 border-steel/60"
                            : isNext
                              ? "bg-ink/80 border-steel"
                              : "bg-pitch/40 border-steel/60"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <button
                            type="button"
                            aria-label={`Mark step ${step.index} ${done ? "incomplete" : "complete"}`}
                            data-testid={`getting-started-check-${step.id}`}
                            onClick={() => handleToggleStepDone(step.id)}
                            className={`mt-0.5 h-5 w-5 rounded border shrink-0 inline-flex items-center justify-center font-mono text-[10px] ${
                              done
                                ? "bg-pine border-pine text-frost"
                                : "bg-pitch border-steel text-fog hover:border-ember"
                            }`}
                          >
                            {done ? <Check className="w-3 h-3" /> : step.index}
                          </button>
                          <div className="min-w-0">
                            <div
                              className={`font-sans text-xs font-semibold leading-tight ${
                                done ? "text-fog line-through" : "text-frost"
                              }`}
                            >
                              {step.title}
                            </div>
                            <p className="mt-0.5 text-[11px] text-fog leading-snug">
                              {step.summary}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                        {step.id === "fixtures" &&
                          showState.patch.length === 0 && (
                            <button
                              type="button"
                              data-testid="getting-started-load-starter-btn"
                              disabled={loadingStarter}
                              onClick={() => void handleLoadStarterShow()}
                              className="h-6 px-2 rounded border border-steel bg-pitch hover:border-ember text-[10px] font-mono text-mist hover:text-frost inline-flex items-center justify-center gap-1 disabled:opacity-40"
                            >
                              <FolderOpen className="w-3 h-3 text-ember" />
                              <span>
                                {loadingStarter
                                  ? "Loading…"
                                  : "Load Starter Show"}
                              </span>
                            </button>
                          )}
                        {step.secondaryTab && step.secondaryLabel && (
                          <button
                            type="button"
                            data-testid={`getting-started-secondary-${step.id}`}
                            onClick={() =>
                              handleGoToStep(step, step.secondaryTab)
                            }
                            className="h-6 px-2 rounded border border-steel bg-pitch hover:border-ember text-[10px] font-mono text-mist hover:text-frost inline-flex items-center justify-center gap-1"
                          >
                            <span>{step.secondaryLabel}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid={`getting-started-go-${step.id}`}
                          onClick={() => handleGoToStep(step)}
                          className={`h-6 px-2 rounded border text-[10px] font-mono inline-flex items-center justify-center gap-1 ${
                            isFocused || isNext
                              ? "bg-ember/20 border-ember text-frost font-semibold hover:bg-ember/30"
                              : "bg-pitch border-steel text-mist hover:border-ember hover:text-frost"
                          }`}
                        >
                          <span>Go there</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </ScrollArea>

            <div className="px-3 py-2 border-t border-steel bg-ink flex items-center justify-between gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-fog cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="getting-started-dont-show-checkbox"
                  checked={dontShowAgain}
                  onChange={(e) => setDontShowAgain(e.target.checked)}
                  className="rounded border-steel bg-pitch accent-ember"
                />
                <span>Don&apos;t show again</span>
              </label>
              <button
                type="button"
                data-testid="getting-started-dismiss-btn"
                onClick={handleDismiss}
                className="h-7 px-2.5 rounded border border-steel bg-slate-dark hover:border-ember font-mono text-[11px] text-frost inline-flex items-center justify-center gap-1"
              >
                {progress.completedCount === progress.totalCount ? (
                  <>
                    <Sparkles className="w-3 h-3 text-ember" />
                    <span>Finish</span>
                  </>
                ) : (
                  <span>Dismiss</span>
                )}
              </button>
            </div>
          </>
        )}
      </aside>
    </>
  );
}
