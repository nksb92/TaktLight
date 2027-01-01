import { AlertTriangle, FileJson, RefreshCw, Search, Trash2 } from "lucide-react";
import { type ChangeEvent, useEffect, useMemo, useState } from "react";
import type { UnifiedFixtureSearchItem } from "../lib/fixtureCatalogLogic";
import { useTaktStore } from "../store/useTaktStore";
import { Modal, ScrollArea } from "./ui";

interface CandidateProfileOption {
  id: string;
  name: string;
  modes: ReadonlyArray<{ name: string; channel_count: number }>;
}

export function MissingFixtureModal() {
  const missingFixtures = useTaktStore((s) => s.missingFixtures);
  const missingFixtureModalOpen = useTaktStore(
    (s) => s.missingFixtureModalOpen,
  );
  const fixtureSummaries = useTaktStore((s) => s.fixtureSummaries);
  const patch = useTaktStore((s) => s.showState.patch);
  const searchFixtureDatabase = useTaktStore((s) => s.searchFixtureDatabase);
  const importMissingFixtureJson = useTaktStore(
    (s) => s.importMissingFixtureJson,
  );
  const remapMissingFixture = useTaktStore((s) => s.remapMissingFixture);
  const removeMissingFixtureInstances = useTaktStore(
    (s) => s.removeMissingFixtureInstances,
  );
  const dismissMissingFixtureModal = useTaktStore(
    (s) => s.dismissMissingFixtureModal,
  );

  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogItems, setCatalogItems] = useState<UnifiedFixtureSearchItem[]>(
    [],
  );
  const [remapSelection, setRemapSelection] = useState<
    Record<string, { profile: string; mode: string }>
  >({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isOpen = missingFixtureModalOpen && missingFixtures.length > 0;

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void searchFixtureDatabase({
      query: catalogQuery,
      source: "all",
      limit: 80,
      offset: 0,
    }).then((res) => {
      if (!cancelled && res) {
        setCatalogItems(res.items);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [catalogQuery, isOpen, searchFixtureDatabase]);

  const candidateOptions = useMemo<CandidateProfileOption[]>(() => {
    const out: CandidateProfileOption[] = [];
    const seen = new Set<string>();
    const q = catalogQuery.trim().toLowerCase();
    for (const s of fixtureSummaries) {
      if (
        q &&
        !s.name.toLowerCase().includes(q) &&
        !s.id.toLowerCase().includes(q)
      ) {
        continue;
      }
      seen.add(s.id);
      out.push({
        id: s.id,
        name: s.name,
        modes: s.modes,
      });
    }
    for (const item of catalogItems) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push({
        id: item.id,
        name: item.manufacturer
          ? `${item.manufacturer} ${item.name}`
          : item.name,
        modes: item.modes,
      });
    }
    if (out.length === 0) {
      for (const s of fixtureSummaries) {
        out.push({ id: s.id, name: s.name, modes: s.modes });
      }
    }
    return out;
  }, [catalogItems, catalogQuery, fixtureSummaries]);

  if (!isOpen) {
    return null;
  }

  const pickBestMode = (
    modes: ReadonlyArray<{ name: string; channel_count: number }>,
    desiredChCount: number | null,
  ): string => {
    if (desiredChCount != null) {
      const exact = modes.find((m) => m.channel_count === desiredChCount);
      if (exact) return exact.name;
    }
    return modes[0]?.name ?? "";
  };

  const getDesiredChannelCount = (fixtureIds: string[]): number | null => {
    const inst = patch.find((f) => fixtureIds.includes(f.id));
    return inst?.channel_count ?? null;
  };

  const getSelection = (key: string, desiredChCount: number | null) => {
    const existing = remapSelection[key];
    if (
      existing &&
      candidateOptions.some((opt) => opt.id === existing.profile)
    ) {
      return existing;
    }
    const first = candidateOptions[0];
    return {
      profile: first?.id ?? "",
      mode: pickBestMode(first?.modes ?? [], desiredChCount),
    };
  };

  const handleImportFile = async (
    profileId: string,
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      const text = await file.text();
      const res = await importMissingFixtureJson(profileId, text);
      setStatusMessage(res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRemap = async (
    oldProfile: string,
    oldMode: string,
    key: string,
    desiredChCount: number | null,
  ) => {
    const sel = getSelection(key, desiredChCount);
    if (!sel.profile || !sel.mode) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await remapMissingFixture(
        oldProfile,
        oldMode,
        sel.profile,
        sel.mode,
      );
      setStatusMessage(res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (fixtureIds: string[]) => {
    setBusy(true);
    setStatusMessage(null);
    try {
      await removeMissingFixtureInstances(fixtureIds);
      setStatusMessage(
        `Removed ${fixtureIds.length} unresolved fixture instance${fixtureIds.length === 1 ? "" : "s"}.`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={isOpen}
      onClose={dismissMissingFixtureModal}
      title={`Missing Fixtures (${missingFixtures.length})`}
      ariaLabel="Missing Fixture Profiles"
      testId="missing-fixture-modal"
      maxWidthClassName="max-w-2xl"
      icon={<AlertTriangle className="w-4 h-4 text-ember shrink-0" />}
      footer={
        <button
          type="button"
          data-testid="missing-fixture-dismiss"
          onClick={() => dismissMissingFixtureModal()}
          className="h-8 inline-flex items-center justify-center px-3 rounded border border-steel bg-ink text-xs font-mono text-mist hover:border-fog"
        >
          Continue Anyway
        </button>
      }
    >
      <div className="p-4 flex flex-col gap-3 max-h-[72vh] overflow-hidden">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-fog absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search Replacement Fixture Catalog"
            data-testid="missing-fixture-catalog-search"
            placeholder="Search offline catalog (brand, model, channel count)…"
            value={catalogQuery}
            onChange={(e) => setCatalogQuery(e.target.value)}
            className="w-full h-8 pl-8 pr-2.5 rounded border border-steel bg-ink font-mono text-xs text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
          />
        </div>

        {statusMessage && (
          <div
            data-testid="missing-fixture-status"
            className="rounded border border-steel bg-pitch px-2.5 py-1.5 font-mono text-[11px] text-frost"
          >
            {statusMessage}
          </div>
        )}

        <ScrollArea
          className="flex-1 min-h-0 pr-1"
          contentClassName="flex flex-col gap-2.5"
        >
          {missingFixtures.map((item) => {
            const key = `${item.profile}::${item.mode}`;
            const desiredChCount = getDesiredChannelCount(item.fixture_ids);
            const sel = getSelection(key, desiredChCount);
            const targetSummary =
              candidateOptions.find((f) => f.id === sel.profile) ??
              candidateOptions[0];
            const modes = targetSummary?.modes ?? [];
            const activeMode = modes.some((m) => m.name === sel.mode)
              ? sel.mode
              : pickBestMode(modes, desiredChCount);

            return (
              <div
                key={key}
                data-testid={`missing-fixture-row-${item.profile}`}
                className="rounded-md border border-steel bg-pitch p-3 flex flex-col gap-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-col">
                    <span className="font-mono text-xs text-frost font-semibold">
                      {item.profile}
                    </span>
                    <span className="font-mono text-[11px] text-fog">
                      {item.fixture_names.join(", ")} &middot; {item.mode}
                      {desiredChCount != null ? ` (${desiredChCount}ch)` : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="cursor-pointer h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-steel bg-ink text-[11px] font-mono text-mist hover:border-fog">
                      <FileJson className="w-3.5 h-3.5 text-ember" />
                      <span>Import JSON</span>
                      <input
                        type="file"
                        accept=".json,application/json"
                        disabled={busy}
                        onChange={(e) =>
                          void handleImportFile(item.profile, e)
                        }
                        className="sr-only"
                      />
                    </label>
                    <button
                      type="button"
                      data-testid={`remove-missing-${item.profile}`}
                      disabled={busy}
                      onClick={() => void handleRemove(item.fixture_ids)}
                      className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded border border-signal/60 bg-signal/15 text-[11px] font-mono text-frost hover:bg-signal/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>

                {candidateOptions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-steel/60">
                    <span className="font-mono text-[10px] uppercase text-fog">
                      Remap to:
                    </span>
                    <select
                      aria-label={`Target profile for ${item.profile}`}
                      value={targetSummary?.id ?? ""}
                      onChange={(e) => {
                        const nextProf = candidateOptions.find(
                          (f) => f.id === e.target.value,
                        );
                        setRemapSelection((prev) => ({
                          ...prev,
                          [key]: {
                            profile: e.target.value,
                            mode: pickBestMode(
                              nextProf?.modes ?? [],
                              desiredChCount,
                            ),
                          },
                        }));
                      }}
                      className="h-7 max-w-[260px] rounded border border-steel bg-ink px-2 font-mono text-[11px] text-mist"
                    >
                      {candidateOptions.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.id})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`Target mode for ${item.profile}`}
                      value={activeMode}
                      onChange={(e) =>
                        setRemapSelection((prev) => ({
                          ...prev,
                          [key]: {
                            profile: targetSummary?.id ?? "",
                            mode: e.target.value,
                          },
                        }))
                      }
                      className="h-7 rounded border border-steel bg-ink px-2 font-mono text-[11px] text-mist"
                    >
                      {modes.map((m) => (
                        <option key={m.name} value={m.name}>
                          {m.name} ({m.channel_count}ch)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy || !targetSummary?.id || !activeMode}
                      onClick={() =>
                        void handleRemap(
                          item.profile,
                          item.mode,
                          key,
                          desiredChCount,
                        )
                      }
                      className="h-7 inline-flex items-center justify-center gap-1 px-2.5 rounded bg-ember hover:bg-burnt text-[11px] font-mono font-semibold text-frost disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Remap</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </ScrollArea>
      </div>
    </Modal>
  );
}
