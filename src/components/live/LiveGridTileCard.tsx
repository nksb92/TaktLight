import {
  Activity,
  AudioWaveform,
  BarChart3,
  Keyboard,
  Layers,
  Lightbulb,
  ListOrdered,
  Orbit,
  Palette,
  Sparkles,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  clampPriority,
  DEFAULT_SCENE_PRIORITY,
  formatRawDmxChannels,
  type LiveFaderDef,
  type LiveTabItemDef,
  OVERRIDE_PRIORITY_THRESHOLD,
} from "../../lib/liveControlLogic";
import {
  getEffectiveTileKind,
  getTileRect,
} from "../../lib/liveGridLogic";
import type { FxBlockDef, SceneDef } from "../../lib/mixerLogic";
import { createTouchLongPressHandlers } from "../ui";

export interface LiveGridTileCardProps {
  item: LiveTabItemDef;
  scene: SceneDef | null;
  fader: LiveFaderDef | null;
  fxLibrary: readonly FxBlockDef[];
  bankColors: Record<string, string>;
  groupNames: Record<string, string>;
  sceneNames: Record<string, string>;
  isActive: boolean;
  isSceneFlash: boolean;
  faderLevel: number;
  midiSummary: string | undefined;
  editMode: boolean;
  selected: boolean;
  inlineEditingLabel: boolean;
  keyMappingActive: boolean;
  isKeySelected: boolean;
  midiMappingActive: boolean;
  isMidiTargeted: boolean;
  fohShowLock: boolean;
  isDragging: boolean;
  onSelect: () => void;
  onTriggerScene: (sceneId: string) => void;
  onReleaseScene: (sceneId: string) => void;
  onSetFaderLevel: (faderId: string, value: number) => void;
  onSelectKeyTarget: (itemId: string) => void;
  onSelectMidiScene: (sceneId: string) => void;
  onSelectMidiFader: (faderId: string) => void;
  onCommitLabelText: (itemId: string, nextText: string) => void;
  onStartInlineLabelEdit: (itemId: string) => void;
  onStopInlineLabelEdit: () => void;
  onStartDrag: (item: LiveTabItemDef, e: React.PointerEvent) => void;
  onStartResize: (item: LiveTabItemDef, e: React.PointerEvent) => void;
  onOpenContextMenu: (item: LiveTabItemDef, x: number, y: number) => void;
}

function resolveSceneVisual(
  scene: SceneDef,
  fxLibrary: readonly FxBlockDef[],
) {
  const sceneBlocks = scene.block_refs
    .map((id) => fxLibrary.find((b) => b.id === id))
    .filter((b): b is NonNullable<typeof b> => Boolean(b));
  const isTimeline = Boolean(scene.timeline_ref);
  const allElements = sceneBlocks.flatMap((b) => b.elements);
  const isSequence = allElements.some((el) => el.kind === "scene_sequence");
  const dynamicElements = allElements.filter((el) => el.kind !== "static_trait");
  const isMultiFx = dynamicElements.length >= 2 || sceneBlocks.length >= 2;
  const singleDyn = dynamicElements.length === 1 ? dynamicElements[0] : null;
  const isStaticColor =
    !isTimeline &&
    !isSequence &&
    dynamicElements.length === 0 &&
    allElements.some((el) => el.kind === "static_trait" && el.trait === "color");

  let Icon = Lightbulb;
  let title = "Static Dimmer Scene";
  let badgeClass = "bg-slate border-steel text-mist";

  if (isTimeline) {
    Icon = AudioWaveform;
    title = "Timeline Super-Scene";
    badgeClass = "bg-cobalt/25 border-cobalt text-frost";
  } else if (isSequence) {
    Icon = ListOrdered;
    title = "Scene Sequence";
    badgeClass = "bg-plum/25 border-plum text-frost";
  } else if (isMultiFx) {
    Icon = Layers;
    title = `Multi-FX Stack (${Math.max(dynamicElements.length, sceneBlocks.length)})`;
    badgeClass = "bg-ember/25 border-ember text-frost";
  } else if (
    singleDyn?.kind === "curve_1d" &&
    (singleDyn.fx_kind_tag === "value_fx" ||
      (singleDyn.value_stops && singleDyn.value_stops.length > 0))
  ) {
    Icon = BarChart3;
    title = "Dimmer Step FX";
    badgeClass = "bg-ember/20 border-ember/80 text-ember";
  } else if (singleDyn?.kind === "curve_1d" && singleDyn.trait === "color") {
    Icon = Palette;
    title = "1D Color FX";
    badgeClass = "bg-plum/20 border-plum/80 text-frost";
  } else if (singleDyn?.kind === "curve_1d") {
    Icon = Activity;
    title = "Dimmer Wave FX";
    badgeClass = "bg-ember/20 border-ember/80 text-ember";
  } else if (singleDyn?.kind === "step_chase") {
    Icon = Sparkles;
    title = "Step Chase FX";
    badgeClass = "bg-pine/25 border-pine text-frost";
  } else if (singleDyn?.kind === "spatial_shader_2d") {
    Icon = singleDyn.trait === "color" ? Palette : Activity;
    title = "2D Spatial Shader FX";
    badgeClass = "bg-cobalt/25 border-cobalt text-frost";
  } else if (singleDyn?.kind === "motion_2d") {
    Icon = Orbit;
    title = "Moving Head Motion FX";
    badgeClass = "bg-plum/25 border-plum text-frost";
  } else if (isStaticColor) {
    Icon = Palette;
    title = "Color Look";
    badgeClass = "bg-plum/20 border-plum/80 text-frost";
  }
  return { Icon, title, badgeClass };
}

export function LiveGridTileCard({
  item,
  scene,
  fader,
  fxLibrary,
  bankColors,
  groupNames,
  sceneNames,
  isActive,
  isSceneFlash,
  faderLevel,
  midiSummary,
  editMode,
  selected,
  inlineEditingLabel,
  keyMappingActive,
  isKeySelected,
  midiMappingActive,
  isMidiTargeted,
  fohShowLock,
  isDragging,
  onSelect,
  onTriggerScene,
  onReleaseScene,
  onSetFaderLevel,
  onSelectKeyTarget,
  onSelectMidiScene,
  onSelectMidiFader,
  onCommitLabelText,
  onStartInlineLabelEdit,
  onStopInlineLabelEdit,
  onStartDrag,
  onStartResize,
  onOpenContextMenu,
}: LiveGridTileCardProps) {
  const kind = getEffectiveTileKind(item);
  const rect = getTileRect(item);
  const [labelDraft, setLabelDraft] = useState(item.label ?? "Label");
  const labelInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (inlineEditingLabel) {
      setLabelDraft(item.label ?? "");
      requestAnimationFrame(() => {
        labelInputRef.current?.focus();
        labelInputRef.current?.select();
      });
    }
  }, [inlineEditingLabel, item.label]);

  const gridStyle: React.CSSProperties = {
    gridColumn: `${rect.col + 1} / span ${rect.colSpan}`,
    gridRow: `${rect.row + 1} / span ${rect.rowSpan}`,
  };

  const longPress = createTouchLongPressHandlers((x, y) => {
    if (!editMode && !keyMappingActive && !midiMappingActive) {
      onOpenContextMenu(item, x, y);
    }
  });

  const resizeHandle = editMode && selected && !fohShowLock && (
    <div
      role="presentation"
      data-testid={`live-tile-resize-${item.id}`}
      title="Drag to resize tile"
      onPointerDown={(e) => {
        if (e.button === 2) return;
        e.stopPropagation();
        onStartResize(item, e);
      }}
      className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 cursor-nwse-resize rounded-sm bg-ember/80 border border-frost flex items-center justify-center z-20"
    >
      <span className="w-1.5 h-1.5 border-r border-b border-void block" />
    </div>
  );

  // --- LABEL TILE ---
  if (kind === "label") {
    const fontSizeClass =
      item.font_size === "lg"
        ? "font-sans text-sm font-bold"
        : item.font_size === "sm"
          ? "font-mono text-[11px] font-semibold uppercase tracking-wider"
          : "font-sans text-xs font-semibold";
    const alignClass =
      item.align === "center"
        ? "justify-center text-center"
        : item.align === "right"
          ? "justify-end text-right"
          : "justify-start text-left";
    const accent = item.color ?? undefined;
    const bgTint = item.bg_color ?? undefined;

    return (
      <div
        data-testid={`live-grid-tile-${item.id}`}
        style={{
          ...gridStyle,
          ...(bgTint ? { backgroundColor: bgTint } : {}),
          ...(accent ? { borderLeftWidth: "3px", borderLeftColor: accent } : {}),
        }}
        onPointerDown={(e) => {
          if (e.button === 2) return;
          if (!editMode || inlineEditingLabel) return;
          e.stopPropagation();
          onSelect();
          onStartDrag(item, e);
        }}
        onDoubleClick={(e) => {
          if (!editMode || fohShowLock) return;
          e.stopPropagation();
          onSelect();
          onStartInlineLabelEdit(item.id);
        }}
        onContextMenu={(e) => {
          if (fohShowLock) return;
          e.preventDefault();
          e.stopPropagation();
          onOpenContextMenu(item, e.clientX, e.clientY);
        }}
        className={`relative rounded border px-2.5 flex items-center overflow-hidden select-none transition-colors ${alignClass} ${
          isDragging ? "opacity-50" : ""
        } ${
          editMode
            ? selected
              ? "border-ember ring-1 ring-ember bg-slate cursor-grab active:cursor-grabbing"
              : "border-steel/80 bg-pitch/90 hover:border-fog cursor-grab active:cursor-grabbing"
            : "border-steel/50 bg-pitch/70"
        }`}
      >
        {inlineEditingLabel ? (
          <input
            ref={labelInputRef}
            type="text"
            data-testid={`live-label-inline-input-${item.id}`}
            aria-label="Edit Label Text"
            value={labelDraft}
            onChange={(e) => setLabelDraft(e.target.value)}
            onBlur={() => {
              onCommitLabelText(item.id, labelDraft.trim() || "Label");
              onStopInlineLabelEdit();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onCommitLabelText(item.id, labelDraft.trim() || "Label");
                onStopInlineLabelEdit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onStopInlineLabelEdit();
              }
            }}
            className="w-full h-6 rounded border border-ember bg-ink px-1.5 font-sans text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember"
          />
        ) : (
          <span
            className={`${fontSizeClass} text-mist truncate w-full`}
            style={accent ? { color: "#F2F6FB" } : undefined}
          >
            {item.label || "Label"}
          </span>
        )}
        {resizeHandle}
      </div>
    );
  }

  // --- FADER TILE ---
  if (kind === "fader") {
    if (!fader) {
      return (
        <div
          data-testid={`live-grid-tile-${item.id}`}
          style={gridStyle}
          onPointerDown={(e) => {
            if (e.button === 2 || !editMode) return;
            e.stopPropagation();
            onSelect();
            onStartDrag(item, e);
          }}
          className={`relative rounded border border-dashed border-steel bg-pitch/60 p-2 flex items-center justify-center font-mono text-[10px] text-fog ${
            selected ? "border-ember ring-1 ring-ember" : ""
          }`}
        >
          <span>Missing fader</span>
          {resizeHandle}
        </div>
      );
    }

    const isHorizontal = rect.colSpan > rect.rowSpan;
    const isGroup = fader.source.kind === "group_dimmer";
    const defaultVal = isGroup ? 1.0 : 0.0;
    const pct = Math.round(faderLevel * 100);
    const faderActive = isGroup ? faderLevel < 0.999 : faderLevel > 1e-4;
    const effectivePrio =
      fader.source.kind === "scene_intensity"
        ? clampPriority(
            scene?.priority ?? fader.priority,
          )
        : clampPriority(fader.priority);
    const isOverride = effectivePrio >= OVERRIDE_PRIORITY_THRESHOLD;
    const displayName = item.label?.trim() || fader.name;
    const fillHex =
      item.color || fader.color || (isOverride ? "#FF5500" : "#2255AA");

    const sourceMeta =
      fader.source.kind === "raw_dmx"
        ? `${formatRawDmxChannels(fader.source.channels)} (${fader.source.merge_mode.toUpperCase()})`
        : fader.source.kind === "scene_intensity"
          ? `Scene: ${sceneNames[fader.source.scene_id] ?? fader.source.scene_id}`
          : `Group: ${groupNames[fader.source.group_id] ?? fader.source.group_id}`;

    const applyPointer = (e: React.PointerEvent<HTMLDivElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      if (isHorizontal) {
        if (r.width <= 1) return;
        const rel = (e.clientX - r.left) / r.width;
        onSetFaderLevel(fader.id, Math.max(0, Math.min(1, rel)));
      } else {
        if (r.height <= 1) return;
        const rel = 1 - (e.clientY - r.top) / r.height;
        onSetFaderLevel(fader.id, Math.max(0, Math.min(1, rel)));
      }
    };

    return (
      <div
        data-testid={`live-fader-strip-${fader.id}`}
        data-tile-id={item.id}
        style={gridStyle}
        title={sourceMeta}
        onPointerDown={(e) => {
          if (e.button === 2) return;
          if (editMode) {
            e.stopPropagation();
            onSelect();
            onStartDrag(item, e);
            return;
          }
          longPress.onPointerDown(e);
        }}
        onPointerMove={editMode ? undefined : longPress.onPointerMove}
        onPointerUp={editMode ? undefined : longPress.onPointerUp}
        onPointerCancel={editMode ? undefined : longPress.onPointerCancel}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpenContextMenu(item, e.clientX, e.clientY);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (editMode) {
            onSelect();
            return;
          }
          if (midiMappingActive) {
            onSelectMidiFader(fader.id);
          }
        }}
        className={`relative rounded-md border p-1.5 flex ${
          isHorizontal ? "flex-row items-center gap-2" : "flex-col justify-between gap-1"
        } select-none transition-colors overflow-hidden ${
          isDragging ? "opacity-50" : ""
        } ${
          editMode
            ? selected
              ? "border-ember ring-1 ring-ember bg-slate cursor-grab active:cursor-grabbing"
              : "border-steel bg-pitch hover:border-fog cursor-grab active:cursor-grabbing"
            : isMidiTargeted
              ? "border-frost ring-1 ring-ember bg-ember/15"
              : midiMappingActive
                ? "border-ember/70 bg-pitch cursor-pointer hover:border-ember"
                : faderActive
                  ? "border-ember/80 bg-ink"
                  : "border-steel bg-pitch"
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between gap-1 min-w-0 ${
            isHorizontal ? "w-24 shrink-0" : "w-full shrink-0"
          }`}
        >
          <span className="font-sans text-[11px] font-semibold text-frost truncate">
            {displayName}
          </span>
          {effectivePrio !== DEFAULT_SCENE_PRIORITY && (
            <span
              data-testid={`live-fader-prio-badge-${fader.id}`}
              className={`px-1 py-[1px] rounded border font-mono text-[9px] font-semibold shrink-0 ${
                isOverride
                  ? "bg-ember/20 border-ember text-ember"
                  : "bg-slate-dark border-steel text-fog"
              }`}
            >
              P{effectivePrio}
            </span>
          )}
        </div>

        {/* Interactive Slider Track */}
        <div
          className={`flex-1 min-h-0 min-w-0 flex items-center justify-center ${
            editMode ? "pointer-events-none opacity-80" : ""
          }`}
        >
          <div
            role="slider"
            tabIndex={editMode ? -1 : 0}
            aria-label={`${displayName} Fader`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-orientation={isHorizontal ? "horizontal" : "vertical"}
            data-testid={`live-fader-track-${fader.id}`}
            onPointerDown={(e) => {
              if (editMode || midiMappingActive) return;
              if (e.pointerType === "mouse" && e.button !== 0) return;
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // jsdom
              }
              applyPointer(e);
            }}
            onPointerMove={(e) => {
              if (editMode || midiMappingActive) return;
              if ((e.buttons & 1) === 0 && e.pointerType === "mouse") return;
              e.stopPropagation();
              applyPointer(e);
            }}
            onDoubleClick={(e) => {
              if (editMode || midiMappingActive) return;
              e.stopPropagation();
              onSetFaderLevel(fader.id, defaultVal);
            }}
            onKeyDown={(e) => {
              if (editMode) return;
              if (e.key === "ArrowUp" || e.key === "ArrowRight") {
                e.preventDefault();
                onSetFaderLevel(fader.id, Math.min(1, faderLevel + 0.05));
              } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
                e.preventDefault();
                onSetFaderLevel(fader.id, Math.max(0, faderLevel - 0.05));
              } else if (e.key === "Home") {
                e.preventDefault();
                onSetFaderLevel(fader.id, 1);
              } else if (e.key === "End") {
                e.preventDefault();
                onSetFaderLevel(fader.id, 0);
              }
            }}
            className={`relative rounded bg-void border border-steel touch-none overflow-hidden flex ${
              isHorizontal
                ? "w-full h-7 cursor-ew-resize items-center justify-start"
                : "w-7 h-full min-h-[48px] cursor-ns-resize items-end justify-center"
            }`}
          >
            <div
              className={
                isHorizontal
                  ? "h-full transition-[width] duration-75"
                  : "w-full transition-[height] duration-75"
              }
              style={{
                ...(isHorizontal ? { width: `${pct}%` } : { height: `${pct}%` }),
                backgroundColor: fillHex,
                opacity: faderActive ? 0.55 : 0.25,
              }}
            />
            <div
              className={`absolute rounded-sm border border-frost/80 bg-slate shadow pointer-events-none ${
                isHorizontal
                  ? "top-0.5 bottom-0.5 w-3"
                  : "left-0.5 right-0.5 h-3"
              }`}
              style={
                isHorizontal
                  ? { left: `calc(${pct}% - 6px)` }
                  : { bottom: `calc(${pct}% - 6px)` }
              }
            />
          </div>
        </div>

        {/* Footer Readout */}
        <div
          className={`flex items-center justify-between gap-1 font-mono text-[10px] shrink-0 ${
            isHorizontal ? "w-14 flex-col items-end" : "w-full"
          }`}
        >
          <span
            data-testid={`live-fader-pct-${fader.id}`}
            className={faderActive ? "text-frost font-semibold" : "text-fog"}
          >
            {!isGroup && pct === 0 ? "REL" : `${pct}%`}
          </span>
          <span className="text-[9px] text-fog uppercase">
            {fader.source.kind === "raw_dmx"
              ? "DMX"
              : fader.source.kind === "scene_intensity"
                ? "SCN"
                : "GRP"}
          </span>
        </div>
        {midiSummary && !isHorizontal && (
          <div className="font-mono text-[9px] text-cobalt truncate w-full">
            {midiSummary}
          </div>
        )}
        {resizeHandle}
      </div>
    );
  }

  // --- SCENE TILE ---
  if (!scene) return null;
  const bank = scene.bank?.trim() || "Overlay";
  const accentColor = item.color || bankColors[bank] || "#3366CC";
  const label = item.label?.trim() || scene.name;
  const prio = clampPriority(scene.priority);
  const isFlash =
    item.trigger_mode === "flash" ||
    (item.trigger_mode === "inherit" && (Boolean(scene.flash_mode) || isSceneFlash));
  const { Icon: SceneTypeIcon, title: sceneTypeTitle, badgeClass } =
    resolveSceneVisual(scene, fxLibrary);

  return (
    <div
      data-testid={`live-grid-tile-${item.id}`}
      style={gridStyle}
      className={`relative flex ${isDragging ? "opacity-50" : ""}`}
    >
      <button
        type="button"
        data-testid={`live-scene-pad-${scene.id}`}
        data-tile-id={item.id}
        aria-pressed={isActive}
        style={{
          borderLeftWidth: "3px",
          borderLeftColor: isActive && !editMode ? "#FF5500" : accentColor,
        }}
        onPointerDown={(e) => {
          if (e.button === 2) return;
          if (editMode) {
            e.stopPropagation();
            onSelect();
            onStartDrag(item, e);
            return;
          }
          longPress.onPointerDown(e);
          if (isFlash && !keyMappingActive && !midiMappingActive) {
            onTriggerScene(scene.id);
          }
        }}
        onPointerMove={editMode ? undefined : longPress.onPointerMove}
        onPointerUp={(e) => {
          if (editMode) return;
          longPress.onPointerUp();
          if (isFlash && !keyMappingActive && !midiMappingActive) {
            onReleaseScene(scene.id);
          }
          void e;
        }}
        onPointerLeave={() => {
          if (editMode) return;
          longPress.onPointerCancel();
          if (isFlash && isActive && !keyMappingActive && !midiMappingActive) {
            onReleaseScene(scene.id);
          }
        }}
        onContextMenu={(e) => {
          if (fohShowLock) return;
          e.preventDefault();
          e.stopPropagation();
          onOpenContextMenu(item, e.clientX, e.clientY);
        }}
        onClick={(e) => {
          e.currentTarget.blur();
          e.stopPropagation();
          if (editMode) {
            onSelect();
            return;
          }
          if (keyMappingActive) {
            onSelectKeyTarget(item.id);
            return;
          }
          if (midiMappingActive) {
            onSelectMidiScene(scene.id);
            return;
          }
          if (isFlash) return;
          if (isActive) onReleaseScene(scene.id);
          else onTriggerScene(scene.id);
        }}
        className={`w-full h-full rounded-md border p-2 text-left font-sans transition-all flex flex-col justify-between gap-1 overflow-hidden select-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember ${
          editMode
            ? selected
              ? "bg-slate border-ember ring-1 ring-ember text-frost cursor-grab active:cursor-grabbing"
              : "bg-ink border-steel text-mist hover:border-fog cursor-grab active:cursor-grabbing"
            : isKeySelected || isMidiTargeted
              ? "bg-ember/30 border-frost ring-1 ring-ember text-frost"
              : isActive
                ? "bg-ember/25 border-ember text-frost shadow-[0_0_14px_rgba(255,85,0,0.35)]"
                : "bg-ink border-steel text-mist hover:border-fog hover:bg-slate"
        }`}
      >
        <div className="flex items-start justify-between gap-1.5 min-w-0 w-full">
          <span className="flex items-center gap-1.5 min-w-0">
            <span
              data-testid={`live-pad-type-icon-${scene.id}`}
              title={sceneTypeTitle}
              className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 ${badgeClass}`}
            >
              <SceneTypeIcon className="w-3 h-3" />
            </span>
            <span className="text-xs font-semibold leading-tight line-clamp-2">
              {label}
            </span>
          </span>
          <span
            className={`w-2 h-2 rounded-full shrink-0 mt-0.5 ${
              isActive
                ? "bg-ember shadow-[0_0_6px_#FF5500]"
                : "bg-steel/60"
            }`}
          />
        </div>

        <div className="flex items-center justify-between gap-1 font-mono text-[9px] text-fog w-full min-w-0">
          <span className={`truncate ${isActive ? "text-frost font-semibold" : ""}`}>
            {isActive ? "ACTIVE" : bank}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            {prio !== DEFAULT_SCENE_PRIORITY && (
              <span
                data-testid={`live-pad-prio-badge-${scene.id}`}
                className={`px-1 py-[1px] rounded border font-semibold ${
                  prio >= OVERRIDE_PRIORITY_THRESHOLD
                    ? "bg-ember/20 border-ember text-ember"
                    : "bg-slate-dark border-steel text-fog"
                }`}
              >
                P{prio}
              </span>
            )}
            {isFlash && (
              <span
                data-testid={`live-pad-flash-badge-${scene.id}`}
                title="Momentary Flash"
                className="px-1 py-[1px] rounded bg-slate-dark border border-steel text-ember inline-flex items-center"
              >
                <Zap className="w-2.5 h-2.5" />
              </span>
            )}
            {item.hotkey && (
              <span
                data-testid={`live-pad-hotkey-badge-${scene.id}`}
                title={`Keyboard shortcut: ${item.hotkey}`}
                className="px-1 py-[1px] rounded bg-slate-dark border border-steel text-mist inline-flex items-center gap-0.5"
              >
                <Keyboard className="w-2.5 h-2.5 text-fog" />
                <span>{item.hotkey.toUpperCase()}</span>
              </span>
            )}
            {midiSummary && (
              <span
                data-testid={`live-pad-midi-badge-${scene.id}`}
                title={`MIDI: ${midiSummary}`}
                className="px-1 py-[1px] rounded bg-slate-dark border border-steel text-cobalt"
              >
                {midiSummary}
              </span>
            )}
          </div>
        </div>
      </button>
      {resizeHandle}
    </div>
  );
}
