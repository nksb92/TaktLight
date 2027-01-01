import {
  ArrowLeft,
  ArrowRight,
  FolderPlus,
  Pencil,
  Plus,
  Trash2,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  clampPriority,
  DEFAULT_SCENE_PRIORITY,
  OVERRIDE_PRIORITY_THRESHOLD,
  type LiveTabDef,
  type LiveTabItemDef,
  type LiveTabTriggerMode,
} from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { Modal } from "../ui/Modal";
import { ScrollArea } from "../ui/ScrollArea";

interface CustomLiveTabViewProps {
  tab: LiveTabDef;
  fohShowLock: boolean;
  onDeletedTab?: () => void;
}

export function CustomLiveTabView({
  tab,
  fohShowLock,
  onDeletedTab,
}: CustomLiveTabViewProps) {
  const showState = useTaktStore((s) => s.showState);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const triggerScene = useTaktStore((s) => s.triggerScene);
  const releaseScene = useTaktStore((s) => s.releaseScene);
  const upsertLiveTab = useTaktStore((s) => s.upsertLiveTab);
  const deleteLiveTab = useTaktStore((s) => s.deleteLiveTab);

  const [editMode, setEditMode] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerBank, setPickerBank] = useState<string>("__all__");
  const [pickerSelectedIds, setPickerSelectedIds] = useState<string[]>([]);
  const [editingItem, setEditingItem] = useState<LiveTabItemDef | null>(null);
  const [sectionDraft, setSectionDraft] = useState("");
  const [renamingTab, setRenamingTab] = useState(false);
  const [tabNameDraft, setTabNameDraft] = useState(tab.name);

  useEffect(() => {
    if (fohShowLock) setEditMode(false);
  }, [fohShowLock]);

  useEffect(() => {
    setTabNameDraft(tab.name);
  }, [tab.id, tab.name]);

  const activeSceneIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const inst of activeScenes) {
      if (inst.release_t_sec === null || inst.release_t_sec === undefined) {
        s.add(inst.scene_id);
      }
    }
    return s;
  }, [activeScenes]);

  const sceneById = useMemo(() => {
    const m = new Map<string, (typeof showState.scenes)[number]>();
    for (const sc of showState.scenes) m.set(sc.id, sc);
    return m;
  }, [showState.scenes]);

  // Strict per-tab hotkey isolation (#43.2): only this tab's item hotkeys fire here
  useEffect(() => {
    if (editMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      const pressed = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const matched = tab.items.find(
        (it) => it.hotkey && it.hotkey.toUpperCase() === pressed,
      );
      if (!matched) return;
      const sc = sceneById.get(matched.scene_id);
      if (!sc) return;
      e.preventDefault();
      e.stopPropagation();
      const isFlash =
        matched.trigger_mode === "flash" ||
        (matched.trigger_mode === "inherit" && Boolean(sc.flash_mode));
      if (isFlash) {
        void triggerScene(sc.id);
      } else if (activeSceneIdSet.has(sc.id)) {
        void releaseScene(sc.id);
      } else {
        void triggerScene(sc.id);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const pressed = e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const matched = tab.items.find(
        (it) => it.hotkey && it.hotkey.toUpperCase() === pressed,
      );
      if (!matched) return;
      const sc = sceneById.get(matched.scene_id);
      if (!sc) return;
      const isFlash =
        matched.trigger_mode === "flash" ||
        (matched.trigger_mode === "inherit" && Boolean(sc.flash_mode));
      if (isFlash) {
        void releaseScene(sc.id);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", onKeyUp, { capture: true });
    };
  }, [editMode, tab.items, sceneById, activeSceneIdSet, triggerScene, releaseScene]);

  const banks = useMemo(() => {
    const set = new Set<string>();
    for (const sc of showState.scenes) {
      set.add(sc.bank?.trim() || "Unassigned");
    }
    return Array.from(set);
  }, [showState.scenes]);

  const unsectionedItems = useMemo(
    () =>
      tab.items.filter(
        (it) =>
          !it.section_id ||
          !tab.sections.some((sec) => sec.id === it.section_id),
      ),
    [tab.items, tab.sections],
  );

  const moveItem = (itemId: string, dir: -1 | 1) => {
    const idx = tab.items.findIndex((it) => it.id === itemId);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= tab.items.length) return;
    const next = [...tab.items];
    [next[idx], next[swap]] = [next[swap], next[idx]];
    void upsertLiveTab({ ...tab, items: next });
  };

  const removeItem = (itemId: string) => {
    void upsertLiveTab({
      ...tab,
      items: tab.items.filter((it) => it.id !== itemId),
    });
  };

  const addSection = () => {
    const clean = sectionDraft.trim();
    if (!clean) return;
    const id = `sec_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    void upsertLiveTab({
      ...tab,
      sections: [...tab.sections, { id, name: clean, color: null }],
    });
    setSectionDraft("");
  };

  const removeSection = (sectionId: string) => {
    void upsertLiveTab({
      ...tab,
      sections: tab.sections.filter((s) => s.id !== sectionId),
      items: tab.items.map((it) =>
        it.section_id === sectionId ? { ...it, section_id: null } : it,
      ),
    });
  };

  const renderItemCard = (item: LiveTabItemDef) => {
    const sc = sceneById.get(item.scene_id);
    if (!sc) return null;
    const isActive = activeSceneIdSet.has(sc.id);
    const label = item.label?.trim() || sc.name;
    const prio = clampPriority(sc.priority);
    const isFlash =
      item.trigger_mode === "flash" ||
      (item.trigger_mode === "inherit" && Boolean(sc.flash_mode));
    const accentColor = item.color || (sc.bank ? showState.bank_colors?.[sc.bank] : null);
    const idx = tab.items.findIndex((x) => x.id === item.id);

    return (
      <div key={item.id} className="relative flex flex-col">
        <button
          type="button"
          data-testid={`custom-tab-item-${item.id}`}
          aria-pressed={isActive}
          onPointerDown={
            !editMode && isFlash
              ? () => void triggerScene(sc.id)
              : undefined
          }
          onPointerUp={
            !editMode && isFlash
              ? () => void releaseScene(sc.id)
              : undefined
          }
          onPointerLeave={
            !editMode && isFlash && isActive
              ? () => void releaseScene(sc.id)
              : undefined
          }
          onClick={(e) => {
            e.currentTarget.blur();
            if (editMode) {
              setEditingItem({ ...item });
              return;
            }
            if (isFlash) return;
            if (isActive) void releaseScene(sc.id);
            else void triggerScene(sc.id);
          }}
          style={
            !isActive && accentColor
              ? { borderColor: `${accentColor}88` }
              : undefined
          }
          className={`h-20 rounded-md border p-2 text-left font-sans transition-all flex flex-col justify-between ${
            isActive
              ? "bg-ember/25 border-ember text-frost shadow-sm"
              : "bg-ink border-steel text-mist hover:border-fog"
          }`}
        >
          <div className="flex items-start justify-between gap-1">
            <span className="text-xs font-semibold leading-tight line-clamp-2">
              {label}
            </span>
            {isFlash && (
              <span className="px-1 rounded bg-pitch border border-steel/70 font-mono text-[9px] text-ember shrink-0 inline-flex items-center">
                <Zap className="w-2.5 h-2.5" />
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-1 font-mono text-[9px]">
            <span className="text-fog truncate">
              {isActive ? "ACTIVE" : sc.bank || "Scene"}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {prio !== DEFAULT_SCENE_PRIORITY && (
                <span
                  className={`px-1 rounded border ${
                    prio >= OVERRIDE_PRIORITY_THRESHOLD
                      ? "border-ember text-ember"
                      : "border-steel text-fog"
                  }`}
                >
                  P{prio}
                </span>
              )}
              {item.hotkey && (
                <span className="px-1 rounded bg-pitch border border-steel text-frost">
                  {item.hotkey.toUpperCase()}
                </span>
              )}
            </div>
          </div>
        </button>

        {editMode && (
          <div className="mt-1 flex items-center justify-between gap-1">
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label={`Move ${label} left`}
                disabled={idx <= 0}
                onClick={() => moveItem(item.id, -1)}
                className="h-5 w-5 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-frost disabled:opacity-30"
              >
                <ArrowLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label={`Move ${label} right`}
                disabled={idx >= tab.items.length - 1}
                onClick={() => moveItem(item.id, 1)}
                className="h-5 w-5 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:text-frost disabled:opacity-30"
              >
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                data-testid={`custom-tab-edit-item-${item.id}`}
                aria-label={`Edit ${label}`}
                onClick={() => setEditingItem({ ...item })}
                className="h-5 w-5 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:border-ember hover:text-frost"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                data-testid={`custom-tab-remove-item-${item.id}`}
                aria-label={`Remove ${label}`}
                onClick={() => removeItem(item.id)}
                className="h-5 w-5 inline-flex items-center justify-center rounded border border-steel bg-pitch text-fog hover:border-signal hover:text-signal"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid={`custom-live-tab-${tab.id}`}
      className="flex flex-col gap-2 min-h-0 flex-1 overflow-hidden"
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          {renamingTab ? (
            <form
              className="flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (tabNameDraft.trim()) {
                  void upsertLiveTab({ ...tab, name: tabNameDraft.trim() });
                }
                setRenamingTab(false);
              }}
            >
              <input
                type="text"
                aria-label="Custom Tab Name"
                value={tabNameDraft}
                onChange={(e) => setTabNameDraft(e.target.value)}
                className="h-7 rounded border border-ember bg-pitch px-2 font-sans text-xs text-frost outline-none"
              />
              <button
                type="submit"
                className="h-7 px-2 rounded border border-ember bg-ember text-void font-mono text-[10px] font-semibold"
              >
                Save
              </button>
            </form>
          ) : (
            <span className="font-mono text-xs font-semibold text-frost">
              {tab.name} ({tab.items.length})
            </span>
          )}
        </div>

        {!fohShowLock && (
          <div className="flex flex-wrap items-center gap-1.5">
            {editMode && (
              <>
                <button
                  type="button"
                  data-testid="custom-tab-add-scenes-btn"
                  onClick={() => {
                    setPickerSelectedIds([]);
                    setPickerOpen(true);
                  }}
                  className="h-7 inline-flex items-center gap-1 rounded border border-ember bg-ember/20 px-2 font-mono text-[10px] font-semibold text-frost hover:bg-ember/30"
                >
                  <Plus className="w-3 h-3" />
                  Add Scenes
                </button>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    aria-label="New Section Name"
                    data-testid="custom-tab-section-input"
                    value={sectionDraft}
                    onChange={(e) => setSectionDraft(e.target.value)}
                    placeholder="Section name…"
                    className="h-7 w-28 rounded border border-steel bg-pitch px-2 font-sans text-xs text-frost outline-none focus:border-ember"
                  />
                  <button
                    type="button"
                    data-testid="custom-tab-add-section-btn"
                    disabled={!sectionDraft.trim()}
                    onClick={addSection}
                    className="h-7 inline-flex items-center gap-1 rounded border border-steel bg-ink px-2 font-mono text-[10px] text-mist hover:border-ember hover:text-frost disabled:opacity-40"
                  >
                    <FolderPlus className="w-3 h-3" />
                    Section
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setRenamingTab((v) => !v)}
                  className="h-7 inline-flex items-center gap-1 rounded border border-steel bg-ink px-2 font-mono text-[10px] text-mist hover:border-ember"
                >
                  Rename
                </button>
                <button
                  type="button"
                  data-testid="custom-tab-delete-btn"
                  onClick={() => {
                    void deleteLiveTab(tab.id);
                    onDeletedTab?.();
                  }}
                  className="h-7 inline-flex items-center gap-1 rounded border border-signal/60 bg-signal/10 px-2 font-mono text-[10px] text-signal hover:bg-signal/20"
                >
                  <Trash2 className="w-3 h-3" />
                  Delete Tab
                </button>
              </>
            )}
            <button
              type="button"
              data-testid="custom-tab-edit-mode-btn"
              aria-pressed={editMode}
              onClick={() => setEditMode((v) => !v)}
              className={`h-7 inline-flex items-center gap-1 rounded border px-2.5 font-mono text-[10px] font-semibold uppercase transition-colors ${
                editMode
                  ? "border-ember bg-ember text-void"
                  : "border-steel bg-ink text-mist hover:border-ember hover:text-frost"
              }`}
            >
              <Pencil className="w-3 h-3" />
              {editMode ? "Done Editing" : "Edit Tab"}
            </button>
          </div>
        )}
      </div>

      {/* Grid & Sections */}
      <ScrollArea className="flex-1 min-h-0">
        {tab.items.length === 0 && tab.sections.length === 0 ? (
          <div className="h-40 flex flex-col items-center justify-center gap-2 rounded border border-dashed border-steel/70 bg-pitch/50 font-mono text-xs text-fog">
            <span>Custom tab is empty.</span>
            {!fohShowLock && (
              <button
                type="button"
                data-testid="custom-tab-empty-add-btn"
                onClick={() => {
                  setEditMode(true);
                  setPickerSelectedIds([]);
                  setPickerOpen(true);
                }}
                className="h-7 px-3 rounded border border-ember bg-ember/20 text-frost text-[11px] font-semibold"
              >
                + Add Scenes
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 pr-1">
            {unsectionedItems.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2">
                {unsectionedItems.map(renderItemCard)}
              </div>
            )}

            {tab.sections.map((sec) => {
              const secItems = tab.items.filter(
                (it) => it.section_id === sec.id,
              );
              return (
                <div
                  key={sec.id}
                  data-testid={`custom-tab-section-${sec.id}`}
                  className="rounded border border-steel/60 bg-pitch/60 p-2 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-mist">
                      {sec.name} ({secItems.length})
                    </span>
                    {editMode && (
                      <button
                        type="button"
                        onClick={() => removeSection(sec.id)}
                        className="h-5 px-1.5 rounded border border-steel bg-ink font-mono text-[9px] text-fog hover:border-signal hover:text-signal"
                      >
                        Remove Section
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2">
                    {secItems.map(renderItemCard)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ScrollArea>

      {/* Multi-Select Bank-Filterable Add Scenes Modal */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={`Add Scenes to "${tab.name}"`}
        testId="custom-tab-add-scenes-modal"
        maxWidthClassName="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="h-8 px-3 rounded border border-steel bg-ink font-mono text-xs text-mist hover:text-frost"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="custom-tab-confirm-add-scenes-btn"
              disabled={pickerSelectedIds.length === 0}
              onClick={() => {
                const now = Date.now();
                const newItems: LiveTabItemDef[] = pickerSelectedIds.map(
                  (sid, i) => ({
                    id: `ti_${now}_${i}_${Math.random().toString(36).slice(2, 5)}`,
                    scene_id: sid,
                    label: null,
                    color: null,
                    trigger_mode: "inherit",
                    hotkey: null,
                    section_id: null,
                  }),
                );
                void upsertLiveTab({
                  ...tab,
                  items: [...tab.items, ...newItems],
                });
                setPickerOpen(false);
              }}
              className="h-8 px-4 rounded border border-ember bg-ember font-mono text-xs font-semibold text-void hover:bg-burnt disabled:opacity-40"
            >
              Add ({pickerSelectedIds.length})
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPickerBank("__all__")}
              className={`h-7 px-2.5 rounded border font-mono text-[11px] inline-flex items-center justify-center ${
                pickerBank === "__all__"
                  ? "border-frost bg-frost text-void font-semibold"
                  : "border-steel bg-ink text-fog hover:text-mist"
              }`}
            >
              All Banks
            </button>
            {banks.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setPickerBank(b)}
                className={`h-7 px-2.5 rounded border font-mono text-[11px] inline-flex items-center justify-center ${
                  pickerBank === b
                    ? "border-ember bg-ember/25 text-frost font-semibold"
                    : "border-steel bg-ink text-fog hover:text-mist"
                }`}
              >
                {b}
              </button>
            ))}
          </div>

          <ScrollArea className="max-h-72 min-h-[120px] pr-1">
            <div className="grid grid-cols-2 gap-2">
              {showState.scenes
                .filter(
                  (sc) =>
                    pickerBank === "__all__" ||
                    (sc.bank?.trim() || "Unassigned") === pickerBank,
                )
                .map((sc) => {
                  const selected = pickerSelectedIds.includes(sc.id);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      data-testid={`custom-tab-pick-scene-${sc.id}`}
                      aria-pressed={selected}
                      onClick={() =>
                        setPickerSelectedIds((prev) =>
                          prev.includes(sc.id)
                            ? prev.filter((id) => id !== sc.id)
                            : [...prev, sc.id],
                        )
                      }
                      className={`h-9 px-3 rounded border text-left font-sans text-xs flex items-center justify-between gap-2 ${
                        selected
                          ? "border-ember bg-ember/20 text-frost font-semibold"
                          : "border-steel bg-pitch text-mist hover:border-fog"
                      }`}
                    >
                      <span className="truncate">{sc.name}</span>
                      <span className="font-mono text-[10px] text-fog shrink-0">
                        {sc.bank || "—"}
                      </span>
                    </button>
                  );
                })}
            </div>
          </ScrollArea>
        </div>
      </Modal>

      {/* Per-Item Override Editor Modal */}
      <Modal
        open={editingItem !== null}
        onClose={() => setEditingItem(null)}
        title="Customize Pad"
        testId="custom-tab-item-modal"
        maxWidthClassName="max-w-sm"
        footer={
          editingItem ? (
            <>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="h-8 px-3 rounded border border-steel bg-ink font-mono text-xs text-mist hover:text-frost"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="custom-tab-item-save-btn"
                onClick={() => {
                  void upsertLiveTab({
                    ...tab,
                    items: tab.items.map((it) =>
                      it.id === editingItem.id ? editingItem : it,
                    ),
                  });
                  setEditingItem(null);
                }}
                className="h-8 px-4 rounded border border-ember bg-ember font-mono text-xs font-semibold text-void hover:bg-burnt"
              >
                Save Pad
              </button>
            </>
          ) : undefined
        }
      >
        {editingItem && (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px] uppercase text-fog">
                Custom Label (optional)
              </span>
              <input
                type="text"
                data-testid="custom-tab-item-label-input"
                value={editingItem.label ?? ""}
                onChange={(e) =>
                  setEditingItem({
                    ...editingItem,
                    label: e.target.value || null,
                  })
                }
                placeholder="Inherit scene name"
                className="h-8 rounded border border-steel bg-pitch px-2.5 font-sans text-xs text-frost"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px] uppercase text-fog">
                Trigger Mode
              </span>
              <select
                data-testid="custom-tab-item-trigger-select"
                value={editingItem.trigger_mode}
                onChange={(e) =>
                  setEditingItem({
                    ...editingItem,
                    trigger_mode: e.target.value as LiveTabTriggerMode,
                  })
                }
                className="h-8 rounded border border-steel bg-pitch px-2.5 font-mono text-xs text-frost"
              >
                <option value="inherit">Inherit from Scene</option>
                <option value="latch">Latch (Toggle)</option>
                <option value="flash">Flash (Momentary)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-mono text-[10px] uppercase text-fog">
                Tab-Scoped Hotkey (optional)
              </span>
              <input
                type="text"
                data-testid="custom-tab-item-hotkey-input"
                maxLength={12}
                value={editingItem.hotkey ?? ""}
                onChange={(e) =>
                  setEditingItem({
                    ...editingItem,
                    hotkey: e.target.value.trim().toUpperCase() || null,
                  })
                }
                placeholder="e.g. Q, 1, F1"
                className="h-8 rounded border border-steel bg-pitch px-2.5 font-mono text-xs text-frost"
              />
            </label>

            {tab.sections.length > 0 && (
              <label className="flex flex-col gap-1">
                <span className="font-mono text-[10px] uppercase text-fog">
                  Section
                </span>
                <select
                  value={editingItem.section_id ?? ""}
                  onChange={(e) =>
                    setEditingItem({
                      ...editingItem,
                      section_id: e.target.value || null,
                    })
                  }
                  className="h-8 rounded border border-steel bg-pitch px-2.5 font-sans text-xs text-frost"
                >
                  <option value="">(Top Grid)</option>
                  {tab.sections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
