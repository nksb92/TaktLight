import {
ChevronDown,
Keyboard,
Layers,
Pause,
Plus,
Radio
} from "lucide-react";
import { useTaktStore } from "../../store/useTaktStore";
import {
ENERGY_TIERS,
type EnergyTier,
formatEnergyTierShortLabel
} from "../../lib/liveControlLogic";
import { extractDroppedAudioPaths } from "../../lib/timelineLogic";
import {
BANK_COLOR_ROLE_BADGE,
BANK_ENERGY_BADGE
} from "./sceneFxHelpers";
import { useSceneTileRenderer } from "./SceneTile";
import type { SceneFxEditorApi } from "./useSceneFxEditor";

function StudioQuickMapButtons() {
  const fohShowLock = useTaktStore((s) => s.fohShowLock);
  const mappingOverlayMode = useTaktStore((s) => s.mappingOverlayMode);
  const setMappingOverlayMode = useTaktStore((s) => s.setMappingOverlayMode);
  const setSelectedMappingTarget = useTaktStore(
    (s) => s.setSelectedMappingTarget,
  );
  const setMidiLearnTarget = useTaktStore((s) => s.setMidiLearnTarget);

  return (
    <div className="ml-auto inline-flex items-center gap-1">
      <button
        type="button"
        data-testid="studio-key-map-btn"
        disabled={fohShowLock}
        aria-pressed={mappingOverlayMode === "key"}
        onClick={() => {
          const next = mappingOverlayMode === "key" ? "off" : "key";
          setMappingOverlayMode(next);
          setSelectedMappingTarget(null);
          if (next === "key") void setMidiLearnTarget(null);
        }}
        title="1-click Key Quick-Mapping (click any Scene, press a key; Delete/Backspace clears; Esc exits)"
        className={`h-6 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] font-semibold transition-colors disabled:opacity-40 ${
          mappingOverlayMode === "key"
            ? "bg-ember/25 border-ember text-frost"
            : "bg-ink border-steel text-fog hover:text-mist hover:border-fog"
        }`}
      >
        <Keyboard className="w-3 h-3" />
        KEY
      </button>
      <button
        type="button"
        data-testid="studio-midi-map-btn"
        disabled={fohShowLock}
        aria-pressed={mappingOverlayMode === "midi"}
        onClick={() => {
          const next = mappingOverlayMode === "midi" ? "off" : "midi";
          setMappingOverlayMode(next);
          setSelectedMappingTarget(null);
          if (next === "off") void setMidiLearnTarget(null);
        }}
        title="1-click MIDI Quick-Mapping (click any Scene, move a MIDI pad/control; Esc exits)"
        className={`h-6 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] font-semibold transition-colors disabled:opacity-40 ${
          mappingOverlayMode === "midi"
            ? "bg-ember/25 border-ember text-frost"
            : "bg-ink border-steel text-fog hover:text-mist hover:border-fog"
        }`}
      >
        <Radio className="w-3 h-3" />
        MIDI
      </button>
    </div>
  );
}

export function SceneBankGrid({ editor }: { editor: SceneFxEditorApi }) {
  const {
    multiSelectedSceneIds,
    stackableBanks,
    bankColors,
    bankEnergyTiers,
    autopilotColorBanks,
    draggingSceneId,
    studioBlindMode,
    setStudioBlindMode,
    releaseBankScenes,
    createQuickSceneInBank,
    createSceneBank,
    reorderSceneBanks,
    renameSceneBank,
    setBankAutoPilotRole,
    batchUpdateSelectedScenes,
    DEFAULT_BANK_COL_WIDTH_PX,
    bankColWidthPx,
    updateBankColWidth,
    selectedBankFilter,
    setSelectedBankFilter,
    renamingBank,
    setRenamingBank,
    renameBankValue,
    setRenameBankValue,
    draggingBank,
    setDraggingBank,
    dragOverBank,
    setDragOverBank,
    dragOverSceneBank,
    setDragOverSceneBank,
    setBankContextMenu,
    setInspectorRailTab,
    studioAudioDragOver,
    setStudioAudioDragOver,
    batchFadeIn,
    setBatchFadeIn,
    batchFadeOut,
    setBatchFadeOut,
    batchPriority,
    setBatchPriority,
    allBanks,
    bankedColumns,
    handleStudioAudioFileDrop,
  } = editor;
  const renderSceneTile = useSceneTileRenderer(editor);
  return (
    <>
        <section
          data-testid="daslight-scene-banks"
          onDragOver={(e) => {
            const types = e.dataTransfer?.types;
            if (types?.includes("Files") || types?.includes("text/uri-list")) {
              e.preventDefault();
              setStudioAudioDragOver(true);
            }
          }}
          onDragLeave={() => setStudioAudioDragOver(false)}
          onDrop={(e) => {
            setStudioAudioDragOver(false);
            const droppedFile = e.dataTransfer?.files?.[0] ?? null;
            const droppedPaths = extractDroppedAudioPaths(e.dataTransfer);
            if (droppedFile && /\.(wav|mp3|flac|ogg|m4a|aac|opus|aif|aiff)$/i.test(droppedFile.name)) {
              e.preventDefault();
              void handleStudioAudioFileDrop(droppedFile, null);
            } else if (droppedPaths.length > 0) {
              e.preventDefault();
              void handleStudioAudioFileDrop(null, droppedPaths[0]);
            }
          }}
          className={`flex-1 min-w-0 bg-slate-dark border rounded flex flex-col min-h-0 overflow-hidden transition-colors ${
            studioAudioDragOver ? "border-cobalt ring-2 ring-inset ring-cobalt/60" : "border-steel"
          }`}
        >
          {/* Daslight Bank Tabs Strip */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-pitch border-b border-steel px-2 py-1">
            <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] w-full">
              <button
                type="button"
                aria-pressed={selectedBankFilter === "all"}
                onClick={() => setSelectedBankFilter("all")}
                className={`h-6 inline-flex items-center justify-center px-2 rounded border transition-colors ${
                  selectedBankFilter === "all"
                    ? "bg-ink text-frost border-amber-400/80 font-semibold"
                    : "bg-slate-dark text-fog border-steel hover:text-mist"
                }`}
              >
                All ({allBanks.length})
              </button>
              {allBanks.map((b) => {
                const tabColor = bankColors[b];
                return (
                <button
                  key={b}
                  type="button"
                  data-testid={`bank-tab-${b}`}
                  data-bank-drop-target={b}
                  draggable
                  onPointerEnter={() => {
                    if (draggingSceneId) setDragOverSceneBank(b);
                  }}
                  onPointerLeave={(e) => {
                    if (
                      dragOverSceneBank === b &&
                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                    ) {
                      setDragOverSceneBank(null);
                    }
                  }}
                  onDragStart={(e) => {
                    setDraggingBank(b);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("application/x-taktlight-bank", b);
                  }}
                  onDragOver={(e) => {
                    if (
                      draggingBank ||
                      e.dataTransfer.types.includes(
                        "application/x-taktlight-bank",
                      )
                    ) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverBank !== b) setDragOverBank(b);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverBank === b) setDragOverBank(null);
                  }}
                  onDrop={(e) => {
                    const srcBank =
                      draggingBank ||
                      e.dataTransfer.getData("application/x-taktlight-bank");
                    if (srcBank) {
                      e.preventDefault();
                      e.stopPropagation();
                      reorderSceneBanks(srcBank, b);
                    }
                    setDraggingBank(null);
                    setDragOverBank(null);
                  }}
                  onDragEnd={() => {
                    setDraggingBank(null);
                    setDragOverBank(null);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setBankContextMenu({
                      bank: b,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  aria-pressed={selectedBankFilter === b}
                  onClick={() => setSelectedBankFilter(b)}
                  title={`Filter by ${b} (drag to reorder · right-click for options)`}
                  style={
                    tabColor
                      ? {
                          borderColor:
                            selectedBankFilter === b ? tabColor : `${tabColor}77`,
                          backgroundColor:
                            selectedBankFilter === b ? `${tabColor}24` : undefined,
                        }
                      : undefined
                  }
                  className={`h-6 px-2.5 rounded border transition-colors inline-flex items-center justify-center gap-1.5 cursor-grab active:cursor-grabbing ${
                    selectedBankFilter === b
                      ? "bg-ink text-frost border-amber-400 font-semibold"
                      : "bg-slate-dark text-mist border-steel hover:border-fog"
                  } ${
                    (dragOverBank === b && draggingBank !== b) ||
                    (draggingSceneId && dragOverSceneBank === b)
                      ? "ring-2 ring-ember border-ember"
                      : ""
                  } ${draggingBank === b ? "opacity-50" : ""}`}
                >
                  {tabColor && (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: tabColor }}
                    />
                  )}
                  <span>{b}</span>
                  {stackableBanks[b] && (
                    <Layers className="w-2.5 h-2.5 text-plum" />
                  )}
                </button>
                );
              })}

              {/* Compact + Button to Instantly Create New Bank */}
              <button
                type="button"
                data-testid="open-add-bank-btn"
                onClick={() => {
                  let n = allBanks.length + 1;
                  while (allBanks.includes(`Bank ${n}`)) n += 1;
                  createSceneBank(`Bank ${n}`);
                }}
                title="Add Bank (double-click bank name to rename)"
                className="h-6 w-6 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-ember"
              >
                <Plus className="w-3 h-3" />
              </button>

              {/* Ableton-Style 1-Click KEY & MIDI Quick-Mapping Toggles (#82) */}
              <StudioQuickMapButtons />

              {/* Studio BLIND Preview Toggle */}
              <button
                type="button"
                data-testid="studio-blind-mode-btn"
                aria-pressed={studioBlindMode}
                onClick={() => setStudioBlindMode(!studioBlindMode)}
                title="Studio BLIND Preview: auto-play clicked scenes locally even when TX output is ON"
                className={`h-6 inline-flex items-center justify-center px-2 rounded border font-mono text-[10px] font-semibold transition-colors ${
                  studioBlindMode
                    ? "bg-plum/25 border-plum text-frost"
                    : "bg-ink border-steel text-fog hover:text-mist hover:border-fog"
                }`}
              >
                BLIND
              </button>
            </div>
          </div>

          {/* Multi-Select Batch Edit Toolbar */}
          {multiSelectedSceneIds.length > 1 && (
            <div
              data-testid="batch-scene-toolbar"
              className="shrink-0 bg-cobalt/15 border-b border-cobalt px-2.5 py-1.5 flex flex-wrap items-center gap-2 text-xs font-mono"
            >
              <span className="text-frost font-semibold">
                {multiSelectedSceneIds.length} Selected:
              </span>
              <label className="flex items-center gap-1 text-fog">
                <span>In</span>
                <input
                  aria-label="Batch Fade In"
                  type="number"
                  min={0}
                  step={0.1}
                  value={batchFadeIn}
                  onChange={(e) => setBatchFadeIn(Number(e.target.value) || 0)}
                  className="h-6 w-14 bg-ink border border-steel rounded px-1.5 text-frost"
                />
              </label>
              <label className="flex items-center gap-1 text-fog">
                <span>Out</span>
                <input
                  aria-label="Batch Fade Out"
                  type="number"
                  min={0}
                  step={0.1}
                  value={batchFadeOut}
                  onChange={(e) => setBatchFadeOut(Number(e.target.value) || 0)}
                  className="h-6 w-14 bg-ink border border-steel rounded px-1.5 text-frost"
                />
              </label>
              <label className="flex items-center gap-1 text-fog">
                <span>Priority</span>
                <input
                  aria-label="Batch Priority"
                  type="number"
                  min={0}
                  max={255}
                  value={batchPriority}
                  onChange={(e) =>
                    setBatchPriority(Number(e.target.value) || 0)
                  }
                  className="h-6 w-14 bg-ink border border-steel rounded px-1.5 text-frost"
                />
              </label>
              <button
                type="button"
                data-testid="apply-batch-scene-btn"
                onClick={() =>
                  void batchUpdateSelectedScenes({
                    fade_in_sec: batchFadeIn,
                    fade_out_sec: batchFadeOut,
                    priority: batchPriority,
                  })
                }
                className="h-6 inline-flex items-center justify-center px-2.5 rounded bg-cobalt text-frost font-semibold"
              >
                Apply
              </button>
            </div>
          )}

          {/* Horizontal Bank Columns Canvas (No Separate Overlays Column) */}
          <div className="flex-1 min-h-0 overflow-auto p-2 flex flex-wrap items-start gap-2 bg-pitch">
            {bankedColumns.map(([bName, scenesInBank]) => {
              const isStackable = Boolean(stackableBanks[bName]);
              const bankColor = bankColors[bName];
              return (
                <div
                  key={bName}
                  data-testid={`bank-column-${bName}`}
                  data-bank-drop-target={bName}
                  onPointerEnter={() => {
                    if (draggingSceneId) setDragOverSceneBank(bName);
                  }}
                  style={
                    bankColor
                      ? {
                          width: `${bankColWidthPx}px`,
                          borderColor: `${bankColor}55`,
                          borderTopColor: bankColor,
                        }
                      : { width: `${bankColWidthPx}px` }
                  }
                  onDragOver={(e) => {
                    if (
                      draggingBank ||
                      e.dataTransfer.types.includes(
                        "application/x-taktlight-bank",
                      )
                    ) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverBank !== bName) setDragOverBank(bName);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (
                      !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                      dragOverBank === bName
                    ) {
                      setDragOverBank(null);
                    }
                  }}
                  onPointerLeave={(e) => {
                    if (
                      dragOverSceneBank === bName &&
                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                    ) {
                      setDragOverSceneBank(null);
                    }
                  }}
                  onDrop={(e) => {
                    const srcBank =
                      draggingBank ||
                      e.dataTransfer.getData("application/x-taktlight-bank");
                    if (srcBank) {
                      e.preventDefault();
                      e.stopPropagation();
                      reorderSceneBanks(srcBank, bName);
                    }
                    setDraggingBank(null);
                    setDragOverBank(null);
                  }}
                  className={`relative min-h-[150px] bg-slate-dark border border-steel border-t-2 border-t-amber-400/90 rounded flex flex-col overflow-hidden shrink-0 transition-opacity ${
                    (dragOverBank === bName && draggingBank !== bName) ||
                    (draggingSceneId && dragOverSceneBank === bName)
                      ? "ring-2 ring-ember border-ember"
                      : ""
                  } ${draggingBank === bName ? "opacity-50" : ""}`}
                >
                  {/* Bank Header (Drag to reorder · Right-click for Stackable / Rename / Delete) */}
                  <div
                    data-testid={`bank-header-${bName}`}
                    draggable={renamingBank !== bName}
                    onDragStart={(e) => {
                      if (renamingBank === bName) {
                        e.preventDefault();
                        return;
                      }
                      setDraggingBank(bName);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData(
                        "application/x-taktlight-bank",
                        bName,
                      );
                    }}
                    onDragEnd={() => {
                      setDraggingBank(null);
                      setDragOverBank(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setBankContextMenu({
                        bank: bName,
                        x: e.clientX,
                        y: e.clientY,
                      });
                    }}
                    title="Drag to reorder bank · Right-click for Bank Options"
                    style={
                      bankColor
                        ? {
                            backgroundColor: `${bankColor}1A`,
                            borderBottomColor: `${bankColor}44`,
                          }
                        : undefined
                    }
                    className="bg-slate border-b border-steel/70 px-2 py-1 flex flex-col gap-1 cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-center justify-between gap-1">
                      {renamingBank === bName ? (
                        <input
                          aria-label={`Rename bank ${bName}`}
                          type="text"
                          value={renameBankValue}
                          onChange={(e) => setRenameBankValue(e.target.value)}
                          onBlur={() => {
                            void renameSceneBank(bName, renameBankValue);
                            setRenamingBank(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void renameSceneBank(bName, renameBankValue);
                              setRenamingBank(null);
                            } else if (e.key === "Escape") {
                              setRenamingBank(null);
                            }
                          }}
                          autoFocus
                          className="w-full bg-ink border border-ember rounded px-1 py-0.5 text-xs font-mono text-frost"
                        />
                      ) : (
                        <div className="flex items-center gap-1 min-w-0">
                          {bankColor && (
                            <span
                              data-testid={`bank-color-dot-${bName}`}
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: bankColor }}
                            />
                          )}
                          <span
                            data-testid={`bank-name-${bName}`}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setRenamingBank(bName);
                              setRenameBankValue(bName);
                            }}
                            title="Double-click to rename bank"
                            className="font-sans text-xs font-semibold text-frost truncate cursor-text"
                          >
                            {bName}
                          </span>
                          {isStackable && (
                            <span
                              data-testid={`bank-stack-badge-${bName}`}
                              className="px-1 py-0.2 rounded bg-plum/25 border border-plum/60 font-mono text-[8px] text-plum shrink-0"
                            >
                              STACK
                            </span>
                          )}
                          {(bankEnergyTiers[bName] ||
                            autopilotColorBanks.includes(bName)) && (
                            <button
                              type="button"
                              data-testid={`bank-energy-badge-${bName}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                const cycle: (EnergyTier | "color" | null)[] = [
                                  ...ENERGY_TIERS,
                                  "color",
                                  null,
                                ];
                                const cur: EnergyTier | "color" | null =
                                  autopilotColorBanks.includes(bName)
                                    ? "color"
                                    : (bankEnergyTiers[bName] ?? null);
                                const idx = cycle.indexOf(cur);
                                const next = cycle[(idx + 1) % cycle.length];
                                setBankAutoPilotRole(bName, next);
                              }}
                              title={
                                autopilotColorBanks.includes(bName)
                                  ? "Auto-Pilot Role: Color Layer (click to cycle, right-click bank to change)"
                                  : `Auto-Pilot Role: ${formatEnergyTierShortLabel(bankEnergyTiers[bName])} FX (click to cycle, right-click bank to change)`
                              }
                              className={`px-1 py-0.2 rounded border font-mono text-[8px] font-semibold uppercase shrink-0 ${
                                autopilotColorBanks.includes(bName)
                                  ? BANK_COLOR_ROLE_BADGE
                                  : BANK_ENERGY_BADGE[bankEnergyTiers[bName]]
                              }`}
                            >
                              {autopilotColorBanks.includes(bName)
                                ? "COL"
                                : formatEnergyTierShortLabel(
                                    bankEnergyTiers[bName],
                                  )}
                            </button>
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        data-testid={`bank-menu-btn-${bName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setBankContextMenu({
                            bank: bName,
                            x: rect.left,
                            y: rect.bottom + 4,
                          });
                        }}
                        title="Bank Options (Recolor, Stackable, Rename, Delete)"
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink shrink-0"
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Mini Bank Transport Strip: Pause/Stop All + Quick Add Scene */}
                    <div className="flex items-center justify-between gap-1 pt-0.5 border-t border-steel/40">
                      <button
                        type="button"
                        onClick={() => void releaseBankScenes(bName)}
                        title={`Stop active scenes in ${bName}`}
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-fog hover:text-frost hover:bg-ink"
                      >
                        <Pause className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        data-testid={`quick-add-scene-${bName}`}
                        onClick={() => {
                          setInspectorRailTab("fx");
                          void createQuickSceneInBank(bName);
                        }}
                        title={`Add Scene to ${bName}`}
                        className="h-5 w-5 inline-flex items-center justify-center rounded text-fog hover:text-ember hover:bg-ink"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Scene Tiles List */}
                  <div className="p-1.5 flex flex-col gap-1.5 flex-1">
                    {scenesInBank.length === 0 ? (
                      <div className="font-mono text-[10px] text-fog py-4 text-center">
                        Empty
                      </div>
                    ) : (
                      scenesInBank.map((sc) => renderSceneTile(sc, bankColor))
                    )}
                  </div>
                  {/* Bank Column Drag-Resize Handle (#70) */}
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${bName} column width`}
                    data-testid={`bank-resize-${bName}`}
                    title="Drag to resize bank columns · Double-click to reset"
                    onDoubleClick={() =>
                      updateBankColWidth(DEFAULT_BANK_COL_WIDTH_PX)
                    }
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const startX = e.clientX;
                      const startWidth = bankColWidthPx;
                      const onMove = (ev: PointerEvent) => {
                        updateBankColWidth(startWidth + (ev.clientX - startX));
                      };
                      const onUp = () => {
                        window.removeEventListener("pointermove", onMove);
                        window.removeEventListener("pointerup", onUp);
                      };
                      window.addEventListener("pointermove", onMove);
                      window.addEventListener("pointerup", onUp);
                    }}
                    className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-ember/60 transition-colors"
                  />
                </div>
              );
            })}
          </div>
        </section>
    </>
  );
}
