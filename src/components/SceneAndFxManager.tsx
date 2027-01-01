import {
ArrowDown,
ArrowUp,
Link2,
Pencil,
Play,
Plus,
Sparkles,
Square,
Trash2
} from "lucide-react";
import { useState } from "react";
import {
computeTargetGizmoBounds,
type FxElementDef
} from "../lib/mixerLogic";
import { DEFAULT_STUDIO_LAYOUT,useTaktStore } from "../store/useTaktStore";
import { HelpTooltip } from "./HelpTooltip";
import { SplitHandle } from "./SplitHandle";
import { TimelineRightInspector } from "./TimelineRightInspector";
import { AudioMeterInspector } from "./fx/AudioMeterInspector";
import { ColorFxInspector } from "./fx/ColorFxInspector";
import { Curve1DInspector } from "./fx/Curve1DInspector";
import { FxPickerGrid } from "./fx/FxPickerGrid";
import { Motion2DInspector } from "./fx/Motion2DInspector";
import { SceneBankGrid } from "./fx/SceneBankGrid";
import { SceneBankOverlays } from "./fx/SceneBankOverlays";
import { ScenePropertiesAndSettings } from "./fx/ScenePropertiesAndSettings";
import { SceneSequenceEditor } from "./fx/SceneSequenceEditor";
import { SceneStackEditor } from "./fx/SceneStackEditor";
import { SpatialShader2DInspector } from "./fx/SpatialShader2DInspector";
import { StepChaseInspector } from "./fx/StepChaseInspector";
import { StepPhaserInspector } from "./fx/StepPhaserInspector";
import { StrobeInspector } from "./fx/StrobeInspector";
import {
classifySceneMode,
describeElementShort,
} from "./fx/sceneFxHelpers";
import { useSceneFxEditor } from "./fx/useSceneFxEditor";
import {
ContextMenu,
ContextMenuItem,
ContextMenuSeparator,
ScrollArea,
} from "./ui";

export { classifySceneMode };

export function SceneAndFxManager({
  hideUndoRedo: _hideUndoRedo = false,
  daslightUpper: _daslightUpper = true,
  liveBuskingMode = false,
  showInspector = true,
}: {
  hideUndoRedo?: boolean;
  daslightUpper?: boolean;
  liveBuskingMode?: boolean;
  showInspector?: boolean;
}) {
  const editor = useSceneFxEditor({ liveBuskingMode, showInspector });
  const [fxTabCtxMenu, setFxTabCtxMenu] = useState<{
    idx: number;
    x: number;
    y: number;
  } | null>(null);
  const {
    showState,
    fixtureDetailsCache,
    inspectorScrollRef,
    inspectorScrollTopRef,
    upsertFxBlock,
    upsertScene,
    triggerScene,
    releaseScene,
    makeFxBlockUniqueForScene,
    studioLayout,
    setStudioLayout,
    inspectorRailTab,
    setInspectorRailTab,
    fxPickerMode,
    setFxPickerMode,
    setFxAppendMode,
    activeElementIdx,
    setActiveElementIdx,
    setFxTargetGroup,
    darkHintDismissedForScene,
    setDarkHintDismissedForScene,
    selectedScene,
    selectedScenePrimaryBlock,
    proceduralElements,
    blockUsageCounts,
    currentSelectionTarget,
    effectiveSceneTarget,
    targetOptions,
    targetBeamCount,
    activeById,
    loadElementIntoEditor,
    removeActiveFxElement,
    moveActiveFxElement,
    showRightInspector,
  } = editor;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2">
      {/* Upper Split: Left = Bank Tabs + Columns (~80%), Right = FX Inspector + Tool Rail (~20%) */}
      <div className="flex-1 min-h-0 flex flex-col xl:flex-row gap-1.5 xl:gap-0 items-stretch">
        <SceneBankGrid editor={editor} />

        {/* RIGHT: DASLIGHT 5 SCENE / FX INSPECTOR + FAR-RIGHT TOOL RAIL */}
        {showRightInspector && (
          <>
            <SplitHandle
              orientation="vertical"
              testId="split-scene-inspector"
              ariaLabel="Resize Scene Banks and FX Inspector"
              className="hidden xl:flex"
              onDragDelta={(deltaPx) =>
                setStudioLayout({
                  inspectorWidthPx:
                    useTaktStore.getState().studioLayout.inspectorWidthPx -
                    deltaPx,
                })
              }
              onDoubleClick={() =>
                setStudioLayout({
                  inspectorWidthPx: DEFAULT_STUDIO_LAYOUT.inspectorWidthPx,
                })
              }
            />
            <section
              data-testid="daslight-fx-rack"
              style={{
                ["--inspector-w" as string]: `${studioLayout.inspectorWidthPx}px`,
              }}
              className="w-full xl:w-[var(--inspector-w)] shrink-0 bg-slate-dark border border-steel rounded-panel flex min-h-0 overflow-hidden"
            >
            {/* Inspector Main Body */}
            <div className="flex-1 min-w-0 flex flex-col min-h-0">
              {/* Inspector Top Scene Header */}
              <div className="h-8 shrink-0 bg-slate border-b border-steel px-2.5 flex items-center justify-between gap-2">
                <span className="font-sans text-xs font-semibold text-frost truncate">
                  {selectedScene ? selectedScene.name : "No Scene Selected"}
                </span>

                <div className="flex items-center gap-1 shrink-0">
                  {selectedScene &&
                    selectedScenePrimaryBlock &&
                    (blockUsageCounts[selectedScenePrimaryBlock.id] ?? 1) >
                      1 && (
                      <button
                        type="button"
                        data-testid="make-fx-block-unique-btn"
                        onClick={() =>
                          void makeFxBlockUniqueForScene(
                            selectedScene.id,
                            selectedScenePrimaryBlock.id,
                          )
                        }
                        className="h-6 inline-flex items-center justify-center gap-1 px-1.5 rounded bg-ink border border-pine text-pine font-mono text-[10px]"
                        title="Make FX Block Unique to this Scene"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>Unique</span>
                      </button>
                    )}

                  {selectedScene && (() => {
                    const selInst = activeById.get(selectedScene.id);
                    const isRun = Boolean(selInst && selInst.release_t_sec === null);
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          if (isRun) void releaseScene(selectedScene.id);
                          else void triggerScene(selectedScene.id);
                        }}
                        title={isRun ? "Stop Selected Scene" : "Play Selected Scene"}
                        className="h-6 w-6 inline-flex items-center justify-center rounded bg-ink border border-steel text-mist hover:border-ember"
                      >
                        {isRun ? (
                          <Square className="w-3 h-3 text-ember" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                      </button>
                    );
                  })()}
                </div>
              </div>

              {/* Always-Visible Scene Target Selector (#68: Current Selection / Use Selection + diff highlight) */}
              {selectedScene &&
                !selectedScene.timeline_ref &&
                !selectedScenePrimaryBlock?.elements.some(
                  (el) => el.kind === "scene_sequence" || el.kind === "scene_stack",
                ) && (() => {
                  const applySceneTarget = (nextTarget: string) => {
                    const resolved = nextTarget || "all";
                    setFxTargetGroup(resolved);
                    void upsertScene({
                      ...selectedScene,
                      target_group: resolved === "all" ? null : resolved,
                    });
                    if (selectedScenePrimaryBlock) {
                      const st = useTaktStore.getState();
                      const nextElements = st.gizmoAutoFit
                        ? selectedScenePrimaryBlock.elements.map((el) => {
                            if (el.kind !== "spatial_shader_2d") return el;
                            const b = computeTargetGizmoBounds({
                              compiledCells: st.compiledCells,
                              patch: st.showState.patch,
                              groups: st.showState.groups,
                              targetGroup: resolved,
                              fallbackFixtureIds: st.selectedFixtureIds,
                            });
                            return {
                              ...el,
                              center_x: b.centerX,
                              center_y: b.centerY,
                              box_half_x: b.boxHalfX,
                              box_half_y: b.boxHalfY,
                              spatial_freq: b.spatialFreq,
                            };
                          })
                        : selectedScenePrimaryBlock.elements;
                      void upsertFxBlock({
                        ...selectedScenePrimaryBlock,
                        target_group: resolved,
                        elements: nextElements,
                      });
                    }
                  };
                  const selectionDiffers = Boolean(
                    currentSelectionTarget &&
                      currentSelectionTarget.value !== effectiveSceneTarget,
                  );
                  return (
                    <div
                      data-testid="scene-target-bar"
                      data-selection-differs={selectionDiffers ? "true" : "false"}
                      className={`shrink-0 bg-pitch border-b px-2.5 py-1 flex items-center justify-between gap-1.5 font-mono text-[10px] transition-colors ${
                        selectionDiffers
                          ? "border-ember/80 bg-ember/10"
                          : "border-steel/70"
                      }`}
                    >
                      <span className="text-fog uppercase shrink-0 flex items-center gap-1">
                        <span>Target</span>
                        <HelpTooltip text="Selects which fixtures or group this scene drives. Updates both the Scene and its FX block." />
                      </span>
                      <select
                        aria-label="Scene Target"
                        data-testid="scene-target-select"
                        value={effectiveSceneTarget}
                        onChange={(e) => applySceneTarget(e.target.value)}
                        className={`flex-1 min-w-0 h-6 bg-ink border rounded px-1.5 text-[10px] text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember ${
                          selectionDiffers
                            ? "border-ember ring-1 ring-ember/50"
                            : "border-steel"
                        }`}
                      >
                        {targetOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <span
                        data-testid="scene-target-beam-count"
                        className="text-fog shrink-0"
                      >
                        {targetBeamCount}b
                      </span>
                    </div>
                  );
                })()}

              {/* Honest WYSIWYG Dark-Output Hint (#40, #41) */}
              {selectedScene &&
                !selectedScene.timeline_ref &&
                showState.patch.length > 0 &&
                darkHintDismissedForScene !== selectedScene.id &&
                (() => {
                  const selInst = activeById.get(selectedScene.id);
                  const isRunningNow = Boolean(
                    selInst && selInst.release_t_sec === null,
                  );
                  if (!isRunningNow) return null;
                  const els = selectedScenePrimaryBlock?.elements ?? [];
                  const hasColorEl = els.some(
                    (el) =>
                      el.kind === "audio_meter" ||
                      el.kind === "scene_stack" ||
                      (el.kind === "step_phaser" &&
                        el.steps.some((s) => Boolean(s.color))) ||
                      (el.kind !== "scene_sequence" &&
                        el.kind !== "motion_2d" &&
                        el.kind !== "strobe" &&
                        el.kind !== "step_phaser" &&
                        el.trait === "color") ||
                      (el.kind === "strobe" && Boolean(el.flash_color_hex)),
                  );
                  const staticDimmerEl = els.find(
                    (el): el is Extract<FxElementDef, { kind: "static_trait" }> =>
                      el.kind === "static_trait" &&
                      (el.trait === "dimmer" || el.trait === "master_dimmer"),
                  );
                  const hasDimmerFx = els.some(
                    (el) =>
                      el.kind === "strobe" ||
                      el.kind === "audio_meter" ||
                      el.kind === "scene_stack" ||
                      (el.kind === "step_phaser" &&
                        el.steps.some((s) => s.dimmer != null)) ||
                      (el.kind !== "static_trait" &&
                        el.kind !== "scene_sequence" &&
                        el.kind !== "motion_2d" &&
                        el.kind !== "step_phaser" &&
                        (el.trait === "dimmer" || el.trait === "master_dimmer")),
                  );
                  const hasFixtureMasterDimmer = showState.patch.some((fx) => {
                    const detail = fixtureDetailsCache[fx.profile];
                    const mode = detail?.expanded_modes.find(
                      (m) => m.name === fx.mode,
                    );
                    return Boolean(
                      mode?.channels.some(
                        (ch) =>
                          ch.target.scope === "fixture" &&
                          ch.role.kind === "intensity",
                      ),
                    );
                  });
                  const zeroDimmer =
                    !hasDimmerFx &&
                    ((staticDimmerEl !== undefined &&
                      (staticDimmerEl.value_start ?? 0) <= 0.001 &&
                      (staticDimmerEl.value_end ?? 0) <= 0.001) ||
                      (staticDimmerEl === undefined && hasFixtureMasterDimmer));
                  const missingColor = !hasColorEl;
                  if (!missingColor && !zeroDimmer) return null;
                  return (
                    <div
                      data-testid="studio-dark-output-hint"
                      className="shrink-0 bg-ink border-b border-ember/60 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5 font-mono text-[10px]"
                    >
                      <span className="text-mist">
                        Scene outputs dark (
                        {missingColor && zeroDimmer
                          ? "no Color & 0% Dimmer"
                          : missingColor
                            ? "no Color set"
                            : "0% Dimmer"}
                        )
                      </span>
                      <div className="flex items-center gap-1">
                        {missingColor && (
                          <button
                            type="button"
                            data-testid="dark-hint-set-white-btn"
                            onClick={() => {
                              const blockId =
                                selectedScenePrimaryBlock?.id ??
                                `blk_scene_${selectedScene.id}`;
                              const nextEls: FxElementDef[] = [
                                ...(selectedScenePrimaryBlock?.elements ?? []),
                                {
                                  kind: "static_trait",
                                  trait: "color",
                                  op: "ltp",
                                  palette_ref: null,
                                  hex_start: "#FFFFFF",
                                  hex_end: "#FFFFFF",
                                  value_start: 1,
                                  value_end: 1,
                                  order: null,
                                },
                              ];
                              void upsertFxBlock({
                                id: blockId,
                                name:
                                  selectedScenePrimaryBlock?.name ??
                                  `${selectedScene.name} Look`,
                                target_group:
                                  selectedScene.target_group ??
                                  selectedScenePrimaryBlock?.target_group ??
                                  "all",
                                duration_beats:
                                  selectedScenePrimaryBlock?.duration_beats ?? 4,
                                duration_sec:
                                  selectedScenePrimaryBlock?.duration_sec ?? null,
                                loop_block:
                                  selectedScenePrimaryBlock?.loop_block ?? true,
                                elements: nextEls,
                              }).then(() => {
                                if (!selectedScene.block_refs.includes(blockId)) {
                                  void upsertScene({
                                    ...selectedScene,
                                    block_refs: [blockId],
                                  });
                                }
                              });
                            }}
                            className="px-1.5 py-0.5 rounded border border-steel bg-slate-dark text-frost hover:border-ember"
                          >
                            + Set White
                          </button>
                        )}
                        {zeroDimmer && (
                          <button
                            type="button"
                            data-testid="dark-hint-set-dimmer-btn"
                            onClick={() => {
                              const blockId =
                                selectedScenePrimaryBlock?.id ??
                                `blk_scene_${selectedScene.id}`;
                              const existing =
                                selectedScenePrimaryBlock?.elements ?? [];
                              const hasStaticDimmer = existing.some(
                                (el) =>
                                  el.kind === "static_trait" &&
                                  (el.trait === "dimmer" ||
                                    el.trait === "master_dimmer"),
                              );
                              const nextEls: FxElementDef[] = hasStaticDimmer
                                ? existing.map((el) =>
                                    el.kind === "static_trait" &&
                                    (el.trait === "dimmer" ||
                                      el.trait === "master_dimmer")
                                      ? { ...el, value_start: 1, value_end: 1 }
                                      : el,
                                  )
                                : [
                                    ...existing,
                                    {
                                      kind: "static_trait",
                                      trait: hasFixtureMasterDimmer
                                        ? "master_dimmer"
                                        : "dimmer",
                                      op: "htp",
                                      palette_ref: null,
                                      value_start: 1,
                                      value_end: 1,
                                      order: null,
                                    },
                                  ];
                              void upsertFxBlock({
                                id: blockId,
                                name:
                                  selectedScenePrimaryBlock?.name ??
                                  `${selectedScene.name} Look`,
                                target_group:
                                  selectedScene.target_group ??
                                  selectedScenePrimaryBlock?.target_group ??
                                  "all",
                                duration_beats:
                                  selectedScenePrimaryBlock?.duration_beats ?? 4,
                                duration_sec:
                                  selectedScenePrimaryBlock?.duration_sec ?? null,
                                loop_block:
                                  selectedScenePrimaryBlock?.loop_block ?? true,
                                elements: nextEls,
                              }).then(() => {
                                if (!selectedScene.block_refs.includes(blockId)) {
                                  void upsertScene({
                                    ...selectedScene,
                                    block_refs: [blockId],
                                  });
                                }
                              });
                            }}
                            className="px-1.5 py-0.5 rounded border border-steel bg-slate-dark text-frost hover:border-ember"
                          >
                            + Set Dimmer 100%
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label="Dismiss dark output hint"
                          onClick={() =>
                            setDarkHintDismissedForScene(selectedScene.id)
                          }
                          className="px-1 text-fog hover:text-frost"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })()}

              {/* Scrollable Inspector Content (#84: block scroll box wraps flex-col) */}
              <ScrollArea
                ref={inspectorScrollRef}
                data-testid="scene-inspector-scroll"
                onScroll={(e) => {
                  inspectorScrollTopRef.current = e.currentTarget.scrollTop;
                }}
                className="flex-1 min-h-0 p-2.5"
              >
                <div className="flex flex-col gap-2">
                {selectedScene?.timeline_ref && inspectorRailTab === "fx" ? (
                  <TimelineRightInspector timelineId={selectedScene.timeline_ref} />
                ) : !selectedScene?.timeline_ref && (selectedScene || fxPickerMode) && inspectorRailTab === "fx" && (
                  <>
                    {/* UNIFIED FX PICKER + SEQUENCE & TIMELINE (2D/1D selected inside each FX) */}
                    {fxPickerMode ? (
                      <FxPickerGrid editor={editor} />
                    ) : (
                      <>
                        {/* Sub-header: Procedural FX Stack Tabs + Add Layer (+); right-click tab to Move / Remove */}
                        <div className="flex items-center gap-1 border-b border-steel/60 pb-1.5 overflow-x-auto">
                          {selectedScenePrimaryBlock &&
                            proceduralElements.map((el, idx) => (
                              <button
                                key={`${el.kind}-${"trait" in el ? el.trait : "seq"}-${idx}`}
                                type="button"
                                data-testid={`fx-stack-tab-${idx}`}
                                title="Click to inspect · Right-click to Move or Remove FX Layer"
                                onClick={() => {
                                  setActiveElementIdx(idx);
                                  loadElementIntoEditor(
                                    selectedScenePrimaryBlock,
                                    idx,
                                  );
                                  setFxPickerMode(false);
                                }}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setFxTabCtxMenu({
                                    idx,
                                    x: e.clientX,
                                    y: e.clientY,
                                  });
                                }}
                                className={`h-6 inline-flex items-center justify-center px-2 rounded font-mono text-[10px] border shrink-0 ${
                                  activeElementIdx === idx
                                    ? "bg-ink border-ember text-frost font-semibold"
                                    : "bg-pitch border-steel text-fog hover:text-mist"
                                }`}
                              >
                                {describeElementShort(el)}
                              </button>
                            ))}

                          <button
                            type="button"
                            data-testid="add-fx-layer-btn"
                            onClick={() => {
                              setFxAppendMode(true);
                              setFxPickerMode(true);
                            }}
                            title="Add FX Layer to Scene"
                            className="h-6 w-6 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-frost hover:border-ember shrink-0"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        <ColorFxInspector editor={editor} />
                        <StepChaseInspector editor={editor} />
                        <Curve1DInspector editor={editor} />
                        <SpatialShader2DInspector editor={editor} />
                        <Motion2DInspector editor={editor} />
                        <StrobeInspector editor={editor} />
                        <AudioMeterInspector editor={editor} />
                        <StepPhaserInspector editor={editor} />
                        <SceneStackEditor editor={editor} />
                        <SceneSequenceEditor editor={editor} />
                      </>
                    )}
                  </>
                )}

                <ScenePropertiesAndSettings editor={editor} />
                </div>
              </ScrollArea>

              {fxTabCtxMenu && (
                <ContextMenu
                  x={fxTabCtxMenu.x}
                  y={fxTabCtxMenu.y}
                  testId={`fx-layer-context-menu-${fxTabCtxMenu.idx}`}
                  onClose={() => setFxTabCtxMenu(null)}
                >
                  <ContextMenuItem
                    icon={<Plus className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setFxTabCtxMenu(null);
                      setFxAppendMode(true);
                      setFxPickerMode(true);
                    }}
                  >
                    Add FX Layer…
                  </ContextMenuItem>
                  <ContextMenuItem
                    testId="fx-layer-ctx-move-up"
                    title="Move FX Up"
                    icon={<ArrowUp className="w-3.5 h-3.5" />}
                    disabled={fxTabCtxMenu.idx <= 0}
                    onClick={() => {
                      const i = fxTabCtxMenu.idx;
                      setFxTabCtxMenu(null);
                      void moveActiveFxElement(-1, i);
                    }}
                  >
                    Move Layer Earlier
                  </ContextMenuItem>
                  <ContextMenuItem
                    testId="fx-layer-ctx-move-down"
                    title="Move FX Down"
                    icon={<ArrowDown className="w-3.5 h-3.5" />}
                    disabled={fxTabCtxMenu.idx >= proceduralElements.length - 1}
                    onClick={() => {
                      const i = fxTabCtxMenu.idx;
                      setFxTabCtxMenu(null);
                      void moveActiveFxElement(1, i);
                    }}
                  >
                    Move Layer Later
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    testId="toggle-fx-picker-btn"
                    ariaLabel="Remove FX Layer"
                    icon={<Trash2 className="w-3.5 h-3.5" />}
                    danger
                    onClick={() => {
                      const i = fxTabCtxMenu.idx;
                      setFxTabCtxMenu(null);
                      void removeActiveFxElement(i);
                    }}
                  >
                    Remove FX Layer
                  </ContextMenuItem>
                </ContextMenu>
              )}
            </div>

            {/* Far-Right Vertical Icon Rail (2 tabs: FX Rack | Scene Properties & Triggers) */}
            <div className="w-8 shrink-0 bg-pitch border-l border-steel flex flex-col items-center py-1.5 gap-1.5">
              <button
                type="button"
                onClick={() => setInspectorRailTab("fx")}
                title="FX Rack"
                className={`h-7 w-7 inline-flex items-center justify-center rounded transition-colors ${
                  inspectorRailTab === "fx"
                    ? "bg-ink text-frost border border-steel"
                    : "text-fog hover:text-mist"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setInspectorRailTab("properties")}
                title="Scene Properties"
                className={`h-7 w-7 inline-flex items-center justify-center rounded transition-colors ${
                  inspectorRailTab === "properties" ||
                  inspectorRailTab === "settings"
                    ? "bg-ink text-frost border border-steel"
                    : "text-fog hover:text-mist"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
          </section>
          </>
        )}
      </div>

      <SceneBankOverlays editor={editor} />
    </div>
  );
}
