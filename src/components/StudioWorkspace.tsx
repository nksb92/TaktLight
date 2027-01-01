import {
  CheckSquare,
  Crosshair,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { OrderRuleStr } from "../lib/patchLogic";
import { DEFAULT_STUDIO_LAYOUT, useTaktStore } from "../store/useTaktStore";
import { FixtureGrid2D } from "./FixtureGrid2D";
import { HelpLink } from "./HelpLink";
import { PalettesAndControls } from "./PalettesAndControls";
import { SceneAndFxManager } from "./SceneAndFxManager";
import { SplitHandle } from "./SplitHandle";
import { TimelineEditor } from "./TimelineEditor";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  Popover,
} from "./ui";

function compressSelectedCellsToTargets(
  cells: ReadonlyArray<{ fixture_id: string; cell_index: number }>,
): string[] {
  const byFixture = new Map<string, number[]>();
  for (const c of cells) {
    const arr = byFixture.get(c.fixture_id) ?? [];
    arr.push(c.cell_index);
    byFixture.set(c.fixture_id, arr);
  }
  const out: string[] = [];
  for (const [fxId, rawIndices] of byFixture) {
    const sorted = Array.from(new Set(rawIndices)).sort((a, b) => a - b);
    let i = 0;
    while (i < sorted.length) {
      const start = sorted[i];
      let end = start;
      while (i + 1 < sorted.length && sorted[i + 1] === end + 1) {
        i += 1;
        end = sorted[i];
      }
      out.push(start === end ? `${fxId}:${start}` : `${fxId}:${start}..${end}`);
      i += 1;
    }
  }
  return out;
}

function slugGroupId(name: string, existingIds: string[]): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = `grp_${clean || "group"}`;
  if (!existingIds.includes(base)) return base;
  let suffix = 2;
  while (existingIds.includes(`${base}_${suffix}`)) suffix += 1;
  return `${base}_${suffix}`;
}

export function StudioWorkspace() {
  const showState = useTaktStore((s) => s.showState);
  const mappingOverlayMode = useTaktStore((s) => s.mappingOverlayMode);
  const selectedMappingTarget = useTaktStore((s) => s.selectedMappingTarget);
  const keyBindings = useTaktStore((s) => s.keyBindings);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const activeGroupFilterId = useTaktStore((s) => s.activeGroupFilterId);
  const selectedCellIndices = useTaktStore((s) => s.selectedCellIndices);
  const selectedFixtureIds = useTaktStore((s) => s.selectedFixtureIds);
  const compiledCells = useTaktStore((s) => s.compiledCells);
  const canvasOrderRule = useTaktStore((s) => s.canvasOrderRule);
  const selectedSceneId = useTaktStore((s) => s.selectedSceneId);

  const upsertGroup = useTaktStore((s) => s.upsertGroup);
  const deleteGroup = useTaktStore((s) => s.deleteGroup);
  const bindKeyToTarget = useTaktStore((s) => s.bindKeyToTarget);
  const setActiveGroupFilterId = useTaktStore((s) => s.setActiveGroupFilterId);
  const setSelectedFixtureIds = useTaktStore((s) => s.setSelectedFixtureIds);
  const triggerScene = useTaktStore((s) => s.triggerScene);
  const releaseScene = useTaktStore((s) => s.releaseScene);
  const studioLayout = useTaktStore((s) => s.studioLayout);
  const setStudioLayout = useTaktStore((s) => s.setStudioLayout);

  const showInspector = studioLayout.showInspector;
  const showBottomDock = studioLayout.showBottomDock;
  const timelineExpanded = studioLayout.timelineExpanded;

  const workspaceContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomSplitRef = useRef<HTMLDivElement | null>(null);
  const expandedUpperRef = useRef<HTMLDivElement | null>(null);
  const createGroupPopoverRef = useRef<HTMLDivElement | null>(null);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);

  const [groupName, setGroupName] = useState("Stage Front");
  const [groupOrder, setGroupOrder] = useState<OrderRuleStr>("center_out");
  const [groupTargets, setGroupTargets] = useState(
    showState.patch[0]?.id ?? "fx_001",
  );
  const [hasCustomTargets, setHasCustomTargets] = useState(false);
  const [groupContextMenu, setGroupContextMenu] = useState<{
    groupId: string;
    groupName: string;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    if (!groupContextMenu) return;
    const close = () => setGroupContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [groupContextMenu]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      const isInput =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable;
      if (isInput) return;

      if (mappingOverlayMode === "key") {
        if (e.key === "Escape") {
          e.preventDefault();
          if (selectedMappingTarget) {
            useTaktStore.getState().setSelectedMappingTarget(null);
          } else {
            useTaktStore.getState().setMappingOverlayMode("off");
          }
          return;
        }
        if (selectedMappingTarget) {
          e.preventDefault();
          if (e.key === "Delete" || e.key === "Backspace") {
            bindKeyToTarget(selectedMappingTarget, "");
            return;
          }
          const keyLabel = e.key.length === 1 ? e.key.toUpperCase() : e.key;
          bindKeyToTarget(selectedMappingTarget, keyLabel);
          return;
        }
      }
      if (mappingOverlayMode === "midi" && e.key === "Escape") {
        e.preventDefault();
        useTaktStore.getState().setSelectedMappingTarget(null);
        useTaktStore.getState().setMappingOverlayMode("off");
        void useTaktStore.getState().setMidiLearnTarget(null);
        return;
      }

      if (mappingOverlayMode === "off") {
        // Ignore scene hotkeys when Shift/Ctrl/Meta/Alt is held or a modal dialog is open
        if (e.shiftKey || document.querySelector('[role="dialog"]')) return;
        const pressed = e.key.length === 1 ? e.key.toUpperCase() : e.key;
        const matchedEntry = Object.entries(keyBindings).find(
          ([, k]) => k.toUpperCase() === pressed,
        );
        if (matchedEntry) {
          const [sceneId] = matchedEntry;
          const isRunning = activeScenes.some(
            (s) => s.scene_id === sceneId && s.release_t_sec === null,
          );
          if (isRunning) {
            void releaseScene(sceneId);
          } else {
            void triggerScene(sceneId);
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeScenes,
    bindKeyToTarget,
    keyBindings,
    mappingOverlayMode,
    releaseScene,
    selectedMappingTarget,
    triggerScene,
  ]);

  const handleSaveGroup = async () => {
    const cleanName = groupName.trim() || "Group";
    const duplicate = showState.groups.some(
      (g) => g.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );
    if (duplicate) {
      useTaktStore.setState({
        patchToast: `Group "${cleanName}" already exists`,
      });
      return;
    }
    const chosenCells = selectedCellIndices
      .map((idx) => compiledCells[idx])
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
    const useCellSelection = !hasCustomTargets && chosenCells.length > 0;
    const useFixtureSelection =
      !hasCustomTargets && !useCellSelection && selectedFixtureIds.length > 0;
    const targets = useCellSelection
      ? compressSelectedCellsToTargets(chosenCells)
      : useFixtureSelection
        ? Array.from(new Set(selectedFixtureIds))
        : groupTargets
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s.length > 0);
    const id = slugGroupId(
      cleanName,
      showState.groups.map((g) => g.id),
    );
    await upsertGroup({
      id,
      name: cleanName,
      order: useCellSelection || useFixtureSelection ? canvasOrderRule : groupOrder,
      targets,
    });
    setActiveGroupFilterId(id);
    setHasCustomTargets(false);
    setCreateGroupOpen(false);
  };

  const activeScene =
    showState.scenes.find((s) => s.id === selectedSceneId) ??
    showState.scenes[0] ??
    null;
  const isTimelineScene = Boolean(activeScene?.timeline_ref);
  const isTimelineFullWidth = isTimelineScene && timelineExpanded;

  return (
    <div
      ref={workspaceContainerRef}
      className="flex-1 min-h-0 flex flex-col gap-1.5"
    >
      {/* Key Mapping Overlay Banner (MIDI learn lives in Live Control -> MIDI) */}
      {mappingOverlayMode === "key" && (
        <div
          data-testid="mapping-overlay-banner"
          className="shrink-0 rounded border px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono bg-ember/15 border-ember text-frost"
        >
          <span>
            {selectedMappingTarget
              ? `Listening for key press to bind target "${selectedMappingTarget}" (Esc to cancel)...`
              : "KEY MAPPING OVERLAY ACTIVE: Click any Scene tile, then press a keyboard key (Esc to exit)."}
          </span>
          <button
            type="button"
            data-testid="exit-mapping-overlay-btn"
            onClick={() => useTaktStore.getState().setMappingOverlayMode("off")}
            className="h-7 inline-flex items-center justify-center px-2.5 rounded border border-ember bg-ink hover:bg-ember/20 text-frost font-mono text-[11px] font-semibold transition-colors"
          >
            Done
          </button>
        </div>
      )}

      {/* Upper Daslight Split: When Timeline is expanded full-width, show Scene Library + 2D Grid side-by-side; otherwise Banks & Scenes + FX Inspector */}
      {isTimelineFullWidth ? (
        <div
          ref={expandedUpperRef}
          className="flex-1 min-h-0 flex flex-col lg:flex-row gap-1.5 lg:gap-0"
        >
          <div
            style={{ width: `${studioLayout.expandedUpperSplitPct}%` }}
            className="min-h-0 min-w-0 flex flex-col max-lg:!w-full"
          >
            <SceneAndFxManager
              hideUndoRedo
              daslightUpper
              showInspector={false}
              liveBuskingMode={false}
            />
          </div>
          <SplitHandle
            orientation="vertical"
            testId="split-expanded-upper"
            ariaLabel="Resize Scene Library and 2D Grid"
            className="hidden lg:flex"
            onDragDelta={(deltaPx) => {
              const totalW = expandedUpperRef.current?.clientWidth || 1200;
              const deltaPct = (deltaPx / Math.max(300, totalW)) * 100;
              setStudioLayout({
                expandedUpperSplitPct:
                  useTaktStore.getState().studioLayout.expandedUpperSplitPct +
                  deltaPct,
              });
            }}
            onDoubleClick={() =>
              setStudioLayout({
                expandedUpperSplitPct: DEFAULT_STUDIO_LAYOUT.expandedUpperSplitPct,
              })
            }
          />
          <div className="flex-1 min-h-0 min-w-0">
            <FixtureGrid2D hideUndoRedo compact />
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          <SceneAndFxManager
            hideUndoRedo
            daslightUpper
            showInspector={showInspector}
            liveBuskingMode={false}
          />
        </div>
      )}

      {showBottomDock && (
        <SplitHandle
          orientation="horizontal"
          testId="split-studio-vertical"
          ariaLabel="Resize upper and bottom workspace height"
          onDragDelta={(deltaPx) => {
            const totalH = workspaceContainerRef.current?.clientHeight || 720;
            const deltaPct = (deltaPx / Math.max(300, totalH)) * 100;
            setStudioLayout({
              bottomDockPct:
                useTaktStore.getState().studioLayout.bottomDockPct - deltaPct,
            });
          }}
          onDoubleClick={() =>
            setStudioLayout({
              bottomDockPct: DEFAULT_STUDIO_LAYOUT.bottomDockPct,
            })
          }
        />
      )}

      {/* Middle Horizontal GROUPS + Bottom Dock Tab Bar */}
      <section
        data-testid="daslight-groups-bar"
        className="shrink-0 bg-slate-dark border border-steel rounded px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 relative"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 font-mono text-[10px] uppercase text-fog mr-1">
            <Users className="w-3 h-3 text-plum" />
            <span>GROUPS</span>
          </span>
          <button
            type="button"
            aria-pressed={activeGroupFilterId === "all"}
            onClick={() => setActiveGroupFilterId("all")}
            className={`h-7 inline-flex items-center justify-center px-2.5 rounded border font-mono text-[11px] transition-colors ${
              activeGroupFilterId === "all"
                ? "bg-frost text-void border-frost font-semibold"
                : "bg-ink text-mist border-steel hover:border-fog"
            }`}
          >
            All
          </button>
          {showState.groups.map((grp) => (
            <button
              key={grp.id}
              type="button"
              data-testid={`studio-group-pill-${grp.id}`}
              onClick={(e) => {
                if (e.shiftKey) {
                  const fxIds = Array.from(
                    new Set(
                      grp.targets.map((t) => t.split(":")[0]).filter(Boolean),
                    ),
                  );
                  setSelectedFixtureIds(fxIds);
                }
                setActiveGroupFilterId(grp.id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setGroupContextMenu({
                  groupId: grp.id,
                  groupName: grp.name,
                  x: e.clientX,
                  y: e.clientY,
                });
              }}
              className={`h-7 inline-flex items-center justify-center px-2.5 rounded border font-mono text-[11px] truncate max-w-[140px] cursor-pointer transition-colors ${
                activeGroupFilterId === grp.id
                  ? "bg-plum/25 border-plum text-frost font-semibold"
                  : "bg-ink border-steel text-mist hover:border-fog"
              }`}
              title={`${grp.order}: ${grp.targets.join(", ")} · Shift+Click to select fixtures · Right-click for menu`}
            >
              {grp.name}
            </button>
          ))}

          <div ref={createGroupPopoverRef} className="relative">
            {(() => {
              const selectionCount =
                selectedCellIndices.length > 0
                  ? selectedCellIndices.length
                  : selectedFixtureIds.length;
              return (
                <>
                  <button
                    type="button"
                    data-testid="groups-add-popover-trigger"
                    aria-expanded={createGroupOpen}
                    onClick={() => {
                      setCreateGroupOpen((wasOpen) => {
                        const nextOpen = !wasOpen;
                        if (nextOpen && !hasCustomTargets) {
                          if (selectedCellIndices.length > 0) {
                            const cellTargets = compressSelectedCellsToTargets(
                              selectedCellIndices
                                .map((idx) => compiledCells[idx])
                                .filter(
                                  (c): c is NonNullable<typeof c> => Boolean(c),
                                ),
                            );
                            if (cellTargets.length > 0) {
                              setGroupTargets(cellTargets.join(", "));
                            }
                          } else if (selectedFixtureIds.length > 0) {
                            setGroupTargets(
                              Array.from(new Set(selectedFixtureIds)).join(", "),
                            );
                          }
                        }
                        return nextOpen;
                      });
                    }}
                    title="Create Group from current 2D selection"
                    className="cursor-pointer h-7 min-w-[28px] inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-ink hover:border-plum font-mono text-[11px] text-mist"
                  >
                    <Plus className="w-3 h-3 text-plum" />
                    {selectionCount > 0 && (
                      <span data-testid="groups-add-selection-count">
                        ({selectionCount})
                      </span>
                    )}
                  </button>
                  <Popover
                    open={createGroupOpen}
                    onClose={() => setCreateGroupOpen(false)}
                    anchorRef={createGroupPopoverRef}
                    placement="top-start"
                    testId="groups-add-popover"
                    className="flex flex-wrap items-center gap-1.5 min-w-[360px]"
                  >
                      <input
                        aria-label="Group Name"
                        type="text"
                        value={groupName}
                        onChange={(e) => setGroupName(e.target.value)}
                        placeholder="Group Name"
                        className="h-7 w-28 bg-ink border border-steel rounded px-2 text-xs text-frost"
                      />
                      <select
                        aria-label="Group Order"
                        value={groupOrder}
                        onChange={(e) =>
                          setGroupOrder(e.target.value as OrderRuleStr)
                        }
                        className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost"
                      >
                        <option value="linear">Linear</option>
                        <option value="reverse">Reverse</option>
                        <option value="center_out">Center Out</option>
                        <option value="mirror">Mirror</option>
                        <option value="odd_even">Odd Even</option>
                        <option value="blocks(2)">Blocks (2)</option>
                      </select>
                      <input
                        aria-label="Group Targets"
                        type="text"
                        value={groupTargets}
                        onChange={(e) => {
                          setHasCustomTargets(true);
                          setGroupTargets(e.target.value);
                        }}
                        placeholder={
                          selectedCellIndices.length > 0
                            ? `${selectedCellIndices.length} canvas cells`
                            : selectedFixtureIds.length > 0
                              ? `${selectedFixtureIds.length} selected fixtures`
                              : "fx_001:0..7"
                        }
                        className="h-7 w-28 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveGroup()}
                        className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded bg-ink border border-plum hover:bg-plum/20 text-frost text-xs font-semibold"
                      >
                        <Plus className="w-3 h-3 text-plum" />
                        <span>Save Group</span>
                      </button>
                  </Popover>
                </>
              );
            })()}
          </div>
        </div>

        <HelpLink topic="studio" label="Studio Docs" />
      </section>

      {/* Bottom Split Dock: Full-width Expanded Timeline OR Left = 2D Grid, Right = Timeline / EDIT */}
      {showBottomDock &&
        (isTimelineFullWidth ? (
          <div
            data-testid="daslight-timeline-dock"
            style={{
              height: `${Math.min(72, Math.max(32, studioLayout.bottomDockPct + 5))}%`,
            }}
            className="min-h-[240px] shrink-0 flex flex-col overflow-hidden"
          >
            <TimelineEditor
              hideUndoRedo
              timelineId={activeScene?.timeline_ref ?? undefined}
              expanded={timelineExpanded}
              onToggleExpand={() =>
                setStudioLayout({ timelineExpanded: !timelineExpanded })
              }
            />
          </div>
        ) : (
          <div
            ref={bottomSplitRef}
            data-testid="daslight-bottom-dock"
            style={{ height: `${studioLayout.bottomDockPct}%` }}
            className="min-h-[220px] shrink-0 flex flex-col lg:flex-row gap-1.5 lg:gap-0 min-h-0"
          >
            <div
              style={{ width: `${studioLayout.bottomSplitPct}%` }}
              className="h-full min-h-0 min-w-0 max-lg:!w-full"
            >
              <FixtureGrid2D hideUndoRedo compact />
            </div>
            <SplitHandle
              orientation="vertical"
              testId="split-bottom-dock-horizontal"
              ariaLabel="Resize 2D Grid and Controls or Timeline"
              className="hidden lg:flex"
              onDragDelta={(deltaPx) => {
                const totalW = bottomSplitRef.current?.clientWidth || 1200;
                const deltaPct = (deltaPx / Math.max(300, totalW)) * 100;
                setStudioLayout({
                  bottomSplitPct:
                    useTaktStore.getState().studioLayout.bottomSplitPct +
                    deltaPct,
                });
              }}
              onDoubleClick={() =>
                setStudioLayout({
                  bottomSplitPct: DEFAULT_STUDIO_LAYOUT.bottomSplitPct,
                })
              }
            />
            <div
              className={`flex-1 h-full min-h-0 min-w-0 ${
                isTimelineScene ? "overflow-hidden" : "overflow-y-auto"
              }`}
            >
              {isTimelineScene ? (
                <div data-testid="daslight-timeline-dock" className="h-full min-h-0 flex flex-col">
                  <TimelineEditor
                    hideUndoRedo
                    timelineId={activeScene?.timeline_ref ?? undefined}
                    expanded={timelineExpanded}
                    onToggleExpand={() =>
                      setStudioLayout({ timelineExpanded: !timelineExpanded })
                    }
                  />
                </div>
              ) : (
                <PalettesAndControls
                  hideUndoRedo
                  hideGroups
                  daslightDock
                />
              )}
            </div>
          </div>
        ))}

      {groupContextMenu && (() => {
        const targetGrp = showState.groups.find(
          (g) => g.id === groupContextMenu.groupId,
        );
        const hasSelection =
          selectedCellIndices.length > 0 || selectedFixtureIds.length > 0;
        return (
          <ContextMenu
            x={groupContextMenu.x}
            y={groupContextMenu.y}
            testId="group-context-menu"
            onClose={() => setGroupContextMenu(null)}
          >
            <ContextMenuItem
              testId="group-menu-select-members"
              icon={<CheckSquare className="w-3.5 h-3.5 text-plum" />}
              onClick={() => {
                if (targetGrp) {
                  const fxIds = Array.from(
                    new Set(
                      targetGrp.targets
                        .map((t) => t.split(":")[0])
                        .filter(Boolean),
                    ),
                  );
                  setSelectedFixtureIds(fxIds);
                }
                setGroupContextMenu(null);
              }}
            >
              Select Members
            </ContextMenuItem>
            {targetGrp && (
              <ContextMenuItem
                testId="group-menu-update-targets"
                icon={<Crosshair className="w-3.5 h-3.5" />}
                disabled={!hasSelection}
                onClick={() => {
                  const nextTargets =
                    selectedCellIndices.length > 0
                      ? compressSelectedCellsToTargets(
                          selectedCellIndices
                            .map((idx) => compiledCells[idx])
                            .filter(
                              (c): c is NonNullable<typeof c> => Boolean(c),
                            ),
                        )
                      : Array.from(new Set(selectedFixtureIds));
                  if (nextTargets.length > 0) {
                    void upsertGroup({
                      ...targetGrp,
                      targets: nextTargets,
                    });
                  }
                  setGroupContextMenu(null);
                }}
              >
                Update Targets from Selection
              </ContextMenuItem>
            )}
            {targetGrp && (
              <>
                <ContextMenuSeparator />
                <ContextMenuLabel>Order Rule</ContextMenuLabel>
                {(
                  [
                    { id: "linear", label: "Linear" },
                    { id: "reverse", label: "Reverse" },
                    { id: "center_out", label: "Center Out" },
                    { id: "mirror", label: "Mirror" },
                    { id: "odd_even", label: "Odd Even" },
                  ] as const
                ).map((ord) => (
                  <ContextMenuItem
                    key={ord.id}
                    testId={`group-menu-order-${ord.id}`}
                    shortcut={targetGrp.order === ord.id ? "✓" : undefined}
                    onClick={() => {
                      void upsertGroup({
                        ...targetGrp,
                        order: ord.id,
                      });
                      setGroupContextMenu(null);
                    }}
                  >
                    {ord.label}
                  </ContextMenuItem>
                ))}
              </>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem
              ariaLabel={`Delete group ${groupContextMenu.groupName}`}
              icon={<Trash2 className="w-3.5 h-3.5" />}
              danger
              onClick={() => {
                void deleteGroup(groupContextMenu.groupId);
                if (activeGroupFilterId === groupContextMenu.groupId) {
                  setActiveGroupFilterId("all");
                }
                setGroupContextMenu(null);
              }}
            >
              Delete Group
            </ContextMenuItem>
          </ContextMenu>
        );
      })()}
    </div>
  );
}
