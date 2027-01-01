import { useEffect,useMemo,useRef } from "react";
import { decodeAudioFile } from "../../lib/audioEngine";
import {
amplitudeOffsetToRangePct,
buildCurve1DSvgPreview,
buildStepChasePreviewBlocks,
computeTargetGizmoBounds,
DEFAULT_COLOR_PALETTES,
type FxBlockDef,
type FxElementDef,
type SceneDef,
type SceneSequenceStepDef,
type SequencePlaybackMode,
spatialFreqToPatternScale
} from "../../lib/mixerLogic";
import { useTaktStore } from "../../store/useTaktStore";
import {
type DaslightFxSubmenu,
isStaticDockElement
} from "./sceneFxHelpers";
import { useSceneFxState } from "./useSceneFxState";
import { useSceneFxSync } from "./useSceneFxSync";

export function useSceneFxEditor(props: {
  liveBuskingMode: boolean;
  showInspector: boolean;
}) {
  const state = useSceneFxState(props);
  const sync = useSceneFxSync(state);
  const combined = { ...state, ...sync };
  const {
    showState,
    compiledCells,
    loadAudioFileFromPath,
    setClipAudioAnalysis,
    upsertTimeline,
    upsertFxBlock,
    upsertScene,
    selectSceneForEdit,
    createQuickSceneInBank,
    convertSceneToTimeline,
    setActiveShaderGizmoBlockId,
    selectedBankFilter,
    setInspectorRailTab,
    setFxPickerMode,
    setFxAppendMode,
    activeElementIdx,
    setActiveElementIdx,
    fxTargetGroup,
    setFxTargetGroup,
    fxDurationBeats,
    fxLoop,
    fxTrait,
    fxOp,
    fxWaveform,
    fxAmplitude,
    fxOffset,
    fxPhaseSpreadDeg,
    fxDuty,
    fxPixelsOn,
    fxFade,
    fxSpatialFreq,
    fxPaletteRef,
    fxOrder,
    fxSeqPlaybackMode,
    setFxSeqPlaybackMode,
    fxSeqRandomNextScene,
    setFxSeqRandomNextScene,
    fxSeqClearColorMixOnGo,
    setFxSeqClearColorMixOnGo,
    fxSeqSteps,
    setFxSeqSteps,
    setSeqDropNotice,
    selectedScene,
    selectedScenePrimaryBlock,
    proceduralElements,
    allBanks,
    liveBuskingMode,
    showInspector,
    loadElementIntoEditor,
    getSceneBlockDurationFields,
    syncSelectedSceneBlock,
    addFxElementToScene,
  } = combined;

  const pickDaslightFxTile = async (
    tile: DaslightFxSubmenu,
    appendMode: boolean,
    replaceActiveOnly = false,
  ) => {
    const firstPal =
      showState.color_palettes.find((p) => p.id === fxPaletteRef) ??
      showState.color_palettes[0] ??
      DEFAULT_COLOR_PALETTES[0];
    const palId = firstPal.id;
    const palStops = [
      ...(firstPal.colors ?? [firstPal.hex_start, firstPal.hex_end]),
    ];

    const computeInitialGizmoBounds = (targetOverride?: string) => {
      const st = useTaktStore.getState();
      return computeTargetGizmoBounds({
        compiledCells: st.compiledCells,
        patch: st.showState.patch,
        groups: st.showState.groups,
        targetGroup:
          targetOverride ?? selectedScene?.target_group ?? fxTargetGroup,
        fallbackFixtureIds: st.selectedFixtureIds,
      });
    };

    let elem: FxElementDef;
    switch (tile) {
      case "color_fx":
        elem = {
          kind: "curve_1d",
          trait: "color",
          op: "ltp",
          fx_kind_tag: "color_fx",
          waveform: "saw",
          amplitude: 1,
          offset: 0,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          phase_deg: 0,
          phase_spread_deg: 360,
          duty: null,
          grayscale: false,
          color_width: 1,
          gradient: 1,
          angle_deg: 0,
          palette_ref: palId,
          inline_colors: palStops,
          order: "linear",
        };
        break;
      case "chaser_fx":
        elem = {
          kind: "step_chase",
          trait: "dimmer",
          op: "ltp",
          step_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          one_way: true,
          pixels_on: 1,
          active_ratio: null,
          fade: 0,
          amplitude: 1,
          palette_ref: null,
          order: "linear",
        };
        break;
      case "value_fx":
        elem = {
          kind: "curve_1d",
          trait: "dimmer",
          op: "ltp",
          fx_kind_tag: "value_fx",
          waveform: "saw",
          amplitude: 1,
          offset: 0,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          phase_deg: 0,
          phase_spread_deg: 360,
          duty: null,
          gradient: 1,
          value_stops: [1, 0.5, 0],
          palette_ref: null,
          order: "linear",
        };
        break;
      case "curve_fx":
        elem = {
          kind: "curve_1d",
          trait: "dimmer",
          op: "ltp",
          fx_kind_tag: "curve_fx",
          waveform: "sine",
          amplitude: 1,
          offset: 0,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          phase_deg: 0,
          phase_spread_deg: 360,
          duty: null,
          palette_ref: null,
          order: "linear",
        };
        break;
      case "mappings": {
        const bounds = computeInitialGizmoBounds();
        elem = {
          kind: "spatial_shader_2d",
          trait: "dimmer",
          op: "ltp",
          shader: "linear_sweep",
          palette_ref: null,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          spatial_freq: bounds.spatialFreq,
          color_width: 1,
          gradient: 1,
          transform: null,
          value_stops: [1, 0],
          direction_deg: 0,
          center_x: bounds.centerX,
          center_y: bounds.centerY,
          box_half_x: bounds.boxHalfX,
          box_half_y: bounds.boxHalfY,
        };
        break;
      }
      case "color_mappings": {
        const bounds = computeInitialGizmoBounds();
        elem = {
          kind: "spatial_shader_2d",
          trait: "color",
          op: "ltp",
          shader: "linear_sweep",
          palette_ref: palId,
          inline_colors: palStops,
          rate_beats: null,
          speed_hz: null,
          rate_cycles: 1,
          spatial_freq: bounds.spatialFreq,
          color_width: 1,
          gradient: 1,
          grayscale: false,
          transform: null,
          direction_deg: 0,
          center_x: bounds.centerX,
          center_y: bounds.centerY,
          box_half_x: bounds.boxHalfX,
          box_half_y: bounds.boxHalfY,
        };
        break;
      }
      case "motion_2d": {
        elem = {
          kind: "motion_2d",
          op: "ltp",
          shape: "circle",
          center_pan: 0.5,
          center_tilt: 0.5,
          pan_amplitude: 0.25,
          tilt_amplitude: 0.2,
          rate_beats: 8,
          speed_hz: null,
          rate_cycles: null,
          phase_deg: 0,
          phase_spread_deg: 90,
          lissajous_ratio_x: 2,
          lissajous_ratio_y: 3,
          lissajous_phase_deg: 90,
          palette_ref: null,
          order: "linear",
        };
        break;
      }
      case "strobe": {
        elem = {
          kind: "strobe",
          op: "ltp",
          mode: "sync",
          hardware_shutter: false,
          rate_hz: 8,
          rate_beats: null,
          duty: 0.25,
          amplitude: 1,
          flash_color_hex: null,
          order: "linear",
        };
        break;
      }
      case "audio_meter": {
        elem = {
          kind: "audio_meter",
          op: "ltp",
          source: "bass",
          color_mode: "classic_vu",
          color_hex: "#00FF88",
          palette_ref: palId,
          sensitivity: 1,
          peak_hold: true,
          studio_preview: true,
          order: "linear",
        };
        break;
      }
      case "step_phaser": {
        elem = {
          kind: "step_phaser",
          op: "ltp",
          rate_beats: 4,
          speed_hz: null,
          rate_cycles: null,
          phase_deg: 0,
          phase_spread_deg: 90,
          order: "linear",
          steps: [
            { width: 1, hold: 0, transition: "smooth", dimmer: 1, color: "var:main" },
            { width: 1, hold: 0, transition: "smooth", dimmer: 0.2, color: "var:accent" },
          ],
        };
        break;
      }
      case "scene_sequence": {
        elem = {
          kind: "scene_sequence",
          playback_mode: "loop",
          steps: [],
        };
        break;
      }
      case "scene_stack": {
        elem = {
          kind: "scene_stack",
          entries: [],
        };
        break;
      }
      default:
        return;
    }

    if (
      replaceActiveOnly &&
      selectedScene &&
      selectedScenePrimaryBlock &&
      proceduralElements.length > 0
    ) {
      const targetProcIdx = Math.max(
        0,
        Math.min(activeElementIdx, proceduralElements.length - 1),
      );
      const preservedStatic = selectedScenePrimaryBlock.elements.filter(
        isStaticDockElement,
      );
      const nextProcedural = proceduralElements.map((existing, idx) =>
        idx === targetProcIdx ? elem : existing,
      );
      const updatedBlk: FxBlockDef = {
        ...selectedScenePrimaryBlock,
        elements: [...preservedStatic, ...nextProcedural],
      };
      await upsertFxBlock(updatedBlk);
      if (elem.kind === "spatial_shader_2d") {
        setActiveShaderGizmoBlockId(updatedBlk.id);
      }
      setActiveElementIdx(targetProcIdx);
      loadElementIntoEditor(updatedBlk, targetProcIdx);
      setFxPickerMode(false);
      setFxAppendMode(false);
    } else if (
      appendMode &&
      selectedScenePrimaryBlock &&
      proceduralElements.length > 0
    ) {
      await addFxElementToScene(elem);
    } else if (selectedScene) {
      const targetBlockId =
        selectedScenePrimaryBlock?.id ?? `blk_scene_${selectedScene.id}`;
      const blockName =
        selectedScenePrimaryBlock?.name ?? `${selectedScene.name} Look`;
      const preservedStatic = (
        selectedScenePrimaryBlock?.elements ?? []
      ).filter(isStaticDockElement);
      const durFields = getSceneBlockDurationFields(
        selectedScene,
        fxDurationBeats,
      );
      const resolvedTargetGroup =
        selectedScene.target_group?.trim() ||
        selectedScenePrimaryBlock?.target_group?.trim() ||
        fxTargetGroup ||
        "all";
      const updatedBlk: FxBlockDef = {
        id: targetBlockId,
        name: blockName,
        target_group: resolvedTargetGroup,
        duration_beats: durFields.duration_beats,
        duration_sec: durFields.duration_sec,
        loop_block: fxLoop,
        elements: [...preservedStatic, elem],
      };
      setFxTargetGroup(resolvedTargetGroup);
      await upsertFxBlock(updatedBlk);
      if (!selectedScene.block_refs.includes(targetBlockId)) {
        await upsertScene({
          ...selectedScene,
          block_refs: [targetBlockId],
        });
      }
      if (elem.kind === "spatial_shader_2d") {
        setActiveShaderGizmoBlockId(targetBlockId);
      }
      setActiveElementIdx(0);
      loadElementIntoEditor(updatedBlk, 0);
      setFxPickerMode(false);
      setFxAppendMode(false);
    } else {
      const created = await createQuickSceneInBank(allBanks[0] ?? "Bank 1");
      const targetBlockId = created.block_refs[0] ?? `blk_scene_${created.id}`;
      const durFields = getSceneBlockDurationFields(created, fxDurationBeats);
      const createdTargetGroup = created.target_group?.trim() || fxTargetGroup || "all";
      const updatedBlk: FxBlockDef = {
        id: targetBlockId,
        name: `${created.name} Look`,
        target_group: createdTargetGroup,
        duration_beats: durFields.duration_beats,
        duration_sec: durFields.duration_sec,
        loop_block: fxLoop,
        elements: [elem],
      };
      setFxTargetGroup(createdTargetGroup);
      await upsertFxBlock(updatedBlk);
      if (!created.block_refs.includes(targetBlockId)) {
        await upsertScene({
          ...created,
          block_refs: [targetBlockId],
        });
      }
      setActiveElementIdx(0);
      loadElementIntoEditor(updatedBlk, 0);
      setFxPickerMode(false);
      setFxAppendMode(false);
    }
  };

  const addMotion2dRef = useRef<() => void>(() => {});
  addMotion2dRef.current = () => {
    setInspectorRailTab("fx");
    const existingIdx = proceduralElements.findIndex(
      (el) => el.kind === "motion_2d",
    );
    if (existingIdx >= 0 && selectedScenePrimaryBlock) {
      setActiveElementIdx(existingIdx);
      loadElementIntoEditor(selectedScenePrimaryBlock, existingIdx);
      setFxPickerMode(false);
      setFxAppendMode(false);
      return;
    }
    void pickDaslightFxTile("motion_2d", proceduralElements.length > 0);
  };
  useEffect(() => {
    const onAddMotion2d = () => addMotion2dRef.current();
    window.addEventListener("taktlight:add-motion-2d-fx", onAddMotion2d);
    return () => {
      window.removeEventListener("taktlight:add-motion-2d-fx", onAddMotion2d);
    };
  }, []);

  const commitSequenceSteps = async (
    nextSteps: SceneSequenceStepDef[],
    nextMode: SequencePlaybackMode = fxSeqPlaybackMode,
    explicitBlockId?: string,
    nextRandomNext: boolean = fxSeqRandomNextScene,
    nextClearColorMixOnGo: boolean = fxSeqClearColorMixOnGo,
  ) => {
    const targetBlock = explicitBlockId
      ? showState.fx_library.find((b) => b.id === explicitBlockId) ??
        selectedScenePrimaryBlock
      : selectedScenePrimaryBlock;
    setFxSeqSteps(nextSteps);
    setFxSeqPlaybackMode(nextMode);
    setFxSeqRandomNextScene(nextRandomNext);
    setFxSeqClearColorMixOnGo(nextClearColorMixOnGo);
    if (!targetBlock) {
      await syncSelectedSceneBlock({
        kind: "scene_sequence",
        sequencePlaybackMode: nextMode,
        sequenceSteps: nextSteps,
        sequenceRandomNextScene: nextRandomNext,
        sequenceClearColorMixOnGo: nextClearColorMixOnGo,
      });
      return;
    }
    const existingStatic = targetBlock.elements.filter(isStaticDockElement);
    const existingProc = targetBlock.elements.filter(
      (el) => !isStaticDockElement(el),
    );
    const seqElem: FxElementDef = {
      kind: "scene_sequence",
      playback_mode: nextMode,
      steps: nextSteps,
      ...(nextRandomNext ? { random_next_scene: true } : {}),
      ...(nextClearColorMixOnGo ? { clear_color_mix_on_go: true } : {}),
    };
    const seqIdx = existingProc.findIndex((el) => el.kind === "scene_sequence");
    const nextProc =
      seqIdx >= 0
        ? existingProc.map((el, i) => (i === seqIdx ? seqElem : el))
        : [...existingProc, seqElem];
    await upsertFxBlock({
      ...targetBlock,
      elements: [...existingStatic, ...nextProc],
    });
  };

  const addSceneStepToSequence = async (
    sceneId: string,
    targetBlockId?: string,
    insertIndex?: number,
  ) => {
    const droppedScene = showState.scenes.find((s) => s.id === sceneId);
    if (!droppedScene) return;
    if (droppedScene.timeline_ref) {
      setSeqDropNotice(
        "Cannot add a Timeline Super-Scene into a Scene Sequence.",
      );
      return;
    }
    const effectiveBlockId =
      targetBlockId || selectedScenePrimaryBlock?.id || "";
    if (
      (selectedScene && droppedScene.id === selectedScene.id) ||
      (effectiveBlockId && droppedScene.block_refs.includes(effectiveBlockId))
    ) {
      setSeqDropNotice("Cannot drop a Scene Sequence onto itself.");
      return;
    }
    setSeqDropNotice(null);
    const blk = effectiveBlockId
      ? showState.fx_library.find((b) => b.id === effectiveBlockId) ??
        selectedScenePrimaryBlock
      : selectedScenePrimaryBlock;
    const seqEl = blk?.elements.find(
      (el): el is Extract<FxElementDef, { kind: "scene_sequence" }> =>
        el.kind === "scene_sequence",
    );
    const baseSteps = seqEl ? [...seqEl.steps] : [...fxSeqSteps];
    const baseMode = seqEl?.playback_mode ?? fxSeqPlaybackMode;
    const newStep: SceneSequenceStepDef = {
      scene_id: droppedScene.id,
      duration_value: Math.max(0.05, droppedScene.duration_value ?? 4),
      duration_unit: droppedScene.duration_unit ?? "beats",
      fade_sec: 0,
    };
    if (
      insertIndex !== undefined &&
      insertIndex >= 0 &&
      insertIndex <= baseSteps.length
    ) {
      baseSteps.splice(insertIndex, 0, newStep);
    } else {
      baseSteps.push(newStep);
    }
    await commitSequenceSteps(baseSteps, baseMode, effectiveBlockId || undefined);
  };

  useEffect(() => {
    const onSequenceDrop = (ev: Event) => {
      const ce = ev as CustomEvent<{
        sceneId: string;
        targetBlockId?: string;
        insertIndex?: number;
      }>;
      if (!ce.detail?.sceneId) return;
      void addSceneStepToSequence(
        ce.detail.sceneId,
        ce.detail.targetBlockId,
        ce.detail.insertIndex,
      );
    };
    window.addEventListener("takt:scene-sequence-drop", onSequenceDrop);
    return () =>
      window.removeEventListener("takt:scene-sequence-drop", onSequenceDrop);
  });

  const getScenePaletteColors = (sc: SceneDef): [string, string] | null => {
    for (const bid of sc.block_refs) {
      const blk = showState.fx_library.find((b) => b.id === bid);
      if (!blk) continue;
      for (const el of blk.elements) {
        if (
          "inline_colors" in el &&
          el.inline_colors &&
          el.inline_colors.length > 0
        ) {
          return [
            el.inline_colors[0],
            el.inline_colors[el.inline_colors.length - 1],
          ];
        }
        if (el.kind === "scene_sequence") {
          for (const st of el.steps) {
            const stScene = showState.scenes.find((s) => s.id === st.scene_id);
            if (!stScene || stScene.id === sc.id) continue;
            const stBlk = stScene.block_refs[0]
              ? showState.fx_library.find((b) => b.id === stScene.block_refs[0])
              : null;
            if (!stBlk) continue;
            for (const subEl of stBlk.elements) {
              if (
                subEl.kind === "scene_sequence" ||
                subEl.kind === "scene_stack" ||
                subEl.kind === "strobe" ||
                subEl.kind === "step_phaser"
              )
                continue;
              if (
                "inline_colors" in subEl &&
                subEl.inline_colors &&
                subEl.inline_colors.length >= 2
              ) {
                return [
                  subEl.inline_colors[0],
                  subEl.inline_colors[subEl.inline_colors.length - 1],
                ];
              }
              if (subEl.palette_ref) {
                const cp = showState.color_palettes.find(
                  (p) => p.id === subEl.palette_ref,
                );
                if (cp) return [cp.hex_start, cp.hex_end];
              }
              if (
                subEl.kind === "static_trait" &&
                subEl.trait === "color" &&
                subEl.hex_start
              ) {
                return [subEl.hex_start, subEl.hex_end ?? subEl.hex_start];
              }
            }
          }
          continue;
        }
        if (el.kind === "scene_stack") continue;
        if (el.kind === "strobe") {
          if (el.flash_color_hex) return [el.flash_color_hex, el.flash_color_hex];
          continue;
        }
        if (el.kind === "step_phaser") {
          const cols = el.steps
            .map((s) => s.color)
            .filter((c): c is string => Boolean(c && c.startsWith("#")));
          if (cols.length >= 2) return [cols[0], cols[cols.length - 1]];
          if (cols.length === 1) return [cols[0], cols[0]];
          continue;
        }
        if (el.palette_ref) {
          const cp = showState.color_palettes.find(
            (p) => p.id === el.palette_ref,
          );
          if (cp) return [cp.hex_start, cp.hex_end];
        }
        if (el.kind === "static_trait" && el.trait === "color" && el.hex_start) {
          return [el.hex_start, el.hex_end ?? el.hex_start];
        }
      }
    }
    return null;
  };

  const isBipolarAdd = fxTrait !== "color" && fxOp === "add";
  const curveRange = amplitudeOffsetToRangePct(
    fxAmplitude,
    fxOffset,
    isBipolarAdd,
  );
  const curveSvg = buildCurve1DSvgPreview({
    waveform: fxWaveform,
    amplitude: fxAmplitude,
    offset: fxOffset,
    phaseSpreadDeg: fxPhaseSpreadDeg,
    duty: fxDuty,
    fixtureCount: Math.max(4, Math.min(12, compiledCells.length || 8)),
    isBipolarAdd,
  });

  const stepCellCount = Math.max(4, Math.min(16, compiledCells.length || 8));
  const stepPreview = buildStepChasePreviewBlocks({
    cellCount: stepCellCount,
    activeRatio: Math.max(
      1e-4,
      Math.min(1, (fxPixelsOn || 1) / stepCellCount),
    ),
    fade: fxFade,
    order: fxOrder,
  });

  const patternScaleValue = spatialFreqToPatternScale(fxSpatialFreq);


  const bankedColumns = useMemo(() => {
    const visibleBanks =
      selectedBankFilter === "all"
        ? allBanks
        : allBanks.filter((b) => b === selectedBankFilter);
    const groups = new Map<string, SceneDef[]>();
    for (const b of visibleBanks) {
      groups.set(b, []);
    }
    const unassigned: SceneDef[] = [];
    for (const sc of showState.scenes) {
      const b = sc.bank?.trim();
      if (b && groups.has(b)) {
        groups.get(b)!.push(sc);
      } else if (!b && visibleBanks.length > 0) {
        unassigned.push(sc);
      }
    }
    if (unassigned.length > 0 && visibleBanks.length > 0) {
      const firstKey = visibleBanks[0];
      groups.get(firstKey)?.push(...unassigned);
    }
    return Array.from(groups.entries());
  }, [allBanks, selectedBankFilter, showState.scenes]);

  const showRightInspector = showInspector && !liveBuskingMode;

  const handleStudioAudioFileDrop = async (
    file: File | null,
    filePath: string | null,
  ) => {
    const targetBank =
      selectedBankFilter === "all"
        ? (allBanks[0] ?? "Bank 1")
        : selectedBankFilter;
    const rawName = file
      ? file.name.replace(/\.[^.]+$/, "")
      : (filePath?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? "Song Timeline");
    try {
      const decoded = file
        ? await decodeAudioFile(file, 0.65)
        : filePath
          ? await loadAudioFileFromPath(filePath, 0.65)
          : null;
      if (!decoded) return;
      const sc = await createQuickSceneInBank(targetBank);
      await upsertScene({ ...sc, name: rawName });
      await convertSceneToTimeline(sc.id);
      const st = useTaktStore.getState();
      const updatedScene = st.showState.scenes.find((s) => s.id === sc.id);
      const tlId = updatedScene?.timeline_ref;
      if (tlId) {
        const tl = st.showState.timelines.find((t) => t.id === tlId);
        if (tl) {
          setClipAudioAnalysis(decoded.asset.key, decoded.analysis);
          const musicTrack =
            tl.tracks.find((tr) => tr.track_type === "music") ?? tl.tracks[0];
          const nextTracks = musicTrack
            ? tl.tracks.map((tr) =>
                tr.id === musicTrack.id
                  ? {
                      ...tr,
                      track_type: "music" as const,
                      clips: [
                        ...tr.clips,
                        {
                          ref_scene: null,
                          ref_block: null,
                          palette_override: null,
                          start_sec: 0,
                          duration_sec: Math.max(1, decoded.asset.durationSec),
                          fade_in_sec: 0,
                          fade_out_sec: 0,
                          inline_fx: [],
                          audio_file: decoded.asset.key,
                          source_duration_sec: decoded.asset.durationSec,
                        },
                      ],
                    }
                  : tr,
              )
            : tl.tracks;
          await upsertTimeline({
            ...tl,
            name: rawName,
            duration_sec: Math.max(tl.duration_sec, decoded.asset.durationSec),
            tracks: nextTracks,
          });
          selectSceneForEdit(sc.id, false);
        }
      }
    } catch {
      // Errors reported via store toast
    }
  };


  return {
    ...combined,
    pickDaslightFxTile,
    addMotion2dRef,
    commitSequenceSteps,
    addSceneStepToSequence,
    getScenePaletteColors,
    isBipolarAdd,
    curveRange,
    curveSvg,
    stepCellCount,
    stepPreview,
    patternScaleValue,
    bankedColumns,
    showRightInspector,
    handleStudioAudioFileDrop,
  };
}

export type SceneFxEditorApi = ReturnType<typeof useSceneFxEditor>;
