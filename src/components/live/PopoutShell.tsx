import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowDownLeft } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getEffectiveLivePages } from "../../lib/liveGridLogic";
import {
  type EngineSnapshotDto,
  isTauriEnvironment,
  type ShowSnapshotDto,
  useTaktStore,
} from "../../store/useTaktStore";
import { DmxMonitor } from "../DmxMonitor";
import { LiveStagePreview2D } from "../LiveStagePreview2D";
import { LiveColorMixPanel } from "./LiveColorMixPanel";
import { LiveCueListPanel } from "./LiveCueListPanel";
import { LiveGridPageView } from "./LiveGridPageView";

interface PopoutShellProps {
  panel: string;
}

export function PopoutShell({ panel }: PopoutShellProps) {
  const showState = useTaktStore((s) => s.showState);
  const fohShowLock = useTaktStore((s) => s.fohShowLock);
  const blackout = useTaktStore((s) => s.blackout);
  const grandMaster = useTaktStore((s) => s.grandMaster);
  const keyBindings = useTaktStore((s) => s.keyBindings);
  const setBlackout = useTaktStore((s) => s.setBlackout);
  const upsertLiveTab = useTaktStore((s) => s.upsertLiveTab);
  const initEngineConnection = useTaktStore((s) => s.initEngineConnection);
  const applyShowSnapshot = useTaktStore((s) => s.applyShowSnapshot);
  const applyEngineSnapshot = useTaktStore((s) => s.applyEngineSnapshot);
  const closePopoutWindow = useTaktStore((s) => s.closePopoutWindow);

  const [popoutZoom, setPopoutZoom] = useState(1);

  const needs44HzStream = panel === "stage_2d" || panel === "monitor";

  useEffect(() => {
    if (needs44HzStream) {
      return initEngineConnection();
    }
    if (!isTauriEnvironment()) return;
    let cancelled = false;
    const syncSnapshots = async () => {
      try {
        const [showSnap, engSnap] = await Promise.all([
          invoke<ShowSnapshotDto>("get_show_snapshot_command"),
          invoke<EngineSnapshotDto>("get_engine_snapshot_command"),
        ]);
        if (!cancelled) {
          applyShowSnapshot(showSnap);
          applyEngineSnapshot(engSnap);
        }
      } catch {
        // Ignore transient IPC errors during close
      }
    };
    void syncSnapshots();
    let unlisten: (() => void) | null = null;
    void listen("taktlight:api-event", () => {
      void syncSnapshots();
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    const timer = window.setInterval(() => {
      void syncSnapshots();
    }, 500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (unlisten) unlisten();
    };
  }, [
    needs44HzStream,
    initEngineConnection,
    applyShowSnapshot,
    applyEngineSnapshot,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "z") {
        e.preventDefault();
        if (e.shiftKey) void useTaktStore.getState().redoShow();
        else void useTaktStore.getState().undoShow();
      } else if (k === "y") {
        e.preventDefault();
        void useTaktStore.getState().redoShow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const { pages } = useMemo(
    () =>
      getEffectiveLivePages({
        ...showState,
        key_bindings: { ...(showState.key_bindings ?? {}), ...keyBindings },
      }),
    [showState, keyBindings],
  );

  const livePage = useMemo(() => {
    if (panel === "pads") return pages[0] ?? null;
    if (!panel.startsWith("tab:")) return null;
    const tabId = panel.slice("tab:".length);
    return pages.find((t) => t.id === tabId) ?? null;
  }, [panel, pages]);

  const title = useMemo(() => {
    if (panel === "color_mix") return "Color Mix";
    if (panel === "cue_list") return "Cue List (GO)";
    if (panel === "stage_2d") return "2D Stage Preview";
    if (panel === "monitor") return "DMX Monitor";
    if (livePage) return livePage.name;
    return panel;
  }, [panel, livePage]);

  const handleRedock = async () => {
    if (isTauriEnvironment()) {
      await getCurrentWindow().close();
    } else {
      await closePopoutWindow(panel);
    }
  };

  return (
    <div
      data-testid={`popout-shell-${panel}`}
      className="h-screen w-screen overflow-hidden bg-void text-frost flex flex-col select-none"
    >
      <header className="h-10 shrink-0 border-b border-steel bg-pitch px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-xs font-bold tracking-wider text-ember">
            TAKTLIGHT
          </span>
          <span className="text-steel">/</span>
          <span className="font-mono text-xs font-semibold uppercase tracking-wider text-frost truncate">
            {title}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-[11px] text-mist">
            GM {Math.round(grandMaster * 100)}%
          </span>
          <button
            type="button"
            data-testid="popout-blackout-btn"
            aria-pressed={blackout}
            onClick={() => void setBlackout(!blackout)}
            className={`h-7 px-2.5 rounded border font-mono text-[10px] font-bold uppercase ${
              blackout
                ? "border-signal bg-signal text-frost"
                : "border-steel bg-ink text-mist hover:border-signal"
            }`}
          >
            BLACKOUT
          </button>
          <button
            type="button"
            data-testid="popout-redock-btn"
            onClick={() => void handleRedock()}
            className="h-7 inline-flex items-center gap-1 rounded border border-steel bg-ink px-2.5 font-mono text-[10px] text-mist hover:border-ember hover:text-frost"
          >
            <ArrowDownLeft className="w-3.5 h-3.5" />
            Re-dock
          </button>
        </div>
      </header>

      <main className="flex-1 min-h-0 p-2.5 flex flex-col overflow-hidden">
        {panel === "color_mix" ? (
          <LiveColorMixPanel
            keyMappingActive={false}
            selectedMappingTarget={null}
            onSelectKeyTarget={() => undefined}
            keyBindings={keyBindings}
          />
        ) : panel === "cue_list" ? (
          <LiveCueListPanel
            keyMappingActive={false}
            midiMappingActive={false}
            selectedMappingTarget={null}
            midiLearnTarget={null}
            onSelectKeyTarget={() => undefined}
            onSelectMidiTarget={() => undefined}
            keyBindings={keyBindings}
            spaceGoActive={true}
          />
        ) : panel === "stage_2d" ? (
          <div className="flex-1 min-h-0 rounded border border-steel bg-slate-dark p-2 flex flex-col">
            <LiveStagePreview2D />
          </div>
        ) : panel === "monitor" ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <DmxMonitor />
          </div>
        ) : livePage ? (
          <LiveGridPageView
            page={livePage}
            allPages={pages}
            zoom={popoutZoom}
            editMode={false}
            fohShowLock={fohShowLock}
            keyMappingActive={false}
            midiMappingActive={false}
            onChangeZoom={setPopoutZoom}
            onToggleEditMode={() => undefined}
            onCommitPage={(next) => void upsertLiveTab(next)}
            onSendItemToPage={() => undefined}
            onRequestNewFaderAt={() => undefined}
            onEditFaderDef={() => undefined}
            allowEditPalette={false}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center font-mono text-xs text-fog">
            Panel "{panel}" not found in current show.
          </div>
        )}
      </main>
    </div>
  );
}
