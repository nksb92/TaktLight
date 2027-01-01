import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Suspense, useEffect } from "react";
import { BottomNavBar } from "./components/BottomNavBar";
import { GettingStartedTour } from "./components/GettingStartedTour";
import { KeyboardShortcutsModal } from "./components/KeyboardShortcutsModal";
import { PopoutShell } from "./components/live/PopoutShell";
import { MissingAudioModal } from "./components/MissingAudioModal";
import { MissingFixtureModal } from "./components/MissingFixtureModal";
import { SettingsModal } from "./components/SettingsModal";
import { TopStatusBar } from "./components/TopStatusBar";
import {
  DmxMonitor,
  FixtureBuilder,
  LiveControlView,
  PatchView,
  StudioWorkspace,
} from "./components/workspaces";
import { useModalA11y } from "./lib/useModalA11y";
import { isTauriEnvironment, useTaktStore } from "./store/useTaktStore";

export function App() {
  const popoutPanel =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("popout")
      : null;
  if (popoutPanel) {
    return <PopoutShell panel={popoutPanel} />;
  }
  return <MainAppShell />;
}

function MainAppShell() {
  const activeTab = useTaktStore((s) => s.activeTab);
  const initEngineConnection = useTaktStore((s) => s.initEngineConnection);
  const closePromptOpen = useTaktStore((s) => s.closePromptOpen);
  const pendingUnsavedAction = useTaktStore((s) => s.pendingUnsavedAction);
  const isDirty = useTaktStore((s) => s.isDirty);
  const outputEnabled = useTaktStore((s) => s.outputEnabled);
  const cancelUnsavedAction = useTaktStore((s) => s.cancelUnsavedAction);
  const confirmUnsavedAction = useTaktStore((s) => s.confirmUnsavedAction);
  const hasAutosaveRecovery = useTaktStore((s) => s.hasAutosaveRecovery);
  const recoverAutosave = useTaktStore((s) => s.recoverAutosave);
  const discardAutosave = useTaktStore((s) => s.discardAutosave);
  const patchToast = useTaktStore((s) => s.patchToast);
  const dismissToast = useTaktStore((s) => s.dismissToast);
  const canUndo = useTaktStore((s) => s.canUndo);
  const undoShow = useTaktStore((s) => s.undoShow);
  const fohShowLock = useTaktStore((s) => s.fohShowLock);
  const uiScalePct = useTaktStore((s) => s.uiScalePct);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.style.fontSize = `${(uiScalePct / 100) * 16}px`;
    return () => {
      document.documentElement.style.fontSize = "";
    };
  }, [uiScalePct]);
  const isErrorToast =
    patchToast !== null &&
    /fail|error|not found|invalid|collision|missing|warning|cannot/i.test(
      patchToast,
    );

  const isWarningToast =
    isErrorToast &&
    patchToast !== null &&
    /warning/i.test(patchToast) &&
    !/fail|error|not found|invalid|collision|cannot/i.test(patchToast);

  useEffect(() => {
    if (patchToast === null) return;
    const timer = window.setTimeout(
      () => {
        dismissToast();
      },
      isErrorToast ? 10000 : 5000,
    );
    return () => window.clearTimeout(timer);
  }, [isErrorToast, patchToast, dismissToast]);
  const closeDialogRef = useModalA11y(closePromptOpen, () =>
    cancelUnsavedAction(),
  );

  useEffect(() => {
    const disconnect = initEngineConnection();
    if (isTauriEnvironment()) {
      const raf = requestAnimationFrame(() => {
        void invoke("close_splashscreen").catch(() => undefined);
      });
      let unlistenPopout: (() => void) | null = null;
      void listen<string[]>("taktlight:popout-windows-changed", (ev) => {
        useTaktStore.getState().setOpenPopoutPanels(ev.payload ?? []);
      }).then((fn) => {
        unlistenPopout = fn;
      });
      return () => {
        cancelAnimationFrame(raf);
        if (unlistenPopout) unlistenPopout();
        disconnect();
      };
    }
    return () => {
      disconnect();
    };
  }, [initEngineConnection]);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === "TEXTAREA" || target.isContentEditable) {
          return;
        }
        if (tag === "INPUT") {
          const inputType = ((target as HTMLInputElement).type || "text").toLowerCase();
          if (
            inputType === "text" ||
            inputType === "number" ||
            inputType === "search" ||
            inputType === "url" ||
            inputType === "email" ||
            inputType === "password" ||
            inputType === "tel"
          ) {
            return;
          }
        }
      }
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  useEffect(() => {
    if (!isTauriEnvironment()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const win = getCurrentWindow();
        const fn = await win.onCloseRequested((event) => {
          const state = useTaktStore.getState();
          if (state.isDirty || state.outputEnabled) {
            event.preventDefault();
            void state.requestProjectAction({ type: "close_window" });
          }
        });
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      } catch {
        // Ignore outside full Tauri webview
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    const onGlobalShortcuts = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      const st = useTaktStore.getState();
      if (st.mappingOverlayMode === "key") return;
      if (e.key === "?") {
        e.preventDefault();
        st.setShortcutsModalOpen(!st.shortcutsModalOpen);
      } else if (e.shiftKey && (e.key === "B" || e.key === "b")) {
        e.preventDefault();
        void st.setBlackout(!st.blackout);
      }
    };
    window.addEventListener("keydown", onGlobalShortcuts);
    return () => window.removeEventListener("keydown", onGlobalShortcuts);
  }, []);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const state = useTaktStore.getState();
      if (state.isDirty || state.outputEnabled) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Prevent native WebView pinch-to-zoom (WebKitGTK/Safari gesturestart/gesturechange) and unhandled Ctrl+Wheel page zoom
  useEffect(() => {
    const preventGesture = (e: Event) => {
      e.preventDefault();
    };
    const preventCtrlWheelZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    window.addEventListener("gesturestart", preventGesture, { passive: false });
    window.addEventListener("gesturechange", preventGesture, { passive: false });
    window.addEventListener("gestureend", preventGesture, { passive: false });
    window.addEventListener("wheel", preventCtrlWheelZoom, { passive: false });
    return () => {
      window.removeEventListener("gesturestart", preventGesture);
      window.removeEventListener("gesturechange", preventGesture);
      window.removeEventListener("gestureend", preventGesture);
      window.removeEventListener("wheel", preventCtrlWheelZoom);
    };
  }, []);

  const unsavedActionType = pendingUnsavedAction?.type ?? "close_window";
  const outputCloseWarningActive =
    outputEnabled &&
    (unsavedActionType === "close_window" ||
      unsavedActionType === "close_project");
  const outputOnlyClosePrompt = !isDirty && outputCloseWarningActive;
  const closeDialogTitle = outputOnlyClosePrompt
    ? "Live DMX Output Active"
    : "Unsaved Show Changes";
  const unsavedPromptBody = outputOnlyClosePrompt
    ? unsavedActionType === "close_project"
      ? "Live DMX output is currently active. Closing this project will stop output to your fixtures. Are you sure you want to close it?"
      : "Live DMX output is currently active. Closing TaktLight now will stop output to your fixtures. Are you sure you want to close?"
    : unsavedActionType === "new_project"
      ? "You have unsaved changes in your current project. Do you want to save before creating a new project?"
      : unsavedActionType === "open_project" || unsavedActionType === "open_recent"
        ? "You have unsaved changes in your current project. Do you want to save before opening another project?"
        : unsavedActionType === "close_project"
          ? "You have unsaved changes in your current project. Do you want to save before closing this project?"
          : "You have unsaved changes in your current project. Do you want to save before closing?";
  const unsavedSaveLabel =
    unsavedActionType === "new_project"
      ? "Save & New"
      : unsavedActionType === "open_project" || unsavedActionType === "open_recent"
        ? "Save & Open"
        : "Save & Close";

  const isStudio =
    activeTab === "studio" ||
    activeTab === "grid" ||
    activeTab === "palettes" ||
    activeTab === "scenes" ||
    activeTab === "timeline";
  const isFullViewportWorkspace =
    isStudio ||
    activeTab === "live" ||
    activeTab === "fixtures" ||
    activeTab === "patch" ||
    activeTab === "monitor";

  return (
    <div
      className={
        isFullViewportWorkspace
          ? "h-screen overflow-hidden bg-void text-mist font-sans flex flex-col"
          : "min-h-screen bg-void text-mist font-sans flex flex-col"
      }
    >
      <TopStatusBar />
      {hasAutosaveRecovery && (
        <div
          data-testid="autosave-recovery-banner"
          className="shrink-0 bg-ember/15 border-b border-ember px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-frost"
        >
          <span>
            An unsaved autosave snapshot newer than this project was found.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="autosave-discard-btn"
              onClick={() => void discardAutosave()}
              className="h-7 inline-flex items-center justify-center px-2.5 rounded border border-steel bg-ink text-mist hover:border-fog"
            >
              Discard
            </button>
            <button
              type="button"
              data-testid="autosave-recover-btn"
              onClick={() => void recoverAutosave()}
              className="h-7 inline-flex items-center justify-center px-2.5 rounded bg-ember hover:bg-burnt text-frost font-semibold"
            >
              Recover Autosave
            </button>
          </div>
        </div>
      )}
      <main
        className={
          isFullViewportWorkspace
            ? "flex-1 min-h-0 p-1.5 flex flex-col gap-1.5 w-full"
            : "flex-1 p-4 pb-20 scroll-pb-20 flex flex-col gap-4 max-w-[1920px] w-full mx-auto"
        }
      >
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center font-mono text-xs text-fog">
              Loading workspace…
            </div>
          }
        >
          {activeTab === "monitor" && <DmxMonitor />}
          {activeTab === "patch" && <PatchView />}
          {isStudio && <StudioWorkspace />}
          {activeTab === "live" && <LiveControlView />}
          {activeTab === "fixtures" && <FixtureBuilder />}
        </Suspense>
      </main>
      <BottomNavBar />
      <GettingStartedTour />
      <SettingsModal />
      <KeyboardShortcutsModal />
      <MissingAudioModal />
      <MissingFixtureModal />

      {patchToast && (
        <div
          role={isErrorToast ? "alert" : "status"}
          aria-live={isErrorToast ? "assertive" : "polite"}
          data-testid="global-toast"
          data-severity={
            isErrorToast ? (isWarningToast ? "warning" : "error") : "info"
          }
          className={`fixed bottom-16 right-4 z-50 max-w-md rounded-panel border bg-slate-dark px-3.5 py-2 shadow-2xl flex items-start gap-3 font-mono text-xs text-frost ${
            isErrorToast
              ? isWarningToast
                ? "border-ember"
                : "border-signal"
              : "border-pine"
          }`}
        >
          <span className="leading-snug break-words">{patchToast}</span>
          {canUndo &&
            !isErrorToast &&
            !fohShowLock &&
            /removed|deleted|unpatched|renamed|arranged|saved|cleared|updated/i.test(
              patchToast,
            ) && (
              <button
                type="button"
                data-testid="toast-undo-btn"
                aria-label="Undo last action"
                onClick={() => {
                  dismissToast();
                  void undoShow();
                }}
                className="shrink-0 h-6 inline-flex items-center justify-center px-2 rounded border border-steel bg-ink text-frost hover:border-ember transition-colors"
              >
                Undo
              </button>
            )}
          <button
            type="button"
            aria-label="Dismiss notification"
            data-testid="global-toast-dismiss"
            onClick={() => dismissToast()}
            className="shrink-0 h-6 w-6 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink leading-none"
          >
            &times;
          </button>
        </div>
      )}

      {closePromptOpen && (
        <div
          ref={closeDialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={closeDialogTitle}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-panel border border-steel bg-slate-dark p-4 shadow-2xl flex flex-col gap-3">
            <h2 className="font-sans text-sm font-semibold text-frost">
              {closeDialogTitle}
            </h2>
            <p className="text-xs text-mist leading-relaxed">
              {unsavedPromptBody}
            </p>
            {isDirty && outputCloseWarningActive && (
              <p className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 text-xs text-frost leading-relaxed">
                Warning: Live DMX output is currently active and will stop if
                you close.
              </p>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => cancelUnsavedAction()}
                className="h-8 inline-flex items-center justify-center px-3 rounded border border-steel bg-ink text-xs font-mono text-mist hover:border-fog"
              >
                Cancel
              </button>
              {outputOnlyClosePrompt ? (
                <button
                  type="button"
                  onClick={() => {
                    void confirmUnsavedAction(false);
                  }}
                  className="h-8 inline-flex items-center justify-center px-3 rounded border border-signal/70 bg-signal/25 text-xs font-mono font-semibold text-frost hover:bg-signal/40"
                >
                  Close Anyway
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      void confirmUnsavedAction(false);
                    }}
                    className="h-8 inline-flex items-center justify-center px-3 rounded border border-signal/70 bg-signal/20 text-xs font-mono text-frost hover:bg-signal/35"
                  >
                    Don&apos;t Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void confirmUnsavedAction(true);
                    }}
                    className="h-8 inline-flex items-center justify-center px-3 rounded bg-ember hover:bg-burnt text-xs font-mono font-semibold text-frost"
                  >
                    {unsavedSaveLabel}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
