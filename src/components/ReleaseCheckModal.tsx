import {
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import { useTaktStore } from "../store/useTaktStore";
import { HelpTooltip } from "./HelpTooltip";
import { Switch } from "./Switch";
import { ScrollArea } from "./ui";

export function ReleaseCheckContent() {
  const autoCheck = useTaktStore((s) => s.autoCheckReleasesOnStartup);
  const setAutoCheck = useTaktStore((s) => s.setAutoCheckReleasesOnStartup);
  const releaseCheck = useTaktStore((s) => s.releaseCheckStatus);
  const checkForNewRelease = useTaktStore((s) => s.checkForNewRelease);
  const openReleasesPage = useTaktStore((s) => s.openReleasesPage);

  const isChecking = releaseCheck.status === "checking";
  const avail = releaseCheck.availableRelease;

  return (
    <ScrollArea className="flex-1 min-h-0 bg-pitch">
      <div className="p-4 flex flex-col gap-3">
        {/* Startup Toggle */}
        <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
              <span>Check for new releases on startup</span>
              <HelpTooltip text="Read-only GitHub metadata check; never downloads binaries and stays silent when offline." />
            </span>
            <span
              data-testid="release-check-current-version"
              className="font-mono text-[11px] text-fog"
            >
              Installed: v{releaseCheck.currentVersion}
            </span>
          </div>
          <Switch
            checked={autoCheck}
            onChange={(next) => setAutoCheck(next)}
            testId="release-check-auto-toggle"
            ariaLabel="Check for new releases on startup"
            size="md"
            accent="ember"
          />
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            data-testid="release-check-now-btn"
            disabled={isChecking}
            onClick={() => void checkForNewRelease({ silent: false })}
            className="h-8 px-3 rounded bg-ember hover:bg-burnt disabled:opacity-40 text-frost font-mono text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isChecking ? "animate-spin" : ""}`}
            />
            <span>{isChecking ? "Checking..." : "Check Now"}</span>
          </button>

          <button
            type="button"
            data-testid="release-check-open-github-btn"
            onClick={() => void openReleasesPage()}
            className="h-8 px-3 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-xs inline-flex items-center justify-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5 text-fog" />
            <span>GitHub Releases</span>
          </button>
        </div>

        {/* Up to Date */}
        {releaseCheck.status === "up_to_date" && (
          <div
            data-testid="release-check-up-to-date"
            className="rounded-md border border-pine/70 bg-pine/15 px-3 py-2 flex items-center gap-2 font-mono text-xs text-frost"
          >
            <CheckCircle2 className="w-4 h-4 text-pine shrink-0" />
            <span>
              TaktLight v{releaseCheck.currentVersion} is the latest release.
            </span>
          </div>
        )}

        {/* Offline / Unreachable */}
        {releaseCheck.status === "offline" && (
          <div
            data-testid="release-check-offline"
            className="rounded-md border border-steel bg-slate-dark px-3 py-2 flex items-center gap-2 font-mono text-[11px] text-mist"
          >
            <WifiOff className="w-4 h-4 text-fog shrink-0" />
            <span>Offline or GitHub unreachable.</span>
          </div>
        )}

        {/* Newer Release Available */}
        {avail && (
          <div
            data-testid="release-check-available-card"
            className="rounded-md border border-ember/80 bg-slate-dark p-3 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
              <span className="text-fog">New Release Available:</span>
              <span
                data-testid="release-check-target-version"
                className="px-2 py-0.5 rounded bg-ember/20 border border-ember text-frost font-semibold"
              >
                v{releaseCheck.currentVersion} → v{avail.version}
              </span>
            </div>

            {avail.notes && (
              <pre
                data-testid="release-check-notes"
                className="p-2.5 rounded border border-steel bg-void text-mist font-mono text-[11px] whitespace-pre-wrap max-h-40 overflow-y-auto"
              >
                {avail.notes}
              </pre>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                data-testid="release-check-download-github-btn"
                onClick={() => void openReleasesPage(avail.url)}
                className="h-8 px-3 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open on GitHub</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </ScrollArea>
  );
}
