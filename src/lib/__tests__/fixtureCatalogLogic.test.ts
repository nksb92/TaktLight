import { describe, expect, it } from "vitest";
import {
  deriveFixtureSlug,
  formatChannelRoleLabel,
  formatFixtureSourceBadge,
  loadAiBannerDismissed,
  loadFavoriteFixtureIds,
  normalizeManufacturerDisplay,
  saveAiBannerDismissed,
  saveFavoriteFixtureIds,
  webSimCompileCreatorSpec,
  webSimGetCatalogFixtureDetail,
  webSimGetCreatorTemplateSpec,
  webSimListCreatorTemplates,
  webSimParseOflToCreatorSpec,
  webSimSearchFixtureDatabase,
} from "../fixtureCatalogLogic";
import { computeTargetGizmoBounds, resolveGizmoHalfExtents } from "../mixerLogic";
import { getDefaultShippedFixtures } from "../oflBuilder";

describe("Drop 10.5 — fixtureCatalogLogic & Unbounded 2D Gizmo Extents", () => {
  it("formats all source badges and channel role labels cleanly", () => {
    expect(formatFixtureSourceBadge("standard").label).toBe("STD");
    expect(formatFixtureSourceBadge("user_local").label).toBe("CUSTOM");
    expect(formatFixtureSourceBadge("ofl").label).toBe("OFL");
    expect(formatFixtureSourceBadge("qlcplus").label).toBe("QLC+");
    expect(
      formatFixtureSourceBadge("unknown_src" as never).className,
    ).toBeTruthy();

    expect(formatChannelRoleLabel({ kind: "intensity" })).toBe("Intensity");
    expect(
      formatChannelRoleLabel({ kind: "color_intensity", color: "Amber" }),
    ).toBe("Color: Amber");
    expect(
      formatChannelRoleLabel({ kind: "shutter_strobe", capabilities: [] }),
    ).toContain("Shutter");
    expect(
      formatChannelRoleLabel({ kind: "wheel_slot", wheel_name: "Color", slots: [] }),
    ).toContain("Color Wheel");
    expect(formatChannelRoleLabel({ kind: "pan" })).toBe("Pan");
    expect(formatChannelRoleLabel({ kind: "tilt" })).toBe("Tilt");
    expect(formatChannelRoleLabel({ kind: "zoom" })).toBe("Zoom");
    expect(formatChannelRoleLabel({ kind: "focus" })).toBe("Focus");
    expect(formatChannelRoleLabel({ kind: "iris" })).toBe("Iris");
    expect(formatChannelRoleLabel({ kind: "frost" })).toBe("Frost");
    expect(
      formatChannelRoleLabel({ kind: "gobo_wheel", wheel_name: "Gobo", slots: [] }),
    ).toContain("Gobo Wheel");
    expect(
      formatChannelRoleLabel({ kind: "gobo_rotation", ranges: [] }),
    ).toBe("Gobo Rotation");
    expect(formatChannelRoleLabel({ kind: "prism", ranges: [] })).toBe("Prism");
    expect(
      formatChannelRoleLabel({ kind: "prism_rotation", ranges: [] }),
    ).toBe("Prism Rotation");
    expect(
      formatChannelRoleLabel({
        kind: "fine_alias",
        parent_channel_name: "Pan",
        parent_offset: 0,
        resolution_byte_index: 1,
      }),
    ).toContain("16-bit Fine");
    expect(
      formatChannelRoleLabel({ kind: "unmapped", capability_type: "Effect" }),
    ).toBe("Effect");
  });

  it("persists favorites and AI-agent banner dismissed state in localStorage", () => {
    saveFavoriteFixtureIds(["ofl/a", "qlcplus/b", "ofl/a"]);
    expect(loadFavoriteFixtureIds()).toEqual(["ofl/a", "qlcplus/b"]);
    saveFavoriteFixtureIds([]);
    expect(loadFavoriteFixtureIds()).toEqual([]);

    saveAiBannerDismissed(true);
    expect(loadAiBannerDismissed()).toBe(true);
    saveAiBannerDismissed(false);
    expect(loadAiBannerDismissed()).toBe(false);
  });

  it("searches web-sim unified database across Project, OFL, QLC+, category, channel range, and favorites", () => {
    const project = getDefaultShippedFixtures().map((d) => d.summary);
    const all = webSimSearchFixtureDatabase(project, {});
    expect(all.total).toBeGreaterThanOrEqual(project.length + 3);

    const oflOnly = webSimSearchFixtureDatabase(project, { source: "ofl" });
    expect(oflOnly.items.every((i) => i.source === "ofl")).toBe(true);

    const qlcOnly = webSimSearchFixtureDatabase(project, {
      source: "qlcplus",
      query: "stairville",
    });
    expect(qlcOnly.items).toHaveLength(1);
    expect(qlcOnly.items[0].id).toBe("qlcplus/stairville/mh_x25_led_spot");

    const favOnly = webSimSearchFixtureDatabase(project, {
      favorites_only: true,
      favorite_ids: ["ofl/chauvet_dj/slimpar_pro_h_usb"],
    });
    expect(favOnly.items).toHaveLength(1);

    // Issue #90 #2: matching ★ favorites are always pinned first (browsing and searching)
    const pinnedBrowse = webSimSearchFixtureDatabase(project, {
      favorite_ids: ["qlcplus/eurolite/led_bar_8_qcl"],
    });
    expect(pinnedBrowse.items[0].id).toBe("qlcplus/eurolite/led_bar_8_qcl");

    const pinnedSearch = webSimSearchFixtureDatabase(project, {
      query: "mh",
      favorite_ids: ["qlcplus/stairville/mh_x25_led_spot"],
    });
    expect(pinnedSearch.items[0].id).toBe("qlcplus/stairville/mh_x25_led_spot");

    // Issue #90 #9: manufacturer display casing normalization & search aliases
    expect(normalizeManufacturerDisplay("cameo")).toBe("Cameo");
    expect(normalizeManufacturerDisplay("beamz")).toBe("BeamZ");
    expect(normalizeManufacturerDisplay("eurolite")).toBe("Eurolite");
    expect(normalizeManufacturerDisplay("adj")).toBe("ADJ");
    expect(normalizeManufacturerDisplay("glp")).toBe("GLP");
    expect(normalizeManufacturerDisplay("jb-lighting")).toBe("JB-Lighting");
    expect(normalizeManufacturerDisplay("stage-line")).toBe("Stage-Line");
    expect(normalizeManufacturerDisplay("Chauvet DJ")).toBe("Chauvet DJ");
    expect(normalizeManufacturerDisplay("")).toBe("");

    const detail = webSimGetCatalogFixtureDetail(
      "ofl/chauvet_dj/slimpar_pro_h_usb",
    );
    expect(detail).not.toBeNull();
    expect(detail!.expanded_modes).toHaveLength(2);
    expect(webSimGetCatalogFixtureDetail("nonexistent/id")).toBeNull();
  });

  it("compiles and round-trips every web-sim creator template cleanly", () => {
    const templates = webSimListCreatorTemplates();
    expect(templates.length).toBeGreaterThanOrEqual(5);
    for (const tpl of templates) {
      const spec = webSimGetCreatorTemplateSpec(tpl.id);
      const compiled = webSimCompileCreatorSpec(spec);
      expect(compiled.valid).toBe(true);
      expect(compiled.expanded_modes.length).toBeGreaterThanOrEqual(1);

      const reparsed = webSimParseOflToCreatorSpec(compiled.raw_json);
      expect(reparsed).not.toBeNull();
      expect(reparsed!.name).toBe(spec.name);
      const recompiled = webSimCompileCreatorSpec(reparsed!);
      expect(recompiled.valid).toBe(true);
    }
    expect(webSimParseOflToCreatorSpec("{ invalid")).toBeNull();
    expect(deriveFixtureSlug("  My Bar!  ")).toBe("my_bar");
    expect(deriveFixtureSlug("!!!", "fallback_slug")).toBe("fallback_slug");
  });

  it("allows unbounded 2D shader gizmo half-extents above 2.0 while preserving 0.05 min and finite guard", () => {
    expect(resolveGizmoHalfExtents(1.0, 4.75, 3.25)).toEqual([4.75, 3.25]);
    expect(resolveGizmoHalfExtents(1.0, 0.01, -5)).toEqual([0.05, 0.05]);
    const [nanX, infY] = resolveGizmoHalfExtents(1.0, Number.NaN, Number.POSITIVE_INFINITY);
    expect(nanX).toBeGreaterThanOrEqual(0.05);
    expect(infY).toBeGreaterThanOrEqual(0.05);

    const wideBounds = computeTargetGizmoBounds({
      compiledCells: [
        { fixture_index: 0, fixture_id: "fx_1", cell_index: 0, pixel_key: "0", canvas_xy: [-3.5, 0] },
        { fixture_index: 0, fixture_id: "fx_1", cell_index: 1, pixel_key: "1", canvas_xy: [3.5, 2.5] },
      ],
      patch: [
        {
          id: "fx_1",
          profile: "standard/rlcv3.json",
          mode: "73ch",
          name: "Wide Tube",
          universe: 1,
          address: 1,
          channel_count: 73,
          grid_pos: { x: 0, y: 1.25, rotation: 0, scale_x: 7.0, scale_y: 2.5 },
          calibration: { gamma: 2.2, min_dimmer_dmx: 0, max_dimmer_dmx: 255, white_mode: "replace", white_gain: 1.0 },
        },
      ],
      groups: [],
      targetGroup: "all",
    });
    expect(wideBounds.boxHalfX).toBeGreaterThan(3.5);
    expect(wideBounds.boxHalfY).toBeGreaterThan(1.2);
  });
});
