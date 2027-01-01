import { Activity, ArrowUpRight, ChevronLeft, ChevronRight, Lock, Unlock, X } from "lucide-react";
import { memo, useEffect, useMemo, useState } from "react";
import { resolveUniverseDisplayConfig } from "../lib/patchLogic";
import {
  DisplayFormat,
  parkKey,
  UniverseConfig,
  useTaktStore,
} from "../store/useTaktStore";
import { HelpLink } from "./HelpLink";
import { HelpTooltip } from "./HelpTooltip";
import { JitterHistogram } from "./JitterHistogram";
import { NumericSlider } from "./NumericSlider";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
  ScrollArea,
} from "./ui";

const CHANNEL_INDICES = Array.from({ length: 512 }, (_, idx) => idx + 1);
const QUICK_PRESETS = [0, 64, 128, 192, 255];

interface ChannelOwnerInfo {
  fixtureId: string;
  fixtureName: string;
  channelName: string;
}

interface DmxCellProps {
  ch: number;
  val: number;
  isParked: boolean;
  isSelected: boolean;
  displayFormat: DisplayFormat;
  ownerTooltip: string | undefined;
  isPatched: boolean;
  onSelect: (ch: number) => void;
  onContextMenu: (ch: number, x: number, y: number) => void;
}

const DmxCell = memo(function DmxCell({
  ch,
  val,
  isParked,
  isSelected,
  displayFormat,
  ownerTooltip,
  isPatched,
  onSelect,
  onContextMenu,
}: DmxCellProps) {
  const fillPct = (val / 255) * 100;

  return (
    <button
      type="button"
      data-testid={`dmx-cell-${ch}`}
      aria-label={`Channel ${String(ch).padStart(3, "0")}`}
      title={
        ownerTooltip
          ? `${ownerTooltip} · Right-click to Park or Inspect`
          : "Right-click to Park Channel"
      }
      onClick={() => onSelect(ch)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(ch, e.clientX, e.clientY);
      }}
      className={`relative flex flex-col justify-between bg-pitch rounded-[4px] px-1 pt-1 pb-1.5 min-h-[40px] border text-left transition-colors overflow-hidden ${
        isParked
          ? "border-signal"
          : isSelected
            ? "border-ember ring-1 ring-ember"
            : isPatched
              ? "border-cobalt/70 hover:border-fog"
              : "border-steel/60 hover:border-fog"
      }`}
    >
      <div className="flex items-center justify-between w-full">
        <span className="font-mono text-[9px] leading-none text-fog">
          {String(ch).padStart(3, "0")}
        </span>
        {isParked ? (
          <span className="w-1.5 h-1.5 rounded-full bg-signal" />
        ) : isPatched ? (
          <span className="w-1 h-1 rounded-full bg-cobalt/80" />
        ) : null}
      </div>

      <span
        className={`font-mono text-[11px] leading-tight font-medium mt-0.5 ${
          isParked ? "text-frost" : val > 0 ? "text-mist" : "text-fog/70"
        }`}
      >
        {formatDmxValue(val, displayFormat)}
      </span>

      {/* Intensity Bar */}
      <div className="w-full h-1 bg-ink rounded-full overflow-hidden mt-0.5">
        <div
          className={isParked ? "h-full bg-signal" : "h-full bg-ember"}
          style={{ width: `${fillPct}%` }}
        />
      </div>
    </button>
  );
});

function formatDmxValue(value: number, format: DisplayFormat): string {
  if (format === "HEX") {
    return value.toString(16).toUpperCase().padStart(2, "0");
  }
  if (format === "PCT") {
    return `${Math.round((value / 255) * 100)}%`;
  }
  return String(value);
}

function protocolBadge(uni: UniverseConfig): {
  label: string;
  classes: string;
} {
  if (uni.protocol.protocol === "art_net") {
    return {
      label: "ARTNET",
      classes: "bg-ember/20 text-ember border-ember",
    };
  }
  if (uni.protocol.protocol === "usb_dmx") {
    return {
      label: "USB-DMX",
      classes: "bg-plum/25 text-frost border-plum",
    };
  }
  return {
    label: "SACN",
    classes: "bg-cobalt/25 text-mist border-cobalt",
  };
}

export function DmxMonitor() {
  const universes = useTaktStore((s) => s.universes);
  const selectedUniverseId = useTaktStore((s) => s.selectedUniverseId);
  const dmxByUniverse = useTaktStore((s) => s.dmxByUniverse);
  const parkedChannels = useTaktStore((s) => s.parkedChannels);
  const displayFormat = useTaktStore((s) => s.displayFormat);
  const selectedChannel = useTaktStore((s) => s.selectedChannel);
  const histogramOpen = useTaktStore((s) => s.histogramOpen);
  const patch = useTaktStore((s) => s.showState.patch);
  const hazerLanes = useTaktStore((s) => s.showState.hazer_lanes);
  const fixtureDetailsCache = useTaktStore((s) => s.fixtureDetailsCache);
  const usbDmxBindings = useTaktStore((s) => s.usbDmxBindings);

  const setSelectedUniverse = useTaktStore((s) => s.setSelectedUniverse);
  const setDisplayFormat = useTaktStore((s) => s.setDisplayFormat);
  const selectChannel = useTaktStore((s) => s.selectChannel);
  const setChannelPark = useTaktStore((s) => s.setChannelPark);
  const clearAllParked = useTaktStore((s) => s.clearAllParked);
  const toggleHistogram = useTaktStore((s) => s.toggleHistogram);
  const openPopoutWindow = useTaktStore((s) => s.openPopoutWindow);
  const isAlreadyPopout =
    typeof window !== "undefined" &&
    Boolean(new URLSearchParams(window.location.search).get("popout"));
  const selectFixtureInstance = useTaktStore((s) => s.selectFixtureInstance);
  const setActiveTab = useTaktStore((s) => s.setActiveTab);
  const [parkDraftValue, setParkDraftValue] = useState<number>(0);
  const [cellCtxMenu, setCellCtxMenu] = useState<{
    ch: number;
    x: number;
    y: number;
  } | null>(null);
  const handleCellContextMenu = useMemo(
    () => (ch: number, x: number, y: number) => setCellCtxMenu({ ch, x, y }),
    [],
  );

  const channelOwnership = useMemo(() => {
    const map = new Map<number, ChannelOwnerInfo>();
    for (const fx of patch) {
      const detail = fixtureDetailsCache[fx.profile];
      const mode = detail?.expanded_modes.find((m) => m.name === fx.mode);
      const chCount = mode?.channels.length ?? fx.channel_count;
      for (let off = 0; off < chCount; off += 1) {
        const linear = fx.address + off;
        const uni = linear <= 512 ? fx.universe : fx.universe + 1;
        const addr = linear <= 512 ? linear : linear - 512;
        if (uni !== selectedUniverseId || addr < 1 || addr > 512) continue;
        const chName = mode?.channels[off]?.name ?? `Ch ${off + 1}`;
        map.set(addr, {
          fixtureId: fx.id,
          fixtureName: fx.name,
          channelName: chName,
        });
      }
    }
    for (const lane of hazerLanes ?? []) {
      if (lane.universe !== selectedUniverseId) continue;
      if (lane.output_channel >= 1 && lane.output_channel <= 512) {
        map.set(lane.output_channel, {
          fixtureId: lane.id,
          fixtureName: `${lane.name} (Hazer)`,
          channelName: "Haze Output",
        });
      }
      if (
        lane.fan_channel != null &&
        lane.fan_channel >= 1 &&
        lane.fan_channel <= 512
      ) {
        map.set(lane.fan_channel, {
          fixtureId: lane.id,
          fixtureName: `${lane.name} (Hazer)`,
          channelName: "Haze Fan",
        });
      }
    }
    return map;
  }, [fixtureDetailsCache, hazerLanes, patch, selectedUniverseId]);

  const dmx = dmxByUniverse[selectedUniverseId] ?? new Uint8Array(512);
  const selectedOwner =
    selectedChannel !== null ? channelOwnership.get(selectedChannel) : undefined;
  const { config: currentUniConfig, isPreview: isPreviewUniverse } =
    resolveUniverseDisplayConfig(universes, selectedUniverseId);
  const currentUniBadge = protocolBadge(currentUniConfig);
  const currentUsbBinding = usbDmxBindings.find(
    (b) => b.universe_id === selectedUniverseId,
  );
  const parkedInUniverseKeys = useMemo(
    () =>
      Object.keys(parkedChannels).filter((key) =>
        key.startsWith(`${selectedUniverseId}:`),
      ),
    [parkedChannels, selectedUniverseId],
  );
  const universeParkedCount = parkedInUniverseKeys.length;
  const totalParkedCount = Object.keys(parkedChannels).length;

  const selectedValue =
    selectedChannel !== null ? (dmx[selectedChannel - 1] ?? 0) : 0;
  const selectedParkedValue =
    selectedChannel !== null
      ? parkedChannels[parkKey(selectedUniverseId, selectedChannel)]
      : undefined;

  useEffect(() => {
    setParkDraftValue(selectedParkedValue ?? selectedValue);
  }, [selectedUniverseId, selectedChannel, selectedParkedValue]);

  return (
    <section className="flex-1 min-h-0 bg-slate-dark border border-steel rounded-panel p-3.5 flex flex-col gap-3 overflow-hidden">
      {/* Header & Controls (stays stationary when Jitter Histogram toggles) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="font-sans text-base font-semibold text-mist">
            DMX Monitor · U{selectedUniverseId}
          </h2>
          <HelpLink topic="monitor" />
          <HelpLink topic="troubleshooting" label="DMX FAQ" />
          {!isAlreadyPopout && (
            <button
              type="button"
              data-testid="monitor-popout-btn"
              title="Detach DMX Monitor into a separate Pop-Out window (↗)"
              onClick={() =>
                void openPopoutWindow("monitor", "DMX Monitor", 1180, 760)
              }
              className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-mist hover:border-ember hover:text-frost"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
          {isPreviewUniverse && (
            <span
              data-testid="monitor-preview-universe-badge"
              className="h-7 inline-flex items-center px-2 rounded bg-ink border border-dashed border-steel font-mono text-[10px] text-fog"
            >
              PREVIEW · {currentUniBadge.label}
            </span>
          )}
          {!isPreviewUniverse &&
            currentUniConfig.protocol.protocol === "usb_dmx" && (
              <span
                data-testid="monitor-usb-dmx-binding-badge"
                className={`h-7 inline-flex items-center px-2 rounded border font-mono text-[10px] uppercase ${
                  currentUsbBinding?.state === "connected"
                    ? "bg-pine/20 border-pine text-mist"
                    : currentUsbBinding?.state === "error" ||
                        currentUsbBinding?.state === "reconnecting"
                      ? "bg-signal/20 border-signal text-frost"
                      : "bg-plum/20 border-plum text-frost"
                }`}
              >
                USB-DMX ·{" "}
                {currentUsbBinding?.resolved_port ??
                  currentUniConfig.protocol.device_serial ??
                  currentUniConfig.protocol.port_name ??
                  "AUTO"}{" "}
                · {currentUsbBinding?.state ?? "disconnected"}
              </span>
            )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <HelpTooltip text="Toggle real-time engine loop jitter histogram (measures 44 Hz frame timing stability).">
            <button
              type="button"
              onClick={toggleHistogram}
              aria-pressed={histogramOpen}
              className={`h-8 inline-flex items-center justify-center gap-1.5 px-3 rounded-md border font-sans text-xs font-medium transition-colors ${
                histogramOpen
                  ? "bg-ember/15 border-ember text-mist"
                  : "bg-ink border-steel text-fog hover:text-mist"
              }`}
            >
              <Activity className="w-3.5 h-3.5 text-ember" />
              <span>Jitter Histogram</span>
            </button>
          </HelpTooltip>

          {/* Universe Tabs + Prev/Next Stepper (U1..U256) */}
          <div className="h-8 inline-flex items-center gap-1 bg-ink px-1 rounded-md border border-steel max-w-full overflow-x-auto">
            {universes.map((uni) => {
              const active = uni.id === selectedUniverseId;
              const badge = protocolBadge(uni);
              return (
                <button
                  key={uni.id}
                  type="button"
                  data-testid={`universe-tab-${uni.id}`}
                  aria-pressed={active}
                  onClick={() => setSelectedUniverse(uni.id)}
                  className={`h-6 inline-flex items-center justify-center gap-1.5 px-2 rounded font-mono text-xs shrink-0 transition-colors ${
                    active
                      ? "bg-slate text-mist border border-ember"
                      : "text-fog hover:text-mist border border-transparent"
                  }`}
                >
                  <span>U{uni.id}</span>
                  <span
                    className={`text-[10px] px-1.5 rounded border ${badge.classes}`}
                  >
                    {badge.label}
                  </span>
                </button>
              );
            })}

            <div className="flex items-center gap-0.5 pl-1 border-l border-steel/70 shrink-0">
              <button
                type="button"
                data-testid="monitor-prev-universe"
                aria-label="Previous Universe"
                disabled={selectedUniverseId <= 1}
                onClick={() =>
                  setSelectedUniverse(Math.max(1, selectedUniverseId - 1))
                }
                title="Previous Universe"
                className="h-6 w-6 inline-flex items-center justify-center rounded text-mist hover:bg-slate-dark disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="monitor-next-universe"
                aria-label="Next Universe"
                disabled={selectedUniverseId >= 256}
                onClick={() =>
                  setSelectedUniverse(Math.min(256, selectedUniverseId + 1))
                }
                title="Next Universe (preview or auto-create on park)"
                className="h-6 w-6 inline-flex items-center justify-center rounded text-mist hover:bg-slate-dark disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Display Format Switcher */}
          <HelpTooltip text="Switch DMX cell display between Decimal (0–255), Hexadecimal (00–FF), and Percentage (0–100%).">
            <div className="h-8 inline-flex items-center gap-0.5 bg-ink px-1 rounded-md border border-steel">
              {(["DEC", "HEX", "PCT"] as DisplayFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  aria-pressed={displayFormat === fmt}
                  onClick={() => setDisplayFormat(fmt)}
                  className={`h-6 inline-flex items-center justify-center px-2.5 rounded font-mono text-xs transition-colors ${
                    displayFormat === fmt
                      ? "bg-ember text-frost font-semibold"
                      : "text-fog hover:text-mist"
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </HelpTooltip>

          {/* Clear Parked (scoped to selected universe) */}
          <button
            type="button"
            disabled={universeParkedCount === 0 && totalParkedCount === 0}
            onClick={() => {
              if (universeParkedCount > 0) {
                for (const key of parkedInUniverseKeys) {
                  const chNum = Number.parseInt(key.split(":")[1] ?? "", 10);
                  if (Number.isFinite(chNum) && chNum >= 1 && chNum <= 512) {
                    void setChannelPark(selectedUniverseId, chNum, null);
                  }
                }
              } else {
                void clearAllParked();
              }
            }}
            className={`h-8 inline-flex items-center justify-center gap-1.5 px-3 rounded-md font-mono text-xs border transition-colors ${
              universeParkedCount > 0 || totalParkedCount > 0
                ? "bg-signal/20 border-signal text-frost hover:bg-signal/35 cursor-pointer"
                : "bg-ink border-steel text-fog opacity-50 cursor-not-allowed"
            }`}
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>
              Clear Parked
              {universeParkedCount > 0
                ? ` (U${selectedUniverseId}: ${universeParkedCount})`
                : totalParkedCount > 0
                  ? ` (${totalParkedCount})`
                  : ""}
            </span>
          </button>
        </div>
      </div>

      {histogramOpen && <JitterHistogram />}

      {/* Main Content: 32x16 Matrix + Channel Park Inspector */}
      <ScrollArea className="flex-1 min-h-0 pr-1">
      <div className="flex flex-col xl:flex-row gap-4 items-start">
        {/* 512-Channel 32x16 Grid */}
        <div className="w-full overflow-x-auto">
          <div className="grid grid-cols-8 sm:grid-cols-[repeat(16,minmax(0,1fr))] xl:grid-cols-[repeat(32,minmax(0,1fr))] gap-1 min-w-[640px]">
            {CHANNEL_INDICES.map((ch) => {
              const val = dmx[ch - 1] ?? 0;
              const isParked =
                parkedChannels[parkKey(selectedUniverseId, ch)] !== undefined;
              const isSelected = selectedChannel === ch;
              const owner = channelOwnership.get(ch);
              const ownerTooltip = owner
                ? `U${selectedUniverseId}.${String(ch).padStart(3, "0")} — ${owner.fixtureName}: ${owner.channelName}`
                : undefined;

              return (
                <DmxCell
                  key={ch}
                  ch={ch}
                  val={val}
                  isParked={isParked}
                  isSelected={isSelected}
                  displayFormat={displayFormat}
                  ownerTooltip={ownerTooltip}
                  isPatched={Boolean(owner)}
                  onSelect={selectChannel}
                  onContextMenu={handleCellContextMenu}
                />
              );
            })}
          </div>
        </div>

        {/* Channel Park Inspector (auto-hidden when no channel is selected so 512-ch grid spans full width) */}
        {selectedChannel !== null && (
          <aside
            data-testid="park-inspector"
            className="w-full xl:w-72 shrink-0 bg-ink border border-steel rounded-panel p-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-sans text-sm font-semibold text-mist">
                {`U${selectedUniverseId}.${String(selectedChannel).padStart(3, "0")}`}
              </h3>
              <button
                type="button"
                aria-label="Close channel inspector selection"
                onClick={() => selectChannel(null)}
                className="h-7 w-7 inline-flex items-center justify-center rounded text-fog hover:text-mist hover:bg-pitch"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

          {selectedChannel !== null && (
            <div className="flex flex-col gap-3 mt-3">
              {selectedOwner &&
                (patch.some((f) => f.id === selectedOwner.fixtureId) ? (
                  <button
                    type="button"
                    data-testid="dmx-channel-owner-badge"
                    onClick={() => {
                      selectFixtureInstance(selectedOwner.fixtureId);
                      setActiveTab("patch");
                    }}
                    title="Click to inspect this fixture in Patch"
                    className="w-full text-left bg-pitch border border-cobalt/60 hover:border-ember rounded-md px-3 py-1.5 font-mono text-[11px] transition-colors"
                  >
                    <div className="text-[10px] uppercase text-fog">
                      PATCHED FIXTURE →
                    </div>
                    <div className="text-frost font-medium truncate">
                      {selectedOwner.fixtureName}
                    </div>
                    <div className="text-mist text-[10px] truncate">
                      {selectedOwner.channelName}
                    </div>
                  </button>
                ) : (
                  <div
                    data-testid="dmx-channel-owner-badge"
                    className="bg-pitch border border-cobalt/60 rounded-md px-3 py-1.5 font-mono text-[11px]"
                  >
                    <div className="text-[10px] uppercase text-fog">
                      PATCHED FIXTURE
                    </div>
                    <div className="text-frost font-medium truncate">
                      {selectedOwner.fixtureName}
                    </div>
                    <div className="text-mist text-[10px] truncate">
                      {selectedOwner.channelName}
                    </div>
                  </div>
                ))}
              <div className="flex items-center justify-between bg-pitch border border-steel rounded-md px-3 py-2">
                <div>
                  <div className="font-mono text-[10px] uppercase text-fog">
                    OUTPUT VALUE
                  </div>
                  <div className="font-mono text-lg font-semibold text-mist">
                    {selectedValue}{" "}
                    <span className="text-xs text-fog">
                      (0x{selectedValue.toString(16).toUpperCase().padStart(2, "0")})
                    </span>
                  </div>
                </div>
                <span
                  className={`font-mono text-[10px] px-2 py-0.5 rounded border ${
                    selectedParkedValue !== undefined
                      ? "bg-signal/25 border-signal text-frost"
                      : "bg-slate border-steel text-fog"
                  }`}
                >
                  {selectedParkedValue !== undefined ? "PARKED" : "LIVE"}
                </span>
              </div>

              <div>
                <div className="font-mono text-[10px] text-fog mb-1">
                  PARK OVERRIDE (0–255)
                </div>
                <NumericSlider
                  ariaLabel="Park Channel Value"
                  value={selectedParkedValue ?? parkDraftValue}
                  defaultValue={0}
                  min={0}
                  max={255}
                  step={1}
                  precision={0}
                  onChange={(val) => {
                    const rounded = Math.round(val);
                    setParkDraftValue(rounded);
                    void setChannelPark(
                      selectedUniverseId,
                      selectedChannel,
                      rounded,
                    );
                  }}
                  onReset={() => {
                    setParkDraftValue(0);
                    if (selectedParkedValue !== undefined) {
                      void setChannelPark(
                        selectedUniverseId,
                        selectedChannel,
                        null,
                      );
                    }
                  }}
                  resetTitle="Unpark channel"
                  sliderClassName="accent-signal cursor-pointer"
                />
              </div>

              <div className="grid grid-cols-5 gap-1.5">
                {QUICK_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setParkDraftValue(preset);
                      void setChannelPark(
                        selectedUniverseId,
                        selectedChannel,
                        preset,
                      );
                    }}
                    className={`h-7 inline-flex items-center justify-center rounded font-mono text-xs border transition-colors ${
                      selectedParkedValue === preset
                        ? "bg-signal border-frost text-frost font-semibold"
                        : "bg-pitch border-steel text-mist hover:border-ember"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                {selectedParkedValue === undefined ? (
                  <button
                    type="button"
                    onClick={() => {
                      void setChannelPark(
                        selectedUniverseId,
                        selectedChannel,
                        Math.round(parkDraftValue),
                      );
                    }}
                    className="flex-1 h-8 flex items-center justify-center gap-1.5 rounded-md bg-ember hover:bg-burnt text-frost font-mono text-xs font-medium transition-colors"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Park</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      void setChannelPark(
                        selectedUniverseId,
                        selectedChannel,
                        null,
                      );
                    }}
                    className="flex-1 h-8 flex items-center justify-center gap-1.5 rounded-md border bg-pitch border-steel text-mist hover:border-fog font-mono text-xs transition-colors"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Unpark</span>
                  </button>
                )}
              </div>
            </div>
          )}
          </aside>
        )}
      </div>
      </ScrollArea>

      {cellCtxMenu && (() => {
        const ch = cellCtxMenu.ch;
        const val = dmx[ch - 1] ?? 0;
        const isParked =
          parkedChannels[parkKey(selectedUniverseId, ch)] !== undefined;
        const owner = channelOwnership.get(ch);
        const ownerInPatch = Boolean(
          owner && patch.some((f) => f.id === owner.fixtureId),
        );
        return (
          <ContextMenu
            x={cellCtxMenu.x}
            y={cellCtxMenu.y}
            testId={`dmx-cell-context-menu-${ch}`}
            onClose={() => setCellCtxMenu(null)}
          >
            <ContextMenuItem
              testId="dmx-ctx-park-current"
              icon={<Lock className="w-3.5 h-3.5 text-ember" />}
              onClick={() => {
                void setChannelPark(selectedUniverseId, ch, val);
                setCellCtxMenu(null);
              }}
            >
              Park U{selectedUniverseId}.{String(ch).padStart(3, "0")} at {val}
            </ContextMenuItem>
            <ContextMenuItem
              testId="dmx-ctx-park-255"
              icon={<Lock className="w-3.5 h-3.5" />}
              onClick={() => {
                void setChannelPark(selectedUniverseId, ch, 255);
                setCellCtxMenu(null);
              }}
            >
              Park at Full (255)
            </ContextMenuItem>
            <ContextMenuItem
              testId="dmx-ctx-park-0"
              icon={<Lock className="w-3.5 h-3.5" />}
              onClick={() => {
                void setChannelPark(selectedUniverseId, ch, 0);
                setCellCtxMenu(null);
              }}
            >
              Park at Zero (0)
            </ContextMenuItem>
            <ContextMenuItem
              testId="dmx-ctx-unpark"
              icon={<Unlock className="w-3.5 h-3.5" />}
              disabled={!isParked}
              onClick={() => {
                void setChannelPark(selectedUniverseId, ch, null);
                setCellCtxMenu(null);
              }}
            >
              Unpark Channel
            </ContextMenuItem>
            {owner && ownerInPatch && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  testId="dmx-ctx-inspect-fixture"
                  onClick={() => {
                    selectFixtureInstance(owner.fixtureId);
                    setActiveTab("patch");
                    setCellCtxMenu(null);
                  }}
                >
                  Inspect "{owner.fixtureName}" in Patch
                </ContextMenuItem>
              </>
            )}
          </ContextMenu>
        );
      })()}
    </section>
  );
}
