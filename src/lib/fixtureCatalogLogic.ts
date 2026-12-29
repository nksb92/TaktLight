import {
  type ChannelRole,
  type ExpandedFixtureMode,
  type FixtureDetail,
  type FixtureSummary,
  type SchemaValidationIssue,
  sanitizeSlug,
  validateAndExpandOflLocally,
} from "./oflBuilder";

export type FixtureSource = "standard" | "user_local" | "ofl" | "qlcplus";

export interface CatalogModeSummary {
  name: string;
  short_name: string;
  channel_count: number;
  cell_count: number;
}

export interface UnifiedFixtureSearchItem {
  id: string;
  source: FixtureSource;
  manufacturer: string;
  name: string;
  short_name: string;
  categories: string[];
  pixel_count: number;
  min_channels: number;
  max_channels: number;
  modes: CatalogModeSummary[];
  in_project: boolean;
  project_fixture_id?: string | null;
}

export interface CatalogSearchQuery {
  query?: string;
  source?:
    | "all"
    | "project"
    | "standard"
    | "custom"
    | "user_local"
    | "ofl"
    | "qlcplus";
  category?: string;
  min_channels?: number | null;
  max_channels?: number | null;
  favorites_only?: boolean;
  favorite_ids?: string[];
  only_ids?: string[];
  limit?: number;
  offset?: number;
}

export interface CatalogStats {
  ofl_count: number;
  qlcplus_count: number;
  project_count: number;
  manufacturer_count: number;
}

export interface CatalogSearchResult {
  total: number;
  items: UnifiedFixtureSearchItem[];
  available_categories: string[];
  stats: CatalogStats;
}

export interface ImportedFixtureDto {
  detail: FixtureDetail;
  source_format: string;
}

export type CreatorChannelRole =
  | { kind: "intensity" }
  | { kind: "color_intensity"; color: string }
  | { kind: "shutter_strobe" }
  | { kind: "wheel_slot"; wheel_name: string }
  | { kind: "pan" }
  | { kind: "tilt" }
  | { kind: "zoom" }
  | { kind: "focus" }
  | { kind: "iris" }
  | { kind: "frost" }
  | { kind: "gobo_wheel"; wheel_name: string }
  | { kind: "gobo_rotation" }
  | { kind: "prism" }
  | { kind: "prism_rotation" }
  | { kind: "speed" }
  | { kind: "maintenance" }
  | { kind: "effect" }
  | { kind: "no_function" }
  | { kind: "generic" };

export interface CreatorCapabilityRange {
  dmx_start: number;
  dmx_end: number;
  cap_type: string;
  shutter_effect?: string | null;
  random_timing?: boolean | null;
  speed_start?: string | null;
  speed_end?: string | null;
  wheel?: string | null;
  slot_number?: number | null;
  comment?: string | null;
}

export interface CreatorWheelSlotSpec {
  slot_type:
    | "Open"
    | "Closed"
    | "Color"
    | "Gobo"
    | "Prism"
    | "Frost"
    | "Iris";
  name: string;
  color_hex?: string | null;
}

export interface CreatorWheelSpec {
  name: string;
  slots: CreatorWheelSlotSpec[];
}

export interface CreatorChannelSpec {
  name: string;
  role: CreatorChannelRole;
  default_value: number;
  is_16bit: boolean;
  fine_alias?: string | null;
  is_template: boolean;
  capabilities: CreatorCapabilityRange[];
}

export type CreatorModeEntry =
  | { kind: "channel"; name: string }
  | {
      kind: "matrix_block";
      repeat_for: string;
      channel_order: "perPixel" | "perChannel";
      template_channels: string[];
    };

export interface CreatorModeSpec {
  name: string;
  short_name: string;
  entries: CreatorModeEntry[];
}

export interface CreatorMatrixSpec {
  enabled: boolean;
  pixel_count: [number, number, number];
  channel_order: "perPixel" | "perChannel";
  repeat_for: string;
}

export interface FixtureCreatorSpec {
  name: string;
  short_name: string;
  categories: string[];
  author: string;
  create_date: string;
  last_modify_date: string;
  matrix?: CreatorMatrixSpec | null;
  wheels: CreatorWheelSpec[];
  channels: CreatorChannelSpec[];
  modes: CreatorModeSpec[];
}

export interface CompiledCreatorFixture {
  valid: boolean;
  raw_json: string;
  issues: SchemaValidationIssue[];
  expanded_modes: ExpandedFixtureMode[];
  pixel_count: number;
}

export interface CreatorTemplateInfo {
  id: string;
  name: string;
  category: string;
  description: string;
}

export interface PatchHandoffPreset {
  profileId: string;
  modeName?: string;
  aliasPrefix?: string;
  defaultGroupName?: string;
}

export const FAVORITE_FIXTURES_STORAGE_KEY = "taktlight.favoriteFixtures.v1";
export const AI_BANNER_DISMISSED_STORAGE_KEY =
  "taktlight.aiFixtureBannerDismissed.v1";

export function loadFavoriteFixtureIds(): string[] {
  try {
    if (typeof window === "undefined" || !window.localStorage) return [];
    const raw = window.localStorage.getItem(FAVORITE_FIXTURES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
  } catch {
    return [];
  }
}

export function saveFavoriteFixtureIds(ids: string[]): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      FAVORITE_FIXTURES_STORAGE_KEY,
      JSON.stringify(Array.from(new Set(ids))),
    );
  } catch {
    // Ignore storage quota/sandbox failures
  }
}

export function loadAiBannerDismissed(): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) return false;
    return (
      window.localStorage.getItem(AI_BANNER_DISMISSED_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

export function saveAiBannerDismissed(dismissed: boolean): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      AI_BANNER_DISMISSED_STORAGE_KEY,
      dismissed ? "1" : "0",
    );
  } catch {
    // Ignore
  }
}

const CANONICAL_MANUFACTURER_DISPLAY: Record<string, string> = {
  adj: "ADJ",
  "american dj": "American DJ",
  ayrton: "Ayrton",
  beamz: "BeamZ",
  cameo: "Cameo",
  "cameo light": "Cameo",
  "chauvet dj": "Chauvet DJ",
  "chauvet professional": "Chauvet Professional",
  "clay paky": "Clay Paky",
  dts: "DTS",
  elation: "Elation",
  etc: "ETC",
  etec: "ETEC",
  eurolite: "Eurolite",
  futurelight: "Futurelight",
  glp: "GLP",
  "jb-lighting": "JB-Lighting",
  lanta: "Lanta",
  lightmaxx: "LightmaXX",
  martin: "Martin",
  prolights: "Prolights",
  robe: "Robe",
  sgm: "SGM",
  showtec: "Showtec",
  stairville: "Stairville",
  "taktlight standard": "TaktLight Standard",
  varytec: "Varytec",
};

const SEARCH_TOKEN_ALIASES: Record<string, string[]> = {
  adj: ["american dj"],
  mh: ["moving head"],
  glp: ["german light products"],
  jb: ["jb-lighting"],
};

export function normalizeManufacturerDisplay(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const canonical = CANONICAL_MANUFACTURER_DISPLAY[trimmed.toLowerCase()];
  if (canonical) return canonical;
  if (/[A-Z]/.test(trimmed)) return trimmed;
  return trimmed.replace(/(^|[\s\-/_])([a-z])/g, (_, sep: string, ch: string) => {
    return `${sep}${ch.toUpperCase()}`;
  });
}

function tokenMatchesHaystack(haystack: string, token: string): boolean {
  if (haystack.includes(token)) return true;
  const aliases = SEARCH_TOKEN_ALIASES[token];
  return aliases ? aliases.some((alias) => haystack.includes(alias)) : false;
}

export function formatFixtureSourceBadge(source: FixtureSource): {
  label: string;
  className: string;
} {
  switch (source) {
    case "standard":
      return {
        label: "STD",
        className: "border-steel bg-ink text-mist",
      };
    case "user_local":
      return {
        label: "CUSTOM",
        className: "border-ember/60 bg-ember/15 text-frost",
      };
    case "ofl":
      return {
        label: "OFL",
        className: "border-steel bg-pitch text-fog",
      };
    case "qlcplus":
      return {
        label: "QLC+",
        className: "border-steel bg-pitch text-fog",
      };
    default:
      return {
        label: String(source).toUpperCase(),
        className: "border-steel bg-pitch text-fog",
      };
  }
}

export function formatChannelRoleLabel(role: ChannelRole): string {
  switch (role.kind) {
    case "intensity":
      return "Intensity";
    case "color_intensity":
      return `Color: ${role.color}`;
    case "shutter_strobe":
      return `Shutter / Strobe (${role.capabilities.length})`;
    case "wheel_slot":
      return `Color Wheel (${role.slots.length} slots)`;
    case "pan":
      return "Pan";
    case "tilt":
      return "Tilt";
    case "zoom":
      return "Zoom";
    case "focus":
      return "Focus";
    case "iris":
      return "Iris";
    case "frost":
      return "Frost";
    case "gobo_wheel":
      return `Gobo Wheel (${role.slots.length} slots)`;
    case "gobo_rotation":
      return "Gobo Rotation";
    case "prism":
      return "Prism";
    case "prism_rotation":
      return "Prism Rotation";
    case "fine_alias":
      return `16-bit Fine (${role.parent_channel_name})`;
    case "unmapped":
      return role.capability_type || "Generic";
  }
}

// ---------- Lightweight Web Simulation Fallbacks (Vite dev / Vitest without Tauri) ----------

interface WebSimCatalogProfile {
  id: string;
  source: "ofl" | "qlcplus";
  manufacturer: string;
  rawJson: string;
}

const WEB_SIM_CATALOG_PROFILES: WebSimCatalogProfile[] = [
  {
    id: "ofl/chauvet_dj/slimpar_pro_h_usb",
    source: "ofl",
    manufacturer: "Chauvet DJ",
    rawJson: JSON.stringify(
      {
        $schema:
          "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
        name: "Chauvet DJ SlimPAR Pro H USB",
        shortName: "SlimPARProH",
        categories: ["Color Changer"],
        meta: {
          authors: ["Open Fixture Library"],
          createDate: "2024-01-01",
          lastModifyDate: "2024-01-01",
        },
        availableChannels: {
          Dimmer: { defaultValue: 0, capability: { type: "Intensity" } },
          Red: {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "Red" },
          },
          Green: {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "Green" },
          },
          Blue: {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "Blue" },
          },
          Amber: {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "Amber" },
          },
          White: {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "White" },
          },
          UV: {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "UV" },
          },
        },
        modes: [
          {
            name: "7ch RGBAW+UV+D",
            shortName: "7ch",
            channels: [
              "Dimmer",
              "Red",
              "Green",
              "Blue",
              "Amber",
              "White",
              "UV",
            ],
          },
          {
            name: "6ch RGBAW+UV",
            shortName: "6ch",
            channels: ["Red", "Green", "Blue", "Amber", "White", "UV"],
          },
        ],
      },
      null,
      2,
    ),
  },
  {
    id: "qlcplus/stairville/mh_x25_led_spot",
    source: "qlcplus",
    manufacturer: "Stairville",
    rawJson: JSON.stringify(
      {
        $schema:
          "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
        name: "Stairville MH-x25 LED Spot",
        shortName: "MH-x25",
        categories: ["Moving Head"],
        meta: {
          authors: ["QLC+ Community"],
          createDate: "2024-01-01",
          lastModifyDate: "2024-01-01",
        },
        availableChannels: {
          Pan: {
            defaultValue: 128,
            fineChannelAliases: ["Pan fine"],
            capability: { type: "Pan" },
          },
          Tilt: {
            defaultValue: 128,
            fineChannelAliases: ["Tilt fine"],
            capability: { type: "Tilt" },
          },
          Dimmer: { defaultValue: 0, capability: { type: "Intensity" } },
          Shutter: {
            defaultValue: 10,
            capabilities: [
              {
                dmxRange: [0, 7],
                type: "ShutterStrobe",
                shutterEffect: "Closed",
              },
              {
                dmxRange: [8, 15],
                type: "ShutterStrobe",
                shutterEffect: "Open",
              },
              {
                dmxRange: [16, 255],
                type: "ShutterStrobe",
                shutterEffect: "Strobe",
                speedStart: "1Hz",
                speedEnd: "20Hz",
              },
            ],
          },
        },
        modes: [
          {
            name: "6ch Pro",
            shortName: "6ch",
            channels: [
              "Pan",
              "Pan fine",
              "Tilt",
              "Tilt fine",
              "Dimmer",
              "Shutter",
            ],
          },
          {
            name: "4ch Basic",
            shortName: "4ch",
            channels: ["Pan", "Tilt", "Dimmer", "Shutter"],
          },
        ],
      },
      null,
      2,
    ),
  },
  {
    id: "qlcplus/eurolite/led_bar_8_qcl",
    source: "qlcplus",
    manufacturer: "Eurolite",
    rawJson: JSON.stringify(
      {
        $schema:
          "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
        name: "Eurolite LED Bar-8 QCL RGBW",
        shortName: "Bar8QCL",
        categories: ["Pixel Bar"],
        meta: {
          authors: ["QLC+ Community"],
          createDate: "2024-01-01",
          lastModifyDate: "2024-01-01",
        },
        matrix: { pixelCount: [8, 1, 1], pixelGroups: { All: "all" } },
        availableChannels: {
          Dimmer: { defaultValue: 0, capability: { type: "Intensity" } },
        },
        templateChannels: {
          "Red $pixelKey": {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "Red" },
          },
          "Green $pixelKey": {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "Green" },
          },
          "Blue $pixelKey": {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "Blue" },
          },
          "White $pixelKey": {
            defaultValue: 0,
            capability: { type: "ColorIntensity", color: "White" },
          },
        },
        modes: [
          {
            name: "33ch Pixel",
            shortName: "33ch",
            channels: [
              "Dimmer",
              {
                insert: "matrixChannels",
                repeatFor: "eachPixelABC",
                channelOrder: "perPixel",
                templateChannels: [
                  "Red $pixelKey",
                  "Green $pixelKey",
                  "Blue $pixelKey",
                  "White $pixelKey",
                ],
              },
            ],
          },
        ],
      },
      null,
      2,
    ),
  },
];

const webSimCatalogDetailCache = new Map<string, FixtureDetail>();

export function webSimGetCatalogFixtureDetail(id: string): FixtureDetail | null {
  const cached = webSimCatalogDetailCache.get(id);
  if (cached) return cached;
  const entry = WEB_SIM_CATALOG_PROFILES.find((p) => p.id === id);
  if (!entry) return null;
  const val = validateAndExpandOflLocally(entry.rawJson);
  if (!val.valid) return null;
  const parsed = JSON.parse(entry.rawJson) as {
    name: string;
    shortName?: string;
    categories: string[];
  };
  const detail: FixtureDetail = {
    summary: {
      id: entry.id,
      name: parsed.name,
      short_name: parsed.shortName ?? parsed.name,
      origin: "user_local",
      categories: parsed.categories,
      pixel_count: val.pixel_count,
      modes: val.expanded_modes.map((m: ExpandedFixtureMode) => ({
        name: m.name,
        short_name: m.short_name,
        channel_count: m.channel_count,
        cell_count: m.cells.length,
      })),
    },
    raw_json: entry.rawJson,
    expanded_modes: val.expanded_modes,
  };
  webSimCatalogDetailCache.set(id, detail);
  return detail;
}

export function webSimSearchFixtureDatabase(
  projectSummaries: FixtureSummary[],
  params: CatalogSearchQuery,
): CatalogSearchResult {
  const tokens = (params.query ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const sourceFilter = (params.source ?? "all").toLowerCase();
  const catFilter = (params.category ?? "").trim().toLowerCase();
  const favSet = new Set(params.favorite_ids ?? []);
  const onlySet =
    params.only_ids !== undefined ? new Set(params.only_ids) : null;

  const projByName = new Map<string, string>();
  for (const s of projectSummaries) {
    projByName.set(s.name.toLowerCase(), s.id);
  }

  const allItems: UnifiedFixtureSearchItem[] = [];
  const allCats = new Set<string>();

  for (const s of projectSummaries) {
    for (const c of s.categories) allCats.add(c);
    const minCh = Math.min(...s.modes.map((m) => m.channel_count), 1);
    const maxCh = Math.max(...s.modes.map((m) => m.channel_count), 1);
    allItems.push({
      id: s.id,
      source: s.origin === "standard" ? "standard" : "user_local",
      manufacturer:
        s.origin === "standard" ? "TaktLight Standard" : "Custom / Project",
      name: s.name,
      short_name: s.short_name,
      categories: s.categories,
      pixel_count: s.pixel_count,
      min_channels: minCh,
      max_channels: maxCh,
      modes: s.modes,
      in_project: true,
      project_fixture_id: s.id,
    });
  }

  for (const entry of WEB_SIM_CATALOG_PROFILES) {
    if (allItems.some((existing) => existing.id === entry.id)) continue;
    const detail = webSimGetCatalogFixtureDetail(entry.id);
    if (!detail) continue;
    for (const c of detail.summary.categories) allCats.add(c);
    const minCh = Math.min(
      ...detail.summary.modes.map((m) => m.channel_count),
      1,
    );
    const maxCh = Math.max(
      ...detail.summary.modes.map((m) => m.channel_count),
      1,
    );
    const projId = projByName.get(detail.summary.name.toLowerCase()) ?? null;
    allItems.push({
      id: entry.id,
      source: entry.source,
      manufacturer: normalizeManufacturerDisplay(entry.manufacturer),
      name: detail.summary.name,
      short_name: detail.summary.short_name,
      categories: detail.summary.categories,
      pixel_count: detail.summary.pixel_count,
      min_channels: minCh,
      max_channels: maxCh,
      modes: detail.summary.modes,
      in_project: projId !== null,
      project_fixture_id: projId,
    });
  }

  const filtered = allItems.filter((item) => {
    if (onlySet !== null && !onlySet.has(item.id)) {
      return false;
    }
    if (
      sourceFilter === "project" &&
      item.source !== "standard" &&
      item.source !== "user_local"
    ) {
      return false;
    }
    if (sourceFilter === "standard" && item.source !== "standard") {
      return false;
    }
    if (
      (sourceFilter === "custom" || sourceFilter === "user_local") &&
      item.source !== "user_local"
    ) {
      return false;
    }
    if (sourceFilter === "ofl" && item.source !== "ofl") return false;
    if (sourceFilter === "qlcplus" && item.source !== "qlcplus") return false;
    if (params.favorites_only && !favSet.has(item.id)) return false;
    if (catFilter && catFilter !== "all") {
      if (!item.categories.some((c) => c.toLowerCase() === catFilter)) {
        return false;
      }
    }
    if (
      typeof params.min_channels === "number" &&
      item.max_channels < params.min_channels
    ) {
      return false;
    }
    if (
      typeof params.max_channels === "number" &&
      item.min_channels > params.max_channels
    ) {
      return false;
    }
    if (tokens.length > 0) {
      const hay =
        `${item.manufacturer} ${item.name} ${item.categories.join(" ")}`.toLowerCase();
      if (!tokens.every((t) => tokenMatchesHaystack(hay, t))) return false;
    }
    return true;
  });

  // Always pin matching ★ Favorites ahead of non-favorites (when browsing and when searching)
  filtered.sort((a, b) => {
    const aFav = favSet.has(a.id) ? 0 : 1;
    const bFav = favSet.has(b.id) ? 0 : 1;
    return aFav - bFav;
  });

  const offset = params.offset ?? 0;
  const limit = params.limit ?? 60;
  return {
    total: filtered.length,
    items: filtered.slice(offset, offset + limit),
    available_categories: Array.from(allCats).sort(),
    stats: {
      ofl_count: WEB_SIM_CATALOG_PROFILES.filter((p) => p.source === "ofl")
        .length,
      qlcplus_count: WEB_SIM_CATALOG_PROFILES.filter(
        (p) => p.source === "qlcplus",
      ).length,
      project_count: projectSummaries.length,
      manufacturer_count: new Set(
        WEB_SIM_CATALOG_PROFILES.map((p) => p.manufacturer),
      ).size,
    },
  };
}

export function webSimListCreatorTemplates(): CreatorTemplateInfo[] {
  return [
    {
      id: "rgb_par",
      name: "RGBW Wash / Par",
      category: "Color Changer",
      description: "Dimmer, Strobe, Red, Green, Blue, White (6ch + 4ch modes)",
    },
    {
      id: "pixel_bar_8",
      name: "8-Cell RGBW Pixel Bar",
      category: "Pixel Bar",
      description: "Master Dimmer, Strobe + 8× RGBW matrix cells",
    },
    {
      id: "moving_head_spot",
      name: "Moving Head Spot (16-bit)",
      category: "Moving Head",
      description: "16-bit Pan/Tilt, Dimmer, Strobe, Color Wheel, Gobo, Zoom, Focus, Prism",
    },
    {
      id: "strobe_2ch",
      name: "2ch Strobe / Blinder",
      category: "Strobe",
      description: "Dimmer + hardware ShutterStrobe channel",
    },
    {
      id: "dimmer_1ch",
      name: "1ch Dimmer / Hazer",
      category: "Dimmer",
      description: "Single Intensity channel",
    },
    {
      id: "blank",
      name: "Blank Custom Fixture",
      category: "Color Changer",
      description: "Minimal 1ch starting slate for full manual authoring",
    },
  ];
}

export function webSimGetCreatorTemplateSpec(
  templateId: string,
): FixtureCreatorSpec {
  const date = "2026-12-27";
  const defaultStrobeCaps: CreatorCapabilityRange[] = [
    {
      dmx_start: 0,
      dmx_end: 7,
      cap_type: "ShutterStrobe",
      shutter_effect: "Closed",
    },
    {
      dmx_start: 8,
      dmx_end: 15,
      cap_type: "ShutterStrobe",
      shutter_effect: "Open",
    },
    {
      dmx_start: 16,
      dmx_end: 255,
      cap_type: "ShutterStrobe",
      shutter_effect: "Strobe",
      speed_start: "1Hz",
      speed_end: "20Hz",
    },
  ];

  if (templateId === "pixel_bar_8") {
    return {
      name: "Custom 8-Cell RGBW Bar",
      short_name: "Bar8RGBW",
      categories: ["Pixel Bar", "Color Changer"],
      author: "TaktLight User",
      create_date: date,
      last_modify_date: date,
      matrix: {
        enabled: true,
        pixel_count: [8, 1, 1],
        channel_order: "perPixel",
        repeat_for: "eachPixelABC",
      },
      wheels: [],
      channels: [
        {
          name: "Master Dimmer",
          role: { kind: "intensity" },
          default_value: 0,
          is_16bit: false,
          is_template: false,
          capabilities: [],
        },
        {
          name: "Strobe",
          role: { kind: "shutter_strobe" },
          default_value: 10,
          is_16bit: false,
          is_template: false,
          capabilities: defaultStrobeCaps,
        },
        {
          name: "Red $pixelKey",
          role: { kind: "color_intensity", color: "Red" },
          default_value: 0,
          is_16bit: false,
          is_template: true,
          capabilities: [],
        },
        {
          name: "Green $pixelKey",
          role: { kind: "color_intensity", color: "Green" },
          default_value: 0,
          is_16bit: false,
          is_template: true,
          capabilities: [],
        },
        {
          name: "Blue $pixelKey",
          role: { kind: "color_intensity", color: "Blue" },
          default_value: 0,
          is_16bit: false,
          is_template: true,
          capabilities: [],
        },
        {
          name: "White $pixelKey",
          role: { kind: "color_intensity", color: "White" },
          default_value: 0,
          is_16bit: false,
          is_template: true,
          capabilities: [],
        },
      ],
      modes: [
        {
          name: "34ch Pixel Mode",
          short_name: "34ch",
          entries: [
            { kind: "channel", name: "Master Dimmer" },
            { kind: "channel", name: "Strobe" },
            {
              kind: "matrix_block",
              repeat_for: "eachPixelABC",
              channel_order: "perPixel",
              template_channels: [
                "Red $pixelKey",
                "Green $pixelKey",
                "Blue $pixelKey",
                "White $pixelKey",
              ],
            },
          ],
        },
      ],
    };
  }

  if (templateId === "moving_head_spot") {
    return {
      name: "Custom Moving Head Spot",
      short_name: "MHSpot",
      categories: ["Moving Head"],
      author: "TaktLight User",
      create_date: date,
      last_modify_date: date,
      matrix: null,
      wheels: [
        {
          name: "Color Wheel",
          slots: [
            { slot_type: "Open", name: "Open White", color_hex: "#FFFFFF" },
            { slot_type: "Color", name: "Red", color_hex: "#FF0000" },
            { slot_type: "Color", name: "Amber", color_hex: "#FF6600" },
            { slot_type: "Color", name: "Cobalt Blue", color_hex: "#2255AA" },
          ],
        },
      ],
      channels: [
        {
          name: "Pan",
          role: { kind: "pan" },
          default_value: 128,
          is_16bit: true,
          fine_alias: "Pan fine",
          is_template: false,
          capabilities: [],
        },
        {
          name: "Tilt",
          role: { kind: "tilt" },
          default_value: 128,
          is_16bit: true,
          fine_alias: "Tilt fine",
          is_template: false,
          capabilities: [],
        },
        {
          name: "Dimmer",
          role: { kind: "intensity" },
          default_value: 0,
          is_16bit: false,
          is_template: false,
          capabilities: [],
        },
        {
          name: "Shutter",
          role: { kind: "shutter_strobe" },
          default_value: 10,
          is_16bit: false,
          is_template: false,
          capabilities: defaultStrobeCaps,
        },
        {
          name: "Color Wheel",
          role: { kind: "wheel_slot", wheel_name: "Color Wheel" },
          default_value: 0,
          is_16bit: false,
          is_template: false,
          capabilities: [],
        },
        {
          name: "Zoom",
          role: { kind: "zoom" },
          default_value: 128,
          is_16bit: false,
          is_template: false,
          capabilities: [],
        },
      ],
      modes: [
        {
          name: "8ch Pro",
          short_name: "8ch",
          entries: [
            { kind: "channel", name: "Pan" },
            { kind: "channel", name: "Pan fine" },
            { kind: "channel", name: "Tilt" },
            { kind: "channel", name: "Tilt fine" },
            { kind: "channel", name: "Dimmer" },
            { kind: "channel", name: "Shutter" },
            { kind: "channel", name: "Color Wheel" },
            { kind: "channel", name: "Zoom" },
          ],
        },
      ],
    };
  }

  if (templateId === "strobe_2ch") {
    return {
      name: "Custom Strobe 2ch",
      short_name: "Strobe2",
      categories: ["Strobe"],
      author: "TaktLight User",
      create_date: date,
      last_modify_date: date,
      matrix: null,
      wheels: [],
      channels: [
        {
          name: "Dimmer",
          role: { kind: "intensity" },
          default_value: 0,
          is_16bit: false,
          is_template: false,
          capabilities: [],
        },
        {
          name: "Strobe",
          role: { kind: "shutter_strobe" },
          default_value: 10,
          is_16bit: false,
          is_template: false,
          capabilities: defaultStrobeCaps,
        },
      ],
      modes: [
        {
          name: "2ch Strobe",
          short_name: "2ch",
          entries: [
            { kind: "channel", name: "Dimmer" },
            { kind: "channel", name: "Strobe" },
          ],
        },
      ],
    };
  }

  if (templateId === "dimmer_1ch" || templateId === "blank") {
    return {
      name: templateId === "blank" ? "Custom Fixture" : "Custom Dimmer 1ch",
      short_name: templateId === "blank" ? "Custom" : "Dim1",
      categories: [templateId === "blank" ? "Color Changer" : "Dimmer"],
      author: "TaktLight User",
      create_date: date,
      last_modify_date: date,
      matrix: null,
      wheels: [],
      channels: [
        {
          name: "Dimmer",
          role: { kind: "intensity" },
          default_value: 0,
          is_16bit: false,
          is_template: false,
          capabilities: [],
        },
      ],
      modes: [
        {
          name: "1ch Mode",
          short_name: "1ch",
          entries: [{ kind: "channel", name: "Dimmer" }],
        },
      ],
    };
  }

  return {
    name: "Custom RGBW Wash",
    short_name: "RGBWWash",
    categories: ["Color Changer"],
    author: "TaktLight User",
    create_date: date,
    last_modify_date: date,
    matrix: null,
    wheels: [],
    channels: [
      {
        name: "Dimmer",
        role: { kind: "intensity" },
        default_value: 0,
        is_16bit: false,
        is_template: false,
        capabilities: [],
      },
      {
        name: "Strobe",
        role: { kind: "shutter_strobe" },
        default_value: 10,
        is_16bit: false,
        is_template: false,
        capabilities: defaultStrobeCaps,
      },
      {
        name: "Red",
        role: { kind: "color_intensity", color: "Red" },
        default_value: 0,
        is_16bit: false,
        is_template: false,
        capabilities: [],
      },
      {
        name: "Green",
        role: { kind: "color_intensity", color: "Green" },
        default_value: 0,
        is_16bit: false,
        is_template: false,
        capabilities: [],
      },
      {
        name: "Blue",
        role: { kind: "color_intensity", color: "Blue" },
        default_value: 0,
        is_16bit: false,
        is_template: false,
        capabilities: [],
      },
      {
        name: "White",
        role: { kind: "color_intensity", color: "White" },
        default_value: 0,
        is_16bit: false,
        is_template: false,
        capabilities: [],
      },
    ],
    modes: [
      {
        name: "6ch RGBW+DS",
        short_name: "6ch",
        entries: [
          { kind: "channel", name: "Dimmer" },
          { kind: "channel", name: "Strobe" },
          { kind: "channel", name: "Red" },
          { kind: "channel", name: "Green" },
          { kind: "channel", name: "Blue" },
          { kind: "channel", name: "White" },
        ],
      },
      {
        name: "4ch RGBW",
        short_name: "4ch",
        entries: [
          { kind: "channel", name: "Red" },
          { kind: "channel", name: "Green" },
          { kind: "channel", name: "Blue" },
          { kind: "channel", name: "White" },
        ],
      },
    ],
  };
}

function buildWebSimChannelObj(
  ch: CreatorChannelSpec,
  wheels: CreatorWheelSpec[],
): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    defaultValue: Math.max(0, Math.min(255, Math.round(ch.default_value || 0))),
  };
  if (ch.is_16bit) {
    obj.fineChannelAliases = [
      ch.fine_alias?.trim() ? ch.fine_alias.trim() : `${ch.name} fine`,
    ];
  }
  if (ch.capabilities.length > 0) {
    obj.capabilities = ch.capabilities.map((c) => {
      const m: Record<string, unknown> = {
        dmxRange: [c.dmx_start, c.dmx_end],
        type: c.cap_type,
      };
      if (c.shutter_effect) m.shutterEffect = c.shutter_effect;
      if (c.random_timing) m.randomTiming = true;
      if (c.speed_start) m.speedStart = c.speed_start;
      if (c.speed_end) m.speedEnd = c.speed_end;
      if (c.wheel) m.wheel = c.wheel;
      if (typeof c.slot_number === "number") m.slotNumber = c.slot_number;
      if (c.comment) m.comment = c.comment;
      return m;
    });
    return obj;
  }

  switch (ch.role.kind) {
    case "intensity":
      obj.capability = { type: "Intensity" };
      break;
    case "color_intensity":
      obj.capability = { type: "ColorIntensity", color: ch.role.color };
      break;
    case "shutter_strobe":
      obj.capabilities = [
        { dmxRange: [0, 7], type: "ShutterStrobe", shutterEffect: "Closed" },
        { dmxRange: [8, 15], type: "ShutterStrobe", shutterEffect: "Open" },
        {
          dmxRange: [16, 255],
          type: "ShutterStrobe",
          shutterEffect: "Strobe",
          speedStart: "1Hz",
          speedEnd: "20Hz",
        },
      ];
      break;
    case "wheel_slot":
    case "gobo_wheel": {
      const wName = ch.role.wheel_name;
      const wheel = wheels.find((w) => w.name === wName);
      const count = Math.max(1, wheel?.slots.length ?? 1);
      const step = Math.max(1, Math.floor(256 / count));
      obj.capabilities = Array.from({ length: count }, (_, idx) => ({
        dmxRange: [
          Math.min(255, idx * step),
          idx === count - 1 ? 255 : Math.min(255, (idx + 1) * step - 1),
        ],
        type: "WheelSlot",
        wheel: wName,
        slotNumber: idx + 1,
      }));
      break;
    }
    case "pan":
      obj.capability = { type: "Pan" };
      break;
    case "tilt":
      obj.capability = { type: "Tilt" };
      break;
    case "zoom":
      obj.capability = { type: "Zoom" };
      break;
    case "focus":
      obj.capability = { type: "Focus" };
      break;
    case "iris":
      obj.capability = { type: "Iris" };
      break;
    case "frost":
      obj.capability = { type: "Frost" };
      break;
    case "gobo_rotation":
      obj.capability = { type: "WheelRotation" };
      break;
    case "prism":
      obj.capability = { type: "Prism" };
      break;
    case "prism_rotation":
      obj.capability = { type: "PrismRotation" };
      break;
    case "speed":
      obj.capability = { type: "Speed" };
      break;
    case "maintenance":
      obj.capability = { type: "Maintenance" };
      break;
    case "effect":
      obj.capability = { type: "Effect" };
      break;
    case "no_function":
      obj.capability = { type: "NoFunction" };
      break;
    default:
      obj.capability = { type: "Generic" };
  }
  return obj;
}

export function webSimCompileCreatorSpec(
  spec: FixtureCreatorSpec,
): CompiledCreatorFixture {
  const availableChannels: Record<string, unknown> = {};
  const templateChannels: Record<string, unknown> = {};
  for (const ch of spec.channels) {
    const nm = ch.name.trim();
    if (!nm) continue;
    const built = buildWebSimChannelObj(ch, spec.wheels);
    if (ch.is_template || nm.includes("$pixelKey")) {
      templateChannels[nm] = built;
    } else {
      availableChannels[nm] = built;
    }
  }

  const wheelsObj: Record<string, unknown> = {};
  for (const w of spec.wheels) {
    if (!w.name.trim() || w.slots.length === 0) continue;
    wheelsObj[w.name.trim()] = {
      slots: w.slots.map((s) => ({
        type: s.slot_type,
        name: s.name || "Slot",
        ...(s.slot_type === "Color"
          ? { colors: [s.color_hex || "#FFFFFF"] }
          : {}),
      })),
    };
  }

  const root: Record<string, unknown> = {
    $schema:
      "https://raw.githubusercontent.com/OpenLightingProject/open-fixture-library/master/schemas/fixture.json",
    name: spec.name.trim() || "Custom Fixture",
    shortName: spec.short_name.trim() || spec.name.trim() || "Custom",
    categories:
      spec.categories.length > 0 ? spec.categories : ["Color Changer"],
    meta: {
      authors: [spec.author.trim() || "TaktLight User"],
      createDate: spec.create_date || "2026-12-27",
      lastModifyDate: spec.last_modify_date || "2026-12-27",
    },
  };
  if (spec.matrix?.enabled) {
    root.matrix = {
      pixelCount: [
        Math.max(1, spec.matrix.pixel_count[0] || 1),
        Math.max(1, spec.matrix.pixel_count[1] || 1),
        Math.max(1, spec.matrix.pixel_count[2] || 1),
      ],
      pixelGroups: { All: "all" },
    };
  }
  if (Object.keys(wheelsObj).length > 0) root.wheels = wheelsObj;
  if (Object.keys(availableChannels).length > 0)
    root.availableChannels = availableChannels;
  if (Object.keys(templateChannels).length > 0)
    root.templateChannels = templateChannels;
  root.modes = spec.modes.map((m) => ({
    name: m.name.trim() || "Default",
    ...(m.short_name.trim() ? { shortName: m.short_name.trim() } : {}),
    channels: m.entries.map((e) =>
      e.kind === "channel"
        ? e.name
        : {
            insert: "matrixChannels",
            repeatFor: e.repeat_for || "eachPixelABC",
            channelOrder: e.channel_order,
            templateChannels: e.template_channels,
          },
    ),
  }));

  const raw_json = JSON.stringify(root, null, 2);
  const val = validateAndExpandOflLocally(raw_json);
  return {
    valid: val.valid,
    raw_json,
    issues: val.issues,
    expanded_modes: val.expanded_modes,
    pixel_count: val.pixel_count,
  };
}

export function webSimParseOflToCreatorSpec(
  rawJson: string,
): FixtureCreatorSpec | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const avail = (parsed.availableChannels ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    const tmpl = (parsed.templateChannels ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    const wheelsRaw = (parsed.wheels ?? {}) as Record<
      string,
      { slots?: Array<Record<string, unknown>> }
    >;
    const wheels: CreatorWheelSpec[] = Object.entries(wheelsRaw).map(
      ([wName, w]) => ({
        name: wName,
        slots: (w.slots ?? []).map((s) => ({
          slot_type: (s.type as CreatorWheelSlotSpec["slot_type"]) || "Color",
          name: typeof s.name === "string" ? s.name : "Slot",
          color_hex:
            Array.isArray(s.colors) && typeof s.colors[0] === "string"
              ? s.colors[0]
              : null,
        })),
      }),
    );

    const inferRole = (
      chObj: Record<string, unknown>,
    ): CreatorChannelRole => {
      const cap =
        (chObj.capability as Record<string, unknown> | undefined) ??
        (Array.isArray(chObj.capabilities)
          ? (chObj.capabilities[0] as Record<string, unknown>)
          : undefined);
      const t = typeof cap?.type === "string" ? cap.type : "Generic";
      switch (t) {
        case "Intensity":
          return { kind: "intensity" };
        case "ColorIntensity":
          return {
            kind: "color_intensity",
            color: typeof cap?.color === "string" ? cap.color : "Red",
          };
        case "ShutterStrobe":
          return { kind: "shutter_strobe" };
        case "Pan":
          return { kind: "pan" };
        case "Tilt":
          return { kind: "tilt" };
        case "Zoom":
          return { kind: "zoom" };
        case "Focus":
          return { kind: "focus" };
        case "Iris":
          return { kind: "iris" };
        case "Frost":
          return { kind: "frost" };
        case "Prism":
          return { kind: "prism" };
        case "PrismRotation":
          return { kind: "prism_rotation" };
        case "WheelRotation":
          return { kind: "gobo_rotation" };
        case "WheelSlot": {
          const wName =
            typeof cap?.wheel === "string"
              ? cap.wheel
              : wheels[0]?.name ?? "Color Wheel";
          const isGobo = wheels
            .find((w) => w.name === wName)
            ?.slots.some((s) => s.slot_type === "Gobo");
          return isGobo
            ? { kind: "gobo_wheel", wheel_name: wName }
            : { kind: "wheel_slot", wheel_name: wName };
        }
        case "Speed":
          return { kind: "speed" };
        case "Maintenance":
          return { kind: "maintenance" };
        case "Effect":
          return { kind: "effect" };
        case "NoFunction":
          return { kind: "no_function" };
        default:
          return { kind: "generic" };
      }
    };

    const mapCh = (
      name: string,
      chObj: Record<string, unknown>,
      is_template: boolean,
    ): CreatorChannelSpec => {
      const fines = Array.isArray(chObj.fineChannelAliases)
        ? (chObj.fineChannelAliases as string[])
        : [];
      const caps: CreatorCapabilityRange[] = Array.isArray(chObj.capabilities)
        ? (chObj.capabilities as Array<Record<string, unknown>>).map((c) => {
            const range = Array.isArray(c.dmxRange) ? c.dmxRange : [0, 255];
            return {
              dmx_start: Number(range[0]) || 0,
              dmx_end: Number(range[1]) ?? 255,
              cap_type: typeof c.type === "string" ? c.type : "Generic",
              shutter_effect:
                typeof c.shutterEffect === "string" ? c.shutterEffect : null,
              random_timing: c.randomTiming === true ? true : null,
              speed_start:
                typeof c.speedStart === "string" ? c.speedStart : null,
              speed_end: typeof c.speedEnd === "string" ? c.speedEnd : null,
              wheel: typeof c.wheel === "string" ? c.wheel : null,
              slot_number:
                typeof c.slotNumber === "number" ? c.slotNumber : null,
              comment: typeof c.comment === "string" ? c.comment : null,
            };
          })
        : [];
      return {
        name,
        role: inferRole(chObj),
        default_value:
          typeof chObj.defaultValue === "number" ? chObj.defaultValue : 0,
        is_16bit: fines.length > 0,
        fine_alias: fines[0] ?? null,
        is_template,
        capabilities: caps,
      };
    };

    const channels: CreatorChannelSpec[] = [
      ...Object.entries(avail).map(([n, c]) => mapCh(n, c, false)),
      ...Object.entries(tmpl).map(([n, c]) => mapCh(n, c, true)),
    ];

    const rawModes = Array.isArray(parsed.modes)
      ? (parsed.modes as Array<Record<string, unknown>>)
      : [];
    const modes: CreatorModeSpec[] = rawModes.map((m) => ({
      name: typeof m.name === "string" ? m.name : "Default",
      short_name: typeof m.shortName === "string" ? m.shortName : "",
      entries: (Array.isArray(m.channels) ? m.channels : [])
        .map((entry): CreatorModeEntry | null => {
          if (typeof entry === "string") return { kind: "channel", name: entry };
          if (
            entry &&
            typeof entry === "object" &&
            (entry as Record<string, unknown>).insert === "matrixChannels"
          ) {
            const obj = entry as Record<string, unknown>;
            return {
              kind: "matrix_block",
              repeat_for:
                typeof obj.repeatFor === "string"
                  ? obj.repeatFor
                  : "eachPixelABC",
              channel_order:
                obj.channelOrder === "perChannel" ? "perChannel" : "perPixel",
              template_channels: Array.isArray(obj.templateChannels)
                ? (obj.templateChannels as string[])
                : [],
            };
          }
          return null;
        })
        .filter((x): x is CreatorModeEntry => x !== null),
    }));

    const mat = parsed.matrix as { pixelCount?: number[] } | undefined;
    const matrix: CreatorMatrixSpec | null = mat?.pixelCount
      ? {
          enabled: true,
          pixel_count: [
            Number(mat.pixelCount[0]) || 1,
            Number(mat.pixelCount[1]) || 1,
            Number(mat.pixelCount[2]) || 1,
          ],
          channel_order: "perPixel",
          repeat_for: "eachPixelABC",
        }
      : null;

    const meta = parsed.meta as
      | { authors?: string[]; createDate?: string; lastModifyDate?: string }
      | undefined;

    return {
      name: typeof parsed.name === "string" ? parsed.name : "Custom Fixture",
      short_name:
        typeof parsed.shortName === "string"
          ? parsed.shortName
          : typeof parsed.name === "string"
            ? parsed.name
            : "Custom",
      categories: Array.isArray(parsed.categories)
        ? (parsed.categories as string[])
        : ["Color Changer"],
      author: meta?.authors?.[0] ?? "TaktLight User",
      create_date: meta?.createDate ?? "2026-12-27",
      last_modify_date: meta?.lastModifyDate ?? "2026-12-27",
      matrix,
      wheels,
      channels,
      modes,
    };
  } catch {
    return null;
  }
}

export function deriveFixtureSlug(name: string, fallback = "custom_fixture"): string {
  return sanitizeSlug(name) || fallback;
}
