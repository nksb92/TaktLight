import { invoke } from "@tauri-apps/api/core";
import {
decodeAudioBytes,
decodeAudioFile,
extractAudioFileName,
getDecodedAudioAsset
} from "../../lib/audioEngine";
import {
type BundleExportResponseDto,
type BundleImportResponseDto
} from "../../lib/automationEcosystemLogic";
import { formatErrorMessage } from "../../lib/errorReporting";
import {
type TimelineDef
} from "../../lib/mixerLogic";
import {
FixtureDetail,
validateAndExpandOflLocally
} from "../../lib/oflBuilder";
import { webSimGetCatalogFixtureDetail } from "../../lib/fixtureCatalogLogic";
import {
collectShowAudioRefs
} from "../simRuntime";
import {
compareFixtureSummaries,
compileCellsLocally,
extractParentDir,
isTauriEnvironment,
loadAudioSearchDirsFromStorage,
readAudioBytesFromTauriPath,
rememberAudioSearchDir,
storeRuntimeRefs
} from "../storage";
import type {
MissingAudioFileEntry,
ProjectFileHandle,
ResolvedAudioMatchDto,
ShowSnapshotDto,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createProjectFilesSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "openProjectFromFile" | "saveProjectToFile" | "saveProjectAsFile" | "exportShowBundle" | "importShowBundle" | "checkShowAudioFiles" | "pickNativeAudioFile" | "pickNativeAudioFolder" | "loadAudioFileFromPath" | "relinkMissingAudioWithFile" | "relinkMissingAudioWithPath" | "relinkMissingAudioFromFolderFiles" | "relinkMissingAudioFromFolderPath" | "dismissMissingAudioModal" | "dismissMissingFixtureModal" | "importMissingFixtureJson" | "remapMissingFixture" | "removeMissingFixtureInstances"> {
  return {
  openProjectFromFile: async () => {
    if (isTauriEnvironment()) {
      const snapshot = await invoke<ShowSnapshotDto | null>(
        "open_project_file_command",
      );
      if (!snapshot) {
        return "cancelled";
      }
      storeRuntimeRefs.savedProjectFileHandle = null;
      get().applyShowSnapshot(snapshot, { markClean: true, replaceBanks: true });
      await get().loadRecentProjects();
      const latest = get().recentProjects[0];
      if (latest) {
        set({ currentProjectPath: latest.path });
      }
      await get().checkShowAudioFiles();
      return "opened";
    }
    if (typeof window === "undefined") {
      return "unsupported";
    }
    const pickerWin = window as unknown as {
      showOpenFilePicker?: (opts: unknown) => Promise<ProjectFileHandle[]>;
    };
    if (typeof pickerWin.showOpenFilePicker !== "function") {
      return "unsupported";
    }
    let handle: ProjectFileHandle | undefined;
    try {
      const handles = await pickerWin.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: "TaktLight Show XML",
            accept: { "application/xml": [".xml"] },
          },
        ],
      });
      handle = handles?.[0];
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      return "unsupported";
    }
    if (!handle || typeof handle.getFile !== "function") {
      return "cancelled";
    }
    const file = await handle.getFile();
    const content = await file.text();
    await get().importShowXml(content, handle);
    return "opened";
  },


  saveProjectToFile: async () => {
    const cleanName =
      get()
        .showState.name.trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "_") || "taktlight_show";
    const fileName = cleanName.endsWith(".takt.xml")
      ? cleanName
      : `${cleanName}.takt.xml`;

    if (isTauriEnvironment()) {
      try {
        const saved = await invoke<boolean>("save_project_file_command", {
          suggestedName: fileName,
        });
        if (saved) {
          get().markShowSaved();
          await get().loadRecentProjects();
          const latest = get().recentProjects[0];
          if (latest) set({ currentProjectPath: latest.path });
        }
        return saved;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Failed to save project: ${msg}` });
        return false;
      }
    }

    if (typeof window !== "undefined") {
      if (storeRuntimeRefs.savedProjectFileHandle) {
        try {
          if (typeof storeRuntimeRefs.savedProjectFileHandle.queryPermission === "function") {
            const perm = await storeRuntimeRefs.savedProjectFileHandle.queryPermission({
              mode: "readwrite",
            });
            if (
              perm !== "granted" &&
              typeof storeRuntimeRefs.savedProjectFileHandle.requestPermission === "function"
            ) {
              const req = await storeRuntimeRefs.savedProjectFileHandle.requestPermission({
                mode: "readwrite",
              });
              if (req !== "granted") {
                return false;
              }
            }
          }
          const writable = await storeRuntimeRefs.savedProjectFileHandle.createWritable();
          try {
            const xml = await get().exportShowXml();
            await writable.write(xml);
            await writable.close();
          } catch (writeErr) {
            await writable.abort?.().catch(() => undefined);
            throw writeErr;
          }
          get().markShowSaved();
          return true;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            return false;
          }
          storeRuntimeRefs.savedProjectFileHandle = null;
        }
      }

      const pickerWin = window as unknown as {
        showSaveFilePicker?: (opts: unknown) => Promise<ProjectFileHandle>;
      };
      if (typeof pickerWin.showSaveFilePicker === "function") {
        try {
          // Call showSaveFilePicker synchronously in the user gesture before awaiting IPC
          const handle = await pickerWin.showSaveFilePicker({
            suggestedName: fileName,
            types: [
              {
                description: "TaktLight Show XML",
                accept: { "application/xml": [".xml"] },
              },
            ],
          });
          storeRuntimeRefs.savedProjectFileHandle = handle;
          const xml = await get().exportShowXml();
          const writable = await handle.createWritable();
          await writable.write(xml);
          await writable.close();
          get().markShowSaved();
          return true;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            return false;
          }
        }
      }
      const xml = await get().exportShowXml();
      if (typeof document !== "undefined" && typeof URL.createObjectURL === "function") {
        const blob = new Blob([xml], { type: "application/xml" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
    }
    get().markShowSaved();
    return true;
  },


  saveProjectAsFile: async () => {
    const cleanName =
      get()
        .showState.name.trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "_") || "taktlight_show";
    const fileName = cleanName.endsWith(".takt.xml")
      ? cleanName
      : `${cleanName}.takt.xml`;

    if (isTauriEnvironment()) {
      try {
        const saved = await invoke<boolean>("save_project_as_command", {
          suggestedName: fileName,
        });
        if (saved) {
          get().markShowSaved();
          await get().loadRecentProjects();
          const latest = get().recentProjects[0];
          if (latest) set({ currentProjectPath: latest.path });
        }
        return saved;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Failed to save project: ${msg}` });
        return false;
      }
    }

    storeRuntimeRefs.savedProjectFileHandle = null;
    return await get().saveProjectToFile();
  },


  exportShowBundle: async () => {
    const cleanName =
      get()
        .showState.name.trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "_") || "taktlight_show";
    const suggestedName = cleanName.endsWith(".takt.zip")
      ? cleanName
      : `${cleanName}.takt.zip`;

    if (isTauriEnvironment()) {
      try {
        const res = await invoke<BundleExportResponseDto | null>(
          "export_show_bundle_command",
          { suggestedName },
        );
        if (!res) return null;
        const summaryText = `Exported ${res.report.fixtures_bundled} fixture(s), ${res.report.audio_files_bundled} audio track(s) (${Math.max(1, Math.round(res.report.total_bytes / 1024))} KB)`;
        set({
          lastBundleActivity: {
            kind: "export",
            path: res.path,
            summaryText,
            sha256: res.report.bundle_sha256,
            warnings: res.report.warnings,
          },
          patchToast: `Exported .takt.zip bundle: ${summaryText}`,
        });
        return res;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Bundle export failed: ${msg}` });
        return null;
      }
    }

    const summaryText = `Simulated bundle export (${suggestedName}) — native desktop app writes SHA-256 verified .takt.zip`;
    set({
      lastBundleActivity: {
        kind: "export",
        path: suggestedName,
        summaryText,
        warnings: [],
      },
      patchToast: summaryText,
    });
    return null;
  },


  importShowBundle: async () => {
    if (isTauriEnvironment()) {
      try {
        const res = await invoke<BundleImportResponseDto | null>(
          "import_show_bundle_command",
        );
        if (!res) return null;
        storeRuntimeRefs.savedProjectFileHandle = null;
        get().applyShowSnapshot(res.snapshot, { markClean: true, replaceBanks: true });
        await get().loadFixtures();
        void get().checkShowAudioFiles();
        const summaryText = `Verified ${res.summary.verified_sha256_count} SHA-256 digest(s), imported ${res.summary.fixtures_imported.length} fixture(s), extracted ${res.summary.audio_extracted.length} audio file(s)`;
        set({
          currentProjectPath: null,
          lastBundleActivity: {
            kind: "import",
            summaryText,
            sha256: res.summary.show_xml_sha256,
            warnings: res.summary.warnings,
          },
          patchToast: `Imported .takt.zip bundle: ${summaryText}`,
        });
        return res;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Bundle import failed: ${msg}` });
        return null;
      }
    }

    set({
      patchToast:
        "Portable .takt.zip import with SHA-256 verification requires the native desktop runtime.",
    });
    return null;
  },


  checkShowAudioFiles: async () => {
    const timelines = get().showState.timelines;
    const refs = collectShowAudioRefs(timelines);
    if (refs.length === 0) {
      set({ missingAudioFiles: [], missingAudioModalOpen: false });
      return [];
    }

    const unresolvedRefs: typeof refs = [];
    for (const ref of refs) {
      if (getDecodedAudioAsset(ref.key)) {
        continue;
      }

      if (isTauriEnvironment()) {
        try {
          const { bytes, resolvedPath, fileName } =
            await readAudioBytesFromTauriPath(ref.key);
          rememberAudioSearchDir(extractParentDir(resolvedPath));
          const { analysis } = await decodeAudioBytes(bytes, ref.key, fileName);
          get().setClipAudioAnalysis(ref.key, analysis, ref.timelineIds[0]);
          continue;
        } catch {
          // File not found at saved literal path -> try project folder and remembered folders below
        }
      }

      unresolvedRefs.push(ref);
    }

    // Automatic fallback search in the project's folder and previously used audio folders
    let remainingRefs = unresolvedRefs;
    if (isTauriEnvironment() && remainingRefs.length > 0) {
      const candidateDirs: string[] = [];
      const seenLower = new Set<string>();
      const pushDir = (dir: string | null | undefined) => {
        const clean = dir?.trim();
        if (!clean) return;
        const lower = clean.toLowerCase();
        if (seenLower.has(lower)) return;
        seenLower.add(lower);
        candidateDirs.push(clean);
      };

      pushDir(extractParentDir(get().currentProjectPath));
      for (const dir of loadAudioSearchDirsFromStorage()) {
        pushDir(dir);
      }

      const resolvedKeys = new Set<string>();
      for (const dir of candidateDirs) {
        const stillMissing = remainingRefs.filter((r) => !resolvedKeys.has(r.key));
        if (stillMissing.length === 0) break;
        try {
          const matches = await invoke<ResolvedAudioMatchDto[]>(
            "resolve_audio_in_folder_command",
            {
              folderPath: dir,
              fileNames: stillMissing.map((r) => r.key),
            },
          );
          for (const m of matches) {
            const ref = stillMissing.find((r) => r.key === m.requested);
            if (!ref || resolvedKeys.has(ref.key)) continue;
            try {
              const { bytes, fileName } = await readAudioBytesFromTauriPath(
                m.resolved_path,
              );
              const { analysis } = await decodeAudioBytes(bytes, ref.key, fileName);
              get().setClipAudioAnalysis(ref.key, analysis, ref.timelineIds[0]);
              resolvedKeys.add(ref.key);
            } catch {
              // Unreadable candidate; continue trying other folders
            }
          }
        } catch {
          // Folder no longer exists or unreadable; skip
        }
      }
      remainingRefs = remainingRefs.filter((r) => !resolvedKeys.has(r.key));
    }

    const missing: MissingAudioFileEntry[] = remainingRefs.map((ref) => ({
      originalKey: ref.key,
      baseName: ref.baseName,
      timelineIds: ref.timelineIds,
      resolved: false,
    }));

    set({
      missingAudioFiles: missing,
      missingAudioModalOpen: missing.length > 0,
    });
    return missing;
  },


  pickNativeAudioFile: async (title) => {
    if (!isTauriEnvironment()) return null;
    try {
      const picked = await invoke<string | null>("pick_audio_file_command", {
        title: title ?? null,
      });
      if (picked) {
        rememberAudioSearchDir(extractParentDir(picked));
      }
      return picked ?? null;
    } catch {
      return null;
    }
  },


  pickNativeAudioFolder: async (title) => {
    if (!isTauriEnvironment()) return null;
    try {
      const picked = await invoke<string | null>("pick_audio_folder_command", {
        title: title ?? null,
      });
      return picked ?? null;
    } catch {
      return null;
    }
  },


  loadAudioFileFromPath: async (filePath, sensitivity = 0.65) => {
    const { bytes, resolvedPath, fileName } =
      await readAudioBytesFromTauriPath(filePath);
    rememberAudioSearchDir(extractParentDir(resolvedPath));
    const { asset, analysis } = await decodeAudioBytes(
      bytes,
      resolvedPath,
      fileName,
      sensitivity,
    );
    return { asset, analysis, resolvedPath };
  },


  relinkMissingAudioWithFile: async (originalKey, file) => {
    const entry = get().missingAudioFiles.find(
      (f) => f.originalKey === originalKey,
    );
    const newKey =
      file.name.toLowerCase() ===
      extractAudioFileName(originalKey).toLowerCase()
        ? originalKey
        : file.name;
    const { analysis } = await decodeAudioFile(file, 0.65, newKey);
    get().setClipAudioAnalysis(newKey, analysis, entry?.timelineIds[0]);

    if (newKey !== originalKey) {
      const affected = get().showState.timelines.filter(
        (tl) =>
          tl.audio_track?.file === originalKey ||
          tl.tracks.some((tr) =>
            tr.clips.some((c) => c.audio_file === originalKey),
          ),
      );
      for (const tl of affected) {
        const updated: TimelineDef = {
          ...tl,
          audio_track:
            tl.audio_track?.file === originalKey
              ? { ...tl.audio_track, file: newKey }
              : tl.audio_track,
          tracks: tl.tracks.map((tr) => ({
            ...tr,
            clips: tr.clips.map((c) =>
              c.audio_file === originalKey ? { ...c, audio_file: newKey } : c,
            ),
          })),
        };
        await get().upsertTimeline(updated);
      }
    }

    set((state) => ({
      missingAudioFiles: state.missingAudioFiles.map((f) =>
        f.originalKey === originalKey
          ? { ...f, resolved: true, resolvedPath: file.name }
          : f,
      ),
    }));
  },


  relinkMissingAudioWithPath: async (originalKey, filePath) => {
    if (!isTauriEnvironment()) {
      return {
        ok: false,
        message: "Direct path loading requires the desktop app; use Browse File.",
      };
    }
    try {
      const { bytes, resolvedPath, fileName } =
        await readAudioBytesFromTauriPath(filePath);
      rememberAudioSearchDir(extractParentDir(resolvedPath));
      const entry = get().missingAudioFiles.find(
        (f) => f.originalKey === originalKey,
      );
      const newKey = resolvedPath;
      const { analysis } = await decodeAudioBytes(bytes, newKey, fileName);
      get().setClipAudioAnalysis(newKey, analysis, entry?.timelineIds[0]);

      if (newKey !== originalKey) {
        const affected = get().showState.timelines.filter(
          (tl) =>
            tl.audio_track?.file === originalKey ||
            tl.tracks.some((tr) =>
              tr.clips.some((c) => c.audio_file === originalKey),
            ),
        );
        for (const tl of affected) {
          const updated: TimelineDef = {
            ...tl,
            audio_track:
              tl.audio_track?.file === originalKey
                ? {
                    ...tl.audio_track,
                    file: newKey,
                    abs_fallback: newKey,
                  }
                : tl.audio_track,
            tracks: tl.tracks.map((tr) => ({
              ...tr,
              clips: tr.clips.map((c) =>
                c.audio_file === originalKey ? { ...c, audio_file: newKey } : c,
              ),
            })),
          };
          await get().upsertTimeline(updated);
        }
      }

      set((state) => ({
        missingAudioFiles: state.missingAudioFiles.map((f) =>
          f.originalKey === originalKey
            ? { ...f, resolved: true, resolvedPath }
            : f,
        ),
      }));
      return { ok: true, message: `Relinked ${fileName}.` };
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error ? err.message : String(err || "File not found"),
      };
    }
  },


  relinkMissingAudioFromFolderFiles: async (files) => {
    const byLowerName = new Map<string, File>();
    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (!byLowerName.has(lower)) {
        byLowerName.set(lower, f);
      }
    }

    const unresolved = get().missingAudioFiles.filter((f) => !f.resolved);
    let matched = 0;
    for (const entry of unresolved) {
      const hit = byLowerName.get(entry.baseName.toLowerCase());
      if (hit) {
        await get().relinkMissingAudioWithFile(entry.originalKey, hit);
        matched += 1;
      }
    }
    return matched;
  },


  relinkMissingAudioFromFolderPath: async (folderPath) => {
    if (!isTauriEnvironment()) {
      return {
        matched: 0,
        message: "Folder path scan requires the desktop app; use Browse Folder.",
      };
    }
    const unresolved = get().missingAudioFiles.filter((f) => !f.resolved);
    if (unresolved.length === 0) {
      return { matched: 0, message: "All audio files are already relinked." };
    }
    try {
      const matches = await invoke<ResolvedAudioMatchDto[]>(
        "resolve_audio_in_folder_command",
        {
          folderPath,
          fileNames: unresolved.map((u) => u.originalKey),
        },
      );
      let matched = 0;
      for (const m of matches) {
        const res = await get().relinkMissingAudioWithPath(
          m.requested,
          m.resolved_path,
        );
        if (res.ok) matched += 1;
      }
      if (matched > 0) {
        rememberAudioSearchDir(folderPath);
      }
      return {
        matched,
        message:
          matched > 0
            ? `Relinked ${matched} audio file${matched === 1 ? "" : "s"} from folder.`
            : "No matching audio files found in that folder.",
      };
    } catch (err) {
      return {
        matched: 0,
        message:
          err instanceof Error
            ? err.message
            : String(err || "Folder scan failed"),
      };
    }
  },


  dismissMissingAudioModal: () => {
    set({ missingAudioModalOpen: false });
  },


  dismissMissingFixtureModal: () => {
    set({ missingFixtureModalOpen: false });
  },


  importMissingFixtureJson: async (profileId, rawJson) => {
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<ShowSnapshotDto>(
          "import_missing_fixture_json_command",
          { profileId, rawJson },
        );
        get().applyShowSnapshot(snapshot);
        await get().loadFixtures();
        return {
          ok: true,
          message: snapshot.toast ?? `Imported fixture profile "${profileId}".`,
        };
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Failed to import fixture: ${msg}` });
        return { ok: false, message: msg };
      }
    }
    const validation = validateAndExpandOflLocally(rawJson);
    if (!validation.valid) {
      const msg =
        validation.issues.map((i) => i.message).join("; ") ||
        "Invalid OFL fixture JSON";
      return { ok: false, message: msg };
    }
    const parsed = JSON.parse(rawJson) as {
      name?: string;
      shortName?: string;
      categories?: string[];
    };
    const detail: FixtureDetail = {
      summary: {
        id: profileId,
        name: parsed.name || profileId,
        short_name: parsed.shortName || parsed.name || profileId,
        origin: "user_local",
        categories: parsed.categories ?? [],
        pixel_count: validation.pixel_count,
        modes: validation.expanded_modes.map((m) => ({
          name: m.name,
          short_name: m.short_name,
          channel_count: m.channel_count,
          cell_count: m.cells.length,
        })),
      },
      raw_json: rawJson,
      expanded_modes: validation.expanded_modes,
    };
    set((state) => {
      const nextCache = { ...state.fixtureDetailsCache, [profileId]: detail };
      const nextSummaries = [
        ...state.fixtureSummaries.filter((s) => s.id !== profileId),
        detail.summary,
      ].sort(compareFixtureSummaries);
      const nextMissing = state.missingFixtures.filter(
        (m) => m.profile !== profileId,
      );
      return {
        fixtureDetailsCache: nextCache,
        fixtureSummaries: nextSummaries,
        compiledCells: compileCellsLocally(state.showState.patch, nextCache),
        missingFixtures: nextMissing,
        missingFixtureModalOpen:
          nextMissing.length > 0 ? state.missingFixtureModalOpen : false,
        patchToast: `Imported fixture profile ${detail.summary.name}`,
      };
    });
    return { ok: true, message: `Imported fixture profile "${detail.summary.name}".` };
  },


  remapMissingFixture: async (oldProfile, oldMode, newProfile, newMode) => {
    if (isTauriEnvironment()) {
      try {
        const snapshot = await invoke<ShowSnapshotDto>(
          "remap_missing_fixture_command",
          { oldProfile, oldMode, newProfile, newMode },
        );
        get().applyShowSnapshot(snapshot);
        return {
          ok: true,
          message:
            snapshot.toast ?? `Remapped "${oldProfile}" to "${newProfile}".`,
        };
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({ patchToast: `Failed to remap fixture: ${msg}` });
        return { ok: false, message: msg };
      }
    }
    const state = get();
    let detail = state.fixtureDetailsCache[newProfile] ?? null;
    let nextCache = state.fixtureDetailsCache;
    if (!detail) {
      const catDetail = webSimGetCatalogFixtureDetail(newProfile);
      if (catDetail) {
        detail = catDetail;
        nextCache = { ...state.fixtureDetailsCache, [newProfile]: catDetail };
      }
    }
    const mode = detail?.expanded_modes.find((m) => m.name === newMode);
    if (!detail || !mode) {
      return {
        ok: false,
        message: `Target profile "${newProfile}" or mode "${newMode}" not found.`,
      };
    }
    const nextShow = structuredClone(state.showState);
    let count = 0;
    for (const fx of nextShow.patch) {
      if (fx.profile === oldProfile && fx.mode === oldMode) {
        fx.profile = newProfile;
        fx.mode = newMode;
        fx.channel_count = mode.channel_count;
        count += 1;
      }
    }
    const nextMissing = state.missingFixtures.filter(
      (m) => !(m.profile === oldProfile && m.mode === oldMode),
    );
    set({
      showState: nextShow,
      fixtureDetailsCache: nextCache,
      compiledCells: compileCellsLocally(nextShow.patch, nextCache),
      missingFixtures: nextMissing,
      missingFixtureModalOpen:
        nextMissing.length > 0 ? state.missingFixtureModalOpen : false,
      patchToast: `Remapped ${count} fixture(s) to ${newProfile} (${newMode})`,
    });
    return {
      ok: true,
      message: `Remapped ${count} fixture(s) to ${newProfile} (${newMode}).`,
    };
  },


  removeMissingFixtureInstances: async (fixtureIds) => {
    await get().batchUnpatchFixtures(fixtureIds);
    set((state) => {
      const idSet = new Set(fixtureIds);
      const nextMissing = state.missingFixtures
        .map((m) => {
          const keptIdx = m.fixture_ids
            .map((id, idx) => (!idSet.has(id) ? idx : -1))
            .filter((idx) => idx >= 0);
          return {
            ...m,
            fixture_ids: keptIdx.map((idx) => m.fixture_ids[idx]),
            fixture_names: keptIdx.map((idx) => m.fixture_names[idx] ?? ""),
          };
        })
        .filter((m) => m.fixture_ids.length > 0);
      return {
        missingFixtures: nextMissing,
        missingFixtureModalOpen:
          nextMissing.length > 0 ? state.missingFixtureModalOpen : false,
      };
    });
  },

  };
}
