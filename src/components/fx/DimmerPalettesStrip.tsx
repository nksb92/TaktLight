import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { DimmerPaletteDef } from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
} from "../ui";

function slugId(prefix: string, name: string, existingIds: string[]): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = `${prefix}_${clean || "item"}`;
  if (!existingIds.includes(base)) return base;
  let suffix = 2;
  while (existingIds.includes(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function DimmerPalettesStrip({
  onApplyPalette,
}: {
  onApplyPalette: (palette: DimmerPaletteDef) => void;
}) {
  const dimmerPalettes = useTaktStore((s) => s.showState.dimmer_palettes);
  const upsertDimmerPalette = useTaktStore((s) => s.upsertDimmerPalette);
  const deleteDimmerPalette = useTaktStore((s) => s.deleteDimmerPalette);

  const [dimmerName, setDimmerName] = useState("Studio 75%");
  const [dimmerStart, setDimmerStart] = useState(0.75);
  const [dimmerEnd, setDimmerEnd] = useState(0.75);
  const [ctxMenu, setCtxMenu] = useState<{
    palette: DimmerPaletteDef;
    x: number;
    y: number;
  } | null>(null);

  const handleSave = async () => {
    const id = slugId(
      "dim",
      dimmerName,
      dimmerPalettes.map((d) => d.id),
    );
    await upsertDimmerPalette({
      id,
      name: dimmerName.trim() || "Dimmer Palette",
      value_start: clamp01(dimmerStart),
      value_end: clamp01(dimmerEnd),
    });
  };

  return (
    <div className="flex-1 min-w-[200px] bg-slate-dark border border-steel rounded p-2.5 flex flex-col justify-between gap-2 font-mono text-[10px]">
      <div className="flex flex-col gap-1.5">
        <span className="text-fog uppercase font-semibold">
          Dimmer Palettes ({dimmerPalettes.length})
        </span>
        {dimmerPalettes.length === 0 ? (
          <span className="text-fog">No dimmer palettes saved.</span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {dimmerPalettes.map((dim) => (
              <button
                key={dim.id}
                type="button"
                data-testid={`recall-dimmer-palette-${dim.id}`}
                onClick={() => onApplyPalette(dim)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({ palette: dim, x: e.clientX, y: e.clientY });
                }}
                className="h-6 px-2 rounded border border-steel bg-ink text-frost hover:border-ember hover:bg-ember/20 inline-flex items-center gap-1 transition-colors"
                title={`Apply ${dim.name} (${Math.round(dim.value_start * 100)}%–${Math.round(dim.value_end * 100)}%) · Right-click to Edit or Delete`}
              >
                <span>{dim.name}</span>
                <span className="text-fog text-[9px]">
                  {Math.round(dim.value_start * 100)}–
                  {Math.round(dim.value_end * 100)}%
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-steel/60">
        <input
          aria-label="Dimmer Palette Name"
          type="text"
          value={dimmerName}
          onChange={(e) => setDimmerName(e.target.value)}
          placeholder="Palette name"
          className="h-7 w-28 bg-ink border border-steel rounded px-2 text-frost"
        />
        <label className="inline-flex items-center gap-1 text-fog">
          <span>Start</span>
          <input
            aria-label="Dimmer Start Value"
            type="number"
            min={0}
            max={1}
            step={0.05}
            value={dimmerStart}
            onChange={(e) => setDimmerStart(Number(e.target.value) || 0)}
            className="h-7 w-14 bg-ink border border-steel rounded px-1.5 text-frost"
          />
        </label>
        <label className="inline-flex items-center gap-1 text-fog">
          <span>End</span>
          <input
            aria-label="Dimmer End Value"
            type="number"
            min={0}
            max={1}
            step={0.05}
            value={dimmerEnd}
            onChange={(e) => setDimmerEnd(Number(e.target.value) || 0)}
            className="h-7 w-14 bg-ink border border-steel rounded px-1.5 text-frost"
          />
        </label>
        <button
          type="button"
          onClick={() => void handleSave()}
          className="h-7 inline-flex items-center justify-center px-2.5 rounded bg-ember hover:bg-burnt text-frost font-semibold"
        >
          Save Dimmer Palette
        </button>
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          testId={`dimmer-palette-context-menu-${ctxMenu.palette.id}`}
          onClose={() => setCtxMenu(null)}
        >
          <ContextMenuItem
            onClick={() => {
              onApplyPalette(ctxMenu.palette);
              setCtxMenu(null);
            }}
          >
            Apply "{ctxMenu.palette.name}"
          </ContextMenuItem>
          <ContextMenuItem
            icon={<Pencil className="w-3.5 h-3.5" />}
            onClick={() => {
              setDimmerName(ctxMenu.palette.name);
              setDimmerStart(ctxMenu.palette.value_start);
              setDimmerEnd(ctxMenu.palette.value_end);
              setCtxMenu(null);
            }}
          >
            Load into Editor
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            ariaLabel={`Delete dimmer ${ctxMenu.palette.name}`}
            icon={<Trash2 className="w-3.5 h-3.5" />}
            danger
            onClick={() => {
              const id = ctxMenu.palette.id;
              setCtxMenu(null);
              void deleteDimmerPalette(id);
            }}
          >
            Delete Palette
          </ContextMenuItem>
        </ContextMenu>
      )}
    </div>
  );
}
