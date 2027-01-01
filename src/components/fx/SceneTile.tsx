import {
Activity,
AudioWaveform,
BarChart3,
Layers,
Lightbulb,
ListOrdered,
Orbit,
Palette,
Sparkles,
Zap
} from "lucide-react";
import {
type SceneDef
} from "../../lib/mixerLogic";
import { startScenePointerDrag } from "../../lib/sceneDrag";
import { useTaktStore } from "../../store/useTaktStore";
import { describeElementShort, isStaticDockElement } from "./sceneFxHelpers";
import type { SceneFxEditorApi } from "./useSceneFxEditor";

export function useSceneTileRenderer(editor: SceneFxEditorApi) {
  const {
    showState,
    multiSelectedSceneIds,
    flashSceneIds,
    mappingOverlayMode,
    draggingSceneId,
    keyBindings,
    derivedMidiBindings,
    upsertScene,
    triggerScene,
    releaseScene,
    selectSceneForEdit,
    setSelectedMappingTarget,
    setActiveShaderGizmoBlockId,
    renamingSceneId,
    setRenamingSceneId,
    renameSceneValue,
    setRenameSceneValue,
    setSceneContextMenu,
    setFxPickerMode,
    setActiveElementIdx,
    selectedScene,
    activeById,
    loadElementIntoEditor,
    getScenePaletteColors,
  } = editor;

  const renderSceneTile = (scene: SceneDef, bankColor?: string) => {
    const inst = activeById.get(scene.id);
    const isActive = Boolean(inst && inst.release_t_sec === null);
    const isSelected = selectedScene?.id === scene.id;
    const isMultiSelected = multiSelectedSceneIds.includes(scene.id);
    const isFlash = Boolean(flashSceneIds[scene.id]);
    const colors = getScenePaletteColors(scene);
    const blk = scene.block_refs[0]
      ? showState.fx_library.find((b) => b.id === scene.block_refs[0])
      : null;
    const procInBlk = blk
      ? blk.elements.filter((e) => !isStaticDockElement(e))
      : [];
    const primaryEl =
      procInBlk[0] ??
      (blk && blk.elements.length > 0
        ? (blk.elements.find(
            (e) =>
              e.kind !== "scene_sequence" &&
              e.kind !== "scene_stack" &&
              e.kind !== "motion_2d" &&
              e.kind !== "strobe" &&
              e.kind !== "audio_meter" &&
              e.kind !== "step_phaser" &&
              e.trait === "color",
          ) ?? blk.elements[0])
        : undefined);
    const typeLabel = describeElementShort(primaryEl);
    const keyBind = keyBindings[scene.id];
    const midiBind = derivedMidiBindings[scene.id];

    const borderClass = isActive
      ? isSelected
        ? "border-ember bg-ember/25 ring-2 ring-frost"
        : "border-ember bg-ember/20 hover:bg-ember/30"
      : isSelected
        ? "border-frost bg-slate ring-1 ring-frost/60"
        : "border-steel bg-ink hover:border-fog";

    const tileThemeStyle =
      !isActive && bankColor
        ? {
            borderColor: isSelected ? bankColor : `${bankColor}66`,
            backgroundColor: isSelected ? `${bankColor}24` : `${bankColor}12`,
          }
        : undefined;

    const mappingActiveRing =
      mappingOverlayMode === "key"
        ? "ring-2 ring-cobalt/80"
        : mappingOverlayMode === "midi"
          ? "ring-2 ring-plum/80"
          : "";

    const accentColor = colors
      ? colors[0]
      : bankColor
        ? bankColor
        : isActive
          ? "#FF5500"
          : isSelected
            ? "#F2F6FB"
            : "#4A5A6A";

    return (
      <div
        key={scene.id}
        data-testid={`scene-tile-${scene.id}`}
        style={tileThemeStyle}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest("button, input")) return;
          e.preventDefault();
          startScenePointerDrag(scene.id, scene.name, e.clientX, e.clientY);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setSceneContextMenu({
            sceneId: scene.id,
            x: e.clientX,
            y: e.clientY,
          });
        }}
        className={`relative flex items-stretch rounded border transition-colors overflow-hidden min-h-[44px] select-none ${borderClass} ${mappingActiveRing} ${
          isMultiSelected && multiSelectedSceneIds.length > 1
            ? "ring-2 ring-frost"
            : ""
        } ${draggingSceneId === scene.id ? "opacity-50" : ""}`}
      >
        {/* Thin Left Status / Color Edge Strip -> Toggle Play/Stop or Momentary Flash (#70) */}
        {isFlash ? (
          <button
            type="button"
            data-testid={`trigger-scene-${scene.id}`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              e.stopPropagation();
              void triggerScene(scene.id);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              void releaseScene(scene.id);
            }}
            onPointerLeave={() => {
              if (isActive) void releaseScene(scene.id);
            }}
            title="Hold edge strip for Momentary Flash"
            aria-label={`Flash ${scene.name}`}
            className={`w-2.5 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
              isActive
                ? "bg-ember text-void"
                : "bg-ember/75 hover:bg-ember text-void"
            }`}
          >
            <Zap className="w-2 h-2" />
          </button>
        ) : (
          <button
            type="button"
            data-testid={`trigger-scene-${scene.id}`}
            onClick={(e) => {
              e.stopPropagation();
              if (isActive) {
                void releaseScene(scene.id);
              } else {
                void triggerScene(scene.id);
              }
            }}
            title={
              isActive
                ? `Stop ${scene.name} (or Shift+Click tile)`
                : `Play ${scene.name} (or Shift+Click tile)`
            }
            aria-label={isActive ? `Stop ${scene.name}` : `Play ${scene.name}`}
            style={
              !isActive
                ? { backgroundColor: accentColor }
                : undefined
            }
            className={`w-2.5 shrink-0 transition-opacity cursor-pointer ${
              isActive
                ? "bg-ember hover:bg-ember/85"
                : "opacity-75 hover:opacity-100"
            }`}
          />
        )}

        {/* Main Clickable Area -> Select Scene for Editing Only (Shift+Click toggles Play/Stop) */}
        <div
          data-testid={`scene-play-zone-${scene.id}`}
          onClick={(e) => {
            if (e.shiftKey && mappingOverlayMode === "off") {
              if (isActive) {
                void releaseScene(scene.id);
              } else {
                void triggerScene(scene.id);
              }
              return;
            }
            const isMultiModifier = e.ctrlKey || e.metaKey;
            if (mappingOverlayMode === "key") {
              setSelectedMappingTarget(scene.id);
            } else if (mappingOverlayMode === "midi") {
              setSelectedMappingTarget(scene.id);
              void useTaktStore
                .getState()
                .setMidiLearnTarget({ type: "scene_trigger", scene_id: scene.id });
            }
            selectSceneForEdit(scene.id, isMultiModifier);
            if (blk) {
              const procEls = blk.elements.filter(
                (el) => !isStaticDockElement(el),
              );
              if (procEls.length === 0) {
                setActiveShaderGizmoBlockId(null);
                setActiveElementIdx(0);
                setFxPickerMode(true);
              } else {
                setActiveElementIdx(0);
                loadElementIntoEditor(blk, 0);
                setFxPickerMode(false);
              }
            } else {
              setActiveElementIdx(0);
              setFxPickerMode(true);
            }
          }}
          title={`${scene.name} · Click to edit · Shift+Click or click left edge to play/stop · Right-click for options`}
          className="flex-1 px-2 py-1.5 flex flex-col justify-center min-w-0 cursor-pointer"
        >
          <div className="flex items-center justify-between gap-1">
            {renamingSceneId === scene.id ? (
              <input
                type="text"
                autoFocus
                data-testid={`rename-scene-input-${scene.id}`}
                value={renameSceneValue}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setRenameSceneValue(e.target.value)}
                onBlur={() => {
                  const trimmed = renameSceneValue.trim();
                  if (trimmed && trimmed !== scene.name) {
                    void upsertScene({ ...scene, name: trimmed });
                  }
                  setRenamingSceneId(null);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    const trimmed = renameSceneValue.trim();
                    if (trimmed && trimmed !== scene.name) {
                      void upsertScene({ ...scene, name: trimmed });
                    }
                    setRenamingSceneId(null);
                  } else if (e.key === "Escape") {
                    setRenamingSceneId(null);
                  }
                }}
                className="h-6 w-full px-1.5 rounded bg-pitch border border-ember font-sans text-xs font-semibold text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
              />
            ) : (
              (() => {
                const tileBlocks = scene.block_refs
                  .map((id) => showState.fx_library.find((b) => b.id === id))
                  .filter((b): b is NonNullable<typeof b> => Boolean(b));
                const isTileTimeline = Boolean(scene.timeline_ref);
                const isTileSequence = tileBlocks.some((b) =>
                  b.elements.some((el) => el.kind === "scene_sequence"),
                );
                const tileDynElements = tileBlocks.flatMap((b) =>
                  b.elements.filter((el) => el.kind !== "static_trait"),
                );
                const tileFxCount = tileDynElements.length;
                const singleTileDyn =
                  tileFxCount === 1 ? tileDynElements[0] : null;
                const isTileStaticColor =
                  tileFxCount === 0 &&
                  tileBlocks.some((b) =>
                    b.elements.some(
                      (el) =>
                        el.kind === "static_trait" && el.trait === "color",
                    ),
                  );
                const TileTypeIcon = isTileTimeline
                  ? AudioWaveform
                  : isTileSequence
                    ? ListOrdered
                    : tileFxCount >= 2 || tileBlocks.length >= 2
                      ? Layers
                      : singleTileDyn?.kind === "motion_2d"
                        ? Orbit
                        : singleTileDyn?.kind === "step_chase"
                          ? Sparkles
                          : singleTileDyn?.kind === "curve_1d" &&
                              (singleTileDyn.fx_kind_tag === "value_fx" ||
                                (singleTileDyn.value_stops &&
                                  singleTileDyn.value_stops.length > 0))
                            ? BarChart3
                            : (singleTileDyn &&
                                "trait" in singleTileDyn &&
                                singleTileDyn.trait === "color") ||
                                isTileStaticColor
                              ? Palette
                              : singleTileDyn
                                ? Activity
                                : Lightbulb;
                const tileTypeTitle = isTileTimeline
                  ? "Timeline Super-Scene"
                  : isTileSequence
                    ? "Scene Sequence"
                    : tileFxCount >= 2 || tileBlocks.length >= 2
                      ? `Multi-FX Stack (${Math.max(tileFxCount, tileBlocks.length)})`
                      : tileFxCount === 1
                        ? "Single FX Scene"
                        : "Static Scene";
                return (
                  <span
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setRenamingSceneId(scene.id);
                      setRenameSceneValue(scene.name);
                    }}
                    title="Double-click to rename scene"
                    className="flex items-center gap-1 min-w-0 font-sans text-xs font-semibold text-frost"
                  >
                    <span
                      data-testid={`studio-tile-type-icon-${scene.id}`}
                      title={tileTypeTitle}
                      className="shrink-0 text-fog"
                    >
                      <TileTypeIcon className="w-3 h-3" />
                    </span>
                    <span className="truncate">{scene.name}</span>
                  </span>
                );
              })()
            )}
            {((mappingOverlayMode !== "off" && (keyBind || midiBind)) ||
              keyBind) && (
              <span className="px-1 py-0.2 rounded bg-pitch border border-steel font-mono text-[9px] text-frost shrink-0">
                {mappingOverlayMode === "midi"
                  ? (midiBind ?? "MIDI")
                  : (keyBind ?? midiBind)}
              </span>
            )}
            {(scene.priority ?? 5) !== 5 && (
              <span
                data-testid={`studio-tile-prio-badge-${scene.id}`}
                title={
                  (scene.priority ?? 5) >= 8
                    ? `Priority ${scene.priority} (Pass 2 Override)`
                    : `Priority ${scene.priority}`
                }
                className={`px-1 py-0.2 rounded border font-mono text-[9px] font-semibold shrink-0 ${
                  (scene.priority ?? 5) >= 8
                    ? "bg-ember/20 border-ember text-ember"
                    : "bg-pitch border-steel text-fog"
                }`}
              >
                P{scene.priority}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-1 font-mono text-[9px] text-fog">
            {scene.timeline_ref ? (
              <span className="inline-flex items-center gap-1 text-cobalt font-semibold">
                <AudioWaveform className="w-2.5 h-2.5" />
                <span>TIMELINE</span>
              </span>
            ) : (
              <span>{typeLabel}</span>
            )}
          </div>
        </div>

        {/* Daslight Right-Edge Vertical Color / Live Accent Bar */}
        <div
          className="w-2 shrink-0 relative bg-pitch border-l border-steel/40"
          data-testid={`scene-color-bar-${scene.id}`}
        >
          <div
            className="absolute inset-0 transition-opacity"
            style={{
              background: colors
                ? `linear-gradient(180deg, ${colors[0]}, ${colors[1]})`
                : accentColor,
              opacity: isActive || isSelected ? 1 : 0.45,
            }}
          />
        </div>
      </div>
    );
  };


  return renderSceneTile;
}
