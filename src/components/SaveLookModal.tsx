import { Camera, Layers, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FxBlockDef, FxElementDef, SceneStackEntryDef } from "../lib/mixerLogic";
import { useModalA11y } from "../lib/useModalA11y";
import { useTaktStore } from "../store/useTaktStore";
import { Switch } from "./Switch";

interface SaveLookModalProps {
  open: boolean;
  onClose: () => void;
}

export function SaveLookModal({ open, onClose }: SaveLookModalProps) {
  const showState = useTaktStore((s) => s.showState);
  const sceneBanks = useTaktStore((s) => s.sceneBanks);
  const activeScenes = useTaktStore((s) => s.activeScenes);
  const quickColorOverrideHex = useTaktStore((s) => s.quickColorOverrideHex);
  const groupDimmerOverrides = useTaktStore((s) => s.groupDimmerOverrides);
  const livePositionOverrides = useTaktStore((s) => s.livePositionOverrides);
  const liveBeamOverrides = useTaktStore((s) => s.liveBeamOverrides);
  const liveLayers = useTaktStore((s) => s.liveLayers);
  const upsertFxBlock = useTaktStore((s) => s.upsertFxBlock);
  const upsertScene = useTaktStore((s) => s.upsertScene);
  const triggerScene = useTaktStore((s) => s.triggerScene);
  const releaseScene = useTaktStore((s) => s.releaseScene);
  const setQuickColorOverride = useTaktStore((s) => s.setQuickColorOverride);
  const setGroupDimmerOverride = useTaktStore((s) => s.setGroupDimmerOverride);
  const clearLivePositionOverride = useTaktStore((s) => s.clearLivePositionOverride);
  const clearLiveBeamOverride = useTaktStore((s) => s.clearLiveBeamOverride);
  const setLiveLayers = useTaktStore((s) => s.setLiveLayers);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(open, onClose);

  const runningScenes = useMemo(
    () =>
      activeScenes
        .filter((inst) => inst.release_t_sec === null)
        .map((inst) => showState.scenes.find((s) => s.id === inst.scene_id))
        .filter((s): s is NonNullable<typeof s> => Boolean(s && !s.timeline_ref)),
    [activeScenes, showState.scenes],
  );

  // Detect any currently active Scene Stack so operator can choose "Update Active Stack"
  const activeStackScene = useMemo(() => {
    for (const sc of runningScenes) {
      const blk = sc.block_refs[0]
        ? showState.fx_library.find((b) => b.id === sc.block_refs[0])
        : null;
      if (blk?.elements.some((el) => el.kind === "scene_stack")) {
        return sc;
      }
    }
    return null;
  }, [runningScenes, showState.fx_library]);

  // Auto-flatten active Scene Stacks into leaf entries so captured stacks stay flat
  const flattenedSceneIds = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const pushLeaf = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      out.push(id);
    };
    for (const sc of runningScenes) {
      const blk = sc.block_refs[0]
        ? showState.fx_library.find((b) => b.id === sc.block_refs[0])
        : null;
      const stackEl = blk?.elements.find(
        (el): el is Extract<FxElementDef, { kind: "scene_stack" }> =>
          el.kind === "scene_stack",
      );
      if (stackEl) {
        for (const e of stackEl.entries) {
          if (!e.muted) pushLeaf(e.scene_id);
        }
      } else {
        pushLeaf(sc.id);
      }
    }
    return out;
  }, [runningScenes, showState.fx_library]);

  const activeGroupOverrideIds = useMemo(
    () =>
      Object.entries(groupDimmerOverrides)
        .filter(([, v]) => Number.isFinite(v) && v < 0.999)
        .map(([id]) => id),
    [groupDimmerOverrides],
  );
  const activePosOverrideIds = useMemo(
    () => Object.keys(livePositionOverrides),
    [livePositionOverrides],
  );
  const activeBeamOverrideIds = useMemo(
    () => Object.keys(liveBeamOverrides),
    [liveBeamOverrides],
  );
  const enabledLiveLayers = useMemo(
    () => liveLayers.filter((l) => l.enabled),
    [liveLayers],
  );

  const [mode, setMode] = useState<"create" | "update">("create");
  const [stackName, setStackName] = useState(
    () => `Live Look ${showState.scenes.length + 1}`,
  );
  const [targetBank, setTargetBank] = useState(
    () => sceneBanks[0] ?? "Bank 1",
  );
  const [saveAndSwitch, setSaveAndSwitch] = useState(true);
  const [excludedScenes, setExcludedScenes] = useState<Record<string, boolean>>({});
  const [includeQuickColor, setIncludeQuickColor] = useState(true);
  const [includeGroupDimmers, setIncludeGroupDimmers] = useState(true);
  const [includePosBeam, setIncludePosBeam] = useState(true);
  const [includeLiveLayers, setIncludeLiveLayers] = useState(true);

  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setMode("create");
      setStackName(`Live Look ${showState.scenes.length + 1}`);
      setTargetBank(sceneBanks[0] ?? "Bank 1");
      setSaveAndSwitch(true);
      setExcludedScenes({});
      setIncludeQuickColor(true);
      setIncludeGroupDimmers(true);
      setIncludePosBeam(true);
      setIncludeLiveLayers(true);
    }
    prevOpenRef.current = open;
  }, [open, sceneBanks, showState.scenes.length]);

  if (!open) return null;

  const selectedSceneIds = flattenedSceneIds.filter((id) => !excludedScenes[id]);

  const handleConfirm = async () => {
    const entries: SceneStackEntryDef[] = selectedSceneIds.map((id) => ({
      scene_id: id,
      muted: false,
      weight: 1,
    }));

    const inlineOverrides: FxElementDef[] = [];
    if (includeQuickColor && quickColorOverrideHex) {
      inlineOverrides.push({
        kind: "static_trait",
        trait: "color",
        op: "ltp",
        palette_ref: null,
        value_start: 0,
        value_end: 1,
        hex_start: quickColorOverrideHex,
        hex_end: quickColorOverrideHex,
        order: null,
      });
    }
    if (includeGroupDimmers) {
      for (const gid of activeGroupOverrideIds) {
        const val = groupDimmerOverrides[gid];
        inlineOverrides.push({
          kind: "static_trait",
          trait: "dimmer",
          op: "scale",
          target_group: gid,
          palette_ref: null,
          value_start: val,
          value_end: val,
          order: null,
        });
      }
    }
    if (includePosBeam) {
      for (const target of activePosOverrideIds) {
        const ov = livePositionOverrides[target];
        if (!ov) continue;
        inlineOverrides.push({
          kind: "static_trait",
          trait: "position",
          op: "ltp",
          target_group: target,
          palette_ref: null,
          value_start: ov.pan,
          value_end: ov.tilt,
          order: null,
        });
      }
      for (const target of activeBeamOverrideIds) {
        const bv = liveBeamOverrides[target];
        if (!bv) continue;
        if (bv.zoom != null) {
          inlineOverrides.push({
            kind: "static_trait",
            trait: "zoom",
            op: "ltp",
            target_group: target,
            palette_ref: null,
            value_start: bv.zoom,
            value_end: bv.zoom,
            order: null,
          });
        }
        if (bv.focus != null) {
          inlineOverrides.push({
            kind: "static_trait",
            trait: "focus",
            op: "ltp",
            target_group: target,
            palette_ref: null,
            value_start: bv.focus,
            value_end: bv.focus,
            order: null,
          });
        }
      }
    }
    if (includeLiveLayers) {
      for (const layer of enabledLiveLayers) {
        if (layer.trait_spec.trait_kind === "dimmer") {
          inlineOverrides.push({
            kind: "static_trait",
            trait: "dimmer",
            op: "htp",
            target_group: layer.target || null,
            palette_ref: null,
            value_start: layer.trait_spec.value_start,
            value_end: layer.trait_spec.value_end,
            order: null,
          });
        } else if (layer.trait_spec.trait_kind === "color") {
          inlineOverrides.push({
            kind: "static_trait",
            trait: "color",
            op: "ltp",
            target_group: layer.target || null,
            palette_ref: null,
            value_start: 0,
            value_end: 1,
            hex_start: layer.trait_spec.hex_start,
            hex_end: layer.trait_spec.hex_end,
            order: null,
          });
        }
      }
    }

    const stackElement: FxElementDef = {
      kind: "scene_stack",
      entries,
      ...(inlineOverrides.length > 0 ? { inline_overrides: inlineOverrides } : {}),
    };

    let savedSceneId: string;
    if (mode === "update" && activeStackScene) {
      const blkId = activeStackScene.block_refs[0] ?? `blk_stack_${activeStackScene.id}`;
      const existingBlk = showState.fx_library.find((b) => b.id === blkId);
      const updatedBlk: FxBlockDef = {
        id: blkId,
        name: existingBlk?.name ?? `${activeStackScene.name} Stack`,
        target_group: existingBlk?.target_group ?? null,
        duration_beats: existingBlk?.duration_beats ?? 4,
        duration_sec: existingBlk?.duration_sec ?? null,
        loop_block: true,
        elements: [stackElement],
      };
      await upsertFxBlock(updatedBlk);
      savedSceneId = activeStackScene.id;
    } else {
      let seq = showState.scenes.length + 1;
      while (showState.scenes.some((s) => s.id === `sc_stack_${seq}`)) {
        seq += 1;
      }
      savedSceneId = `sc_stack_${seq}`;
      const blkId = `blk_stack_${seq}`;
      const cleanName = stackName.trim() || `Live Look ${seq}`;
      await upsertFxBlock({
        id: blkId,
        name: `${cleanName} Stack`,
        target_group: null,
        duration_beats: 4,
        duration_sec: null,
        loop_block: true,
        elements: [stackElement],
      });
      await upsertScene({
        id: savedSceneId,
        name: cleanName,
        bank: targetBank || "Bank 1",
        target_group: null,
        priority: 1,
        duration_value: 4,
        duration_unit: "beats",
        fade_in_sec: 0,
        fade_out_sec: 0,
        block_refs: [blkId],
      });
    }

    if (saveAndSwitch) {
      await triggerScene(savedSceneId);
      for (const sc of runningScenes) {
        if (sc.id !== savedSceneId) {
          await releaseScene(sc.id);
        }
      }
      if (includeQuickColor && quickColorOverrideHex) {
        await setQuickColorOverride(null);
      }
      if (includeGroupDimmers) {
        for (const gid of activeGroupOverrideIds) {
          await setGroupDimmerOverride(gid, 1);
        }
      }
      if (includePosBeam) {
        for (const t of activePosOverrideIds) {
          await clearLivePositionOverride(t);
        }
        for (const t of activeBeamOverrideIds) {
          await clearLiveBeamOverride(t);
        }
      }
      if (includeLiveLayers && enabledLiveLayers.length > 0) {
        await setLiveLayers([]);
      }
    }

    useTaktStore.setState({
      patchToast:
        mode === "update" && activeStackScene
          ? `Updated Scene Stack "${activeStackScene.name}"`
          : `Saved Scene Stack "${stackName.trim() || savedSceneId}"`,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-void/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Save Look as Scene Stack"
        data-testid="save-look-modal"
        className="w-full max-w-md bg-slate-dark border border-steel rounded-panel shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-2.5 bg-slate border-b border-steel">
          <div className="flex items-center gap-2 font-mono text-xs font-semibold text-frost">
            <Camera className="w-4 h-4 text-ember" />
            <span>Save Look as Scene Stack</span>
          </div>
          <button
            type="button"
            aria-label="Close Save Look modal"
            onClick={onClose}
            className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-frost"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3 max-h-[70vh] overflow-y-auto font-mono text-[11px]">
          {activeStackScene && (
            <div className="inline-flex h-8 items-center gap-0.5 px-0.5 rounded border border-steel bg-ink">
              <button
                type="button"
                data-testid="save-look-mode-create"
                onClick={() => setMode("create")}
                className={`flex-1 h-6 rounded text-[10px] ${
                  mode === "create"
                    ? "bg-ember/25 text-frost font-semibold"
                    : "text-fog hover:text-mist"
                }`}
              >
                Create New Stack
              </button>
              <button
                type="button"
                data-testid="save-look-mode-update"
                onClick={() => setMode("update")}
                className={`flex-1 h-6 rounded text-[10px] ${
                  mode === "update"
                    ? "bg-ember/25 text-frost font-semibold"
                    : "text-fog hover:text-mist"
                }`}
              >
                Update "{activeStackScene.name}"
              </button>
            </div>
          )}

          {mode === "create" && (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-fog">Stack Name</span>
                <input
                  type="text"
                  aria-label="Scene Stack Name"
                  data-testid="save-look-name-input"
                  value={stackName}
                  onChange={(e) => setStackName(e.target.value)}
                  className="h-8 px-2 rounded bg-ink border border-steel text-xs text-frost"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-fog">Target Bank</span>
                <select
                  aria-label="Scene Stack Bank"
                  data-testid="save-look-bank-select"
                  value={targetBank}
                  onChange={(e) => setTargetBank(e.target.value)}
                  className="h-8 px-2 rounded bg-ink border border-steel text-xs text-frost"
                >
                  {(sceneBanks.length > 0 ? sceneBanks : ["Bank 1"]).map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <div className="text-[10px] text-fog uppercase flex items-center gap-1.5">
              <Layers className="w-3 h-3 text-ember" />
              <span>Active Scenes ({selectedSceneIds.length})</span>
            </div>
            {flattenedSceneIds.length === 0 ? (
              <div className="text-[10px] text-fog bg-pitch border border-steel/60 rounded px-2.5 py-2">
                No active scenes running.
              </div>
            ) : (
              <div className="flex flex-col gap-1 bg-pitch border border-steel/60 rounded p-2">
                {flattenedSceneIds.map((id) => {
                  const sc = showState.scenes.find((s) => s.id === id);
                  const checked = !excludedScenes[id];
                  return (
                    <div
                      key={id}
                      className="flex items-center justify-between gap-2 text-xs text-frost"
                    >
                      <span className="truncate">{sc?.name ?? id}</span>
                      <Switch
                        testId={`save-look-scene-${id}`}
                        ariaLabel={`Include scene ${sc?.name ?? id}`}
                        checked={checked}
                        onChange={(on) =>
                          setExcludedScenes((prev) => ({ ...prev, [id]: !on }))
                        }
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {(quickColorOverrideHex ||
            activeGroupOverrideIds.length > 0 ||
            activePosOverrideIds.length > 0 ||
            activeBeamOverrideIds.length > 0 ||
            enabledLiveLayers.length > 0) && (
            <div className="flex flex-col gap-1.5">
              <div className="text-[10px] text-fog uppercase">
                Live Inline Overrides
              </div>
              <div className="flex flex-col gap-1.5 bg-pitch border border-steel/60 rounded p-2 text-xs text-frost">
                {quickColorOverrideHex && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <span
                        className="w-3 h-3 rounded border border-steel"
                        style={{ backgroundColor: quickColorOverrideHex }}
                      />
                      Quick Color ({quickColorOverrideHex})
                    </span>
                    <Switch
                      testId="save-look-override-color"
                      ariaLabel="Include Quick Color Override"
                      checked={includeQuickColor}
                      onChange={setIncludeQuickColor}
                    />
                  </div>
                )}
                {activeGroupOverrideIds.length > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      Group Dimmers ({activeGroupOverrideIds.length})
                    </span>
                    <Switch
                      testId="save-look-override-groups"
                      ariaLabel="Include Group Dimmer Overrides"
                      checked={includeGroupDimmers}
                      onChange={setIncludeGroupDimmers}
                    />
                  </div>
                )}
                {(activePosOverrideIds.length > 0 ||
                  activeBeamOverrideIds.length > 0) && (
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      Position / Beam (
                      {activePosOverrideIds.length +
                        activeBeamOverrideIds.length}
                      )
                    </span>
                    <Switch
                      testId="save-look-override-posbeam"
                      ariaLabel="Include Position and Beam Overrides"
                      checked={includePosBeam}
                      onChange={setIncludePosBeam}
                    />
                  </div>
                )}
                {enabledLiveLayers.length > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span>Live Layers ({enabledLiveLayers.length})</span>
                    <Switch
                      testId="save-look-override-layers"
                      ariaLabel="Include Live Layers"
                      checked={includeLiveLayers}
                      onChange={setIncludeLiveLayers}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-steel/60">
            <span className="text-mist text-xs">
              Save &amp; Switch (seamless handover)
            </span>
            <Switch
              testId="save-look-switch-toggle"
              ariaLabel="Save and Switch to Scene Stack"
              checked={saveAndSwitch}
              onChange={setSaveAndSwitch}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-2.5 bg-slate border-t border-steel">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded border border-steel bg-ink text-mist hover:text-frost font-mono text-xs inline-flex items-center justify-center"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="save-look-confirm-btn"
            disabled={
              selectedSceneIds.length === 0 &&
              !(includeQuickColor && quickColorOverrideHex) &&
              !(includeGroupDimmers && activeGroupOverrideIds.length > 0) &&
              !(
                includePosBeam &&
                (activePosOverrideIds.length > 0 ||
                  activeBeamOverrideIds.length > 0)
              ) &&
              !(includeLiveLayers && enabledLiveLayers.length > 0)
            }
            onClick={() => void handleConfirm()}
            className="h-8 px-3 rounded bg-ember hover:bg-burnt text-frost font-mono text-xs font-semibold inline-flex items-center justify-center disabled:opacity-40"
          >
            {mode === "update" && activeStackScene
              ? "Update Stack"
              : "Save Scene Stack"}
          </button>
        </div>
      </div>
    </div>
  );
}
