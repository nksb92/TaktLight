import { ScrollArea } from "./ui";
import { Crosshair, Radio, RefreshCw, RotateCcw, Sun, X } from "lucide-react";
import { useState } from "react";
import {
  DEFAULT_STAGE_BOUNDS,
  sanitizeStageBounds,
  type StageBounds,
} from "../lib/movingHeadLogic";
import type { FixtureInstance } from "../lib/patchLogic";
import { useModalA11y } from "../lib/useModalA11y";
import { useTaktStore } from "../store/useTaktStore";
import { HelpLink } from "./HelpLink";
import { HelpTooltip } from "./HelpTooltip";
import { Switch } from "./Switch";

export function StageBoundsInspector({
  fixture,
}: {
  fixture: FixtureInstance;
}) {
  const updateFixtureStageBounds = useTaktStore(
    (s) => s.updateFixtureStageBounds,
  );
  const bounds = sanitizeStageBounds(fixture.stage_bounds);

  const patchBounds = (patch: Partial<StageBounds>) => {
    const next = sanitizeStageBounds({ ...bounds, ...patch });
    void updateFixtureStageBounds(fixture.id, next, `sb_${fixture.id}`);
  };

  return (
    <div
      data-testid="stage-bounds-inspector"
      className="mt-2 pt-3 border-t border-steel/70 flex flex-col gap-2.5"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Crosshair className="w-3.5 h-3.5 text-ember" />
          <span className="font-mono text-[11px] uppercase tracking-wider text-mist font-semibold">
            Stage Bounds
          </span>
          <HelpTooltip
            testId="stage-bounds-help"
            text="Restricts physical Pan/Tilt motor travel to a safe stage bounding box and applies invert/swap before 16-bit DMX output."
          />
        </div>
        <button
          type="button"
          data-testid="stage-bounds-reset-btn"
          onClick={() =>
            void updateFixtureStageBounds(
              fixture.id,
              DEFAULT_STAGE_BOUNDS,
              `sb_${fixture.id}`,
            )
          }
          className="h-6 px-2 rounded bg-ink border border-steel hover:border-ember text-[10px] font-mono text-fog hover:text-mist inline-flex items-center justify-center gap-1"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          Reset
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-mist">
        <Switch
          ariaLabel="Pan Invert"
          label="Pan Invert"
          checked={bounds.pan_invert}
          onChange={(checked) => patchBounds({ pan_invert: checked })}
        />
        <Switch
          ariaLabel="Tilt Invert"
          label="Tilt Invert"
          checked={bounds.tilt_invert}
          onChange={(checked) => patchBounds({ tilt_invert: checked })}
        />
        <Switch
          ariaLabel="Pan Tilt Swap"
          label="Pan/Tilt Swap"
          checked={bounds.pan_tilt_swap}
          onChange={(checked) => patchBounds({ pan_tilt_swap: checked })}
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase text-fog">
            Pan Min ({Math.round(bounds.pan_min * 100)}%)
          </span>
          <input
            type="number"
            aria-label="Pan Min"
            min={0}
            max={100}
            step={1}
            value={Math.round(bounds.pan_min * 100)}
            onChange={(e) =>
              patchBounds({
                pan_min: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100,
              })
            }
            className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase text-fog">
            Pan Max ({Math.round(bounds.pan_max * 100)}%)
          </span>
          <input
            type="number"
            aria-label="Pan Max"
            min={0}
            max={100}
            step={1}
            value={Math.round(bounds.pan_max * 100)}
            onChange={(e) =>
              patchBounds({
                pan_max: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100,
              })
            }
            className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase text-fog">
            Tilt Min ({Math.round(bounds.tilt_min * 100)}%)
          </span>
          <input
            type="number"
            aria-label="Tilt Min"
            min={0}
            max={100}
            step={1}
            value={Math.round(bounds.tilt_min * 100)}
            onChange={(e) =>
              patchBounds({
                tilt_min: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100,
              })
            }
            className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-[10px] uppercase text-fog">
            Tilt Max ({Math.round(bounds.tilt_max * 100)}%)
          </span>
          <input
            type="number"
            aria-label="Tilt Max"
            min={0}
            max={100}
            step={1}
            value={Math.round(bounds.tilt_max * 100)}
            onChange={(e) =>
              patchBounds({
                tilt_max: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100,
              })
            }
            className="h-7 bg-ink border border-steel rounded px-2 text-xs font-mono text-frost focus:outline-none focus:border-ember"
          />
        </label>
      </div>
    </div>
  );
}

export function ArtNetRdmPanel({ embedded = false }: { embedded?: boolean }) {
  const discoveredRdmDevices = useTaktStore((s) => s.discoveredRdmDevices);
  const rdmDiscover = useTaktStore((s) => s.rdmDiscover);
  const rdmSetDmxAddress = useTaktStore((s) => s.rdmSetDmxAddress);
  const rdmSetPersonality = useTaktStore((s) => s.rdmSetPersonality);
  const rdmSetIdentify = useTaktStore((s) => s.rdmSetIdentify);

  const [addrDrafts, setAddrDrafts] = useState<Record<string, string>>({});

  return (
    <section
      data-testid="artnet-rdm-panel"
      className={
        embedded
          ? "flex flex-col gap-3"
          : "bg-slate border border-steel rounded-panel p-3 flex flex-col gap-3"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {!embedded && (
            <>
              <Radio className="w-4 h-4 text-ember" />
              <h2 className="font-sans text-sm font-semibold text-frost">
                Art-Net RDM Discovery &amp; Remote Management
              </h2>
            </>
          )}
          <HelpLink topic="artnetRdm" />
          <span className="font-mono text-[11px] text-fog">
            ({discoveredRdmDevices.length} responder{discoveredRdmDevices.length === 1 ? "" : "s"})
          </span>
        </div>
        <button
          type="button"
          data-testid="rdm-discover-btn"
          onClick={() => void rdmDiscover()}
          className="h-7 px-3 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs inline-flex items-center justify-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Discover RDM
        </button>
      </div>

      {discoveredRdmDevices.length === 0 ? (
        <p className="font-mono text-xs text-fog">
          No RDM responders discovered.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b border-steel text-[10px] uppercase text-fog">
                <th className="py-1.5 pr-3">UID</th>
                <th className="py-1.5 pr-3">Fixture / Model</th>
                <th className="py-1.5 pr-3">Node / Port</th>
                <th className="py-1.5 pr-3">DMX Address</th>
                <th className="py-1.5 pr-3">Operating Mode</th>
                <th className="py-1.5 text-right">Identify</th>
              </tr>
            </thead>
            <tbody>
              {discoveredRdmDevices.map((dev) => {
                const draftVal =
                  addrDrafts[dev.uid] ?? String(dev.dmx_start_address ?? 1);
                const maxPers = Math.max(
                  dev.personality_count ?? 1,
                  dev.personalities.length,
                  1,
                );
                const persOptions =
                  dev.personalities.length > 0
                    ? dev.personalities
                    : Array.from({ length: maxPers }, (_, idx) => ({
                        index: idx + 1,
                        footprint: dev.dmx_footprint ?? 0,
                        description: `Mode ${idx + 1}`,
                      }));

                return (
                  <tr
                    key={dev.uid}
                    data-testid={`rdm-row-${dev.uid}`}
                    className="border-b border-steel/40 text-mist"
                  >
                    <td className="py-2 pr-3 text-frost">{dev.uid}</td>
                    <td className="py-2 pr-3 font-sans">
                      <div className="text-frost text-xs">
                        {dev.device_label ?? dev.model_description ?? "RDM Responder"}
                      </div>
                      {dev.model_description && dev.device_label && (
                        <div className="font-mono text-[10px] text-fog">
                          {dev.model_description} ({dev.dmx_footprint ?? "?"}ch)
                        </div>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-fog">
                      {dev.node_ip} ({dev.net}:{dev.subnet}:{dev.uni})
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          aria-label={`DMX Address for ${dev.uid}`}
                          min={1}
                          max={512}
                          value={draftVal}
                          onChange={(e) =>
                            setAddrDrafts((prev) => ({
                              ...prev,
                              [dev.uid]: e.target.value,
                            }))
                          }
                          className="h-7 w-16 bg-ink border border-steel rounded px-1.5 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                        />
                        <button
                          type="button"
                          data-testid={`rdm-set-addr-${dev.uid}`}
                          onClick={() => {
                            const parsed = Number.parseInt(draftVal, 10);
                            if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 512) {
                              void rdmSetDmxAddress(dev.uid, parsed);
                            }
                          }}
                          className="h-7 px-2 rounded bg-ink border border-steel hover:border-ember text-[11px] text-mist inline-flex items-center justify-center"
                        >
                          Set
                        </button>
                      </div>
                    </td>
                    <td className="py-2 pr-3">
                      <select
                        aria-label={`Personality for ${dev.uid}`}
                        value={dev.current_personality ?? 1}
                        onChange={(e) =>
                          void rdmSetPersonality(
                            dev.uid,
                            Number.parseInt(e.target.value, 10) || 1,
                          )
                        }
                        className="h-7 bg-ink border border-steel rounded px-1.5 text-xs font-mono text-frost focus:outline-none focus:border-ember"
                      >
                        {persOptions.map((p) => (
                          <option key={p.index} value={p.index}>
                            #{p.index} {p.description}
                            {p.footprint > 0 ? ` (${p.footprint}ch)` : ""}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        data-testid={`rdm-identify-${dev.uid}`}
                        onClick={() =>
                          void rdmSetIdentify(dev.uid, !dev.identify_active)
                        }
                        className={`h-7 px-2.5 rounded font-mono text-[11px] inline-flex items-center justify-center gap-1 border ${
                          dev.identify_active
                            ? "bg-ember border-ember text-frost font-semibold"
                            : "bg-ink border-steel text-fog hover:text-mist"
                        }`}
                      >
                        <Sun className="w-3 h-3" />
                        {dev.identify_active ? "Identifying" : "Identify"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ArtNetRdmModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const modalRef = useModalA11y(open, onClose);
  if (!open) return null;

  return (
    <div
      data-testid="artnet-rdm-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Art-Net RDM Discovery & Remote Management"
        data-testid="artnet-rdm-modal"
        className="w-full max-w-4xl max-h-[82vh] rounded-panel border border-steel bg-slate-dark shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-4 py-2.5 border-b border-steel bg-ink flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-ember" />
            <h2 className="font-sans text-sm font-semibold text-frost">
              Art-Net RDM Discovery
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close Art-Net RDM modal"
            data-testid="artnet-rdm-modal-close"
            onClick={onClose}
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-slate-dark text-fog hover:text-frost hover:border-ember"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <ScrollArea className="flex-1 min-h-0 p-4">
          <ArtNetRdmPanel embedded />
        </ScrollArea>

        <div className="px-4 py-2.5 border-t border-steel bg-ink flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 inline-flex items-center justify-center px-3 rounded border border-steel bg-slate-dark text-xs font-mono text-mist hover:border-ember hover:text-frost"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
