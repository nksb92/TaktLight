import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Copy,
  Pencil,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { LiveTabDef } from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
  Modal,
} from "../ui";

export interface LiveWorkspaceMenusProps {
  fohShowLock: boolean;
  pages: readonly LiveTabDef[];
  isSeededVirtual: boolean;
  liveMainTab: string;
  setLiveMainTab: (tab: string) => void;
  tabContextMenu: { tabKey: string; x: number; y: number } | null;
  setTabContextMenu: (v: { tabKey: string; x: number; y: number } | null) => void;
  onEnsurePersistedPages: () => Promise<void>;
}

export function resolveLivePopoutSpec(
  tabKey: string,
  livePages: readonly LiveTabDef[] | undefined,
): { panelId: string; title: string } {
  const panelId = tabKey;
  const title =
    tabKey === "color_mix"
      ? "Color Mix"
      : tabKey === "cue_list"
        ? "Cue List (GO)"
        : (livePages ?? []).find((t) => `tab:${t.id}` === tabKey)?.name ??
          "Live Page";
  return { panelId, title };
}

export function LiveWorkspaceMenus({
  fohShowLock,
  pages,
  isSeededVirtual,
  liveMainTab,
  setLiveMainTab,
  tabContextMenu,
  setTabContextMenu,
  onEnsurePersistedPages,
}: LiveWorkspaceMenusProps) {
  const upsertLiveTab = useTaktStore((s) => s.upsertLiveTab);
  const deleteLiveTab = useTaktStore((s) => s.deleteLiveTab);
  const reorderLiveTabs = useTaktStore((s) => s.reorderLiveTabs);
  const openPopoutWindow = useTaktStore((s) => s.openPopoutWindow);

  const [renamingPage, setRenamingPage] = useState<LiveTabDef | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  useEffect(() => {
    if (renamingPage) {
      setRenameDraft(renamingPage.name);
    }
  }, [renamingPage]);

  const ctxPageIdx =
    tabContextMenu && tabContextMenu.tabKey.startsWith("tab:")
      ? pages.findIndex((t) => `tab:${t.id}` === tabContextMenu.tabKey)
      : -1;
  const ctxPage = ctxPageIdx >= 0 ? pages[ctxPageIdx] : null;

  const movePage = async (idx: number, delta: -1 | 1) => {
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= pages.length) return;
    if (isSeededVirtual) await onEnsurePersistedPages();
    const ids = pages.map((p) => p.id);
    [ids[idx], ids[swap]] = [ids[swap], ids[idx]];
    await reorderLiveTabs(ids);
  };

  return (
    <>
      {tabContextMenu && (
        <ContextMenu
          x={tabContextMenu.x}
          y={tabContextMenu.y}
          testId={`live-tab-context-menu-${tabContextMenu.tabKey}`}
          onClose={() => setTabContextMenu(null)}
        >
          <ContextMenuItem
            testId="live-popout-active-tab-btn"
            icon={<ArrowUpRight className="w-3.5 h-3.5" />}
            onClick={() => {
              const { panelId, title } = resolveLivePopoutSpec(
                tabContextMenu.tabKey,
                pages,
              );
              setTabContextMenu(null);
              void openPopoutWindow(panelId, title);
            }}
          >
            Pop Out Window
          </ContextMenuItem>

          {ctxPage && !fohShowLock && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                testId="live-tab-ctx-rename"
                icon={<Pencil className="w-3.5 h-3.5" />}
                onClick={() => {
                  setRenamingPage(ctxPage);
                  setTabContextMenu(null);
                }}
              >
                Rename Page…
              </ContextMenuItem>
              <ContextMenuItem
                testId="live-tab-ctx-duplicate"
                icon={<Copy className="w-3.5 h-3.5" />}
                onClick={() => {
                  const run = async () => {
                    if (isSeededVirtual) await onEnsurePersistedPages();
                    const id = `page_${Date.now()}_${pages.length + 1}`;
                    await upsertLiveTab({
                      ...ctxPage,
                      id,
                      name: `${ctxPage.name} Copy`,
                      auto_append_scenes: false,
                    });
                    setLiveMainTab(`tab:${id}`);
                  };
                  void run();
                  setTabContextMenu(null);
                }}
              >
                Duplicate Page
              </ContextMenuItem>
              {pages.length > 1 && (
                <>
                  <ContextMenuItem
                    testId="live-tab-ctx-move-left"
                    icon={<ArrowLeft className="w-3.5 h-3.5" />}
                    disabled={ctxPageIdx <= 0}
                    onClick={() => {
                      void movePage(ctxPageIdx, -1);
                      setTabContextMenu(null);
                    }}
                  >
                    Move Left
                  </ContextMenuItem>
                  <ContextMenuItem
                    testId="live-tab-ctx-move-right"
                    icon={<ArrowRight className="w-3.5 h-3.5" />}
                    disabled={ctxPageIdx >= pages.length - 1}
                    onClick={() => {
                      void movePage(ctxPageIdx, 1);
                      setTabContextMenu(null);
                    }}
                  >
                    Move Right
                  </ContextMenuItem>
                </>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem
                testId="live-tab-ctx-delete"
                icon={<Trash2 className="w-3.5 h-3.5" />}
                disabled={pages.length <= 1}
                danger
                onClick={() => {
                  if (pages.length <= 1) return;
                  const targetKey = `tab:${ctxPage.id}`;
                  const fallback = pages.find((p) => p.id !== ctxPage.id);
                  void deleteLiveTab(ctxPage.id);
                  if (liveMainTab === targetKey && fallback) {
                    setLiveMainTab(`tab:${fallback.id}`);
                  }
                  setTabContextMenu(null);
                }}
              >
                Delete Page
              </ContextMenuItem>
            </>
          )}
        </ContextMenu>
      )}

      <Modal
        open={renamingPage !== null}
        onClose={() => setRenamingPage(null)}
        title="Rename Live Page"
        testId="live-rename-tab-modal"
        maxWidthClassName="max-w-sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRenamingPage(null)}
              className="h-8 px-3 rounded border border-steel bg-ink font-mono text-xs text-mist hover:text-frost"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="live-rename-tab-save-btn"
              disabled={!renameDraft.trim()}
              onClick={() => {
                if (renamingPage && renameDraft.trim()) {
                  void upsertLiveTab({
                    ...renamingPage,
                    name: renameDraft.trim(),
                  });
                }
                setRenamingPage(null);
              }}
              className="h-8 px-4 rounded border border-ember bg-ember font-mono text-xs font-semibold text-void hover:bg-burnt disabled:opacity-40"
            >
              Save
            </button>
          </>
        }
      >
        <label className="flex flex-col gap-1.5">
          <span className="font-mono text-[10px] uppercase text-fog">
            Page Name
          </span>
          <input
            type="text"
            aria-label="Live Page Name"
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && renamingPage && renameDraft.trim()) {
                void upsertLiveTab({
                  ...renamingPage,
                  name: renameDraft.trim(),
                });
                setRenamingPage(null);
              }
            }}
            autoFocus
            className="h-8 rounded border border-steel bg-pitch px-2.5 font-sans text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
          />
        </label>
      </Modal>
    </>
  );
}
