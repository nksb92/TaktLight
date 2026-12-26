import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Code2,
  Download,
  FilePlus2,
  FolderUp,
  Layers,
  Plus,
  Save,
  Search,
  ShieldAlert,
  Sliders,
  Table2,
  Trash2,
} from "lucide-react";
import {
  buildOflFixtureJson,
  ChannelRole,
  createDefaultBuilderDraft,
  FixtureBuilderDraft,
  FixtureValidationResult,
  orderOflChannelKeys,
  parseOflJsonToDraft,
  resolveDraftColorNames,
  RGB_CHANNEL_ORDERS,
  RgbChannelOrder,
  sanitizeSlug,
  WhiteChannelMode,
  WhiteChannelPosition,
} from "../lib/oflBuilder";
import { useTaktStore } from "../store/useTaktStore";
import { ConfirmModal } from "./ConfirmModal";
import { HelpLink } from "./HelpLink";

const CATEGORIES = [
  "Pixel Bar",
  "Color Changer",
  "Moving Head",
  "LED Tube",
  "Strobe",
  "Dimmer",
];

type BuilderTab = "basics" | "channels" | "modes" | "raw";

function describeRole(role: ChannelRole): string {
  switch (role.kind) {
    case "intensity":
      return "Intensity";
    case "color_intensity":
      return `Color: ${role.color}`;
    case "shutter_strobe":
      return `ShutterStrobe (${role.capabilities.length} ranges)`;
    case "wheel_slot":
      return `WheelSlot (${role.slots.length} slots)`;
    case "pan":
      return "Pan";
    case "tilt":
      return "Tilt";
    case "zoom":
      return "Zoom";
    case "focus":
      return "Focus";
    case "iris":
      return "Iris";
    case "frost":
      return "Frost";
    case "gobo_wheel":
      return `GoboWheel (${role.slots.length} slots)`;
    case "gobo_rotation":
      return `GoboRotation (${role.ranges.length} ranges)`;
    case "prism":
      return `Prism (${role.ranges.length} ranges)`;
    case "prism_rotation":
      return `PrismRotation (${role.ranges.length} ranges)`;
    case "fine_alias":
      return `16 Bit Fine (${role.parent_channel_name})`;
    case "unmapped":
      return `Unmapped (${role.capability_type})`;
  }
}

export function FixtureBuilder() {
  const fixtureSummaries = useTaktStore((s) => s.fixtureSummaries);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const selectedFixtureId = useTaktStore((s) => s.selectedFixtureId);
  const patchedFixtures = useTaktStore((s) => s.showState.patch);
  const [pendingDeleteFixture, setPendingDeleteFixture] = useState<{
    id: string;
    name: string;
    patchedCount: number;
  } | null>(null);

  const loadFixtures = useTaktStore((s) => s.loadFixtures);
  const selectFixture = useTaktStore((s) => s.selectFixture);
  const validateFixtureJson = useTaktStore((s) => s.validateFixtureJson);
  const saveUserFixture = useTaktStore((s) => s.saveUserFixture);
  const deleteUserFixture = useTaktStore((s) => s.deleteUserFixture);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fixtureNameInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<BuilderTab>("basics");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [editingSource, setEditingSource] = useState<
    | { kind: "new" }
    | { kind: "user"; id: string; name: string }
    | { kind: "standard"; id: string; name: string }
  >(() => {
    const initial = selectedFixtureId
      ? fixtureSummaries.find((f) => f.id === selectedFixtureId)
      : null;
    if (initial) {
      return initial.origin === "user_local"
        ? { kind: "user", id: initial.id, name: initial.name }
        : { kind: "standard", id: initial.id, name: initial.name };
    }
    return { kind: "new" };
  });

  const initialRaw =
    selectedFixtureId && fixtureDetailsCache[selectedFixtureId]
      ? fixtureDetailsCache[selectedFixtureId].raw_json
      : buildOflFixtureJson(createDefaultBuilderDraft());

  const [draft, setDraft] = useState<FixtureBuilderDraft>(
    () => parseOflJsonToDraft(initialRaw) ?? createDefaultBuilderDraft(),
  );
  const [rawJson, setRawJson] = useState<string>(initialRaw);
  const [validation, setValidation] = useState<FixtureValidationResult | null>(
    null,
  );
  const [selectedModeIdx, setSelectedModeIdx] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [saveSlug, setSaveSlug] = useState<string>(() => {
    const parsed = parseOflJsonToDraft(initialRaw);
    return sanitizeSlug(parsed?.name ?? "studio_rgbw_pixel_bar") || "custom_fixture";
  });

  // Sync draft when initial selected fixture detail finishes loading
  const syncedInitialIdRef = useRef<string | null>(
    selectedFixtureId && fixtureDetailsCache[selectedFixtureId]
      ? selectedFixtureId
      : null,
  );

  useEffect(() => {
    void loadFixtures();
  }, [loadFixtures]);

  useEffect(() => {
    if (!selectedFixtureId) return;
    if (editingSource.kind === "new") return;
    if (syncedInitialIdRef.current === selectedFixtureId) return;
    const detail = fixtureDetailsCache[selectedFixtureId];
    if (!detail) {
      void selectFixture(selectedFixtureId);
      return;
    }
    syncedInitialIdRef.current = selectedFixtureId;
    setRawJson(detail.raw_json);
    const parsedDraft = parseOflJsonToDraft(detail.raw_json);
    if (parsedDraft) {
      setDraft(parsedDraft);
    }
    setEditingSource(
      detail.summary.origin === "user_local"
        ? { kind: "user", id: detail.summary.id, name: detail.summary.name }
        : { kind: "standard", id: detail.summary.id, name: detail.summary.name },
    );
    setSaveSlug(sanitizeSlug(detail.summary.name) || "custom_fixture");
  }, [editingSource.kind, fixtureDetailsCache, selectFixture, selectedFixtureId]);

  useEffect(() => {
    let cancelled = false;
    void validateFixtureJson(rawJson).then((res) => {
      if (!cancelled) {
        setValidation(res);
        setSelectedModeIdx((prev) =>
          prev < res.expanded_modes.length ? prev : 0,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [rawJson, validateFixtureJson]);

  const updateDraft = (updater: (prev: FixtureBuilderDraft) => FixtureBuilderDraft) => {
    setDraft((prev) => {
      const next = updater(prev);
      const generatedJson = buildOflFixtureJson(next);
      setRawJson((prevRaw) => {
        try {
          const prevParsed = JSON.parse(prevRaw) as {
            matrix?: { pixelGroups?: Record<string, unknown> };
            modes?: { name: string; shortName?: string; channels: unknown[] }[];
          };
          if (Array.isArray(prevParsed.modes) && prevParsed.modes.length === 0) {
            const genParsed = JSON.parse(generatedJson) as { modes?: unknown[] };
            genParsed.modes = [];
            return JSON.stringify(genParsed, null, 2);
          }
          const genParsed = JSON.parse(generatedJson) as {
            availableChannels?: Record<string, unknown>;
            templateChannels?: Record<string, unknown>;
            matrix?: { pixelGroups?: Record<string, unknown> };
            modes?: { name: string; shortName?: string; channels: unknown[] }[];
          };
          if (genParsed.matrix && prevParsed.matrix?.pixelGroups) {
            genParsed.matrix.pixelGroups = {
              ...prevParsed.matrix.pixelGroups,
              ...(genParsed.matrix.pixelGroups ?? {}),
            };
          }
          const hasSegmentedMode0 =
            Array.isArray(prevParsed.modes) &&
            prevParsed.modes.length > 0 &&
            Array.isArray(prevParsed.modes[0].channels) &&
            prevParsed.modes[0].channels.some(
              (c) =>
                c &&
                typeof c === "object" &&
                (c as { insert?: string }).insert === "matrixChannels" &&
                Array.isArray((c as { repeatFor?: unknown }).repeatFor),
            );
          if (
            Array.isArray(prevParsed.modes) &&
            (prevParsed.modes.length > 1 || hasSegmentedMode0)
          ) {
            const availSet = new Set(Object.keys(genParsed.availableChannels ?? {}));
            const orderedTmpls = orderOflChannelKeys(
              Object.keys(genParsed.templateChannels ?? {}),
              genParsed.templateChannels,
              resolveDraftColorNames(next),
            );
            const fallbackCh = Object.keys(genParsed.availableChannels ?? {})[0];
            const sanitizedModes = prevParsed.modes.map((m) => {
              const rawChs = Array.isArray(m.channels) ? m.channels : [];
              const validChs: unknown[] = [];
              for (const entry of rawChs) {
                if (typeof entry === "string") {
                  if (availSet.has(entry)) validChs.push(entry);
                } else if (
                  entry &&
                  typeof entry === "object" &&
                  (entry as { insert?: string }).insert === "matrixChannels" &&
                  genParsed.matrix
                ) {
                  const mc = entry as {
                    insert: string;
                    repeatFor?: unknown;
                    channelOrder?: unknown;
                    templateChannels?: unknown[];
                  };
                  if (orderedTmpls.length > 0) {
                    validChs.push({
                      ...mc,
                      channelOrder: next.channelOrder,
                      templateChannels: orderedTmpls,
                    });
                  }
                }
              }
              if (validChs.length === 0 && fallbackCh) {
                validChs.push(fallbackCh);
              }
              return { ...m, channels: validChs };
            });
            genParsed.modes = sanitizedModes;
            return JSON.stringify(genParsed, null, 2);
          }
        } catch {
          // Fall back to freshly generated JSON if previous JSON was malformed
        }
        return generatedJson;
      });
      setSaveSlug(sanitizeSlug(next.name) || "custom_fixture");
      setStatusMessage(null);
      return next;
    });
  };

  const handleSelectFixture = async (id: string) => {
    const detail = await selectFixture(id);
    if (detail) {
      syncedInitialIdRef.current = id;
      setRawJson(detail.raw_json);
      const parsedDraft = parseOflJsonToDraft(detail.raw_json);
      if (parsedDraft) {
        setDraft(parsedDraft);
        if (activeTab === "raw") setActiveTab("basics");
      } else {
        setActiveTab("raw");
      }
      setEditingSource(
        detail.summary.origin === "user_local"
          ? { kind: "user", id: detail.summary.id, name: detail.summary.name }
          : { kind: "standard", id: detail.summary.id, name: detail.summary.name },
      );
      setSelectedModeIdx(0);
      setSaveSlug(sanitizeSlug(detail.summary.name) || "custom_fixture");
      setStatusMessage(null);
    }
  };

  const handleNewDraft = () => {
    const fresh = createDefaultBuilderDraft();
    setDraft(fresh);
    setRawJson(buildOflFixtureJson(fresh));
    setEditingSource({ kind: "new" });
    setSaveSlug(sanitizeSlug(fresh.name) || "custom_fixture");
    setSelectedModeIdx(0);
    setActiveTab("basics");
    setStatusMessage(null);
    requestAnimationFrame(() => {
      fixtureNameInputRef.current?.focus();
      fixtureNameInputRef.current?.select();
    });
  };

  const handleDiscardNewDraft = () => {
    const fallbackId = selectedFixtureId ?? fixtureSummaries[0]?.id ?? null;
    if (fallbackId) {
      void handleSelectFixture(fallbackId);
    }
  };

  const handleAddMode = () => {
    try {
      const parsed = JSON.parse(rawJson) as {
        availableChannels?: Record<string, unknown>;
        templateChannels?: Record<string, unknown>;
        matrix?: unknown;
        modes?: { name: string; shortName?: string; channels: unknown[] }[];
      };
      const modes = Array.isArray(parsed.modes) ? [...parsed.modes] : [];
      const draftParsed = JSON.parse(buildOflFixtureJson(draft)) as {
        modes?: { name: string; shortName?: string; channels: unknown[] }[];
      };
      const templateMode = draftParsed.modes?.[0];
      if (modes.length === 0 && templateMode) {
        modes.push(templateMode);
        parsed.modes = modes;
        setRawJson(JSON.stringify(parsed, null, 2));
        setSelectedModeIdx(0);
        setStatusMessage(`Added ${templateMode.name}`);
        return;
      }
      const preferredColors = resolveDraftColorNames(draft);
      const availKeys = orderOflChannelKeys(
        Object.keys(parsed.availableChannels ?? {}),
        parsed.availableChannels,
        preferredColors,
      );
      const tmplKeys = orderOflChannelKeys(
        Object.keys(parsed.templateChannels ?? {}),
        parsed.templateChannels,
        preferredColors,
      );
      const nextIndex = modes.length + 1;
      const defaultChannels: unknown[] = [...availKeys];
      if (parsed.matrix && tmplKeys.length > 0) {
        defaultChannels.push({
          insert: "matrixChannels",
          repeatFor: "eachPixelABC",
          channelOrder: draft.channelOrder,
          templateChannels: tmplKeys,
        });
      }
      modes.push({
        name: `Mode ${nextIndex}`,
        shortName: `M${nextIndex}`,
        channels: defaultChannels,
      });
      parsed.modes = modes;
      setRawJson(JSON.stringify(parsed, null, 2));
      setSelectedModeIdx(modes.length - 1);
      setStatusMessage(`Added Mode ${nextIndex}`);
    } catch {
      setStatusMessage("Cannot add mode: fix JSON syntax first");
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawJson(text);
    const parsedDraft = parseOflJsonToDraft(text);
    if (parsedDraft) {
      setDraft(parsedDraft);
      setActiveTab("basics");
    } else {
      setActiveTab("raw");
    }
    const slug = sanitizeSlug(file.name.replace(/\.json$/i, "")) || "imported_fixture";
    setSaveSlug(slug);
    const res = await saveUserFixture(slug, text);
    if (res.ok) {
      setEditingSource({
        kind: "user",
        id: res.detail.summary.id,
        name: res.detail.summary.name,
      });
      setStatusMessage(`Imported ${res.detail.summary.name} into local library`);
    } else {
      setStatusMessage("Imported file failed OFL schema validation");
    }
    e.target.value = "";
  };

  const handleSave = async () => {
    let slug = saveSlug;
    try {
      const parsed = JSON.parse(rawJson) as { name?: string };
      if (parsed.name && activeTab !== "raw") {
        slug = sanitizeSlug(parsed.name) || slug;
      } else if (parsed.name && !slug) {
        slug = sanitizeSlug(parsed.name) || "custom_fixture";
      }
    } catch {
      // Let backend / validator report invalid JSON
    }
    const res = await saveUserFixture(slug, rawJson);
    if (res.ok) {
      setEditingSource({
        kind: "user",
        id: res.detail.summary.id,
        name: res.detail.summary.name,
      });
      setStatusMessage(`Saved ${res.detail.summary.id}`);
    } else {
      setStatusMessage("Save rejected: fix schema validation issues");
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([rawJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${saveSlug || "fixture"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const parsedRawOfl = useMemo(() => {
    try {
      return JSON.parse(rawJson) as {
        availableChannels?: Record<string, unknown>;
        templateChannels?: Record<string, unknown>;
        modes?: { name: string; shortName?: string; channels: unknown[] }[];
      };
    } catch {
      return null;
    }
  }, [rawJson]);

  const availableChannelNames = Object.keys(parsedRawOfl?.availableChannels ?? {});
  const selectedRawMode = parsedRawOfl?.modes?.[selectedModeIdx] ?? null;

  const updateSelectedMode = (
    updater: (mode: { name: string; shortName?: string; channels: unknown[] }) => {
      name: string;
      shortName?: string;
      channels: unknown[];
    },
  ) => {
    try {
      const parsed = JSON.parse(rawJson) as {
        modes?: { name: string; shortName?: string; channels: unknown[] }[];
      };
      if (!Array.isArray(parsed.modes) || !parsed.modes[selectedModeIdx]) return;
      parsed.modes[selectedModeIdx] = updater({ ...parsed.modes[selectedModeIdx] });
      setRawJson(JSON.stringify(parsed, null, 2));
      setStatusMessage(null);
    } catch {
      // Ignore if raw JSON is currently invalid
    }
  };

  const handleSetModeSegments = (segCount: number) => {
    try {
      const parsed = JSON.parse(rawJson) as {
        matrix?: {
          pixelCount?: number[];
          pixelGroups?: Record<string, unknown>;
        };
        templateChannels?: Record<string, unknown>;
        modes?: { name: string; shortName?: string; channels: unknown[] }[];
      };
      if (!parsed.matrix || !Array.isArray(parsed.modes) || !parsed.modes[selectedModeIdx]) {
        return;
      }
      const tmplKeys = orderOflChannelKeys(
        Object.keys(parsed.templateChannels ?? {}),
        parsed.templateChannels,
        resolveDraftColorNames(draft),
      );
      if (tmplKeys.length === 0) return;

      const pc = Array.isArray(parsed.matrix.pixelCount) ? parsed.matrix.pixelCount : [1, 1, 1];
      const nx = Math.max(1, Number(pc[0]) || 1);
      const ny = Math.max(1, Number(pc[1]) || 1);
      const nz = Math.max(1, Number(pc[2]) || 1);
      const totalPx = nx * ny * nz;

      const activeAxes = (nx > 1 ? 1 : 0) + (ny > 1 ? 1 : 0) + (nz > 1 ? 1 : 0);
      const allKeys: string[] = [];
      let linearIdx = 1;
      for (let z = 0; z < nz; z += 1) {
        for (let y = 0; y < ny; y += 1) {
          for (let x = 0; x < nx; x += 1) {
            if (activeAxes <= 1) allKeys.push(`${linearIdx}`);
            else if (nz === 1) allKeys.push(`${x + 1}-${y + 1}`);
            else allKeys.push(`${x + 1}-${y + 1}-${z + 1}`);
            linearIdx += 1;
          }
        }
      }

      let repeatFor: string | string[] = "eachPixelABC";
      if (segCount < totalPx && segCount >= 1) {
        const groups: Record<string, unknown> = {
          ...(parsed.matrix.pixelGroups ?? { All: "all" }),
        };
        const segKeys: string[] = [];
        const perSeg = Math.max(1, Math.floor(totalPx / segCount));
        for (let s = 0; s < segCount; s += 1) {
          const start = s * perSeg;
          const end = s === segCount - 1 ? totalPx : (s + 1) * perSeg;
          const gName = `Seg${segCount}_${s + 1}`;
          groups[gName] = allKeys.slice(start, end);
          segKeys.push(gName);
        }
        parsed.matrix.pixelGroups = groups;
        repeatFor = segKeys;
      }

      const mode = { ...parsed.modes[selectedModeIdx] };
      const existingIdx = mode.channels.findIndex(
        (c) =>
          c &&
          typeof c === "object" &&
          (c as { insert?: string }).insert === "matrixChannels",
      );
      const existingEntry =
        existingIdx >= 0
          ? (mode.channels[existingIdx] as { templateChannels?: unknown[] })
          : null;
      const existingTmpls = Array.isArray(existingEntry?.templateChannels)
        ? existingEntry.templateChannels.filter(
            (t): t is string =>
              typeof t === "string" && tmplKeys.includes(t),
          )
        : [];
      const nextInsert = {
        insert: "matrixChannels",
        repeatFor,
        channelOrder: draft.channelOrder,
        templateChannels: existingTmpls.length > 0 ? existingTmpls : tmplKeys,
      };
      if (existingIdx >= 0) {
        mode.channels = mode.channels.map((c, i) => (i === existingIdx ? nextInsert : c));
      } else {
        mode.channels = [...mode.channels, nextInsert];
      }
      parsed.modes[selectedModeIdx] = mode;
      setRawJson(JSON.stringify(parsed, null, 2));
      setStatusMessage(null);
    } catch {
      // Ignore invalid JSON
    }
  };

  const handleDeleteSelectedMode = () => {
    try {
      const parsed = JSON.parse(rawJson) as {
        modes?: { name: string; shortName?: string; channels: unknown[] }[];
      };
      if (!Array.isArray(parsed.modes) || parsed.modes.length === 0) return;
      parsed.modes.splice(selectedModeIdx, 1);
      setRawJson(JSON.stringify(parsed, null, 2));
      setSelectedModeIdx((prev) => Math.max(0, Math.min(prev, parsed.modes!.length - 1)));
      setStatusMessage("Removed mode");
    } catch {
      // Ignore
    }
  };

  const activeMode = validation?.expanded_modes[selectedModeIdx] ?? null;

  const filteredSummaries = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    if (!q) return fixtureSummaries;
    return fixtureSummaries.filter(
      (f) => f.name.toLowerCase().includes(q) || f.id.toLowerCase().includes(q),
    );
  }, [fixtureSummaries, libraryQuery]);

  const modeCount = validation?.expanded_modes.length ?? 0;

  return (
    <div className="flex-1 min-h-0 h-full flex gap-3 overflow-hidden">
      {/* Left Pane: Compact Searchable Fixture Library */}
      <aside className="w-72 shrink-0 bg-slate border-[1.5px] border-steel rounded-panel flex flex-col overflow-hidden">
        <div className="p-3 border-b border-steel/70 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-sans text-sm font-semibold text-frost">
              Fixture Library
            </h2>
            <div className="flex items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                aria-label="Import OFL JSON File"
                onChange={(e) => {
                  void handleImportFile(e);
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Import OFL JSON"
                className="flex items-center gap-1 px-2 py-1 rounded bg-ink border border-steel hover:border-ember text-mist font-mono text-[10px] transition-colors"
              >
                <FolderUp className="w-3 h-3 text-ember" />
                <span>Import</span>
              </button>
              <button
                type="button"
                aria-label="New Builder Draft"
                onClick={handleNewDraft}
                title="Create a new custom fixture"
                className="flex items-center gap-1 px-2 py-1 rounded bg-ember hover:bg-burnt text-frost font-mono text-[10px] font-semibold transition-colors"
              >
                <FilePlus2 className="w-3 h-3" />
                <span>New</span>
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fog absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={libraryQuery}
              onChange={(e) => setLibraryQuery(e.target.value)}
              placeholder="Filter fixtures..."
              className="w-full bg-pitch border border-steel rounded pl-7 pr-2 py-1 text-xs text-mist placeholder:text-fog focus:outline-none focus:border-ember"
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1.5">
          {editingSource.kind === "new" && (
            <div
              data-testid="fixture-library-new-draft-card"
              className="rounded-md border border-ember bg-ember/15 px-2.5 py-2"
            >
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[9px] uppercase px-1.5 py-0.2 rounded bg-ember text-frost font-semibold">
                  NEW
                </span>
                <span className="font-sans text-xs font-semibold text-frost truncate">
                  {draft.name || "Untitled Fixture"}
                </span>
              </div>
              <div className="font-mono text-[10px] text-ember/90 mt-1">
                Unsaved draft · click Save to add
              </div>
            </div>
          )}

          {filteredSummaries.length === 0 ? (
            <div className="rounded-md border border-dashed border-steel/70 bg-pitch/60 p-4 text-center">
              <div className="font-sans text-xs font-medium text-mist">
                No fixtures found
              </div>
              <div className="font-sans text-[11px] text-fog mt-1">
                Click New or Import an OFL JSON file.
              </div>
            </div>
          ) : (
            filteredSummaries.map((item) => {
              const isSelected =
                editingSource.kind !== "new" && item.id === selectedFixtureId;
              return (
                <div
                  key={item.id}
                  className={`rounded-md border px-2.5 py-2 transition-colors bg-pitch ${
                    isSelected
                      ? "border-ember bg-ember/10"
                      : "border-steel/60 hover:border-fog"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void handleSelectFixture(item.id);
                      }}
                      className="text-left flex-1 min-w-0"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`font-mono text-[9px] uppercase px-1 py-0.2 rounded border ${
                            item.origin === "standard"
                              ? "bg-pine/20 border-pine/70 text-mist"
                              : "bg-cobalt/20 border-cobalt/70 text-mist"
                          }`}
                        >
                          {item.origin === "standard" ? "STD" : "USER"}
                        </span>
                        <span className="font-sans text-xs font-semibold text-frost truncate">
                          {item.name}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-fog mt-1 flex items-center gap-2">
                        <span>
                          {item.pixel_count > 1 ? `${item.pixel_count} px` : "1 cell"}
                        </span>
                        <span>·</span>
                        <span>
                          {item.modes.length}{" "}
                          {item.modes.length === 1 ? "mode" : "modes"}
                        </span>
                      </div>
                    </button>

                    {item.origin === "user_local" && (
                      <button
                        type="button"
                        aria-label={`Delete ${item.name}`}
                        onClick={() => {
                          const patchedCount = patchedFixtures.filter(
                            (fx) => fx.profile === item.id,
                          ).length;
                          setPendingDeleteFixture({
                            id: item.id,
                            name: item.name,
                            patchedCount,
                          });
                        }}
                        className="p-1 text-fog hover:text-signal transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Main Pane: Sticky Header + 4-Step Tabbed Workflow */}
      <section className="flex-1 min-w-0 bg-slate border-[1.5px] border-steel rounded-panel flex flex-col overflow-hidden">
        {/* Sticky Top Header */}
        <header
          className={`shrink-0 px-4 py-2.5 border-b bg-slate-dark/80 flex flex-wrap items-center justify-between gap-2 ${
            editingSource.kind === "new" ? "border-ember/70" : "border-steel"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="font-sans text-base font-semibold text-frost truncate max-w-[260px]">
              {draft.name || "Untitled Fixture"}
            </h1>
            <HelpLink topic="fixtures" label="OFL Guide" />
            <span
              data-testid="fixture-builder-context-banner"
              className={`font-mono text-[10px] px-2 py-0.5 rounded border shrink-0 ${
                editingSource.kind === "new"
                  ? "bg-ember/20 border-ember text-frost font-semibold"
                  : editingSource.kind === "user"
                    ? "bg-cobalt/15 border-cobalt/60 text-mist"
                    : "bg-pitch border-steel text-fog"
              }`}
            >
              {editingSource.kind === "new"
                ? "New Fixture (Unsaved)"
                : editingSource.kind === "user"
                  ? "Editing User Profile"
                  : "Standard Profile · Saves as User Copy"}
            </span>

            {validation?.valid ? (
              <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-pine/20 border border-pine/70 text-mist font-mono text-[10px] shrink-0">
                <CheckCircle2 className="w-3 h-3 text-pine" />
                <span>Valid OFL Schema</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab("raw")}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-signal/20 border border-signal text-frost font-mono text-[10px] font-semibold shrink-0"
              >
                <ShieldAlert className="w-3 h-3 text-signal" />
                <span>SCHEMA INVALID</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {statusMessage && (
              <span className="font-mono text-[11px] text-amber-300">
                {statusMessage}
              </span>
            )}
            {editingSource.kind === "new" && fixtureSummaries.length > 0 && (
              <button
                type="button"
                onClick={handleDiscardNewDraft}
                className="px-2.5 py-1.5 rounded-md bg-ink border border-steel hover:border-fog text-fog hover:text-mist font-mono text-xs transition-colors"
              >
                Discard
              </button>
            )}
            <button
              type="button"
              onClick={handleExportJson}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-ink border border-steel hover:border-fog text-mist font-mono text-xs transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              aria-label="Save to User Library"
              onClick={() => {
                void handleSave();
              }}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {editingSource.kind === "new"
                  ? "Create & Save Fixture"
                  : editingSource.kind === "standard"
                    ? "Save as User Copy"
                    : "Save Changes"}
              </span>
            </button>
          </div>
        </header>

        {/* Workflow Step Tabs */}
        <nav
          aria-label="Fixture Builder Steps"
          className="shrink-0 px-4 py-1.5 border-b border-steel/70 bg-pitch/60 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-1 font-mono text-xs">
            <button
              type="button"
              data-testid="fixture-tab-basics"
              aria-pressed={activeTab === "basics"}
              onClick={() => setActiveTab("basics")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors ${
                activeTab === "basics"
                  ? "bg-ember/20 border border-ember text-frost font-semibold"
                  : "text-fog hover:text-mist border border-transparent"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>1. Basics &amp; Pixels</span>
            </button>
            <button
              type="button"
              data-testid="fixture-tab-channels"
              aria-pressed={activeTab === "channels"}
              onClick={() => setActiveTab("channels")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors ${
                activeTab === "channels"
                  ? "bg-ember/20 border border-ember text-frost font-semibold"
                  : "text-fog hover:text-mist border border-transparent"
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>2. Channels</span>
            </button>
            <button
              type="button"
              data-testid="fixture-tab-modes"
              aria-pressed={activeTab === "modes"}
              onClick={() => setActiveTab("modes")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors ${
                activeTab === "modes"
                  ? "bg-ember/20 border border-ember text-frost font-semibold"
                  : "text-fog hover:text-mist border border-transparent"
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>3. DMX Modes ({modeCount})</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="fixture-tab-raw"
            aria-pressed={activeTab === "raw"}
            onClick={() => setActiveTab("raw")}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-mono text-xs transition-colors ${
              activeTab === "raw"
                ? "bg-cobalt/25 border border-cobalt text-frost font-semibold"
                : "text-fog hover:text-mist border border-steel/60 bg-ink"
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Raw JSON Editor</span>
          </button>
        </nav>

        {/* Schema Validation Errors Banner (if invalid) */}
        {validation && !validation.valid && (
          <div className="shrink-0 mx-4 mt-3 flex flex-col gap-1 max-h-28 overflow-y-auto">
            {validation.issues.map((issue, idx) => (
              <div
                key={idx}
                className="bg-pitch border border-signal rounded px-3 py-1.5 font-mono text-[11px] flex items-center justify-between gap-2"
              >
                <span className="text-frost font-semibold">
                  {issue.instance_path || "/"}
                </span>
                <span className="text-fog truncate">{issue.message}</span>
              </div>
            ))}
          </div>
        )}

        {/* Active Step Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4">
          {/* TAB 1: BASICS & PIXELS */}
          {activeTab === "basics" && (
            <div className="max-w-3xl flex flex-col gap-4">
              <div className="bg-pitch border border-steel rounded-lg p-4 flex flex-col gap-3">
                <h3 className="font-mono text-xs uppercase tracking-wider text-fog">
                  Identity
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="font-mono text-[10px] uppercase text-fog">
                      Fixture Name
                    </span>
                    <input
                      ref={fixtureNameInputRef}
                      type="text"
                      value={draft.name}
                      onChange={(e) =>
                        updateDraft((d) => ({
                          ...d,
                          name: e.target.value,
                          shortName: e.target.value,
                        }))
                      }
                      className="bg-ink border border-steel rounded px-3 py-2 text-sm text-frost focus:outline-none focus:border-ember"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-mono text-[10px] uppercase text-fog">
                      Category
                    </span>
                    <select
                      value={draft.category}
                      onChange={(e) =>
                        updateDraft((d) => ({ ...d, category: e.target.value }))
                      }
                      className="bg-ink border border-steel rounded px-3 py-2 text-sm text-frost focus:outline-none focus:border-ember"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              <div className="bg-pitch border border-steel rounded-lg p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-mono text-xs uppercase tracking-wider text-fog">
                      Pixel Layout
                    </h3>
                    <p className="text-xs text-fog/80 mt-0.5">
                      Enable Multi-Cell for LED bars, tubes, or pixel matrices.
                    </p>
                  </div>
                  <label className="flex items-center gap-2 font-mono text-xs text-frost cursor-pointer bg-ink border border-steel rounded px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={draft.isMatrix}
                      disabled={draft.colorMode === "wheel"}
                      onChange={(e) =>
                        updateDraft((d) => ({ ...d, isMatrix: e.target.checked }))
                      }
                      className="accent-ember"
                    />
                    <span>Multi Cell</span>
                  </label>
                </div>

                {draft.isMatrix && draft.colorMode !== "wheel" && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] text-fog">X</span>
                      <input
                        type="number"
                        min={1}
                        max={128}
                        value={draft.pixelCountX}
                        onChange={(e) => {
                          const raw = Number.parseInt(e.target.value, 10);
                          updateDraft((d) => ({
                            ...d,
                            pixelCountX: Number.isFinite(raw)
                              ? Math.max(1, Math.min(128, raw))
                              : 1,
                          }));
                        }}
                        className="bg-ink border border-steel rounded px-2.5 py-1.5 font-mono text-sm text-frost"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] text-fog">Y</span>
                      <input
                        type="number"
                        min={1}
                        max={64}
                        value={draft.pixelCountY}
                        onChange={(e) => {
                          const raw = Number.parseInt(e.target.value, 10);
                          updateDraft((d) => ({
                            ...d,
                            pixelCountY: Number.isFinite(raw)
                              ? Math.max(1, Math.min(64, raw))
                              : 1,
                          }));
                        }}
                        className="bg-ink border border-steel rounded px-2.5 py-1.5 font-mono text-sm text-frost"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] text-fog">Z</span>
                      <input
                        type="number"
                        min={1}
                        max={16}
                        value={draft.pixelCountZ}
                        onChange={(e) => {
                          const raw = Number.parseInt(e.target.value, 10);
                          updateDraft((d) => ({
                            ...d,
                            pixelCountZ: Number.isFinite(raw)
                              ? Math.max(1, Math.min(16, raw))
                              : 1,
                          }));
                        }}
                        className="bg-ink border border-steel rounded px-2.5 py-1.5 font-mono text-sm text-frost"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] text-fog">Order</span>
                      <select
                        value={draft.channelOrder}
                        onChange={(e) =>
                          updateDraft((d) => ({
                            ...d,
                            channelOrder: e.target.value as
                              | "perPixel"
                              | "perChannel",
                          }))
                        }
                        className="bg-ink border border-steel rounded px-2 py-1.5 font-mono text-sm text-frost"
                      >
                        <option value="perPixel">
                          Per Pixel (R1,G1,B1, R2,G2,B2...)
                        </option>
                        <option value="perChannel">
                          Per Channel (R1..Rn, G1..Gn, B1..Bn)
                        </option>
                      </select>
                    </label>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveTab("channels")}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-ink border border-steel hover:border-ember text-frost font-mono text-xs transition-colors"
                >
                  <span>Next: Channels</span>
                  <ArrowRight className="w-3.5 h-3.5 text-ember" />
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: CHANNELS & CAPABILITIES */}
          {activeTab === "channels" && (
            <div className="max-w-3xl flex flex-col gap-4">
              {/* Intensity & Strobe Card */}
              <div className="bg-pitch border border-steel rounded-lg p-4 flex flex-col gap-3">
                <h3 className="font-mono text-xs uppercase tracking-wider text-fog">
                  Intensity &amp; Strobe
                </h3>

                <div className="flex flex-col gap-2">
                  {/* Master Dimmer Row */}
                  <div className="bg-ink border border-steel rounded-md px-3 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.includeMasterDimmer}
                        onChange={(e) =>
                          updateDraft((d) => ({
                            ...d,
                            includeMasterDimmer: e.target.checked,
                          }))
                        }
                        className="accent-ember"
                      />
                      <div className="flex flex-col">
                        <span className="font-mono text-xs text-frost font-medium">
                          Master Dimmer
                        </span>
                        <span className="text-[11px] text-fog">
                          Global intensity channel
                        </span>
                      </div>
                    </label>

                    {draft.includeMasterDimmer && (
                      <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs">
                        <label className="flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded bg-pitch border border-steel text-mist hover:border-fog transition-colors">
                          <input
                            type="checkbox"
                            checked={draft.dimmer16Bit}
                            onChange={(e) =>
                              updateDraft((d) => ({
                                ...d,
                                dimmer16Bit: e.target.checked,
                              }))
                            }
                            className="accent-ember"
                          />
                          <span>16 Bit Fine</span>
                        </label>
                        <select
                          aria-label="Dimmer Position"
                          value={draft.dimmerPosition ?? "start"}
                          onChange={(e) =>
                            updateDraft((d) => ({
                              ...d,
                              dimmerPosition: e.target.value as "start" | "end",
                            }))
                          }
                          className="rounded border border-steel bg-pitch px-2.5 py-1 font-mono text-xs text-frost focus:outline-none focus:border-ember"
                        >
                          <option value="start">Start (Dim + RGB)</option>
                          <option value="end">End (RGB + Dim)</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Hardware Strobe Row */}
                  <div className="bg-ink border border-steel rounded-md px-3 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.includeStrobe}
                        onChange={(e) =>
                          updateDraft((d) => ({
                            ...d,
                            includeStrobe: e.target.checked,
                          }))
                        }
                        className="accent-ember"
                      />
                      <div className="flex flex-col">
                        <span className="font-mono text-xs text-frost font-medium">
                          Hardware Strobe
                        </span>
                        <span className="text-[11px] text-fog">
                          Dedicated shutter / strobe channel
                        </span>
                      </div>
                    </label>

                    {draft.includeStrobe && (
                      <label className="flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded bg-pitch border border-steel font-mono text-xs text-mist hover:border-fog transition-colors">
                        <input
                          type="checkbox"
                          checked={draft.strobeRandom}
                          onChange={(e) =>
                            updateDraft((d) => ({
                              ...d,
                              strobeRandom: e.target.checked,
                            }))
                          }
                          className="accent-ember"
                        />
                        <span>Random Strobe</span>
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* Color System Card */}
              <div className="bg-pitch border border-steel rounded-lg p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-mono text-xs uppercase tracking-wider text-fog">
                    Color System
                  </h3>
                  <div className="flex items-center gap-1 bg-ink border border-steel rounded p-0.5">
                    {(
                      [
                        { id: "rgb", label: "RGB Mixing" },
                        { id: "cmy", label: "CMY Subtractive" },
                        { id: "wheel", label: "Color Wheel" },
                      ] as const
                    ).map((cm) => (
                      <button
                        key={cm.id}
                        type="button"
                        onClick={() =>
                          updateDraft((d) => ({
                            ...d,
                            colorMode: cm.id,
                            isMatrix: cm.id === "wheel" ? false : d.isMatrix,
                          }))
                        }
                        className={`px-3 py-1 rounded font-mono text-xs transition-colors ${
                          draft.colorMode === cm.id
                            ? "bg-ember/25 text-frost font-semibold"
                            : "text-fog hover:text-mist"
                        }`}
                      >
                        {cm.label}
                      </button>
                    ))}
                  </div>
                </div>

                {draft.colorMode === "rgb" ? (
                  <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] uppercase text-fog">
                        RGB Order
                      </span>
                      <select
                        aria-label="RGB Color Order"
                        value={draft.rgbOrder}
                        onChange={(e) =>
                          updateDraft((d) => ({
                            ...d,
                            rgbOrder: e.target.value as RgbChannelOrder,
                          }))
                        }
                        className="bg-ink border border-steel rounded px-2.5 py-1.5 font-mono text-xs text-frost focus:outline-none focus:border-ember"
                      >
                        {RGB_CHANNEL_ORDERS.map((order) => (
                          <option key={order} value={order}>
                            {order}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] uppercase text-fog">
                        White / CCT
                      </span>
                      <select
                        aria-label="White Channel Mode"
                        value={draft.whiteMode}
                        onChange={(e) =>
                          updateDraft((d) => ({
                            ...d,
                            whiteMode: e.target.value as WhiteChannelMode,
                          }))
                        }
                        className="bg-ink border border-steel rounded px-2.5 py-1.5 font-mono text-xs text-frost focus:outline-none focus:border-ember"
                      >
                        <option value="none">None</option>
                        <option value="white">White (W)</option>
                        <option value="ww_cw">Warm + Cold White (WW/CW)</option>
                      </select>
                    </label>

                    {draft.whiteMode !== "none" && (
                      <label className="flex flex-col gap-1">
                        <span className="font-mono text-[10px] uppercase text-fog">
                          White Position
                        </span>
                        <select
                          aria-label="White Channel Position"
                          value={draft.whitePosition}
                          onChange={(e) =>
                            updateDraft((d) => ({
                              ...d,
                              whitePosition: e.target
                                .value as WhiteChannelPosition,
                            }))
                          }
                          className="bg-ink border border-steel rounded px-2.5 py-1.5 font-mono text-xs text-frost focus:outline-none focus:border-ember"
                        >
                          <option value="after">
                            After RGB ({draft.rgbOrder}
                            {draft.whiteMode === "ww_cw" ? "WWCW" : "W"})
                          </option>
                          <option value="before">
                            Before RGB (
                            {draft.whiteMode === "ww_cw" ? "WWCW" : "W"}
                            {draft.rgbOrder})
                          </option>
                        </select>
                      </label>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-mist">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.includeAmber)}
                        onChange={(e) =>
                          updateDraft((d) => ({ ...d, includeAmber: e.target.checked }))
                        }
                        className="accent-ember"
                      />
                      <span>+ Amber (A)</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.includeLime)}
                        onChange={(e) =>
                          updateDraft((d) => ({ ...d, includeLime: e.target.checked }))
                        }
                        className="accent-ember"
                      />
                      <span>+ Lime (L)</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.includeUv)}
                        onChange={(e) =>
                          updateDraft((d) => ({ ...d, includeUv: e.target.checked }))
                        }
                        className="accent-ember"
                      />
                      <span>+ UV</span>
                    </label>
                  </div>
                  </div>
                ) : draft.colorMode === "cmy" ? (
                  <p className="font-mono text-xs text-fog">
                    Subtractive Cyan, Magenta, and Yellow optical filter channels (for discharge moving heads).
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {draft.wheelSlots.map((slot, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <select
                          value={slot.type}
                          onChange={(e) =>
                            updateDraft((d) => {
                              const next = [...d.wheelSlots];
                              next[idx] = {
                                ...next[idx],
                                type: e.target.value as "Open" | "Color",
                              };
                              return { ...d, wheelSlots: next };
                            })
                          }
                          className="bg-ink border border-steel rounded px-2 py-1 font-mono text-xs text-mist"
                        >
                          <option value="Open">Open</option>
                          <option value="Color">Color</option>
                        </select>
                        <input
                          type="text"
                          value={slot.name}
                          onChange={(e) =>
                            updateDraft((d) => {
                              const next = [...d.wheelSlots];
                              next[idx] = { ...next[idx], name: e.target.value };
                              return { ...d, wheelSlots: next };
                            })
                          }
                          className="flex-1 bg-ink border border-steel rounded px-2.5 py-1 text-xs text-frost"
                        />
                        {slot.type === "Color" && (
                          <input
                            type="color"
                            value={slot.colorHex}
                            onChange={(e) =>
                              updateDraft((d) => {
                                const next = [...d.wheelSlots];
                                next[idx] = {
                                  ...next[idx],
                                  colorHex: e.target.value,
                                };
                                return { ...d, wheelSlots: next };
                              })
                            }
                            className="w-8 h-6 bg-transparent border border-steel rounded cursor-pointer"
                          />
                        )}
                        {draft.wheelSlots.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Delete wheel slot ${idx + 1}`}
                            onClick={() =>
                              updateDraft((d) => ({
                                ...d,
                                wheelSlots: d.wheelSlots.filter((_, i) => i !== idx),
                              }))
                            }
                            className="p-1 rounded bg-ink border border-steel text-fog hover:text-signal"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft((d) => ({
                          ...d,
                          wheelSlots: [
                            ...d.wheelSlots,
                            {
                              type: "Color",
                              name: `Slot ${d.wheelSlots.length + 1}`,
                              colorHex: "#8833AA",
                            },
                          ],
                        }))
                      }
                      className="self-start flex items-center gap-1 font-mono text-xs text-ember hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Wheel Slot</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Moving Head Pan/Tilt & Beam Optics */}
              <div className="bg-pitch border border-steel rounded-lg p-4 flex flex-col gap-2.5">
                <h3 className="font-mono text-xs uppercase tracking-wider text-fog">
                  Moving Head Pan/Tilt &amp; Beam Optics
                </h3>
                <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-mist">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      aria-label="Include Pan Tilt"
                      checked={Boolean(draft.includePanTilt)}
                      onChange={(e) =>
                        updateDraft((d) => ({
                          ...d,
                          includePanTilt: e.target.checked,
                          category: e.target.checked ? "Moving Head" : d.category,
                        }))
                      }
                      className="accent-ember"
                    />
                    <span>Pan &amp; Tilt</span>
                  </label>
                  {draft.includePanTilt && (
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label="16 Bit Pan Tilt"
                        checked={Boolean(draft.panTilt16Bit)}
                        onChange={(e) =>
                          updateDraft((d) => ({ ...d, panTilt16Bit: e.target.checked }))
                        }
                        className="accent-ember"
                      />
                      <span>16-Bit Fine Pan/Tilt</span>
                    </label>
                  )}
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.includeZoom)}
                      onChange={(e) =>
                        updateDraft((d) => ({ ...d, includeZoom: e.target.checked }))
                      }
                      className="accent-ember"
                    />
                    <span>Zoom</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.includeFocus)}
                      onChange={(e) =>
                        updateDraft((d) => ({ ...d, includeFocus: e.target.checked }))
                      }
                      className="accent-ember"
                    />
                    <span>Focus</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.includeIris)}
                      onChange={(e) =>
                        updateDraft((d) => ({ ...d, includeIris: e.target.checked }))
                      }
                      className="accent-ember"
                    />
                    <span>Iris</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.includeGoboWheel)}
                      onChange={(e) =>
                        updateDraft((d) => ({ ...d, includeGoboWheel: e.target.checked }))
                      }
                      className="accent-ember"
                    />
                    <span>Gobo Wheel + Rot</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.includePrism)}
                      onChange={(e) =>
                        updateDraft((d) => ({ ...d, includePrism: e.target.checked }))
                      }
                      className="accent-ember"
                    />
                    <span>Prism + Rot</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.includeFrost)}
                      onChange={(e) =>
                        updateDraft((d) => ({ ...d, includeFrost: e.target.checked }))
                      }
                      className="accent-ember"
                    />
                    <span>Frost</span>
                  </label>
                </div>
              </div>

              {/* Extra Control / Macro Channels */}
              <div className="bg-pitch border border-steel rounded-lg p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="font-mono text-xs uppercase tracking-wider text-fog">
                    Extra Control / Macro Channels
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((d) => ({
                        ...d,
                        customChannels: [
                          ...d.customChannels,
                          {
                            name: `Macro ${d.customChannels.length + 1}`,
                            defaultValue: 0,
                          },
                        ],
                      }))
                    }
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-ink border border-steel hover:border-ember font-mono text-xs text-frost"
                  >
                    <Plus className="w-3 h-3 text-ember" />
                    <span>Add Control Channel</span>
                  </button>
                </div>

                {draft.customChannels.length === 0 ? (
                  <span className="font-mono text-xs text-fog">
                    No extra control channels defined.
                  </span>
                ) : (
                  draft.customChannels.map((ch, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={ch.name}
                        onChange={(e) =>
                          updateDraft((d) => {
                            const next = [...d.customChannels];
                            next[idx] = { ...next[idx], name: e.target.value };
                            return { ...d, customChannels: next };
                          })
                        }
                        className="flex-1 bg-ink border border-steel rounded px-2.5 py-1 text-xs text-frost"
                      />
                      <span className="font-mono text-[10px] text-fog">DEF</span>
                      <input
                        type="number"
                        min={0}
                        max={255}
                        value={ch.defaultValue}
                        onChange={(e) =>
                          updateDraft((d) => {
                            const next = [...d.customChannels];
                            next[idx] = {
                              ...next[idx],
                              defaultValue: Number(e.target.value),
                            };
                            return { ...d, customChannels: next };
                          })
                        }
                        className="w-16 bg-ink border border-steel rounded px-2 py-1 font-mono text-xs text-frost"
                      />
                      <button
                        type="button"
                        aria-label={`Delete control channel ${ch.name}`}
                        onClick={() =>
                          updateDraft((d) => ({
                            ...d,
                            customChannels: d.customChannels.filter(
                              (_, i) => i !== idx,
                            ),
                          }))
                        }
                        className="p-1 rounded bg-ink border border-steel text-fog hover:text-signal"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setActiveTab("basics")}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-ink border border-steel hover:border-fog text-mist font-mono text-xs"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Basics</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("modes")}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-ink border border-steel hover:border-ember text-frost font-mono text-xs"
                >
                  <span>Next: DMX Modes</span>
                  <ArrowRight className="w-3.5 h-3.5 text-ember" />
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: DMX MODES & CHANNEL FOOTPRINT */}
          {activeTab === "modes" && (
            <div className="h-full flex flex-col gap-3">
              {/* Clean Mode Selector Bar (Dropdown replaces 24-button wall) */}
              <div className="shrink-0 bg-pitch border border-steel rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <span className="font-mono text-xs text-fog uppercase">
                    Active Mode:
                  </span>
                  {validation && validation.expanded_modes.length > 0 ? (
                    <select
                      aria-label="Select DMX Mode"
                      data-testid="fixture-mode-select"
                      value={selectedModeIdx}
                      onChange={(e) => setSelectedModeIdx(Number(e.target.value))}
                      className="bg-ink border border-steel rounded px-2.5 py-1.5 font-mono text-xs text-frost focus:outline-none focus:border-ember min-w-[240px]"
                    >
                      {validation.expanded_modes.map((m, idx) => (
                        <option key={`${m.name}-${idx}`} value={idx}>
                          {m.name} ({m.channel_count}ch)
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="font-mono text-xs text-fog">
                      No modes yet
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="add-mode-btn"
                    onClick={handleAddMode}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-ink border border-steel hover:border-ember font-mono text-xs text-frost transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5 text-ember" />
                    <span>Add Mode</span>
                  </button>
                  {selectedRawMode && (
                    <button
                      type="button"
                      data-testid="delete-selected-mode-btn"
                      onClick={handleDeleteSelectedMode}
                      className="px-2.5 py-1.5 rounded bg-ink border border-steel hover:border-signal font-mono text-xs text-fog hover:text-signal transition-colors"
                    >
                      Delete Mode
                    </button>
                  )}
                </div>
              </div>

              {/* Selected Mode Configuration */}
              {selectedRawMode ? (
                <div
                  data-testid="visual-mode-config"
                  className="shrink-0 bg-pitch border border-steel rounded-lg p-3 flex flex-col gap-2.5"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 flex-1 min-w-[220px]">
                      <span className="font-mono text-[10px] text-fog uppercase shrink-0">
                        Mode Name
                      </span>
                      <input
                        type="text"
                        aria-label="Selected Mode Name"
                        value={selectedRawMode.name}
                        onChange={(e) =>
                          updateSelectedMode((m) => ({
                            ...m,
                            name: e.target.value,
                          }))
                        }
                        className="flex-1 min-w-0 bg-ink border border-steel rounded px-2 py-1 font-mono text-xs text-frost"
                      />
                    </label>
                    {activeMode && (
                      <span className="font-mono text-xs text-fog">
                        {activeMode.channel_count} DMX ch · {activeMode.cells.length}{" "}
                        {activeMode.cells.length === 1 ? "cell" : "cells"}
                      </span>
                    )}
                  </div>

                  {(availableChannelNames.length > 0 ||
                    Object.keys(parsedRawOfl?.templateChannels ?? {}).length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-steel/50">
                      <span className="font-mono text-[10px] text-fog uppercase mr-1">
                        Channels:
                      </span>
                      {availableChannelNames.map((chName) => {
                        const included = selectedRawMode.channels.includes(chName);
                        return (
                          <button
                            key={chName}
                            type="button"
                            data-testid={`mode-ch-toggle-${chName}`}
                            aria-pressed={included}
                            onClick={() =>
                              updateSelectedMode((m) => {
                                const exists = m.channels.includes(chName);
                                const nextChannels = exists
                                  ? m.channels.filter((c) => c !== chName)
                                  : [...m.channels, chName];
                                return {
                                  ...m,
                                  channels:
                                    nextChannels.length > 0
                                      ? nextChannels
                                      : m.channels,
                                };
                              })
                            }
                            className={`px-2 py-0.5 rounded border font-mono text-[10px] transition-colors ${
                              included
                                ? "bg-ember/20 border-ember text-frost"
                                : "bg-ink border-steel text-fog hover:text-mist"
                            }`}
                          >
                            {included ? "✓ " : "+ "}
                            {chName}
                          </button>
                        );
                      })}

                      {Object.keys(parsedRawOfl?.templateChannels ?? {}).length > 0 &&
                        (() => {
                          const tmplKeys = orderOflChannelKeys(
                            Object.keys(parsedRawOfl?.templateChannels ?? {}),
                            parsedRawOfl?.templateChannels,
                            resolveDraftColorNames(draft),
                          );
                          const hasMatrixInsert = selectedRawMode.channels.some(
                            (c) =>
                              c &&
                              typeof c === "object" &&
                              (c as { insert?: string }).insert ===
                                "matrixChannels",
                          );
                          const pxTotal =
                            Math.max(1, draft.pixelCountX) *
                            Math.max(1, draft.pixelCountY) *
                            Math.max(1, draft.pixelCountZ);
                          const divisors: number[] = [];
                          for (let d = 1; d <= pxTotal; d += 1) {
                            if (pxTotal % d === 0) divisors.push(d);
                          }
                          const matrixEntry = selectedRawMode.channels.find(
                            (c) =>
                              c &&
                              typeof c === "object" &&
                              (c as { insert?: string }).insert ===
                                "matrixChannels",
                          ) as { repeatFor?: string | string[] } | undefined;
                          const activeSegCount = !hasMatrixInsert
                            ? 0
                            : Array.isArray(matrixEntry?.repeatFor)
                              ? matrixEntry.repeatFor.length
                              : pxTotal;
                          return (
                            <>
                              <button
                                type="button"
                                data-testid="mode-ch-toggle-matrix"
                                aria-pressed={hasMatrixInsert}
                                onClick={() =>
                                  updateSelectedMode((m) => {
                                    const withoutMatrix = m.channels.filter(
                                      (c) =>
                                        !(
                                          c &&
                                          typeof c === "object" &&
                                          (c as { insert?: string }).insert ===
                                            "matrixChannels"
                                        ),
                                    );
                                    const nextChannels = hasMatrixInsert
                                      ? withoutMatrix
                                      : [
                                          ...withoutMatrix,
                                          {
                                            insert: "matrixChannels",
                                            repeatFor: "eachPixelABC",
                                            channelOrder: draft.channelOrder,
                                            templateChannels: tmplKeys,
                                          },
                                        ];
                                    return {
                                      ...m,
                                      channels:
                                        nextChannels.length > 0
                                          ? nextChannels
                                          : m.channels,
                                    };
                                  })
                                }
                                className={`px-2 py-0.5 rounded border font-mono text-[10px] transition-colors ${
                                  hasMatrixInsert
                                    ? "bg-ember/20 border-ember text-frost"
                                    : "bg-ink border-steel text-fog hover:text-mist"
                                }`}
                              >
                                {hasMatrixInsert ? "✓ " : "+ "}
                                Pixel Matrix ({activeSegCount || pxTotal}×
                                {tmplKeys.length}ch)
                              </button>
                              {hasMatrixInsert && pxTotal > 1 && (
                                <label className="flex items-center gap-1 font-mono text-[10px] text-fog ml-1">
                                  <span>Segments:</span>
                                  <select
                                    aria-label="Mode Segments"
                                    data-testid="mode-segment-count-select"
                                    value={activeSegCount}
                                    onChange={(e) =>
                                      handleSetModeSegments(Number(e.target.value))
                                    }
                                    className="bg-ink border border-steel rounded px-1.5 py-0.5 text-[10px] text-frost"
                                  >
                                    {divisors.map((d) => (
                                      <option key={d} value={d}>
                                        {d} seg ({d * tmplKeys.length}ch)
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </>
                          );
                        })()}
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-pitch border border-dashed border-steel rounded-lg p-6 text-center font-mono text-xs text-fog">
                  No DMX modes defined yet. Click &ldquo;Add Mode&rdquo; above to create one.
                </div>
              )}

              {/* Full-Height DMX Channel Footprint Table */}
              {activeMode && (
                <div className="flex-1 min-h-0 bg-pitch border border-steel rounded-lg overflow-hidden flex flex-col">
                  <div className="shrink-0 grid grid-cols-12 px-3 py-1.5 border-b border-steel/70 bg-slate-dark/60 font-mono text-[10px] uppercase text-fog">
                    <span className="col-span-2">DMX Ch</span>
                    <span className="col-span-4">Channel Name</span>
                    <span className="col-span-3">Capability / Role</span>
                    <span className="col-span-1">Def</span>
                    <span className="col-span-2 text-right">Target</span>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-steel/30">
                    {activeMode.channels.map((ch) => (
                      <div
                        key={ch.dmx_offset}
                        className="grid grid-cols-12 items-center px-3 py-1.5 hover:bg-ink/40 font-mono text-xs"
                      >
                        <span className="col-span-2 text-ember font-semibold">
                          CH{String(ch.channel_number).padStart(2, "0")}
                        </span>
                        <span className="col-span-4 font-sans text-mist truncate pr-2">
                          {ch.name}
                        </span>
                        <span className="col-span-3 text-[11px] text-fog truncate pr-2">
                          {describeRole(ch.role)}
                        </span>
                        <span className="col-span-1 text-[11px] text-fog">
                          {ch.default_value}
                        </span>
                        <span className="col-span-2 text-right">
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded border ${
                              ch.target.scope === "fixture"
                                ? "bg-ink border-steel text-fog"
                                : "bg-cobalt/20 border-cobalt text-mist"
                            }`}
                          >
                            {ch.target.scope === "fixture"
                              ? "FIXTURE"
                              : `CELL ${ch.target.cell_index}`}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: RAW JSON EDITOR */}
          {activeTab === "raw" && (
            <div className="h-full flex flex-col gap-2">
              <textarea
                aria-label="Raw OFL JSON Editor"
                value={rawJson}
                onChange={(e) => {
                  setRawJson(e.target.value);
                  setStatusMessage(null);
                }}
                spellCheck={false}
                className="flex-1 min-h-[360px] w-full bg-pitch border border-steel rounded-lg p-3 font-mono text-xs text-mist leading-relaxed focus:outline-none focus:border-ember resize-none"
              />
            </div>
          )}
        </div>
      </section>

      <ConfirmModal
        open={pendingDeleteFixture !== null}
        title="Delete User Fixture Profile?"
        message={
          pendingDeleteFixture
            ? pendingDeleteFixture.patchedCount > 0
              ? `"${pendingDeleteFixture.name}" is currently patched ${pendingDeleteFixture.patchedCount} time(s) in this show. Deleting its local OFL JSON file will leave those fixtures without a profile until re-imported.`
              : `Permanently delete user fixture profile "${pendingDeleteFixture.name}" from fixtures/user/?`
            : ""
        }
        confirmLabel="Delete Profile"
        destructive
        onCancel={() => setPendingDeleteFixture(null)}
        onConfirm={() => {
          if (pendingDeleteFixture) {
            void deleteUserFixture(pendingDeleteFixture.id);
          }
          setPendingDeleteFixture(null);
        }}
      />
    </div>
  );
}
