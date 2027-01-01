import {
  Copy,
  Keyboard,
  Radio,
  RotateCcw,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DurationUnit } from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import { NumericSlider } from "../NumericSlider";
import { NumberInput } from "../ui";
import type { SceneFxEditorApi } from "./useSceneFxEditor";

export function ScenePropertiesAndSettings({
  editor,
}: {
  editor: SceneFxEditorApi;
}) {
  const {
    showState,
    flashSceneIds,
    keyBindings,
    derivedMidiBindings,
    upsertFxBlock,
    upsertScene,
    deleteScene,
    duplicateScene,
    toggleSceneFlashMode,
    inspectorRailTab,
    selectedScene,
    selectedScenePrimaryBlock,
    allBanks,
  } = editor;

  const mappingOverlayMode = useTaktStore((s) => s.mappingOverlayMode);
  const selectedMappingTarget = useTaktStore((s) => s.selectedMappingTarget);
  const setMappingOverlayMode = useTaktStore((s) => s.setMappingOverlayMode);
  const setSelectedMappingTarget = useTaktStore(
    (s) => s.setSelectedMappingTarget,
  );
  const bindKeyToTarget = useTaktStore((s) => s.bindKeyToTarget);
  const midiLearnTarget = useTaktStore((s) => s.midiLearnTarget);
  const setMidiLearnTarget = useTaktStore((s) => s.setMidiLearnTarget);

  const [nameDraft, setNameDraft] = useState(selectedScene?.name ?? "");
  const nameCancelRef = useRef(false);
  const [fadeInDraft, setFadeInDraft] = useState(
    selectedScene?.fade_in_sec ?? 0,
  );
  const [fadeOutDraft, setFadeOutDraft] = useState(
    selectedScene?.fade_out_sec ?? 0,
  );

  useEffect(() => {
    setNameDraft(selectedScene?.name ?? "");
    setFadeInDraft(selectedScene?.fade_in_sec ?? 0);
    setFadeOutDraft(selectedScene?.fade_out_sec ?? 0);
  }, [
    selectedScene?.id,
    selectedScene?.name,
    selectedScene?.fade_in_sec,
    selectedScene?.fade_out_sec,
  ]);

  if (
    !selectedScene ||
    (inspectorRailTab !== "properties" && inspectorRailTab !== "settings")
  ) {
    return null;
  }

  const commitSceneName = () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setNameDraft(selectedScene.name);
      return;
    }
    if (trimmed !== selectedScene.name) {
      void upsertScene({
        ...selectedScene,
        name: trimmed,
      });
    }
  };

  const isKeyLearning =
    mappingOverlayMode === "key" && selectedMappingTarget === selectedScene.id;
  const isMidiLearning =
    midiLearnTarget?.type === "scene_trigger" &&
    midiLearnTarget.scene_id === selectedScene.id;
  const boundKey = keyBindings[selectedScene.id] ?? null;
  const boundMidi = derivedMidiBindings[selectedScene.id] ?? null;
  const fadePresetVal =
    selectedScene.fade_in_sec === selectedScene.fade_out_sec &&
    [0, 0.5, 1, 2].includes(selectedScene.fade_in_sec)
      ? String(selectedScene.fade_in_sec)
      : "custom";

  return (
    <div className="bg-pitch border border-steel rounded p-2.5 flex flex-col gap-2.5 font-mono text-[10px]">
      <label className="flex flex-col gap-0.5">
        <span className="text-fog">Scene Name</span>
        <input
          aria-label="Inspector Scene Name"
          type="text"
          value={nameDraft}
          onFocus={() => {
            nameCancelRef.current = false;
          }}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={() => {
            if (nameCancelRef.current) {
              nameCancelRef.current = false;
              setNameDraft(selectedScene.name);
              return;
            }
            commitSceneName();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              nameCancelRef.current = true;
              setNameDraft(selectedScene.name);
              e.currentTarget.blur();
            }
          }}
          className="h-7 bg-ink border border-steel rounded px-2 text-xs font-sans text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
        />
      </label>

      <div className="grid grid-cols-2 gap-1.5">
        <label className="flex flex-col gap-0.5">
          <span className="text-fog">Bank</span>
          <select
            aria-label="Inspector Scene Bank"
            value={selectedScene.bank ?? allBanks[0]}
            onChange={(e) =>
              void upsertScene({
                ...selectedScene,
                bank: e.target.value || allBanks[0],
              })
            }
            className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
          >
            {allBanks.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-0.5">
          <span className="text-fog">Fade Preset</span>
          <select
            aria-label="Inspector Fade Sec"
            value={fadePresetVal}
            onChange={(e) => {
              if (e.target.value === "custom") return;
              const sec = Number(e.target.value) || 0;
              void upsertScene({
                ...selectedScene,
                fade_in_sec: sec,
                fade_out_sec: sec,
              });
            }}
            className="h-7 bg-ink border border-steel rounded px-1.5 text-xs text-frost"
          >
            <option value="0">0s Snap</option>
            <option value="0.5">0.5s</option>
            <option value="1">1s</option>
            <option value="2">2s</option>
            {fadePresetVal === "custom" && (
              <option value="custom">Custom</option>
            )}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-0.5">
          <span className="text-fog">Fade In</span>
          <NumericSlider
            ariaLabel="Scene Fade In"
            value={fadeInDraft}
            defaultValue={0}
            min={0}
            max={10}
            step={0.1}
            precision={1}
            unit="s"
            onChange={(fade_in_sec) => setFadeInDraft(fade_in_sec)}
            onCommit={(fade_in_sec) => {
              setFadeInDraft(fade_in_sec);
              if (Math.abs(fade_in_sec - selectedScene.fade_in_sec) > 1e-6) {
                void upsertScene({ ...selectedScene, fade_in_sec });
              }
            }}
          />
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-fog">Fade Out</span>
          <NumericSlider
            ariaLabel="Scene Fade Out"
            value={fadeOutDraft}
            defaultValue={0}
            min={0}
            max={10}
            step={0.1}
            precision={1}
            unit="s"
            onChange={(fade_out_sec) => setFadeOutDraft(fade_out_sec)}
            onCommit={(fade_out_sec) => {
              setFadeOutDraft(fade_out_sec);
              if (Math.abs(fade_out_sec - selectedScene.fade_out_sec) > 1e-6) {
                void upsertScene({ ...selectedScene, fade_out_sec });
              }
            }}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5 items-end">
        <label className="flex flex-col gap-0.5">
          <span className="text-fog flex items-center justify-between gap-1">
            <span>Priority (0–10)</span>
            {(selectedScene.priority ?? 5) >= 8 && (
              <span className="text-[9px] font-semibold text-ember">
                OVERRIDE
              </span>
            )}
          </span>
          <NumberInput
            ariaLabel="Scene Priority"
            testId="inspector-scene-priority"
            size="sm"
            integer
            min={0}
            max={10}
            step={1}
            value={Math.max(0, Math.min(10, selectedScene.priority ?? 5))}
            onChange={(p) => {
              void upsertScene({ ...selectedScene, priority: p });
            }}
            className="text-xs"
          />
        </label>

        <button
          type="button"
          data-testid={`toggle-flash-${selectedScene.id}`}
          aria-pressed={Boolean(flashSceneIds[selectedScene.id])}
          onClick={() => toggleSceneFlashMode(selectedScene.id)}
          className={`h-7 px-2 rounded border text-xs font-semibold inline-flex items-center justify-center gap-1 ${
            flashSceneIds[selectedScene.id]
              ? "bg-ember/20 border-ember text-ember"
              : "bg-ink border-steel text-fog hover:text-mist"
          }`}
        >
          <Zap className="w-3 h-3" />
          <span>Flash Mode</span>
        </button>
      </div>

      {(() => {
        const curDurVal = selectedScene.duration_value ?? 4;
        const curDurUnit: DurationUnit =
          selectedScene.duration_unit ?? "beats";
        const applyDuration = (val?: number, unit?: DurationUnit) => {
          const latestScene =
            useTaktStore
              .getState()
              .showState.scenes.find((s) => s.id === selectedScene.id) ??
            selectedScene;
          const nextUnit: DurationUnit =
            unit ?? latestScene.duration_unit ?? "beats";
          const rawNextVal = val ?? latestScene.duration_value ?? 4;
          const nextVal =
            nextUnit === "beats"
              ? Math.max(1, Math.round(rawNextVal))
              : Math.max(0.1, rawNextVal);
          void upsertScene({
            ...latestScene,
            duration_value: nextVal,
            duration_unit: nextUnit,
          });
          const blkRefId = latestScene.block_refs[0];
          const latestBlock = blkRefId
            ? useTaktStore
                .getState()
                .showState.fx_library.find((b) => b.id === blkRefId)
            : selectedScenePrimaryBlock;
          if (latestBlock) {
            void upsertFxBlock({
              ...latestBlock,
              duration_beats:
                nextUnit === "beats" ? nextVal : latestBlock.duration_beats,
              duration_sec: nextUnit === "seconds" ? nextVal : null,
            });
          }
        };
        if (selectedScene.timeline_ref) {
          const linkedTl = showState.timelines.find(
            (t) => t.id === selectedScene.timeline_ref,
          );
          const dynLen = linkedTl
            ? linkedTl.tracks.reduce(
                (acc, tr) =>
                  Math.max(
                    acc,
                    ...tr.clips.map((c) => c.start_sec + c.duration_sec),
                  ),
                0,
              )
            : 0;
          return (
            <div className="flex flex-col gap-1">
              <span className="text-fog">Duration</span>
              <div
                data-testid="timeline-dynamic-duration-readout"
                className="h-7 inline-flex items-center bg-ink border border-steel/70 rounded px-2 text-xs text-mist"
                title="Timeline length is calculated dynamically from the end of its last clip"
              >
                Dynamic ({dynLen.toFixed(1)}s)
              </div>
            </div>
          );
        }
        return (
          <div className="flex flex-col gap-1">
            <span className="text-fog">Duration</span>
            <div className="flex items-center gap-1">
              <NumberInput
                ariaLabel="Scene Duration Value"
                testId="scene-duration-input"
                size="sm"
                integer={curDurUnit === "beats"}
                min={curDurUnit === "beats" ? 1 : 0.1}
                step={curDurUnit === "beats" ? 1 : 0.1}
                value={
                  curDurUnit === "beats"
                    ? Math.max(1, Math.round(curDurVal))
                    : curDurVal
                }
                onChange={(parsed) => {
                  if (parsed > 0) {
                    applyDuration(parsed, undefined);
                  }
                }}
                className="w-16 px-1.5 text-xs"
              />
              <button
                type="button"
                data-testid="scene-duration-unit-beats"
                aria-pressed={curDurUnit === "beats"}
                onClick={() => applyDuration(undefined, "beats")}
                className={`h-7 inline-flex items-center justify-center px-2 rounded border text-[10px] font-semibold ${
                  curDurUnit === "beats"
                    ? "bg-cobalt text-frost border-cobalt"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                Beats
              </button>
              <button
                type="button"
                data-testid="scene-duration-unit-seconds"
                aria-pressed={curDurUnit === "seconds"}
                onClick={() => applyDuration(undefined, "seconds")}
                className={`h-7 inline-flex items-center justify-center px-2 rounded border text-[10px] font-semibold ${
                  curDurUnit === "seconds"
                    ? "bg-cobalt text-frost border-cobalt"
                    : "bg-ink border-steel text-fog hover:text-mist"
                }`}
              >
                Sec
              </button>
              <button
                type="button"
                data-testid="scene-duration-reset"
                aria-label="Reset Scene Duration"
                title="Reset to 4 Beats"
                onClick={() => applyDuration(4, "beats")}
                className="h-7 w-7 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-ember"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Triggers (Merged from former 3rd Settings rail tab, upgraded to interactive 1-click Learn) */}
      <div className="flex flex-col gap-1.5 pt-2 border-t border-steel/60">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-fog">Key Trigger</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="inspector-learn-key-btn"
              aria-pressed={isKeyLearning}
              onClick={() => {
                if (isKeyLearning) {
                  setSelectedMappingTarget(null);
                  setMappingOverlayMode("off");
                } else {
                  setMappingOverlayMode("key");
                  setSelectedMappingTarget(selectedScene.id);
                }
              }}
              className={`h-6 px-2 rounded border inline-flex items-center gap-1 text-[10px] transition-colors ${
                isKeyLearning
                  ? "bg-ember/25 border-ember text-frost font-semibold"
                  : boundKey
                    ? "bg-ink border-ember/60 text-frost"
                    : "bg-ink border-steel text-fog hover:text-mist"
              }`}
            >
              <Keyboard className="w-3 h-3" />
              <span>
                {isKeyLearning
                  ? "Press Key…"
                  : boundKey
                    ? `Key: ${boundKey}`
                    : "Learn Key"}
              </span>
            </button>
            {boundKey && (
              <button
                type="button"
                aria-label="Clear scene key trigger"
                onClick={() => bindKeyToTarget(selectedScene.id, "")}
                className="h-6 w-6 inline-flex items-center justify-center rounded border border-steel bg-ink text-fog hover:text-signal"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-1.5">
          <span className="text-fog">MIDI Trigger</span>
          <button
            type="button"
            data-testid="inspector-learn-midi-btn"
            aria-pressed={isMidiLearning}
            onClick={() => {
              if (isMidiLearning) {
                void setMidiLearnTarget(null);
              } else {
                void setMidiLearnTarget({
                  type: "scene_trigger",
                  scene_id: selectedScene.id,
                });
              }
            }}
            className={`h-6 px-2 rounded border inline-flex items-center gap-1 text-[10px] transition-colors ${
              isMidiLearning
                ? "bg-ember/25 border-ember text-frost font-semibold"
                : boundMidi
                  ? "bg-ink border-pine/60 text-frost"
                  : "bg-ink border-steel text-fog hover:text-mist"
            }`}
          >
            <Radio className="w-3 h-3" />
            <span>
              {isMidiLearning
                ? "Move MIDI…"
                : boundMidi
                  ? boundMidi
                  : "Learn MIDI"}
            </span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5 pt-2 border-t border-steel/60">
        <button
          type="button"
          onClick={() => void duplicateScene(selectedScene.id)}
          className="flex-1 h-7 inline-flex items-center justify-center gap-1 rounded bg-ink border border-steel text-mist hover:border-cobalt"
        >
          <Copy className="w-3 h-3" />
          <span>Duplicate</span>
        </button>
        <button
          type="button"
          onClick={() => void deleteScene(selectedScene.id)}
          className="flex-1 h-7 inline-flex items-center justify-center gap-1 rounded bg-ink border border-steel text-signal hover:border-signal"
        >
          <Trash2 className="w-3 h-3" />
          <span>Delete</span>
        </button>
      </div>
    </div>
  );
}
