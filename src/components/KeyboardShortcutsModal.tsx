import { ScrollArea } from "./ui";
import { Keyboard, X } from "lucide-react";
import { useModalA11y } from "../lib/useModalA11y";
import { useTaktStore } from "../store/useTaktStore";

const SHORTCUT_GROUPS: ReadonlyArray<{
  title: string;
  items: ReadonlyArray<{ keys: string; action: string }>;
}> = [
  {
    title: "Global",
    items: [
      { keys: "Alt+1 … Alt+5", action: "Switch workspace (Fixtures, Patch, Studio, Live, Monitor)" },
      { keys: "Ctrl+,", action: "Open unified Settings modal" },
      { keys: "Ctrl + / - / 0", action: "Adjust / reset UI Scale (90%–130%)" },
      { keys: "Ctrl+Z / Ctrl+Y", action: "Undo / Redo show edits" },
      { keys: "Ctrl+S", action: "Save project (.takt.xml)" },
      { keys: "Shift+B", action: "Toggle global Blackout" },
      { keys: "?", action: "Open / close Keyboard Shortcuts" },
    ],
  },
  {
    title: "Live Control",
    items: [
      { keys: "T", action: "Tap Tempo / Sync Tap beat phase" },
      { keys: "1–8", action: "Switch MIDI controller Bank 1–8 (when MIDI tab open)" },
    ],
  },
  {
    title: "Timeline",
    items: [
      { keys: "Space", action: "Play / Pause timeline" },
      { keys: "W", action: "Cycle DJ Waveform mode (3-Band / RGB / Mono)" },
      { keys: "I / O", action: "Set A/B Loop In / Out at playhead" },
      { keys: "M", action: "Add section marker at playhead" },
      { keys: "[ / ]", action: "Jump to previous / next section marker" },
      { keys: "Delete", action: "Delete selected clip" },
      { keys: "Alt+Drag", action: "Duplicate clip while dragging" },
    ],
  },
];

export function KeyboardShortcutsModal() {
  const open = useTaktStore((s) => s.shortcutsModalOpen);
  const setOpen = useTaktStore((s) => s.setShortcutsModalOpen);

  const dialogRef = useModalA11y(open, () => setOpen(false));

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      data-testid="keyboard-shortcuts-modal"
      className="fixed inset-0 z-50 bg-void/80 flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl bg-slate-dark border border-steel rounded-panel shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-steel bg-ink">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-ember" />
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-frost">
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close Keyboard Shortcuts"
            data-testid="keyboard-shortcuts-close-btn"
            onClick={() => setOpen(false)}
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost hover:border-ember"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <ScrollArea className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 max-h-[70vh]">
          {SHORTCUT_GROUPS.map((group) => (
            <div
              key={group.title}
              className={`bg-pitch border border-steel/70 rounded p-3 flex flex-col gap-2 ${
                group.title === "Timeline" || group.title === "Global"
                  ? "sm:col-span-2"
                  : ""
              }`}
            >
              <h3 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ember">
                {group.title}
              </h3>
              <div className="flex flex-col gap-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="text-mist font-sans">{item.action}</span>
                    <kbd className="px-1.5 py-0.5 rounded border border-steel bg-ink font-mono text-[10px] text-frost shrink-0">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </ScrollArea>
      </div>
    </div>
  );
}
