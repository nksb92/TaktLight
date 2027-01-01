import {
ArrowDown,
ArrowUp,
Pencil,
Plus,
Trash2,
Volume2,
VolumeX
} from "lucide-react";
import { useState } from "react";
import {
type SceneStackEntryDef
} from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { NumericSlider } from "../NumericSlider";
import {
ContextMenu,
ContextMenuItem,
ContextMenuSeparator,
} from "../ui";
import type { SceneFxEditorApi } from "./useSceneFxEditor";


export function SceneStackEditor({ editor }: { editor: SceneFxEditorApi }) {
  const {
    showState,
    fxStackEntries,
    setFxStackEntries,
    fxStackInlineOverrides,
    setFxStackInlineOverrides,
    stackAddSceneId,
    setStackAddSceneId,
    selectedScene,
    activeSubmenu,
    syncSelectedSceneBlock,
  } = editor;

  const [stackCtxMenu, setStackCtxMenu] = useState<{
    idx: number;
    x: number;
    y: number;
  } | null>(null);

  return (
    <>
                        {activeSubmenu === "scene_stack" && (
                          <div
                            data-testid="scene-stack-editor"
                            className="bg-pitch border border-steel rounded p-2 flex flex-col gap-2 font-mono text-[10px]"
                          >
                            {(() => {
                              // Cycle guard: disallow self and any scene that transitively references selectedScene
                              const wouldCycle = (candidateId: string): boolean => {
                                if (!selectedScene) return false;
                                if (candidateId === selectedScene.id) return true;
                                const visited = new Set<string>();
                                const queue = [candidateId];
                                while (queue.length > 0) {
                                  const cur = queue.shift()!;
                                  if (visited.has(cur)) continue;
                                  visited.add(cur);
                                  const sc = showState.scenes.find((s) => s.id === cur);
                                  if (!sc) continue;
                                  for (const bref of sc.block_refs) {
                                    const b = showState.fx_library.find((x) => x.id === bref);
                                    for (const el of b?.elements ?? []) {
                                      if (el.kind === "scene_stack") {
                                        for (const e of el.entries) {
                                          if (e.scene_id === selectedScene.id) return true;
                                          queue.push(e.scene_id);
                                        }
                                      } else if (el.kind === "scene_sequence") {
                                        for (const st of el.steps) {
                                          if (st.scene_id === selectedScene.id) return true;
                                          queue.push(st.scene_id);
                                        }
                                      }
                                    }
                                  }
                                }
                                return false;
                              };

                              const addableScenes = showState.scenes.filter(
                                (s) => !s.timeline_ref && !wouldCycle(s.id),
                              );

                              const commitEntries = (next: SceneStackEntryDef[]) => {
                                setFxStackEntries(next);
                                void syncSelectedSceneBlock({
                                  kind: "scene_stack",
                                  stackEntries: next,
                                });
                              };

                              // Compute target overlap count between non-muted entries
                              const activeTargets = fxStackEntries
                                .filter((e) => !e.muted)
                                .map((e) => {
                                  const sc = showState.scenes.find(
                                    (s) => s.id === e.scene_id,
                                  );
                                  return sc?.target_group || "all";
                                });
                              const hasTargetOverlap = (target: string, selfIdx: number) => {
                                let matches = 0;
                                activeTargets.forEach((t, i) => {
                                  if (i === selfIdx) return;
                                  if (t === "all" || target === "all" || t === target) {
                                    matches += 1;
                                  }
                                });
                                return matches > 0;
                              };

                              return (
                                <>
                                  <div className="flex items-center gap-1">
                                    <select
                                      aria-label="Add Scene to Stack"
                                      data-testid="scene-stack-add-select"
                                      value={stackAddSceneId}
                                      onChange={(e) => setStackAddSceneId(e.target.value)}
                                      className="flex-1 min-w-0 h-7 bg-ink border border-steel rounded px-1.5 text-[10px] text-frost"
                                    >
                                      <option value="">Add child scene...</option>
                                      {addableScenes.map((sc) => (
                                        <option key={sc.id} value={sc.id}>
                                          {sc.name}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      data-testid="scene-stack-add-btn"
                                      disabled={!stackAddSceneId}
                                      onClick={() => {
                                        if (!stackAddSceneId) return;
                                        commitEntries([
                                          ...fxStackEntries,
                                          {
                                            scene_id: stackAddSceneId,
                                            muted: false,
                                            weight: 1,
                                          },
                                        ]);
                                        setStackAddSceneId("");
                                      }}
                                      className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-frost disabled:opacity-40 inline-flex items-center gap-1"
                                    >
                                      <Plus className="w-3 h-3" />
                                      <span>Add</span>
                                    </button>
                                  </div>

                                  {fxStackEntries.length === 0 ? (
                                    <div className="text-[10px] text-fog py-2 text-center border border-dashed border-steel/60 rounded">
                                      No stacked scenes yet.
                                    </div>
                                  ) : (
                                    <div className="flex flex-col gap-1.5">
                                      {fxStackEntries.map((entry, idx) => {
                                        const childSc = showState.scenes.find(
                                          (s) => s.id === entry.scene_id,
                                        );
                                        const targetLabel =
                                          childSc?.target_group
                                            ? (showState.groups.find(
                                                (g) => g.id === childSc.target_group,
                                              )?.name ?? childSc.target_group)
                                            : "All";
                                        const overlaps =
                                          !entry.muted &&
                                          hasTargetOverlap(
                                            childSc?.target_group || "all",
                                            idx,
                                          );
                                        return (
                                          <div
                                            key={`${entry.scene_id}-${idx}`}
                                            data-testid={`scene-stack-entry-${idx}`}
                                            title="Right-click to Jump to Scene, Reorder, or Remove"
                                            onContextMenu={(e) => {
                                              e.preventDefault();
                                              e.stopPropagation();
                                              setStackCtxMenu({
                                                idx,
                                                x: e.clientX,
                                                y: e.clientY,
                                              });
                                            }}
                                            className={`rounded border p-1.5 flex flex-col gap-1 ${
                                              entry.muted
                                                ? "border-steel/40 bg-ink/40 opacity-60"
                                                : "border-steel bg-ink"
                                            }`}
                                          >
                                            <div className="flex items-center justify-between gap-1">
                                              <div className="min-w-0 flex items-center gap-1">
                                                <span className="text-fog text-[9px]">
                                                  #{idx + 1}
                                                </span>
                                                <span className="text-frost font-semibold truncate">
                                                  {childSc?.name ?? entry.scene_id}
                                                </span>
                                              </div>
                                              <button
                                                type="button"
                                                data-testid={`scene-stack-mute-${idx}`}
                                                title={entry.muted ? "Unmute entry" : "Mute entry"}
                                                onClick={() =>
                                                  commitEntries(
                                                    fxStackEntries.map((e, i) =>
                                                      i === idx
                                                        ? { ...e, muted: !e.muted }
                                                        : e,
                                                    ),
                                                  )
                                                }
                                                className={`h-5 w-5 rounded border inline-flex items-center justify-center shrink-0 ${
                                                  entry.muted
                                                    ? "border-signal text-signal"
                                                    : "border-steel text-fog hover:text-frost"
                                                }`}
                                              >
                                                {entry.muted ? (
                                                  <VolumeX className="w-3 h-3" />
                                                ) : (
                                                  <Volume2 className="w-3 h-3" />
                                                )}
                                              </button>
                                            </div>

                                            <div className="flex items-center justify-between gap-1 text-[9px]">
                                              <span className="text-fog truncate">
                                                Target: {targetLabel}
                                              </span>
                                              {overlaps && (
                                                <span
                                                  data-testid={`scene-stack-overlap-${idx}`}
                                                  className="px-1 rounded bg-ember/20 border border-ember/70 text-ember"
                                                >
                                                  LTP Overlap
                                                </span>
                                              )}
                                            </div>

                                            <NumericSlider
                                              layout="stacked"
                                              label="Weight"
                                              ariaLabel={`Stack Entry ${idx + 1} Weight`}
                                              value={Math.round(
                                                (entry.weight ?? 1) * 100,
                                              )}
                                              defaultValue={100}
                                              min={0}
                                              max={100}
                                              step={5}
                                              unit="%"
                                              precision={0}
                                              onChange={(pct) =>
                                                commitEntries(
                                                  fxStackEntries.map((e, i) =>
                                                    i === idx
                                                      ? { ...e, weight: pct / 100 }
                                                      : e,
                                                  ),
                                                )
                                              }
                                            />
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {fxStackInlineOverrides.length > 0 && (
                                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-steel/60 text-[9px]">
                                      <span className="text-fog">
                                        Inline Overrides ({fxStackInlineOverrides.length})
                                      </span>
                                      <button
                                        type="button"
                                        data-testid="scene-stack-clear-overrides-btn"
                                        onClick={() => {
                                          setFxStackInlineOverrides([]);
                                          void syncSelectedSceneBlock({
                                            kind: "scene_stack",
                                            stackInlineOverrides: [],
                                          });
                                        }}
                                        className="h-5 px-1.5 rounded border border-steel text-fog hover:text-signal"
                                      >
                                        Clear
                                      </button>
                                    </div>
                                  )}
                                  {stackCtxMenu && fxStackEntries[stackCtxMenu.idx] && (
                                    <ContextMenu
                                      x={stackCtxMenu.x}
                                      y={stackCtxMenu.y}
                                      testId={`scene-stack-context-menu-${stackCtxMenu.idx}`}
                                      onClose={() => setStackCtxMenu(null)}
                                    >
                                      <ContextMenuItem
                                        testId={`scene-stack-edit-${stackCtxMenu.idx}`}
                                        icon={<Pencil className="w-3.5 h-3.5" />}
                                        onClick={() => {
                                          const entry = fxStackEntries[stackCtxMenu.idx];
                                          setStackCtxMenu(null);
                                          if (entry) {
                                            useTaktStore.setState({
                                              selectedSceneId: entry.scene_id,
                                            });
                                          }
                                        }}
                                      >
                                        Jump to Child Scene
                                      </ContextMenuItem>
                                      <ContextMenuItem
                                        testId={`scene-stack-up-${stackCtxMenu.idx}`}
                                        icon={<ArrowUp className="w-3.5 h-3.5" />}
                                        disabled={stackCtxMenu.idx <= 0}
                                        onClick={() => {
                                          const i = stackCtxMenu.idx;
                                          setStackCtxMenu(null);
                                          if (i <= 0) return;
                                          const next = [...fxStackEntries];
                                          [next[i - 1], next[i]] = [next[i], next[i - 1]];
                                          commitEntries(next);
                                        }}
                                      >
                                        Move Up (Lower LTP)
                                      </ContextMenuItem>
                                      <ContextMenuItem
                                        testId={`scene-stack-down-${stackCtxMenu.idx}`}
                                        icon={<ArrowDown className="w-3.5 h-3.5" />}
                                        disabled={
                                          stackCtxMenu.idx >= fxStackEntries.length - 1
                                        }
                                        onClick={() => {
                                          const i = stackCtxMenu.idx;
                                          setStackCtxMenu(null);
                                          if (i >= fxStackEntries.length - 1) return;
                                          const next = [...fxStackEntries];
                                          [next[i], next[i + 1]] = [next[i + 1], next[i]];
                                          commitEntries(next);
                                        }}
                                      >
                                        Move Down (Higher LTP)
                                      </ContextMenuItem>
                                      <ContextMenuSeparator />
                                      <ContextMenuItem
                                        testId={`scene-stack-remove-${stackCtxMenu.idx}`}
                                        icon={<Trash2 className="w-3.5 h-3.5" />}
                                        danger
                                        onClick={() => {
                                          const i = stackCtxMenu.idx;
                                          setStackCtxMenu(null);
                                          commitEntries(
                                            fxStackEntries.filter((_, idx) => idx !== i),
                                          );
                                        }}
                                      >
                                        Remove from Stack
                                      </ContextMenuItem>
                                    </ContextMenu>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        )}

    </>
  );
}
