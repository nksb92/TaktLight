import { invoke } from "@tauri-apps/api/core";
import type {
  DmxInputConfig,
  DmxInputStatus,
  OscConfig,
  OscStatus,
  StreamDeckConfig,
  StreamDeckStatus,
} from "../../types/generated";
import { isTauriEnvironment } from "../storage";
import type { StoreGet, StoreSet } from "../types";

export interface ExternalControlStatusDto {
  osc: OscStatus;
  dmx_input: DmxInputStatus;
  streamdeck: StreamDeckStatus;
}

export interface ExternalControlConfigsDto {
  osc: OscConfig;
  dmx_input: DmxInputConfig;
  streamdeck: StreamDeckConfig;
}

export const DEFAULT_OSC_CONFIG: OscConfig = {
  enabled: false,
  listen_port: 9000,
  feedback_enabled: false,
  feedback_host: "127.0.0.1",
  feedback_port: 9001,
};

export const DEFAULT_DMX_INPUT_CONFIG: DmxInputConfig = {
  enabled: false,
  listen_artnet: true,
  artnet_port: 6454,
  listen_sacn: true,
  sacn_port: 5568,
  universe_routes: [
    {
      universe_id: 1,
      protocol: "art_net",
      merge_mode: "htp",
      enabled: true,
    },
  ],
  triggers: [],
  allow_loopback_sources: false,
};

export const DEFAULT_STREAMDECK_CONFIG: StreamDeckConfig = {
  enabled: false,
  brightness: 75,
  active_page: 0,
  preferred_serial: null,
};

export const DEFAULT_EXTERNAL_CONTROL_STATUS: ExternalControlStatusDto = {
  osc: {
    enabled: false,
    running: false,
    listen_port: 9000,
    feedback_enabled: false,
    feedback_target: "127.0.0.1:9001",
    rx_packets: 0,
    tx_packets: 0,
    last_message: null,
    last_error: null,
  },
  dmx_input: {
    enabled: false,
    running: false,
    artnet_listening: false,
    sacn_listening: false,
    artnet_port: 6454,
    sacn_port: 5568,
    rx_packets: 0,
    active_universes: [],
    last_source_ip: null,
    last_error: null,
  },
  streamdeck: {
    enabled: false,
    connected: false,
    active_page: 0,
    brightness: 75,
    connected_device: null,
    detected_devices: [],
    last_event: null,
    last_error: null,
  },
};

export const DEFAULT_EXTERNAL_CONTROL_CONFIGS: ExternalControlConfigsDto = {
  osc: DEFAULT_OSC_CONFIG,
  dmx_input: DEFAULT_DMX_INPUT_CONFIG,
  streamdeck: DEFAULT_STREAMDECK_CONFIG,
};

export function createExternalControlSlice(set: StoreSet, _get: StoreGet) {
  return {
    refreshExternalControl: async () => {
      if (!isTauriEnvironment()) return;
      try {
        const [status, configs] = await Promise.all([
          invoke<ExternalControlStatusDto>("get_external_control_status_command"),
          invoke<ExternalControlConfigsDto>("get_external_control_configs_command"),
        ]);
        set({
          externalControlStatus: status,
          externalControlConfigs: configs,
        });
      } catch (err) {
        set({ patchToast: `External control status error: ${String(err)}` });
      }
    },

    configureOsc: async (config: OscConfig) => {
      if (!isTauriEnvironment()) {
        if (config.listen_port !== 0 && config.listen_port < 1024) {
          set((s) => ({
            externalControlStatus: {
              ...s.externalControlStatus,
              osc: {
                ...s.externalControlStatus.osc,
                last_error: "OSC listen port must be 1024..65535.",
              },
            },
          }));
          return;
        }
        set((s) => ({
          externalControlConfigs: {
            ...s.externalControlConfigs,
            osc: config,
          },
          externalControlStatus: {
            ...s.externalControlStatus,
            osc: {
              ...s.externalControlStatus.osc,
              enabled: config.enabled,
              running: config.enabled,
              listen_port: config.listen_port,
              feedback_enabled: config.feedback_enabled,
              feedback_target: `${config.feedback_host}:${config.feedback_port}`,
              last_error: null,
            },
          },
        }));
        return;
      }
      try {
        const status = await invoke<ExternalControlStatusDto>(
          "configure_osc_command",
          { config },
        );
        set((s) => ({
          externalControlStatus: status,
          externalControlConfigs: {
            ...s.externalControlConfigs,
            osc: config,
          },
        }));
      } catch (err) {
        set({ patchToast: `OSC configuration failed: ${String(err)}` });
      }
    },

    configureDmxInput: async (config: DmxInputConfig) => {
      if (!isTauriEnvironment()) {
        set((s) => ({
          externalControlConfigs: {
            ...s.externalControlConfigs,
            dmx_input: config,
          },
          externalControlStatus: {
            ...s.externalControlStatus,
            dmx_input: {
              ...s.externalControlStatus.dmx_input,
              enabled: config.enabled,
              running: config.enabled,
              artnet_listening: config.enabled && config.listen_artnet,
              sacn_listening: config.enabled && config.listen_sacn,
              artnet_port: config.artnet_port,
              sacn_port: config.sacn_port,
              last_error: null,
            },
          },
        }));
        return;
      }
      try {
        const status = await invoke<ExternalControlStatusDto>(
          "configure_dmx_input_command",
          { config },
        );
        set((s) => ({
          externalControlStatus: status,
          externalControlConfigs: {
            ...s.externalControlConfigs,
            dmx_input: config,
          },
        }));
      } catch (err) {
        set({ patchToast: `DMX Input configuration failed: ${String(err)}` });
      }
    },

    configureStreamdeck: async (config: StreamDeckConfig) => {
      if (!isTauriEnvironment()) {
        set((s) => ({
          externalControlConfigs: {
            ...s.externalControlConfigs,
            streamdeck: config,
          },
          externalControlStatus: {
            ...s.externalControlStatus,
            streamdeck: {
              ...s.externalControlStatus.streamdeck,
              enabled: config.enabled,
              brightness: config.brightness,
              active_page: config.active_page,
              last_error: null,
            },
          },
        }));
        return;
      }
      try {
        const status = await invoke<ExternalControlStatusDto>(
          "configure_streamdeck_command",
          { config },
        );
        set((s) => ({
          externalControlStatus: status,
          externalControlConfigs: {
            ...s.externalControlConfigs,
            streamdeck: config,
          },
        }));
      } catch (err) {
        set({ patchToast: `Stream Deck configuration failed: ${String(err)}` });
      }
    },
  };
}
