import {
  ChevronDown,
  ChevronRight,
  Dices,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  buildBarGrid,
  deleteZone,
  mergeWithNextZone,
  SECTION_COLORS,
  SECTION_LABELS,
  splitZone,
} from "../lib/autoTimelineLogic";
import type { EnergyTier } from "../lib/liveControlLogic";
import {
  type AutoTimelineSettingsDef,
  type AutoZoneDef,
  DEFAULT_AUTO_TIMELINE_SETTINGS,
  type SectionKind,
  type TimelineDef,
} from "../lib/mixerLogic";
import { useTaktStore } from "../store/useTaktStore";
import { HelpTooltip } from "./HelpTooltip";
import { NumericSlider } from "./NumericSlider";

const ALL_SECTIONS: SectionKind[] = [
  "intro",
  "build",
  "drop",
  "breakdown",
  "outro",
];
const ALL_TIERS: EnergyTier[] = ["silence", "low", "medium", "high"];
const TIER_LABELS: Record<EnergyTier, string> = {
  silence: "Silence",
  low: "Low",
  medium: "Medium",
  high: "High",
};

function formatTimeShort(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem.toFixed(1)}`;
}

function formatDurationMinSec(sec: number): string {
  const clamped = Math.max(0, Math.round(sec));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
}

export function AutoTimelinePanel({
  timelineId,
  onClose,
}: {
  timelineId: string;
  onClose: () => void;
}) {
  const showState = useTaktStore((s) => s.showState);
  const trackEnergyByTimeline = useTaktStore((s) => s.trackEnergyByTimeline);
  const autoTimelineBusy = useTaktStore((s) => s.autoTimelineBusy);
  const autoTimelineReport = useTaktStore((s) => s.autoTimelineReport);
  const timelinePlayheadSec = useTaktStore((s) => s.timelinePlayheadSec);
  const analyzeTrackEnergy = useTaktStore((s) => s.analyzeTrackEnergy);
  const detectAutoZones = useTaktStore((s) => s.detectAutoZones);
  const updateAutoZones = useTaktStore((s) => s.updateAutoZones);
  const updateAutoTimelineSettings = useTaktStore(
    (s) => s.updateAutoTimelineSettings,
  );
  const applyBeatGridCorrection = useTaktStore(
    (s) => s.applyBeatGridCorrection,
  );
  const generateAutoTimeline = useTaktStore((s) => s.generateAutoTimeline);

  const timeline: TimelineDef | null = useMemo(
    () => showState.timelines.find((t) => t.id === timelineId) ?? null,
    [showState.timelines, timelineId],
  );

  const [openAnalyze, setOpenAnalyze] = useState(true);
  const [openGrid, setOpenGrid] = useState(true);
  const [openZones, setOpenZones] = useState(true);
  const [openGenerate, setOpenGenerate] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const analysis = trackEnergyByTimeline[timelineId];
  const currentBpm =
    timeline?.tempo_map[0]?.bpm ?? (showState.bpm > 0 ? showState.bpm : 120);

  const [draftBpm, setDraftBpm] = useState<number>(
    analysis?.estimated_bpm ?? currentBpm,
  );
  const [draftOffset, setDraftOffset] = useState<number>(
    analysis?.grid_offset_sec ?? timeline?.grid_offset_sec ?? 0,
  );

  useEffect(() => {
    if (analysis) {
      setDraftBpm(Number(analysis.estimated_bpm.toFixed(1)));
      setDraftOffset(Number(analysis.grid_offset_sec.toFixed(3)));
    }
  }, [analysis?.cache_key]);

  if (!timeline) return null;

  const musicClip = useMemo(() => {
    for (const tr of timeline.tracks) {
      if ((tr.track_type ?? "untyped") === "music") {
        const c = tr.clips.find((cl) => Boolean(cl.audio_file));
        if (c) return c;
      }
    }
    return null;
  }, [timeline.tracks]);

  const settings: AutoTimelineSettingsDef = {
    ...DEFAULT_AUTO_TIMELINE_SETTINGS,
    ...(timeline.auto_settings ?? {}),
  };
  const zones: AutoZoneDef[] = timeline.auto_zones ?? [];
  const hasLoopRegion =
    timeline.loop_in_sec != null &&
    timeline.loop_out_sec != null &&
    timeline.loop_out_sec > timeline.loop_in_sec + 0.25;
  const barGrid = buildBarGrid(timeline, showState.bpm || 120, settings.beats_per_bar);

  const handleAnalyze = async () => {
    setErrorMsg(null);
    try {
      await analyzeTrackEnergy(timelineId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDetectZones = async () => {
    setErrorMsg(null);
    if (zones.some((z) => z.user_edited)) {
      const ok = window.confirm(
        "Overwrite manually edited zones with freshly detected zones?",
      );
      if (!ok) return;
    }
    try {
      await detectAutoZones(timelineId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleGenerate = async () => {
    setErrorMsg(null);
    try {
      await generateAutoTimeline(timelineId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const patchSettings = (
    patch: Partial<AutoTimelineSettingsDef>,
    coalesceKey?: string,
  ) => {
    void updateAutoTimelineSettings(timelineId, patch, coalesceKey);
  };

  const toggleExcludedTier = (tier: EnergyTier) => {
    const exists = settings.excluded_tiers.includes(tier);
    const next = exists
      ? settings.excluded_tiers.filter((t) => t !== tier)
      : [...settings.excluded_tiers, tier];
    if (next.length >= ALL_TIERS.length) return;
    patchSettings({ excluded_tiers: next });
  };

  const editZoneRow = (zoneId: string, updater: (z: AutoZoneDef) => AutoZoneDef) => {
    const next = zones.map((z) =>
      z.id === zoneId ? { ...updater(z), user_edited: true } : z,
    );
    void updateAutoZones(timelineId, next);
  };

  const beatSec = 60 / Math.max(20, draftBpm || 120);

  return (
    <aside
      data-testid="auto-timeline-panel"
      className="w-80 shrink-0 h-full bg-pitch border-l border-steel flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="px-3 py-2 border-b border-steel bg-slate-dark flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-ember shrink-0" />
          <span className="font-sans text-xs font-semibold text-frost truncate">
            Auto Timeline
          </span>
          <HelpTooltip text="Analyze one music clip on the timeline to detect BPM, downbeat, and energy zones, then generate editable Color, FX, and Accent tracks." />
        </div>
        <button
          type="button"
          aria-label="Close Auto Timeline Panel"
          onClick={onClose}
          className="p-1 rounded text-fog hover:text-frost hover:bg-ink"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mx-2 mt-2 px-2 py-1.5 rounded border border-signal/70 bg-signal/15 font-mono text-[10px] text-frost flex items-center justify-between gap-1"
        >
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-fog hover:text-frost shrink-0"
          >
            ×
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto divide-y divide-steel/60 text-xs">
        {/* 1. Analyze */}
        <section className="p-2.5">
          <button
            type="button"
            onClick={() => setOpenAnalyze((v) => !v)}
            className="w-full flex items-center justify-between font-sans text-[11px] font-semibold text-mist mb-2"
          >
            <span className="flex items-center gap-1">
              {openAnalyze ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              <span>1. Analyze</span>
            </span>
            <HelpTooltip text="Analyzes the selected music clip (or the first clip on a Music track). Only one music clip is analyzed per run." />
          </button>
          {openAnalyze && (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                data-testid="auto-timeline-analyze-btn"
                disabled={!musicClip || autoTimelineBusy}
                title={
                  !musicClip
                    ? "Add a music clip to a Music track first"
                    : "Run offline whole-track energy and downbeat analysis"
                }
                onClick={() => void handleAnalyze()}
                className="w-full py-1.5 px-2.5 rounded border border-ember/70 bg-ember/20 hover:bg-ember/30 disabled:opacity-40 disabled:cursor-not-allowed text-frost font-mono text-[11px] font-semibold flex items-center justify-center gap-1.5"
              >
                {autoTimelineBusy && (
                  <Loader2 className="w-3 h-3 animate-spin" />
                )}
                <span>Analyze Track</span>
              </button>
              {analysis ? (
                <div
                  data-testid="auto-timeline-analysis-summary"
                  className="font-mono text-[10px] text-mist bg-ink border border-steel/70 rounded px-2 py-1"
                >
                  {analysis.estimated_bpm.toFixed(1)} BPM ·{" "}
                  {formatDurationMinSec(analysis.duration_sec)} · confidence{" "}
                  {Math.round(analysis.downbeat_confidence * 100)}%
                </div>
              ) : (
                <div className="font-mono text-[10px] text-fog">
                  {musicClip
                    ? `Ready: ${musicClip.audio_file}`
                    : "No music clip on timeline."}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 2. Beat Grid */}
        <section className="p-2.5">
          <button
            type="button"
            onClick={() => setOpenGrid((v) => !v)}
            className="w-full flex items-center justify-between font-sans text-[11px] font-semibold text-mist mb-2"
          >
            <span className="flex items-center gap-1">
              {openGrid ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              <span>2. Beat Grid</span>
            </span>
          </button>
          {openGrid && (
            <div className="flex flex-col gap-2 font-mono text-[10px]">
              <div className="flex items-center justify-between text-fog">
                <span>Detected: {analysis ? analysis.estimated_bpm.toFixed(1) : "—"}</span>
                <span>Timeline: {currentBpm.toFixed(1)} BPM</span>
              </div>
              {analysis && analysis.downbeat_confidence < 0.3 && (
                <div className="text-amber-400 text-[10px]">
                  Low downbeat confidence ({Math.round(analysis.downbeat_confidence * 100)}%). Verify offset before detecting zones.
                </div>
              )}
              <div className="flex items-center gap-1">
                <input
                  aria-label="Beat Grid BPM"
                  type="number"
                  min={20}
                  max={300}
                  step={0.1}
                  value={draftBpm}
                  onChange={(e) => setDraftBpm(Number(e.target.value) || 120)}
                  className="w-20 bg-ink border border-steel rounded px-1.5 py-1 text-frost"
                />
                <button
                  type="button"
                  onClick={() =>
                    setDraftBpm((b) => Math.max(20, Number((b * 0.5).toFixed(2))))
                  }
                  className="px-2 py-1 rounded border border-steel bg-ink text-mist hover:bg-slate"
                >
                  ×0.5
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftBpm((b) => Math.min(300, Number((b * 2).toFixed(2))))
                  }
                  className="px-2 py-1 rounded border border-steel bg-ink text-mist hover:bg-slate"
                >
                  ×2
                </button>
              </div>
              <div className="flex items-center gap-1 flex-wrap">
                <span className="text-fog mr-auto">
                  Offset {draftOffset.toFixed(3)}s
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDraftOffset((o) => Math.max(0, Number((o - beatSec).toFixed(3))))
                  }
                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
                >
                  −1 beat
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftOffset((o) => Number((o + beatSec).toFixed(3)))
                  }
                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
                >
                  +1 beat
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftOffset((o) => Math.max(0, Number((o - 0.01).toFixed(3))))
                  }
                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
                >
                  −10 ms
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftOffset((o) => Number((o + 0.01).toFixed(3)))
                  }
                  className="px-1.5 py-0.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
                >
                  +10 ms
                </button>
              </div>
              <button
                type="button"
                data-testid="auto-timeline-apply-grid-btn"
                onClick={() =>
                  void applyBeatGridCorrection(timelineId, {
                    bpm: draftBpm,
                    gridOffsetSec: draftOffset,
                  })
                }
                className="w-full py-1 rounded border border-steel bg-slate text-frost hover:bg-ink"
              >
                Apply to Grid
              </button>
            </div>
          )}
        </section>

        {/* 3. Zones */}
        <section className="p-2.5">
          <button
            type="button"
            onClick={() => setOpenZones((v) => !v)}
            className="w-full flex items-center justify-between font-sans text-[11px] font-semibold text-mist mb-2"
          >
            <span className="flex items-center gap-1">
              {openZones ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              <span>3. Zones ({zones.length})</span>
            </span>
          </button>
          {openZones && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="auto-timeline-detect-zones-btn"
                  disabled={!analysis || autoTimelineBusy}
                  onClick={() => void handleDetectZones()}
                  className="flex-1 py-1 rounded border border-cobalt/70 bg-cobalt/20 hover:bg-cobalt/30 disabled:opacity-40 text-frost font-mono text-[10px] font-semibold"
                >
                  Detect Zones
                </button>
                <button
                  type="button"
                  disabled={zones.length === 0}
                  onClick={() => {
                    const target = zones.find(
                      (z) =>
                        timelinePlayheadSec > z.start_sec &&
                        timelinePlayheadSec < z.end_sec,
                    );
                    if (!target) return;
                    const next = splitZone(
                      zones,
                      target.id,
                      timelinePlayheadSec,
                      barGrid,
                    );
                    void updateAutoZones(timelineId, next);
                  }}
                  className="px-2 py-1 rounded border border-steel bg-ink text-mist hover:bg-slate disabled:opacity-40 font-mono text-[10px]"
                  title="Split the zone under the playhead at the nearest bar"
                >
                  Split at playhead
                </button>
              </div>

              <div className="flex flex-col gap-1.5 max-h-52 overflow-y-auto pr-0.5">
                {zones.length === 0 ? (
                  <div className="font-mono text-[10px] text-fog">
                    No zones detected yet.
                  </div>
                ) : (
                  zones.map((z, idx) => (
                    <div
                      key={z.id}
                      data-testid={`auto-zone-row-${z.id}`}
                      className="bg-ink border border-steel/70 rounded p-1.5 flex flex-col gap-1 font-mono text-[10px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: SECTION_COLORS[z.section] }}
                          />
                          <span className="text-frost truncate">
                            {formatTimeShort(z.start_sec)}–{formatTimeShort(z.end_sec)}
                          </span>
                          {z.user_edited && (
                            <span className="text-ember text-[9px]" title="Manually edited">
                              *
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {idx + 1 < zones.length && (
                            <button
                              type="button"
                              onClick={() =>
                                void updateAutoZones(
                                  timelineId,
                                  mergeWithNextZone(zones, z.id),
                                )
                              }
                              className="px-1 py-0.5 rounded border border-steel text-fog hover:text-frost"
                              title="Merge with next zone"
                            >
                              Merge next
                            </button>
                          )}
                          {zones.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Delete zone ${z.id}`}
                              onClick={() =>
                                void updateAutoZones(
                                  timelineId,
                                  deleteZone(zones, z.id),
                                )
                              }
                              className="p-0.5 rounded text-signal hover:bg-slate"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        <select
                          aria-label={`Zone ${z.id} Section`}
                          value={z.section}
                          onChange={(e) =>
                            editZoneRow(z.id, (cur) => ({
                              ...cur,
                              section: e.target.value as SectionKind,
                            }))
                          }
                          className="bg-pitch border border-steel rounded px-1 py-0.5 text-frost"
                        >
                          {ALL_SECTIONS.map((sec) => (
                            <option key={sec} value={sec}>
                              {SECTION_LABELS[sec]}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={`Zone ${z.id} Tier`}
                          value={z.tier_override ?? ""}
                          onChange={(e) =>
                            editZoneRow(z.id, (cur) => ({
                              ...cur,
                              tier_override: e.target.value
                                ? (e.target.value as EnergyTier)
                                : null,
                            }))
                          }
                          className="bg-pitch border border-steel rounded px-1 py-0.5 text-frost"
                        >
                          <option value="">
                            Auto ({TIER_LABELS[z.detected_tier]})
                          </option>
                          {ALL_TIERS.map((t) => (
                            <option key={t} value={t}>
                              {TIER_LABELS[t]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </section>

        {/* 4. Generate */}
        <section className="p-2.5">
          <button
            type="button"
            onClick={() => setOpenGenerate((v) => !v)}
            className="w-full flex items-center justify-between font-sans text-[11px] font-semibold text-mist mb-2"
          >
            <span className="flex items-center gap-1">
              {openGenerate ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              <span>4. Generate</span>
            </span>
          </button>
          {openGenerate && (
            <div className="flex flex-col gap-2 font-mono text-[10px]">
              {/* Profile */}
              <label className="flex flex-col gap-1">
                <span className="text-fog">Energy Profile</span>
                <select
                  aria-label="Auto Timeline Profile"
                  value={settings.profile_id ?? ""}
                  onChange={(e) =>
                    patchSettings({ profile_id: e.target.value || null })
                  }
                  className="bg-ink border border-steel rounded px-1.5 py-1 text-frost"
                >
                  <option value="">Default Profile</option>
                  {(showState.energy_profiles ?? []).map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.name}
                    </option>
                  ))}
                </select>
              </label>

              {/* Seed */}
              <div className="flex items-end gap-1.5">
                <label className="flex-1 flex flex-col gap-1">
                  <span className="text-fog">Seed</span>
                  <input
                    aria-label="Auto Timeline Seed"
                    type="number"
                    min={0}
                    step={1}
                    value={settings.seed}
                    onChange={(e) =>
                      patchSettings(
                        { seed: Math.max(0, Math.floor(Number(e.target.value) || 0)) },
                        "auto-settings-seed",
                      )
                    }
                    className="bg-ink border border-steel rounded px-1.5 py-1 text-frost"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Randomize Seed"
                  title="Randomize seed"
                  onClick={() =>
                    patchSettings({
                      seed: Math.floor(Math.random() * 0xffffffff) >>> 0,
                    })
                  }
                  className="p-1.5 rounded border border-steel bg-ink text-mist hover:bg-slate"
                >
                  <Dices className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Excluded tiers */}
              <div className="flex flex-col gap-1">
                <span className="text-fog">Exclude Tiers</span>
                <div className="grid grid-cols-4 gap-1">
                  {ALL_TIERS.map((tier) => {
                    const excluded = settings.excluded_tiers.includes(tier);
                    return (
                      <button
                        key={tier}
                        type="button"
                        aria-pressed={excluded}
                        onClick={() => toggleExcludedTier(tier)}
                        className={`py-1 rounded border text-[9px] ${
                          excluded
                            ? "border-signal bg-signal/20 text-frost line-through"
                            : "border-steel bg-ink text-mist"
                        }`}
                      >
                        {TIER_LABELS[tier]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scope */}
              <div className="flex flex-col gap-1">
                <span className="text-fog">Scope</span>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1 text-mist">
                    <input
                      type="radio"
                      name="auto-scope"
                      value="full"
                      checked={settings.scope === "full"}
                      onChange={() => patchSettings({ scope: "full" })}
                    />
                    <span>Full Track</span>
                  </label>
                  <label
                    className={`flex items-center gap-1 ${
                      hasLoopRegion ? "text-mist" : "text-fog opacity-50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="auto-scope"
                      value="loop_region"
                      aria-label="Loop Region Scope"
                      disabled={!hasLoopRegion}
                      checked={settings.scope === "loop_region"}
                      onChange={() => patchSettings({ scope: "loop_region" })}
                    />
                    <span>Loop Region</span>
                  </label>
                </div>
              </div>

              {/* Track Mode */}
              <div className="flex flex-col gap-1">
                <span className="text-fog">Track Mode</span>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1 text-mist">
                    <input
                      type="radio"
                      name="auto-track-mode"
                      value="replace_generated"
                      checked={settings.track_mode === "replace_generated"}
                      onChange={() =>
                        patchSettings({ track_mode: "replace_generated" })
                      }
                    />
                    <span>Replace generated</span>
                  </label>
                  <label className="flex items-center gap-1 text-mist">
                    <input
                      type="radio"
                      name="auto-track-mode"
                      value="new_tracks"
                      checked={settings.track_mode === "new_tracks"}
                      onChange={() =>
                        patchSettings({ track_mode: "new_tracks" })
                      }
                    />
                    <span>New tracks</span>
                  </label>
                </div>
              </div>

              {/* Feature Toggles */}
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {(
                  [
                    ["color_underlay", "Color underlay"],
                    ["role_split", "Role split"],
                    ["generate_markers", "Markers"],
                    ["automation_curves", "Curves"],
                    ["accents_enabled", "Accents"],
                    ["snare_accents", "Snare accents"],
                    ["drop_hits", "Drop hits"],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center gap-1.5 text-mist cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(settings[key])}
                      onChange={(e) => patchSettings({ [key]: e.target.checked })}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              {settings.accents_enabled && (
                <NumericSlider
                  label="Accent Density"
                  ariaLabel="Accent Density"
                  value={Math.round(settings.accent_density * 100)}
                  defaultValue={50}
                  min={0}
                  max={100}
                  step={5}
                  unit="%"
                  onChange={(v) =>
                    patchSettings(
                      { accent_density: Math.max(0, Math.min(1, v / 100)) },
                      "auto-settings-accent-density",
                    )
                  }
                />
              )}

              <button
                type="button"
                data-testid="auto-timeline-generate-btn"
                disabled={zones.length === 0 || autoTimelineBusy}
                onClick={() => void handleGenerate()}
                className="w-full py-1.5 px-2.5 rounded border border-ember bg-ember hover:bg-burnt disabled:opacity-40 disabled:cursor-not-allowed text-frost font-mono text-[11px] font-semibold flex items-center justify-center gap-1.5"
              >
                {autoTimelineBusy && (
                  <Loader2 className="w-3 h-3 animate-spin" />
                )}
                <span>Generate</span>
              </button>

              {autoTimelineReport && (
                <div
                  data-testid="auto-timeline-report"
                  className="bg-ink border border-pine/60 rounded p-2 flex flex-col gap-1 text-[10px] text-mist"
                >
                  <div className="text-frost font-semibold">
                    {autoTimelineReport.clips_created} clips across{" "}
                    {autoTimelineReport.tracks_created.length +
                      autoTimelineReport.tracks_updated.length}{" "}
                    track(s)
                  </div>
                  {autoTimelineReport.warnings.map((w, i) => (
                    <div key={i} className="text-amber-300">
                      {w}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
