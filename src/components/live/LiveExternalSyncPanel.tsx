import { HelpCircle } from "lucide-react";
import {
  type ExternalSyncSource,
  formatExternalSyncLabel,
} from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { HelpTooltip } from "../HelpTooltip";

export function LiveExternalSyncPanel() {
  const externalSync = useTaktStore((s) => s.externalSync);
  const setExternalSyncSource = useTaktStore((s) => s.setExternalSyncSource);

  return (
    <div className="p-3 flex flex-col gap-3" data-testid="live-sync-panel">
      {externalSync.last_error && (
        <div
          data-testid="live-sync-error"
          className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 font-mono text-[11px] text-frost"
        >
          Sync Error: {externalSync.last_error}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            "internal",
            "ableton_link",
            "midi_clock",
            "art_time_code",
          ] as ExternalSyncSource[]
        ).map((src) => {
          const active = externalSync.source === src;
          const helpText =
            src === "internal"
              ? "Local Tap Tempo, Sync Tap, or manual BPM entry."
              : src === "ableton_link"
                ? "Pure-Rust UDP multicast LAN peer discovery & tempo/beat-phase sync (224.76.78.75:20808)."
                : src === "midi_clock"
                  ? "Locks live BPM & beat phase to incoming 24 PPQN MIDI Clock messages on the connected MIDI Input port."
                  : "Locks timeline playhead to incoming Art-Net Timecode (OpCode 0x9700) SMPTE packets on UDP 6454.";
          return (
            <HelpTooltip key={src} text={helpText}>
              <button
                type="button"
                data-testid={`sync-source-${src}`}
                aria-pressed={active}
                onClick={() => void setExternalSyncSource(src)}
                className={`h-9 w-full px-2.5 rounded border font-mono text-xs font-semibold inline-flex items-center justify-between gap-1.5 transition-colors ${
                  active
                    ? "bg-ember/20 border-ember text-frost"
                    : "bg-ink border-steel text-mist hover:border-ember/70"
                }`}
              >
                <span className="truncate">{formatExternalSyncLabel(src)}</span>
                <HelpCircle className="w-3 h-3 shrink-0 opacity-70" />
              </button>
            </HelpTooltip>
          );
        })}
      </div>

      <div
        className={`grid grid-cols-1 ${
          externalSync.source === "internal" ? "" : "sm:grid-cols-2"
        } gap-2.5 font-mono text-xs`}
      >
        <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1">
          <span className="text-[10px] uppercase text-fog">Sync Status</span>
          <span
            data-testid="external-sync-lock-badge"
            className={`text-sm font-bold ${
              externalSync.source === "internal"
                ? "text-mist"
                : externalSync.locked
                  ? "text-pine"
                  : "text-ember"
            }`}
          >
            {externalSync.source === "internal"
              ? "INTERNAL CLOCK"
              : externalSync.locked
                ? "LOCKED"
                : "WAITING FOR SIGNAL"}
          </span>
        </div>

        {(externalSync.source === "ableton_link" ||
          externalSync.source === "midi_clock") && (
          <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1">
            <span className="text-[10px] uppercase text-fog">
              {externalSync.source === "ableton_link"
                ? "Ableton Link"
                : "MIDI Clock"}
            </span>
            {externalSync.source === "ableton_link" && (
              <span className="text-mist">
                Peers: {externalSync.link_peers} · Quantum:{" "}
                {externalSync.link_quantum}
              </span>
            )}
            <span className="text-fog text-[11px]">
              Ext BPM:{" "}
              {externalSync.external_bpm
                ? externalSync.external_bpm.toFixed(1)
                : "--"}
            </span>
          </div>
        )}

        {externalSync.source === "art_time_code" && (
          <div className="bg-pitch border border-steel/70 rounded p-2.5 flex flex-col gap-1">
            <span className="text-[10px] uppercase text-fog">
              Art-Net Timecode (SMPTE)
            </span>
            <span
              data-testid="external-sync-smpte"
              className="text-sm font-bold text-frost"
            >
              {externalSync.timecode_smpte ?? "00:00:00:00"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
