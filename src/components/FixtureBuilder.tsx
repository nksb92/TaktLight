import { ScrollArea } from "./ui";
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
} from "../lib/fixtureCatalogLogic";
import type { FixtureDetail } from "../lib/oflBuilder";
import { useTaktStore } from "../store/useTaktStore";
import { ConfirmModal } from "./ConfirmModal";
import { FixtureCreatorView } from "./FixtureCreatorView";
import { HelpLink } from "./HelpLink";
import { SplitHandle } from "./SplitHandle";

const FIXTURES_LAYOUT_KEY = "taktlight.fixturesLayout.v1";
const DEFAULT_FIXTURES_LAYOUT = { rightPx: 410 };
const FIXTURES_AI_OFL_PROMPT = `Convert the attached DMX fixture manual (PDF/photo/.ssl2/.qxf) into a valid Open Fixture Library (OFL) JSON file for TaktLight.
Requirements:
- Include "name", "categories", "availableChannels", "modes" (and "matrix" if multi-cell).
- Use accurate OFL capability types: Intensity, ColorIntensity (Red/Green/Blue/White/Amber/UV/Lime), ShutterStrobe, Pan, Tilt, PanFine, TiltFine, Zoom, Focus, Iris, WheelSlot, Prism, Frost, NoFunction.
- Keep channel counts exact for every DMX mode and ensure no duplicate channel names.
- Output ONLY valid JSON (or call TaktLight MCP's validate_fixture_profile / create_or_update_fixture tools directly).`;

function loadFixturesLayout(): { rightPx: number } {
  try {
    const raw =
      typeof window !== "undefined"
        ? window.localStorage.getItem(FIXTURES_LAYOUT_KEY)
        : null;
    if (!raw) return { ...DEFAULT_FIXTURES_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<{ rightPx: number }>;
    return {
      rightPx:
        typeof parsed.rightPx === "number" && Number.isFinite(parsed.rightPx)
          ? Math.max(300, Math.min(620, Math.round(parsed.rightPx)))
          : DEFAULT_FIXTURES_LAYOUT.rightPx,
    };
  } catch {
    return { ...DEFAULT_FIXTURES_LAYOUT };
  }
}

function saveFixturesLayout(layout: { rightPx: number }) {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(FIXTURES_LAYOUT_KEY, JSON.stringify(layout));
    }
  } catch {
    // ignore storage errors
  }
}

type CatalogFilterTab = "all" | "custom" | "standard" | "ofl" | "qlcplus";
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
  const aiPopoverRef = useRef<HTMLDivElement | null>(null);

  // Unified Database Search State
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilterTab, setActiveFilterTab] =
    useState<CatalogFilterTab>("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [channelRangeFilter, setChannelRangeFilter] =
    useState<ChannelRangeFilter>("all");
  const [resultLimit, setResultLimit] = useState(60);
  const [searchResult, setSearchResult] = useState<CatalogSearchResult | null>(
    null,
  );

  // Right Column Profile Inspector State
  const [inspectedId, setInspectedId] = useState<string | null>(
    selectedFixtureId ?? fixtureSummaries[0]?.id ?? null,
  );
  const [inspectedDetail, setInspectedDetail] = useState<FixtureDetail | null>(
    inspectedId ? (fixtureDetailsCache[inspectedId] ?? null) : null,
  );
  const [selectedModeIdx, setSelectedModeIdx] = useState(0);
  const [fixturesLayout, setFixturesLayout] = useState(loadFixturesLayout);
  const [aiPopoverOpen, setAiPopoverOpen] = useState(false);
  const [aiPromptCopied, setAiPromptCopied] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Confirmed Delete Modal (Custom profiles only)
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

  const updateFixturesLayout = (
    updater: (prev: { rightPx: number }) => { rightPx: number },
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

  useEffect(() => {
    if (selectedFixtureId) {
      setInspectedId(selectedFixtureId);
    }
  }, [selectedFixtureId]);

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

  const customFixtureCount = useMemo(
    () => fixtureSummaries.filter((s) => s.origin === "user_local").length,
    [fixtureSummaries],
  );

  // Execute unified search across Custom + Standard + Offline OFL + Offline QLC+
  useEffect(() => {
    let cancelled = false;
    const { min_channels, max_channels } =
      parseChannelRange(channelRangeFilter);
    void searchFixtureDatabase({
      query: searchQuery,
      source: activeFilterTab,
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
    activeFilterTab,
    categoryFilter,
    channelRangeFilter,
    favoriteFixtureIds,
    favoritesOnly,
    fixtureLibraryRevision,
    fixtureSummaries,
    resultLimit,
    searchFixtureDatabase,
    searchQuery,
  ]);

  useEffect(() => {
    if (!aiPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        aiPopoverRef.current &&
        !aiPopoverRef.current.contains(e.target as Node)
      ) {
        setAiPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAiPopoverOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [aiPopoverOpen]);

  // Load full Rust-expanded detail for inspected fixture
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
    });
    return () => {
      cancelled = true;
    };
  }, [getFixtureProfile, inspectedId]);

  const handleCopyAiOflPrompt = async () => {
    try {
      await navigator.clipboard.writeText(FIXTURES_AI_OFL_PROMPT);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
    setAiPromptCopied(true);
    window.setTimeout(() => setAiPromptCopied(false), 1800);
  };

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
  const isCustomProfile = Boolean(inspectedId?.startsWith("user/"));
  const inspectedSourceBadge = inspectedId
    ? formatFixtureSourceBadge(
        inspectedId.startsWith("standard/")
          ? "standard"
          : inspectedId.startsWith("user/")
            ? "user_local"
            : inspectedId.startsWith("qlcplus/")
              ? "qlcplus"
              : "ofl",
      )
    : null;

  return (
    <div
      data-testid="fixtures-workspace"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
      className={`flex flex-col gap-2 flex-1 min-h-0 ${
        dragActive ? "ring-2 ring-ember rounded-panel" : ""
      }`}
    >
      {/* Workspace Header Bar */}
      <div className="bg-slate-dark border border-steel rounded-panel px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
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
              {customFixtureCount} Custom
            </span>
          )}
          <HelpLink topic="fixtures" label="Fixtures Guide" />
        </div>

        <div className="flex items-center gap-2">
          <div ref={aiPopoverRef} className="relative">
            <button
              type="button"
              data-testid="fixtures-ai-popover-btn"
              aria-expanded={aiPopoverOpen}
              onClick={() => setAiPopoverOpen((v) => !v)}
              className={`h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded border text-xs transition-colors ${
                aiPopoverOpen
                  ? "border-ember bg-ember/20 text-frost"
                  : "border-steel bg-ink text-mist hover:border-ember"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-ember" />
              <span>AI Convert</span>
            </button>

            {aiPopoverOpen && (
              <div
                data-testid="fixtures-ai-popover"
                className="absolute right-0 top-full mt-1.5 z-40 w-80 rounded-panel border border-steel bg-slate-dark p-3 shadow-2xl flex flex-col gap-2.5 text-xs"
              >
                <p className="text-mist leading-relaxed">
                  Convert any PDF manual or{" "}
                  <code className="font-mono text-frost">.ssl2</code> /{" "}
                  <code className="font-mono text-frost">.qxf</code> file into a
                  TaktLight OFL JSON profile with an AI coding agent, then click{" "}
                  <strong className="text-frost">Import</strong>.
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="fixtures-copy-ai-prompt-btn"
                    onClick={() => void handleCopyAiOflPrompt()}
                    className="flex-1 h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-ember/80 bg-ink text-xs text-frost hover:bg-ember/25"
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
                    onClick={() => {
                      setAiPopoverOpen(false);
                      openSettingsModal("automation");
                    }}
                    className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-xs text-frost hover:border-ember"
                  >
                    <span>MCP / API</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}
          </div>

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
            <span>Import</span>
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
      </div>

      {/* 2-Column Resizable Master-Detail Library Browser */}
      <div className="flex flex-col lg:flex-row gap-2 lg:gap-0 flex-1 min-h-0 min-w-0">
        {/* LEFT COLUMN: Unified Fixture Database */}
        <section
          aria-label="Unified Fixture Database"
          data-testid="unified-fixture-db-column"
          className="flex-1 min-w-[300px] bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
        >
          <div className="p-2.5 border-b border-steel bg-ink flex flex-col gap-2 shrink-0">
            {/* Search Input */}
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-fog absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                data-testid="fixture-db-search-input"
                placeholder="Search fixtures…"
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

            {/* Filter Bar: Mutually Exclusive Tab Strip (All | Custom | Standard | OFL | QLC+ | Favorites) + Category + Channels */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "custom", label: "Custom" },
                  { id: "standard", label: "Standard" },
                  { id: "ofl", label: "OFL" },
                  { id: "qlcplus", label: "QLC+" },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  data-testid={`fixture-source-filter-${pill.id}`}
                  onClick={() => {
                    setActiveFilterTab(pill.id);
                    setResultLimit(60);
                  }}
                  className={`h-7 inline-flex items-center justify-center px-2.5 rounded border text-xs font-sans ${
                    activeFilterTab === pill.id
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
                aria-pressed={favoritesOnly}
                onClick={() => {
                  setFavoritesOnly((v) => !v);
                  setResultLimit(60);
                }}
                className={`h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border text-xs font-sans ${
                  favoritesOnly
                    ? "border-ember bg-ember/25 text-frost font-medium"
                    : "border-steel bg-pitch text-fog hover:text-mist"
                }`}
              >
                <Star
                  className="w-3 h-3"
                  fill={favoritesOnly ? "currentColor" : "none"}
                />
                <span>Fav ({favoriteFixtureIds.length})</span>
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

          {/* Search Results List (WebKitGTK-safe scroll container) */}
          <ScrollArea className="flex-1 min-h-0 p-2">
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
                  const patchedCount = patchedCountsByProfile.get(item.id) ?? 0;
                  const chLabel =
                    item.min_channels === item.max_channels
                      ? `${item.min_channels}ch`
                      : `${item.min_channels}–${item.max_channels}ch`;
                  return (
                    <div
                      key={item.id}
                      data-testid={`catalog-item-${item.id}`}
                      onClick={() => {
                        setInspectedId(item.id);
                        if (
                          item.source === "standard" ||
                          item.source === "user_local"
                        ) {
                          void selectFixture(item.id);
                        }
                      }}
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
                            {patchedCount > 0 && (
                              <span className="px-1 rounded border border-steel bg-ink font-mono text-[9px] text-ember shrink-0">
                                {patchedCount}× in show
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-fog truncate">
                            {item.manufacturer}
                            {item.categories[0]
                              ? ` · ${item.categories[0]}`
                              : ""}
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
          </ScrollArea>

          {searchResult && (
            <div className="px-3 py-1 border-t border-steel bg-ink flex items-center justify-end font-mono text-[10px] text-fog shrink-0">
              <span>{searchResult.total} matches</span>
            </div>
          )}
        </section>

        <SplitHandle
          orientation="vertical"
          ariaLabel="Resize Profile Inspector pane"
          testId="fixtures-right-splitter"
          className="hidden lg:flex"
          onDragDelta={(deltaPx) =>
            updateFixturesLayout((prev) => ({
              rightPx: Math.max(300, Math.min(620, prev.rightPx - deltaPx)),
            }))
          }
          onDoubleClick={() =>
            updateFixturesLayout(() => ({ ...DEFAULT_FIXTURES_LAYOUT }))
          }
        />

        {/* RIGHT COLUMN: Profile Inspector */}
        <aside
          aria-label="Profile Inspector"
          data-testid="fixture-details-column"
          style={{ width: `${fixturesLayout.rightPx}px` }}
          className="w-full lg:w-auto lg:shrink-0 bg-slate-dark border border-steel rounded-panel flex flex-col overflow-hidden"
        >
          {inspectedDetail ? (
            <>
              <div className="p-3 border-b border-steel bg-ink flex flex-col gap-1.5 shrink-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h2 className="text-sm font-semibold text-frost truncate">
                        {inspectedDetail.summary.name}
                      </h2>
                      {inspectedSourceBadge && (
                        <span
                          className={`px-1.5 py-0.5 rounded border font-mono text-[9px] shrink-0 ${inspectedSourceBadge.className}`}
                        >
                          {inspectedSourceBadge.label}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1 font-mono text-[10px] text-fog">
                      <span>{inspectedDetail.summary.categories.join(", ")}</span>
                      <span>·</span>
                      <span>
                        {inspectedDetail.summary.pixel_count > 1
                          ? `${inspectedDetail.summary.pixel_count} cells`
                          : "1 cell"}
                      </span>
                      {inspectedId &&
                        (patchedCountsByProfile.get(inspectedId) ?? 0) > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-ember">
                              {patchedCountsByProfile.get(inspectedId)}× patched
                            </span>
                          </>
                        )}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Toggle Favorite"
                    data-testid="fixture-detail-favorite-btn"
                    onClick={() =>
                      inspectedId && toggleFavoriteFixture(inspectedId)
                    }
                    className={`h-7 w-7 inline-flex items-center justify-center rounded border bg-pitch shrink-0 ${
                      inspectedId && favoriteFixtureIds.includes(inspectedId)
                        ? "text-ember border-ember"
                        : "border-steel text-fog hover:text-mist"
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

              {/* Expanded Channel / Trait Table */}
              <ScrollArea className="flex-1 min-h-0 p-2 bg-pitch">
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
                            <td className="py-1 px-2 text-mist truncate max-w-[160px]">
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
              </ScrollArea>

              {/* Profile Authoring, Patch Handoff & Export Actions */}
              <div className="p-3 border-t border-steel bg-ink flex flex-col gap-2 shrink-0">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    data-testid="fixture-detail-patch-handoff-btn"
                    onClick={() =>
                      inspectedId &&
                      handoffFixtureToPatch({
                        profileId: inspectedId,
                        modeName: activeMode?.name ?? null,
                      })
                    }
                    className="h-8 w-full inline-flex items-center justify-center gap-1.5 px-2.5 rounded bg-ember hover:bg-burnt text-xs font-medium text-frost"
                  >
                    <span>Patch in Show</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    data-testid="fixture-detail-edit-template-btn"
                    onClick={() =>
                      inspectedId &&
                      void handleOpenEditOrTemplate(
                        inspectedId,
                        !isCustomProfile,
                      )
                    }
                    className="h-8 w-full inline-flex items-center justify-center gap-1.5 px-2.5 rounded border border-steel bg-slate-dark hover:border-ember text-xs font-medium text-frost"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>
                      {isCustomProfile ? "Edit Fixture" : "Edit as Template"}
                    </span>
                  </button>
                </div>

                <div
                  className={
                    isCustomProfile
                      ? "grid grid-cols-2 gap-1.5"
                      : "flex flex-col"
                  }
                >
                  <button
                    type="button"
                    data-testid="fixture-detail-export-btn"
                    onClick={() =>
                      inspectedId && void handleExportProfileJson(inspectedId)
                    }
                    className="h-8 w-full inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-slate-dark text-xs text-mist hover:border-ember hover:text-frost"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export JSON</span>
                  </button>

                  {isCustomProfile && (
                    <button
                      type="button"
                      data-testid="fixture-detail-delete-btn"
                      aria-label={`Delete ${inspectedDetail.summary.name}`}
                      onClick={() =>
                        inspectedId &&
                        setPendingDelete({
                          id: inspectedId,
                          name: inspectedDetail.summary.name,
                          patchedCount:
                            patchedCountsByProfile.get(inspectedId) ?? 0,
                        })
                      }
                      className="h-8 w-full inline-flex items-center justify-center gap-1 px-2 rounded border border-signal/70 bg-signal/15 text-xs text-frost hover:bg-signal/30"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-signal" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="p-6 text-center text-xs text-fog my-auto">
              Select a fixture.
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
