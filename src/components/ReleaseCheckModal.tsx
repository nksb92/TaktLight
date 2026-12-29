import {
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  WifiOff,
  X,
} from "lucide-react";
import { useModalA11y } from "../lib/useModalA11y";
import { useTaktStore } from "../store/useTaktStore";

export function ReleaseCheckContent() {
  const autoCheck = useTaktStore((s) => s.autoCheckReleasesOnStartup);
  const setAutoCheck = useTaktStore((s) => s.setAutoCheckReleasesOnStartup);
  const releaseCheck = useTaktStore((s) => s.releaseCheckStatus);
  const checkForNewRelease = useTaktStore((s) => s.checkForNewRelease);
  const openReleasesPage = useTaktStore((s) => s.openReleasesPage);

  const isChecking = releaseCheck.status === "checking";
  const avail = releaseCheck.availableRelease;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-pitch">
      <div className="p-4 flex flex-col gap-3">
          {/* Read-Only Security Note & Startup Toggle */}
          <div className="rounded-md border border-steel bg-slate-dark p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex flex-col">
                <span className="font-sans text-xs font-medium text-frost">
                  Check for new releases on startup
                </span>
                <span className="font-mono text-[10px] text-fog">
                  Read-only GitHub check · never downloads binaries · silent when offline
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoCheck}
                data-testid="release-check-auto-toggle"
                onClick={() => setAutoCheck(!autoCheck)}
                className={`px-3 py-1 rounded border font-mono text-xs font-semibold transition-colors ${
                  autoCheck
                    ? "bg-pine/30 border-pine text-frost"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                {autoCheck ? "ON" : "OFF"}
              </button>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              data-testid="release-check-now-btn"
              disabled={isChecking}
              onClick={() => void checkForNewRelease({ silent: false })}
              className="px-3 py-1.5 rounded bg-ember hover:bg-burnt disabled:opacity-40 text-frost font-mono text-xs font-semibold flex items-center gap-1.5"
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
              className="px-2.5 py-1.5 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-xs flex items-center gap-1.5"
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
              <span>
                Offline or GitHub unreachable. TaktLight continues running offline.
              </span>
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

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="font-mono text-[10px] text-fog">
                  Verify SHA256SUMS.txt on GitHub Releases
                </span>
                <button
                  type="button"
                  data-testid="release-check-download-github-btn"
                  onClick={() => void openReleasesPage(avail.url)}
                  className="px-3 py-1.5 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open on GitHub</span>
                </button>
              </div>
            </div>
          )}
      </div>
    </div>
  );
}

export function ReleaseCheckModal() {
  const open = useTaktStore((s) => s.releaseCheckModalOpen);
  const setOpen = useTaktStore((s) => s.setReleaseCheckModalOpen);
  const releaseCheck = useTaktStore((s) => s.releaseCheckStatus);
  const dialogRef = useModalA11y(open, () => setOpen(false));

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Check for New Releases"
      data-testid="release-check-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-lg rounded-panel border border-steel bg-slate-dark shadow-2xl flex flex-col max-h-[85vh] overflow-hidden">
        <div className="px-4 py-3 border-b border-steel flex items-center justify-between gap-3 bg-pitch">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-ember shrink-0" />
            <h2 className="font-sans text-sm font-semibold text-frost">
              Release Check
            </h2>
            <span
              data-testid="release-check-current-version"
              className="px-2 py-0.5 rounded border border-steel bg-ink font-mono text-[10px] text-mist"
            >
              v{releaseCheck.currentVersion}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close Release Check"
            data-testid="release-check-close"
            onClick={() => setOpen(false)}
            className="p-1 rounded border border-steel bg-ink text-fog hover:text-frost hover:border-fog"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <ReleaseCheckContent />
      </div>
    </div>
  );
}
