import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  FolderOpen,
  Grid3X3,
  Move,
  Plus,
  Printer,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type CatalogSearchResult,
  formatFixtureSourceBadge,
  type UnifiedFixtureSearchItem,
} from "../lib/fixtureCatalogLogic";
import type { FixtureDetail } from "../lib/oflBuilder";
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
  type ModeSwitchConflict,
  planModeSwitchLocally,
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
  type UsbDmxProfile,
  useTaktStore,
} from "../store/useTaktStore";
import { HelpLink } from "./HelpLink";
import { HelpTooltip } from "./HelpTooltip";
import { ArtNetRdmModal, StageBoundsInspector } from "./RdmAndStageBoundsPanel";
import { RigCheckModal } from "./RigCheckModal";
import { SplitHandle } from "./SplitHandle";
import { Switch } from "./Switch";

const PATCH_LAYOUT_KEY = "taktlight.patchLayout.v1";
const DEFAULT_PATCH_LAYOUT = { leftPx: 270, rightPx: 320 };

const PATCH_AI_MIGRATION_PROMPT = `Convert my existing lighting show (Daslight .dvc, QLC+ .qxw, SoundSwitch, or DMX patch sheet) into a valid TaktLight .takt.xml (schema version 1.5) show file.
Include:
- <NetworkOutputs> with <Universe id="1" ... />
- <Patch> with each <Fixture id="fx_001" name="..." profile="..." mode="..." universe="1" address="1" x="0.5" y="0.5" />
- <Groups> with fixture targets and <Palettes> / <FxLibrary> / <Scenes> for core color & dimmer looks.
Keep DMX addresses non-overlapping and output clean UTF-8 XML (or use TaktLight's Local MCP tools directly).`;

function loadPatchLayout(): { leftPx: number; rightPx: number } {
  try {
    const raw =
      typeof window !== "undefined"
        ? window.localStorage.getItem(PATCH_LAYOUT_KEY)
        : null;
    if (!raw) return { ...DEFAULT_PATCH_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<{
      leftPx: number;
      rightPx: number;
    }>;
    return {
      leftPx:
        typeof parsed.leftPx === "number" && Number.isFinite(parsed.leftPx)
          ? Math.max(220, Math.min(440, Math.round(parsed.leftPx)))
          : DEFAULT_PATCH_LAYOUT.leftPx,
      rightPx:
        typeof parsed.rightPx === "number" && Number.isFinite(parsed.rightPx)
          ? Math.max(260, Math.min(480, Math.round(parsed.rightPx)))
          : DEFAULT_PATCH_LAYOUT.rightPx,
    };
  } catch {
    return { ...DEFAULT_PATCH_LAYOUT };
  }
}

function savePatchLayout(layout: { leftPx: number; rightPx: number }) {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(PATCH_LAYOUT_KEY, JSON.stringify(layout));
    }
  } catch {
    // ignore storage errors
  }
}

interface CellOwnership {
  fixture: FixtureInstance;
  segment: "head" | "tail";
  isSplit: boolean;
}

type PickerFilter = "all" | "favorites" | "in_show";
type TableScope = "universe" | "all";

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

function formatCompactFootprint(inst: FixtureInstance): string {
  const fp = getFixtureFootprint(inst);
  const head = `U${fp.head.universe}.${pad3(fp.head.startAddress)}–${pad3(fp.head.endAddress)}`;
  if (!fp.tail) return head;
  return `${head} + U${fp.tail.universe}.${pad3(fp.tail.startAddress)}–${pad3(fp.tail.endAddress)}`;
}

interface UniverseChannelGridProps {
  uniId: number;
  cellOwners: Map<number, CellOwnership> | undefined;
  ghostCells: Set<number> | undefined;
  ghostCollidesDirectly: boolean;
  validSelectedIds: string[];
  fixtureOrderIndexById: Map<string, number>;
  rolloverEnabled: boolean;
  isTrackingHover: boolean;
  onCellPointerDown: (
    e: React.PointerEvent<HTMLButtonElement>,
    fixtureId: string,
  ) => void;
  onCellContextMenu: (
    e: React.MouseEvent<HTMLButtonElement>,
    fixtureId: string,
  ) => void;
  onCellHover: (uniId: number, ch: number) => void;
  onCellClick: (
    e: React.MouseEvent<HTMLButtonElement>,
    uniId: number,
    ch: number,
    ownerFixtureId: string | null,
  ) => void;
}

const UniverseChannelGrid = memo(function UniverseChannelGrid({
  uniId,
  cellOwners,
  ghostCells,
  ghostCollidesDirectly,
  validSelectedIds,
  fixtureOrderIndexById,
  rolloverEnabled,
  isTrackingHover,
  onCellPointerDown,
  onCellContextMenu,
  onCellHover,
  onCellClick,
}: UniverseChannelGridProps) {
  return (
    <div className="grid grid-cols-[repeat(32,minmax(0,1fr))] gap-0.5 bg-pitch p-1.5 rounded border border-steel">
      {Array.from({ length: 512 }, (_, idx) => {
        const ch = idx + 1;
        const owner = cellOwners?.get(ch);
        const isGhost = ghostCells?.has(ch) ?? false;
        const isSelected =
          owner && validSelectedIds.includes(owner.fixture.id);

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
              ? "bg-steel/70 text-frost font-bold"
              : "bg-steel/45 text-mist";
          } else {
            cellBg = isFixtureStart
              ? "bg-cobalt/40 text-frost font-bold"
              : "bg-cobalt/25 text-mist";
          }
        }

        const ghostClass = isGhost
          ? ghostCollidesDirectly
            ? "ring-2 ring-signal bg-signal/40"
            : "ring-2 ring-ember bg-ember/35"
          : "";

        const titleText = owner
          ? `${owner.fixture.name} (${owner.fixture.mode}) U${uniId}.${pad3(ch)}`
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
              if (!owner) return;
              onCellPointerDown(e, owner.fixture.id);
            }}
            onContextMenu={(e) => {
              if (!owner) return;
              onCellContextMenu(e, owner.fixture.id);
            }}
            onMouseEnter={() => {
              if (isTrackingHover) {
                onCellHover(uniId, ch);
              }
            }}
            onClick={(e) =>
              onCellClick(e, uniId, ch, owner?.fixture.id ?? null)
            }
            className={`h-4 text-[8px] font-mono rounded-[2px] flex items-center justify-center select-none transition-colors ${
              owner ? "cursor-grab active:cursor-grabbing" : ""
            } ${cellBg} ${ghostClass}`}
          >
            {ch === 1 || ch % 16 === 1 || owner ? ch : ""}
          </button>
        );
      })}
    </div>
  );
});

export function PatchView() {
  const showState = useTaktStore((s) => s.showState);
  const fixtureSummaries = useTaktStore((s) => s.fixtureSummaries);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const favoriteFixtureIds = useTaktStore((s) => s.favoriteFixtureIds);
  const fixtureLibraryRevision = useTaktStore((s) => s.fixtureLibraryRevision);
  const rolloverEnabled = useTaktStore((s) => s.rolloverEnabled);
  const crossProtocolWarning = useTaktStore((s) => s.crossProtocolWarning);
  const selectedFixtureInstanceId = useTaktStore(
    (s) => s.selectedFixtureInstanceId,
  );
  const focusedPatchUniverse = useTaktStore((s) => s.focusedPatchUniverse);
  const identifiedFixtureId = useTaktStore((s) => s.identifiedFixtureId);
  const usbDmxDevices = useTaktStore((s) => s.usbDmxDevices);

  const searchFixtureDatabase = useTaktStore((s) => s.searchFixtureDatabase);
  const getFixtureProfile = useTaktStore((s) => s.getFixtureProfile);
  const refreshUsbDmxDevices = useTaktStore((s) => s.refreshUsbDmxDevices);
  const patchFixtures = useTaktStore((s) => s.patchFixtures);
  const setIdentifiedFixture = useTaktStore((s) => s.setIdentifiedFixture);
  const moveFixturePatch = useTaktStore((s) => s.moveFixturePatch);
  const changeFixtureMode = useTaktStore((s) => s.changeFixtureMode);
  const unpatchFixture = useTaktStore((s) => s.unpatchFixture);
  const batchUnpatchFixtures = useTaktStore((s) => s.batchUnpatchFixtures);
  const batchUpdateFixtureRoles = useTaktStore(
    (s) => s.batchUpdateFixtureRoles,
  );
  const batchUpdateFixtureCalibration = useTaktStore(
    (s) => s.batchUpdateFixtureCalibration,
  );
  const renameFixture = useTaktStore((s) => s.renameFixture);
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
  const inspectFixtureInLibrary = useTaktStore(
    (s) => s.inspectFixtureInLibrary,
  );
  const openSettingsModal = useTaktStore((s) => s.openSettingsModal);
  const upsertGroup = useTaktStore((s) => s.upsertGroup);
  const importShowXml = useTaktStore((s) => s.importShowXml);

  // Layout state
  const [patchLayout, setPatchLayout] = useState(loadPatchLayout);
  const [dualView, setDualView] = useState(false);
  const [tableScope, setTableScope] = useState<TableScope>("universe");

  // Header menus & modals
  const [rigCheckOpen, setRigCheckOpen] = useState(false);
  const [rdmModalOpen, setRdmModalOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [aiPopoverOpen, setAiPopoverOpen] = useState(false);
  const [migrationPromptCopied, setMigrationPromptCopied] = useState(false);

  // Left Pane: Unified Database Picker & Patch Controls
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerFilter, setPickerFilter] = useState<PickerFilter>("all");
  const [pickerLimit, setPickerLimit] = useState(60);
  const [pickerResult, setPickerResult] = useState<CatalogSearchResult | null>(
    null,
  );
  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    fixtureSummaries[0]?.id ?? "",
  );
  const [selectedProfileDetail, setSelectedProfileDetail] =
    useState<FixtureDetail | null>(
      fixtureSummaries[0]?.id
        ? (fixtureDetailsCache[fixtureSummaries[0].id] ?? null)
        : null,
    );
  const [selectedModeName, setSelectedModeName] = useState<string>(
    fixtureSummaries[0]?.modes[0]?.name ?? "",
  );
  const [namePrefix, setNamePrefix] = useState<string>(
    fixtureSummaries[0]?.short_name || "Fixture",
  );
  const [defaultGroupName, setDefaultGroupName] = useState<string>("");
  const [fixtureCount, setFixtureCount] = useState<number>(1);
  const [fixtureCountDraft, setFixtureCountDraft] = useState<string>("1");
  const [startUniverse, setStartUniverse] = useState<number>(
    focusedPatchUniverse,
  );
  const [startUniverseDraft, setStartUniverseDraft] = useState<string>(
    String(focusedPatchUniverse),
  );
  const [startAddress, setStartAddress] = useState<number>(1);
  const [startAddressDraft, setStartAddressDraft] = useState<string>("1");
  const addressTouchedRef = useRef(false);

  // Multi-select & Rig Table
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const lastClickedRowRef = useRef<string | null>(null);

  // Right Inspector Drafts & Mode Switch Conflict State
  const [inspectorNameDraft, setInspectorNameDraft] = useState("");
  const [inspectorUniDraft, setInspectorUniDraft] = useState("1");
  const [inspectorAddrDraft, setInspectorAddrDraft] = useState("1");
  const [selectedDetail, setSelectedDetail] = useState<FixtureDetail | null>(
    null,
  );
  const [modeConflict, setModeConflict] = useState<{
    fixtureId: string;
    targetMode: string;
    targetChannelCount: number;
    conflict: ModeSwitchConflict;
  } | null>(null);

  // Batch Calibration Draft (multi-select)
  const [batchCalDraft, setBatchCalDraft] = useState<FixtureCalibration>({
    gamma: 2.2,
    min_dimmer_dmx: 0,
    max_dimmer_dmx: 255,
    white_mode: "replace",
    white_gain: 1.0,
  });

  // Grid Drag-to-Move & Picker Drag-to-Grid state
  const [movingFixtureId, setMovingFixtureId] = useState<string | null>(null);
  const [pointerDragging, setPointerDragging] = useState(false);
  const [draggingPickerItem, setDraggingPickerItem] =
    useState<UnifiedFixtureSearchItem | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{
    universe: number;
    address: number;
  } | null>(null);
  const [editingUniverseId, setEditingUniverseId] = useState<number | null>(
    null,
  );
  const [patchContextMenu, setPatchContextMenu] = useState<{
    fixtureId: string;
    x: number;
    y: number;
  } | null>(null);

  const [pendingMoveDrag, setPendingMoveDrag] = useState<{
    fixtureId: string;
    startX: number;
    startY: number;
  } | null>(null);
  const [pendingPickerDrag, setPendingPickerDrag] = useState<{
    item: UnifiedFixtureSearchItem;
    startX: number;
    startY: number;
  } | null>(null);

  const momentaryLocateRef = useRef<string | null>(null);
  const momentaryLocateConsumedRef = useRef<boolean>(false);
  const universeTabStripRef = useRef<HTMLDivElement | null>(null);

  const updatePatchLayout = (
    updater: (prev: { leftPx: number; rightPx: number }) => {
      leftPx: number;
      rightPx: number;
    },
  ) => {
    setPatchLayout((prev) => {
      const next = updater(prev);
      savePatchLayout(next);
      return next;
    });
  };

  useEffect(() => {
    const onResetLayout = () => {
      setPatchLayout({ ...DEFAULT_PATCH_LAYOUT });
    };
    window.addEventListener("taktlight:reset-layout", onResetLayout);
    return () => {
      window.removeEventListener("taktlight:reset-layout", onResetLayout);
    };
  }, []);

  // Close popovers & context menu on outside click or Escape
  useEffect(() => {
    if (!patchContextMenu && !exportMenuOpen && !aiPopoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPatchContextMenu(null);
        setExportMenuOpen(false);
        setAiPopoverOpen(false);
      }
    };
    const onClick = () => {
      setPatchContextMenu(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", onClick);
    };
  }, [aiPopoverOpen, exportMenuOpen, patchContextMenu]);

  // Distinct profile IDs currently patched in show (only tracked when "In Show" filter is active)
  const inShowProfileKey = useMemo(
    () =>
      pickerFilter === "in_show"
        ? Array.from(new Set(showState.patch.map((f) => f.profile)))
            .sort()
            .join("\0")
        : "",
    [pickerFilter, showState.patch],
  );

  // Unified database search for Left Picker Pane
  useEffect(() => {
    let cancelled = false;
    const onlyIds =
      pickerFilter === "in_show"
        ? inShowProfileKey
          ? inShowProfileKey.split("\0")
          : []
        : undefined;
    void searchFixtureDatabase({
      query: pickerQuery,
      source: "all",
      favorites_only: pickerFilter === "favorites",
      favorite_ids: favoriteFixtureIds,
      only_ids: onlyIds,
      limit: pickerLimit,
      offset: 0,
    }).then((res) => {
      if (!cancelled) {
        setPickerResult(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    favoriteFixtureIds,
    fixtureLibraryRevision,
    fixtureSummaries,
    inShowProfileKey,
    pickerFilter,
    pickerLimit,
    pickerQuery,
    searchFixtureDatabase,
  ]);

  // Load full detail for selected picker profile
  useEffect(() => {
    if (!selectedProfileId) {
      setSelectedProfileDetail(null);
      return;
    }
    let cancelled = false;
    void getFixtureProfile(selectedProfileId).then((detail) => {
      if (cancelled || !detail) return;
      setSelectedProfileDetail(detail);
      setSelectedModeName((cur) =>
        detail.expanded_modes.some((m) => m.name === cur)
          ? cur
          : (detail.expanded_modes[0]?.name ?? ""),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [getFixtureProfile, selectedProfileId]);

  const selectedPickerItem = useMemo(
    () =>
      pickerResult?.items.find((i) => i.id === selectedProfileId) ?? null,
    [pickerResult, selectedProfileId],
  );

  const pickerModes = useMemo(() => {
    if (
      selectedProfileDetail &&
      selectedProfileDetail.summary.id === selectedProfileId
    ) {
      return selectedProfileDetail.expanded_modes.map((m) => ({
        name: m.name,
        channel_count: m.channel_count,
      }));
    }
    if (selectedPickerItem) {
      return selectedPickerItem.modes.map((m) => ({
        name: m.name,
        channel_count: m.channel_count,
      }));
    }
    const summary = fixtureSummaries.find((s) => s.id === selectedProfileId);
    return (summary?.modes ?? []).map((m) => ({
      name: m.name,
      channel_count: m.channel_count,
    }));
  }, [
    fixtureSummaries,
    selectedPickerItem,
    selectedProfileDetail,
    selectedProfileId,
  ]);

  const activePickerMode = useMemo(() => {
    return (
      pickerModes.find((m) => m.name === selectedModeName) ??
      pickerModes[0] ??
      null
    );
  }, [pickerModes, selectedModeName]);

  // Auto-suggest next free address in focused universe unless user explicitly clicked a cell
  useEffect(() => {
    if (addressTouchedRef.current) return;
    const chCount = activePickerMode?.channel_count ?? 1;
    const preview = previewPlacement(
      showState.patch,
      showState.network_outputs.universes,
      namePrefix || "Fixture",
      focusedPatchUniverse,
      1,
      chCount,
      rolloverEnabled,
    );
    setStartUniverse(preview.universe);
    setStartUniverseDraft(String(preview.universe));
    setStartAddress(preview.address);
    setStartAddressDraft(String(preview.address));
  }, [
    activePickerMode?.channel_count,
    focusedPatchUniverse,
    namePrefix,
    rolloverEnabled,
    showState.network_outputs.universes,
    showState.patch,
  ]);

  // Keep selected multi-IDs pruned against showState.patch
  const validSelectedIds = useMemo(() => {
    const existing = new Set(showState.patch.map((f) => f.id));
    const pruned = multiSelectedIds.filter((id) => existing.has(id));
    if (pruned.length > 0) return pruned;
    if (selectedFixtureInstanceId && existing.has(selectedFixtureInstanceId)) {
      return [selectedFixtureInstanceId];
    }
    return showState.patch[0] ? [showState.patch[0].id] : [];
  }, [multiSelectedIds, selectedFixtureInstanceId, showState.patch]);

  const selectedFixture = useMemo(() => {
    if (validSelectedIds.length !== 1) return null;
    return showState.patch.find((f) => f.id === validSelectedIds[0]) ?? null;
  }, [showState.patch, validSelectedIds]);

  // Sync Right Inspector drafts & profile detail whenever selectedFixture changes
  useEffect(() => {
    setModeConflict(null);
    if (!selectedFixture) {
      setSelectedDetail(null);
      return;
    }
    setInspectorNameDraft(selectedFixture.name);
    setInspectorUniDraft(String(selectedFixture.universe));
    setInspectorAddrDraft(String(selectedFixture.address));
    const cached = fixtureDetailsCache[selectedFixture.profile];
    if (cached) {
      setSelectedDetail(cached);
    } else {
      let cancelled = false;
      void getFixtureProfile(selectedFixture.profile).then((detail) => {
        if (!cancelled) setSelectedDetail(detail);
      });
      return () => {
        cancelled = true;
      };
    }
  }, [fixtureDetailsCache, getFixtureProfile, selectedFixture]);

  // Keyboard shortcuts (Ctrl+Z/Y, R rollover, PageUp/Down, Esc)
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
        e.preventDefault();
        if (e.shiftKey) {
          void redoShow();
        } else {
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

  // Pointer drag to move existing patched fixture across 512-channel grid
  useEffect(() => {
    if (!pendingMoveDrag) return;
    let dragging = false;
    let latestTarget: { universe: number; address: number } | null = null;

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) {
        if (
          Math.hypot(
            e.clientX - pendingMoveDrag.startX,
            e.clientY - pendingMoveDrag.startY,
          ) < 5
        ) {
          return;
        }
        dragging = true;
        setPointerDragging(true);
        setMovingFixtureId(pendingMoveDrag.fixtureId);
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
          void moveFixturePatch(
            pendingMoveDrag.fixtureId,
            hit.universe,
            hit.address,
          );
        }
        setPointerDragging(false);
        setMovingFixtureId(null);
        setHoverTarget(null);
      }
      setPendingMoveDrag(null);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [moveFixturePatch, pendingMoveDrag]);

  // Pointer drag from Left Fixture Picker directly onto 512-channel grid cell
  useEffect(() => {
    if (!pendingPickerDrag) return;
    let dragging = false;
    let latestTarget: { universe: number; address: number } | null = null;

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) {
        if (
          Math.hypot(
            e.clientX - pendingPickerDrag.startX,
            e.clientY - pendingPickerDrag.startY,
          ) < 5
        ) {
          return;
        }
        dragging = true;
        setPointerDragging(true);
        setDraggingPickerItem(pendingPickerDrag.item);
      }
      const hit = resolveCellAt(e.clientX, e.clientY);
      latestTarget = hit;
      setHoverTarget(hit);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (dragging) {
        const hit = resolveCellAt(e.clientX, e.clientY) ?? latestTarget;
        const item = pendingPickerDrag.item;
        if (hit) {
          const modeName =
            item.id === selectedProfileId && selectedModeName
              ? selectedModeName
              : (item.modes[0]?.name ?? "");
          if (modeName) {
            void patchFixtures(
              item.id,
              modeName,
              item.short_name || item.name,
              1,
              hit.universe,
              hit.address,
            );
          }
        }
        setPointerDragging(false);
        setDraggingPickerItem(null);
        setHoverTarget(null);
      }
      setPendingPickerDrag(null);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [
    patchFixtures,
    pendingPickerDrag,
    selectedModeName,
    selectedProfileId,
  ]);

  const movingFixture = useMemo(
    () => showState.patch.find((f) => f.id === movingFixtureId) ?? null,
    [movingFixtureId, showState.patch],
  );

  // Ghost preview for EITHER moving an existing fixture OR dragging a profile from picker
  const ghostPreview = useMemo(() => {
    if (!hoverTarget) return null;
    if (movingFixture) {
      return {
        channelCount: movingFixture.channel_count,
        outcome: previewPlacement(
          showState.patch,
          showState.network_outputs.universes,
          movingFixture.name,
          hoverTarget.universe,
          hoverTarget.address,
          movingFixture.channel_count,
          rolloverEnabled,
          movingFixture.id,
        ),
      };
    }
    if (draggingPickerItem) {
      const modeCh =
        draggingPickerItem.id === selectedProfileId && activePickerMode
          ? activePickerMode.channel_count
          : (draggingPickerItem.modes[0]?.channel_count ?? 1);
      return {
        channelCount: modeCh,
        outcome: previewPlacement(
          showState.patch,
          showState.network_outputs.universes,
          draggingPickerItem.name,
          hoverTarget.universe,
          hoverTarget.address,
          modeCh,
          rolloverEnabled,
        ),
      };
    }
    return null;
  }, [
    activePickerMode,
    draggingPickerItem,
    hoverTarget,
    movingFixture,
    rolloverEnabled,
    selectedProfileId,
    showState.network_outputs.universes,
    showState.patch,
  ]);

  const ghostMaskByUniverse = useMemo(() => {
    const map = new Map<number, Set<number>>();
    if (!ghostPreview) return map;
    const probe: FixtureInstance = {
      id: "__ghost",
      profile: "",
      mode: "",
      name: "",
      universe: ghostPreview.outcome.universe,
      address: ghostPreview.outcome.address,
      channel_count: ghostPreview.channelCount,
      grid_pos: { x: 0, y: 0, rotation: 0, scale_x: 0.1, scale_y: 0.05 },
      calibration: {
        gamma: 2.2,
        min_dimmer_dmx: 0,
        max_dimmer_dmx: 255,
        white_mode: "replace",
        white_gain: 1,
      },
    };
    const fp = getFixtureFootprint(probe);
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
  }, [ghostPreview]);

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
      (a, b) =>
        a.universe - b.universe ||
        a.address - b.address ||
        a.id.localeCompare(b.id),
    );
    const map = new Map<string, number>();
    sorted.forEach((fx, idx) => map.set(fx.id, idx));
    return map;
  }, [showState.patch]);

  // Universe tabs (all configured + any patched + focusedPatchUniverse)
  const universeTabIds = useMemo(() => {
    const ids = new Set<number>([1, focusedPatchUniverse]);
    for (const u of showState.network_outputs.universes) ids.add(u.id);
    for (const fx of showState.patch) {
      const fp = getFixtureFootprint(fx);
      ids.add(fp.head.universe);
      if (fp.tail) ids.add(fp.tail.universe);
    }
    return Array.from(ids).sort((a, b) => a - b);
  }, [
    focusedPatchUniverse,
    showState.network_outputs.universes,
    showState.patch,
  ]);

  const visibleUniverses = useMemo(
    () =>
      dualView
        ? [focusedPatchUniverse, focusedPatchUniverse + 1]
        : [focusedPatchUniverse],
    [dualView, focusedPatchUniverse],
  );

  // Keep the focused universe tab scrolled cleanly into view when many universes exist
  useEffect(() => {
    const strip = universeTabStripRef.current;
    if (!strip) return;
    const activeBtn = strip.querySelector(
      `[data-testid="patch-universe-tab-${focusedPatchUniverse}"]`,
    ) as HTMLElement | null;
    activeBtn?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [focusedPatchUniverse, universeTabIds.length]);

  // Sorted Patched Rig Table rows
  const rigTableFixtures = useMemo(() => {
    const sorted = [...showState.patch].sort(
      (a, b) =>
        a.universe - b.universe ||
        a.address - b.address ||
        a.id.localeCompare(b.id),
    );
    if (tableScope === "all") return sorted;
    return sorted.filter((fx) => {
      const fp = getFixtureFootprint(fx);
      return (
        visibleUniverses.includes(fp.head.universe) ||
        (fp.tail !== null && visibleUniverses.includes(fp.tail.universe))
      );
    });
  }, [showState.patch, tableScope, visibleUniverses]);

  const handleSelectFixtureRow = useCallback(
    (
      fixtureId: string,
      opts?: { ctrlOrMeta?: boolean; shift?: boolean },
    ) => {
      if (opts?.shift && lastClickedRowRef.current) {
        const orderedIds = rigTableFixtures.map((f) => f.id);
        const a = orderedIds.indexOf(lastClickedRowRef.current);
        const b = orderedIds.indexOf(fixtureId);
        if (a !== -1 && b !== -1) {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          const range = orderedIds.slice(lo, hi + 1);
          setMultiSelectedIds(range);
          selectFixtureInstance(fixtureId);
          return;
        }
      }
      if (opts?.ctrlOrMeta) {
        const cur = new Set(validSelectedIds);
        if (cur.has(fixtureId)) {
          if (cur.size > 1) cur.delete(fixtureId);
        } else {
          cur.add(fixtureId);
        }
        const next = Array.from(cur);
        setMultiSelectedIds(next);
        selectFixtureInstance(next[next.length - 1] ?? null);
        lastClickedRowRef.current = fixtureId;
        return;
      }
      setMultiSelectedIds([fixtureId]);
      selectFixtureInstance(fixtureId);
      lastClickedRowRef.current = fixtureId;
    },
    [rigTableFixtures, selectFixtureInstance, validSelectedIds],
  );

  const handleCellPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, fixtureId: string) => {
      if (e.button !== 0) return;
      e.preventDefault();
      handleSelectFixtureRow(fixtureId, {
        ctrlOrMeta: e.ctrlKey || e.metaKey,
        shift: e.shiftKey,
      });
      setPendingMoveDrag({
        fixtureId,
        startX: e.clientX,
        startY: e.clientY,
      });
    },
    [handleSelectFixtureRow],
  );

  const handleCellContextMenu = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, fixtureId: string) => {
      e.preventDefault();
      handleSelectFixtureRow(fixtureId);
      setPatchContextMenu({
        fixtureId,
        x: e.clientX,
        y: e.clientY,
      });
    },
    [handleSelectFixtureRow],
  );

  const handleCellHover = useCallback((uniId: number, ch: number) => {
    setHoverTarget({ universe: uniId, address: ch });
  }, []);

  const handleCellClick = useCallback(
    (
      e: React.MouseEvent<HTMLButtonElement>,
      uniId: number,
      ch: number,
      ownerFixtureId: string | null,
    ) => {
      if (pointerDragging) return;
      if (movingFixtureId) {
        void moveFixturePatch(movingFixtureId, uniId, ch);
        setMovingFixtureId(null);
        setHoverTarget(null);
        return;
      }
      if (ownerFixtureId) {
        handleSelectFixtureRow(ownerFixtureId, {
          ctrlOrMeta: e.ctrlKey || e.metaKey,
          shift: e.shiftKey,
        });
      } else {
        addressTouchedRef.current = true;
        setStartUniverse(uniId);
        setStartUniverseDraft(String(uniId));
        setStartAddress(ch);
        setStartAddressDraft(String(ch));
      }
    },
    [handleSelectFixtureRow, moveFixturePatch, movingFixtureId, pointerDragging],
  );

  const handleAddUniverse = async () => {
    const nextId =
      universeTabIds.length > 0
        ? universeTabIds[universeTabIds.length - 1] + 1
        : 2;
    const { config } = resolveUniverseDisplayConfig(
      showState.network_outputs.universes,
      nextId,
    );
    await configureUniverse({ ...config, id: nextId, review_output: false });
    setFocusedPatchUniverse(nextId);
  };

  const handlePatchSubmit = async () => {
    if (!selectedProfileId || !activePickerMode) return;
    const existingIds = new Set(
      useTaktStore.getState().showState.patch.map((f) => f.id),
    );
    const fallbackName =
      (selectedProfileDetail?.summary.id === selectedProfileId
        ? selectedProfileDetail.summary.short_name ||
          selectedProfileDetail.summary.name
        : null) ||
      selectedPickerItem?.short_name ||
      selectedPickerItem?.name ||
      "Fixture";
    await patchFixtures(
      selectedProfileId,
      activePickerMode.name,
      namePrefix.trim() || fallbackName,
      Math.max(1, Math.min(32, fixtureCount)),
      Math.max(1, startUniverse),
      Math.max(1, Math.min(512, startAddress)),
    );
    addressTouchedRef.current = false;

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

  const handleRequestModeSwitch = async (nextModeName: string) => {
    if (!selectedFixture || nextModeName === selectedFixture.mode) return;
    const targetMode = selectedDetail?.expanded_modes.find(
      (m) => m.name === nextModeName,
    );
    const targetChCount = targetMode?.channel_count ?? selectedFixture.channel_count;

    const localPlan = planModeSwitchLocally(
      showState.patch,
      showState.network_outputs.universes,
      selectedFixture.id,
      targetChCount,
      "strict",
      rolloverEnabled,
    );
    if (localPlan && localPlan.kind === "conflict") {
      setModeConflict({
        fixtureId: selectedFixture.id,
        targetMode: nextModeName,
        targetChannelCount: targetChCount,
        conflict: localPlan.conflict,
      });
      return;
    }

    const res = await changeFixtureMode(
      selectedFixture.id,
      nextModeName,
      "strict",
      rolloverEnabled,
    );
    if (res.ok) {
      setModeConflict(null);
    }
  };

  const handleResolveModeConflict = async (
    strategy: "shift_following" | "move_to_next_free",
  ) => {
    if (!modeConflict) return;
    const res = await changeFixtureMode(
      modeConflict.fixtureId,
      modeConflict.targetMode,
      strategy,
      rolloverEnabled,
    );
    if (res.ok) {
      setModeConflict(null);
    }
  };

  const handleExportPatchCsv = () => {
    setExportMenuOpen(false);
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
    setExportMenuOpen(false);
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

  const handleCopyMigrationPrompt = async () => {
    try {
      await navigator.clipboard.writeText(PATCH_AI_MIGRATION_PROMPT);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
    setMigrationPromptCopied(true);
    window.setTimeout(() => setMigrationPromptCopied(false), 1800);
  };

  const updateCalField = (patch: Partial<FixtureCalibration>) => {
    if (!selectedFixture) return;
    void updateFixtureCalibration(
      selectedFixture.id,
      { ...selectedFixture.calibration, ...patch },
      `cal_${selectedFixture.id}`,
    );
  };

  const commitInspectorName = () => {
    if (!selectedFixture) return;
    const trimmed = inspectorNameDraft.trim();
    if (trimmed && trimmed !== selectedFixture.name) {
      void renameFixture(selectedFixture.id, trimmed);
    } else {
      setInspectorNameDraft(selectedFixture.name);
    }
  };

  const commitInspectorMove = () => {
    if (!selectedFixture) return;
    const u = Math.max(
      1,
      Math.min(256, Number.parseInt(inspectorUniDraft, 10) || selectedFixture.universe),
    );
    const a = Math.max(
      1,
      Math.min(512, Number.parseInt(inspectorAddrDraft, 10) || selectedFixture.address),
    );
    setInspectorUniDraft(String(u));
    setInspectorAddrDraft(String(a));
    if (u !== selectedFixture.universe || a !== selectedFixture.address) {
      void moveFixturePatch(selectedFixture.id, u, a);
    }
  };

  const selectedHasPanTilt = useMemo(() => {
    if (!selectedFixture) return false;
    if (selectedFixture.stage_bounds) return true;
    const mode = selectedDetail?.expanded_modes.find(
      (m) => m.name === selectedFixture.mode,
    );
    return (
      mode?.channels.some((ch) => {
        const n = ch.name.toLowerCase();
        return n.includes("pan") || n.includes("tilt");
      }) ?? false
    );
  }, [selectedDetail, selectedFixture]);

  const selectedSuggestedRole = useMemo(() => {
    if (!selectedFixture) return null;
    const expanded = selectedDetail?.expanded_modes.find(
      (m) => m.name === selectedFixture.mode,
    );
    const cellCount =
      expanded?.cells.length ?? selectedDetail?.summary.pixel_count ?? 1;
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
    return suggestFixtureRole(
      selectedDetail?.summary.categories ?? [],
      cellCount,
      hasShutter,
      hasColor,
    );
  }, [selectedDetail, selectedFixture]);

  return (
    <div
      data-testid="patch-workspace"
      className="flex flex-col gap-2 flex-1 min-h-0"
    >
      {/* Slim Workspace Header Bar (hosts zero-shift centered move indicator in the middle gap) */}
      <div className="bg-slate-dark border border-steel rounded-panel px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1.5">
            <Grid3X3 className="w-4 h-4 text-ember" />
            <h1 className="font-mono text-xs font-semibold uppercase tracking-wider text-frost">
              Patch
            </h1>
          </div>
          <span
            data-testid="patch-summary-badge"
            className="px-2 py-0.5 rounded border border-steel bg-ink font-mono text-[10px] text-fog"
          >
            {showState.patch.length} Fixture
            {showState.patch.length === 1 ? "" : "s"} ·{" "}
            {showState.network_outputs.universes.length} Universe
            {showState.network_outputs.universes.length === 1 ? "" : "s"}
          </span>
          <HelpLink topic="patch" label="Patch Docs" />
        </div>

        <div className="flex-1 min-w-0 flex items-center justify-center">
          {movingFixture && (
            <div
              data-testid="patch-moving-indicator"
              className="h-7 px-2.5 rounded border border-ember bg-ember/15 inline-flex items-center gap-2 font-mono text-xs text-frost max-w-full"
            >
              <Move className="w-3.5 h-3.5 text-ember shrink-0" />
              <span className="truncate">
                Moving <strong>{movingFixture.name}</strong>
                {hoverTarget
                  ? ` → U${hoverTarget.universe}.${pad3(hoverTarget.address)}`
                  : " · click cell or Esc"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMovingFixtureId(null);
                  setPointerDragging(false);
                  setPendingMoveDrag(null);
                  setHoverTarget(null);
                }}
                className="h-5 px-1.5 rounded border border-steel bg-ink text-[10px] text-mist hover:border-ember hover:text-frost shrink-0"
              >
                Cancel Move
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="patch-rig-check-btn"
            disabled={showState.patch.length === 0}
            title="Run 60-Second Pre-Show Rig Check (step through fixtures cycling W/R/G/B)"
            onClick={() => setRigCheckOpen(true)}
            className="h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded border border-steel bg-ink text-xs font-mono text-mist hover:border-ember hover:text-frost disabled:opacity-40"
          >
            <Sun className="w-3.5 h-3.5 text-ember" />
            <span>Rig Check</span>
          </button>

          <button
            type="button"
            data-testid="patch-rdm-btn"
            title="Open Art-Net RDM Discovery & Remote Management"
            onClick={() => setRdmModalOpen(true)}
            className="h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded border border-steel bg-ink text-xs font-mono text-mist hover:border-ember hover:text-frost"
          >
            <Radio className="w-3.5 h-3.5 text-fog" />
            <span>RDM</span>
          </button>

          <button
            type="button"
            data-testid="patch-auto-detect-roles-btn"
            disabled={showState.patch.length === 0}
            title="Auto-detect Auto-Pilot fixture categories (Wash, Pixel Bar, Blinder, Strobe) from OFL profiles"
            onClick={() => void autoDetectFixtureRoles()}
            className="h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded border border-steel bg-ink text-xs font-mono text-mist hover:border-ember hover:text-frost disabled:opacity-40"
          >
            <Sparkles className="w-3.5 h-3.5 text-ember" />
            <span>Auto-Detect Categories</span>
          </button>

          {/* Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              data-testid="patch-export-menu-btn"
              disabled={showState.patch.length === 0}
              aria-expanded={exportMenuOpen}
              onClick={() => {
                setAiPopoverOpen(false);
                setExportMenuOpen((v) => !v);
              }}
              className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-xs font-mono text-mist hover:border-ember hover:text-frost disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5 text-fog" />
              <span>Export</span>
              <ChevronDown className="w-3 h-3 text-fog" />
            </button>
            {exportMenuOpen && (
              <div
                data-testid="patch-export-menu"
                className="absolute right-0 mt-1 z-40 min-w-[160px] rounded border border-steel bg-slate-dark shadow-2xl py-1 flex flex-col font-mono text-xs"
              >
                <button
                  type="button"
                  data-testid="patch-export-csv-btn"
                  onClick={handleExportPatchCsv}
                  className="h-7 px-3 text-left text-mist hover:bg-ink hover:text-frost inline-flex items-center gap-2"
                >
                  <Download className="w-3.5 h-3.5 text-fog" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  data-testid="patch-print-sheet-btn"
                  onClick={handlePrintPatchSheet}
                  className="h-7 px-3 text-left text-mist hover:bg-ink hover:text-frost inline-flex items-center gap-2"
                >
                  <Printer className="w-3.5 h-3.5 text-fog" />
                  <span>Print / PDF</span>
                </button>
              </div>
            )}
          </div>

          {/* Compact AI Show Migration Popover */}
          <div className="relative">
            <button
              type="button"
              data-testid="patch-ai-migration-btn"
              aria-expanded={aiPopoverOpen}
              onClick={() => {
                setExportMenuOpen(false);
                setAiPopoverOpen((v) => !v);
              }}
              className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-xs font-mono text-mist hover:border-ember hover:text-frost"
            >
              <Sparkles className="w-3.5 h-3.5 text-ember" />
              <span>AI Migration</span>
            </button>
            {aiPopoverOpen && (
              <div
                data-testid="patch-ai-migration-popover"
                className="absolute right-0 mt-1 z-40 w-80 rounded-panel border border-steel bg-slate-dark p-3 shadow-2xl flex flex-col gap-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans font-semibold text-frost">
                    AI Show Migration
                  </span>
                  <button
                    type="button"
                    aria-label="Close AI Migration popover"
                    onClick={() => setAiPopoverOpen(false)}
                    className="h-6 w-6 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <p className="text-[11px] text-mist leading-relaxed">
                  Migrating from Daslight, QLC+, or a DMX patch sheet? Copy the
                  prompt below into your AI coding agent or connect via Local
                  MCP to build a <code className="font-mono">.takt.xml</code>{" "}
                  show.
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="patch-copy-migration-prompt-btn"
                    onClick={() => void handleCopyMigrationPrompt()}
                    className="h-7 flex-1 inline-flex items-center justify-center gap-1 px-2.5 rounded bg-ember hover:bg-burnt text-xs font-medium text-frost"
                  >
                    {migrationPromptCopied ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Copied Prompt</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy Prompt</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="patch-setup-mcp-btn"
                    onClick={() => {
                      setAiPopoverOpen(false);
                      openSettingsModal("automation");
                    }}
                    className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember hover:text-frost"
                  >
                    <span>MCP / API</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Conditional Status Alerts */}
      {showState.read_only_newer_version && (
        <div className="bg-signal/15 border border-signal rounded-panel px-3 py-1.5 flex items-center gap-2 text-xs text-frost shrink-0">
          <AlertTriangle className="w-4 h-4 text-signal shrink-0" />
          <span>
            Loaded show uses schema v{showState.version}. Opened in read-only
            mode to protect unsupported tags.
          </span>
        </div>
      )}

      {!rolloverEnabled &&
        (crossProtocolWarning ||
          showState.patch.some(
            (inst) => getFixtureFootprint(inst).tail !== null,
          )) && (
          <div className="bg-slate-dark border border-steel rounded-panel px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2 py-0.5 rounded bg-signal/20 border border-signal text-signal font-mono font-semibold inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>CROSS PROTOCOL SPLIT</span>
              </span>
              <button
                type="button"
                data-testid="resolve-split-fixtures-button"
                onClick={() => void resolveSplitFixtures()}
                className="h-7 px-2.5 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold inline-flex items-center justify-center"
              >
                Move Split Fixtures to Valid Spot
              </button>
            </div>
          </div>
        )}

      {/* 3-Pane Resizable Patch Console */}
      <div className="flex flex-col lg:flex-row gap-2 lg:gap-0 flex-1 min-h-0 min-w-0">
        {/* LEFT PANE: Unified Fixture Picker & Patch Dock */}
        <aside
          aria-label="Fixture Picker"
          data-testid="patch-picker-pane"
          style={{ width: `${patchLayout.leftPx}px` }}
          className="w-full lg:w-auto lg:shrink-0 bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
        >
          <div className="p-2 border-b border-steel bg-ink flex flex-col gap-1.5 shrink-0">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-fog absolute left-2 pointer-events-none" />
              <input
                type="text"
                data-testid="patch-picker-search"
                aria-label="Search fixtures to patch"
                placeholder="Search OFL, QLC+, Standard, Custom…"
                value={pickerQuery}
                onChange={(e) => {
                  setPickerQuery(e.target.value);
                  setPickerLimit(60);
                }}
                className="h-7 w-full pl-7 pr-7 rounded border border-steel bg-pitch text-xs text-frost placeholder:text-fog focus:outline-none focus:border-ember"
              />
              {pickerQuery && (
                <button
                  type="button"
                  aria-label="Clear picker search"
                  onClick={() => setPickerQuery("")}
                  className="absolute right-1.5 text-fog hover:text-frost"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "favorites", label: "★ Fav" },
                  { id: "in_show", label: "In Show" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`patch-picker-filter-${tab.id}`}
                  onClick={() => {
                    setPickerFilter(tab.id);
                    setPickerLimit(60);
                  }}
                  className={`h-7 inline-flex items-center justify-center rounded border text-[11px] font-sans ${
                    pickerFilter === tab.id
                      ? "border-ember bg-ember text-frost font-medium"
                      : "border-steel bg-pitch text-fog hover:text-mist"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Scrollable Unified Profile List (Drag to 512-ch grid or click to load in footer) */}
          <div className="flex-1 min-h-0 overflow-y-auto p-1.5">
            <div className="flex flex-col gap-1">
              {pickerResult && pickerResult.items.length === 0 ? (
                <div className="p-4 text-center flex flex-col items-center gap-2 text-xs text-fog">
                  <span>No matching profiles found.</span>
                  <button
                    type="button"
                    data-testid="patch-picker-goto-fixtures"
                    onClick={() => setActiveTab("fixtures")}
                    className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-ember bg-ink text-xs text-frost hover:bg-ember/20"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Create / Import in Fixtures</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                (pickerResult?.items ?? []).map((item) => {
                  const isSelected = selectedProfileId === item.id;
                  const isFav = favoriteFixtureIds.includes(item.id);
                  const badge = formatFixtureSourceBadge(item.source);
                  const chLabel =
                    item.min_channels === item.max_channels
                      ? `${item.min_channels}ch`
                      : `${item.min_channels}–${item.max_channels}ch`;
                  return (
                    <div
                      key={item.id}
                      data-testid={`patch-picker-item-${item.id}`}
                      title="Click to configure · Drag onto 512-ch grid to patch"
                      onClick={() => {
                        setSelectedProfileId(item.id);
                        setSelectedModeName(item.modes[0]?.name ?? "");
                        setNamePrefix(item.short_name || item.name);
                      }}
                      onPointerDown={(e) => {
                        if (e.button !== undefined && e.button !== 0) return;
                        setSelectedProfileId(item.id);
                        setSelectedModeName(item.modes[0]?.name ?? "");
                        setNamePrefix(item.short_name || item.name);
                        setPendingPickerDrag({
                          item,
                          startX: e.clientX,
                          startY: e.clientY,
                        });
                      }}
                      className={`rounded border px-2 py-1.5 cursor-grab active:cursor-grabbing select-none flex items-center justify-between gap-1.5 transition-colors ${
                        isSelected
                          ? "border-ember bg-ink"
                          : "border-steel/50 bg-pitch hover:border-steel"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          {isFav && (
                            <Star
                              className="w-3 h-3 text-ember shrink-0"
                              fill="currentColor"
                            />
                          )}
                          <span className="text-xs font-medium text-frost truncate">
                            {item.name}
                          </span>
                        </div>
                        <div className="text-[10px] text-fog truncate">
                          {item.manufacturer}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 font-mono text-[9px]">
                        <span className="text-mist">{chLabel}</span>
                        <span
                          className={`px-1 py-0.2 rounded border ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}

              {pickerResult && pickerResult.total > pickerResult.items.length && (
                <button
                  type="button"
                  data-testid="patch-picker-load-more"
                  onClick={() => setPickerLimit((l) => l + 60)}
                  className="h-7 mt-1 inline-flex items-center justify-center rounded border border-steel bg-ink font-mono text-[11px] text-mist hover:border-ember"
                >
                  Load More ({pickerResult.items.length} of {pickerResult.total})
                </button>
              )}
            </div>
          </div>

          {/* Bottom Patch Controls Footer */}
          <div
            data-testid="patch-controls-footer"
            className="p-2.5 border-t border-steel bg-ink flex flex-col gap-2 shrink-0"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-mono text-[10px] uppercase tracking-wider text-fog truncate">
                {(selectedProfileDetail?.summary.id === selectedProfileId
                  ? selectedProfileDetail.summary.name
                  : null) ??
                  selectedPickerItem?.name ??
                  "Select a profile"}
              </span>
              {activePickerMode && (
                <span className="font-mono text-[10px] text-ember shrink-0">
                  {activePickerMode.channel_count}ch
                </span>
              )}
            </div>

            <label className="flex flex-col gap-0.5">
              <span className="font-mono text-[10px] uppercase text-fog">
                Mode
              </span>
              <select
                aria-label="Fixture Mode"
                data-testid="patch-mode-select"
                value={selectedModeName}
                onChange={(e) => setSelectedModeName(e.target.value)}
                className="h-7 bg-pitch border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
              >
                {pickerModes.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.channel_count}ch)
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Name Prefix
                </span>
                <input
                  aria-label="Name Prefix"
                  type="text"
                  value={namePrefix}
                  onChange={(e) => setNamePrefix(e.target.value)}
                  className="h-7 bg-pitch border border-steel rounded px-2 text-xs font-sans text-frost focus:outline-none focus:border-ember"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Group
                </span>
                <input
                  aria-label="Patch Group"
                  type="text"
                  placeholder="Optional…"
                  value={defaultGroupName}
                  onChange={(e) => setDefaultGroupName(e.target.value)}
                  className="h-7 bg-pitch border border-steel rounded px-2 text-xs font-sans text-frost placeholder:text-fog focus:outline-none focus:border-ember"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="flex flex-col gap-0.5">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Qty
                </span>
                <input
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
                  className="h-7 bg-pitch border border-steel rounded px-1.5 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Universe
                </span>
                <input
                  aria-label="Start Universe"
                  type="number"
                  min={1}
                  max={256}
                  value={startUniverseDraft}
                  onChange={(e) => {
                    addressTouchedRef.current = true;
                    const raw = e.target.value;
                    setStartUniverseDraft(raw);
                    const n = Number(raw);
                    if (raw.trim() !== "" && Number.isFinite(n)) {
                      setStartUniverse(
                        Math.max(1, Math.min(256, Math.trunc(n))),
                      );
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
                  className="h-7 bg-pitch border border-steel rounded px-1.5 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Address
                </span>
                <input
                  aria-label="Start Address"
                  type="number"
                  min={1}
                  max={512}
                  value={startAddressDraft}
                  onChange={(e) => {
                    addressTouchedRef.current = true;
                    const raw = e.target.value;
                    setStartAddressDraft(raw);
                    const n = Number(raw);
                    if (raw.trim() !== "" && Number.isFinite(n)) {
                      setStartAddress(
                        Math.max(1, Math.min(512, Math.trunc(n))),
                      );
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
                  className="h-7 bg-pitch border border-steel rounded px-1.5 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                />
              </label>
            </div>

            <button
              type="button"
              data-testid="patch-submit-btn"
              disabled={!selectedProfileId || !activePickerMode}
              onClick={() => void handlePatchSubmit()}
              className="h-8 w-full inline-flex items-center justify-center gap-1.5 rounded bg-ember hover:bg-burnt text-xs font-semibold text-frost disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Patch Fixtures</span>
            </button>
          </div>
        </aside>

        <SplitHandle
          orientation="vertical"
          ariaLabel="Resize Fixture Picker pane"
          testId="patch-left-splitter"
          className="hidden lg:flex"
          onDragDelta={(deltaPx) =>
            updatePatchLayout((prev) => ({
              ...prev,
              leftPx: Math.max(220, Math.min(440, prev.leftPx + deltaPx)),
            }))
          }
          onDoubleClick={() =>
            updatePatchLayout((prev) => ({
              ...prev,
              leftPx: DEFAULT_PATCH_LAYOUT.leftPx,
            }))
          }
        />

        {/* CENTER PANE: Attached Universe Tab Bar + 512-Channel Grid + Patched Rig Table */}
        <section
          aria-label="Universe Patch Grid and Rig Table"
          data-testid="patch-center-pane"
          className="flex-1 min-w-[300px] bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
        >
          {/* Attached Universe Tab Bar: stationary + Universe on left, spaced scrollable tabs in middle, Dual View/Rollover pinned right */}
          <div className="px-2.5 pt-2 pb-1.5 border-b border-steel bg-ink flex items-start gap-2 shrink-0 min-w-0">
            <button
              type="button"
              data-testid="patch-add-universe-btn"
              title="Add Next Universe"
              onClick={() => void handleAddUniverse()}
              className="h-7 px-2 rounded border border-steel bg-pitch text-fog hover:border-ember hover:text-frost font-mono text-xs inline-flex items-center justify-center gap-1 shrink-0"
            >
              <Plus className="w-3 h-3" />
              <span>Universe</span>
            </button>

            <div className="w-px h-7 bg-steel/60 shrink-0" />

            <div
              ref={universeTabStripRef}
              data-testid="patch-universe-tab-strip"
              onWheel={(e) => {
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  e.currentTarget.scrollLeft += e.deltaY;
                }
              }}
              className="flex-1 min-w-0 overflow-x-auto pb-2.5"
            >
              <div className="flex items-center gap-1 w-max">
                {universeTabIds.map((uId) => {
                  const isActive =
                    uId === focusedPatchUniverse ||
                    (dualView && uId === focusedPatchUniverse + 1);
                  return (
                    <button
                      key={uId}
                      type="button"
                      data-testid={`patch-universe-tab-${uId}`}
                      onClick={() => {
                        setFocusedPatchUniverse(uId);
                        addressTouchedRef.current = false;
                      }}
                      className={`h-7 px-2.5 rounded border font-mono text-xs inline-flex items-center justify-center shrink-0 transition-colors ${
                        uId === focusedPatchUniverse
                          ? "border-ember bg-ember text-frost font-semibold"
                          : isActive
                            ? "border-ember/60 bg-ember/15 text-frost"
                            : "border-steel bg-pitch text-fog hover:text-mist"
                      }`}
                    >
                      U{uId}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="patch-dual-view-toggle"
                aria-pressed={dualView}
                title="Toggle side-by-side Dual Universe grid for rollover checking"
                onClick={() => setDualView((v) => !v)}
                className={`h-7 px-2.5 rounded border font-mono text-xs inline-flex items-center justify-center gap-1.5 ${
                  dualView
                    ? "border-ember bg-ember/20 text-frost"
                    : "border-steel bg-pitch text-fog hover:text-mist"
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>Dual View</span>
              </button>

              <HelpTooltip text="When ON, fixtures patched near channel 512 automatically spill remaining channels into the next universe. Shortcut: R.">
                <div className="h-7 px-2 rounded border border-steel bg-pitch inline-flex items-center">
                  <Switch
                    testId="toggle-rollover-split"
                    ariaLabel="Rollover Split"
                    label={rolloverEnabled ? "Rollover: ON" : "Rollover: OFF"}
                    checked={rolloverEnabled}
                    onChange={(checked) => void setRolloverEnabled(checked)}
                  />
                </div>
              </HelpTooltip>
            </div>
          </div>

          {/* Center Scroll Area (WebKitGTK-safe scroll container) */}
          <div className="flex-1 min-h-0 overflow-y-auto p-2.5">
            <div className="flex flex-col gap-3">
              {/* 512-Channel Universe Grid Card(s) */}
              <div
                className={
                  dualView
                    ? "grid grid-cols-1 2xl:grid-cols-2 gap-3"
                    : "grid grid-cols-1 gap-3"
                }
              >
                {visibleUniverses.map((uniId) => {
                  const { config, isPreview } = resolveUniverseDisplayConfig(
                    showState.network_outputs.universes,
                    uniId,
                  );
                  const stats = getUniverseFreeStats(showState.patch, uniId);
                  const cellOwners = ownershipByUniverse.get(uniId);
                  const ghostCells = ghostMaskByUniverse.get(uniId);
                  const isArtNet = config.protocol.protocol === "art_net";

                  return (
                    <div
                      key={uniId}
                      data-testid={`patch-universe-${uniId}`}
                      className={`bg-slate rounded-panel p-2.5 flex flex-col gap-2 border ${
                        isPreview
                          ? "border-dashed border-steel"
                          : "border-steel"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-frost">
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
                            title="Configure Art-Net, sACN, or USB-DMX protocol"
                            className="h-6 px-2 rounded border border-steel bg-ink hover:border-ember font-mono text-[10px] font-semibold uppercase text-frost inline-flex items-center gap-1"
                          >
                            <span>
                              {isArtNet
                                ? "ARTNET"
                                : config.protocol.protocol === "usb_dmx"
                                  ? "USB-DMX"
                                  : "SACN"}
                            </span>
                            <ChevronDown className="w-3 h-3 text-fog" />
                          </button>
                          <span className="font-mono text-[11px] text-fog">
                            {formatUniverseProtocolSublabel(config)}
                          </span>
                          {config.review_output && (
                            <button
                              type="button"
                              onClick={() => void markUniverseReviewed(uniId)}
                              className="h-6 px-2 rounded bg-ember hover:bg-burnt text-frost font-mono text-[10px] font-semibold"
                            >
                              Review output
                            </button>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-mist">
                          {stats.freeChannels} free · block {stats.largestBlock}
                        </span>
                      </div>

                      {/* Protocol Editor Popover */}
                      {editingUniverseId === uniId && (
                        <div
                          data-testid={`universe-protocol-popover-${uniId}`}
                          className="w-full bg-slate-dark border border-steel rounded p-2 flex flex-wrap items-center gap-2 font-mono text-[11px]"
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
                              className="h-7 bg-ink border border-steel rounded px-1.5 text-frost"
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
                                    if (config.protocol.protocol !== "art_net")
                                      return;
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
                                                  config.protocol.mode.mode ===
                                                  "unicast"
                                                    ? config.protocol.mode
                                                        .target_ip
                                                    : "192.168.1.100",
                                              }
                                            : { mode: "broadcast" },
                                      },
                                    });
                                  }}
                                  className="h-7 bg-ink border border-steel rounded px-1.5 text-frost"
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
                                      if (config.protocol.protocol !== "art_net")
                                        return;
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
                                    className="h-7 w-28 bg-ink border border-steel rounded px-1.5 text-frost"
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
                                    if (config.protocol.protocol !== "art_net")
                                      return;
                                    void configureUniverse({
                                      ...config,
                                      review_output: false,
                                      protocol: {
                                        ...config.protocol,
                                        net: Math.max(
                                          0,
                                          Math.min(
                                            127,
                                            Number(e.target.value) || 0,
                                          ),
                                        ),
                                      },
                                    });
                                  }}
                                  className="h-7 w-12 bg-ink border border-steel rounded px-1 text-frost"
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
                                    if (config.protocol.protocol !== "art_net")
                                      return;
                                    void configureUniverse({
                                      ...config,
                                      review_output: false,
                                      protocol: {
                                        ...config.protocol,
                                        subnet: Math.max(
                                          0,
                                          Math.min(
                                            15,
                                            Number(e.target.value) || 0,
                                          ),
                                        ),
                                      },
                                    });
                                  }}
                                  className="h-7 w-12 bg-ink border border-steel rounded px-1 text-frost"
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
                                    if (config.protocol.protocol !== "art_net")
                                      return;
                                    void configureUniverse({
                                      ...config,
                                      review_output: false,
                                      protocol: {
                                        ...config.protocol,
                                        uni: Math.max(
                                          0,
                                          Math.min(
                                            15,
                                            Number(e.target.value) || 0,
                                          ),
                                        ),
                                      },
                                    });
                                  }}
                                  className="h-7 w-12 bg-ink border border-steel rounded px-1 text-frost"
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
                                    if (config.protocol.protocol !== "sacn")
                                      return;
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
                                                  config.protocol.mode.mode ===
                                                  "unicast"
                                                    ? config.protocol.mode
                                                        .target_ip
                                                    : "192.168.1.100",
                                              }
                                            : { mode: "multicast" },
                                      },
                                    });
                                  }}
                                  className="h-7 bg-ink border border-steel rounded px-1.5 text-frost"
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
                                      if (config.protocol.protocol !== "sacn")
                                        return;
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
                                    className="h-7 w-28 bg-ink border border-steel rounded px-1.5 text-frost"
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
                                    if (config.protocol.protocol !== "sacn")
                                      return;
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
                                  className="h-7 w-16 bg-ink border border-steel rounded px-1 text-frost"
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
                                    if (config.protocol.protocol !== "sacn")
                                      return;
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
                                  className="h-7 w-14 bg-ink border border-steel rounded px-1 text-frost"
                                />
                              </label>
                            </>
                          ) : (
                            <>
                              <label className="flex items-center gap-1 text-fog">
                                <span>Interface</span>
                                <select
                                  aria-label={`Universe ${uniId} USB-DMX Profile`}
                                  value={config.protocol.profile}
                                  onChange={(e) => {
                                    if (config.protocol.protocol !== "usb_dmx")
                                      return;
                                    const nextProfile = e.target
                                      .value as UsbDmxProfile;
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
                                  className="h-7 bg-ink border border-steel rounded px-1.5 text-frost"
                                >
                                  <option value="enttec_pro">
                                    ENTTEC DMX USB Pro
                                  </option>
                                  <option value="open_dmx">
                                    Open DMX / FTDI
                                  </option>
                                </select>
                              </label>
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
                                    if (config.protocol.protocol !== "usb_dmx")
                                      return;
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
                                  className="h-7 bg-ink border border-steel rounded px-1.5 text-frost max-w-[200px]"
                                >
                                  <option value="auto">
                                    Auto (First Available)
                                  </option>
                                  {usbDmxDevices.map((dev) => {
                                    const optVal = dev.serial_number
                                      ? `serial::${dev.serial_number}`
                                      : `port::${dev.port_name}`;
                                    return (
                                      <option key={optVal} value={optVal}>
                                        {dev.product || dev.port_name} (
                                        {dev.port_name}
                                        {dev.serial_number
                                          ? ` · ${dev.serial_number}`
                                          : ""}
                                        )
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
                                        {config.protocol.device_serial}{" "}
                                        (Disconnected)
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
                                        {config.protocol.port_name}{" "}
                                        (Disconnected)
                                      </option>
                                    )}
                                </select>
                              </label>
                              <button
                                type="button"
                                aria-label={`Rescan USB-DMX devices for Universe ${uniId}`}
                                onClick={() => void refreshUsbDmxDevices()}
                                className="h-7 w-7 inline-flex items-center justify-center rounded bg-ink border border-steel text-fog hover:text-mist hover:border-ember"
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
                                      if (config.protocol.protocol !== "usb_dmx")
                                        return;
                                      void configureUniverse({
                                        ...config,
                                        review_output: false,
                                        protocol: {
                                          ...config.protocol,
                                          port_index:
                                            Number(e.target.value) === 2 ? 2 : 1,
                                        },
                                      });
                                    }}
                                    className="h-7 bg-ink border border-steel rounded px-1.5 text-frost"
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
                            className="h-7 ml-auto px-2.5 rounded bg-ink border border-steel text-mist hover:border-ember"
                          >
                            Done
                          </button>
                        </div>
                      )}

                      {/* 32x16 512-Channel Grid (memoized to avoid redundant re-renders on unrelated UI state) */}
                      <UniverseChannelGrid
                        uniId={uniId}
                        cellOwners={cellOwners}
                        ghostCells={ghostCells}
                        ghostCollidesDirectly={Boolean(
                          ghostPreview?.outcome.collidesDirectly,
                        )}
                        validSelectedIds={validSelectedIds}
                        fixtureOrderIndexById={fixtureOrderIndexById}
                        rolloverEnabled={rolloverEnabled}
                        isTrackingHover={Boolean(
                          movingFixtureId || draggingPickerItem,
                        )}
                        onCellPointerDown={handleCellPointerDown}
                        onCellContextMenu={handleCellContextMenu}
                        onCellHover={handleCellHover}
                        onCellClick={handleCellClick}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Empty-State Quickstart Onboarding Card (0 patched fixtures only) */}
              {showState.patch.length === 0 ? (
                <section
                  data-testid="patch-empty-quickstart"
                  aria-label="Quickstart Onboarding"
                  className="bg-slate border border-steel rounded-panel p-3 flex flex-col gap-2.5"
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
                        className="h-7 px-2.5 rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost inline-flex items-center"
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
                        className="h-7 px-2.5 rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost inline-flex items-center"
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
                        className="h-7 px-2.5 rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost inline-flex items-center"
                      >
                        + 2× RLCV3 Bar (8seg)
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-steel/50">
                    <span className="font-mono text-[10px] uppercase text-fog inline-flex items-center gap-1 mr-1">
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
                        className="h-7 px-2 rounded border border-steel bg-pitch text-mist hover:border-ember hover:text-frost font-mono text-[10px] inline-flex items-center"
                      >
                        {show.name}
                      </button>
                    ))}
                  </div>
                </section>
              ) : (
                /* Patched Rig Table */
                <section
                  data-testid="patch-rig-table-section"
                  aria-label="Patched Rig Table"
                  className="bg-slate border border-steel rounded-panel overflow-hidden flex flex-col"
                >
                  <div className="px-2.5 py-1.5 border-b border-steel bg-ink flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-frost">
                        Patched Rig ({rigTableFixtures.length})
                      </span>
                      {validSelectedIds.length > 1 && (
                        <span
                          data-testid="patch-multiselect-badge"
                          className="px-1.5 py-0.5 rounded bg-ember/20 border border-ember font-mono text-[10px] text-frost"
                        >
                          {validSelectedIds.length} selected
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="patch-table-scope-uni"
                        onClick={() => setTableScope("universe")}
                        className={`h-7 px-2.5 rounded border font-mono text-[11px] inline-flex items-center ${
                          tableScope === "universe"
                            ? "border-ember bg-ember text-frost font-medium"
                            : "border-steel bg-pitch text-fog hover:text-mist"
                        }`}
                      >
                        This Universe
                      </button>
                      <button
                        type="button"
                        data-testid="patch-table-scope-all"
                        onClick={() => setTableScope("all")}
                        className={`h-7 px-2.5 rounded border font-mono text-[11px] inline-flex items-center ${
                          tableScope === "all"
                            ? "border-ember bg-ember text-frost font-medium"
                            : "border-steel bg-pitch text-fog hover:text-mist"
                        }`}
                      >
                        All Universes ({showState.patch.length})
                      </button>
                    </div>
                  </div>

                  {rigTableFixtures.length === 0 ? (
                    <p className="p-3 text-xs font-mono text-fog">
                      No fixtures patched in Universe {focusedPatchUniverse}.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="bg-pitch border-b border-steel/70 font-mono text-[10px] uppercase text-fog">
                          <tr>
                            <th className="py-1.5 px-2.5">Addr</th>
                            <th className="py-1.5 px-2.5">Name</th>
                            <th className="py-1.5 px-2.5">Profile / Mode</th>
                            <th className="py-1.5 px-2.5">Category</th>
                            <th className="py-1.5 px-2.5 text-right">
                              Actions
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-steel/40">
                          {rigTableFixtures.map((fx) => {
                            const fp = getFixtureFootprint(fx);
                            const isSelected = validSelectedIds.includes(fx.id);
                            const cachedDetail =
                              fixtureDetailsCache[fx.profile];
                            const profileDisplay =
                              cachedDetail?.summary.short_name ||
                              cachedDetail?.summary.name ||
                              fx.profile.split("/").pop()?.replace(/\.json$/i, "") ||
                              fx.profile;

                            return (
                              <tr
                                key={fx.id}
                                data-testid={`patch-block-${fx.id}`}
                                onClick={(e) =>
                                  handleSelectFixtureRow(fx.id, {
                                    ctrlOrMeta: e.ctrlKey || e.metaKey,
                                    shift: e.shiftKey,
                                  })
                                }
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  handleSelectFixtureRow(fx.id);
                                  setPatchContextMenu({
                                    fixtureId: fx.id,
                                    x: e.clientX,
                                    y: e.clientY,
                                  });
                                }}
                                className={`cursor-pointer transition-colors ${
                                  isSelected
                                    ? "bg-ember/15 text-frost"
                                    : "bg-slate-dark/60 hover:bg-ink text-mist"
                                }`}
                              >
                                <td className="py-1.5 px-2.5 font-mono text-[11px] whitespace-nowrap">
                                  <span>{formatCompactFootprint(fx)}</span>
                                  {fp.tail && (
                                    <span
                                      className={`ml-1.5 px-1 py-0.2 rounded border text-[9px] ${
                                        rolloverEnabled
                                          ? "border-steel bg-ink text-fog"
                                          : "border-signal bg-signal/20 text-signal"
                                      }`}
                                    >
                                      SPLIT
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2.5 font-sans font-medium text-frost whitespace-nowrap">
                                  {fx.name}
                                </td>
                                <td className="py-1.5 px-2.5 font-mono text-[11px] text-fog">
                                  <span className="text-mist">
                                    {profileDisplay}
                                  </span>{" "}
                                  · {fx.mode} ({fx.channel_count}ch)
                                </td>
                                <td className="py-1.5 px-2.5 font-mono text-[10px]">
                                  {fx.role ? (
                                    <span
                                      data-testid={`fixture-role-badge-${fx.id}`}
                                      className="px-1.5 py-0.5 rounded border border-ember/60 bg-ember/15 font-semibold text-frost uppercase"
                                    >
                                      {formatFixtureRoleShortBadge(fx.role)}
                                    </span>
                                  ) : (
                                    <span className="text-fog">—</span>
                                  )}
                                </td>
                                <td
                                  className="py-1.5 px-2.5 text-right whitespace-nowrap"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      data-testid={`locate-fixture-${fx.id}`}
                                      aria-label={`Locate ${fx.name}`}
                                      aria-pressed={
                                        identifiedFixtureId === fx.id
                                      }
                                      title={
                                        identifiedFixtureId === fx.id
                                          ? "Stop Locating Fixture"
                                          : "Hold to Locate (Shift+Click to latch 100% Open White)"
                                      }
                                      onPointerDown={(e) => {
                                        e.stopPropagation();
                                        if (e.shiftKey) return;
                                        momentaryLocateRef.current = fx.id;
                                        momentaryLocateConsumedRef.current =
                                          true;
                                        void setIdentifiedFixture(fx.id);
                                      }}
                                      onPointerUp={(e) => {
                                        e.stopPropagation();
                                        if (
                                          momentaryLocateRef.current === fx.id
                                        ) {
                                          momentaryLocateRef.current = null;
                                          void setIdentifiedFixture(null);
                                        }
                                      }}
                                      onPointerLeave={() => {
                                        if (
                                          momentaryLocateRef.current === fx.id
                                        ) {
                                          momentaryLocateRef.current = null;
                                          void setIdentifiedFixture(null);
                                        }
                                      }}
                                      onPointerCancel={() => {
                                        if (
                                          momentaryLocateRef.current === fx.id
                                        ) {
                                          momentaryLocateRef.current = null;
                                          void setIdentifiedFixture(null);
                                        }
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (
                                          momentaryLocateConsumedRef.current &&
                                          !e.shiftKey
                                        ) {
                                          momentaryLocateConsumedRef.current =
                                            false;
                                          return;
                                        }
                                        momentaryLocateConsumedRef.current =
                                          false;
                                        void setIdentifiedFixture(
                                          identifiedFixtureId === fx.id
                                            ? null
                                            : fx.id,
                                        );
                                      }}
                                      className={`h-7 w-7 inline-flex items-center justify-center rounded border transition-colors ${
                                        identifiedFixtureId === fx.id
                                          ? "bg-frost border-frost text-void"
                                          : "bg-ink border-steel text-mist hover:border-frost"
                                      }`}
                                    >
                                      <Sun className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Unpatch ${fx.name}`}
                                      title="Unpatch Fixture"
                                      onClick={() => void unpatchFixture(fx.id)}
                                      className="h-7 w-7 inline-flex items-center justify-center rounded bg-ink border border-steel text-signal hover:border-signal"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        </section>

        <SplitHandle
          orientation="vertical"
          ariaLabel="Resize Fixture Inspector pane"
          testId="patch-right-splitter"
          className="hidden lg:flex"
          onDragDelta={(deltaPx) =>
            updatePatchLayout((prev) => ({
              ...prev,
              rightPx: Math.max(260, Math.min(480, prev.rightPx - deltaPx)),
            }))
          }
          onDoubleClick={() =>
            updatePatchLayout((prev) => ({
              ...prev,
              rightPx: DEFAULT_PATCH_LAYOUT.rightPx,
            }))
          }
        />

        {/* RIGHT PANE: Full Canonical Fixture Inspector (Single + Batch Multi-Select) */}
        <aside
          aria-label="Fixture Inspector"
          data-testid="patch-inspector-pane"
          style={{ width: `${patchLayout.rightPx}px` }}
          className="w-full lg:w-auto lg:shrink-0 bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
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
                onClick={() =>
                  setMultiSelectedIds(
                    validSelectedIds[0] ? [validSelectedIds[0]] : [],
                  )
                }
                className="h-6 px-2 rounded border border-steel bg-pitch font-mono text-[10px] text-fog hover:text-frost"
              >
                Single
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3">
            {validSelectedIds.length === 0 ? (
              <div className="py-10 text-center text-xs font-mono text-fog">
                Select a patched fixture to inspect its DMX address, mode,
                category, and calibration.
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
                      void batchUpdateFixtureRoles(
                        validSelectedIds,
                        raw ? (raw as FixtureRole) : null,
                      );
                    }}
                    className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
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

                <div className="flex flex-col gap-2 bg-pitch border border-steel/70 rounded p-2.5">
                  <span className="font-mono text-[10px] uppercase text-fog font-semibold">
                    Batch Calibration
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-0.5">
                      <span className="font-mono text-[10px] text-fog">
                        Gamma
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        min={1}
                        max={4}
                        value={batchCalDraft.gamma}
                        onChange={(e) =>
                          setBatchCalDraft((p) => ({
                            ...p,
                            gamma: Math.max(
                              1,
                              Math.min(4, Number(e.target.value) || 2.2),
                            ),
                          }))
                        }
                        className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="font-mono text-[10px] text-fog">
                        White Mode
                      </span>
                      <select
                        value={batchCalDraft.white_mode}
                        onChange={(e) =>
                          setBatchCalDraft((p) => ({
                            ...p,
                            white_mode: e.target.value as WhiteMode,
                          }))
                        }
                        className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost"
                      >
                        <option value="replace">replace</option>
                        <option value="add">add</option>
                        <option value="off">off</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="font-mono text-[10px] text-fog">
                        Min Dimmer
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={254}
                        value={batchCalDraft.min_dimmer_dmx}
                        onChange={(e) =>
                          setBatchCalDraft((p) => ({
                            ...p,
                            min_dimmer_dmx: Math.max(
                              0,
                              Math.min(254, Number(e.target.value) || 0),
                            ),
                          }))
                        }
                        className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="font-mono text-[10px] text-fog">
                        Max Dimmer
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={255}
                        value={batchCalDraft.max_dimmer_dmx}
                        onChange={(e) =>
                          setBatchCalDraft((p) => ({
                            ...p,
                            max_dimmer_dmx: Math.max(
                              1,
                              Math.min(255, Number(e.target.value) || 255),
                            ),
                          }))
                        }
                        className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    data-testid="batch-apply-calibration-btn"
                    onClick={() =>
                      void batchUpdateFixtureCalibration(
                        validSelectedIds,
                        batchCalDraft,
                      )
                    }
                    className="h-8 w-full rounded bg-ember hover:bg-burnt text-xs font-medium text-frost"
                  >
                    Apply Calibration to {validSelectedIds.length} Fixtures
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="batch-unpatch-btn"
                  onClick={() => {
                    const toRemove = [...validSelectedIds];
                    setMultiSelectedIds([]);
                    void batchUnpatchFixtures(toRemove);
                  }}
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
                      onChange={(e) => setInspectorNameDraft(e.target.value)}
                      onBlur={commitInspectorName}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitInspectorName();
                        if (e.key === "Escape") {
                          setInspectorNameDraft(selectedFixture.name);
                        }
                      }}
                      className="h-7 bg-pitch border border-steel rounded px-2 text-xs font-sans text-frost focus:outline-none focus:border-ember"
                    />
                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                      <button
                        type="button"
                        data-testid="inspector-locate-btn"
                        aria-pressed={
                          identifiedFixtureId === selectedFixture.id
                        }
                        onClick={() =>
                          void setIdentifiedFixture(
                            identifiedFixtureId === selectedFixture.id
                              ? null
                              : selectedFixture.id,
                          )
                        }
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
                        onClick={() => void unpatchFixture(selectedFixture.id)}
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
                        inspectFixtureInLibrary(selectedFixture.profile)
                      }
                      className="h-7 w-full inline-flex items-center justify-center gap-1.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember hover:text-frost"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Inspect / Edit Profile in Fixtures</span>
                    </button>
                  </div>

                  {/* DMX Address & Move */}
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
                        <span className="font-mono text-[10px] text-fog">
                          Uni
                        </span>
                        <input
                          aria-label="Fixture Universe"
                          data-testid="inspector-universe-input"
                          type="number"
                          min={1}
                          max={256}
                          value={inspectorUniDraft}
                          onChange={(e) => setInspectorUniDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitInspectorMove();
                          }}
                          className="h-7 bg-ink border border-steel rounded px-1.5 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <span className="font-mono text-[10px] text-fog">
                          Addr
                        </span>
                        <input
                          aria-label="Fixture Address"
                          data-testid="inspector-address-input"
                          type="number"
                          min={1}
                          max={512}
                          value={inspectorAddrDraft}
                          onChange={(e) =>
                            setInspectorAddrDraft(e.target.value)
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitInspectorMove();
                          }}
                          className="h-7 bg-ink border border-steel rounded px-1.5 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                        />
                      </label>
                      <button
                        type="button"
                        data-testid="inspector-move-apply-btn"
                        onClick={commitInspectorMove}
                        className="h-7 rounded border border-steel bg-ink hover:border-ember text-xs font-mono text-frost"
                      >
                        Apply
                      </button>
                    </div>
                    <button
                      type="button"
                      data-testid="inspector-pick-grid-btn"
                      onClick={() => {
                        setMovingFixtureId(
                          movingFixtureId === selectedFixture.id
                            ? null
                            : selectedFixture.id,
                        );
                        setHoverTarget(null);
                      }}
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
                      onChange={(e) =>
                        void handleRequestModeSwitch(e.target.value)
                      }
                      className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                    >
                      {(selectedDetail?.expanded_modes ?? []).length > 0 ? (
                        (selectedDetail?.expanded_modes ?? []).map((m) => (
                          <option key={m.name} value={m.name}>
                            {m.name} ({m.channel_count}ch)
                          </option>
                        ))
                      ) : (
                        <option value={selectedFixture.mode}>
                          {selectedFixture.mode} ({selectedFixture.channel_count}
                          ch)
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
                            {!modeConflict.conflict
                              .overflowsUniverseBoundary && (
                              <button
                                type="button"
                                data-testid="mode-switch-shift-btn"
                                onClick={() =>
                                  void handleResolveModeConflict(
                                    "shift_following",
                                  )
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
                                void handleResolveModeConflict(
                                  "move_to_next_free",
                                )
                              }
                              className="h-7 w-full rounded border border-steel bg-ink hover:border-ember text-xs text-frost"
                            >
                              Move to Next Free Spot
                            </button>
                            <button
                              type="button"
                              data-testid="mode-switch-cancel-btn"
                              onClick={() => setModeConflict(null)}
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
                        void updateFixtureRole(
                          selectedFixture.id,
                          raw ? (raw as FixtureRole) : null,
                        );
                      }}
                      className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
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
                          void updateFixtureRole(
                            selectedFixture.id,
                            selectedSuggestedRole,
                          )
                        }
                        className="h-7 px-2 rounded border border-ember/60 bg-ember/15 hover:bg-ember/25 text-[11px] font-mono text-frost"
                      >
                        Use {formatFixtureRoleLabel(selectedSuggestedRole)}
                      </button>
                    )}
                  </div>

                  {/* Dimmer & White Calibration */}
                  <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-2">
                    <span className="font-mono text-[10px] uppercase text-fog font-semibold">
                      Dimmer &amp; White Calibration
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col gap-0.5">
                        <label
                          htmlFor="cal-gamma"
                          className="text-[10px] font-mono uppercase text-fog flex items-center gap-1"
                        >
                          <span>Gamma</span>
                          <HelpTooltip
                            testId="cal-help-gamma"
                            text="Perceptual dimming curve exponent (1.0 = linear DMX, 2.2 = smooth LED curve)."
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
                          className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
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
                            updateCalField({
                              white_mode: e.target.value as WhiteMode,
                            })
                          }
                          className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                        >
                          <option value="replace">replace</option>
                          <option value="add">add</option>
                          <option value="off">off</option>
                        </select>
                      </div>

                      <div className="flex flex-col gap-0.5">
                        <label
                          htmlFor="cal-min-dimmer"
                          className="text-[10px] font-mono uppercase text-fog flex items-center gap-1"
                        >
                          <span>Min Dimmer</span>
                          <HelpTooltip
                            testId="cal-help-min-dimmer"
                            text="Lowest non-zero DMX value (0–254) where LEDs visibly ignite."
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
                          className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                        />
                      </div>

                      <div className="flex flex-col gap-0.5">
                        <label
                          htmlFor="cal-max-dimmer"
                          className="text-[10px] font-mono uppercase text-fog flex items-center gap-1"
                        >
                          <span>Max Dimmer</span>
                          <HelpTooltip
                            testId="cal-help-max-dimmer"
                            text="Upper DMX ceiling (1–255) for dimmer output."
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
                          className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                        />
                      </div>

                      <div className="flex flex-col gap-0.5 col-span-2">
                        <label
                          htmlFor="cal-white-gain"
                          className="text-[10px] font-mono uppercase text-fog flex items-center gap-1"
                        >
                          <span>White Gain</span>
                          <HelpTooltip
                            testId="cal-help-white-gain"
                            text="Multiplier (0.0–2.0) applied to the derived White channel."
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
                          className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                        />
                      </div>
                    </div>

                    {selectedHasPanTilt && (
                      <StageBoundsInspector fixture={selectedFixture} />
                    )}
                  </div>
                </div>
              )
            )}
          </div>
        </aside>
      </div>

      {/* Modals */}
      <RigCheckModal
        open={rigCheckOpen}
        onClose={() => setRigCheckOpen(false)}
      />
      <ArtNetRdmModal
        open={rdmModalOpen}
        onClose={() => setRdmModalOpen(false)}
      />

      {/* Context Menu */}
      {patchContextMenu && (
        <div
          data-testid="patch-fixture-context-menu"
          style={{ left: patchContextMenu.x, top: patchContextMenu.y }}
          className="fixed z-50 bg-slate-dark border border-steel rounded shadow-2xl py-1 min-w-[150px] font-mono text-xs flex flex-col"
        >
          <button
            type="button"
            onClick={() => {
              setMovingFixtureId(patchContextMenu.fixtureId);
              setPointerDragging(false);
              setHoverTarget(null);
              setPatchContextMenu(null);
            }}
            className="h-7 px-3 text-left text-mist hover:bg-ink inline-flex items-center gap-2"
          >
            <Crosshair className="w-3.5 h-3.5 text-ember" />
            <span>Move Fixture</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void unpatchFixture(patchContextMenu.fixtureId);
              setPatchContextMenu(null);
            }}
            className="h-7 px-3 text-left text-signal hover:bg-ink inline-flex items-center gap-2"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Unpatch</span>
          </button>
        </div>
      )}
    </div>
  );
}
