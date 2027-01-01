import { Cable, Cpu, Plus, Radio, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTaktStore } from "../store/useTaktStore";
import type {
  DmxInputConfig,
  DmxInputProtocol,
  DmxInputTriggerRule,
  DmxMergeMode,
  OscConfig,
  StreamDeckConfig,
} from "../types/generated";
import { HelpTooltip } from "./HelpTooltip";
import { Switch } from "./Switch";
import { ScrollArea } from "./ui";

export function ExternalControlSettingsContent({ active }: { active: boolean }) {
  const status = useTaktStore((s) => s.externalControlStatus);
  const configs = useTaktStore((s) => s.externalControlConfigs);
  const refreshExternalControl = useTaktStore((s) => s.refreshExternalControl);
  const configureOsc = useTaktStore((s) => s.configureOsc);
  const configureDmxInput = useTaktStore((s) => s.configureDmxInput);
  const configureStreamdeck = useTaktStore((s) => s.configureStreamdeck);

  const [oscDraft, setOscDraft] = useState<OscConfig>(configs.osc);
  const [dmxDraft, setDmxDraft] = useState<DmxInputConfig>(configs.dmx_input);
  const [sdDraft, setSdDraft] = useState<StreamDeckConfig>(configs.streamdeck);

  useEffect(() => {
    if (!active) return;
    void refreshExternalControl();
  }, [active, refreshExternalControl]);

  useEffect(() => {
    setOscDraft(configs.osc);
  }, [configs.osc]);

  useEffect(() => {
    setDmxDraft(configs.dmx_input);
  }, [configs.dmx_input]);

  useEffect(() => {
    setSdDraft(configs.streamdeck);
  }, [configs.streamdeck]);

  const addDmxRoute = () => {
    const nextUni =
      dmxDraft.universe_routes.reduce(
        (m, r) => Math.max(m, r.universe_id),
        0,
      ) + 1;
    setDmxDraft({
      ...dmxDraft,
      universe_routes: [
        ...dmxDraft.universe_routes,
        {
          universe_id: nextUni,
          protocol: "art_net",
          merge_mode: "htp",
          enabled: true,
        },
      ],
    });
  };

  const addDmxTrigger = () => {
    const rule: DmxInputTriggerRule = {
      id: `dmx_trig_${Date.now().toString(36)}`,
      universe_id: 1,
      channel: 1,
      target: { kind: "grand_master" },
      threshold: 128,
    };
    setDmxDraft({
      ...dmxDraft,
      triggers: [...dmxDraft.triggers, rule],
    });
  };

  return (
    <ScrollArea className="flex-1 min-h-0 bg-pitch">
      <div
        data-testid="settings-panel-external-control"
        className="p-4 flex flex-col gap-3"
      >
        {/* 1. Native UDP OSC In/Out */}
        <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-ember shrink-0" />
              <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                <span>UDP OSC In / Out</span>
                <HelpTooltip text="Receive /taktlight/* UDP OSC commands from TouchOSC, Companion, DAWs, or Resolume and optionally send live state feedback." />
              </span>
            </div>
            <Switch
              checked={oscDraft.enabled}
              testId="osc-enable-toggle"
              ariaLabel="Enable UDP OSC Bridge"
              size="md"
              accent="ember"
              onChange={(enabled) => {
                const next = { ...oscDraft, enabled };
                setOscDraft(next);
                void configureOsc(next);
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-fog">Listen Port</span>
              <input
                type="number"
                min={1024}
                max={65535}
                data-testid="osc-listen-port-input"
                value={oscDraft.listen_port}
                onChange={(e) =>
                  setOscDraft({
                    ...oscDraft,
                    listen_port: Number.parseInt(e.target.value, 10) || 9000,
                  })
                }
                className="h-8 px-2.5 rounded bg-pitch border border-steel text-frost"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-fog">Feedback Host</span>
              <input
                type="text"
                data-testid="osc-feedback-host-input"
                value={oscDraft.feedback_host}
                onChange={(e) =>
                  setOscDraft({ ...oscDraft, feedback_host: e.target.value })
                }
                className="h-8 px-2.5 rounded bg-pitch border border-steel text-frost"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-fog">Feedback Port</span>
              <input
                type="number"
                min={1024}
                max={65535}
                data-testid="osc-feedback-port-input"
                value={oscDraft.feedback_port}
                onChange={(e) =>
                  setOscDraft({
                    ...oscDraft,
                    feedback_port: Number.parseInt(e.target.value, 10) || 9001,
                  })
                }
                className="h-8 px-2.5 rounded bg-pitch border border-steel text-frost"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3 font-mono text-[11px] text-fog">
              <label className="inline-flex items-center gap-1.5 text-mist cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="osc-feedback-toggle"
                  checked={oscDraft.feedback_enabled}
                  onChange={(e) =>
                    setOscDraft({
                      ...oscDraft,
                      feedback_enabled: e.target.checked,
                    })
                  }
                />
                <span>Send Feedback</span>
              </label>
              <span>
                RX: <strong className="text-mist">{status.osc.rx_packets}</strong>
                {" · "}TX:{" "}
                <strong className="text-mist">{status.osc.tx_packets}</strong>
              </span>
            </div>
            <button
              type="button"
              data-testid="osc-apply-btn"
              onClick={() => void configureOsc(oscDraft)}
              className="h-7 px-3 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold inline-flex items-center justify-center"
            >
              Apply OSC
            </button>
          </div>

          {status.osc.last_error && (
            <div className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 font-mono text-[11px] text-frost">
              {status.osc.last_error}
            </div>
          )}
        </div>

        {/* 2. Art-Net & sACN DMX Input + HTP/LTP Merge */}
        <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cable className="w-4 h-4 text-cobalt shrink-0" />
              <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                <span>Art-Net / sACN DMX Input &amp; Merge</span>
                <HelpTooltip text="Merge an external fader wing or house console via HTP/LTP per universe (with automatic self-loop prevention) or map DMX channels to live controls." />
              </span>
            </div>
            <Switch
              checked={dmxDraft.enabled}
              testId="dmx-input-enable-toggle"
              ariaLabel="Enable Art-Net and sACN DMX Input"
              size="md"
              accent="ember"
              onChange={(enabled) => {
                const next = { ...dmxDraft, enabled };
                setDmxDraft(next);
                void configureDmxInput(next);
              }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs items-end">
            <label className="inline-flex items-center gap-1.5 h-8 text-mist cursor-pointer">
              <input
                type="checkbox"
                checked={dmxDraft.listen_artnet}
                onChange={(e) =>
                  setDmxDraft({ ...dmxDraft, listen_artnet: e.target.checked })
                }
              />
              <span>Art-Net In</span>
            </label>
            <input
              type="number"
              min={1024}
              max={65535}
              aria-label="Art-Net Input Port"
              value={dmxDraft.artnet_port}
              onChange={(e) =>
                setDmxDraft({
                  ...dmxDraft,
                  artnet_port: Number.parseInt(e.target.value, 10) || 6454,
                })
              }
              className="h-8 px-2 rounded bg-pitch border border-steel text-frost"
            />
            <label className="inline-flex items-center gap-1.5 h-8 text-mist cursor-pointer">
              <input
                type="checkbox"
                checked={dmxDraft.listen_sacn}
                onChange={(e) =>
                  setDmxDraft({ ...dmxDraft, listen_sacn: e.target.checked })
                }
              />
              <span>sACN In</span>
            </label>
            <input
              type="number"
              min={1024}
              max={65535}
              aria-label="sACN Input Port"
              value={dmxDraft.sacn_port}
              onChange={(e) =>
                setDmxDraft({
                  ...dmxDraft,
                  sacn_port: Number.parseInt(e.target.value, 10) || 5568,
                })
              }
              className="h-8 px-2 rounded bg-pitch border border-steel text-frost"
            />
          </div>

          {/* Universe Merge Routes */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] uppercase tracking-wider text-fog">
                Universe Merge Routes
              </span>
              <button
                type="button"
                data-testid="dmx-input-add-route-btn"
                onClick={addDmxRoute}
                className="h-6 px-2 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-[11px] inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>Route</span>
              </button>
            </div>
            {dmxDraft.universe_routes.map((r, idx) => (
              <div
                key={`route-${r.universe_id}-${idx}`}
                className="flex flex-wrap items-center gap-2 bg-pitch px-2 py-1.5 rounded border border-steel/60 font-mono text-xs"
              >
                <span className="text-fog text-[11px]">U</span>
                <input
                  type="number"
                  min={1}
                  max={32768}
                  value={r.universe_id}
                  onChange={(e) => {
                    const next = [...dmxDraft.universe_routes];
                    next[idx] = {
                      ...r,
                      universe_id: Number.parseInt(e.target.value, 10) || 1,
                    };
                    setDmxDraft({ ...dmxDraft, universe_routes: next });
                  }}
                  className="h-7 w-16 px-2 rounded bg-ink border border-steel text-frost"
                />
                <select
                  value={r.protocol}
                  onChange={(e) => {
                    const next = [...dmxDraft.universe_routes];
                    next[idx] = {
                      ...r,
                      protocol: e.target.value as DmxInputProtocol,
                    };
                    setDmxDraft({ ...dmxDraft, universe_routes: next });
                  }}
                  className="h-7 px-2 rounded bg-ink border border-steel text-frost"
                >
                  <option value="art_net">Art-Net</option>
                  <option value="sacn">sACN</option>
                </select>
                <select
                  value={r.merge_mode}
                  onChange={(e) => {
                    const next = [...dmxDraft.universe_routes];
                    next[idx] = {
                      ...r,
                      merge_mode: e.target.value as DmxMergeMode,
                    };
                    setDmxDraft({ ...dmxDraft, universe_routes: next });
                  }}
                  className="h-7 px-2 rounded bg-ink border border-steel text-frost"
                >
                  <option value="htp">HTP</option>
                  <option value="ltp">LTP</option>
                </select>
                <button
                  type="button"
                  aria-label="Remove DMX Route"
                  onClick={() =>
                    setDmxDraft({
                      ...dmxDraft,
                      universe_routes: dmxDraft.universe_routes.filter(
                        (_, i) => i !== idx,
                      ),
                    })
                  }
                  className="ml-auto h-7 w-7 rounded border border-steel bg-ink text-fog hover:text-signal inline-flex items-center justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Channel Triggers */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] uppercase tracking-wider text-fog">
                DMX Channel Triggers ({dmxDraft.triggers.length})
              </span>
              <button
                type="button"
                data-testid="dmx-input-add-trigger-btn"
                onClick={addDmxTrigger}
                className="h-6 px-2 rounded border border-steel bg-ink text-mist hover:border-fog font-mono text-[11px] inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>Trigger</span>
              </button>
            </div>
            {dmxDraft.triggers.map((t, idx) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center gap-2 bg-pitch px-2 py-1.5 rounded border border-steel/60 font-mono text-xs"
              >
                <span className="text-fog text-[11px]">U</span>
                <input
                  type="number"
                  min={1}
                  max={32768}
                  value={t.universe_id}
                  onChange={(e) => {
                    const next = [...dmxDraft.triggers];
                    next[idx] = {
                      ...t,
                      universe_id: Number.parseInt(e.target.value, 10) || 1,
                    };
                    setDmxDraft({ ...dmxDraft, triggers: next });
                  }}
                  className="h-7 w-14 px-1.5 rounded bg-ink border border-steel text-frost"
                />
                <span className="text-fog text-[11px]">Ch</span>
                <input
                  type="number"
                  min={1}
                  max={512}
                  value={t.channel}
                  onChange={(e) => {
                    const next = [...dmxDraft.triggers];
                    next[idx] = {
                      ...t,
                      channel: Math.max(
                        1,
                        Math.min(512, Number.parseInt(e.target.value, 10) || 1),
                      ),
                    };
                    setDmxDraft({ ...dmxDraft, triggers: next });
                  }}
                  className="h-7 w-16 px-1.5 rounded bg-ink border border-steel text-frost"
                />
                <select
                  value={t.target.kind}
                  onChange={(e) => {
                    const kind = e.target.value;
                    const next = [...dmxDraft.triggers];
                    next[idx] = {
                      ...t,
                      target:
                        kind === "blackout"
                          ? { kind: "blackout" }
                          : kind === "cue_go"
                            ? { kind: "cue_go" }
                            : kind === "cue_back"
                              ? { kind: "cue_back" }
                              : { kind: "grand_master" },
                    };
                    setDmxDraft({ ...dmxDraft, triggers: next });
                  }}
                  className="h-7 px-2 rounded bg-ink border border-steel text-frost"
                >
                  <option value="grand_master">Grand Master</option>
                  <option value="blackout">Blackout</option>
                  <option value="cue_go">Cue GO</option>
                  <option value="cue_back">Cue BACK</option>
                </select>
                <button
                  type="button"
                  aria-label="Remove DMX Trigger"
                  onClick={() =>
                    setDmxDraft({
                      ...dmxDraft,
                      triggers: dmxDraft.triggers.filter((_, i) => i !== idx),
                    })
                  }
                  className="ml-auto h-7 w-7 rounded border border-steel bg-ink text-fog hover:text-signal inline-flex items-center justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-fog">
            <span>
              RX:{" "}
              <strong className="text-mist">{status.dmx_input.rx_packets}</strong>
              {status.dmx_input.last_source_ip
                ? ` · From ${status.dmx_input.last_source_ip}`
                : ""}
            </span>
            <button
              type="button"
              data-testid="dmx-input-apply-btn"
              onClick={() => void configureDmxInput(dmxDraft)}
              className="h-7 px-3 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold inline-flex items-center justify-center"
            >
              Apply DMX-In
            </button>
          </div>
        </div>

        {/* 3. Direct Elgato Stream Deck USB */}
        <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-plum shrink-0" />
              <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                <span>Elgato Stream Deck USB</span>
                <HelpTooltip text="Direct native USB HID driver (Mini, MK.2, XL, Stream Deck+ rotary dials) running on a non-blocking background thread." />
              </span>
            </div>
            <Switch
              checked={sdDraft.enabled}
              testId="streamdeck-enable-toggle"
              ariaLabel="Enable Direct Stream Deck USB Driver"
              size="md"
              accent="ember"
              onChange={(enabled) => {
                const next = { ...sdDraft, enabled };
                setSdDraft(next);
                void configureStreamdeck(next);
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 font-mono text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-fog">
                Brightness ({sdDraft.brightness}%)
              </span>
              <input
                type="range"
                min={0}
                max={100}
                data-testid="streamdeck-brightness-slider"
                value={sdDraft.brightness}
                onChange={(e) =>
                  setSdDraft({
                    ...sdDraft,
                    brightness: Number.parseInt(e.target.value, 10) || 0,
                  })
                }
                className="h-8 accent-ember"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-fog">Active Page</span>
              <input
                type="number"
                min={0}
                max={32}
                data-testid="streamdeck-page-input"
                value={sdDraft.active_page}
                onChange={(e) =>
                  setSdDraft({
                    ...sdDraft,
                    active_page: Math.max(
                      0,
                      Number.parseInt(e.target.value, 10) || 0,
                    ),
                  })
                }
                className="h-8 px-2.5 rounded bg-pitch border border-steel text-frost"
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-fog">
            <span>
              Device:{" "}
              <strong
                className={
                  status.streamdeck.connected ? "text-pine" : "text-mist"
                }
              >
                {status.streamdeck.connected_device
                  ? `${status.streamdeck.connected_device.model.toUpperCase()} (${status.streamdeck.connected_device.serial})`
                  : status.streamdeck.detected_devices.length > 0
                    ? `${status.streamdeck.detected_devices.length} detected`
                    : "None attached"}
              </strong>
            </span>
            <button
              type="button"
              data-testid="streamdeck-apply-btn"
              onClick={() => void configureStreamdeck(sdDraft)}
              className="h-7 px-3 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold inline-flex items-center justify-center"
            >
              Apply Stream Deck
            </button>
          </div>
        </div>
      </div>
    </ScrollArea>
  );
}
