import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  formatUniverseProtocolSublabel,
  hasCrossProtocolWarning,
  inheritNextUniverse,
} from "../../lib/patchLogic";
import {
  type UniverseConfig,
  type UsbDmxDeviceInfo,
  useTaktStore,
} from "../../store/useTaktStore";
import { DmxMonitor } from "../DmxMonitor";
import { PatchView } from "../PatchView";
import { TopStatusBar } from "../TopStatusBar";

const MOCK_ENTTEC: UsbDmxDeviceInfo = {
  port_name: "COM4",
  vid: 0x0403,
  pid: 0x6001,
  serial_number: "EN123456",
  manufacturer: "ENTTEC",
  product: "DMX USB PRO",
  is_known_dmx_usb: true,
  suggested_profile: "enttec_pro",
};

const MOCK_CH340: UsbDmxDeviceInfo = {
  port_name: "/dev/ttyUSB0",
  vid: 0x1a86,
  pid: 0x7523,
  serial_number: null,
  manufacturer: "QinHeng",
  product: "USB Serial",
  is_known_dmx_usb: false,
  suggested_profile: "open_dmx",
};

describe("Drop 9: Optional USB-DMX Output", () => {
  const initialState = useTaktStore.getState();

  beforeEach(() => {
    useTaktStore.setState(initialState, true);
  });

  afterEach(() => {
    cleanup();
  });

  it("handles patchLogic inheritance, cross-protocol warnings, and sublabels for USB-DMX", () => {
    const u1: UniverseConfig = {
      id: 1,
      protocol: {
        protocol: "usb_dmx",
        profile: "enttec_pro",
        device_serial: "EN123456",
        port_name: "COM4",
        port_index: 1,
      },
    };
    const u2 = inheritNextUniverse(u1, 2);
    expect(u2.protocol).toEqual({
      protocol: "usb_dmx",
      profile: "enttec_pro",
      device_serial: "EN123456",
      port_name: "COM4",
      port_index: 2,
    });
    expect(formatUniverseProtocolSublabel(u1)).toBe("ENTTEC Pro · EN123456");
    expect(formatUniverseProtocolSublabel(u2)).toBe("ENTTEC Pro P2 · EN123456");

    const u3 = inheritNextUniverse(u2, 3);
    expect(u3.protocol).toEqual({
      protocol: "usb_dmx",
      profile: "enttec_pro",
      device_serial: null,
      port_name: null,
      port_index: 1,
    });
    expect(formatUniverseProtocolSublabel(u3)).toBe("ENTTEC Pro · Auto");

    const openDmx: UniverseConfig = {
      id: 4,
      protocol: {
        protocol: "usb_dmx",
        profile: "open_dmx",
        device_serial: null,
        port_name: "/dev/ttyUSB0",
        port_index: 1,
      },
    };
    expect(formatUniverseProtocolSublabel(openDmx)).toBe(
      "Open DMX · /dev/ttyUSB0",
    );

    const artNet: UniverseConfig = {
      id: 5,
      protocol: {
        protocol: "art_net",
        mode: { mode: "broadcast" },
        net: 0,
        subnet: 0,
        uni: 0,
      },
    };
    expect(hasCrossProtocolWarning(u1, artNet)).toBe(true);
    expect(hasCrossProtocolWarning(u1, openDmx)).toBe(true);
    expect(hasCrossProtocolWarning(u1, u2)).toBe(false);
  });

  it("supports USB-DMX configuration, device selection, and rescan in PatchView", async () => {
    useTaktStore.setState({
      usbDmxDevices: [MOCK_ENTTEC, MOCK_CH340],
      outputEnabled: true,
    });

    render(<PatchView />);

    // Open protocol popover for Universe 1 and switch to USB-DMX
    fireEvent.click(screen.getByTestId("universe-protocol-btn-1"));
    const protoSelect = screen.getByLabelText("Universe 1 Protocol");
    fireEvent.change(protoSelect, { target: { value: "usb_dmx" } });

    expect(screen.getByTestId("universe-protocol-btn-1").textContent).toContain(
      "USB-DMX",
    );

    // Select specific device by serial
    const devSelect = screen.getByLabelText("Universe 1 USB-DMX Device");
    fireEvent.change(devSelect, { target: { value: "serial::EN123456" } });
    expect(useTaktStore.getState().universes[0].protocol).toMatchObject({
      protocol: "usb_dmx",
      profile: "enttec_pro",
      device_serial: "EN123456",
      port_name: "COM4",
      port_index: 1,
    });

    // Switch to Port 2 (Mk2)
    const portSelect = screen.getByLabelText("Universe 1 USB-DMX Output Port");
    fireEvent.change(portSelect, { target: { value: "2" } });
    expect(useTaktStore.getState().universes[0].protocol).toMatchObject({
      port_index: 2,
    });

    // Switch to Open DMX / FTDI and port-hint device
    const profileSelect = screen.getByLabelText("Universe 1 USB-DMX Profile");
    fireEvent.change(profileSelect, { target: { value: "open_dmx" } });
    fireEvent.change(devSelect, { target: { value: "port::/dev/ttyUSB0" } });
    expect(useTaktStore.getState().universes[0].protocol).toMatchObject({
      protocol: "usb_dmx",
      profile: "open_dmx",
      device_serial: null,
      port_name: "/dev/ttyUSB0",
      port_index: 1,
    });

    // Switch back to Auto and click Rescan
    fireEvent.change(devSelect, { target: { value: "auto" } });
    fireEvent.click(
      screen.getByLabelText("Rescan USB-DMX devices for Universe 1"),
    );
    expect(useTaktStore.getState().universes[0].protocol).toMatchObject({
      device_serial: null,
      port_name: null,
    });

    // Disconnected saved serial & port options render cleanly
    await useTaktStore.getState().configureUniverse({
      id: 1,
      protocol: {
        protocol: "usb_dmx",
        profile: "enttec_pro",
        device_serial: "EN_OFFLINE",
        port_name: null,
        port_index: 1,
      },
    });
    expect(screen.getByText("EN_OFFLINE (Disconnected)")).toBeTruthy();

    await useTaktStore.getState().configureUniverse({
      id: 1,
      protocol: {
        protocol: "usb_dmx",
        profile: "open_dmx",
        device_serial: null,
        port_name: "COM99",
        port_index: 1,
      },
    });
    expect(screen.getByText("COM99 (Disconnected)")).toBeTruthy();
  });

  it("shows TX ON and USB ON in TopStatusBar when USB-DMX is active even with Ethernet offline", async () => {
    useTaktStore.setState({
      isOffline: true,
      outputEnabled: true,
      usbDmxDevices: [MOCK_ENTTEC, MOCK_CH340],
    });
    await useTaktStore.getState().configureUniverse({
      id: 1,
      protocol: {
        protocol: "usb_dmx",
        profile: "enttec_pro",
        device_serial: null,
        port_name: null,
        port_index: 1,
      },
    });

    render(<TopStatusBar />);

    expect(screen.getByTestId("network-status-badge").textContent).toBe("TX ON");
    expect(screen.getByTestId("usb-dmx-status-badge").textContent).toContain(
      "USB ON",
    );

    // Open USB-DMX popover and update preferred device
    fireEvent.click(screen.getByTestId("usb-dmx-status-badge"));
    expect(screen.getByTestId("usb-dmx-status-popover")).toBeTruthy();
    const prefSelect = screen.getByLabelText("Preferred USB-DMX Device");
    fireEvent.change(prefSelect, { target: { value: "serial::EN123456" } });
    expect(useTaktStore.getState().preferredUsbDmxSerial).toBe("EN123456");

    fireEvent.change(prefSelect, { target: { value: "port::/dev/ttyUSB0" } });
    expect(useTaktStore.getState().preferredUsbDmxPort).toBe("/dev/ttyUSB0");

    fireEvent.change(prefSelect, { target: { value: "auto" } });
    expect(useTaktStore.getState().preferredUsbDmxSerial).toBeNull();

    fireEvent.click(screen.getByLabelText("Rescan USB-DMX adapters"));

    // Pause output -> TX OFF / USB OFF
    await useTaktStore.getState().setOutputEnabled(false);
    expect(screen.getByTestId("network-status-badge").textContent).toBe(
      "TX OFF",
    );
    expect(screen.getByTestId("usb-dmx-status-badge").textContent).toContain(
      "USB OFF",
    );
  });

  it("shows USB ERR and USB WAIT states in TopStatusBar and USB-DMX badges in DmxMonitor", async () => {
    useTaktStore.setState({
      isOffline: true,
      outputEnabled: true,
      usbDmxDevices: [],
      lastUsbDmxError:
        "Permission denied opening /dev/ttyUSB0 — add your user to the 'dialout' group",
    });
    await useTaktStore.getState().configureUniverse({
      id: 1,
      protocol: {
        protocol: "usb_dmx",
        profile: "open_dmx",
        device_serial: null,
        port_name: "/dev/ttyUSB0",
        port_index: 1,
      },
    });

    const { rerender } = render(<TopStatusBar />);
    expect(screen.getByTestId("usb-dmx-status-badge").textContent).toContain(
      "USB ERR",
    );

    useTaktStore.setState({ lastUsbDmxError: null });
    rerender(<TopStatusBar />);
    expect(screen.getByTestId("usb-dmx-status-badge").textContent).toContain(
      "USB WAIT",
    );
    cleanup();

    render(<DmxMonitor />);
    expect(screen.getByTestId("universe-tab-1").textContent).toContain(
      "USB-DMX",
    );
    expect(
      screen.getByTestId("monitor-usb-dmx-binding-badge").textContent,
    ).toContain("USB-DMX");
  });

  it("repro_bug4_js_xml_roundtrips_v1_4_usb_dmx_universes_without_corrupting_to_artnet", async () => {
    await useTaktStore.getState().configureUniverse({
      id: 1,
      protocol: {
        protocol: "usb_dmx",
        profile: "enttec_pro",
        device_serial: "EN123456",
        port_name: "COM4",
        port_index: 2,
      },
    });
    const xml = await useTaktStore.getState().exportShowXml();
    expect(xml).toContain('protocol="usb_dmx"');

    await useTaktStore.getState().newProject();
    await useTaktStore.getState().importShowXml(xml);

    expect(useTaktStore.getState().universes[0].protocol).toEqual({
      protocol: "usb_dmx",
      profile: "enttec_pro",
      device_serial: "EN123456",
      port_name: "COM4",
      port_index: 2,
    });
    expect(xml).toContain('version="1.4"');
  });

  it("repro_bug5_web_sim_recomputes_usb_dmx_bindings_on_undo_redo", async () => {
    useTaktStore.setState({
      isOffline: true,
      outputEnabled: true,
      usbDmxDevices: [MOCK_ENTTEC],
    });
    await useTaktStore.getState().configureUniverse({
      id: 1,
      protocol: {
        protocol: "usb_dmx",
        profile: "enttec_pro",
        device_serial: "EN123456",
        port_name: "COM4",
        port_index: 1,
      },
    });
    expect(useTaktStore.getState().usbDmxBindings).toHaveLength(1);

    await useTaktStore.getState().undoShow();
    expect(useTaktStore.getState().universes[0].protocol.protocol).toBe("art_net");
    expect(useTaktStore.getState().usbDmxBindings).toHaveLength(0);

    await useTaktStore.getState().redoShow();
    expect(useTaktStore.getState().universes[0].protocol.protocol).toBe("usb_dmx");
    expect(useTaktStore.getState().usbDmxBindings).toHaveLength(1);
  });

  it("repro_bug6_top_status_bar_shows_disconnected_preferred_device_and_allows_reset_to_auto", () => {
    useTaktStore.setState({
      isOffline: true,
      outputEnabled: true,
      usbDmxDevices: [MOCK_CH340],
      preferredUsbDmxSerial: "EN_UNPLUGGED",
      preferredUsbDmxPort: null,
    });

    const { rerender } = render(<TopStatusBar />);
    fireEvent.click(screen.getByTestId("usb-dmx-status-badge"));
    const prefSelect = screen.getByLabelText(
      "Preferred USB-DMX Device",
    ) as HTMLSelectElement;

    // Must render a (Disconnected) option so value="serial::EN_UNPLUGGED" actually matches
    // instead of silently snapping the DOM select to "auto" and swallowing reset-to-auto changes.
    expect(prefSelect.value).toBe("serial::EN_UNPLUGGED");
    fireEvent.change(prefSelect, { target: { value: "auto" } });
    expect(useTaktStore.getState().preferredUsbDmxSerial).toBeNull();

    // Disconnected preferred port option also renders and clears cleanly
    useTaktStore.setState({
      preferredUsbDmxSerial: null,
      preferredUsbDmxPort: "COM99",
    });
    rerender(<TopStatusBar />);
    const prefSelectPort = screen.getByLabelText(
      "Preferred USB-DMX Device",
    ) as HTMLSelectElement;
    expect(prefSelectPort.value).toBe("port::COM99");
    fireEvent.change(prefSelectPort, { target: { value: "auto" } });
    expect(useTaktStore.getState().preferredUsbDmxPort).toBeNull();

    // Escape key dismisses popover; outside click also dismisses popover
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("usb-dmx-status-popover")).toBeNull();

    fireEvent.click(screen.getByTestId("usb-dmx-status-badge"));
    expect(screen.getByTestId("usb-dmx-status-popover")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("usb-dmx-status-popover")).toBeNull();
  });

  it("repro_bug7_compute_rgb_waveform_color_handles_nan_inputs_safely", async () => {
    const { computeRgbWaveformColor } = await import("../../lib/timelineLogic");
    const color = computeRgbWaveformColor(Number.NaN, 0.5, 0.2);
    expect(color).not.toContain("NaN");
  });
});
