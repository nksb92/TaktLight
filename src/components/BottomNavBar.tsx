import { Cable, Layers, LayoutGrid, Monitor, Radio } from "lucide-react";
import { useTaktStore } from "../store/useTaktStore";

export function BottomNavBar() {
  const activeTab = useTaktStore((s) => s.activeTab);
  const setActiveTab = useTaktStore((s) => s.setActiveTab);
  const fohShowLock = useTaktStore((s) => s.fohShowLock);

  const isStudio =
    activeTab === "studio" ||
    activeTab === "grid" ||
    activeTab === "palettes" ||
    activeTab === "scenes" ||
    activeTab === "timeline";

  return (
    <footer
      data-testid="bottom-nav-dock"
      className="sticky bottom-0 z-30 bg-slate-dark/95 backdrop-blur border-t-[1.5px] border-steel px-4 py-2 flex justify-center"
    >
      <nav
        aria-label="Workspace Views"
        className="flex flex-wrap items-center justify-center gap-1.5 bg-ink border border-steel rounded-panel p-1 shadow-lg"
      >
        <button
          type="button"
          disabled={fohShowLock}
          title={fohShowLock ? "Disabled while FOH Show Lock is active" : undefined}
          aria-pressed={activeTab === "fixtures"}
          onClick={() => setActiveTab("fixtures")}
          className={`h-7 inline-flex items-center justify-center gap-1.5 px-3 rounded font-sans text-xs font-medium transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
            activeTab === "fixtures"
              ? "bg-ember text-frost"
              : "text-fog hover:text-mist"
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Fixtures</span>
        </button>

        <button
          type="button"
          disabled={fohShowLock}
          title={fohShowLock ? "Disabled while FOH Show Lock is active" : undefined}
          aria-pressed={activeTab === "patch"}
          onClick={() => setActiveTab("patch")}
          className={`h-7 inline-flex items-center justify-center gap-1.5 px-3 rounded font-sans text-xs font-medium transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
            activeTab === "patch"
              ? "bg-ember text-frost"
              : "text-fog hover:text-mist"
          }`}
        >
          <Cable className="w-3.5 h-3.5" />
          <span>Patch</span>
        </button>

        <button
          type="button"
          disabled={fohShowLock}
          title={fohShowLock ? "Disabled while FOH Show Lock is active" : undefined}
          aria-pressed={isStudio}
          onClick={() => setActiveTab("studio")}
          className={`h-7 inline-flex items-center justify-center gap-1.5 px-3 rounded font-sans text-xs font-medium transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
            isStudio ? "bg-ember text-frost" : "text-fog hover:text-mist"
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          <span>Studio</span>
        </button>

        <button
          type="button"
          data-testid="nav-live-tab"
          aria-pressed={activeTab === "live"}
          onClick={() => setActiveTab("live")}
          className={`h-7 inline-flex items-center justify-center gap-1.5 px-3 rounded font-sans text-xs font-medium transition-colors ${
            activeTab === "live"
              ? "bg-ember text-frost"
              : "text-fog hover:text-mist"
          }`}
        >
          <Radio className="w-3.5 h-3.5" />
          <span>Live</span>
        </button>

        <button
          type="button"
          disabled={fohShowLock}
          title={fohShowLock ? "Disabled while FOH Show Lock is active" : undefined}
          aria-pressed={activeTab === "monitor"}
          onClick={() => setActiveTab("monitor")}
          className={`h-7 inline-flex items-center justify-center gap-1.5 px-3 rounded font-sans text-xs font-medium transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
            activeTab === "monitor"
              ? "bg-ember text-frost"
              : "text-fog hover:text-mist"
          }`}
        >
          <Monitor className="w-3.5 h-3.5" />
          <span>Monitor</span>
        </button>
      </nav>
    </footer>
  );
}
