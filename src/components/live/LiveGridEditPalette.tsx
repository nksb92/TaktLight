import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  GripVertical,
  Plus,
  Search,
  Sliders,
  Square,
  Tag,
  Trash2,
  Type,
} from "lucide-react";
import { useMemo, useState } from "react";
import type {
  LiveFaderDef,
  LiveLabelAlign,
  LiveLabelFontSize,
  LiveTabDef,
  LiveTabItemDef,
  LiveTabTriggerMode,
} from "../../lib/liveControlLogic";
import { getEffectiveTileKind } from "../../lib/liveGridLogic";
import type { SceneDef } from "../../lib/mixerLogic";
import { Switch } from "../Switch";
import { ScrollArea } from "../ui";

const ACCENT_SWATCHES = [
  { label: "Default", hex: null },
  { label: "Ember", hex: "#FF5500" },
  { label: "Cobalt", hex: "#2255AA" },
  { label: "Plum", hex: "#8833AA" },
  { label: "Pine", hex: "#1E6B35" },
  { label: "Signal", hex: "#CC0000" },
] as const;

const BG_SWATCHES = [
  { label: "Default", hex: undefined },
  { label: "Pitch", hex: "#0D1117" },
  { label: "Ink", hex: "#1A2030" },
  { label: "Slate", hex: "#1A2535" },
  { label: "Ember Tint", hex: "rgba(255,85,0,0.18)" },
  { label: "Cobalt Tint", hex: "rgba(34,85,170,0.22)" },
] as const;

export const LIVE_PALETTE_DRAG_MIME = "application/x-taktlight-live-tile";

export type LivePaletteDragPayload =
  | { kind: "scene"; sceneId: string }
  | { kind: "label" }
  | { kind: "fader"; faderId?: string };

export interface LiveGridEditPaletteProps {
  page: LiveTabDef;
  scenes: readonly SceneDef[];
  bankColors: Record<string, string>;
  liveFaders: readonly LiveFaderDef[];
  selectedItem: LiveTabItemDef | null;
  onToggleAutoAppend: (enabled: boolean) => void;
  onPlaceScene: (sceneId: string) => void;
  onPlaceAllUnplacedScenes: () => void;
  onPlaceLabel: () => void;
  onAddNewFader: () => void;
  onPlaceExistingFader: (faderId: string) => void;
  onUpdateItem: (item: LiveTabItemDef) => void;
  onRemoveItem: (itemId: string) => void;
  onConvertSceneTileToFader: (item: LiveTabItemDef) => void;
  onConvertFaderTileToScene: (item: LiveTabItemDef) => void;
  onEditFaderDef: (fader: LiveFaderDef) => void;
}

export function LiveGridEditPalette({
  page,
  scenes,
  bankColors,
  liveFaders,
  selectedItem,
  onToggleAutoAppend,
  onPlaceScene,
  onPlaceAllUnplacedScenes,
  onPlaceLabel,
  onAddNewFader,
  onPlaceExistingFader,
  onUpdateItem,
  onRemoveItem,
  onConvertSceneTileToFader,
  onConvertFaderTileToScene,
  onEditFaderDef,
}: LiveGridEditPaletteProps) {
  const [search, setSearch] = useState("");
  const [bankFilter, setBankFilter] = useState<string>("__all__");

  const banks = useMemo(() => {
    const set = new Set<string>();
    for (const sc of scenes) {
      set.add(sc.bank?.trim() || "Overlay");
    }
    return Array.from(set);
  }, [scenes]);

  const placedSceneIds = useMemo(() => {
    const set = new Set<string>();
    for (const it of page.items) {
      if (getEffectiveTileKind(it) === "scene" && it.scene_id) {
        set.add(it.scene_id);
      }
    }
    return set;
  }, [page.items]);

  const placedFaderIds = useMemo(() => {
    const set = new Set<string>();
    for (const it of page.items) {
      if (getEffectiveTileKind(it) === "fader" && it.fader_id) {
        set.add(it.fader_id);
      }
    }
    return set;
  }, [page.items]);

  const unplacedSceneCount = useMemo(
    () => scenes.filter((sc) => !placedSceneIds.has(sc.id)).length,
    [scenes, placedSceneIds],
  );

  const unplacedFaders = useMemo(
    () => liveFaders.filter((f) => !placedFaderIds.has(f.id)),
    [liveFaders, placedFaderIds],
  );

  const filteredScenes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scenes.filter((sc) => {
      const bank = sc.bank?.trim() || "Overlay";
      if (bankFilter !== "__all__" && bank !== bankFilter) return false;
      if (!q) return true;
      return (
        sc.name.toLowerCase().includes(q) || bank.toLowerCase().includes(q)
      );
    });
  }, [scenes, bankFilter, search]);

  const startDrag = (e: React.DragEvent, payload: LivePaletteDragPayload) => {
    e.dataTransfer.setData(LIVE_PALETTE_DRAG_MIME, JSON.stringify(payload));
    e.dataTransfer.effectAllowed = "copy";
  };

  const selectedKind = selectedItem ? getEffectiveTileKind(selectedItem) : null;
  const selectedFaderDef =
    selectedKind === "fader" && selectedItem?.fader_id
      ? liveFaders.find((f) => f.id === selectedItem.fader_id) ?? null
      : null;

  return (
    <aside
      data-testid="live-grid-edit-palette"
      aria-label="Live Grid Edit Palette"
      className="w-[268px] shrink-0 border-l border-steel bg-pitch flex flex-col min-h-0 overflow-hidden"
    >
      {/* Page Auto-Append Setting */}
      <div className="px-2.5 py-2 border-b border-steel/70 flex items-center justify-between gap-2 shrink-0">
        <span className="font-mono text-[10px] text-mist uppercase tracking-wider">
          Auto-add new scenes
        </span>
        <Switch
          testId="live-page-auto-append-switch"
          ariaLabel="Auto-add new Studio scenes to this page"
          checked={Boolean(page.auto_append_scenes)}
          onChange={onToggleAutoAppend}
        />
      </div>

      {/* Add Controls: Label & Fader */}
      <div className="px-2.5 py-2 border-b border-steel/70 flex flex-col gap-1.5 shrink-0">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fog">
          Add Controls
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            draggable
            data-testid="live-palette-add-label-btn"
            onDragStart={(e) => startDrag(e, { kind: "label" })}
            onClick={onPlaceLabel}
            className="h-8 px-2 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[10px] font-semibold uppercase inline-flex items-center justify-center gap-1.5 cursor-grab active:cursor-grabbing transition-colors"
          >
            <Type className="w-3.5 h-3.5 text-ember shrink-0" />
            <span>Label</span>
          </button>
          <button
            type="button"
            draggable
            data-testid="live-palette-add-fader-btn"
            onDragStart={(e) => startDrag(e, { kind: "fader" })}
            onClick={onAddNewFader}
            className="h-8 px-2 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[10px] font-semibold uppercase inline-flex items-center justify-center gap-1.5 cursor-grab active:cursor-grabbing transition-colors"
          >
            <Sliders className="w-3.5 h-3.5 text-ember shrink-0" />
            <span>Fader</span>
          </button>
        </div>

        {unplacedFaders.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {unplacedFaders.map((f) => (
              <button
                key={f.id}
                type="button"
                draggable
                data-testid={`live-palette-reuse-fader-${f.id}`}
                onDragStart={(e) =>
                  startDrag(e, { kind: "fader", faderId: f.id })
                }
                onClick={() => onPlaceExistingFader(f.id)}
                className="h-6 px-2 rounded border border-steel bg-slate-dark hover:border-ember text-[10px] font-mono text-mist hover:text-frost inline-flex items-center gap-1 max-w-full"
              >
                <Plus className="w-2.5 h-2.5 text-ember shrink-0" />
                <span className="truncate">{f.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Existing Scenes Picker */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <div className="px-2.5 pt-2 pb-1.5 flex items-center justify-between gap-1 shrink-0">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fog">
            Existing Scenes ({filteredScenes.length})
          </span>
          {unplacedSceneCount > 0 && (
            <button
              type="button"
              data-testid="live-palette-place-unplaced-btn"
              onClick={onPlaceAllUnplacedScenes}
              className="h-5 px-1.5 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[9px] inline-flex items-center justify-center"
            >
              Place Unplaced ({unplacedSceneCount})
            </button>
          )}
        </div>

        <div className="px-2.5 pb-1.5 flex items-center gap-1 shrink-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3 h-3 text-fog absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="live-palette-scene-search"
              aria-label="Filter existing scenes"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search scenes…"
              className="w-full h-7 pl-6 pr-2 rounded border border-steel bg-ink font-sans text-xs text-frost placeholder:text-fog focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
            />
          </div>
          {banks.length > 1 && (
            <select
              aria-label="Filter scenes by bank"
              data-testid="live-palette-bank-filter"
              value={bankFilter}
              onChange={(e) => setBankFilter(e.target.value)}
              className="h-7 max-w-[96px] px-1.5 rounded border border-steel bg-ink font-mono text-[10px] text-mist focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
            >
              <option value="__all__">All</option>
              {banks.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          )}
        </div>

        <ScrollArea className="flex-1 min-h-0 px-2.5 pb-2">
          {filteredScenes.length === 0 ? (
            <p className="font-mono text-[10px] text-fog py-3">
              No matching scenes.
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              {filteredScenes.map((sc) => {
                const bank = sc.bank?.trim() || "Overlay";
                const color = bankColors[bank] ?? "#3366CC";
                const onPage = placedSceneIds.has(sc.id);
                return (
                  <button
                    key={sc.id}
                    type="button"
                    draggable
                    data-testid={`live-palette-scene-${sc.id}`}
                    onDragStart={(e) =>
                      startDrag(e, { kind: "scene", sceneId: sc.id })
                    }
                    onClick={() => onPlaceScene(sc.id)}
                    className="h-7 px-2 rounded border border-steel/80 bg-ink hover:border-ember text-left flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing transition-colors group"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <GripVertical className="w-3 h-3 text-fog shrink-0" />
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: color }}
                      />
                      <span className="font-sans text-xs text-frost truncate">
                        {sc.name}
                      </span>
                    </span>
                    <span className="flex items-center gap-1 shrink-0 font-mono text-[9px] text-fog">
                      {onPage && (
                        <Check className="w-3 h-3 text-ember" aria-label="On page" />
                      )}
                      <span className="truncate max-w-[54px]">{bank}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </div>

      {/* Inline Selected Tile Inspector */}
      {selectedItem && (
        <ScrollArea
          data-testid="live-tile-inspector"
          className="shrink-0 border-t border-steel bg-slate-dark p-2.5 max-h-[48%]"
          contentClassName="flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ember inline-flex items-center gap-1">
              <Tag className="w-3 h-3" />
              <span>
                {selectedKind === "label"
                  ? "Label Tile"
                  : selectedKind === "fader"
                    ? "Fader Tile"
                    : "Scene Tile"}
              </span>
            </span>
            <button
              type="button"
              data-testid="live-inspector-remove-tile-btn"
              onClick={() => onRemoveItem(selectedItem.id)}
              className="h-6 px-2 rounded border border-steel bg-ink hover:border-signal text-signal font-mono text-[10px] inline-flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              <span>Remove</span>
            </button>
          </div>

          {selectedKind === "label" && (
            <>
              <label className="flex flex-col gap-0.5">
                <span className="font-mono text-[9px] uppercase text-fog">
                  Text
                </span>
                <input
                  type="text"
                  data-testid="live-inspector-label-text"
                  value={selectedItem.label ?? ""}
                  onChange={(e) =>
                    onUpdateItem({
                      ...selectedItem,
                      label: e.target.value,
                    })
                  }
                  className="h-7 px-2 rounded border border-steel bg-ink font-sans text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
                />
              </label>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono text-[9px] uppercase text-fog">
                    Size
                  </span>
                  <div className="h-7 inline-flex items-center gap-0.5 px-0.5 rounded border border-steel bg-ink">
                    {(["sm", "md", "lg"] as LiveLabelFontSize[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        data-testid={`live-inspector-font-${sz}`}
                        onClick={() =>
                          onUpdateItem({ ...selectedItem, font_size: sz })
                        }
                        className={`flex-1 h-5 rounded font-mono text-[10px] uppercase inline-flex items-center justify-center ${
                          (selectedItem.font_size ?? "md") === sz
                            ? "bg-ember text-void font-semibold"
                            : "text-fog hover:text-frost"
                        }`}
                      >
                        {sz === "sm" ? "S" : sz === "lg" ? "L" : "M"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-0.5">
                  <span className="font-mono text-[9px] uppercase text-fog">
                    Align
                  </span>
                  <div className="h-7 inline-flex items-center gap-0.5 px-0.5 rounded border border-steel bg-ink">
                    {(
                      [
                        { id: "left", Icon: AlignLeft },
                        { id: "center", Icon: AlignCenter },
                        { id: "right", Icon: AlignRight },
                      ] as const
                    ).map(({ id, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        data-testid={`live-inspector-align-${id}`}
                        aria-label={`Align ${id}`}
                        onClick={() =>
                          onUpdateItem({
                            ...selectedItem,
                            align: id as LiveLabelAlign,
                          })
                        }
                        className={`flex-1 h-5 rounded inline-flex items-center justify-center ${
                          (selectedItem.align ?? "left") === id
                            ? "bg-ember text-void"
                            : "text-fog hover:text-frost"
                        }`}
                      >
                        <Icon className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <span className="font-mono text-[9px] uppercase text-fog">
                  Accent &amp; Tint
                </span>
                <div className="flex items-center gap-1">
                  {ACCENT_SWATCHES.map((sw) => (
                    <button
                      key={sw.label}
                      type="button"
                      title={`Accent: ${sw.label}`}
                      onClick={() =>
                        onUpdateItem({ ...selectedItem, color: sw.hex })
                      }
                      style={
                        sw.hex ? { backgroundColor: sw.hex } : undefined
                      }
                      className={`h-5 w-5 rounded border ${
                        selectedItem.color === sw.hex
                          ? "border-frost ring-1 ring-ember"
                          : "border-steel"
                      } ${!sw.hex ? "bg-ink" : ""}`}
                    />
                  ))}
                  <span className="text-steel mx-0.5">|</span>
                  {BG_SWATCHES.map((sw) => (
                    <button
                      key={sw.label}
                      type="button"
                      title={`Background: ${sw.label}`}
                      onClick={() =>
                        onUpdateItem({ ...selectedItem, bg_color: sw.hex })
                      }
                      style={
                        sw.hex ? { backgroundColor: sw.hex } : undefined
                      }
                      className={`h-5 w-5 rounded border ${
                        selectedItem.bg_color === sw.hex
                          ? "border-frost ring-1 ring-ember"
                          : "border-steel"
                      } ${!sw.hex ? "bg-pitch" : ""}`}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {selectedKind === "scene" && (
            <>
              <label className="flex flex-col gap-0.5">
                <span className="font-mono text-[9px] uppercase text-fog">
                  Custom Label
                </span>
                <input
                  type="text"
                  data-testid="live-inspector-scene-label"
                  value={selectedItem.label ?? ""}
                  placeholder="Inherit scene name"
                  onChange={(e) =>
                    onUpdateItem({
                      ...selectedItem,
                      label: e.target.value || null,
                    })
                  }
                  className="h-7 px-2 rounded border border-steel bg-ink font-sans text-xs text-frost placeholder:text-fog focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
                />
              </label>

              <div className="grid grid-cols-2 gap-1.5">
                <label className="flex flex-col gap-0.5">
                  <span className="font-mono text-[9px] uppercase text-fog">
                    Trigger
                  </span>
                  <select
                    data-testid="live-inspector-scene-trigger"
                    value={selectedItem.trigger_mode}
                    onChange={(e) =>
                      onUpdateItem({
                        ...selectedItem,
                        trigger_mode: e.target.value as LiveTabTriggerMode,
                      })
                    }
                    className="h-7 px-1.5 rounded border border-steel bg-ink font-mono text-[10px] text-frost"
                  >
                    <option value="inherit">Inherit</option>
                    <option value="latch">Latch</option>
                    <option value="flash">Flash</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5">
                  <span className="font-mono text-[9px] uppercase text-fog">
                    Page Key
                  </span>
                  <input
                    type="text"
                    data-testid="live-inspector-scene-hotkey"
                    maxLength={12}
                    placeholder="e.g. Q"
                    value={selectedItem.hotkey ?? ""}
                    onChange={(e) =>
                      onUpdateItem({
                        ...selectedItem,
                        hotkey: e.target.value.trim().toUpperCase() || null,
                      })
                    }
                    className="h-7 px-2 rounded border border-steel bg-ink font-mono text-xs text-frost placeholder:text-fog"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  {ACCENT_SWATCHES.map((sw) => (
                    <button
                      key={sw.label}
                      type="button"
                      title={`Accent: ${sw.label}`}
                      onClick={() =>
                        onUpdateItem({ ...selectedItem, color: sw.hex })
                      }
                      style={
                        sw.hex ? { backgroundColor: sw.hex } : undefined
                      }
                      className={`h-5 w-5 rounded border ${
                        selectedItem.color === sw.hex
                          ? "border-frost ring-1 ring-ember"
                          : "border-steel"
                      } ${!sw.hex ? "bg-ink" : ""}`}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  data-testid="live-inspector-convert-to-fader-btn"
                  onClick={() => onConvertSceneTileToFader(selectedItem)}
                  className="h-6 px-2 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[10px] inline-flex items-center gap-1"
                >
                  <Sliders className="w-3 h-3" />
                  <span>As Fader</span>
                </button>
              </div>
            </>
          )}

          {selectedKind === "fader" && selectedFaderDef && (
            <>
              <div className="font-sans text-xs text-frost font-semibold truncate">
                {selectedFaderDef.name}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="live-inspector-edit-fader-btn"
                  onClick={() => onEditFaderDef(selectedFaderDef)}
                  className="flex-1 h-7 px-2 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[10px] inline-flex items-center justify-center gap-1"
                >
                  <Sliders className="w-3 h-3" />
                  <span>Configure Fader…</span>
                </button>
                {selectedFaderDef.source.kind === "scene_intensity" && (
                  <button
                    type="button"
                    data-testid="live-inspector-convert-to-button-btn"
                    onClick={() => onConvertFaderTileToScene(selectedItem)}
                    className="h-7 px-2 rounded border border-steel bg-ink hover:border-ember text-mist hover:text-frost font-mono text-[10px] inline-flex items-center justify-center gap-1"
                  >
                    <Square className="w-3 h-3" />
                    <span>As Pad</span>
                  </button>
                )}
              </div>
            </>
          )}
        </ScrollArea>
      )}
    </aside>
  );
}
