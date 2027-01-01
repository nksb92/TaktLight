import { invoke } from "@tauri-apps/api/core";
import {
type CatalogSearchResult,
type CompiledCreatorFixture,
type CreatorTemplateInfo,
deriveFixtureSlug,
type FixtureCreatorSpec,
type ImportedFixtureDto,
saveFavoriteFixtureIds,
webSimCompileCreatorSpec,
webSimGetCatalogFixtureDetail,
webSimGetCreatorTemplateSpec,
webSimListCreatorTemplates,
webSimParseOflToCreatorSpec,
webSimSearchFixtureDatabase
} from "../../lib/fixtureCatalogLogic";
import {
FixtureDetail,
FixtureSummary,
FixtureValidationResult,
sanitizeSlug,
SchemaValidationIssue,
validateAndExpandOflLocally
} from "../../lib/oflBuilder";
import {
compareFixtureSummaries,
invokeSafe,
isTauriEnvironment
} from "../storage";
import type {
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createFixturesSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "loadFixtures" | "ensureFixtureDetailsLoaded" | "selectFixture" | "searchFixtureDatabase" | "getFixtureProfile" | "cloneFixtureFromDatabase" | "importFixtureFile" | "listCreatorTemplates" | "getCreatorTemplateSpec" | "parseFixtureCreatorSpec" | "compileFixtureCreatorSpec" | "saveFixtureCreatorSpec" | "toggleFavoriteFixture" | "inspectFixtureInLibrary" | "handoffFixtureToPatch" | "clearPatchHandoffPreset" | "validateFixtureJson" | "saveUserFixture" | "deleteUserFixture"> {
  return {
  loadFixtures: async () => {
    if (isTauriEnvironment()) {
      const summaries = await invokeSafe<FixtureSummary[]>(
        "list_fixtures",
        undefined,
        "Failed to load fixture library",
        (msg) => set({ patchToast: msg }),
      );
      if (summaries) {
        set({ fixtureSummaries: summaries });
        await get().ensureFixtureDetailsLoaded(summaries.map((s) => s.id));
      }
      return;
    }
    const cache = get().fixtureDetailsCache;
    set({
      fixtureSummaries: Object.values(cache)
        .map((d) => d.summary)
        .sort(compareFixtureSummaries),
    });
  },


  ensureFixtureDetailsLoaded: async (profiles) => {
    if (!isTauriEnvironment() || profiles.length === 0) return;
    const unique = Array.from(new Set(profiles)).filter(
      (id) => Boolean(id) && !get().fixtureDetailsCache[id],
    );
    if (unique.length === 0) return;
    const settled = await Promise.allSettled(
      unique.map(async (id) => ({
        id,
        detail: await invoke<FixtureDetail>("get_fixture_detail", { id }),
      })),
    );
    const additions: Record<string, FixtureDetail> = {};
    for (const res of settled) {
      if (res.status === "fulfilled" && res.value.detail) {
        additions[res.value.id] = res.value.detail;
      }
    }
    if (Object.keys(additions).length > 0) {
      set((state) => ({
        fixtureDetailsCache: {
          ...state.fixtureDetailsCache,
          ...additions,
        },
      }));
    }
  },


  selectFixture: async (id) => {
    set({ selectedFixtureId: id });
    if (!id) return null;
    return await get().getFixtureProfile(id);
  },


  searchFixtureDatabase: async (query) => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<CatalogSearchResult>(
        "search_fixture_database_command",
        { query },
        "Failed to search fixture database",
        (msg) => set({ patchToast: msg }),
      );
      if (res) return res;
    }
    return webSimSearchFixtureDatabase(get().fixtureSummaries, query);
  },


  getFixtureProfile: async (id) => {
    const cached = get().fixtureDetailsCache[id];
    if (cached) return cached;
    if (isTauriEnvironment()) {
      const detail = await invokeSafe<FixtureDetail>(
        "get_fixture_detail",
        { id },
        `Failed to load fixture '${id}'`,
        (msg) => set({ patchToast: msg }),
      );
      if (detail) {
        set((state) => ({
          fixtureDetailsCache: {
            ...state.fixtureDetailsCache,
            [id]: detail,
          },
        }));
      }
      return detail;
    }
    const simDetail = webSimGetCatalogFixtureDetail(id);
    if (simDetail) {
      set((state) => ({
        fixtureDetailsCache: {
          ...state.fixtureDetailsCache,
          [id]: simDetail,
        },
      }));
    }
    return simDetail;
  },


  cloneFixtureFromDatabase: async (sourceId, opts) => {
    if (isTauriEnvironment()) {
      const detail = await invokeSafe<FixtureDetail>(
        "clone_fixture_from_database_command",
        {
          sourceId,
          slugOverride: opts?.slug ?? null,
          newName: opts?.newName ?? null,
        },
        "Failed to clone fixture from database",
        (msg) => set({ patchToast: msg }),
      );
      if (detail) {
        set((state) => {
          const nextCache = {
            ...state.fixtureDetailsCache,
            [detail.summary.id]: detail,
          };
          const filtered = state.fixtureSummaries.filter(
            (s) => s.id !== detail.summary.id,
          );
          return {
            fixtureDetailsCache: nextCache,
            fixtureSummaries: [...filtered, detail.summary].sort(
              compareFixtureSummaries,
            ),
            selectedFixtureId: detail.summary.id,
            patchToast: `Added '${detail.summary.name}' to project`,
          };
        });
      }
      return detail;
    }

    const src = await get().getFixtureProfile(sourceId);
    if (!src) {
      set({ patchToast: `Fixture '${sourceId}' not found` });
      return null;
    }
    let rawJson = src.raw_json;
    const targetName = opts?.newName?.trim() || src.summary.name;
    if (opts?.newName?.trim()) {
      try {
        const parsed = JSON.parse(rawJson) as Record<string, unknown>;
        parsed.name = targetName;
        if (parsed.shortName) parsed.shortName = targetName.slice(0, 24);
        rawJson = JSON.stringify(parsed, null, 2);
      } catch {
        // keep original
      }
    }
    const slug = deriveFixtureSlug(opts?.slug ?? targetName);
    const saved = await get().saveUserFixture(slug, rawJson);
    if (!saved.ok) {
      set({
        patchToast: `Failed to clone fixture: ${saved.issues[0]?.message ?? "invalid profile"}`,
      });
      return null;
    }
    set({ patchToast: `Added '${saved.detail.summary.name}' to project` });
    return saved.detail;
  },


  importFixtureFile: async (fileName, bytes, slugOverride) => {
    if (isTauriEnvironment()) {
      const dto = await invokeSafe<ImportedFixtureDto>(
        "import_fixture_file_command",
        {
          fileName,
          bytes: Array.from(bytes),
          slugOverride: slugOverride ?? null,
        },
        `Failed to import '${fileName}'`,
        (msg) => set({ patchToast: msg }),
      );
      if (dto) {
        set((state) => {
          const nextCache = {
            ...state.fixtureDetailsCache,
            [dto.detail.summary.id]: dto.detail,
          };
          const filtered = state.fixtureSummaries.filter(
            (s) => s.id !== dto.detail.summary.id,
          );
          return {
            fixtureDetailsCache: nextCache,
            fixtureSummaries: [...filtered, dto.detail.summary].sort(
              compareFixtureSummaries,
            ),
            selectedFixtureId: dto.detail.summary.id,
            patchToast: `Imported '${dto.detail.summary.name}' (${dto.source_format.toUpperCase()})`,
          };
        });
      }
      return dto;
    }

    const text = new TextDecoder().decode(bytes);
    if (fileName.toLowerCase().endsWith(".json")) {
      const slug = deriveFixtureSlug(
        slugOverride ?? fileName.replace(/\.json$/i, ""),
      );
      const saved = await get().saveUserFixture(slug, text);
      if (!saved.ok) {
        set({
          patchToast: `Import failed: ${saved.issues[0]?.message ?? "invalid OFL JSON"}`,
        });
        return null;
      }
      set({ patchToast: `Imported '${saved.detail.summary.name}' (OFL)` });
      return { detail: saved.detail, source_format: "ofl" };
    }
    set({
      patchToast:
        "Binary .gdtf and XML .qxf conversion requires the native desktop Rust engine",
    });
    return null;
  },


  listCreatorTemplates: async () => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<CreatorTemplateInfo[]>(
        "list_creator_templates_command",
        undefined,
        "Failed to list fixture templates",
        (msg) => set({ patchToast: msg }),
      );
      if (res) return res;
    }
    return webSimListCreatorTemplates();
  },


  getCreatorTemplateSpec: async (templateId) => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<FixtureCreatorSpec>(
        "get_creator_template_spec_command",
        { templateId },
        "Failed to load template",
        (msg) => set({ patchToast: msg }),
      );
      if (res) return res;
    }
    return webSimGetCreatorTemplateSpec(templateId);
  },


  parseFixtureCreatorSpec: async (idOrJson) => {
    if (isTauriEnvironment()) {
      return await invokeSafe<FixtureCreatorSpec>(
        "parse_fixture_creator_spec_command",
        { idOrJson },
        "Failed to parse fixture into creator",
        (msg) => set({ patchToast: msg }),
      );
    }
    const raw = idOrJson.trim().startsWith("{")
      ? idOrJson
      : ((await get().getFixtureProfile(idOrJson))?.raw_json ?? "");
    return raw ? webSimParseOflToCreatorSpec(raw) : null;
  },


  compileFixtureCreatorSpec: async (spec) => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<CompiledCreatorFixture>(
        "compile_fixture_creator_spec_command",
        { spec },
        "Failed to compile fixture spec",
        (msg) => set({ patchToast: msg }),
      );
      if (res) return res;
    }
    return webSimCompileCreatorSpec(spec);
  },


  saveFixtureCreatorSpec: async (slug, spec) => {
    if (isTauriEnvironment()) {
      try {
        const detail = await invoke<FixtureDetail>(
          "save_fixture_creator_spec_command",
          { slug, spec },
        );
        set((state) => {
          const nextCache = {
            ...state.fixtureDetailsCache,
            [detail.summary.id]: detail,
          };
          const filtered = state.fixtureSummaries.filter(
            (s) => s.id !== detail.summary.id,
          );
          return {
            fixtureDetailsCache: nextCache,
            fixtureSummaries: [...filtered, detail.summary].sort(
              compareFixtureSummaries,
            ),
            selectedFixtureId: detail.summary.id,
            patchToast: `Saved fixture '${detail.summary.name}'`,
          };
        });
        return { ok: true, detail };
      } catch (err) {
        const issues = Array.isArray(err)
          ? (err as SchemaValidationIssue[])
          : [{ instance_path: "/", schema_path: "", message: String(err) }];
        return { ok: false, issues };
      }
    }

    const compiled = webSimCompileCreatorSpec(spec);
    if (!compiled.valid) {
      return { ok: false, issues: compiled.issues };
    }
    return await get().saveUserFixture(slug, compiled.raw_json);
  },


  toggleFavoriteFixture: (id) => {
    set((state) => {
      const exists = state.favoriteFixtureIds.includes(id);
      const next = exists
        ? state.favoriteFixtureIds.filter((x) => x !== id)
        : [...state.favoriteFixtureIds, id];
      saveFavoriteFixtureIds(next);
      return { favoriteFixtureIds: next };
    });
  },


  inspectFixtureInLibrary: (profileId) => {
    set({
      selectedFixtureId: profileId,
      activeTab: "fixtures",
    });
  },


  handoffFixtureToPatch: (preset) => {
    set({
      patchHandoffPreset: preset,
      activeTab: "patch",
    });
  },


  clearPatchHandoffPreset: () => {
    set({ patchHandoffPreset: null });
  },


  validateFixtureJson: async (rawJson) => {
    if (isTauriEnvironment()) {
      return await invoke<FixtureValidationResult>("validate_fixture_json", {
        rawJson,
      });
    }
    return validateAndExpandOflLocally(rawJson);
  },


  saveUserFixture: async (slug, rawJson) => {
    if (isTauriEnvironment()) {
      try {
        const detail = await invoke<FixtureDetail>("save_user_fixture", {
          slug,
          rawJson,
        });
        set((state) => {
          const nextCache = {
            ...state.fixtureDetailsCache,
            [detail.summary.id]: detail,
          };
          const filtered = state.fixtureSummaries.filter(
            (s) => s.id !== detail.summary.id,
          );
          return {
            fixtureDetailsCache: nextCache,
            fixtureSummaries: [...filtered, detail.summary].sort(
              compareFixtureSummaries,
            ),
            selectedFixtureId: detail.summary.id,
          };
        });
        return { ok: true, detail };
      } catch (err) {
        const issues = Array.isArray(err)
          ? (err as SchemaValidationIssue[])
          : [
              {
                instance_path: "/",
                schema_path: "",
                message: String(err),
              },
            ];
        return { ok: false, issues };
      }
    }

    const clean = sanitizeSlug(slug);
    if (!clean) {
      return {
        ok: false,
        issues: [
          {
            instance_path: "/name",
            schema_path: "",
            message: "Fixture name/slug cannot be empty",
          },
        ],
      };
    }

    const validation = validateAndExpandOflLocally(rawJson);
    if (!validation.valid) {
      return { ok: false, issues: validation.issues };
    }

    const parsed = JSON.parse(rawJson) as {
      name: string;
      shortName?: string;
      categories: string[];
    };
    const id = `user/${clean}.json`;
    const detail: FixtureDetail = {
      summary: {
        id,
        name: parsed.name,
        short_name: parsed.shortName ?? parsed.name,
        origin: "user_local",
        categories: parsed.categories,
        pixel_count: validation.pixel_count,
        modes: validation.expanded_modes.map((m) => ({
          name: m.name,
          short_name: m.short_name,
          channel_count: m.channel_count,
          cell_count: m.cells.length,
        })),
      },
      raw_json: JSON.stringify(parsed, null, 2),
      expanded_modes: validation.expanded_modes,
    };

    set((state) => {
      const nextCache = { ...state.fixtureDetailsCache, [id]: detail };
      const nextSummaries = Object.values(nextCache)
        .map((d) => d.summary)
        .sort(compareFixtureSummaries);
      return {
        fixtureDetailsCache: nextCache,
        fixtureSummaries: nextSummaries,
        selectedFixtureId: id,
      };
    });

    return { ok: true, detail };
  },


  deleteUserFixture: async (id) => {
    if (isTauriEnvironment()) {
      const res = await invokeSafe<void>(
        "delete_user_fixture",
        { id },
        "Failed to delete fixture profile",
        (msg) => set({ patchToast: msg }),
      );
      if (res === null) return;
    }
    set((state) => {
      const nextCache = { ...state.fixtureDetailsCache };
      delete nextCache[id];
      const nextSummaries = state.fixtureSummaries.filter((s) => s.id !== id);
      return {
        fixtureDetailsCache: nextCache,
        fixtureSummaries: nextSummaries,
        selectedFixtureId:
          state.selectedFixtureId === id
            ? (nextSummaries[0]?.id ?? null)
            : state.selectedFixtureId,
      };
    });
  },

  };
}
