import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  Move,
  Pencil,
  Printer,
  RefreshCw,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FIXTURE_ROLES,
  type FixtureCalibration,
  type FixtureInstance,
  type FixtureRole,
  formatFixtureRoleLabel,
  formatFixtureRoleShortBadge,
  formatUniverseProtocolSublabel,
  getFixtureFootprint,
  getUniverseFreeStats,
  previewPlacement,
  resolveUniverseDisplayConfig,
  suggestFixtureRole,
  type WhiteMode,
} from "../lib/patchLogic";
import {
  buildPatchSheetCsv,
  buildPatchSheetHtml,
} from "../lib/patchSheetLogic";
import { STARTER_SHOWS } from "../lib/starterShows";
import {
  type UniverseConfig,
  type UsbDmxProfile,
  useTaktStore,
} from "../store/useTaktStore";
import { HelpLink } from "./HelpLink";
import { HelpTooltip } from "./HelpTooltip";
import { ArtNetRdmPanel, StageBoundsInspector } from "./RdmAndStageBoundsPanel";
import { RigCheckModal } from "./RigCheckModal";

const PATCH_AI_BANNER_KEY = "taktlight.patchAiBannerDismissed.v1";
const PATCH_AI_MIGRATION_PROMPT = `Convert my existing lighting show (Daslight .dvc, QLC+ .qxw, SoundSwitch, or DMX patch sheet) into a valid TaktLight .takt.xml (schema version 1.5) show file.
Include:
- <NetworkOutputs> with <Universe id="1" ... />
- <Patch> with each <Fixture id="fx_001" name="..." profile="..." mode="..." universe="1" address="1" x="0.5" y="0.5" />
- <Groups> with fixture targets and <Palettes> / <FxLibrary> / <Scenes> for core color & dimmer looks.
Keep DMX addresses non-overlapping and output clean UTF-8 XML (or use TaktLight's Local MCP tools directly).`;

function loadPatchAiBannerDismissed(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem(PATCH_AI_BANNER_KEY) === "1"
    );
  } catch {
    return false;
  }
}

interface CellOwnership {
  fixture: FixtureInstance;
  segment: "head" | "tail";
  isSplit: boolean;
}

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

function formatFootprintLabel(inst: FixtureInstance): string {
  const fp = getFixtureFootprint(inst);
  const headStr = `U${fp.head.universe}.${pad3(fp.head.startAddress)} to U${fp.head.universe}.${pad3(fp.head.endAddress)}`;
  if (!fp.tail) return headStr;
  return `${headStr} + U${fp.tail.universe}.${pad3(fp.tail.startAddress)} to U${fp.tail.universe}.${pad3(fp.tail.endAddress)}`;
}

function formatProtocolSublabel(config: UniverseConfig): string {
  return formatUniverseProtocolSublabel(config);
}

export function PatchView() {
  const showState = useTaktStore((s) => s.showState);
  const fixtureSummaries = useTaktStore((s) => s.fixtureSummaries);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const rolloverEnabled = useTaktStore((s) => s.rolloverEnabled);
  const openSettingsModal = useTaktStore((s) => s.openSettingsModal);
  const [patchAiBannerDismissed, setPatchAiBannerDismissed] = useState(
    loadPatchAiBannerDismissed,
  );
  const [migrationPromptCopied, setMigrationPromptCopied] = useState(false);

  const handleCopyMigrationPrompt = async () => {
    try {
      await navigator.clipboard.writeText(PATCH_AI_MIGRATION_PROMPT);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
    setMigrationPromptCopied(true);
    window.setTimeout(() => setMigrationPromptCopied(false), 1800);
  };
  const crossProtocolWarning = useTaktStore((s) => s.crossProtocolWarning);
  const selectedFixtureInstanceId = useTaktStore(
    (s) => s.selectedFixtureInstanceId,
  );
  const focusedPatchUniverse = useTaktStore((s) => s.focusedPatchUniverse);
  const identifiedFixtureId = useTaktStore((s) => s.identifiedFixtureId);
  const usbDmxDevices = useTaktStore((s) => s.usbDmxDevices);
  const refreshUsbDmxDevices = useTaktStore((s) => s.refreshUsbDmxDevices);

  const patchFixtures = useTaktStore((s) => s.patchFixtures);
  const setIdentifiedFixture = useTaktStore((s) => s.setIdentifiedFixture);
  const moveFixturePatch = useTaktStore((s) => s.moveFixturePatch);
  const unpatchFixture = useTaktStore((s) => s.unpatchFixture);
  const renameFixture = useTaktStore((s) => s.renameFixture);
  const momentaryLocateRef = useRef<string | null>(null);
  const momentaryLocateConsumedRef = useRef<boolean>(false);
  const [renamingFixtureId, setRenamingFixtureId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>("");
  const updateFixtureCalibration = useTaktStore(
    (s) => s.updateFixtureCalibration,
  );
  const updateFixtureRole = useTaktStore((s) => s.updateFixtureRole);
  const autoDetectFixtureRoles = useTaktStore(
    (s) => s.autoDetectFixtureRoles,
  );
  const setRolloverEnabled = useTaktStore((s) => s.setRolloverEnabled);
  const resolveSplitFixtures = useTaktStore((s) => s.resolveSplitFixtures);
  const markUniverseReviewed = useTaktStore((s) => s.markUniverseReviewed);
  const configureUniverse = useTaktStore((s) => s.configureUniverse);
  const undoShow = useTaktStore((s) => s.undoShow);
  const redoShow = useTaktStore((s) => s.redoShow);
  const selectFixtureInstance = useTaktStore((s) => s.selectFixtureInstance);
  const setFocusedPatchUniverse = useTaktStore(
    (s) => s.setFocusedPatchUniverse,
  );
  const setActiveTab = useTaktStore((s) => s.setActiveTab);
  const patchHandoffPreset = useTaktStore((s) => s.patchHandoffPreset);
  const clearPatchHandoffPreset = useTaktStore(
    (s) => s.clearPatchHandoffPreset,
  );
  const upsertGroup = useTaktStore((s) => s.upsertGroup);

  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    patchHandoffPreset?.profileId || fixtureSummaries[0]?.id || "",
  );
  const activeProfile = useMemo(
    () =>
      fixtureSummaries.find((f) => f.id === selectedProfileId) ??
      fixtureSummaries[0],
    [fixtureSummaries, selectedProfileId],
  );
  const [selectedModeName, setSelectedModeName] = useState<string>(
    patchHandoffPreset?.modeName || activeProfile?.modes[0]?.name || "",
  );
  const [namePrefix, setNamePrefix] = useState<string>(
    patchHandoffPreset?.aliasPrefix || "Tube",
  );
  const [defaultGroupName, setDefaultGroupName] = useState<string>(
    patchHandoffPreset?.defaultGroupName || "",
  );
  const [fixtureCount, setFixtureCount] = useState<number>(1);
  const [fixtureCountDraft, setFixtureCountDraft] = useState<string>("1");
  const [startUniverse, setStartUniverse] = useState<number>(1);
  const [startUniverseDraft, setStartUniverseDraft] = useState<string>("1");
  const [startAddress, setStartAddress] = useState<number>(1);
  const [startAddressDraft, setStartAddressDraft] = useState<string>("1");

  const [movingFixtureId, setMovingFixtureId] = useState<string | null>(null);
  const [pointerDragging, setPointerDragging] = useState<boolean>(false);
  const [hoverTarget, setHoverTarget] = useState<{
    universe: number;
    address: number;
  } | null>(null);
  const [editingUniverseId, setEditingUniverseId] = useState<number | null>(
    null,
  );
  const [rigCheckOpen, setRigCheckOpen] = useState(false);
  const importShowXml = useTaktStore((s) => s.importShowXml);

  const handleExportPatchCsv = () => {
    const csv = buildPatchSheetCsv(
      showState.name || "TaktLight Show",
      showState.patch,
      showState.network_outputs.universes,
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(showState.name || "taktlight").replace(/[^a-z0-9_-]+/gi, "_")}_patch_sheet.csv`;
    a.click();
    URL.revokeObjectURL(url);
    useTaktStore.setState({ patchToast: "Exported DMX Patch Sheet (.csv)" });
  };

  const handlePrintPatchSheet = () => {
    const html = buildPatchSheetHtml(
      showState.name || "TaktLight Show",
      showState.patch,
      showState.network_outputs.universes,
    );
    const win = window.open("", "_blank", "width=960,height=720");
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.focus();
      win.print();
    } else {
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(showState.name || "taktlight").replace(/[^a-z0-9_-]+/gi, "_")}_patch_sheet.html`;
      a.click();
      URL.revokeObjectURL(url);
    }
    useTaktStore.setState({ patchToast: "Opened printable DMX Patch Sheet" });
  };
  const [patchContextMenu, setPatchContextMenu] = useState<{
    fixtureId: string;
    x: number;
    y: number;
  } | null>(null);

  const [pendingDrag, setPendingDrag] = useState<{
    fixtureId: string;
    startX: number;
    startY: number;
    universe: number;
    address: number;
  } | null>(null);

  useEffect(() => {
    if (!patchContextMenu) return;
    const close = () => setPatchContextMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [patchContextMenu]);

  useEffect(() => {
    if (!pendingDrag) return;
    let dragging = false;
    let latestTarget: { universe: number; address: number } | null = null;

    const resolveCellAt = (
      x: number,
      y: number,
    ): { universe: number; address: number } | null => {
      if (typeof document.elementFromPoint !== "function") return null;
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      const btn = el?.closest?.("[data-patch-uni][data-patch-ch]") as
        | HTMLElement
        | null;
      if (!btn) return null;
      const uni = Number(btn.dataset.patchUni);
      const ch = Number(btn.dataset.patchCh);
      if (Number.isNaN(uni) || Number.isNaN(ch)) return null;
      return { universe: uni, address: ch };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) {
        const dist = Math.hypot(
          e.clientX - pendingDrag.startX,
          e.clientY - pendingDrag.startY,
        );
        if (dist < 5) return;
        dragging = true;
        setPointerDragging(true);
        setMovingFixtureId(pendingDrag.fixtureId);
      }
      const hit = resolveCellAt(e.clientX, e.clientY);
      if (hit) {
        latestTarget = hit;
        setHoverTarget(hit);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (dragging) {
        const hit = resolveCellAt(e.clientX, e.clientY) ?? latestTarget;
        if (hit) {
          void moveFixturePatch(pendingDrag.fixtureId, hit.universe, hit.address);
        }
        setPointerDragging(false);
        setMovingFixtureId(null);
        setHoverTarget(null);
      }
      setPendingDrag(null);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [moveFixturePatch, pendingDrag]);

  useEffect(() => {
    if (!activeProfile) return;
    if (!activeProfile.modes.some((m) => m.name === selectedModeName)) {
      setSelectedModeName(activeProfile.modes[0]?.name ?? "");
    }
  }, [activeProfile, selectedModeName]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      const isEditingText =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (e.shiftKey) {
          e.preventDefault();
          void redoShow();
        } else {
          e.preventDefault();
          void undoShow();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void redoShow();
        return;
      }
      if (isEditingText) return;

      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        void setRolloverEnabled(!rolloverEnabled);
      } else if (e.key === "PageUp") {
        e.preventDefault();
        setFocusedPatchUniverse(Math.max(1, focusedPatchUniverse - 1));
      } else if (e.key === "PageDown") {
        e.preventDefault();
        setFocusedPatchUniverse(focusedPatchUniverse + 1);
      } else if (e.key === "Escape" && movingFixtureId) {
        setMovingFixtureId(null);
        setHoverTarget(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    focusedPatchUniverse,
    movingFixtureId,
    redoShow,
    rolloverEnabled,
    setFocusedPatchUniverse,
    setRolloverEnabled,
    undoShow,
  ]);

  const movingFixture = useMemo(
    () => showState.patch.find((f) => f.id === movingFixtureId) ?? null,
    [movingFixtureId, showState.patch],
  );

  const ghostPreview = useMemo(() => {
    if (!movingFixture || !hoverTarget) return null;
    return previewPlacement(
      showState.patch,
      showState.network_outputs.universes,
      movingFixture.name,
      hoverTarget.universe,
      hoverTarget.address,
      movingFixture.channel_count,
      rolloverEnabled,
      movingFixture.id,
    );
  }, [
    hoverTarget,
    movingFixture,
    rolloverEnabled,
    showState.network_outputs.universes,
    showState.patch,
  ]);

  const ghostMaskByUniverse = useMemo(() => {
    const map = new Map<number, Set<number>>();
    if (!movingFixture || !ghostPreview) return map;

    const previewInst: FixtureInstance = {
      ...movingFixture,
      universe: ghostPreview.universe,
      address: ghostPreview.address,
    };
    const fp = getFixtureFootprint(previewInst);
    const headSet = new Set<number>();
    for (let a = fp.head.startAddress; a <= fp.head.endAddress; a++) {
      headSet.add(a);
    }
    map.set(fp.head.universe, headSet);

    if (fp.tail) {
      const tailSet = new Set<number>();
      for (let a = fp.tail.startAddress; a <= fp.tail.endAddress; a++) {
        tailSet.add(a);
      }
      map.set(fp.tail.universe, tailSet);
    }
    return map;
  }, [ghostPreview, movingFixture]);

  const ownershipByUniverse = useMemo(() => {
    const map = new Map<number, Map<number, CellOwnership>>();
    const ensureUni = (u: number) => {
      let inner = map.get(u);
      if (!inner) {
        inner = new Map<number, CellOwnership>();
        map.set(u, inner);
      }
      return inner;
    };

    for (const fixture of showState.patch) {
      const fp = getFixtureFootprint(fixture);
      const isSplit = fp.tail !== null;
      const headMap = ensureUni(fp.head.universe);
      for (let a = fp.head.startAddress; a <= fp.head.endAddress; a++) {
        headMap.set(a, { fixture, segment: "head", isSplit });
      }
      if (fp.tail) {
        const tailMap = ensureUni(fp.tail.universe);
        for (let a = fp.tail.startAddress; a <= fp.tail.endAddress; a++) {
          tailMap.set(a, { fixture, segment: "tail", isSplit: true });
        }
      }
    }
    return map;
  }, [showState.patch]);

  const fixtureOrderIndexById = useMemo(() => {
    const sorted = [...showState.patch].sort(
      (a, b) => a.universe - b.universe || a.address - b.address || a.id.localeCompare(b.id),
    );
    const map = new Map<string, number>();
    sorted.forEach((fx, idx) => {
      map.set(fx.id, idx);
    });
    return map;
  }, [showState.patch]);

  const selectedFixture = useMemo(
    () =>
      showState.patch.find((f) => f.id === selectedFixtureInstanceId) ??
      showState.patch[0] ??
      null,
    [selectedFixtureInstanceId, showState.patch],
  );

  const pairUniverses = [focusedPatchUniverse, focusedPatchUniverse + 1];

  useEffect(() => {
    if (!patchHandoffPreset) return;
    if (patchHandoffPreset.profileId) {
      setSelectedProfileId(patchHandoffPreset.profileId);
    }
    if (patchHandoffPreset.modeName) {
      setSelectedModeName(patchHandoffPreset.modeName);
    }
    if (patchHandoffPreset.aliasPrefix) {
      setNamePrefix(patchHandoffPreset.aliasPrefix);
    }
    if (patchHandoffPreset.defaultGroupName !== undefined) {
      setDefaultGroupName(patchHandoffPreset.defaultGroupName);
    }
    clearPatchHandoffPreset();
  }, [clearPatchHandoffPreset, patchHandoffPreset]);

  const handlePatchSubmit = async () => {
    if (!activeProfile) return;
    const mode =
      activeProfile.modes.find((m) => m.name === selectedModeName) ??
      activeProfile.modes[0];
    if (!mode) return;

    const existingIds = new Set(useTaktStore.getState().showState.patch.map((f) => f.id));
    await patchFixtures(
      activeProfile.id,
      mode.name,
      namePrefix.trim() || activeProfile.short_name,
      Math.max(1, Math.min(32, fixtureCount)),
      Math.max(1, startUniverse),
      Math.max(1, Math.min(512, startAddress)),
    );

    const trimmedGroup = defaultGroupName.trim();
    if (trimmedGroup) {
      const nextState = useTaktStore.getState();
      const addedIds = nextState.showState.patch
        .filter((f) => !existingIds.has(f.id))
        .map((f) => f.id);
      if (addedIds.length > 0) {
        const existingGroup = nextState.showState.groups.find(
          (g) => g.name.toLowerCase() === trimmedGroup.toLowerCase(),
        );
        if (existingGroup) {
          await upsertGroup({
            ...existingGroup,
            targets: Array.from(new Set([...existingGroup.targets, ...addedIds])),
          });
        } else {
          const slug = trimmedGroup
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "_")
            .replace(/^_+|_+$/g, "");
          await upsertGroup({
            id: `grp_${slug || "group"}_${Date.now().toString(36)}`,
            name: trimmedGroup,
            targets: addedIds,
            order: "linear",
          });
        }
      }
      setDefaultGroupName("");
    }
  };

  const updateCalField = (patch: Partial<FixtureCalibration>) => {
    if (!selectedFixture) return;
    const nextCal: FixtureCalibration = {
      ...selectedFixture.calibration,
      ...patch,
    };
    void updateFixtureCalibration(
      selectedFixture.id,
      nextCal,
      `cal_${selectedFixture.id}`,
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Dismissible AI Show-Migration Hint Banner (#85) */}
      {!patchAiBannerDismissed && (
        <div
          data-testid="patch-ai-migration-banner"
          className="bg-ember/15 border border-ember/70 rounded-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 text-frost">
            <Sparkles className="w-3.5 h-3.5 text-ember shrink-0" />
            <span>
              Migrating an existing show (Daslight, QLC+, etc.)? An AI coding
              agent can convert your patch, groups &amp; basic scenes into a{" "}
              <code className="font-mono">.takt.xml</code> file.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="patch-copy-migration-prompt-btn"
              onClick={() => void handleCopyMigrationPrompt()}
              className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-ember/80 bg-ink text-xs text-frost hover:bg-ember/25"
            >
              {migrationPromptCopied ? (
                <>
                  <Check className="w-3 h-3 text-pine" />
                  <span>Copied Prompt</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3 text-ember" />
                  <span>Copy Migration Prompt</span>
                </>
              )}
            </button>
            <button
              type="button"
              data-testid="patch-setup-mcp-btn"
              onClick={() => openSettingsModal("automation")}
              className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-slate-dark text-xs text-frost hover:border-ember"
            >
              <span>Setup MCP / API</span>
              <ArrowRight className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Dismiss AI Migration Tip"
              data-testid="patch-dismiss-ai-banner-btn"
              onClick={() => {
                setPatchAiBannerDismissed(true);
                try {
                  window.localStorage.setItem(PATCH_AI_BANNER_KEY, "1");
                } catch {
                  // ignore storage errors
                }
              }}
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-slate-dark text-fog hover:text-frost"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Patch View Toolbar */}
      <section className="bg-slate border border-steel rounded-panel p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 bg-ink border border-steel rounded-md p-1">
            <button
              type="button"
              disabled={focusedPatchUniverse <= 1}
              onClick={() =>
                setFocusedPatchUniverse(Math.max(1, focusedPatchUniverse - 1))
              }
              aria-label="Prev"
              title="Previous Universe Pair (PageUp)"
              className="p-1 rounded text-xs font-mono text-mist hover:bg-slate-dark disabled:opacity-40 flex items-center"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-mono text-xs text-frost font-medium">
              U{focusedPatchUniverse} &amp; U{focusedPatchUniverse + 1}
            </span>
            <button
              type="button"
              onClick={() => setFocusedPatchUniverse(focusedPatchUniverse + 1)}
              aria-label="Next"
              title="Next Universe Pair (PageDown)"
              className="p-1 rounded text-xs font-mono text-mist hover:bg-slate-dark flex items-center"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <HelpTooltip text="When ON, fixtures patched near channel 512 automatically spill remaining channels into the next universe. Shortcut: R.">
            <button
              type="button"
              role="switch"
              data-testid="toggle-rollover-split"
              aria-checked={rolloverEnabled}
              onClick={() => void setRolloverEnabled(!rolloverEnabled)}
              className="flex items-center gap-2 px-2.5 py-1 rounded-md border border-steel bg-ink font-mono text-xs font-semibold text-mist hover:border-ember transition-colors"
            >
              <span
                className={`relative inline-flex w-8 h-4 rounded-full transition-colors ${
                  rolloverEnabled ? "bg-ember" : "bg-slate-dark border border-steel"
                }`}
              >
                <span
                  className={`inline-block w-3 h-3 rounded-full bg-frost transition-transform mt-0.5 ${
                    rolloverEnabled ? "translate-x-4" : "translate-x-0.5"
                  }`}
                />
              </span>
              <span>{rolloverEnabled ? "Rollover: ON" : "Rollover: OFF"}</span>
            </button>
          </HelpTooltip>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {movingFixture && (
            <div className="flex items-center gap-2 mr-1">
              <span className="px-2 py-0.5 rounded bg-ember/20 border border-ember text-ember font-mono text-xs">
                Moving {movingFixture.name}: click any channel cell or press Esc to cancel
              </span>
              <button
                type="button"
                onClick={() => {
                  setMovingFixtureId(null);
                  setPointerDragging(false);
                  setPendingDrag(null);
                  setHoverTarget(null);
                }}
                className="px-2 py-1 rounded bg-ink border border-steel text-xs text-fog hover:text-mist"
              >
                Cancel Move
              </button>
            </div>
          )}
          {showState.patch.length > 0 && (
            <>
              <button
                type="button"
                data-testid="patch-rig-check-btn"
                title="Run 60-Second Pre-Show Rig Check (step through fixtures cycling W/R/G/B)"
                onClick={() => setRigCheckOpen(true)}
                className="px-2.5 py-1.5 rounded-md bg-ink border border-steel text-mist hover:border-ember hover:text-frost font-mono text-xs flex items-center gap-1.5 transition-colors"
              >
                <Sun className="w-3.5 h-3.5 text-ember" />
                <span>Rig Check</span>
              </button>
              <button
                type="button"
                data-testid="patch-export-csv-btn"
                title="Export DMX Patch Sheet as CSV"
                onClick={handleExportPatchCsv}
                className="px-2 py-1.5 rounded-md bg-ink border border-steel text-mist hover:border-fog hover:text-frost font-mono text-xs flex items-center gap-1 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-fog" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                data-testid="patch-print-sheet-btn"
                title="Open printable / Save-as-PDF DMX Patch Sheet"
                onClick={handlePrintPatchSheet}
                className="px-2 py-1.5 rounded-md bg-ink border border-steel text-mist hover:border-fog hover:text-frost font-mono text-xs flex items-center gap-1 transition-colors"
              >
                <Printer className="w-3.5 h-3.5 text-fog" />
                <span>Print / PDF</span>
              </button>
              <button
                type="button"
                data-testid="patch-auto-detect-roles-btn"
                title="Auto-detect Auto-Pilot fixture categories (Wash, Pixel Bar, Blinder, Strobe) from OFL profiles"
                onClick={() => void autoDetectFixtureRoles()}
                className="px-2.5 py-1.5 rounded-md bg-ink border border-steel text-mist hover:border-ember font-mono text-xs flex items-center gap-1.5 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-ember" />
                <span>Auto-Detect Categories</span>
              </button>
            </>
          )}
          <HelpLink topic="patch" label="Patch Docs" />
        </div>
      </section>

      {/* Empty-Patch Onboarding Quickstart Strip & Starter Show Picker (#30) */}
      {showState.patch.length === 0 && (
        <section
          data-testid="patch-empty-quickstart"
          aria-label="Quickstart Onboarding"
          className="bg-slate-dark border border-steel rounded-panel p-3 flex flex-col gap-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-ember shrink-0" />
              <span className="font-sans text-xs font-semibold text-frost">
                Quickstart — Patch a Generic Rig or Load a Starter Show
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
              <button
                type="button"
                data-testid="quickstart-patch-generic-rgb"
                onClick={() =>
                  void patchFixtures(
                    "standard/generic_rgb_3ch.json",
                    "3ch RGB",
                    "Par",
                    4,
                    1,
                    1,
                  )
                }
                className="px-2.5 py-1 rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost transition-colors"
              >
                + 4× Generic RGB (3ch)
              </button>
              <button
                type="button"
                data-testid="quickstart-patch-generic-drgb"
                onClick={() =>
                  void patchFixtures(
                    "standard/generic_dimmer_rgb_4ch.json",
                    "4ch Dimmer+RGB",
                    "Wash",
                    4,
                    1,
                    1,
                  )
                }
                className="px-2.5 py-1 rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost transition-colors"
              >
                + 4× Dimmer+RGB (4ch)
              </button>
              <button
                type="button"
                data-testid="quickstart-patch-rlcv3"
                onClick={() =>
                  void patchFixtures(
                    "standard/rlcv3.json",
                    "8 Segments (RGB + Dimmer)",
                    "Bar",
                    2,
                    1,
                    1,
                  )
                }
                className="px-2.5 py-1 rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost transition-colors"
              >
                + 2× RLCV3 Bar (8seg)
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-steel/50">
            <span className="font-mono text-[10px] uppercase text-fog flex items-center gap-1 mr-1">
              <FolderOpen className="w-3 h-3" />
              <span>Starter Shows:</span>
            </span>
            {STARTER_SHOWS.map((show) => (
              <button
                key={show.id}
                type="button"
                data-testid={`quickstart-starter-${show.id}`}
                title={show.summary}
                onClick={() => void importShowXml(show.xml)}
                className="px-2 py-1 rounded border border-steel bg-pitch text-mist hover:border-cobalt hover:text-frost font-mono text-[10px] transition-colors"
              >
                {show.name}
              </button>
            ))}
          </div>
        </section>
      )}
      <RigCheckModal
        open={rigCheckOpen}
        onClose={() => setRigCheckOpen(false)}
      />

      {showState.read_only_newer_version && (
        <div className="bg-signal/15 border border-signal rounded-panel px-3 py-2 flex items-center gap-2 text-xs text-frost">
          <AlertTriangle className="w-4 h-4 text-signal shrink-0" />
          <span>
            Loaded show uses schema v{showState.version}. Opened in read only mode to protect unsupported tags.
          </span>
        </div>
      )}

      {/* Conditional Cross Protocol Warning */}
      {!rolloverEnabled &&
        (crossProtocolWarning ||
          showState.patch.some((inst) => getFixtureFootprint(inst).tail !== null)) && (
        <div className="bg-slate-dark border border-steel rounded-panel px-3 py-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="px-2 py-0.5 rounded bg-signal/20 border border-signal text-signal font-mono font-semibold flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>CROSS PROTOCOL SPLIT</span>
            </span>
            <button
              type="button"
              data-testid="resolve-split-fixtures-button"
              onClick={() => void resolveSplitFixtures()}
              className="px-2.5 py-0.5 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold transition-colors"
            >
              Move Split Fixtures to Valid Spot
            </button>
          </div>
        </div>
      )}

      {fixtureSummaries.length === 0 && (
        <div
          data-testid="empty-fixtures-onboarding-banner"
          className="bg-slate-dark border border-ember/60 rounded-panel px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="text-xs text-mist">
            <span className="font-semibold text-frost">No fixture profiles loaded yet.</span>{" "}
            Create a custom fixture or import an Open Fixture Library (.json) profile before patching.
          </div>
          <button
            type="button"
            data-testid="go-to-fixtures-btn"
            onClick={() => setActiveTab("fixtures")}
            className="px-3 py-1.5 rounded bg-ember hover:bg-burnt text-frost font-sans text-xs font-semibold transition-colors"
          >
            Open Fixture Builder
          </button>
        </div>
      )}

      {/* Auto-Patch Bar */}
      <section className="bg-slate border border-steel rounded-panel p-3">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-7 gap-2.5 items-end">
          <div className="flex flex-col gap-1 lg:col-span-2">
            <label
              htmlFor="patch-profile-select"
              className="text-[11px] font-mono uppercase tracking-wider text-fog"
            >
              Fixture Profile
            </label>
            <select
              id="patch-profile-select"
              aria-label="Fixture Profile"
              value={activeProfile?.id ?? ""}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="bg-ink border border-steel rounded px-2.5 py-1.5 text-xs text-frost font-sans focus:outline-none focus:border-ember"
            >
              {fixtureSummaries.length === 0 ? (
                <option value="">No fixture profiles (add in Fixtures)</option>
              ) : (
                fixtureSummaries.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="patch-mode-select"
              className="text-[11px] font-mono uppercase tracking-wider text-fog"
            >
              Fixture Mode
            </label>
            <select
              id="patch-mode-select"
              aria-label="Fixture Mode"
              value={selectedModeName}
              onChange={(e) => setSelectedModeName(e.target.value)}
              className="bg-ink border border-steel rounded px-2.5 py-1.5 text-xs text-frost font-mono focus:outline-none focus:border-ember"
            >
              {(activeProfile?.modes ?? []).map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} ({m.channel_count}ch)
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="patch-name-prefix"
              className="text-[11px] font-mono uppercase tracking-wider text-fog"
            >
              Name Prefix
            </label>
            <input
              id="patch-name-prefix"
              aria-label="Name Prefix"
              type="text"
              value={namePrefix}
              onChange={(e) => setNamePrefix(e.target.value)}
              className="bg-ink border border-steel rounded px-2.5 py-1.5 text-xs text-frost font-sans focus:outline-none focus:border-ember"
            />
          </div>

          <div className="grid grid-cols-3 gap-1.5 lg:col-span-2">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="patch-count-input"
                className="text-[11px] font-mono uppercase tracking-wider text-fog"
              >
                Qty
              </label>
              <input
                id="patch-count-input"
                aria-label="Fixture Count"
                type="number"
                min={1}
                max={32}
                value={fixtureCountDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setFixtureCountDraft(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(n)) {
                    setFixtureCount(Math.max(1, Math.min(32, Math.trunc(n))));
                  }
                }}
                onBlur={() => {
                  const n = Number(fixtureCountDraft);
                  const clamped =
                    fixtureCountDraft.trim() !== "" && Number.isFinite(n)
                      ? Math.max(1, Math.min(32, Math.trunc(n)))
                      : 1;
                  setFixtureCount(clamped);
                  setFixtureCountDraft(String(clamped));
                }}
                className="bg-ink border border-steel rounded px-2 py-1.5 text-xs text-frost font-mono focus:outline-none focus:border-ember"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="patch-start-uni"
                className="text-[11px] font-mono uppercase tracking-wider text-fog"
              >
                Universe
              </label>
              <input
                id="patch-start-uni"
                aria-label="Start Universe"
                type="number"
                min={1}
                max={256}
                value={startUniverseDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setStartUniverseDraft(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(n)) {
                    setStartUniverse(Math.max(1, Math.min(256, Math.trunc(n))));
                  }
                }}
                onBlur={() => {
                  const n = Number(startUniverseDraft);
                  const clamped =
                    startUniverseDraft.trim() !== "" && Number.isFinite(n)
                      ? Math.max(1, Math.min(256, Math.trunc(n)))
                      : 1;
                  setStartUniverse(clamped);
                  setStartUniverseDraft(String(clamped));
                }}
                className="bg-ink border border-steel rounded px-2 py-1.5 text-xs text-frost font-mono focus:outline-none focus:border-ember"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="patch-start-addr"
                className="text-[11px] font-mono uppercase tracking-wider text-fog"
              >
                Address
              </label>
              <input
                id="patch-start-addr"
                aria-label="Start Address"
                type="number"
                min={1}
                max={512}
                value={startAddressDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setStartAddressDraft(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(n)) {
                    setStartAddress(Math.max(1, Math.min(512, Math.trunc(n))));
                  }
                }}
                onBlur={() => {
                  const n = Number(startAddressDraft);
                  const clamped =
                    startAddressDraft.trim() !== "" && Number.isFinite(n)
                      ? Math.max(1, Math.min(512, Math.trunc(n)))
                      : 1;
                  setStartAddress(clamped);
                  setStartAddressDraft(String(clamped));
                }}
                className="bg-ink border border-steel rounded px-2 py-1.5 text-xs text-frost font-mono focus:outline-none focus:border-ember"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handlePatchSubmit()}
            disabled={!activeProfile}
            className="px-3 py-1.5 rounded bg-ember hover:bg-burnt text-frost font-sans text-xs font-semibold transition-colors disabled:opacity-40"
          >
            Patch Fixtures
          </button>
        </div>
      </section>

      {/* Dual 512-Channel Universe Patch Grids */}
      <section className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
        {pairUniverses.map((uniId) => {
          const { config, isPreview } = resolveUniverseDisplayConfig(
            showState.network_outputs.universes,
            uniId,
          );
          const stats = getUniverseFreeStats(showState.patch, uniId);
          const cellOwners = ownershipByUniverse.get(uniId);
          const ghostCells = ghostMaskByUniverse.get(uniId);

          const fixturesInUni = showState.patch.filter((inst) => {
            const fp = getFixtureFootprint(inst);
            return fp.head.universe === uniId || fp.tail?.universe === uniId;
          });

          const isArtNet = config.protocol.protocol === "art_net";

          return (
            <div
              key={uniId}
              data-testid={`patch-universe-${uniId}`}
              className={`bg-slate rounded-panel p-3 flex flex-col gap-3 border ${
                isPreview ? "border-dashed border-steel" : "border-steel"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 relative">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-frost">
                    Universe {uniId}
                  </span>
                  <button
                    type="button"
                    data-testid={`universe-protocol-btn-${uniId}`}
                    onClick={() =>
                      setEditingUniverseId(
                        editingUniverseId === uniId ? null : uniId,
                      )
                    }
                    title="Click to configure Art-Net, sACN, or USB-DMX protocol"
                    className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold uppercase border transition-colors cursor-pointer ${
                      isArtNet
                        ? "bg-ember/15 border-ember text-ember hover:bg-ember/25"
                        : config.protocol.protocol === "usb_dmx"
                          ? "bg-plum/15 border-plum text-frost hover:bg-plum/25"
                          : "bg-cobalt/15 border-cobalt text-cobalt hover:bg-cobalt/25"
                    }`}
                  >
                    {isArtNet
                      ? "ARTNET"
                      : config.protocol.protocol === "usb_dmx"
                        ? "USB-DMX"
                        : "SACN"}{" "}
                    ▾
                  </button>
                  <span className="font-mono text-[11px] text-fog">
                    {formatProtocolSublabel(config)}
                  </span>
                  {isPreview && (
                    <span className="px-1.5 py-0.5 rounded bg-ink border border-dashed border-steel font-mono text-[10px] text-fog">
                      Preview next
                    </span>
                  )}
                  {config.review_output && (
                    <button
                      type="button"
                      onClick={() => void markUniverseReviewed(uniId)}
                      className="px-2 py-0.5 rounded bg-ember text-frost font-mono text-[10px] font-semibold hover:bg-burnt"
                    >
                      Review output
                    </button>
                  )}
                </div>
                <span className="font-mono text-xs text-mist">
                  {stats.freeChannels} free | largest block {stats.largestBlock}
                </span>

                {/* Universe Protocol Editor Popover */}
                {editingUniverseId === uniId && (
                  <div
                    data-testid={`universe-protocol-popover-${uniId}`}
                    className="w-full mt-1 bg-slate-dark border border-steel rounded p-2.5 flex flex-wrap items-center gap-2 font-mono text-[11px]"
                  >
                    <label className="flex items-center gap-1 text-fog">
                      <span>Protocol</span>
                      <select
                        aria-label={`Universe ${uniId} Protocol`}
                        value={config.protocol.protocol}
                        onChange={(e) => {
                          const nextProto = e.target.value;
                          if (nextProto === "art_net") {
                            void configureUniverse({
                              id: uniId,
                              review_output: false,
                              protocol: {
                                protocol: "art_net",
                                mode: { mode: "broadcast" },
                                net: 0,
                                subnet: Math.floor((uniId - 1) / 16) % 16,
                                uni: (uniId - 1) % 16,
                              },
                            });
                          } else if (nextProto === "sacn") {
                            void configureUniverse({
                              id: uniId,
                              review_output: false,
                              protocol: {
                                protocol: "sacn",
                                mode: { mode: "multicast" },
                                sacn_universe: Math.max(1, uniId),
                                priority: 100,
                              },
                            });
                          } else {
                            void configureUniverse({
                              id: uniId,
                              review_output: false,
                              protocol: {
                                protocol: "usb_dmx",
                                profile: "enttec_pro",
                                device_serial: null,
                                port_name: null,
                                port_index: 1,
                              },
                            });
                            void refreshUsbDmxDevices();
                          }
                        }}
                        className="bg-ink border border-steel rounded px-1.5 py-0.5 text-frost"
                      >
                        <option value="art_net">Art-Net</option>
                        <option value="sacn">sACN (E1.31)</option>
                        <option value="usb_dmx">USB-DMX</option>
                      </select>
                    </label>

                    {config.protocol.protocol === "art_net" ? (
                      <>
                        <label className="flex items-center gap-1 text-fog">
                          <span>Mode</span>
                          <select
                            aria-label={`Universe ${uniId} ArtNet Mode`}
                            value={config.protocol.mode.mode}
                            onChange={(e) => {
                              if (config.protocol.protocol !== "art_net") return;
                              const nextMode = e.target.value;
                              void configureUniverse({
                                ...config,
                                review_output: false,
                                protocol: {
                                  ...config.protocol,
                                  mode:
                                    nextMode === "unicast"
                                      ? {
                                          mode: "unicast",
                                          target_ip:
                                            config.protocol.mode.mode === "unicast"
                                              ? config.protocol.mode.target_ip
                                              : "192.168.1.100",
                                        }
                                      : { mode: "broadcast" },
                                },
                              });
                            }}
                            className="bg-ink border border-steel rounded px-1.5 py-0.5 text-frost"
                          >
                            <option value="broadcast">Broadcast</option>
                            <option value="unicast">Unicast</option>
                          </select>
                        </label>
                        {config.protocol.mode.mode === "unicast" && (
                          <label className="flex items-center gap-1 text-fog">
                            <span>Target IP</span>
                            <input
                              aria-label={`Universe ${uniId} ArtNet Unicast IP`}
                              type="text"
                              placeholder="192.168.1.100"
                              value={config.protocol.mode.target_ip}
                              onChange={(e) => {
                                if (config.protocol.protocol !== "art_net") return;
                                void configureUniverse({
                                  ...config,
                                  review_output: false,
                                  protocol: {
                                    ...config.protocol,
                                    mode: {
                                      mode: "unicast",
                                      target_ip: e.target.value.trim(),
                                    },
                                  },
                                });
                              }}
                              className="w-28 bg-ink border border-steel rounded px-1.5 py-0.5 text-frost"
                            />
                          </label>
                        )}
                        <label className="flex items-center gap-1 text-fog">
                          <span>Net</span>
                          <input
                            aria-label={`Universe ${uniId} ArtNet Net`}
                            type="number"
                            min={0}
                            max={127}
                            value={config.protocol.net}
                            onChange={(e) => {
                              if (config.protocol.protocol !== "art_net") return;
                              void configureUniverse({
                                ...config,
                                review_output: false,
                                protocol: {
                                  ...config.protocol,
                                  net: Math.max(
                                    0,
                                    Math.min(127, Number(e.target.value) || 0),
                                  ),
                                },
                              });
                            }}
                            className="w-12 bg-ink border border-steel rounded px-1 py-0.5 text-frost"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-fog">
                          <span>Sub</span>
                          <input
                            aria-label={`Universe ${uniId} ArtNet Subnet`}
                            type="number"
                            min={0}
                            max={15}
                            value={config.protocol.subnet}
                            onChange={(e) => {
                              if (config.protocol.protocol !== "art_net") return;
                              void configureUniverse({
                                ...config,
                                review_output: false,
                                protocol: {
                                  ...config.protocol,
                                  subnet: Math.max(
                                    0,
                                    Math.min(15, Number(e.target.value) || 0),
                                  ),
                                },
                              });
                            }}
                            className="w-12 bg-ink border border-steel rounded px-1 py-0.5 text-frost"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-fog">
                          <span>Uni</span>
                          <input
                            aria-label={`Universe ${uniId} ArtNet Uni`}
                            type="number"
                            min={0}
                            max={15}
                            value={config.protocol.uni}
                            onChange={(e) => {
                              if (config.protocol.protocol !== "art_net") return;
                              void configureUniverse({
                                ...config,
                                review_output: false,
                                protocol: {
                                  ...config.protocol,
                                  uni: Math.max(
                                    0,
                                    Math.min(15, Number(e.target.value) || 0),
                                  ),
                                },
                              });
                            }}
                            className="w-12 bg-ink border border-steel rounded px-1 py-0.5 text-frost"
                          />
                        </label>
                      </>
                    ) : config.protocol.protocol === "sacn" ? (
                      <>
                        <label className="flex items-center gap-1 text-fog">
                          <span>Mode</span>
                          <select
                            aria-label={`Universe ${uniId} sACN Mode`}
                            value={config.protocol.mode.mode}
                            onChange={(e) => {
                              if (config.protocol.protocol !== "sacn") return;
                              const nextMode = e.target.value;
                              void configureUniverse({
                                ...config,
                                review_output: false,
                                protocol: {
                                  ...config.protocol,
                                  mode:
                                    nextMode === "unicast"
                                      ? {
                                          mode: "unicast",
                                          target_ip:
                                            config.protocol.mode.mode === "unicast"
                                              ? config.protocol.mode.target_ip
                                              : "192.168.1.100",
                                        }
                                      : { mode: "multicast" },
                                },
                              });
                            }}
                            className="bg-ink border border-steel rounded px-1.5 py-0.5 text-frost"
                          >
                            <option value="multicast">Multicast</option>
                            <option value="unicast">Unicast</option>
                          </select>
                        </label>
                        {config.protocol.mode.mode === "unicast" && (
                          <label className="flex items-center gap-1 text-fog">
                            <span>Target IP</span>
                            <input
                              aria-label={`Universe ${uniId} sACN Unicast IP`}
                              type="text"
                              placeholder="192.168.1.100"
                              value={config.protocol.mode.target_ip}
                              onChange={(e) => {
                                if (config.protocol.protocol !== "sacn") return;
                                void configureUniverse({
                                  ...config,
                                  review_output: false,
                                  protocol: {
                                    ...config.protocol,
                                    mode: {
                                      mode: "unicast",
                                      target_ip: e.target.value.trim(),
                                    },
                                  },
                                });
                              }}
                              className="w-28 bg-ink border border-steel rounded px-1.5 py-0.5 text-frost"
                            />
                          </label>
                        )}
                        <label className="flex items-center gap-1 text-fog">
                          <span>sACN Uni</span>
                          <input
                            aria-label={`Universe ${uniId} sACN Universe`}
                            type="number"
                            min={1}
                            max={63999}
                            value={config.protocol.sacn_universe}
                            onChange={(e) => {
                              if (config.protocol.protocol !== "sacn") return;
                              void configureUniverse({
                                ...config,
                                review_output: false,
                                protocol: {
                                  ...config.protocol,
                                  sacn_universe: Math.max(
                                    1,
                                    Math.min(
                                      63999,
                                      Number(e.target.value) || 1,
                                    ),
                                  ),
                                },
                              });
                            }}
                            className="w-16 bg-ink border border-steel rounded px-1 py-0.5 text-frost"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-fog">
                          <span>Priority</span>
                          <input
                            aria-label={`Universe ${uniId} sACN Priority`}
                            type="number"
                            min={0}
                            max={200}
                            value={config.protocol.priority}
                            onChange={(e) => {
                              if (config.protocol.protocol !== "sacn") return;
                              void configureUniverse({
                                ...config,
                                review_output: false,
                                protocol: {
                                  ...config.protocol,
                                  priority: Math.max(
                                    0,
                                    Math.min(
                                      200,
                                      Number(e.target.value) || 100,
                                    ),
                                  ),
                                },
                              });
                            }}
                            className="w-14 bg-ink border border-steel rounded px-1 py-0.5 text-frost"
                          />
                        </label>
                      </>
                    ) : (
                      <>
                        <HelpTooltip text="ENTTEC Pro uses a hardware-timed 44 Hz MCU buffer. Open DMX / FTDI is host-timed at ~40 Hz via serial BREAK.">
                          <label className="flex items-center gap-1 text-fog">
                            <span>Interface</span>
                            <select
                              aria-label={`Universe ${uniId} USB-DMX Profile`}
                              value={config.protocol.profile}
                              onChange={(e) => {
                                if (config.protocol.protocol !== "usb_dmx") return;
                                const nextProfile = e.target.value as UsbDmxProfile;
                                void configureUniverse({
                                  ...config,
                                  review_output: false,
                                  protocol: {
                                    ...config.protocol,
                                    profile: nextProfile,
                                    port_index:
                                      nextProfile === "enttec_pro"
                                        ? (config.protocol.port_index ?? 1)
                                        : 1,
                                  },
                                });
                              }}
                              className="bg-ink border border-steel rounded px-1.5 py-0.5 text-frost"
                            >
                              <option value="enttec_pro">ENTTEC DMX USB Pro</option>
                              <option value="open_dmx">Open DMX / FTDI</option>
                            </select>
                          </label>
                        </HelpTooltip>

                        <label className="flex items-center gap-1 text-fog">
                          <span>Device</span>
                          <select
                            aria-label={`Universe ${uniId} USB-DMX Device`}
                            value={
                              config.protocol.device_serial
                                ? `serial::${config.protocol.device_serial}`
                                : config.protocol.port_name
                                  ? `port::${config.protocol.port_name}`
                                  : "auto"
                            }
                            onChange={(e) => {
                              if (config.protocol.protocol !== "usb_dmx") return;
                              const val = e.target.value;
                              if (val === "auto") {
                                void configureUniverse({
                                  ...config,
                                  review_output: false,
                                  protocol: {
                                    ...config.protocol,
                                    device_serial: null,
                                    port_name: null,
                                  },
                                });
                              } else if (val.startsWith("serial::")) {
                                const serial = val.slice("serial::".length);
                                const matched = usbDmxDevices.find(
                                  (d) => d.serial_number === serial,
                                );
                                void configureUniverse({
                                  ...config,
                                  review_output: false,
                                  protocol: {
                                    ...config.protocol,
                                    device_serial: serial,
                                    port_name: matched?.port_name ?? null,
                                  },
                                });
                              } else if (val.startsWith("port::")) {
                                const port = val.slice("port::".length);
                                void configureUniverse({
                                  ...config,
                                  review_output: false,
                                  protocol: {
                                    ...config.protocol,
                                    device_serial: null,
                                    port_name: port,
                                  },
                                });
                              }
                            }}
                            className="bg-ink border border-steel rounded px-1.5 py-0.5 text-frost max-w-[220px]"
                          >
                            <option value="auto">
                              Auto (Preferred / First Available)
                            </option>
                            {usbDmxDevices.map((dev) => {
                              const optVal = dev.serial_number
                                ? `serial::${dev.serial_number}`
                                : `port::${dev.port_name}`;
                              const label = `${dev.product || dev.port_name} (${dev.port_name}${dev.serial_number ? ` · ${dev.serial_number}` : ""})`;
                              return (
                                <option key={optVal} value={optVal}>
                                  {label}
                                </option>
                              );
                            })}
                            {config.protocol.device_serial &&
                              !usbDmxDevices.some(
                                (d) =>
                                  d.serial_number ===
                                  (config.protocol.protocol === "usb_dmx"
                                    ? config.protocol.device_serial
                                    : null),
                              ) && (
                                <option
                                  value={`serial::${config.protocol.device_serial}`}
                                >
                                  {config.protocol.device_serial} (Disconnected)
                                </option>
                              )}
                            {!config.protocol.device_serial &&
                              config.protocol.port_name &&
                              !usbDmxDevices.some(
                                (d) =>
                                  d.port_name ===
                                  (config.protocol.protocol === "usb_dmx"
                                    ? config.protocol.port_name
                                    : null),
                              ) && (
                                <option
                                  value={`port::${config.protocol.port_name}`}
                                >
                                  {config.protocol.port_name} (Disconnected)
                                </option>
                              )}
                          </select>
                        </label>

                        <button
                          type="button"
                          aria-label={`Rescan USB-DMX devices for Universe ${uniId}`}
                          title="Rescan USB-DMX adapters"
                          onClick={() => void refreshUsbDmxDevices()}
                          className="p-1 rounded bg-ink border border-steel text-fog hover:text-mist hover:border-plum"
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>

                        {config.protocol.profile === "enttec_pro" && (
                          <label className="flex items-center gap-1 text-fog">
                            <span>Port</span>
                            <select
                              aria-label={`Universe ${uniId} USB-DMX Output Port`}
                              value={config.protocol.port_index ?? 1}
                              onChange={(e) => {
                                if (config.protocol.protocol !== "usb_dmx") return;
                                void configureUniverse({
                                  ...config,
                                  review_output: false,
                                  protocol: {
                                    ...config.protocol,
                                    port_index: Number(e.target.value) === 2 ? 2 : 1,
                                  },
                                });
                              }}
                              className="bg-ink border border-steel rounded px-1.5 py-0.5 text-frost"
                            >
                              <option value={1}>Port 1</option>
                              <option value={2}>Port 2 (Mk2)</option>
                            </select>
                          </label>
                        )}

                        <HelpLink topic="usbDmx" />
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setEditingUniverseId(null)}
                      className="ml-auto px-2 py-0.5 rounded bg-ink border border-steel text-mist hover:border-ember"
                    >
                      Done
                    </button>
                  </div>
                )}
              </div>

              {/* 32x16 512-Channel Grid */}
              <div className="grid grid-cols-[repeat(32,minmax(0,1fr))] gap-0.5 bg-pitch p-1.5 rounded border border-steel">
                {Array.from({ length: 512 }, (_, idx) => {
                  const ch = idx + 1;
                  const owner = cellOwners?.get(ch);
                  const isGhost = ghostCells?.has(ch) ?? false;
                  const isSelected =
                    owner && selectedFixture?.id === owner.fixture.id;

                  let cellBg = "bg-ink text-fog/60 hover:bg-slate-dark";
                  if (owner) {
                    const altTint =
                      (fixtureOrderIndexById.get(owner.fixture.id) ?? 0) % 2 === 1;
                    const isFixtureStart =
                      owner.segment === "head" && ch === owner.fixture.address;

                    if (isSelected) {
                      cellBg = "bg-ember text-frost font-semibold";
                    } else if (owner.isSplit && !rolloverEnabled) {
                      cellBg = "bg-signal/30 border border-signal text-frost";
                    } else if (altTint) {
                      cellBg = isFixtureStart
                        ? "bg-teal-500/25 text-frost font-bold"
                        : "bg-teal-500/20 text-mist";
                    } else {
                      cellBg = isFixtureStart
                        ? "bg-cobalt/35 text-frost font-bold"
                        : "bg-cobalt/25 text-mist";
                    }
                  }

                  const ghostClass = isGhost
                    ? ghostPreview?.collidesDirectly
                      ? "ring-2 ring-signal bg-signal/40"
                      : "ring-2 ring-ember bg-ember/35"
                    : "";

                  const profileDetail = owner
                    ? fixtureDetailsCache[owner.fixture.profile]
                    : undefined;
                  const titleText = owner
                    ? `${owner.fixture.name} (${profileDetail?.summary.short_name ?? owner.fixture.mode}) U${uniId}.${pad3(ch)}`
                    : `U${uniId}.${pad3(ch)} empty`;

                  return (
                    <button
                      key={ch}
                      type="button"
                      title={titleText}
                      data-patch-uni={uniId}
                      data-patch-ch={ch}
                      data-testid={`patch-u${uniId}-ch${ch}`}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || !owner) return;
                        e.preventDefault();
                        selectFixtureInstance(owner.fixture.id);
                        setPendingDrag({
                          fixtureId: owner.fixture.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          universe: uniId,
                          address: ch,
                        });
                      }}
                      onContextMenu={(e) => {
                        if (!owner) return;
                        e.preventDefault();
                        selectFixtureInstance(owner.fixture.id);
                        setPatchContextMenu({
                          fixtureId: owner.fixture.id,
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                      onMouseEnter={() => {
                        if (movingFixtureId) {
                          setHoverTarget({ universe: uniId, address: ch });
                        }
                      }}
                      onClick={() => {
                        if (pointerDragging) return;
                        if (movingFixtureId) {
                          void moveFixturePatch(movingFixtureId, uniId, ch);
                          setMovingFixtureId(null);
                          setHoverTarget(null);
                          return;
                        }
                        if (owner) {
                          selectFixtureInstance(owner.fixture.id);
                        } else {
                          setStartUniverse(uniId);
                          setStartUniverseDraft(String(uniId));
                          setStartAddress(ch);
                          setStartAddressDraft(String(ch));
                        }
                      }}
                      className={`h-4 text-[8px] font-mono rounded-[2px] flex items-center justify-center select-none transition-colors ${
                        owner ? "cursor-grab active:cursor-grabbing" : ""
                      } ${cellBg} ${ghostClass}`}
                    >
                      {ch === 1 || ch % 16 === 1 || owner ? ch : ""}
                    </button>
                  );
                })}
              </div>

              {/* Patched Fixtures List for this Universe */}
              <div className="flex flex-col gap-1.5">
                {fixturesInUni.length === 0 ? (
                  <p className="text-xs font-mono text-fog py-1">
                    No fixtures patched in Universe {uniId}.
                  </p>
                ) : (
                  fixturesInUni.map((fx) => {
                    const fp = getFixtureFootprint(fx);
                    const isSelected = selectedFixture?.id === fx.id;
                    return (
                      <div
                        key={`${uniId}-${fx.id}`}
                        data-testid={`patch-block-${fx.id}`}
                        onClick={() => selectFixtureInstance(fx.id)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          selectFixtureInstance(fx.id);
                          setPatchContextMenu({
                            fixtureId: fx.id,
                            x: e.clientX,
                            y: e.clientY,
                          });
                        }}
                        title="Click to select · Right-click for Move / Unpatch"
                        className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-xs cursor-pointer ${
                          isSelected
                            ? "bg-pitch border-ember text-frost"
                            : "bg-ink border-steel text-mist hover:border-fog"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {renamingFixtureId === fx.id ? (
                            <input
                              type="text"
                              autoFocus
                              aria-label={`Rename ${fx.name}`}
                              data-testid={`rename-fixture-input-${fx.id}`}
                              value={renameDraft}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === "Enter") {
                                  const next = renameDraft.trim();
                                  setRenamingFixtureId(null);
                                  if (next && next !== fx.name) {
                                    void renameFixture(fx.id, next);
                                  }
                                } else if (e.key === "Escape") {
                                  setRenamingFixtureId(null);
                                }
                              }}
                              onBlur={() => {
                                const next = renameDraft.trim();
                                setRenamingFixtureId(null);
                                if (next && next !== fx.name) {
                                  void renameFixture(fx.id, next);
                                }
                              }}
                              className="bg-pitch border border-ember rounded px-1.5 py-0.5 text-xs font-sans text-frost focus:outline-none"
                            />
                          ) : (
                            <span
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                setRenamingFixtureId(fx.id);
                                setRenameDraft(fx.name);
                              }}
                              title="Double-click to rename fixture"
                              className="font-sans font-medium text-frost"
                            >
                              {fx.name}
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-fog">
                            {formatFootprintLabel(fx)}
                          </span>
                          {fx.role && (
                            <span
                              data-testid={`fixture-role-badge-${fx.id}`}
                              title={`Auto-Pilot category: ${formatFixtureRoleLabel(fx.role)}`}
                              className="px-1.5 py-0.5 rounded border border-ember/60 bg-ember/15 font-mono text-[10px] font-semibold text-frost uppercase"
                            >
                              {formatFixtureRoleShortBadge(fx.role)}
                            </span>
                          )}
                          {fp.tail && (
                            <span
                              className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                                rolloverEnabled
                                  ? "border-steel bg-ink text-fog"
                                  : "border-signal bg-signal/20 text-signal"
                              }`}
                            >
                              U{fp.head.universe} to U{fp.tail.universe} split
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            data-testid={`rename-fixture-btn-${fx.id}`}
                            aria-label={`Rename ${fx.name}`}
                            title="Rename Fixture / Set Nickname"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenamingFixtureId(fx.id);
                              setRenameDraft(fx.name);
                            }}
                            className="p-1 rounded border bg-slate-dark border-steel text-mist hover:border-ember"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            data-testid={`locate-fixture-${fx.id}`}
                            aria-label={`Locate ${fx.name}`}
                            aria-pressed={identifiedFixtureId === fx.id}
                            title={
                              identifiedFixtureId === fx.id
                                ? "Stop Locating Fixture"
                                : "Hold to Locate (Shift+Click to latch 100% Open White)"
                            }
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              if (e.shiftKey) return;
                              momentaryLocateRef.current = fx.id;
                              momentaryLocateConsumedRef.current = true;
                              void setIdentifiedFixture(fx.id);
                            }}
                            onPointerUp={(e) => {
                              e.stopPropagation();
                              if (momentaryLocateRef.current === fx.id) {
                                momentaryLocateRef.current = null;
                                void setIdentifiedFixture(null);
                              }
                            }}
                            onPointerLeave={() => {
                              if (momentaryLocateRef.current === fx.id) {
                                momentaryLocateRef.current = null;
                                void setIdentifiedFixture(null);
                              }
                            }}
                            onPointerCancel={() => {
                              if (momentaryLocateRef.current === fx.id) {
                                momentaryLocateRef.current = null;
                                void setIdentifiedFixture(null);
                              }
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (momentaryLocateConsumedRef.current && !e.shiftKey) {
                                momentaryLocateConsumedRef.current = false;
                                return;
                              }
                              momentaryLocateConsumedRef.current = false;
                              void setIdentifiedFixture(
                                identifiedFixtureId === fx.id ? null : fx.id,
                              );
                            }}
                            className={`p-1 rounded border transition-colors ${
                              identifiedFixtureId === fx.id
                                ? "bg-frost border-frost text-void"
                                : "bg-slate-dark border-steel text-mist hover:border-frost"
                            }`}
                          >
                            <Sun className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Move ${fx.name}`}
                            title="Move Fixture"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMovingFixtureId(
                                movingFixtureId === fx.id ? null : fx.id,
                              );
                              setPointerDragging(false);
                              setHoverTarget(null);
                            }}
                            className={`p-1 rounded border ${
                              movingFixtureId === fx.id
                                ? "bg-ember border-ember text-frost"
                                : "bg-slate-dark border-steel text-mist hover:border-ember"
                            }`}
                          >
                            <Move className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Unpatch ${fx.name}`}
                            title="Unpatch Fixture"
                            onClick={(e) => {
                              e.stopPropagation();
                              void unpatchFixture(fx.id);
                            }}
                            className="p-1 rounded bg-slate-dark border border-steel text-signal hover:border-signal"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </section>

      {/* Per-Fixture Calibration Inspector */}
      <section className="grid grid-cols-1 gap-4">
        <div className="bg-slate border border-steel rounded-panel p-3 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-sans text-sm font-semibold text-frost">
              Fixture Calibration Inspector
            </h2>
            {selectedFixture && (
              <span className="font-mono text-xs text-ember">
                {selectedFixture.name} ({selectedFixture.id})
              </span>
            )}
          </div>

          {!selectedFixture ? (
            <p className="text-xs font-mono text-fog">
              Select a fixture above.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {/* Auto-Pilot Category / Behavioral Role */}
              {(() => {
                const summary = fixtureSummaries.find(
                  (s) => s.id === selectedFixture.profile,
                );
                const detail = fixtureDetailsCache[selectedFixture.profile];
                const expanded = detail?.expanded_modes.find(
                  (m) => m.name === selectedFixture.mode,
                );
                const modeSummary = summary?.modes.find(
                  (m) => m.name === selectedFixture.mode,
                );
                const cellCount =
                  expanded?.cells.length ??
                  modeSummary?.cell_count ??
                  summary?.pixel_count ??
                  1;
                const hasShutter =
                  expanded?.channels.some(
                    (c) =>
                      typeof c.role === "object" &&
                      c.role !== null &&
                      "ShutterStrobe" in c.role,
                  ) ?? false;
                const hasColor =
                  expanded?.channels.some(
                    (c) =>
                      typeof c.role === "object" &&
                      c.role !== null &&
                      ("ColorIntensity" in c.role || "WheelSlot" in c.role),
                  ) ?? false;
                const suggested = suggestFixtureRole(
                  detail?.summary.categories ?? summary?.categories ?? [],
                  cellCount,
                  hasShutter,
                  hasColor,
                );
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-pitch border border-steel/70 rounded px-2.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <label
                        htmlFor="fixture-autopilot-role"
                        className="text-[11px] font-mono uppercase text-fog flex items-center gap-1"
                      >
                        <span>Auto-Pilot Category</span>
                        <HelpTooltip
                          testId="cal-help-autopilot-role"
                          text="Optional behavioral category for Energy Auto-Pilot (Wash, Pixel Bar, Blinder, Strobe). Leave Unassigned to keep global behavior."
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        id="fixture-autopilot-role"
                        aria-label="Auto-Pilot Category"
                        data-testid="fixture-role-select"
                        value={selectedFixture.role ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value;
                          void updateFixtureRole(
                            selectedFixture.id,
                            raw ? (raw as FixtureRole) : null,
                          );
                        }}
                        className="bg-ink border border-steel rounded px-2 py-1 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                      >
                        <option value="">Unassigned (Global)</option>
                        {FIXTURE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {formatFixtureRoleLabel(r)}
                          </option>
                        ))}
                      </select>
                      {!selectedFixture.role && suggested && (
                        <button
                          type="button"
                          data-testid="fixture-apply-suggested-role"
                          onClick={() =>
                            void updateFixtureRole(
                              selectedFixture.id,
                              suggested,
                            )
                          }
                          className="px-2 py-1 rounded border border-ember/60 bg-ember/15 hover:bg-ember/25 text-[11px] font-mono text-frost transition-colors"
                        >
                          Use {formatFixtureRoleLabel(suggested)}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cal-gamma"
                  className="text-[11px] font-mono uppercase text-fog flex items-center gap-1"
                >
                  <span>Gamma</span>
                  <HelpTooltip
                    testId="cal-help-gamma"
                    text="Perceptual dimming curve exponent (1.0 = linear DMX, 2.2 = standard smooth LED fade curve at low brightness)."
                  />
                </label>
                <input
                  id="cal-gamma"
                  aria-label="Gamma"
                  type="number"
                  step="0.1"
                  min="1.0"
                  max="4.0"
                  value={selectedFixture.calibration.gamma}
                  onChange={(e) =>
                    updateCalField({
                      gamma: Math.max(
                        1.0,
                        Math.min(4.0, Number(e.target.value) || 2.2),
                      ),
                    })
                  }
                  className="bg-ink border border-steel rounded px-2 py-1 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cal-min-dimmer"
                  className="text-[11px] font-mono uppercase text-fog flex items-center gap-1"
                >
                  <span>Min Dimmer DMX</span>
                  <HelpTooltip
                    testId="cal-help-min-dimmer"
                    text="Lowest non-zero DMX value (0–254) where the LEDs visibly ignite. Raises the bottom floor to eliminate dead low-end fades."
                  />
                </label>
                <input
                  id="cal-min-dimmer"
                  aria-label="Min Dimmer DMX"
                  type="number"
                  min={0}
                  max={254}
                  value={selectedFixture.calibration.min_dimmer_dmx}
                  onChange={(e) =>
                    updateCalField({
                      min_dimmer_dmx: Math.max(
                        0,
                        Math.min(254, Number(e.target.value) || 0),
                      ),
                    })
                  }
                  className="bg-ink border border-steel rounded px-2 py-1 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cal-max-dimmer"
                  className="text-[11px] font-mono uppercase text-fog flex items-center gap-1"
                >
                  <span>Max Dimmer DMX</span>
                  <HelpTooltip
                    testId="cal-help-max-dimmer"
                    text="Upper DMX ceiling (1–255) for dimmer output. Useful to match brightness across different fixture models or cap peak output."
                  />
                </label>
                <input
                  id="cal-max-dimmer"
                  aria-label="Max Dimmer DMX"
                  type="number"
                  min={1}
                  max={255}
                  value={selectedFixture.calibration.max_dimmer_dmx}
                  onChange={(e) =>
                    updateCalField({
                      max_dimmer_dmx: Math.max(
                        1,
                        Math.min(255, Number(e.target.value) || 255),
                      ),
                    })
                  }
                  className="bg-ink border border-steel rounded px-2 py-1 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cal-white-mode"
                  className="text-[11px] font-mono uppercase text-fog flex items-center gap-1"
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
                    updateCalField({ white_mode: e.target.value as WhiteMode })
                  }
                  className="bg-ink border border-steel rounded px-2 py-1 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                >
                  <option value="replace">replace</option>
                  <option value="add">add</option>
                  <option value="off">off</option>
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="cal-white-gain"
                  className="text-[11px] font-mono uppercase text-fog flex items-center gap-1"
                >
                  <span>White Gain</span>
                  <HelpTooltip
                    testId="cal-help-white-gain"
                    text="Multiplier (0.0–2.0) applied to the derived White channel to balance white LED intensity against RGB."
                  />
                </label>
                <input
                  id="cal-white-gain"
                  aria-label="White Gain"
                  type="number"
                  step="0.05"
                  min={0}
                  max={2.0}
                  value={selectedFixture.calibration.white_gain}
                  onChange={(e) =>
                    updateCalField({
                      white_gain: Math.max(
                        0,
                        Math.min(2.0, Number(e.target.value) || 0),
                      ),
                    })
                  }
                  className="bg-ink border border-steel rounded px-2 py-1 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                />
              </div>
              </div>
              {(() => {
                const detail = fixtureDetailsCache[selectedFixture.profile];
                const mode = detail?.expanded_modes.find(
                  (m) => m.name === selectedFixture.mode,
                );
                const hasPanTilt =
                  Boolean(selectedFixture.stage_bounds) ||
                  (mode?.channels.some((ch) => {
                    const n = ch.name.toLowerCase();
                    return n.includes("pan") || n.includes("tilt");
                  }) ??
                    false);
                return hasPanTilt ? (
                  <StageBoundsInspector fixture={selectedFixture} />
                ) : null;
              })()}
            </div>
          )}
        </div>
      </section>

      {/* Art-Net RDM Discovery & Remote Management */}
      <ArtNetRdmPanel />

      {patchContextMenu && (
        <div
          data-testid="patch-fixture-context-menu"
          style={{ left: patchContextMenu.x, top: patchContextMenu.y }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[140px] font-mono text-xs flex flex-col"
        >
          <button
            type="button"
            onClick={() => {
              setMovingFixtureId(patchContextMenu.fixtureId);
              setPointerDragging(false);
              setHoverTarget(null);
              setPatchContextMenu(null);
            }}
            className="px-3 py-1.5 text-left text-mist hover:bg-ink flex items-center gap-2"
          >
            <Move className="w-3.5 h-3.5 text-ember" />
            <span>Move Fixture</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void unpatchFixture(patchContextMenu.fixtureId);
              setPatchContextMenu(null);
            }}
            className="px-3 py-1.5 text-left text-signal hover:bg-ink flex items-center gap-2"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Unpatch</span>
          </button>
        </div>
      )}
    </div>
  );
}
