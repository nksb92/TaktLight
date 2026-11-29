import { type ChangeEvent, useState } from "react";
import { AlertTriangle, FileJson, RefreshCw, Trash2 } from "lucide-react";
import { useTaktStore } from "../store/useTaktStore";

export function MissingFixtureModal() {
  const missingFixtures = useTaktStore((s) => s.missingFixtures);
  const missingFixtureModalOpen = useTaktStore(
    (s) => s.missingFixtureModalOpen,
  );
  const fixtureSummaries = useTaktStore((s) => s.fixtureSummaries);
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

  const [remapSelection, setRemapSelection] = useState<
    Record<string, { profile: string; mode: string }>
  >({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!missingFixtureModalOpen || missingFixtures.length === 0) {
    return null;
  }

  const getSelection = (key: string) => {
    const existing = remapSelection[key];
    if (existing) return existing;
    const first = fixtureSummaries[0];
    return {
      profile: first?.id ?? "",
      mode: first?.modes[0]?.name ?? "",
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

  const handleRemap = async (oldProfile: string, oldMode: string, key: string) => {
    const sel = getSelection(key);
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
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Missing Fixture Profiles"
      data-testid="missing-fixture-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-2xl rounded-panel border border-steel bg-slate-dark p-4 shadow-2xl flex flex-col gap-3 max-h-[85vh]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-ember shrink-0" />
            <h2 className="font-sans text-sm font-semibold text-frost">
              Missing Fixture Profiles ({missingFixtures.length})
            </h2>
          </div>
          <span className="font-mono text-[10px] text-fog uppercase">
            Action Required
          </span>
        </div>

        <p className="text-xs text-mist leading-relaxed">
          This project references fixture profiles or modes that are not in your
          local OFL library. Import the missing OFL JSON file, remap to an
          installed profile, or remove the unresolved fixtures.
        </p>

        {statusMessage && (
          <div
            data-testid="missing-fixture-status"
            className="rounded border border-steel bg-pitch px-2.5 py-1.5 font-mono text-[11px] text-frost"
          >
            {statusMessage}
          </div>
        )}

        <div className="flex-1 overflow-y-auto flex flex-col gap-2.5 pr-1">
          {missingFixtures.map((item) => {
            const key = `${item.profile}::${item.mode}`;
            const sel = getSelection(key);
            const targetSummary =
              fixtureSummaries.find((f) => f.id === sel.profile) ??
              fixtureSummaries[0];
            const modes = targetSummary?.modes ?? [];
            const activeMode = modes.some((m) => m.name === sel.mode)
              ? sel.mode
              : (modes[0]?.name ?? "");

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
                      Mode: {item.mode} &middot;{" "}
                      {item.reason === "missing_mode"
                        ? "Mode not found in profile"
                        : "Profile not found"}{" "}
                      &middot; Affects {item.fixture_names.join(", ")}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 rounded border border-steel bg-ink text-[11px] font-mono text-mist hover:border-fog">
                      <FileJson className="w-3.5 h-3.5 text-ember" />
                      <span>Import JSON</span>
                      <input
                        type="file"
                        accept=".json,application/json"
                        disabled={busy}
                        onChange={(e) => void handleImportFile(item.profile, e)}
                        className="sr-only"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRemove(item.fixture_ids)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-signal/60 bg-signal/15 text-[11px] font-mono text-frost hover:bg-signal/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>

                {fixtureSummaries.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-steel/60">
                    <span className="font-mono text-[10px] uppercase text-fog">
                      Remap to:
                    </span>
                    <select
                      aria-label={`Target profile for ${item.profile}`}
                      value={targetSummary?.id ?? ""}
                      onChange={(e) => {
                        const nextProf = fixtureSummaries.find(
                          (f) => f.id === e.target.value,
                        );
                        setRemapSelection((prev) => ({
                          ...prev,
                          [key]: {
                            profile: e.target.value,
                            mode: nextProf?.modes[0]?.name ?? "",
                          },
                        }));
                      }}
                      className="rounded border border-steel bg-ink px-2 py-1 font-mono text-[11px] text-mist"
                    >
                      {fixtureSummaries.map((f) => (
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
                      className="rounded border border-steel bg-ink px-2 py-1 font-mono text-[11px] text-mist"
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
                        void handleRemap(item.profile, item.mode, key)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-ember hover:bg-burnt text-[11px] font-mono font-semibold text-frost disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Remap</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1 border-t border-steel/60">
          <button
            type="button"
            data-testid="missing-fixture-dismiss"
            onClick={() => dismissMissingFixtureModal()}
            className="px-3 py-1.5 rounded border border-steel bg-ink text-xs font-mono text-mist hover:border-fog"
          >
            Continue Anyway
          </button>
        </div>
      </div>
    </div>
  );
}
