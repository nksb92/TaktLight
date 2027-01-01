import { invoke } from "@tauri-apps/api/core";
import {
buildFallbackMcpClientConfigs,
buildLocalApiStatus,
type LocalApiStatusDto,
type McpClientConfigsBundleDto,
validateApiPort
} from "../../lib/automationEcosystemLogic";
import { formatErrorMessage,reportError } from "../../lib/errorReporting";
import {
  GETTING_STARTED_DISMISSED_KEY,
  saveGettingStartedDismissed,
} from "../../lib/gettingStartedLogic";
import { openDocsUrl } from "../../lib/helpLinks";
import {
fetchLatestGitHubRelease,
GITHUB_RELEASES_PAGE_URL,
type ReleaseCheckState,
sanitizeReleaseHtmlUrl
} from "../../lib/releaseCheckLogic";
import {
nextWaveformRenderMode
} from "../../lib/timelineLogic";
import { synthesizeSimulationBuffer } from "../simRuntime";
import {
AUDIO_SEARCH_DIRS_STORAGE_KEY,
clampStudioLayout,
clampUiScalePct,
createInitialState,
DEFAULT_STUDIO_LAYOUT,
isTauriEnvironment,
RECENT_PROJECTS_STORAGE_KEY,
saveReleaseCheckEnabledToStorage,
saveShowHelpTooltipsToStorage,
saveStudioLayoutToStorage,
saveUiScaleToStorage,
storeRuntimeRefs,
STUDIO_LAYOUT_STORAGE_KEY
} from "../storage";
import type {
SettingsTabId,
StoreGet,
StoreSet,
TaktStoreState
} from "../types";

export function createUiSlice(
  set: StoreSet,
  get: StoreGet,
): Pick<TaktStoreState, "setActiveTab" | "setClosePromptOpen" | "markShowSaved" | "setStudioLayout" | "resetStudioLayout" | "setGizmoAutoFit" | "setShaderGizmoActive" | "setLastAutoGizmoBlockId" | "openSettingsModal" | "closeSettingsModal" | "setSettingsModalTab" | "setUiScalePct" | "stepUiScalePct" | "setShowHelpTooltips" | "setStudioBlindMode" | "setAutoCheckReleasesOnStartup" | "checkForNewRelease" | "openReleasesPage" | "refreshLocalApiStatus" | "configureLocalApi" | "setSelectedUniverse" | "setDisplayFormat" | "selectChannel" | "toggleHistogram" | "setWaveformRenderMode" | "cycleWaveformRenderMode" | "setShortcutsModalOpen" | "openGettingStarted" | "closeGettingStarted" | "dismissToast" | "resetForTest"> {
  return {
  setActiveTab: (tab) =>
    set((state) => {
      if (tab === "timeline") {
        const tlScene = state.showState.scenes.find((s) => Boolean(s.timeline_ref));
        return {
          activeTab: "studio",
          studioSubMode: "builder",
          ...(tlScene
            ? {
                selectedSceneId: tlScene.id,
                multiSelectedSceneIds: [tlScene.id],
                activeTimelineId: tlScene.timeline_ref ?? state.activeTimelineId,
              }
            : {}),
        };
      }
      return {
        activeTab: tab,
        studioSubMode:
          state.studioSubMode === "timeline" &&
          (tab === "studio" || tab === "scenes" || tab === "grid" || tab === "palettes")
            ? "builder"
            : state.studioSubMode,
      };
    }),


  setClosePromptOpen: (open) =>
    set({
      closePromptOpen: open,
      pendingUnsavedAction: open ? { type: "close_window" } : null,
    }),


  markShowSaved: () =>
    set((state) => ({
      savedRevision: state.showRevision,
      isDirty: false,
      _savedShowJson: JSON.stringify(state.showState),
    })),


  setStudioLayout: (patch) =>
    set((state) => {
      const next = clampStudioLayout({ ...state.studioLayout, ...patch });
      saveStudioLayoutToStorage(next);
      return { studioLayout: next };
    }),


  resetStudioLayout: () => {
    const next = { ...DEFAULT_STUDIO_LAYOUT };
    saveStudioLayoutToStorage(next);
    try {
      if (typeof window !== "undefined") {
        window.localStorage.removeItem("taktlight.liveLayout.v1");
        window.localStorage.removeItem("taktlight.fixturesLayout.v1");
        window.localStorage.removeItem("taktlight.patchLayout.v1");
        window.localStorage.removeItem("taktlight.studioBankColWidthPx");
        window.dispatchEvent(new CustomEvent("taktlight:reset-layout"));
      }
    } catch {
      // ignore storage errors
    }
    set({ studioLayout: next });
  },


  setGizmoAutoFit: (enabled) => set({ gizmoAutoFit: enabled }),

  setShaderGizmoActive: (active) => set({ shaderGizmoActive: active }),

  setLastAutoGizmoBlockId: (blockId) => set({ lastAutoGizmoBlockId: blockId }),


  openSettingsModal: (tab) => {
    const raw = tab ?? get().settingsModalTab ?? "appearance";
    const nextTab: SettingsTabId = raw === "workspace" ? "appearance" : raw;
    set({ settingsModalOpen: true, settingsModalTab: nextTab });
    if (nextTab === "automation") {
      void get().refreshLocalApiStatus();
    }
  },


  closeSettingsModal: () => {
    set({ settingsModalOpen: false });
  },


  setSettingsModalTab: (tab) => {
    const nextTab: SettingsTabId = tab === "workspace" ? "appearance" : tab;
    set({ settingsModalTab: nextTab });
    if (nextTab === "automation") {
      void get().refreshLocalApiStatus();
    }
  },


  setUiScalePct: (pct) => {
    const clamped = clampUiScalePct(pct);
    saveUiScaleToStorage(clamped);
    set({ uiScalePct: clamped });
  },


  stepUiScalePct: (delta) => {
    const next = clampUiScalePct(get().uiScalePct + delta);
    saveUiScaleToStorage(next);
    set({ uiScalePct: next });
  },


  setShowHelpTooltips: (enabled) => {
    saveShowHelpTooltipsToStorage(enabled);
    set({ showHelpTooltips: enabled });
  },


  setStudioBlindMode: (enabled) => {
    set({
      studioBlindMode: enabled,
      studioOutputMode: enabled ? "blind" : "live",
    });
    if (!isTauriEnvironment()) {
      get().applyBinaryFrame(synthesizeSimulationBuffer(get()));
    }
  },


  setAutoCheckReleasesOnStartup: (enabled) => {
    saveReleaseCheckEnabledToStorage(enabled);
    set({ autoCheckReleasesOnStartup: enabled });
  },


  checkForNewRelease: async (options) => {
    const silent = options?.silent ?? false;
    const prev = get().releaseCheckStatus;
    if (!silent) {
      set({
        releaseCheckStatus: {
          ...prev,
          status: "checking",
        },
      });
    }

    const outcome = await fetchLatestGitHubRelease(prev.currentVersion);
    const now = Date.now();
    let next: ReleaseCheckState;
    if (outcome.status === "available") {
      next = {
        ...prev,
        status: "available",
        availableRelease: outcome.release,
        lastCheckedAt: now,
      };
    } else if (outcome.status === "up_to_date") {
      next = {
        ...prev,
        status: "up_to_date",
        availableRelease: null,
        lastCheckedAt: now,
      };
    } else {
      next = silent
        ? prev
        : {
            ...prev,
            status: "offline",
            lastCheckedAt: now,
          };
    }
    set({ releaseCheckStatus: next });
    return next;
  },


  openReleasesPage: async (url) => {
    const safeUrl = url
      ? sanitizeReleaseHtmlUrl(url)
      : GITHUB_RELEASES_PAGE_URL;
    return await openDocsUrl(safeUrl);
  },


  refreshLocalApiStatus: async () => {
    if (isTauriEnvironment()) {
      try {
        const [status, configs] = await Promise.all([
          invoke<LocalApiStatusDto>("get_local_api_status_command"),
          invoke<McpClientConfigsBundleDto>("get_mcp_client_configs_command"),
        ]);
        set({ localApiStatus: status, mcpClientConfigs: configs });
      } catch (err) {
        reportError("Failed to refresh local API status", err, { level: "warn" });
      }
      return;
    }
    const cur = get().localApiStatus;
    set({
      mcpClientConfigs: buildFallbackMcpClientConfigs(cur.port, cur.auth_required),
    });
  },


  configureLocalApi: async (config) => {
    const portErr = validateApiPort(config.port);
    if (portErr) {
      set({
        localApiStatus: { ...get().localApiStatus, last_error: portErr },
        patchToast: `Local API configuration error: ${portErr}`,
      });
      return null;
    }

    if (isTauriEnvironment()) {
      try {
        const status = await invoke<LocalApiStatusDto>("configure_local_api_command", {
          config,
        });
        const configs = await invoke<McpClientConfigsBundleDto>(
          "get_mcp_client_configs_command",
        );
        set({
          localApiStatus: status,
          mcpClientConfigs: configs,
          patchToast: status.running
            ? `Local API listening on ${status.base_url}`
            : "Local API stopped",
        });
        return status;
      } catch (err) {
        const msg = formatErrorMessage(err);
        set({
          localApiStatus: { ...get().localApiStatus, last_error: msg },
          patchToast: `Local API error: ${msg}`,
        });
        return null;
      }
    }

    const trimmedToken = config.bearer_token?.trim() ?? "";
    const authRequired = config.clear_bearer_token
      ? false
      : trimmedToken.length > 0
        ? true
        : get().localApiStatus.auth_required;
    const allowLan = Boolean(config.allow_lan_bind);
    if (config.enabled && allowLan && !authRequired) {
      const msg =
        "LAN Remote Access (0.0.0.0) requires a Bearer token or PIN (at least 4 characters) for venue network safety.";
      set({
        localApiStatus: { ...get().localApiStatus, last_error: msg },
        patchToast: `Local API error: ${msg}`,
      });
      return null;
    }
    const simulated = buildLocalApiStatus(
      config.port,
      config.enabled,
      config.enabled,
      authRequired,
      0,
      null,
      allowLan,
      allowLan ? "192.168.1.50" : null,
    );
    set({
      localApiStatus: simulated,
      mcpClientConfigs: buildFallbackMcpClientConfigs(simulated.port, authRequired),
      patchToast: simulated.running
        ? `Simulated Local API ready on ${simulated.base_url}`
        : "Local API stopped",
    });
    return simulated;
  },


  setSelectedUniverse: (universeId) => {
    const nextUni = Math.max(1, universeId);
    set({ selectedUniverseId: nextUni, focusedPatchUniverse: nextUni });
  },


  setDisplayFormat: (format) => set({ displayFormat: format }),


  selectChannel: (channel) => set({ selectedChannel: channel }),


  toggleHistogram: () =>
    set((state) => ({ histogramOpen: !state.histogramOpen })),


  setWaveformRenderMode: (mode) => set({ waveformRenderMode: mode }),


  cycleWaveformRenderMode: () =>
    set((state) => ({
      waveformRenderMode: nextWaveformRenderMode(state.waveformRenderMode),
    })),


  setShortcutsModalOpen: (open) => set({ shortcutsModalOpen: open }),


  openGettingStarted: () => set({ gettingStartedOpen: true }),


  closeGettingStarted: (dontShowAgain = false) => {
    if (dontShowAgain) {
      saveGettingStartedDismissed(true);
      set({ gettingStartedOpen: false, gettingStartedDismissed: true });
    } else {
      set({ gettingStartedOpen: false });
    }
  },


  dismissToast: () => set({ patchToast: null }),


  resetForTest: () => {
    storeRuntimeRefs.savedProjectFileHandle = null;
    try {
      if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
        window.localStorage.removeItem(STUDIO_LAYOUT_STORAGE_KEY);
        window.localStorage.removeItem(RECENT_PROJECTS_STORAGE_KEY);
        window.localStorage.removeItem(AUDIO_SEARCH_DIRS_STORAGE_KEY);
        window.localStorage.removeItem(GETTING_STARTED_DISMISSED_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    set(createInitialState());
  },
  };
}
