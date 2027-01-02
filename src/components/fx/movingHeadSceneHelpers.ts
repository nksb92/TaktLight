import type {
  BeamPaletteDef,
  LiveBeamOverride,
  PositionFixtureOverride,
  PositionPaletteDef,
} from "../../lib/movingHeadLogic";
import type {
  FxBlockDef,
  FxElementDef,
  SceneDef,
} from "../../lib/mixerLogic";
import type { ShowStateDto } from "../../lib/patchLogic";

export const BEAM_TRAIT_NAMES = [
  "zoom",
  "focus",
  "iris",
  "frost",
  "prism",
  "prism_rotation",
  "gobo_slot",
  "gobo_rotation",
] as const;

export type BeamTraitName = (typeof BEAM_TRAIT_NAMES)[number];

export function readSceneStaticPosition(
  block: FxBlockDef | null,
  positionPalettes: ReadonlyArray<PositionPaletteDef>,
): {
  pan: number;
  tilt: number;
  panFan: number;
  tiltFan: number;
  fixtureOverrides: Record<string, PositionFixtureOverride>;
  paletteRef: string | null;
  hasPosition: boolean;
} {
  if (!block) {
    return {
      pan: 0.5,
      tilt: 0.5,
      panFan: 0,
      tiltFan: 0,
      fixtureOverrides: {},
      paletteRef: null,
      hasPosition: false,
    };
  }
  const posEl = block.elements.find(
    (el): el is Extract<FxElementDef, { kind: "static_trait" }> =>
      el.kind === "static_trait" && el.trait === "position",
  );
  if (posEl) {
    if (posEl.palette_ref) {
      const pal = positionPalettes.find((p) => p.id === posEl.palette_ref);
      if (pal) {
        return {
          pan: pal.pan,
          tilt: pal.tilt,
          panFan: pal.pan_fan ?? 0,
          tiltFan: pal.tilt_fan ?? 0,
          fixtureOverrides: pal.fixture_overrides ?? {},
          paletteRef: pal.id,
          hasPosition: true,
        };
      }
    }
    return {
      pan: posEl.value_start ?? 0.5,
      tilt: posEl.value_end ?? 0.5,
      panFan: 0,
      tiltFan: 0,
      fixtureOverrides: {},
      paletteRef: posEl.palette_ref ?? null,
      hasPosition: true,
    };
  }
  const panEl = block.elements.find(
    (el): el is Extract<FxElementDef, { kind: "static_trait" }> =>
      el.kind === "static_trait" && el.trait === "pan",
  );
  const tiltEl = block.elements.find(
    (el): el is Extract<FxElementDef, { kind: "static_trait" }> =>
      el.kind === "static_trait" && el.trait === "tilt",
  );
  if (panEl || tiltEl) {
    const p0 = panEl?.value_start ?? 0.5;
    const p1 = panEl?.value_end ?? p0;
    const t0 = tiltEl?.value_start ?? 0.5;
    const t1 = tiltEl?.value_end ?? t0;
    return {
      pan: Math.max(0, Math.min(1, 0.5 * (p0 + p1))),
      tilt: Math.max(0, Math.min(1, 0.5 * (t0 + t1))),
      panFan: Math.max(-1, Math.min(1, p1 - p0)),
      tiltFan: Math.max(-1, Math.min(1, t1 - t0)),
      fixtureOverrides: {},
      paletteRef: null,
      hasPosition: true,
    };
  }
  return {
    pan: 0.5,
    tilt: 0.5,
    panFan: 0,
    tiltFan: 0,
    fixtureOverrides: {},
    paletteRef: null,
    hasPosition: false,
  };
}

export function readSceneStaticBeam(
  block: FxBlockDef | null,
  beamPalettes: ReadonlyArray<BeamPaletteDef>,
): { beam: LiveBeamOverride; hasBeam: boolean } {
  if (!block) return { beam: {}, hasBeam: false };
  const out: LiveBeamOverride = {};
  let hasBeam = false;

  const beamPalEl = block.elements.find(
    (el): el is Extract<FxElementDef, { kind: "static_trait" }> =>
      el.kind === "static_trait" && el.trait === "beam" && Boolean(el.palette_ref),
  );
  if (beamPalEl?.palette_ref) {
    const bp = beamPalettes.find((p) => p.id === beamPalEl.palette_ref);
    if (bp) {
      hasBeam = true;
      out.zoom = bp.zoom ?? null;
      out.focus = bp.focus ?? null;
      out.iris = bp.iris ?? null;
      out.frost = bp.frost ?? null;
      out.prism = bp.prism ?? null;
      out.prism_rotation = bp.prism_rotation ?? null;
      out.gobo_slot = bp.gobo_slot ?? null;
      out.gobo_rotation = bp.gobo_rotation ?? null;
    }
  }

  for (const el of block.elements) {
    if (el.kind !== "static_trait") continue;
    const val = el.value_start;
    if (val == null) continue;
    switch (el.trait) {
      case "zoom":
        out.zoom = val;
        hasBeam = true;
        break;
      case "focus":
        out.focus = val;
        hasBeam = true;
        break;
      case "iris":
        out.iris = val;
        hasBeam = true;
        break;
      case "frost":
        out.frost = val;
        hasBeam = true;
        break;
      case "prism":
        out.prism = val;
        hasBeam = true;
        break;
      case "prism_rotation":
        out.prism_rotation = val;
        hasBeam = true;
        break;
      case "gobo":
      case "gobo_slot":
        out.gobo_slot = Math.max(0, Math.round(val));
        hasBeam = true;
        break;
      case "gobo_rotation":
        out.gobo_rotation = val;
        hasBeam = true;
        break;
    }
  }
  return { beam: out, hasBeam };
}

export function ensureSceneBlock(
  showState: ShowStateDto,
  scene: SceneDef,
): { block: FxBlockDef; needsSceneRefLink: boolean } {
  const existingId = scene.block_refs[0];
  const existing = existingId
    ? showState.fx_library.find((b) => b.id === existingId)
    : undefined;
  if (existing) {
    return { block: existing, needsSceneRefLink: false };
  }
  const blockId = existingId || `blk_scene_${scene.id}`;
  return {
    block: {
      id: blockId,
      name: `${scene.name} Look`,
      target_group: scene.target_group ?? "all",
      duration_beats:
        scene.duration_unit === "seconds" ? 4 : (scene.duration_value ?? 4),
      duration_sec:
        scene.duration_unit === "seconds" ? (scene.duration_value ?? 2) : null,
      loop_block: true,
      elements: [],
    },
    needsSceneRefLink: !scene.block_refs.includes(blockId),
  };
}

export function upsertPositionElementInBlock(
  block: FxBlockDef,
  pos: {
    pan: number;
    tilt: number;
    panFan?: number;
    tiltFan?: number;
    paletteRef?: string | null;
  } | null,
): FxBlockDef {
  const filtered = block.elements.filter(
    (el) =>
      !(
        el.kind === "static_trait" &&
        (el.trait === "position" || el.trait === "pan" || el.trait === "tilt")
      ),
  );
  if (!pos) {
    return { ...block, elements: filtered };
  }
  const panFan = Number.isFinite(pos.panFan)
    ? Math.max(-1, Math.min(1, pos.panFan as number))
    : 0;
  const tiltFan = Number.isFinite(pos.tiltFan)
    ? Math.max(-1, Math.min(1, pos.tiltFan as number))
    : 0;
  if (!pos.paletteRef && (Math.abs(panFan) > 1e-6 || Math.abs(tiltFan) > 1e-6)) {
    const panEl: FxElementDef = {
      kind: "static_trait",
      trait: "pan",
      op: "ltp",
      palette_ref: null,
      value_start: pos.pan - 0.5 * panFan,
      value_end: pos.pan + 0.5 * panFan,
      order: null,
    };
    const tiltEl: FxElementDef = {
      kind: "static_trait",
      trait: "tilt",
      op: "ltp",
      palette_ref: null,
      value_start: pos.tilt - 0.5 * tiltFan,
      value_end: pos.tilt + 0.5 * tiltFan,
      order: null,
    };
    return { ...block, elements: [...filtered, panEl, tiltEl] };
  }
  const nextEl: FxElementDef = {
    kind: "static_trait",
    trait: "position",
    op: "ltp",
    palette_ref: pos.paletteRef ?? null,
    value_start: pos.pan,
    value_end: pos.tilt,
    order: null,
  };
  return { ...block, elements: [...filtered, nextEl] };
}

export function upsertBeamElementInBlock(
  block: FxBlockDef,
  patch:
    | { kind: "clear" }
    | { kind: "palette"; paletteId: string }
    | { kind: "trait"; trait: BeamTraitName; value: number },
): FxBlockDef {
  if (patch.kind === "clear") {
    return {
      ...block,
      elements: block.elements.filter(
        (el) =>
          !(
            el.kind === "static_trait" &&
            (el.trait === "beam" ||
              el.trait === "gobo" ||
              (BEAM_TRAIT_NAMES as readonly string[]).includes(el.trait))
          ),
      ),
    };
  }
  if (patch.kind === "palette") {
    const filtered = block.elements.filter(
      (el) =>
        !(
          el.kind === "static_trait" &&
          (el.trait === "beam" ||
            el.trait === "gobo" ||
            (BEAM_TRAIT_NAMES as readonly string[]).includes(el.trait))
        ),
    );
    return {
      ...block,
      elements: [
        ...filtered,
        {
          kind: "static_trait",
          trait: "beam",
          op: "ltp",
          palette_ref: patch.paletteId,
          value_start: 0,
          value_end: 1,
          order: null,
        },
      ],
    };
  }
  const filtered = block.elements.filter(
    (el) =>
      !(
        el.kind === "static_trait" &&
        (el.trait === patch.trait ||
          (patch.trait === "gobo_slot" && el.trait === "gobo"))
      ),
  );
  return {
    ...block,
    elements: [
      ...filtered,
      {
        kind: "static_trait",
        trait: patch.trait,
        op: "ltp",
        palette_ref: null,
        value_start: patch.value,
        value_end: patch.value,
        order: null,
      },
    ],
  };
}

export function serializeBeamOverridesToFxElements(
  target: string,
  bv: LiveBeamOverride,
): FxElementDef[] {
  const out: FxElementDef[] = [];
  const pushScalar = (trait: BeamTraitName, val: number | null | undefined) => {
    if (val == null || !Number.isFinite(val)) return;
    out.push({
      kind: "static_trait",
      trait,
      op: "ltp",
      target_group: target,
      palette_ref: null,
      value_start: val,
      value_end: val,
      order: null,
    });
  };
  pushScalar("zoom", bv.zoom);
  pushScalar("focus", bv.focus);
  pushScalar("iris", bv.iris);
  pushScalar("frost", bv.frost);
  pushScalar("prism", bv.prism);
  pushScalar("prism_rotation", bv.prism_rotation);
  pushScalar("gobo_slot", bv.gobo_slot);
  pushScalar("gobo_rotation", bv.gobo_rotation);
  return out;
}
