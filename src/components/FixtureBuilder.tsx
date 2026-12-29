import {
  ArrowRight,
  Check,
  Copy,
  Database,
  Download,
  FolderUp,
  Layers,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type CatalogSearchResult,
  deriveFixtureSlug,
  type FixtureCreatorSpec,
  formatChannelRoleLabel,
  formatFixtureSourceBadge,
  loadAiBannerDismissed,
  saveAiBannerDismissed,
} from "../lib/fixtureCatalogLogic";
import type { FixtureDetail } from "../lib/oflBuilder";
import { useTaktStore } from "../store/useTaktStore";
import { ConfirmModal } from "./ConfirmModal";
import { FixtureCreatorView } from "./FixtureCreatorView";
import { HelpLink } from "./HelpLink";
import { SplitHandle } from "./SplitHandle";

const FIXTURES_LAYOUT_KEY = "taktlight.fixturesLayout.v1";
const DEFAULT_FIXTURES_LAYOUT = { leftPx: 270, rightPx: 360 };
const FIXTURES_AI_OFL_PROMPT = `Convert the attached DMX fixture manual (PDF/photo/.ssl2/.qxf) into a valid Open Fixture Library (OFL) JSON file for TaktLight.
Requirements:
- Include "name", "categories", "availableChannels", "modes" (and "matrix" if multi-cell).
- Use accurate OFL capability types: Intensity, ColorIntensity (Red/Green/Blue/White/Amber/UV/Lime), ShutterStrobe, Pan, Tilt, PanFine, TiltFine, Zoom, Focus, Iris, WheelSlot, Prism, Frost, NoFunction.
- Keep channel counts exact for every DMX mode and ensure no duplicate channel names.
- Output ONLY valid JSON (or call TaktLight MCP's validate_fixture_profile / create_or_update_fixture tools directly).`;

function loadFixturesLayout(): { leftPx: number; rightPx: number } {
  try {
    const raw =
      typeof window !== "undefined"
        ? window.localStorage.getItem(FIXTURES_LAYOUT_KEY)
        : null;
    if (!raw) return { ...DEFAULT_FIXTURES_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<{ leftPx: number; rightPx: number }>;
    return {
      leftPx:
        typeof parsed.leftPx === "number" && Number.isFinite(parsed.leftPx)
          ? Math.max(200, Math.min(480, Math.round(parsed.leftPx)))
          : DEFAULT_FIXTURES_LAYOUT.leftPx,
      rightPx:
        typeof parsed.rightPx === "number" && Number.isFinite(parsed.rightPx)
          ? Math.max(280, Math.min(540, Math.round(parsed.rightPx)))
          : DEFAULT_FIXTURES_LAYOUT.rightPx,
    };
  } catch {
    return { ...DEFAULT_FIXTURES_LAYOUT };
  }
}

function saveFixturesLayout(layout: { leftPx: number; rightPx: number }) {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(FIXTURES_LAYOUT_KEY, JSON.stringify(layout));
    }
  } catch {
    // ignore storage errors
  }
}

type SourceFilter = "all" | "project" | "ofl" | "qlcplus";
type ChannelRangeFilter = "all" | "1-8" | "9-24" | "25-64" | "65+";

function parseChannelRange(
  range: ChannelRangeFilter,
): { min_channels: number | null; max_channels: number | null } {
  switch (range) {
    case "1-8":
      return { min_channels: 1, max_channels: 8 };
    case "9-24":
      return { min_channels: 9, max_channels: 24 };
    case "25-64":
      return { min_channels: 25, max_channels: 64 };
    case "65+":
      return { min_channels: 65, max_channels: null };
    default:
      return { min_channels: null, max_channels: null };
  }
}

export function FixtureBuilder() {
  const fixtureSummaries = useTaktStore((s) => s.fixtureSummaries);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const selectedFixtureId = useTaktStore((s) => s.selectedFixtureId);
  const favoriteFixtureIds = useTaktStore((s) => s.favoriteFixtureIds);
  const patchedFixtures = useTaktStore((s) => s.showState.patch);
  const fixtureLibraryRevision = useTaktStore((s) => s.fixtureLibraryRevision);

  const loadFixtures = useTaktStore((s) => s.loadFixtures);
  const selectFixture = useTaktStore((s) => s.selectFixture);
  const searchFixtureDatabase = useTaktStore((s) => s.searchFixtureDatabase);
  const getFixtureProfile = useTaktStore((s) => s.getFixtureProfile);
  const cloneFixtureFromDatabase = useTaktStore(
    (s) => s.cloneFixtureFromDatabase,
  );
  const importFixtureFile = useTaktStore((s) => s.importFixtureFile);
  const deleteUserFixture = useTaktStore((s) => s.deleteUserFixture);
  const getCreatorTemplateSpec = useTaktStore((s) => s.getCreatorTemplateSpec);
  const parseFixtureCreatorSpec = useTaktStore(
    (s) => s.parseFixtureCreatorSpec,
  );
  const toggleFavoriteFixture = useTaktStore((s) => s.toggleFavoriteFixture);
  const handoffFixtureToPatch = useTaktStore((s) => s.handoffFixtureToPatch);
  const openSettingsModal = useTaktStore((s) => s.openSettingsModal);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Unified Database Search State
  const [searchQuery, setSearchQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [channelRangeFilter, setChannelRangeFilter] =
    useState<ChannelRangeFilter>("all");
  const [resultLimit, setResultLimit] = useState(60);
  const [searchResult, setSearchResult] = useState<CatalogSearchResult | null>(
    null,
  );

  // Selected Fixture Inspection & Import Settings (Right Column)
  const [inspectedId, setInspectedId] = useState<string | null>(
    selectedFixtureId ?? fixtureSummaries[0]?.id ?? null,
  );
  const [inspectedDetail, setInspectedDetail] = useState<FixtureDetail | null>(
    inspectedId ? (fixtureDetailsCache[inspectedId] ?? null) : null,
  );
  const [selectedModeIdx, setSelectedModeIdx] = useState(0);
  const [fixturesLayout, setFixturesLayout] = useState(loadFixturesLayout);
  const [aiPromptCopied, setAiPromptCopied] = useState(false);

  const updateFixturesLayout = (
    updater: (prev: { leftPx: number; rightPx: number }) => {
      leftPx: number;
      rightPx: number;
    },
  ) => {
    setFixturesLayout((prev) => {
      const next = updater(prev);
      saveFixturesLayout(next);
      return next;
    });
  };

  useEffect(() => {
    const onResetLayout = () => {
      setFixturesLayout({ ...DEFAULT_FIXTURES_LAYOUT });
    };
    window.addEventListener("taktlight:reset-layout", onResetLayout);
    return () => {
      window.removeEventListener("taktlight:reset-layout", onResetLayout);
    };
  }, []);

  const handleCopyAiOflPrompt = async () => {
    try {
      await navigator.clipboard.writeText(FIXTURES_AI_OFL_PROMPT);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
    setAiPromptCopied(true);
    window.setTimeout(() => setAiPromptCopied(false), 1800);
  };
  const [aliasPrefix, setAliasPrefix] = useState("");
  const [defaultGroupName, setDefaultGroupName] = useState("");
  const [dragActive, setDragActive] = useState(false);

  // Dismissible AI-Agent Tip Banner
  const [aiBannerDismissed, setAiBannerDismissed] = useState<boolean>(() =>
    loadAiBannerDismissed(),
  );

  // Confirmed Delete Modal
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    name: string;
    patchedCount: number;
  } | null>(null);

  // Rust-Backed Creator Mode
  const [creatorSession, setCreatorSession] = useState<{
    spec: FixtureCreatorSpec;
    slug: string;
    modeLabel: string;
    isNewFixture: boolean;
  } | null>(null);

  useEffect(() => {
    void loadFixtures();
  }, [loadFixtures, fixtureLibraryRevision]);

  const patchedCountsByProfile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const fx of patchedFixtures) {
      counts.set(fx.profile, (counts.get(fx.profile) ?? 0) + 1);
    }
    return counts;
  }, [patchedFixtures]);

  // Execute unified search across Project + Offline OFL + Offline QLC+
  useEffect(() => {
    let cancelled = false;
    const { min_channels, max_channels } =
      parseChannelRange(channelRangeFilter);
    void searchFixtureDatabase({
      query: searchQuery,
      source: sourceFilter,
      category: categoryFilter === "all" ? undefined : categoryFilter,
      min_channels,
      max_channels,
      favorites_only: favoritesOnly,
      favorite_ids: favoriteFixtureIds,
      limit: resultLimit,
      offset: 0,
    }).then((res) => {
      if (!cancelled) {
        setSearchResult(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    categoryFilter,
    channelRangeFilter,
    favoriteFixtureIds,
    favoritesOnly,
    fixtureLibraryRevision,
    fixtureSummaries,
    resultLimit,
    searchFixtureDatabase,
    searchQuery,
    sourceFilter,
  ]);

  // Load full detail (Rust-expanded modes & channels) for inspected fixture
  useEffect(() => {
    if (!inspectedId) {
      setInspectedDetail(null);
      return;
    }
    let cancelled = false;
    void getFixtureProfile(inspectedId).then((detail) => {
      if (cancelled) return;
      setInspectedDetail(detail);
      setSelectedModeIdx(0);
      if (detail) {
        setAliasPrefix(detail.summary.short_name || detail.summary.name);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [getFixtureProfile, inspectedId]);

  const isInspectedInProject = useMemo(() => {
    if (!inspectedId) return false;
    return fixtureSummaries.some((s) => s.id === inspectedId);
  }, [fixtureSummaries, inspectedId]);

  const matchingProjectIdForInspected = useMemo(() => {
    if (!inspectedId) return null;
    if (fixtureSummaries.some((s) => s.id === inspectedId)) return inspectedId;
    const hit = searchResult?.items.find((i) => i.id === inspectedId);
    return hit?.project_fixture_id ?? null;
  }, [fixtureSummaries, inspectedId, searchResult]);

  const handleOpenNewCreator = async () => {
    const spec = await getCreatorTemplateSpec("rgb_par");
    setCreatorSession({
      spec,
      slug: deriveFixtureSlug(spec.name),
      modeLabel: "Create Custom Fixture",
      isNewFixture: true,
    });
  };

  const handleOpenEditOrTemplate = async (
    targetId: string,
    copyOnEdit: boolean,
  ) => {
    const parsed = await parseFixtureCreatorSpec(targetId);
    if (!parsed) return;
    const isCustomEditable = !copyOnEdit && targetId.startsWith("user/");
    const nextSpec: FixtureCreatorSpec = isCustomEditable
      ? parsed
      : { ...parsed, name: `${parsed.name} Custom` };
    const slug = isCustomEditable
      ? targetId.replace(/^user\//, "").replace(/\.json$/i, "")
      : deriveFixtureSlug(nextSpec.name);
    setCreatorSession({
      spec: nextSpec,
      slug,
      modeLabel: isCustomEditable
        ? `Editing: ${parsed.name}`
        : `Template Copy: ${parsed.name}`,
      isNewFixture: false,
    });
  };

  const handleAddToProject = async (
    sourceId: string,
    thenPatch: boolean,
  ) => {
    let projectId = matchingProjectIdForInspected;
    let detail =
      projectId && fixtureDetailsCache[projectId]
        ? fixtureDetailsCache[projectId]
        : null;

    if (!projectId || sourceId !== inspectedId) {
      const existing = fixtureSummaries.find((s) => s.id === sourceId);
      if (existing) {
        projectId = existing.id;
        detail = await getFixtureProfile(existing.id);
      } else {
        const cloned = await cloneFixtureFromDatabase(sourceId);
        if (!cloned) return;
        projectId = cloned.summary.id;
        detail = cloned;
        setInspectedId(cloned.summary.id);
      }
    }

    if (thenPatch && projectId) {
      const modeName =
        detail?.expanded_modes[selectedModeIdx]?.name ??
        detail?.expanded_modes[0]?.name;
      handoffFixtureToPatch({
        profileId: projectId,
        modeName,
        aliasPrefix: aliasPrefix.trim() || detail?.summary.short_name,
        defaultGroupName: defaultGroupName.trim() || undefined,
      });
    }
  };

  const handleExportProfileJson = async (id: string) => {
    const detail = await getFixtureProfile(id);
    if (!detail) return;
    const blob = new Blob([detail.raw_json], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${deriveFixtureSlug(detail.summary.name)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const buf = await file.arrayBuffer();
    const dto = await importFixtureFile(file.name, new Uint8Array(buf));
    if (dto) {
      setInspectedId(dto.detail.summary.id);
      void selectFixture(dto.detail.summary.id);
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    void handleImportFiles(e.target.files);
    e.target.value = "";
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    void handleImportFiles(e.dataTransfer.files);
  };

  if (creatorSession) {
    return (
      <FixtureCreatorView
        initialSpec={creatorSession.spec}
        initialSlug={creatorSession.slug}
        modeLabel={creatorSession.modeLabel}
        isNewFixture={creatorSession.isNewFixture}
        onSaved={(detail) => {
          setCreatorSession(null);
          setInspectedId(detail.summary.id);
          void selectFixture(detail.summary.id);
        }}
        onBack={() => setCreatorSession(null)}
      />
    );
  }

  const activeModes = inspectedDetail?.expanded_modes ?? [];
  const activeMode = activeModes[selectedModeIdx] ?? activeModes[0] ?? null;
  const stats = searchResult?.stats;

  return (
    <div
      data-testid="fixtures-workspace"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
      className={`flex flex-col gap-3 flex-1 min-h-0 ${
        dragActive ? "ring-2 ring-ember rounded-panel" : ""
      }`}
    >
      {/* Workspace Header Bar */}
      <header className="bg-slate-dark border border-steel rounded-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-ember" />
            <h1 className="font-mono text-xs font-semibold uppercase tracking-wider text-frost">
              Fixtures
            </h1>
          </div>
          {stats && (
            <span
              data-testid="fixtures-db-stats"
              className="px-2 py-0.5 rounded border border-steel bg-ink font-mono text-[10px] text-fog"
            >
              {stats.ofl_count} OFL · {stats.qlcplus_count} QLC+ ·{" "}
              {fixtureSummaries.length} Project
            </span>
          )}
          <HelpLink topic="fixtures" label="Fixtures Guide" />
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.qxf,.gdtf"
            data-testid="fixtures-import-input"
            onChange={handleFileInputChange}
            className="hidden"
          />
          <button
            type="button"
            data-testid="fixtures-import-btn"
            onClick={() => fileInputRef.current?.click()}
            className="h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember"
          >
            <FolderUp className="w-3.5 h-3.5" />
            <span>Import (.json / .qxf / .gdtf)</span>
          </button>
          <button
            type="button"
            data-testid="fixtures-create-custom-btn"
            onClick={() => void handleOpenNewCreator()}
            className="h-7 inline-flex items-center justify-center gap-1.5 px-3 rounded bg-ember hover:bg-burnt text-xs font-medium text-frost"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Custom Fixture</span>
          </button>
        </div>
      </header>

      {/* Dismissible AI-Agent Tip Banner (#85 / #90 subtle orange highlight) */}
      {!aiBannerDismissed && (
        <div
          data-testid="fixtures-ai-agent-banner"
          className="bg-ember/15 border border-ember/70 rounded-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 text-frost">
            <Sparkles className="w-3.5 h-3.5 text-ember shrink-0" />
            <span>
              Have a PDF manual or <code className="font-mono">.ssl2</code> /{" "}
              <code className="font-mono">.qxf</code> profile? An AI coding
              agent can convert it directly into a TaktLight OFL JSON file —
              then click <strong>Import</strong>.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="fixtures-copy-ai-prompt-btn"
              onClick={() => void handleCopyAiOflPrompt()}
              className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-ember/80 bg-ink text-xs text-frost hover:bg-ember/25"
            >
              {aiPromptCopied ? (
                <>
                  <Check className="w-3 h-3 text-pine" />
                  <span>Copied Prompt</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3 text-ember" />
                  <span>Copy Prompt</span>
                </>
              )}
            </button>
            <button
              type="button"
              data-testid="fixtures-setup-mcp-btn"
              onClick={() => openSettingsModal("automation")}
              className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-slate-dark text-xs text-frost hover:border-ember"
            >
              <span>Setup MCP / API</span>
              <ArrowRight className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Dismiss AI Agent Tip"
              data-testid="fixtures-dismiss-ai-banner-btn"
              onClick={() => {
                setAiBannerDismissed(true);
                saveAiBannerDismissed(true);
              }}
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-slate-dark text-fog hover:text-frost"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 3-Column Resizable Master-Detail Workspace (#78) */}
      <div className="flex flex-col lg:flex-row gap-2 lg:gap-0 flex-1 min-h-[540px] min-w-0">
        {/* LEFT COLUMN: Project Fixtures */}
        <section
          aria-label="Project Fixtures"
          data-testid="project-fixtures-column"
          style={{ width: `${fixturesLayout.leftPx}px` }}
          className="w-full lg:w-auto lg:shrink-0 bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
        >
          <div className="px-3 py-2 border-b border-steel bg-ink flex items-center justify-between">
            <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-frost">
              Project Fixtures ({fixtureSummaries.length})
            </h2>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2">
            <div className="flex flex-col gap-1.5">
            {fixtureSummaries.map((fx) => {
              const patchedCount = patchedCountsByProfile.get(fx.id) ?? 0;
              const isSelected = inspectedId === fx.id;
              const badge = formatFixtureSourceBadge(
                fx.origin === "standard" ? "standard" : "user_local",
              );
              return (
                <div
                  key={fx.id}
                  data-testid={`project-fixture-row-${fx.id}`}
                  onClick={() => {
                    setInspectedId(fx.id);
                    void selectFixture(fx.id);
                  }}
                  className={`rounded border p-2 cursor-pointer transition-colors flex flex-col gap-1.5 ${
                    isSelected
                      ? "border-ember bg-ink"
                      : "border-steel/60 bg-pitch hover:border-steel"
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-frost truncate">
                        {fx.name}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span
                          className={`px-1 py-0.2 rounded border font-mono text-[9px] ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span
                          className={`font-mono text-[10px] ${
                            patchedCount > 0 ? "text-ember" : "text-fog"
                          }`}
                        >
                          {patchedCount > 0
                            ? `${patchedCount}× patched`
                            : "Unused"}
                        </span>
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-fog shrink-0">
                      {fx.modes.length}m
                    </span>
                  </div>

                  <div
                    className="flex items-center gap-1 pt-1 border-t border-steel/40"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      title="Patch to Show"
                      onClick={() => void handleAddToProject(fx.id, true)}
                      className="h-7 flex-1 inline-flex items-center justify-center gap-1 px-1.5 rounded border border-steel bg-slate-dark text-[11px] text-mist hover:border-ember hover:text-frost"
                    >
                      <span>Patch</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title={
                        fx.origin === "user_local"
                          ? "Edit Fixture"
                          : "Clone & Edit"
                      }
                      onClick={() =>
                        void handleOpenEditOrTemplate(
                          fx.id,
                          fx.origin !== "user_local",
                        )
                      }
                      className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-slate-dark text-fog hover:border-ember hover:text-frost"
                    >
                      {fx.origin === "user_local" ? (
                        <Pencil className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      title="Export OFL JSON"
                      onClick={() => void handleExportProfileJson(fx.id)}
                      className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-slate-dark text-fog hover:border-ember hover:text-frost"
                    >
                      <Download className="w-3 h-3" />
                    </button>
                    {fx.origin === "user_local" && (
                      <button
                        type="button"
                        title="Delete Custom Fixture"
                        aria-label={`Delete ${fx.name}`}
                        onClick={() =>
                          setPendingDelete({
                            id: fx.id,
                            name: fx.name,
                            patchedCount,
                          })
                        }
                        className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-slate-dark text-fog hover:border-signal hover:text-signal"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        </section>

        <SplitHandle
          orientation="vertical"
          ariaLabel="Resize Project Fixtures sidebar"
          testId="fixtures-left-splitter"
          className="hidden lg:flex"
          onDragDelta={(deltaPx) =>
            updateFixturesLayout((prev) => ({
              ...prev,
              leftPx: Math.max(200, Math.min(480, prev.leftPx + deltaPx)),
            }))
          }
          onDoubleClick={() =>
            updateFixturesLayout((prev) => ({
              ...prev,
              leftPx: DEFAULT_FIXTURES_LAYOUT.leftPx,
            }))
          }
        />

        {/* CENTER COLUMN: Unified Fixture Database */}
        <section
          aria-label="Unified Fixture Database"
          data-testid="unified-fixture-db-column"
          className="flex-1 min-w-[260px] bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
        >
          <div className="p-2.5 border-b border-steel bg-ink flex flex-col gap-2">
            {/* Search Input */}
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-fog absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                data-testid="fixture-db-search-input"
                placeholder="Search offline OFL & QLC+ database (brand, model, category)…"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setResultLimit(60);
                }}
                className="h-8 w-full pl-8 pr-8 rounded border border-steel bg-pitch text-xs text-frost placeholder:text-fog focus:outline-none focus:border-ember"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 text-fog hover:text-frost"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Filter Bar */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "ofl", label: "OFL" },
                  { id: "qlcplus", label: "QLC+" },
                  { id: "project", label: "Project" },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  data-testid={`fixture-source-filter-${pill.id}`}
                  onClick={() => {
                    setSourceFilter(pill.id);
                    setResultLimit(60);
                  }}
                  className={`h-7 inline-flex items-center justify-center px-2.5 rounded border text-xs font-sans ${
                    sourceFilter === pill.id
                      ? "border-ember bg-ember text-frost font-medium"
                      : "border-steel bg-pitch text-fog hover:text-mist"
                  }`}
                >
                  {pill.label}
                </button>
              ))}

              <button
                type="button"
                data-testid="fixture-favorites-filter-btn"
                onClick={() => setFavoritesOnly((v) => !v)}
                className={`h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border text-xs font-sans ${
                  favoritesOnly
                    ? "border-ember bg-ember text-frost font-medium"
                    : "border-steel bg-pitch text-fog hover:text-mist"
                }`}
              >
                <Star className="w-3 h-3" />
                <span>My Rig ({favoriteFixtureIds.length})</span>
              </button>

              <select
                aria-label="Category Filter"
                data-testid="fixture-category-filter"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setResultLimit(60);
                }}
                className="h-7 px-2 rounded border border-steel bg-pitch text-xs text-mist"
              >
                <option value="all">All Categories</option>
                {(searchResult?.available_categories ?? []).map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                aria-label="Channel Count Filter"
                data-testid="fixture-channel-filter"
                value={channelRangeFilter}
                onChange={(e) => {
                  setChannelRangeFilter(e.target.value as ChannelRangeFilter);
                  setResultLimit(60);
                }}
                className="h-7 px-2 rounded border border-steel bg-pitch text-xs text-mist font-mono"
              >
                <option value="all">Any Ch</option>
                <option value="1-8">1–8 ch</option>
                <option value="9-24">9–24 ch</option>
                <option value="25-64">25–64 ch</option>
                <option value="65+">65+ ch</option>
              </select>
            </div>
          </div>

          {/* Search Results List */}
          <div className="flex-1 min-h-0 overflow-y-auto p-2">
            <div className="flex flex-col gap-1">
            {searchResult && searchResult.items.length === 0 ? (
              <div className="p-6 text-center flex flex-col items-center gap-2 text-xs text-fog">
                <Database className="w-6 h-6 text-steel" />
                <span>No fixtures matched your current filters.</span>
                <button
                  type="button"
                  onClick={() => void handleOpenNewCreator()}
                  className="h-7 inline-flex items-center justify-center gap-1 px-3 rounded bg-ember hover:bg-burnt text-xs text-frost"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Custom Fixture</span>
                </button>
              </div>
            ) : (
              (searchResult?.items ?? []).map((item) => {
                const isSelected = inspectedId === item.id;
                const isFav = favoriteFixtureIds.includes(item.id);
                const badge = formatFixtureSourceBadge(item.source);
                const chLabel =
                  item.min_channels === item.max_channels
                    ? `${item.min_channels}ch`
                    : `${item.min_channels}–${item.max_channels}ch`;
                return (
                  <div
                    key={item.id}
                    data-testid={`catalog-item-${item.id}`}
                    onClick={() => setInspectedId(item.id)}
                    className={`rounded border px-2.5 py-2 cursor-pointer flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? "border-ember bg-ink"
                        : "border-steel/50 bg-pitch hover:border-steel"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        aria-label={`Toggle favorite ${item.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavoriteFixture(item.id);
                        }}
                        className={`p-1 rounded hover:bg-slate-dark shrink-0 ${
                          isFav ? "text-ember" : "text-fog hover:text-mist"
                        }`}
                      >
                        <Star
                          className="w-3.5 h-3.5"
                          fill={isFav ? "currentColor" : "none"}
                        />
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-frost truncate">
                            {item.name}
                          </span>
                          {item.in_project &&
                            item.source !== "standard" &&
                            item.source !== "user_local" && (
                              <span className="px-1 rounded border border-pine/60 bg-pine/20 font-mono text-[9px] text-frost shrink-0">
                                IN PROJECT
                              </span>
                            )}
                        </div>
                        <div className="text-[11px] text-fog truncate">
                          {item.manufacturer}
                          {item.categories[0] ? ` · ${item.categories[0]}` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                      {item.pixel_count > 1 && (
                        <span className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist">
                          {item.pixel_count}px
                        </span>
                      )}
                      <span className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist">
                        {chLabel}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                  </div>
                );
              })
            )}

            {searchResult && searchResult.total > searchResult.items.length && (
              <button
                type="button"
                data-testid="fixture-db-load-more-btn"
                onClick={() => setResultLimit((l) => l + 60)}
                className="h-7 mt-1 inline-flex items-center justify-center rounded border border-steel bg-ink font-mono text-[11px] text-mist hover:border-ember"
              >
                Load More ({searchResult.items.length} of {searchResult.total})
              </button>
            )}
            </div>
          </div>

          <div className="px-3 py-1.5 border-t border-steel bg-ink flex items-center justify-between text-[11px] text-fog">
            <span>
              Drag & drop <code className="font-mono text-mist">.json</code>,{" "}
              <code className="font-mono text-mist">.qxf</code>, or{" "}
              <code className="font-mono text-mist">.gdtf</code> files anywhere
              to import offline.
            </span>
            <span className="font-mono text-[10px] text-fog shrink-0">
              {searchResult ? `${searchResult.total} matches` : ""}
            </span>
          </div>
        </section>

        <SplitHandle
          orientation="vertical"
          ariaLabel="Resize Fixture Details pane"
          testId="fixtures-right-splitter"
          className="hidden lg:flex"
          onDragDelta={(deltaPx) =>
            updateFixturesLayout((prev) => ({
              ...prev,
              rightPx: Math.max(280, Math.min(540, prev.rightPx - deltaPx)),
            }))
          }
          onDoubleClick={() =>
            updateFixturesLayout((prev) => ({
              ...prev,
              rightPx: DEFAULT_FIXTURES_LAYOUT.rightPx,
            }))
          }
        />

        {/* RIGHT COLUMN: Fixture Details & Import Settings */}
        <aside
          aria-label="Fixture Details"
          data-testid="fixture-details-column"
          style={{ width: `${fixturesLayout.rightPx}px` }}
          className="w-full lg:w-auto lg:shrink-0 bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
        >
          {inspectedDetail ? (
            <>
              <div className="p-3 border-b border-steel bg-ink flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-frost truncate">
                      {inspectedDetail.summary.name}
                    </h2>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 font-mono text-[10px] text-fog">
                      <span>{inspectedDetail.summary.categories.join(", ")}</span>
                      <span>·</span>
                      <span>
                        {inspectedDetail.summary.pixel_count > 1
                          ? `${inspectedDetail.summary.pixel_count} cells`
                          : "1 cell"}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Toggle Favorite"
                    onClick={() =>
                      inspectedId && toggleFavoriteFixture(inspectedId)
                    }
                    className={`h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-pitch ${
                      inspectedId && favoriteFixtureIds.includes(inspectedId)
                        ? "text-ember border-ember"
                        : "text-fog hover:text-mist"
                    }`}
                  >
                    <Star
                      className="w-3.5 h-3.5"
                      fill={
                        inspectedId && favoriteFixtureIds.includes(inspectedId)
                          ? "currentColor"
                          : "none"
                      }
                    />
                  </button>
                </div>

                {/* DMX Mode Comparison Tabs */}
                <div className="flex flex-wrap gap-1 pt-1">
                  {activeModes.map((m, idx) => (
                    <button
                      key={m.name}
                      type="button"
                      data-testid={`fixture-detail-mode-${idx}`}
                      onClick={() => setSelectedModeIdx(idx)}
                      className={`h-7 inline-flex items-center justify-center px-2 rounded border font-mono text-[11px] ${
                        idx === selectedModeIdx
                          ? "border-ember bg-ember text-frost"
                          : "border-steel bg-pitch text-fog hover:text-mist"
                      }`}
                    >
                      {m.short_name || `${m.channel_count}ch`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Channel List */}
              <div className="flex-1 min-h-0 overflow-y-auto p-2 bg-pitch">
                {activeMode && (
                  <div className="flex flex-col gap-1">
                    <div className="px-1 pb-1 flex items-center justify-between font-mono text-[10px] text-fog">
                      <span className="truncate">{activeMode.name}</span>
                      <span>
                        {activeMode.channel_count} ch ·{" "}
                        {activeMode.cells.length} cell
                        {activeMode.cells.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-ink border-b border-steel/70 font-mono text-[10px] text-fog">
                        <tr>
                          <th className="py-1 px-2">Ch</th>
                          <th className="py-1 px-2">Channel</th>
                          <th className="py-1 px-2">Trait</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-steel/40 text-[11px]">
                        {activeMode.channels.map((ch) => (
                          <tr key={ch.channel_number}>
                            <td className="py-1 px-2 font-mono text-ember">
                              {ch.channel_number}
                            </td>
                            <td className="py-1 px-2 text-mist truncate max-w-[125px]">
                              {ch.name}
                            </td>
                            <td className="py-1 px-2 font-mono text-[10px] text-fog">
                              {formatChannelRoleLabel(ch.role)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Import / Patch Presets & Primary Actions */}
              <div className="p-3 border-t border-steel bg-ink flex flex-col gap-2">
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 text-[10px] font-mono text-fog">
                    <span>ALIAS PREFIX</span>
                    <input
                      type="text"
                      data-testid="fixture-detail-alias-input"
                      value={aliasPrefix}
                      onChange={(e) => setAliasPrefix(e.target.value)}
                      placeholder="e.g. Wash"
                      className="h-7 px-2 rounded border border-steel bg-pitch text-xs text-frost font-sans"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] font-mono text-fog">
                    <span>DEFAULT GROUP</span>
                    <input
                      type="text"
                      data-testid="fixture-detail-group-input"
                      value={defaultGroupName}
                      onChange={(e) => setDefaultGroupName(e.target.value)}
                      placeholder="Optional group…"
                      className="h-7 px-2 rounded border border-steel bg-pitch text-xs text-frost font-sans"
                    />
                  </label>
                </div>

                <div className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    data-testid="fixture-detail-patch-btn"
                    onClick={() =>
                      inspectedId &&
                      void handleAddToProject(inspectedId, true)
                    }
                    className="h-8 w-full inline-flex items-center justify-center gap-1.5 px-3 rounded bg-ember hover:bg-burnt text-xs font-medium text-frost"
                  >
                    <span>
                      {isInspectedInProject || matchingProjectIdForInspected
                        ? "Patch to Show"
                        : "Add to Project & Patch"}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  <div className="grid grid-cols-2 gap-1.5">
                    {!isInspectedInProject && !matchingProjectIdForInspected ? (
                      <button
                        type="button"
                        data-testid="fixture-detail-add-only-btn"
                        onClick={() =>
                          inspectedId &&
                          void handleAddToProject(inspectedId, false)
                        }
                        className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-slate-dark text-xs text-mist hover:border-ember"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add to Project</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="fixture-detail-export-btn"
                        onClick={() =>
                          inspectedId &&
                          void handleExportProfileJson(inspectedId)
                        }
                        className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-slate-dark text-xs text-mist hover:border-ember"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export JSON</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid="fixture-detail-edit-template-btn"
                      onClick={() =>
                        inspectedId &&
                        void handleOpenEditOrTemplate(
                          inspectedId,
                          !inspectedId.startsWith("user/"),
                        )
                      }
                      className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-slate-dark text-xs text-mist hover:border-ember"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>
                        {inspectedId?.startsWith("user/")
                          ? "Edit Fixture"
                          : "Edit as Template"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="p-6 text-center text-xs text-fog my-auto">
              Select a fixture to inspect its DMX modes and channels.
            </div>
          )}
        </aside>
      </div>

      <ConfirmModal
        open={pendingDelete !== null}
        title="Delete Custom Fixture?"
        message={
          pendingDelete
            ? pendingDelete.patchedCount > 0
              ? `'${pendingDelete.name}' is currently patched ${pendingDelete.patchedCount} time(s) in this show. Deleting it will mark those instances as missing profiles until remapped.`
              : `Permanently delete custom fixture '${pendingDelete.name}' from your local library?`
            : ""
        }
        confirmLabel="Delete Fixture"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            const delId = pendingDelete.id;
            setPendingDelete(null);
            void deleteUserFixture(delId).then(() => {
              if (inspectedId === delId) {
                setInspectedId(fixtureSummaries[0]?.id ?? null);
              }
            });
          }
        }}
      />
    </div>
  );
}
