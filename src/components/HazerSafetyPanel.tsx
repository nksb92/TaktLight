import { ScrollArea } from "./ui";
import {
  Flame,
  Lock,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Wind,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { HazerLaneDef } from "../lib/liveControlLogic";
import { isTauriEnvironment, useTaktStore } from "../store/useTaktStore";
import { ConfirmModal } from "./ConfirmModal";
import { HelpLink } from "./HelpLink";
import { NumericSlider } from "./NumericSlider";

export function HazerSafetyPanel() {
  const showState = useTaktStore((s) => s.showState);
  const hazerRuntime = useTaktStore((s) => s.hazerRuntime);
  const upsertHazerLane = useTaktStore((s) => s.upsertHazerLane);
  const deleteHazerLane = useTaktStore((s) => s.deleteHazerLane);
  const setHazerArmed = useTaktStore((s) => s.setHazerArmed);
  const setHazerLevels = useTaktStore((s) => s.setHazerLevels);
  const triggerHazerBurst = useTaktStore((s) => s.triggerHazerBurst);
  const stopHazerBurst = useTaktStore((s) => s.stopHazerBurst);
  const disarmAllHazers = useTaktStore((s) => s.disarmAllHazers);

  const lanes = showState.hazer_lanes ?? [];
  const anyArmed = lanes.some((l) => hazerRuntime[l.id]?.armed);

  const [addOpen, setAddOpen] = useState(false);
  const [editingLaneId, setEditingLaneId] = useState<string | null>(null);
  const [linkedFixtureId, setLinkedFixtureId] = useState<string>("");
  const [pendingDeleteLane, setPendingDeleteLane] = useState<HazerLaneDef | null>(null);
  const [name, setName] = useState("Stage Hazer");
  const [universeDraft, setUniverseDraft] = useState("1");
  const [outputChannelDraft, setOutputChannelDraft] = useState("500");
  const [fanChannel, setFanChannel] = useState<string>("501");
  const [maxOutputDmxDraft, setMaxOutputDmxDraft] = useState("230");
  const [maxBurstSecDraft, setMaxBurstSecDraft] = useState("10");
  const [cooldownSecDraft, setCooldownSecDraft] = useState("0");

  // Tick local countdown in Web Simulation mode only (Tauri streams 66ms backend snapshots)
  const anyBursting = lanes.some((l) => hazerRuntime[l.id]?.burst_active);
  useEffect(() => {
    if (!anyBursting || isTauriEnvironment()) return;
    const id = window.setInterval(() => {
      useTaktStore.setState((state) => {
        let changed = false;
        const next = { ...state.hazerRuntime };
        for (const [laneId, rt] of Object.entries(next)) {
          if (!rt.burst_active) continue;
          const rem = Math.max(0, rt.burst_remaining_sec - 0.1);
          changed = true;
          next[laneId] = {
            ...rt,
            burst_remaining_sec: Number(rem.toFixed(2)),
            burst_active: rem > 0.05,
          };
        }
        return changed ? { hazerRuntime: next } : {};
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [anyBursting]);

  const openAddForm = () => {
    setEditingLaneId(null);
    setLinkedFixtureId("");
    setName("Stage Hazer");
    setUniverseDraft("1");
    setOutputChannelDraft("500");
    setFanChannel("501");
    setMaxOutputDmxDraft("230");
    setMaxBurstSecDraft("10");
    setCooldownSecDraft("0");
    setAddOpen(true);
  };

  const openEditForm = (lane: HazerLaneDef) => {
    setEditingLaneId(lane.id);
    setLinkedFixtureId(lane.fixture_id ?? "");
    setName(lane.name);
    setUniverseDraft(String(lane.universe));
    setOutputChannelDraft(String(lane.output_channel));
    setFanChannel(lane.fan_channel != null ? String(lane.fan_channel) : "");
    setMaxOutputDmxDraft(String(lane.max_output_dmx));
    setMaxBurstSecDraft(String(lane.max_burst_sec));
    setCooldownSecDraft(String(lane.cooldown_sec ?? 0));
    setAddOpen(true);
  };

  const handleSaveLane = async () => {
    const cleanName = name.trim() || `Hazer ${lanes.length + 1}`;
    let id = editingLaneId;
    if (!id) {
      const slug = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      const baseId = `hz_${slug || "lane"}`;
      id = baseId;
      let suffix = 2;
      while (lanes.some((l) => l.id === id)) {
        id = `${baseId}_${suffix++}`;
      }
    }
    const parsedUni = Number.parseInt(universeDraft.trim(), 10);
    const parsedOut = Number.parseInt(outputChannelDraft.trim(), 10);
    const parsedFan = Number.parseInt(fanChannel.trim(), 10);
    const parsedMaxDmx = Number.parseInt(maxOutputDmxDraft.trim(), 10);
    const parsedMaxBurst = Number.parseFloat(maxBurstSecDraft.trim());
    const parsedCooldown = Number.parseFloat(cooldownSecDraft.trim());
    const existing = editingLaneId
      ? lanes.find((l) => l.id === editingLaneId)
      : undefined;
    const lane: HazerLaneDef = {
      id,
      name: cleanName,
      universe: Math.max(1, Number.isFinite(parsedUni) ? parsedUni : 1),
      output_channel: Math.max(
        1,
        Math.min(512, Number.isFinite(parsedOut) ? parsedOut : 500),
      ),
      fan_channel:
        Number.isFinite(parsedFan) && parsedFan >= 1 && parsedFan <= 512
          ? parsedFan
          : null,
      max_output_dmx: Math.max(
        1,
        Math.min(255, Number.isFinite(parsedMaxDmx) ? parsedMaxDmx : 255),
      ),
      max_burst_sec: Math.max(
        1,
        Math.min(60, Number.isFinite(parsedMaxBurst) ? parsedMaxBurst : 10),
      ),
      cooldown_sec: Math.max(
        0,
        Math.min(120, Number.isFinite(parsedCooldown) ? parsedCooldown : 0),
      ),
      fixture_id: linkedFixtureId ? linkedFixtureId : (existing?.fixture_id ?? null),
    };
    await upsertHazerLane(lane);
    setAddOpen(false);
    setEditingLaneId(null);
  };

  return (
    <div
      data-testid="live-hazer-panel"
      className="p-3 flex flex-col gap-2.5"
    >
      {/* Safety Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wind className="w-4 h-4 text-ember" />
          <span className="font-mono text-xs font-semibold text-frost">
            Atmospheric Safety Lanes
          </span>
          <HelpLink topic="hazerSafety" />
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className="h-7 inline-flex items-center px-2 rounded border border-steel bg-pitch font-mono text-[10px] text-fog"
            title="Hazer safety lanes bypass global Blackout, Grand Master, Flash/Strobe, and Energy Auto-Pilot."
          >
            BLACKOUT IMMUNE
          </span>
          {anyArmed && (
            <button
              type="button"
              data-testid="hazer-estop-all-btn"
              onClick={() => void disarmAllHazers()}
              className="h-7 inline-flex items-center justify-center px-2 rounded border border-signal bg-signal/25 text-frost font-mono text-[10px] font-bold hover:bg-signal/40 transition-colors"
            >
              E-STOP ALL
            </button>
          )}
          <button
            type="button"
            data-testid="hazer-add-toggle-btn"
            aria-expanded={addOpen}
            onClick={() => {
              if (addOpen && !editingLaneId) {
                setAddOpen(false);
              } else {
                openAddForm();
              }
            }}
            className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-ink font-mono text-[10px] font-semibold text-mist hover:border-ember hover:text-frost transition-colors"
          >
            <Plus className="w-3 h-3 text-ember" />
            <span>Add Lane</span>
          </button>
        </div>
      </div>

      {/* Collapsible Add Lane Form */}
      {addOpen && (
        <div
          data-testid="hazer-add-form"
          className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2 font-mono text-xs"
        >
          {showState.patch.length > 0 && (
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase text-fog">
                Link Patched Fixture (Auto-Fill Channels)
              </span>
              <select
                aria-label="Link Patched Fixture"
                data-testid="hazer-link-fixture-select"
                value={linkedFixtureId}
                onChange={(e) => {
                  const fid = e.target.value;
                  setLinkedFixtureId(fid);
                  const fx = showState.patch.find((f) => f.id === fid);
                  if (fx) {
                    setName(fx.name);
                    setUniverseDraft(String(fx.universe));
                    setOutputChannelDraft(String(fx.address));
                    setFanChannel(
                      fx.channel_count >= 2 && fx.address + 1 <= 512
                        ? String(fx.address + 1)
                        : "",
                    );
                  }
                }}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs text-frost"
              >
                <option value="">Manual DMX Address…</option>
                {showState.patch.map((fx) => (
                  <option key={fx.id} value={fx.id}>
                    {fx.name} (U{fx.universe}.
                    {String(fx.address).padStart(3, "0")} · {fx.channel_count}ch)
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <label className="flex flex-col gap-0.5 col-span-2 sm:col-span-1">
              <span className="text-[10px] uppercase text-fog">Name</span>
              <input
                aria-label="Hazer Lane Name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs text-frost"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase text-fog">Universe</span>
              <input
                aria-label="Hazer Universe"
                type="number"
                min={1}
                value={universeDraft}
                onChange={(e) => setUniverseDraft(e.target.value)}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs text-frost"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase text-fog">Output Ch</span>
              <input
                aria-label="Hazer Output Channel"
                type="number"
                min={1}
                max={512}
                value={outputChannelDraft}
                onChange={(e) => setOutputChannelDraft(e.target.value)}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs text-frost"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase text-fog">Fan Ch (opt)</span>
              <input
                aria-label="Hazer Fan Channel"
                type="text"
                placeholder="None"
                value={fanChannel}
                onChange={(e) => setFanChannel(e.target.value)}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs text-frost"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase text-fog">Max DMX</span>
              <input
                aria-label="Hazer Max DMX"
                type="number"
                min={1}
                max={255}
                value={maxOutputDmxDraft}
                onChange={(e) => setMaxOutputDmxDraft(e.target.value)}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs text-frost"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase text-fog">Max Burst (s)</span>
              <input
                aria-label="Hazer Max Burst Seconds"
                type="number"
                min={1}
                max={60}
                value={maxBurstSecDraft}
                onChange={(e) => setMaxBurstSecDraft(e.target.value)}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs text-frost"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[10px] uppercase text-fog">Cooldown (s)</span>
              <input
                aria-label="Hazer Cooldown Seconds"
                type="number"
                min={0}
                max={120}
                value={cooldownSecDraft}
                onChange={(e) => setCooldownSecDraft(e.target.value)}
                className="h-7 bg-ink border border-steel rounded px-2 text-xs text-frost"
              />
            </label>
          </div>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setAddOpen(false);
                setEditingLaneId(null);
              }}
              className="h-7 inline-flex items-center justify-center px-2.5 rounded border border-steel bg-ink text-fog hover:text-mist text-[11px]"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="hazer-save-lane-btn"
              onClick={() => void handleSaveLane()}
              className="h-7 inline-flex items-center justify-center px-3 rounded border border-ember bg-ember/20 text-frost font-semibold hover:bg-ember/35 text-[11px]"
            >
              {editingLaneId ? "Update Lane" : "Save Lane"}
            </button>
          </div>
        </div>
      )}

      {/* Lanes List */}
      {lanes.length === 0 ? (
        !addOpen && (
          <div className="bg-pitch border border-steel/70 rounded p-3 text-center font-mono text-xs text-fog">
            No hazer or fogger safety lanes configured.
          </div>
        )
      ) : (
        <ScrollArea
          className="max-h-60 pr-0.5"
          contentClassName="flex flex-col gap-2"
        >
          {lanes.map((lane) => {
            const rt = hazerRuntime[lane.id] ?? {
              armed: false,
              output_level: 0,
              fan_level: 0.5,
              burst_active: false,
              burst_remaining_sec: 0,
              burst_duration_sec: Math.min(lane.max_burst_sec, 5),
              burst_level: 1,
            };
            const burstPct =
              rt.burst_active && rt.burst_duration_sec > 0
                ? Math.max(
                    0,
                    Math.min(100, (rt.burst_remaining_sec / rt.burst_duration_sec) * 100),
                  )
                : 0;
            return (
              <div
                key={lane.id}
                data-testid={`hazer-lane-card-${lane.id}`}
                className={`bg-pitch border rounded p-2.5 flex flex-col gap-2 transition-colors ${
                  rt.armed
                    ? "border-ember/80 shadow-[0_0_8px_rgba(255,85,0,0.18)]"
                    : "border-steel/70"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-xs font-semibold text-frost truncate">
                      {lane.name}
                    </span>
                    <span className="font-mono text-[10px] text-fog">
                      U{lane.universe}·Ch {lane.output_channel}
                      {lane.fan_channel ? ` / Fan ${lane.fan_channel}` : ""} · Cap{" "}
                      {lane.max_output_dmx} · ≤{lane.max_burst_sec}s
                      {lane.cooldown_sec > 0 ? ` · CD ${lane.cooldown_sec}s` : ""}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`hazer-arm-btn-${lane.id}`}
                      aria-pressed={rt.armed}
                      onClick={() => void setHazerArmed(lane.id, !rt.armed)}
                      className={`h-7 inline-flex items-center justify-center gap-1 px-2 rounded border font-mono text-[10px] font-bold transition-colors ${
                        rt.armed
                          ? "bg-ember/25 border-ember text-frost"
                          : "bg-ink border-steel text-fog hover:border-ember hover:text-mist"
                      }`}
                    >
                      {rt.armed ? (
                        <ShieldAlert className="w-3 h-3 text-ember" />
                      ) : (
                        <ShieldCheck className="w-3 h-3 text-pine" />
                      )}
                      <span>{rt.armed ? "ARMED" : "SAFE"}</span>
                    </button>

                    {rt.burst_active ? (
                      <button
                        type="button"
                        data-testid={`hazer-stop-burst-btn-${lane.id}`}
                        onClick={() => void stopHazerBurst(lane.id)}
                        className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-signal bg-signal/30 text-frost font-mono text-[10px] font-bold"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                        <span>STOP ({rt.burst_remaining_sec.toFixed(1)}s)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid={`hazer-burst-btn-${lane.id}`}
                        disabled={!rt.armed}
                        onClick={() =>
                          void triggerHazerBurst(
                            lane.id,
                            Math.min(lane.max_burst_sec, 5),
                            1.0,
                          )
                        }
                        title={
                          rt.armed
                            ? `Fire bounded ${Math.min(lane.max_burst_sec, 5)}s burst (max ${lane.max_burst_sec}s)`
                            : "Arm safety interlock first"
                        }
                        className="h-7 inline-flex items-center justify-center gap-1 px-2 rounded border border-steel bg-ink font-mono text-[10px] font-semibold text-frost hover:border-ember disabled:opacity-40 transition-colors"
                      >
                        {rt.armed ? (
                          <Flame className="w-3 h-3 text-ember" />
                        ) : (
                          <Lock className="w-3 h-3 text-fog" />
                        )}
                        <span>BURST</span>
                      </button>
                    )}

                    <button
                      type="button"
                      aria-label={`Edit hazer lane ${lane.name}`}
                      onClick={() => openEditForm(lane)}
                      className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel text-fog hover:border-ember hover:text-frost"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>

                    <button
                      type="button"
                      aria-label={`Delete hazer lane ${lane.name}`}
                      onClick={() => {
                        if (rt.armed || rt.burst_active) {
                          setPendingDeleteLane(lane);
                        } else {
                          void deleteHazerLane(lane.id);
                        }
                      }}
                      className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel text-fog hover:border-signal hover:text-signal"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {rt.burst_active && (
                  <div className="h-1.5 rounded bg-ink overflow-hidden">
                    <div
                      className="h-full bg-ember transition-all duration-100"
                      style={{ width: `${burstPct}%` }}
                    />
                  </div>
                )}

                <div
                  className={`grid grid-cols-1 ${
                    lane.fan_channel ? "sm:grid-cols-2" : ""
                  } gap-2 ${rt.armed ? "" : "opacity-55"}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[10px] uppercase text-fog w-12 shrink-0">
                      Output
                    </span>
                    <NumericSlider
                      ariaLabel={`${lane.name} Output Level`}
                      value={rt.output_level}
                      defaultValue={0}
                      min={0}
                      max={1}
                      step={0.01}
                      displayMultiplier={100}
                      unit="%"
                      precision={0}
                      disabled={!rt.armed}
                      onChange={(v) => void setHazerLevels(lane.id, v, null)}
                      className="flex-1 min-w-0"
                    />
                  </div>
                  {lane.fan_channel && (
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] uppercase text-fog w-10 shrink-0">
                        Fan
                      </span>
                      <NumericSlider
                        ariaLabel={`${lane.name} Fan Level`}
                        value={rt.fan_level}
                        defaultValue={0.5}
                        min={0}
                        max={1}
                        step={0.01}
                        displayMultiplier={100}
                        unit="%"
                        precision={0}
                        disabled={!rt.armed}
                        onChange={(v) => void setHazerLevels(lane.id, null, v)}
                        className="flex-1 min-w-0"
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </ScrollArea>
      )}
      <ConfirmModal
        open={pendingDeleteLane !== null}
        title="Delete Armed Hazer Lane?"
        message={
          pendingDeleteLane
            ? `"${pendingDeleteLane.name}" is currently ARMED. Deleting it will immediately disarm and stop atmospheric output on U${pendingDeleteLane.universe}·Ch ${pendingDeleteLane.output_channel}.`
            : ""
        }
        confirmLabel="Disarm & Delete"
        destructive
        onCancel={() => setPendingDeleteLane(null)}
        onConfirm={() => {
          if (pendingDeleteLane) {
            void deleteHazerLane(pendingDeleteLane.id);
          }
          setPendingDeleteLane(null);
        }}
      />
    </div>
  );
}
