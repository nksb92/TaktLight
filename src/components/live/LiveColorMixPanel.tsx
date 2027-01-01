import { Palette, Pencil, Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  DEFAULT_CLUB_COLOR_LIST,
  getActiveColorList,
  getEffectiveColorLists,
  type LiveColorListDef,
} from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { ScrollArea } from "../ui/ScrollArea";
import { LiveColorListModal } from "./LiveColorListModal";

interface LiveColorMixPanelProps {
  keyMappingActive: boolean;
  selectedMappingTarget: string | null;
  onSelectKeyTarget: (target: string) => void;
  keyBindings: Record<string, string>;
}

export function LiveColorMixPanel({
  keyMappingActive,
  selectedMappingTarget,
  onSelectKeyTarget,
  keyBindings,
}: LiveColorMixPanelProps) {
  const showState = useTaktStore((s) => s.showState);
  const fohShowLock = useTaktStore((s) => s.fohShowLock);
  const liveMainColor = useTaktStore((s) => s.liveMainColor);
  const liveAccentColor = useTaktStore((s) => s.liveAccentColor);
  const colorMixOverrides = useTaktStore((s) => s.colorMixOverrides);
  const setLiveColorVar = useTaktStore((s) => s.setLiveColorVar);
  const setColorMixOverride = useTaktStore((s) => s.setColorMixOverride);
  const releaseColorMixOverride = useTaktStore((s) => s.releaseColorMixOverride);
  const clearColorMixOverrides = useTaktStore((s) => s.clearColorMixOverrides);
  const upsertColorList = useTaktStore((s) => s.upsertColorList);
  const deleteColorList = useTaktStore((s) => s.deleteColorList);
  const setActiveColorList = useTaktStore((s) => s.setActiveColorList);

  const [editModalState, setEditModalState] = useState<{
    open: boolean;
    list: LiveColorListDef;
    isNew: boolean;
    canDelete: boolean;
  }>({
    open: false,
    list: DEFAULT_CLUB_COLOR_LIST,
    isNew: false,
    canDelete: false,
  });

  const lists = useMemo(
    () => getEffectiveColorLists(showState.color_lists),
    [showState.color_lists],
  );
  const activeList = useMemo(
    () => getActiveColorList(showState.color_lists, showState.active_color_list_id),
    [showState.color_lists, showState.active_color_list_id],
  );

  // Active (non-releasing) override hex per target_group
  const activeOverrideByGroup = useMemo(() => {
    const map = new Map<string, string>();
    const sorted = [...colorMixOverrides].sort((a, b) =>
      a.trigger_order < b.trigger_order ? -1 : a.trigger_order > b.trigger_order ? 1 : 0,
    );
    for (const ov of sorted) {
      if (ov.release_t_sec === null || ov.release_t_sec === undefined) {
        map.set(ov.target_group, ov.hex.toUpperCase());
      }
    }
    return map;
  }, [colorMixOverrides]);

  const targetToKey = useMemo(() => {
    const rev = new Map<string, string>();
    for (const [target, k] of Object.entries(keyBindings)) {
      if (k) rev.set(target, k.toUpperCase());
    }
    return rev;
  }, [keyBindings]);

  const matrixRows = useMemo(
    () => [
      { id: "all", name: "ALL" },
      ...showState.groups.map((g) => ({ id: g.id, name: g.name })),
    ],
    [showState.groups],
  );

  const hasUserList = (showState.color_lists ?? []).some(
    (l) => l.id === activeList.id,
  );

  return (
    <div
      data-testid="live-color-mix-panel"
      className="flex flex-col gap-3 min-h-0 flex-1 overflow-hidden"
    >
      {/* Header Row: Color List Picker + Edit / New / Clear All */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <Palette className="w-3.5 h-3.5 text-fog shrink-0" />
          <select
            aria-label="Active Color List"
            data-testid="color-mix-list-select"
            value={activeList.id}
            onChange={(e) => void setActiveColorList(e.target.value)}
            className="h-7 rounded border border-steel bg-pitch px-2 font-mono text-[11px] text-frost outline-none focus:border-ember"
          >
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          {!fohShowLock && (
            <>
              <button
                type="button"
                data-testid="color-mix-edit-list-btn"
                onClick={() =>
                  setEditModalState({
                    open: true,
                    list: activeList,
                    isNew: false,
                    canDelete: hasUserList,
                  })
                }
                className="h-7 inline-flex items-center justify-center gap-1 rounded border border-steel bg-ink px-2 font-mono text-[10px] text-mist hover:border-ember hover:text-frost"
              >
                <Pencil className="w-3 h-3" />
                Edit Colors
              </button>
              <button
                type="button"
                data-testid="color-mix-new-list-btn"
                onClick={() =>
                  setEditModalState({
                    open: true,
                    list: {
                      id: "",
                      name: `Custom List ${lists.length + 1}`,
                      swatches: DEFAULT_CLUB_COLOR_LIST.swatches.map((s) => ({
                        ...s,
                      })),
                    },
                    isNew: true,
                    canDelete: false,
                  })
                }
                className="h-7 inline-flex items-center justify-center gap-1 rounded border border-steel bg-ink px-2 font-mono text-[10px] text-mist hover:border-ember hover:text-frost"
              >
                <Plus className="w-3 h-3" />
                New List
              </button>
            </>
          )}
        </div>

        <button
          type="button"
          data-testid="color-mix-release-all-btn"
          disabled={activeOverrideByGroup.size === 0}
          onClick={(e) => {
            e.currentTarget.blur();
            void clearColorMixOverrides();
          }}
          className="h-7 inline-flex items-center justify-center gap-1 rounded border border-steel bg-ink px-2.5 font-mono text-[10px] text-mist hover:border-ember hover:text-frost disabled:opacity-40"
        >
          <X className="w-3 h-3" />
          Release All ({activeOverrideByGroup.size})
        </button>
      </div>

      {/* Section 1: MAIN & ACCENT Live FX Variables */}
      <div className="rounded border border-steel/70 bg-pitch p-2.5 flex flex-col gap-2 shrink-0">
        {(
          [
            {
              slot: "main" as const,
              label: "MAIN",
              activeHex: liveMainColor.toUpperCase(),
            },
            {
              slot: "accent" as const,
              label: "ACCENT",
              activeHex: liveAccentColor.toUpperCase(),
            },
          ] as const
        ).map(({ slot, label, activeHex }) => (
          <div key={slot} className="flex items-center gap-2">
            <div className="w-16 shrink-0 flex items-center gap-1.5">
              <span
                className="w-3 h-3 rounded-sm border border-steel shrink-0"
                style={{ backgroundColor: activeHex }}
              />
              <span className="font-mono text-[10px] font-semibold tracking-wider text-mist">
                {label}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 flex-1">
              {activeList.swatches.map((sw) => {
                const hex = sw.hex.toUpperCase();
                const isActive = activeHex === hex;
                const mapTarget = `colormix:${slot}:${hex}`;
                const boundKey = targetToKey.get(mapTarget);
                const isKeySelected =
                  keyMappingActive && selectedMappingTarget === mapTarget;
                return (
                  <button
                    key={`${slot}-${hex}`}
                    type="button"
                    data-testid={`colormix-${slot}-${hex.replace("#", "")}`}
                    title={`${label}: ${sw.name} (${hex})`}
                    aria-pressed={isActive}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      if (keyMappingActive) {
                        onSelectKeyTarget(mapTarget);
                        return;
                      }
                      void setLiveColorVar(slot, hex);
                    }}
                    className={`relative h-7 min-w-[44px] px-2 rounded border font-mono text-[9px] font-semibold transition-all flex items-center justify-center ${
                      isKeySelected
                        ? "ring-2 ring-ember border-ember"
                        : keyMappingActive
                          ? "ring-1 ring-ember/60 border-steel"
                          : isActive
                            ? "border-frost ring-2 ring-ember scale-[1.03]"
                            : "border-steel/70 hover:border-frost"
                    }`}
                    style={{ backgroundColor: hex }}
                  >
                    {boundKey && (
                      <span className="px-1 rounded bg-void/85 text-frost text-[8px]">
                        {boundKey}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Section 2: LTP Group x Color Matrix */}
      <ScrollArea className="flex-1 min-h-0 rounded border border-steel/70 bg-pitch p-2">
        <div className="min-w-max flex flex-col gap-1.5">
          {/* Column headers */}
          <div className="flex items-center gap-1.5 pb-1 border-b border-steel/50">
            <div className="w-28 shrink-0 font-mono text-[9px] uppercase tracking-wider text-fog px-1">
              Group × Color
            </div>
            <div className="w-12 shrink-0 text-center font-mono text-[9px] uppercase tracking-wider text-fog">
              Rel
            </div>
            {activeList.swatches.map((sw) => (
              <div
                key={`hdr-${sw.hex}`}
                className="w-10 shrink-0 text-center font-mono text-[9px] text-fog truncate"
                title={sw.name}
              >
                {sw.name}
              </div>
            ))}
          </div>

          {matrixRows.map((row) => {
            const activeHex = activeOverrideByGroup.get(row.id) ?? null;
            return (
              <div
                key={row.id}
                data-testid={`colormix-row-${row.id}`}
                className="flex items-center gap-1.5 py-0.5"
              >
                <div
                  className="w-28 shrink-0 font-sans text-xs font-medium text-frost truncate px-1"
                  title={row.name}
                >
                  {row.name}
                </div>
                <button
                  type="button"
                  data-testid={`colormix-release-${row.id}`}
                  aria-label={`Release ${row.name} color override`}
                  disabled={!activeHex}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    void releaseColorMixOverride(row.id);
                  }}
                  className={`w-12 h-7 shrink-0 rounded border font-mono text-[10px] inline-flex items-center justify-center transition-colors ${
                    activeHex
                      ? "border-ember/70 bg-ember/15 text-frost hover:bg-ember/25"
                      : "border-steel/50 bg-ink text-fog opacity-40"
                  }`}
                >
                  ×
                </button>
                {activeList.swatches.map((sw) => {
                  const hex = sw.hex.toUpperCase();
                  const isActive = activeHex === hex;
                  const mapTarget = `colormix:matrix:${row.id}:${hex}`;
                  const boundKey = targetToKey.get(mapTarget);
                  const isKeySelected =
                    keyMappingActive && selectedMappingTarget === mapTarget;
                  return (
                    <button
                      key={`${row.id}-${hex}`}
                      type="button"
                      data-testid={`colormix-cell-${row.id}-${hex.replace("#", "")}`}
                      aria-label={`${row.name} ${sw.name}`}
                      aria-pressed={isActive}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        if (keyMappingActive) {
                          onSelectKeyTarget(mapTarget);
                          return;
                        }
                        if (isActive) {
                          void releaseColorMixOverride(row.id);
                        } else {
                          void setColorMixOverride(row.id, hex);
                        }
                      }}
                      className={`w-10 h-7 shrink-0 rounded border transition-all flex items-center justify-center ${
                        isKeySelected
                          ? "ring-2 ring-ember border-ember"
                          : keyMappingActive
                            ? "ring-1 ring-ember/60 border-steel"
                            : isActive
                              ? "border-frost ring-2 ring-ember scale-[1.05]"
                              : "border-steel/60 opacity-85 hover:opacity-100 hover:border-frost"
                      }`}
                      style={{ backgroundColor: hex }}
                    >
                      {boundKey && (
                        <span className="px-0.5 rounded bg-void/85 font-mono text-[8px] text-frost">
                          {boundKey}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </ScrollArea>

      <LiveColorListModal
        open={editModalState.open}
        onClose={() =>
          setEditModalState((prev) => ({ ...prev, open: false }))
        }
        initialList={editModalState.list}
        isNew={editModalState.isNew}
        canDelete={editModalState.canDelete}
        onSave={async (list) => {
          await upsertColorList(list);
          await setActiveColorList(list.id);
        }}
        onDelete={async (id) => {
          await deleteColorList(id);
        }}
      />
    </div>
  );
}
