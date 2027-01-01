import { useEffect, useState } from "react";
import {
  clampPriority,
  DEFAULT_SCENE_PRIORITY,
  formatRawDmxChannels,
  type LiveFaderDef,
  type LiveFaderSource,
  OVERRIDE_PRIORITY_THRESHOLD,
  parseRawDmxChannelsInput,
  type RawDmxMergeMode,
} from "../../lib/liveControlLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { Modal } from "../ui";

interface LiveFaderModalProps {
  open: boolean;
  editingFader: LiveFaderDef | null;
  onClose: () => void;
  onSaved?: (fader: LiveFaderDef) => void;
}

export function LiveFaderModal({
  open,
  editingFader,
  onClose,
  onSaved,
}: LiveFaderModalProps) {
  const showState = useTaktStore((s) => s.showState);
  const upsertLiveFader = useTaktStore((s) => s.upsertLiveFader);

  const [name, setName] = useState("");
  const [kind, setKind] = useState<LiveFaderSource["kind"]>("raw_dmx");
  const [channelsText, setChannelsText] = useState("U1:CH1");
  const [mergeMode, setMergeMode] = useState<RawDmxMergeMode>("htp");
  const [sceneId, setSceneId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [priority, setPriority] = useState(DEFAULT_SCENE_PRIORITY);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingFader) {
      setName(editingFader.name);
      setKind(editingFader.source.kind);
      setPriority(clampPriority(editingFader.priority));
      if (editingFader.source.kind === "raw_dmx") {
        setChannelsText(formatRawDmxChannels(editingFader.source.channels));
        setMergeMode(editingFader.source.merge_mode);
        setSceneId(showState.scenes[0]?.id ?? "");
        setGroupId(showState.groups[0]?.id ?? "");
      } else if (editingFader.source.kind === "scene_intensity") {
        setSceneId(editingFader.source.scene_id);
        setChannelsText("U1:CH1");
        setMergeMode("htp");
        setGroupId(showState.groups[0]?.id ?? "");
      } else {
        setGroupId(editingFader.source.group_id);
        setChannelsText("U1:CH1");
        setMergeMode("htp");
        setSceneId(showState.scenes[0]?.id ?? "");
      }
    } else {
      setName("");
      setKind("raw_dmx");
      setChannelsText("U1:CH1");
      setMergeMode("htp");
      setSceneId(showState.scenes[0]?.id ?? "");
      setGroupId(showState.groups[0]?.id ?? "");
      setPriority(DEFAULT_SCENE_PRIORITY);
    }
  }, [editingFader, open, showState.groups, showState.scenes]);

  const selectedScene = showState.scenes.find((s) => s.id === sceneId) ?? null;
  const inheritedPriority = selectedScene
    ? clampPriority(selectedScene.priority)
    : DEFAULT_SCENE_PRIORITY;

  const handleSave = async () => {
    let source: LiveFaderSource;
    let fallbackName = "Live Fader";
    if (kind === "raw_dmx") {
      const channels = parseRawDmxChannelsInput(channelsText);
      if (channels.length === 0) {
        setError("Enter at least one valid DMX channel (e.g. U1:CH5, U1:CH12).");
        return;
      }
      source = { kind: "raw_dmx", channels, merge_mode: mergeMode };
      fallbackName = formatRawDmxChannels(channels);
    } else if (kind === "scene_intensity") {
      if (!sceneId) {
        setError("Select a scene to control with this fader.");
        return;
      }
      source = { kind: "scene_intensity", scene_id: sceneId };
      fallbackName = selectedScene?.name ?? "Scene Fader";
    } else {
      if (!groupId) {
        setError("Select a fixture group for this dimmer fader.");
        return;
      }
      source = { kind: "group_dimmer", group_id: groupId };
      fallbackName =
        showState.groups.find((g) => g.id === groupId)?.name ?? "Group Dimmer";
    }

    const existing = showState.live_faders ?? [];
    const id = editingFader?.id ?? `fdr_${Date.now()}_${existing.length + 1}`;
    const finalPriority =
      kind === "scene_intensity" ? inheritedPriority : clampPriority(priority);
    const savedFader: LiveFaderDef = {
      id,
      name: name.trim() || fallbackName,
      source,
      priority: finalPriority,
      color: editingFader?.color ?? null,
    };
    await upsertLiveFader(savedFader);
    onSaved?.(savedFader);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingFader ? "Edit Live Fader" : "Add Live Fader"}
      maxWidthClassName="max-w-md"
      testId="live-fader-modal"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded border border-steel bg-ink text-mist hover:text-frost font-mono text-xs"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="live-fader-modal-save"
            onClick={() => void handleSave()}
            className="h-8 px-4 rounded border border-ember bg-ember text-frost hover:bg-burnt font-mono text-xs font-semibold"
          >
            {editingFader ? "Save Fader" : "Add Fader"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 font-mono text-xs">
        {error && (
          <div className="rounded border border-signal bg-signal/15 px-2.5 py-1.5 text-frost">
            {error}
          </div>
        )}

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase text-fog">Fader Source</span>
          <div className="h-8 inline-flex items-center gap-0.5 rounded border border-steel bg-ink px-0.5">
            {(
              [
                ["raw_dmx", "Raw DMX"],
                ["scene_intensity", "Scene"],
                ["group_dimmer", "Group Dimmer"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                data-testid={`live-fader-kind-${k}`}
                aria-pressed={kind === k}
                onClick={() => {
                  setKind(k);
                  setError(null);
                }}
                className={`flex-1 h-6 inline-flex items-center justify-center rounded text-[11px] transition-colors ${
                  kind === k
                    ? "bg-ember text-frost font-semibold"
                    : "text-fog hover:text-mist"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] uppercase text-fog">Name</span>
          <input
            aria-label="Live Fader Name"
            data-testid="live-fader-name-input"
            type="text"
            placeholder={
              kind === "raw_dmx"
                ? "e.g. Mirrorball Motor"
                : kind === "scene_intensity"
                  ? "e.g. Front Wash Intensity"
                  : "e.g. Stage Wash Submaster"
            }
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-8 bg-pitch border border-steel rounded px-2.5 text-xs font-sans text-frost"
          />
        </label>

        {kind === "raw_dmx" && (
          <>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase text-fog">
                DMX Channels
              </span>
              <input
                aria-label="Raw DMX Channels"
                data-testid="live-fader-channels-input"
                type="text"
                placeholder="U1:CH5, U1:CH12"
                value={channelsText}
                onChange={(e) => setChannelsText(e.target.value)}
                className="h-8 bg-pitch border border-steel rounded px-2.5 text-xs text-frost"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase text-fog">Merge Mode</span>
              <select
                aria-label="Raw DMX Merge Mode"
                data-testid="live-fader-merge-select"
                value={mergeMode}
                onChange={(e) =>
                  setMergeMode(e.target.value === "ltp" ? "ltp" : "htp")
                }
                className="h-8 bg-pitch border border-steel rounded px-2 text-xs text-frost"
              >
                <option value="htp">HTP (Highest Takes Precedence)</option>
                <option value="ltp">LTP (Latest Takes Precedence)</option>
              </select>
            </label>
          </>
        )}

        {kind === "scene_intensity" && (
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase text-fog">Target Scene</span>
            <select
              aria-label="Scene Fader Target"
              data-testid="live-fader-scene-select"
              value={sceneId}
              onChange={(e) => setSceneId(e.target.value)}
              className="h-8 bg-pitch border border-steel rounded px-2 text-xs text-frost"
            >
              {showState.scenes.length === 0 ? (
                <option value="">No scenes in show</option>
              ) : (
                showState.scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name} ({sc.bank || "Bank 1"})
                  </option>
                ))
              )}
            </select>
          </label>
        )}

        {kind === "group_dimmer" && (
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase text-fog">Target Group</span>
            <select
              aria-label="Group Dimmer Target"
              data-testid="live-fader-group-select"
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              className="h-8 bg-pitch border border-steel rounded px-2 text-xs text-frost"
            >
              {showState.groups.length === 0 ? (
                <option value="">No groups defined</option>
              ) : (
                showState.groups.map((grp) => (
                  <option key={grp.id} value={grp.id}>
                    {grp.name}
                  </option>
                ))
              )}
            </select>
          </label>
        )}

        {kind === "scene_intensity" ? (
          <div className="flex items-center justify-between rounded border border-steel/70 bg-pitch px-2.5 h-8">
            <span className="text-[10px] uppercase text-fog">
              Priority (Inherited)
            </span>
            <span
              className={
                inheritedPriority >= OVERRIDE_PRIORITY_THRESHOLD
                  ? "text-ember font-semibold"
                  : "text-frost"
              }
            >
              {inheritedPriority}
              {inheritedPriority >= OVERRIDE_PRIORITY_THRESHOLD
                ? " · Pass 2 Override"
                : ""}
            </span>
          </div>
        ) : (
          <label className="flex flex-col gap-1">
            <span className="text-[10px] uppercase text-fog flex items-center justify-between">
              <span>Priority (0–10)</span>
              {priority >= OVERRIDE_PRIORITY_THRESHOLD && (
                <span className="text-ember font-semibold">
                  PASS 2 OVERRIDE
                </span>
              )}
            </span>
            <input
              aria-label="Live Fader Priority"
              data-testid="live-fader-priority-input"
              type="number"
              min={0}
              max={10}
              step={1}
              value={priority}
              onChange={(e) =>
                setPriority(clampPriority(Number(e.target.value)))
              }
              className="h-8 bg-pitch border border-steel rounded px-2.5 text-xs text-frost"
            />
          </label>
        )}
      </div>
    </Modal>
  );
}
