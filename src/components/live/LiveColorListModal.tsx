import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  DEFAULT_CLUB_COLOR_LIST,
  type LiveColorListDef,
  type LiveColorSwatchDef,
} from "../../lib/liveControlLogic";
import { Modal } from "../ui/Modal";
import { ScrollArea } from "../ui/ScrollArea";

interface LiveColorListModalProps {
  open: boolean;
  onClose: () => void;
  initialList: LiveColorListDef;
  isNew?: boolean;
  canDelete?: boolean;
  onSave: (list: LiveColorListDef) => Promise<void> | void;
  onDelete?: (listId: string) => Promise<void> | void;
}

export function LiveColorListModal({
  open,
  onClose,
  initialList,
  isNew = false,
  canDelete = false,
  onSave,
  onDelete,
}: LiveColorListModalProps) {
  const [name, setName] = useState(initialList.name);
  const [swatches, setSwatches] = useState<LiveColorSwatchDef[]>(
    initialList.swatches,
  );

  useEffect(() => {
    if (!open) return;
    setName(initialList.name);
    setSwatches(initialList.swatches.map((sw) => ({ ...sw })));
  }, [open, initialList]);

  if (!open) return null;

  const handleSave = async () => {
    const cleanName = name.trim();
    if (!cleanName || swatches.length === 0) return;
    const id = isNew
      ? `cl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      : initialList.id;
    await onSave({
      id,
      name: cleanName,
      swatches: swatches
        .map((sw) => ({
          name: sw.name.trim() || sw.hex.toUpperCase(),
          hex: sw.hex.trim().toUpperCase(),
        }))
        .filter((sw) => Boolean(sw.hex)),
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isNew ? "New Color List" : "Edit Color List"}
      testId="live-color-list-modal"
      maxWidthClassName="max-w-lg"
      footer={
        <div className="w-full flex items-center justify-between gap-2">
          {canDelete && onDelete ? (
            <button
              type="button"
              data-testid="color-list-delete-btn"
              onClick={async () => {
                await onDelete(initialList.id);
                onClose();
              }}
              className="h-8 inline-flex items-center justify-center gap-1.5 rounded border border-signal/60 bg-signal/10 px-3 font-mono text-xs text-signal hover:bg-signal/20"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete List
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 inline-flex items-center justify-center rounded border border-steel bg-ink px-3 font-mono text-xs text-mist hover:text-frost"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="color-list-save-btn"
              disabled={!name.trim() || swatches.length === 0}
              onClick={() => void handleSave()}
              className="h-8 inline-flex items-center justify-center rounded border border-ember bg-ember px-4 font-mono text-xs font-semibold text-void hover:bg-burnt disabled:opacity-40"
            >
              Save List
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-end gap-2">
          <div className="flex-1 flex flex-col gap-1">
            <label
              htmlFor="color-list-name-input"
              className="font-mono text-[10px] uppercase tracking-wider text-fog"
            >
              List Name
            </label>
            <input
              id="color-list-name-input"
              data-testid="color-list-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Club Standard"
              className="h-8 rounded border border-steel bg-pitch px-2.5 font-sans text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
            />
          </div>
          <button
            type="button"
            data-testid="color-list-reset-club-btn"
            onClick={() =>
              setSwatches(
                DEFAULT_CLUB_COLOR_LIST.swatches.map((sw) => ({ ...sw })),
              )
            }
            className="h-8 inline-flex items-center justify-center gap-1 rounded border border-steel bg-ink px-2.5 font-mono text-[11px] text-mist hover:border-ember hover:text-frost"
            title="Reset swatches to Club Standard"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Defaults
          </button>
        </div>

        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] uppercase tracking-wider text-fog">
            Swatches ({swatches.length})
          </span>
          <button
            type="button"
            data-testid="color-list-add-swatch-btn"
            onClick={() =>
              setSwatches((prev) => [
                ...prev,
                { name: `Color ${prev.length + 1}`, hex: "#FF5500" },
              ])
            }
            className="h-7 inline-flex items-center justify-center gap-1 rounded border border-steel bg-ink px-2 font-mono text-[10px] text-mist hover:border-ember hover:text-frost"
          >
            <Plus className="w-3 h-3" />
            Add Swatch
          </button>
        </div>

        <ScrollArea className="max-h-64 pr-1">
          <div className="flex flex-col gap-1.5">
            {swatches.map((sw, idx) => (
              <div
                key={`${idx}-${sw.hex}`}
                className="flex items-center gap-2 rounded border border-steel/60 bg-pitch px-2 py-1.5"
              >
                <input
                  type="color"
                  aria-label={`Swatch ${idx + 1} color`}
                  value={/^#[0-9A-Fa-f]{6}$/.test(sw.hex) ? sw.hex : "#FFFFFF"}
                  onChange={(e) => {
                    const hex = e.target.value.toUpperCase();
                    setSwatches((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, hex } : item,
                      ),
                    );
                  }}
                  className="h-7 w-9 cursor-pointer rounded border border-steel bg-ink p-0.5 shrink-0"
                />
                <input
                  type="text"
                  aria-label={`Swatch ${idx + 1} name`}
                  value={sw.name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSwatches((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, name: val } : item,
                      ),
                    );
                  }}
                  className="h-7 flex-1 min-w-0 rounded border border-steel bg-ink px-2 font-sans text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                />
                <input
                  type="text"
                  aria-label={`Swatch ${idx + 1} hex`}
                  value={sw.hex}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setSwatches((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, hex: val } : item,
                      ),
                    );
                  }}
                  className="h-7 w-20 rounded border border-steel bg-ink px-2 font-mono text-[11px] text-mist focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                />
                <button
                  type="button"
                  aria-label={`Remove swatch ${sw.name}`}
                  disabled={swatches.length <= 1}
                  onClick={() =>
                    setSwatches((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:border-signal hover:text-signal disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </ScrollArea>
      </div>
    </Modal>
  );
}
