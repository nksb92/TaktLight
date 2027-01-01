import { ScrollArea } from "./ui";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  GripVertical,
  Layers,
  Plus,
  Save,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  type CompiledCreatorFixture,
  type CreatorCapabilityRange,
  type CreatorChannelRole,
  type CreatorChannelSpec,
  type CreatorModeEntry,
  type CreatorModeSpec,
  type CreatorTemplateInfo,
  type CreatorWheelSpec,
  deriveFixtureSlug,
  type FixtureCreatorSpec,
  formatChannelRoleLabel,
} from "../lib/fixtureCatalogLogic";
import type { FixtureDetail } from "../lib/oflBuilder";
import { useTaktStore } from "../store/useTaktStore";
import { ConfirmModal } from "./ConfirmModal";
import { Switch } from "./Switch";

const CATEGORIES = [
  "Color Changer",
  "Pixel Bar",
  "Moving Head",
  "Strobe",
  "Dimmer",
  "LED Tube",
  "Blinder",
  "Smoke",
  "Effect",
  "Other",
];

const ROLE_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
  role: CreatorChannelRole;
}> = [
  { value: "intensity", label: "Intensity (Dimmer)", role: { kind: "intensity" } },
  { value: "color:Red", label: "Color: Red", role: { kind: "color_intensity", color: "Red" } },
  { value: "color:Green", label: "Color: Green", role: { kind: "color_intensity", color: "Green" } },
  { value: "color:Blue", label: "Color: Blue", role: { kind: "color_intensity", color: "Blue" } },
  { value: "color:White", label: "Color: White", role: { kind: "color_intensity", color: "White" } },
  { value: "color:Warm White", label: "Color: Warm White", role: { kind: "color_intensity", color: "Warm White" } },
  { value: "color:Cold White", label: "Color: Cold White", role: { kind: "color_intensity", color: "Cold White" } },
  { value: "color:Amber", label: "Color: Amber", role: { kind: "color_intensity", color: "Amber" } },
  { value: "color:Lime", label: "Color: Lime", role: { kind: "color_intensity", color: "Lime" } },
  { value: "color:UV", label: "Color: UV", role: { kind: "color_intensity", color: "UV" } },
  { value: "color:Cyan", label: "Color: Cyan", role: { kind: "color_intensity", color: "Cyan" } },
  { value: "color:Magenta", label: "Color: Magenta", role: { kind: "color_intensity", color: "Magenta" } },
  { value: "color:Yellow", label: "Color: Yellow", role: { kind: "color_intensity", color: "Yellow" } },
  { value: "shutter_strobe", label: "Shutter / Strobe", role: { kind: "shutter_strobe" } },
  { value: "wheel_slot", label: "Color Wheel", role: { kind: "wheel_slot", wheel_name: "Color Wheel" } },
  { value: "pan", label: "Pan", role: { kind: "pan" } },
  { value: "tilt", label: "Tilt", role: { kind: "tilt" } },
  { value: "zoom", label: "Zoom", role: { kind: "zoom" } },
  { value: "focus", label: "Focus", role: { kind: "focus" } },
  { value: "iris", label: "Iris", role: { kind: "iris" } },
  { value: "frost", label: "Frost", role: { kind: "frost" } },
  { value: "gobo_wheel", label: "Gobo Wheel", role: { kind: "gobo_wheel", wheel_name: "Gobo Wheel" } },
  { value: "gobo_rotation", label: "Gobo Rotation", role: { kind: "gobo_rotation" } },
  { value: "prism", label: "Prism", role: { kind: "prism" } },
  { value: "prism_rotation", label: "Prism Rotation", role: { kind: "prism_rotation" } },
  { value: "speed", label: "Speed", role: { kind: "speed" } },
  { value: "effect", label: "Effect / Macro", role: { kind: "effect" } },
  { value: "maintenance", label: "Maintenance / Reset", role: { kind: "maintenance" } },
  { value: "generic", label: "Generic", role: { kind: "generic" } },
];

function roleToOptionKey(role: CreatorChannelRole): string {
  if (role.kind === "color_intensity") return `color:${role.color}`;
  return role.kind;
}

function optionKeyToRole(
  key: string,
  wheels: CreatorWheelSpec[],
): CreatorChannelRole {
  if (key === "wheel_slot") {
    const colorWheel = wheels.find(
      (w) => !w.slots.some((s) => s.slot_type === "Gobo"),
    );
    return {
      kind: "wheel_slot",
      wheel_name: colorWheel?.name ?? "Color Wheel",
    };
  }
  if (key === "gobo_wheel") {
    const goboWheel = wheels.find((w) =>
      w.slots.some((s) => s.slot_type === "Gobo"),
    );
    return {
      kind: "gobo_wheel",
      wheel_name: goboWheel?.name ?? "Gobo Wheel",
    };
  }
  const found = ROLE_OPTIONS.find((opt) => opt.value === key);
  return found?.role ?? { kind: "generic" };
}

export interface FixtureCreatorViewProps {
  initialSpec: FixtureCreatorSpec;
  initialSlug: string;
  modeLabel: string;
  isNewFixture: boolean;
  onSaved: (detail: FixtureDetail) => void;
  onBack: () => void;
}

export function FixtureCreatorView({
  initialSpec,
  initialSlug,
  modeLabel,
  isNewFixture,
  onSaved,
  onBack,
}: FixtureCreatorViewProps) {
  const listCreatorTemplates = useTaktStore((s) => s.listCreatorTemplates);
  const getCreatorTemplateSpec = useTaktStore((s) => s.getCreatorTemplateSpec);
  const compileFixtureCreatorSpec = useTaktStore(
    (s) => s.compileFixtureCreatorSpec,
  );
  const saveFixtureCreatorSpec = useTaktStore((s) => s.saveFixtureCreatorSpec);
  const saveUserFixture = useTaktStore((s) => s.saveUserFixture);
  const validateFixtureJson = useTaktStore((s) => s.validateFixtureJson);
  const parseFixtureCreatorSpec = useTaktStore(
    (s) => s.parseFixtureCreatorSpec,
  );

  const [spec, setSpec] = useState<FixtureCreatorSpec>(initialSpec);
  const [slug, setSlug] = useState<string>(initialSlug);
  const [slugEdited, setSlugEdited] = useState<boolean>(!isNewFixture);
  const [dirty, setDirty] = useState<boolean>(false);
  const [editorMode, setEditorMode] = useState<"visual" | "raw">("visual");
  const [rawJsonDraft, setRawJsonDraft] = useState<string>("");
  const [templates, setTemplates] = useState<CreatorTemplateInfo[]>([]);
  const [compiled, setCompiled] = useState<CompiledCreatorFixture | null>(null);
  const [selectedPreviewModeIdx, setSelectedPreviewModeIdx] = useState(0);
  const [expandedCapChannelIdx, setExpandedCapChannelIdx] = useState<
    number | null
  >(null);
  const [showAdvancedMatrix, setShowAdvancedMatrix] = useState(false);
  const [dragChannelIdx, setDragChannelIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmBackOpen, setConfirmBackOpen] = useState(false);

  useEffect(() => {
    void listCreatorTemplates().then(setTemplates);
  }, [listCreatorTemplates]);

  // Compile structured spec via Rust single-source-of-truth on every visual edit
  useEffect(() => {
    if (editorMode !== "visual") return;
    let cancelled = false;
    void compileFixtureCreatorSpec(spec).then((res) => {
      if (cancelled) return;
      setCompiled(res);
      setRawJsonDraft(res.raw_json);
    });
    return () => {
      cancelled = true;
    };
  }, [compileFixtureCreatorSpec, editorMode, spec]);

  // Validate raw JSON live when in expert raw JSON mode
  useEffect(() => {
    if (editorMode !== "raw" || !rawJsonDraft.trim()) return;
    let cancelled = false;
    void validateFixtureJson(rawJsonDraft).then((res) => {
      if (cancelled) return;
      setCompiled({
        valid: res.valid,
        raw_json: rawJsonDraft,
        issues: res.issues,
        expanded_modes: res.expanded_modes,
        pixel_count: res.pixel_count,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [editorMode, rawJsonDraft, validateFixtureJson]);

  const updateSpec = (
    updater: (prev: FixtureCreatorSpec) => FixtureCreatorSpec,
  ) => {
    setDirty(true);
    setSaveError(null);
    setSpec((prev) => {
      const next = updater(prev);
      if (!slugEdited && next.name !== prev.name) {
        setSlug(deriveFixtureSlug(next.name));
      }
      return next;
    });
  };

  const handleApplyTemplate = async (templateId: string) => {
    const tpl = await getCreatorTemplateSpec(templateId);
    setSpec(tpl);
    setSlug(deriveFixtureSlug(tpl.name));
    setSlugEdited(false);
    setDirty(true);
    setSaveError(null);
    setEditorMode("visual");
  };

  const handleSwitchToVisual = async () => {
    if (editorMode === "visual") return;
    const parsed = await parseFixtureCreatorSpec(rawJsonDraft);
    if (!parsed) {
      setSaveError(
        "Raw JSON could not be parsed into the visual creator; fix JSON syntax first.",
      );
      return;
    }
    setSpec(parsed);
    setSaveError(null);
    setEditorMode("visual");
  };

  const handleSave = async () => {
    const targetSlug = deriveFixtureSlug(slug || spec.name);
    setSaving(true);
    setSaveError(null);
    try {
      const res =
        editorMode === "raw"
          ? await saveUserFixture(targetSlug, rawJsonDraft)
          : await saveFixtureCreatorSpec(targetSlug, spec);
      if (!res.ok) {
        setSaveError(
          res.issues[0]?.message ?? "Fixture validation failed",
        );
        return;
      }
      setDirty(false);
      onSaved(res.detail);
    } finally {
      setSaving(false);
    }
  };

  const handleExportJson = () => {
    const content = compiled?.raw_json ?? rawJsonDraft;
    if (!content) return;
    const blob = new Blob([content], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${deriveFixtureSlug(slug || spec.name)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBackRequest = () => {
    if (dirty) {
      setConfirmBackOpen(true);
    } else {
      onBack();
    }
  };

  const addChannel = () => {
    updateSpec((prev) => {
      const idx = prev.channels.length + 1;
      const name = `Channel ${idx}`;
      const nextCh: CreatorChannelSpec = {
        name,
        role: { kind: "generic" },
        default_value: 0,
        is_16bit: false,
        fine_alias: null,
        is_template: false,
        capabilities: [],
      };
      const modes = prev.modes.map((m, mi) =>
        mi === 0
          ? {
              ...m,
              entries: [...m.entries, { kind: "channel" as const, name }],
            }
          : m,
      );
      return {
        ...prev,
        channels: [...prev.channels, nextCh],
        modes:
          modes.length > 0
            ? modes
            : [
                {
                  name: "Default",
                  short_name: "1ch",
                  entries: [{ kind: "channel", name }],
                },
              ],
      };
    });
  };

  const moveChannel = (fromIdx: number, toIdx: number) => {
    if (
      toIdx < 0 ||
      toIdx >= spec.channels.length ||
      fromIdx === toIdx
    ) {
      return;
    }
    updateSpec((prev) => {
      const nextChannels = [...prev.channels];
      const [moved] = nextChannels.splice(fromIdx, 1);
      nextChannels.splice(toIdx, 0, moved);
      return { ...prev, channels: nextChannels };
    });
  };

  const removeChannel = (idx: number) => {
    updateSpec((prev) => {
      const target = prev.channels[idx];
      if (!target) return prev;
      const fineName = target.fine_alias || `${target.name} fine`;
      const nextChannels = prev.channels.filter((_, i) => i !== idx);
      const nextModes = prev.modes.map((m) => ({
        ...m,
        entries: m.entries
          .map((e): CreatorModeEntry | null => {
            if (e.kind === "channel") {
              if (e.name === target.name || e.name === fineName) return null;
              return e;
            }
            const remaining = e.template_channels.filter(
              (tc) => tc !== target.name,
            );
            return remaining.length > 0
              ? { ...e, template_channels: remaining }
              : null;
          })
          .filter((x): x is CreatorModeEntry => x !== null),
      }));
      return { ...prev, channels: nextChannels, modes: nextModes };
    });
  };

  const updateChannel = (
    idx: number,
    patch: Partial<CreatorChannelSpec>,
  ) => {
    updateSpec((prev) => {
      const oldCh = prev.channels[idx];
      if (!oldCh) return prev;
      const nextCh: CreatorChannelSpec = { ...oldCh, ...patch };
      let nextWheels = prev.wheels;

      // Auto-create wheel if user selects Color Wheel or Gobo Wheel without an existing wheel
      if (nextCh.role.kind === "wheel_slot") {
        const wName = nextCh.role.wheel_name;
        if (!nextWheels.some((w) => w.name === wName)) {
          nextWheels = [
            ...nextWheels,
            {
              name: wName,
              slots: [
                { slot_type: "Open", name: "Open White", color_hex: "#FFFFFF" },
                { slot_type: "Color", name: "Red", color_hex: "#FF0000" },
                { slot_type: "Color", name: "Blue", color_hex: "#2255AA" },
              ],
            },
          ];
        }
      } else if (nextCh.role.kind === "gobo_wheel") {
        const wName = nextCh.role.wheel_name;
        if (!nextWheels.some((w) => w.name === wName)) {
          nextWheels = [
            ...nextWheels,
            {
              name: wName,
              slots: [
                { slot_type: "Open", name: "Open", color_hex: null },
                { slot_type: "Gobo", name: "Breakup", color_hex: null },
              ],
            },
          ];
        }
      }

      if (nextCh.is_16bit && !nextCh.fine_alias) {
        nextCh.fine_alias = `${nextCh.name} fine`;
      }

      const nextChannels = prev.channels.map((c, i) =>
        i === idx ? nextCh : c,
      );

      // Keep mode references synchronized on channel rename or 16-bit toggle
      const oldFine = oldCh.fine_alias || `${oldCh.name} fine`;
      const newFine = nextCh.fine_alias || `${nextCh.name} fine`;
      const nextModes = prev.modes.map((m) => {
        let entries: CreatorModeEntry[] = m.entries
          .map((e): CreatorModeEntry | null => {
            if (e.kind === "channel") {
              if (e.name === oldCh.name) {
                if (nextCh.is_template) return null;
                return { kind: "channel", name: nextCh.name };
              }
              if (e.name === oldFine) return { kind: "channel", name: newFine };
              return e;
            }
            const mapped = e.template_channels
              .map((tc) => (tc === oldCh.name ? (nextCh.is_template ? nextCh.name : null) : tc))
              .filter((x): x is string => x !== null);
            return mapped.length > 0 ? { ...e, template_channels: mapped } : null;
          })
          .filter((x): x is CreatorModeEntry => x !== null);
        if (!oldCh.is_16bit && nextCh.is_16bit) {
          const chPos = entries.findIndex(
            (e) => e.kind === "channel" && e.name === nextCh.name,
          );
          if (
            chPos >= 0 &&
            !entries.some((e) => e.kind === "channel" && e.name === newFine)
          ) {
            entries = [
              ...entries.slice(0, chPos + 1),
              { kind: "channel", name: newFine },
              ...entries.slice(chPos + 1),
            ];
          }
        } else if (oldCh.is_16bit && !nextCh.is_16bit) {
          entries = entries.filter(
            (e) => !(e.kind === "channel" && e.name === oldFine),
          );
        }
        return { ...m, entries };
      });

      return {
        ...prev,
        wheels: nextWheels,
        channels: nextChannels,
        modes: nextModes,
      };
    });
  };

  const addCapabilityRange = (chIdx: number) => {
    updateSpec((prev) => {
      const nextChannels = prev.channels.map((c, i) => {
        if (i !== chIdx) return c;
        const lastEnd =
          c.capabilities.length > 0
            ? c.capabilities[c.capabilities.length - 1].dmx_end
            : -1;
        const start = Math.min(255, lastEnd + 1);
        const cap: CreatorCapabilityRange = {
          dmx_start: start,
          dmx_end: 255,
          cap_type:
            c.role.kind === "shutter_strobe" ? "ShutterStrobe" : "Generic",
          shutter_effect:
            c.role.kind === "shutter_strobe" ? "Open" : undefined,
        };
        return { ...c, capabilities: [...c.capabilities, cap] };
      });
      return { ...prev, channels: nextChannels };
    });
  };

  const updateCapabilityRange = (
    chIdx: number,
    capIdx: number,
    patch: Partial<CreatorCapabilityRange>,
  ) => {
    updateSpec((prev) => ({
      ...prev,
      channels: prev.channels.map((c, i) =>
        i !== chIdx
          ? c
          : {
              ...c,
              capabilities: c.capabilities.map((cap, ci) =>
                ci === capIdx ? { ...cap, ...patch } : cap,
              ),
            },
      ),
    }));
  };

  const removeCapabilityRange = (chIdx: number, capIdx: number) => {
    updateSpec((prev) => ({
      ...prev,
      channels: prev.channels.map((c, i) =>
        i !== chIdx
          ? c
          : {
              ...c,
              capabilities: c.capabilities.filter((_, ci) => ci !== capIdx),
            },
      ),
    }));
  };

  const addMode = () => {
    updateSpec((prev) => {
      const idx = prev.modes.length + 1;
      const defaultEntries: CreatorModeEntry[] = prev.channels
        .filter((c) => !c.is_template)
        .flatMap((c): CreatorModeEntry[] =>
          c.is_16bit
            ? [
                { kind: "channel", name: c.name },
                { kind: "channel", name: c.fine_alias || `${c.name} fine` },
              ]
            : [{ kind: "channel", name: c.name }],
        );
      const nextMode: CreatorModeSpec = {
        name: `Mode ${idx}`,
        short_name: `${Math.max(1, defaultEntries.length)}ch`,
        entries:
          defaultEntries.length > 0
            ? defaultEntries
            : [{ kind: "channel", name: prev.channels[0]?.name ?? "Dimmer" }],
      };
      return { ...prev, modes: [...prev.modes, nextMode] };
    });
  };

  const updateMode = (idx: number, patch: Partial<CreatorModeSpec>) => {
    updateSpec((prev) => ({
      ...prev,
      modes: prev.modes.map((m, i) => (i === idx ? { ...m, ...patch } : m)),
    }));
  };

  const removeMode = (idx: number) => {
    if (spec.modes.length <= 1) return;
    updateSpec((prev) => ({
      ...prev,
      modes: prev.modes.filter((_, i) => i !== idx),
    }));
  };

  const selectableChannelNames = useMemo(() => {
    const list: string[] = [];
    for (const c of spec.channels) {
      if (c.is_template) continue;
      list.push(c.name);
      if (c.is_16bit) {
        list.push(c.fine_alias || `${c.name} fine`);
      }
    }
    return list;
  }, [spec.channels]);

  const templateChannelNames = useMemo(
    () => spec.channels.filter((c) => c.is_template).map((c) => c.name),
    [spec.channels],
  );

  const previewModes = compiled?.expanded_modes ?? [];
  const activePreviewMode =
    previewModes[selectedPreviewModeIdx] ?? previewModes[0] ?? null;

  return (
    <div
      data-testid="fixture-creator-view"
      className="flex flex-col gap-3 flex-1 min-h-0"
    >
      {/* Creator Header */}
      <div className="bg-slate-dark border border-steel rounded-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="creator-back-btn"
            onClick={handleBackRequest}
            className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Fixtures</span>
          </button>
          <span className="font-mono text-xs font-semibold text-frost">
            {modeLabel}
          </span>
          {dirty && (
            <span className="px-1.5 py-0.5 rounded border border-ember/50 bg-ember/15 font-mono text-[10px] text-frost">
              UNSAVED
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center rounded border border-steel bg-ink p-0.5">
            <button
              type="button"
              data-testid="creator-visual-tab"
              onClick={() => void handleSwitchToVisual()}
              className={`h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded text-xs font-sans ${
                editorMode === "visual"
                  ? "bg-ember text-frost font-medium"
                  : "text-fog hover:text-mist"
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Visual</span>
            </button>
            <button
              type="button"
              data-testid="creator-raw-tab"
              onClick={() => setEditorMode("raw")}
              className={`h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded text-xs font-sans ${
                editorMode === "raw"
                  ? "bg-ember text-frost font-medium"
                  : "text-fog hover:text-mist"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Raw OFL JSON</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="creator-export-btn"
            onClick={handleExportJson}
            className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export JSON</span>
          </button>

          <button
            type="button"
            data-testid="creator-save-btn"
            disabled={saving || compiled?.valid === false}
            onClick={() => void handleSave()}
            className="h-7 inline-flex items-center justify-center gap-1.5 px-3 rounded bg-ember hover:bg-burnt text-xs font-medium text-frost disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? "Saving…" : "Save to Project"}</span>
          </button>
        </div>
      </div>

      {saveError && (
        <div
          role="alert"
          className="px-3 py-2 rounded border border-signal bg-signal/15 text-xs text-frost flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-signal shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Main Split: Authoring Left + Rust Live DMX Map Right */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-3 flex-1 min-h-0">
        {/* Left Authoring Column */}
        <ScrollArea className="bg-slate-dark border border-steel rounded-panel p-3 flex flex-col gap-3">
          {isNewFixture && templates.length > 0 && editorMode === "visual" && (
            <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-fog">
                <Sparkles className="w-3 h-3 text-ember" />
                <span>Quick-Start Templates</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    data-testid={`creator-template-${tpl.id}`}
                    onClick={() => void handleApplyTemplate(tpl.id)}
                    className="h-7 inline-flex items-center justify-center px-2.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember hover:text-frost"
                    title={tpl.description}
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {editorMode === "raw" ? (
            <div className="flex flex-col gap-2 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-fog">
                  Raw Open Fixture Library (.json)
                </span>
                <label className="flex items-center gap-1.5 text-xs text-fog">
                  <span>Save Slug</span>
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlug(e.target.value);
                      setSlugEdited(true);
                    }}
                    className="h-7 w-44 px-2 rounded border border-steel bg-pitch font-mono text-xs text-frost"
                  />
                </label>
              </div>
              <textarea
                data-testid="creator-raw-json-input"
                value={rawJsonDraft}
                onChange={(e) => {
                  setRawJsonDraft(e.target.value);
                  setDirty(true);
                }}
                spellCheck={false}
                className="w-full min-h-[420px] flex-1 p-3 rounded border border-steel bg-pitch font-mono text-xs text-mist focus:outline-none focus:border-ember"
              />
            </div>
          ) : (
            <>
              {/* Identity & Matrix */}
              <section className="bg-pitch border border-steel/70 rounded p-3 flex flex-col gap-2.5">
                <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fog">
                  Fixture Identity & Matrix
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  <label className="flex flex-col gap-1 text-[11px] text-fog">
                    <span>Fixture Name</span>
                    <input
                      type="text"
                      data-testid="creator-name-input"
                      value={spec.name}
                      onChange={(e) =>
                        updateSpec((p) => ({ ...p, name: e.target.value }))
                      }
                      className="h-7 px-2 rounded border border-steel bg-ink text-xs text-frost"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] text-fog">
                    <span>Short Name</span>
                    <input
                      type="text"
                      value={spec.short_name}
                      onChange={(e) =>
                        updateSpec((p) => ({
                          ...p,
                          short_name: e.target.value,
                        }))
                      }
                      className="h-7 px-2 rounded border border-steel bg-ink text-xs text-frost"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] text-fog">
                    <span>Category</span>
                    <select
                      value={spec.categories[0] ?? "Color Changer"}
                      onChange={(e) =>
                        updateSpec((p) => ({
                          ...p,
                          categories: [e.target.value],
                        }))
                      }
                      className="h-7 px-2 rounded border border-steel bg-ink text-xs text-frost"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] text-fog">
                    <span>Author</span>
                    <input
                      type="text"
                      value={spec.author}
                      onChange={(e) =>
                        updateSpec((p) => ({ ...p, author: e.target.value }))
                      }
                      className="h-7 px-2 rounded border border-steel bg-ink text-xs text-frost"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] text-fog">
                    <span>Profile Slug</span>
                    <input
                      type="text"
                      data-testid="creator-slug-input"
                      value={slug}
                      onChange={(e) => {
                        setSlug(e.target.value);
                        setSlugEdited(true);
                        setDirty(true);
                      }}
                      className="h-7 px-2 rounded border border-steel bg-ink font-mono text-xs text-frost"
                    />
                  </label>
                  <div className="flex items-end justify-between gap-2 pb-0.5">
                    <span className="text-[11px] text-fog">
                      Multi-Cell Matrix
                    </span>
                    <Switch
                      checked={Boolean(spec.matrix?.enabled)}
                      testId="creator-matrix-switch"
                      ariaLabel="Enable Multi-Cell Matrix"
                      onChange={(enabled) =>
                        updateSpec((p) => ({
                          ...p,
                          matrix: enabled
                            ? {
                                enabled: true,
                                pixel_count: p.matrix?.pixel_count ?? [8, 1, 1],
                                channel_order:
                                  p.matrix?.channel_order ?? "perPixel",
                                repeat_for:
                                  p.matrix?.repeat_for ?? "eachPixelABC",
                              }
                            : null,
                        }))
                      }
                    />
                  </div>
                </div>

                {spec.matrix?.enabled && (
                  <div className="pt-2 border-t border-steel/60 flex flex-wrap items-end gap-3">
                    <label className="flex flex-col gap-1 text-[11px] text-fog">
                      <span>Pixels X</span>
                      <input
                        type="number"
                        min={1}
                        max={512}
                        value={spec.matrix.pixel_count[0]}
                        onChange={(e) => {
                          const v = Math.max(
                            1,
                            Math.min(512, Number(e.target.value) || 1),
                          );
                          updateSpec((p) =>
                            p.matrix
                              ? {
                                  ...p,
                                  matrix: {
                                    ...p.matrix,
                                    pixel_count: [
                                      v,
                                      p.matrix.pixel_count[1],
                                      p.matrix.pixel_count[2],
                                    ],
                                  },
                                }
                              : p,
                          );
                        }}
                        className="h-7 w-20 px-2 rounded border border-steel bg-ink font-mono text-xs text-frost"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] text-fog">
                      <span>Pixels Y</span>
                      <input
                        type="number"
                        min={1}
                        max={512}
                        value={spec.matrix.pixel_count[1]}
                        onChange={(e) => {
                          const v = Math.max(
                            1,
                            Math.min(512, Number(e.target.value) || 1),
                          );
                          updateSpec((p) =>
                            p.matrix
                              ? {
                                  ...p,
                                  matrix: {
                                    ...p.matrix,
                                    pixel_count: [
                                      p.matrix.pixel_count[0],
                                      v,
                                      p.matrix.pixel_count[2],
                                    ],
                                  },
                                }
                              : p,
                          );
                        }}
                        className="h-7 w-20 px-2 rounded border border-steel bg-ink font-mono text-xs text-frost"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] text-fog">
                      <span>Channel Grouping</span>
                      <select
                        value={spec.matrix.channel_order}
                        onChange={(e) => {
                          const order =
                            e.target.value === "perChannel"
                              ? "perChannel"
                              : "perPixel";
                          updateSpec((p) => ({
                            ...p,
                            matrix: p.matrix
                              ? { ...p.matrix, channel_order: order }
                              : p.matrix,
                            modes: p.modes.map((m) => ({
                              ...m,
                              entries: m.entries.map((entry) =>
                                entry.kind === "matrix_block"
                                  ? { ...entry, channel_order: order }
                                  : entry,
                              ),
                            })),
                          }));
                        }}
                        className="h-7 px-2 rounded border border-steel bg-ink text-xs text-frost"
                      >
                        <option value="perPixel">
                          Per Pixel (R1,G1,B1, R2,G2,B2…)
                        </option>
                        <option value="perChannel">
                          Per Channel (R1..Rn, G1..Gn, B1..Bn)
                        </option>
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedMatrix((v) => !v)}
                      className="h-7 inline-flex items-center gap-1 px-2 rounded border border-steel bg-ink text-[11px] text-fog hover:text-mist"
                    >
                      {showAdvancedMatrix ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronRight className="w-3 h-3" />
                      )}
                      <span>Advanced (Z)</span>
                    </button>
                    {showAdvancedMatrix && (
                      <label className="flex flex-col gap-1 text-[11px] text-fog">
                        <span>Pixels Z</span>
                        <input
                          type="number"
                          min={1}
                          max={64}
                          value={spec.matrix.pixel_count[2]}
                          onChange={(e) => {
                            const v = Math.max(
                              1,
                              Math.min(64, Number(e.target.value) || 1),
                            );
                            updateSpec((p) =>
                              p.matrix
                                ? {
                                    ...p,
                                    matrix: {
                                      ...p.matrix,
                                      pixel_count: [
                                        p.matrix.pixel_count[0],
                                        p.matrix.pixel_count[1],
                                        v,
                                      ],
                                    },
                                  }
                                : p,
                            );
                          }}
                          className="h-7 w-20 px-2 rounded border border-steel bg-ink font-mono text-xs text-frost"
                        />
                      </label>
                    )}
                  </div>
                )}
              </section>

              {/* Visual Channel List */}
              <section className="bg-pitch border border-steel/70 rounded p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fog">
                    Channels ({spec.channels.length})
                  </h3>
                  <button
                    type="button"
                    data-testid="creator-add-channel-btn"
                    onClick={addChannel}
                    className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Channel</span>
                  </button>
                </div>

                <div className="flex flex-col gap-1.5">
                  {spec.channels.map((ch, idx) => {
                    const capsOpen = expandedCapChannelIdx === idx;
                    return (
                      <div
                        key={`${idx}-${ch.name}`}
                        draggable
                        onDragStart={() => setDragChannelIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragChannelIdx !== null) {
                            moveChannel(dragChannelIdx, idx);
                            setDragChannelIdx(null);
                          }
                        }}
                        className="bg-ink border border-steel/70 rounded p-2 flex flex-col gap-2"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <GripVertical className="w-3.5 h-3.5 text-fog cursor-grab shrink-0" />
                          <input
                            type="text"
                            aria-label={`Channel ${idx + 1} Name`}
                            value={ch.name}
                            onChange={(e) =>
                              updateChannel(idx, { name: e.target.value })
                            }
                            className="h-7 w-36 px-2 rounded border border-steel bg-pitch text-xs text-frost"
                          />
                          <select
                            aria-label={`Channel ${idx + 1} Role`}
                            value={roleToOptionKey(ch.role)}
                            onChange={(e) =>
                              updateChannel(idx, {
                                role: optionKeyToRole(
                                  e.target.value,
                                  spec.wheels,
                                ),
                              })
                            }
                            className="h-7 flex-1 min-w-[140px] px-2 rounded border border-steel bg-pitch text-xs text-mist"
                          >
                            {ROLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <label className="inline-flex items-center gap-1 text-[10px] font-mono text-fog">
                            <span>Def</span>
                            <input
                              type="number"
                              min={0}
                              max={255}
                              value={ch.default_value}
                              onChange={(e) =>
                                updateChannel(idx, {
                                  default_value: Math.max(
                                    0,
                                    Math.min(255, Number(e.target.value) || 0),
                                  ),
                                })
                              }
                              className="h-7 w-14 px-1.5 rounded border border-steel bg-pitch font-mono text-xs text-frost"
                            />
                          </label>
                          <div className="inline-flex items-center gap-1 text-[10px] font-mono text-fog">
                            <span>16b</span>
                            <Switch
                              checked={ch.is_16bit}
                              ariaLabel={`16-bit ${ch.name}`}
                              onChange={(checked) =>
                                updateChannel(idx, {
                                  is_16bit: checked,
                                  fine_alias: checked
                                    ? ch.fine_alias || `${ch.name} fine`
                                    : null,
                                })
                              }
                            />
                          </div>
                          {spec.matrix?.enabled && (
                            <div className="inline-flex items-center gap-1 text-[10px] font-mono text-fog">
                              <span>Px</span>
                              <Switch
                                checked={ch.is_template}
                                ariaLabel={`Pixel template ${ch.name}`}
                                onChange={(checked) =>
                                  updateChannel(idx, {
                                    is_template: checked,
                                    name:
                                      checked && !ch.name.includes("$pixelKey")
                                        ? `${ch.name} $pixelKey`
                                        : ch.name.replace(/\s*\$pixelKey/g, ""),
                                  })
                                }
                              />
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCapChannelIdx(capsOpen ? null : idx)
                            }
                            className="h-7 inline-flex items-center justify-center px-2 rounded border border-steel bg-pitch font-mono text-[10px] text-fog hover:text-mist"
                            title="Edit DMX Capability Ranges"
                          >
                            Ranges ({ch.capabilities.length})
                          </button>
                          <button
                            type="button"
                            aria-label="Move channel up"
                            disabled={idx === 0}
                            onClick={() => moveChannel(idx, idx - 1)}
                            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-frost disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Move channel down"
                            disabled={idx === spec.channels.length - 1}
                            onClick={() => moveChannel(idx, idx + 1)}
                            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-frost disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${ch.name}`}
                            onClick={() => removeChannel(idx)}
                            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:border-signal hover:text-signal"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {capsOpen && (
                          <div className="pl-5 pt-2 border-t border-steel/50 flex flex-col gap-1.5">
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-[10px] text-fog">
                                DMX Capability Ranges (0–255)
                              </span>
                              <button
                                type="button"
                                onClick={() => addCapabilityRange(idx)}
                                className="h-7 inline-flex items-center gap-1 px-2 rounded border border-steel bg-pitch text-[11px] text-mist hover:border-ember"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Add Range</span>
                              </button>
                            </div>
                            {ch.capabilities.map((cap, ci) => (
                              <div
                                key={ci}
                                className="flex flex-wrap items-center gap-1.5 text-xs"
                              >
                                <input
                                  type="number"
                                  min={0}
                                  max={255}
                                  value={cap.dmx_start}
                                  onChange={(e) =>
                                    updateCapabilityRange(idx, ci, {
                                      dmx_start: Math.max(
                                        0,
                                        Math.min(
                                          255,
                                          Number(e.target.value) || 0,
                                        ),
                                      ),
                                    })
                                  }
                                  className="h-7 w-14 px-1.5 rounded border border-steel bg-pitch font-mono text-xs text-frost"
                                />
                                <span className="text-fog">–</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={255}
                                  value={cap.dmx_end}
                                  onChange={(e) =>
                                    updateCapabilityRange(idx, ci, {
                                      dmx_end: Math.max(
                                        0,
                                        Math.min(
                                          255,
                                          Number(e.target.value) || 0,
                                        ),
                                      ),
                                    })
                                  }
                                  className="h-7 w-14 px-1.5 rounded border border-steel bg-pitch font-mono text-xs text-frost"
                                />
                                <input
                                  type="text"
                                  value={cap.cap_type}
                                  onChange={(e) =>
                                    updateCapabilityRange(idx, ci, {
                                      cap_type: e.target.value,
                                    })
                                  }
                                  className="h-7 w-32 px-2 rounded border border-steel bg-pitch font-mono text-xs text-mist"
                                />
                                {cap.cap_type === "ShutterStrobe" && (
                                  <select
                                    value={cap.shutter_effect ?? "Strobe"}
                                    onChange={(e) =>
                                      updateCapabilityRange(idx, ci, {
                                        shutter_effect: e.target.value,
                                      })
                                    }
                                    className="h-7 px-2 rounded border border-steel bg-pitch text-xs text-mist"
                                  >
                                    <option value="Closed">Closed</option>
                                    <option value="Open">Open</option>
                                    <option value="Strobe">Strobe</option>
                                    <option value="Pulse">Pulse</option>
                                  </select>
                                )}
                                <button
                                  type="button"
                                  onClick={() => removeCapabilityRange(idx, ci)}
                                  className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-signal"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Wheels Editor (Color / Gobo) */}
              {spec.wheels.length > 0 && (
                <section className="bg-pitch border border-steel/70 rounded p-3 flex flex-col gap-2">
                  <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fog">
                    Wheels ({spec.wheels.length})
                  </h3>
                  {spec.wheels.map((wheel, wIdx) => (
                    <div
                      key={wheel.name}
                      className="bg-ink border border-steel/60 rounded p-2 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs text-frost">
                          {wheel.name}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateSpec((p) => ({
                              ...p,
                              wheels: p.wheels.map((w, i) =>
                                i === wIdx
                                  ? {
                                      ...w,
                                      slots: [
                                        ...w.slots,
                                        {
                                          slot_type: "Color",
                                          name: `Slot ${w.slots.length + 1}`,
                                          color_hex: "#FF5500",
                                        },
                                      ],
                                    }
                                  : w,
                              ),
                            }))
                          }
                          className="h-7 inline-flex items-center gap-1 px-2 rounded border border-steel bg-pitch text-[11px] text-mist hover:border-ember"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add Slot</span>
                        </button>
                      </div>
                      <div className="flex flex-col gap-1">
                        {wheel.slots.map((slot, sIdx) => (
                          <div
                            key={sIdx}
                            className="flex items-center gap-1.5"
                          >
                            <select
                              value={slot.slot_type}
                              onChange={(e) =>
                                updateSpec((p) => ({
                                  ...p,
                                  wheels: p.wheels.map((w, i) =>
                                    i === wIdx
                                      ? {
                                          ...w,
                                          slots: w.slots.map((s, si) =>
                                            si === sIdx
                                              ? {
                                                  ...s,
                                                  slot_type: e.target
                                                    .value as typeof slot.slot_type,
                                                }
                                              : s,
                                          ),
                                        }
                                      : w,
                                  ),
                                }))
                              }
                              className="h-7 px-2 rounded border border-steel bg-pitch text-xs text-mist"
                            >
                              <option value="Open">Open</option>
                              <option value="Color">Color</option>
                              <option value="Gobo">Gobo</option>
                            </select>
                            <input
                              type="text"
                              value={slot.name}
                              onChange={(e) =>
                                updateSpec((p) => ({
                                  ...p,
                                  wheels: p.wheels.map((w, i) =>
                                    i === wIdx
                                      ? {
                                          ...w,
                                          slots: w.slots.map((s, si) =>
                                            si === sIdx
                                              ? { ...s, name: e.target.value }
                                              : s,
                                          ),
                                        }
                                      : w,
                                  ),
                                }))
                              }
                              className="h-7 flex-1 px-2 rounded border border-steel bg-pitch text-xs text-frost"
                            />
                            {slot.slot_type === "Color" && (
                              <input
                                type="color"
                                value={slot.color_hex ?? "#FFFFFF"}
                                onChange={(e) =>
                                  updateSpec((p) => ({
                                    ...p,
                                    wheels: p.wheels.map((w, i) =>
                                      i === wIdx
                                        ? {
                                            ...w,
                                            slots: w.slots.map((s, si) =>
                                              si === sIdx
                                                ? {
                                                    ...s,
                                                    color_hex:
                                                      e.target.value.toUpperCase(),
                                                  }
                                                : s,
                                            ),
                                          }
                                        : w,
                                    ),
                                  }))
                                }
                                className="h-7 w-9 rounded border border-steel bg-pitch cursor-pointer"
                              />
                            )}
                            <button
                              type="button"
                              disabled={wheel.slots.length <= 1}
                              onClick={() =>
                                updateSpec((p) => ({
                                  ...p,
                                  wheels: p.wheels.map((w, i) =>
                                    i === wIdx
                                      ? {
                                          ...w,
                                          slots: w.slots.filter(
                                            (_, si) => si !== sIdx,
                                          ),
                                        }
                                      : w,
                                  ),
                                }))
                              }
                              className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-signal disabled:opacity-30"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </section>
              )}

              {/* Multi-Mode DMX Assembly */}
              <section className="bg-pitch border border-steel/70 rounded p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fog">
                    DMX Modes ({spec.modes.length})
                  </h3>
                  <button
                    type="button"
                    data-testid="creator-add-mode-btn"
                    onClick={addMode}
                    className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-xs text-mist hover:border-ember"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Mode</span>
                  </button>
                </div>

                <div className="flex flex-col gap-2">
                  {spec.modes.map((mode, mIdx) => (
                    <div
                      key={mIdx}
                      className="bg-ink border border-steel/70 rounded p-2.5 flex flex-col gap-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          aria-label={`Mode ${mIdx + 1} Name`}
                          value={mode.name}
                          onChange={(e) =>
                            updateMode(mIdx, { name: e.target.value })
                          }
                          className="h-7 flex-1 min-w-[140px] px-2 rounded border border-steel bg-pitch text-xs text-frost"
                        />
                        <input
                          type="text"
                          aria-label={`Mode ${mIdx + 1} Short Name`}
                          placeholder="Short (e.g. 6ch)"
                          value={mode.short_name}
                          onChange={(e) =>
                            updateMode(mIdx, { short_name: e.target.value })
                          }
                          className="h-7 w-24 px-2 rounded border border-steel bg-pitch font-mono text-xs text-mist"
                        />
                        {spec.matrix?.enabled && templateChannelNames.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              updateMode(mIdx, {
                                entries: [
                                  ...mode.entries,
                                  {
                                    kind: "matrix_block",
                                    repeat_for:
                                      spec.matrix?.repeat_for ?? "eachPixelABC",
                                    channel_order:
                                      spec.matrix?.channel_order ?? "perPixel",
                                    template_channels: templateChannelNames,
                                  },
                                ],
                              })
                            }
                            className="h-7 inline-flex items-center gap-1 px-2 rounded border border-steel bg-pitch text-[11px] text-mist hover:border-ember"
                          >
                            <Layers className="w-3 h-3" />
                            <span>+ Matrix Block</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={spec.modes.length <= 1}
                          onClick={() => removeMode(mIdx)}
                          className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-signal disabled:opacity-30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {mode.entries.map((entry, eIdx) => (
                          <div
                            key={eIdx}
                            className="h-7 inline-flex items-center gap-1.5 px-2 rounded border border-steel bg-pitch font-mono text-[11px] text-mist"
                          >
                            <span>
                              {entry.kind === "channel"
                                ? entry.name
                                : `Matrix (${entry.template_channels.length}ch × ${spec.matrix?.pixel_count[0] ?? 1}×${spec.matrix?.pixel_count[1] ?? 1})`}
                            </span>
                            <button
                              type="button"
                              aria-label="Remove mode entry"
                              onClick={() =>
                                updateMode(mIdx, {
                                  entries: mode.entries.filter(
                                    (_, i) => i !== eIdx,
                                  ),
                                })
                              }
                              className="text-fog hover:text-signal"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        {selectableChannelNames.length > 0 && (
                          <select
                            aria-label={`Add channel to ${mode.name}`}
                            value=""
                            onChange={(e) => {
                              if (!e.target.value) return;
                              updateMode(mIdx, {
                                entries: [
                                  ...mode.entries,
                                  { kind: "channel", name: e.target.value },
                                ],
                              });
                            }}
                            className="h-7 px-2 rounded border border-steel bg-pitch text-[11px] text-fog"
                          >
                            <option value="">+ Channel…</option>
                            {selectableChannelNames.map((cn) => (
                              <option key={cn} value={cn}>
                                {cn}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </ScrollArea>

        {/* Right Live Rust DMX Channel Map */}
        <aside className="bg-slate-dark border border-steel rounded-panel p-3 flex flex-col gap-2.5 overflow-hidden">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-frost">
              Live DMX Channel Map
            </h3>
            {compiled?.valid ? (
              <span
                data-testid="creator-validation-badge"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-pine/60 bg-pine/20 font-mono text-[10px] text-frost"
              >
                <CheckCircle2 className="w-3 h-3 text-pine" />
                <span>OFL VALID</span>
              </span>
            ) : (
              <span
                data-testid="creator-validation-badge"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-signal bg-signal/20 font-mono text-[10px] text-frost"
              >
                <AlertTriangle className="w-3 h-3 text-signal" />
                <span>{compiled?.issues.length ?? 0} ISSUES</span>
              </span>
            )}
          </div>

          {compiled && !compiled.valid && (
            <ScrollArea className="bg-pitch border border-signal/70 rounded p-2 flex flex-col gap-1 max-h-36">
              {compiled.issues.map((iss, i) => (
                <div key={i} className="font-mono text-[10px] text-frost">
                  <span className="text-signal">{iss.instance_path}:</span>{" "}
                  {iss.message}
                </div>
              ))}
            </ScrollArea>
          )}

          {previewModes.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {previewModes.map((m, i) => (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => setSelectedPreviewModeIdx(i)}
                  className={`h-7 inline-flex items-center justify-center px-2 rounded border font-mono text-[11px] ${
                    i === (activePreviewMode ? previewModes.indexOf(activePreviewMode) : 0)
                      ? "border-ember bg-ember text-frost"
                      : "border-steel bg-ink text-fog hover:text-mist"
                  }`}
                >
                  {m.short_name && m.short_name !== `${m.channel_count}ch`
                    ? `${m.short_name} (${m.channel_count}ch)`
                    : `${m.channel_count}ch`}
                </button>
              ))}
            </div>
          )}

          <ScrollArea className="flex-1 min-h-0 border border-steel/60 rounded bg-pitch">
            {activePreviewMode ? (
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-ink border-b border-steel/70 font-mono text-[10px] text-fog">
                  <tr>
                    <th className="py-1.5 px-2">Ch</th>
                    <th className="py-1.5 px-2">Name</th>
                    <th className="py-1.5 px-2">Trait</th>
                    <th className="py-1.5 px-2 text-right">Def</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-steel/40 text-[11px]">
                  {activePreviewMode.channels.map((ch) => (
                    <tr key={ch.channel_number} className="hover:bg-ink/60">
                      <td className="py-1 px-2 font-mono text-ember">
                        {ch.channel_number}
                      </td>
                      <td className="py-1 px-2 text-mist truncate max-w-[120px]">
                        {ch.name}
                      </td>
                      <td className="py-1 px-2 font-mono text-[10px] text-fog">
                        {formatChannelRoleLabel(ch.role)}
                      </td>
                      <td className="py-1 px-2 font-mono text-[10px] text-fog text-right">
                        {ch.default_value}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="p-4 text-center text-xs text-fog">
                Fix schema issues to preview expanded DMX channels.
              </div>
            )}
          </ScrollArea>
        </aside>
      </div>

      <ConfirmModal
        open={confirmBackOpen}
        title="Discard Unsaved Fixture Changes?"
        message="You have unsaved changes in the Fixture Creator. Return to the Fixtures library and discard them?"
        confirmLabel="Discard Changes"
        destructive
        onCancel={() => setConfirmBackOpen(false)}
        onConfirm={() => {
          setConfirmBackOpen(false);
          onBack();
        }}
      />
    </div>
  );
}
