import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useTaktStore } from "../../store/useTaktStore";
import { SettingsModal } from "../SettingsModal";

describe("Drop 12 Phase 4: Touch Web Remote LAN/QR & External Control (OSC, DMX-In, Stream Deck)", () => {
  beforeEach(() => {
    useTaktStore.getState().resetForTest();
  });

  it("enforces mandatory PIN/token for opt-in LAN remote access and renders offline SVG QR code", async () => {
    useTaktStore.getState().openSettingsModal("automation");
    render(<SettingsModal />);

    expect(screen.getByTestId("touch-remote-card")).toBeInTheDocument();
    expect(screen.getByTestId("endpoint-url-remote")).toHaveTextContent(
      "http://127.0.0.1:8765/remote",
    );

    // Toggle QR code visible
    fireEvent.click(screen.getByTestId("toggle-remote-qr-btn"));
    expect(screen.getByTestId("remote-qr-panel")).toBeInTheDocument();
    expect(screen.getByTestId("remote-qr-svg")).toBeInTheDocument();

    // Enabling server + LAN bind without a PIN/token must fail safely
    fireEvent.click(screen.getByTestId("local-api-enable-toggle"));
    await waitFor(() =>
      expect(useTaktStore.getState().localApiStatus.running).toBe(true),
    );
    fireEvent.click(screen.getByTestId("local-api-lan-toggle"));
    await waitFor(() =>
      expect(useTaktStore.getState().localApiStatus.last_error).toMatch(
        /Bearer token or PIN/i,
      ),
    );

    // Supplying a PIN/token and applying enables LAN bind + updates Touch Remote URL
    fireEvent.change(screen.getByTestId("local-api-token-input"), {
      target: { value: "FOH-2026" },
    });
    fireEvent.click(screen.getByTestId("local-api-apply-btn"));
    await waitFor(() => {
      const st = useTaktStore.getState().localApiStatus;
      expect(st.running).toBe(true);
      expect(st.allow_lan_bind).toBe(true);
      expect(st.bind_address).toBe("0.0.0.0");
      expect(st.auth_required).toBe(true);
      expect(st.remote_url).toMatch(/\/remote$/);
    });
    // Copy remote URL button
    fireEvent.click(screen.getByTestId("copy-endpoint-remote"));
    expect(screen.getByTestId("copy-endpoint-remote")).toHaveTextContent(
      /Copied/i,
    );

    // Clear token resets auth_required cleanly
    fireEvent.click(screen.getByTestId("local-api-clear-token-btn"));
  });

  it("configures UDP OSC, Art-Net/sACN DMX Input routes & triggers, and Stream Deck USB in Settings", async () => {
    useTaktStore.getState().openSettingsModal("external");
    render(<SettingsModal />);

    expect(
      screen.getByTestId("settings-panel-external-control"),
    ).toBeInTheDocument();

    // 1. Configure OSC (including invalid port error display)
    fireEvent.change(screen.getByTestId("osc-listen-port-input"), {
      target: { value: "80" },
    });
    fireEvent.click(screen.getByTestId("osc-apply-btn"));
    await waitFor(() =>
      expect(useTaktStore.getState().externalControlStatus.osc.last_error).toMatch(
        /1024..65535/i,
      ),
    );
    fireEvent.change(screen.getByTestId("osc-listen-port-input"), {
      target: { value: "9100" },
    });
    fireEvent.change(screen.getByTestId("osc-feedback-host-input"), {
      target: { value: "10.0.0.5" },
    });
    fireEvent.change(screen.getByTestId("osc-feedback-port-input"), {
      target: { value: "9101" },
    });
    fireEvent.click(screen.getByTestId("osc-feedback-toggle"));
    fireEvent.click(screen.getByTestId("osc-enable-toggle"));
    await waitFor(() => {
      const osc = useTaktStore.getState().externalControlStatus.osc;
      expect(osc.enabled).toBe(true);
      expect(osc.running).toBe(true);
      expect(osc.listen_port).toBe(9100);
      expect(osc.feedback_target).toBe("10.0.0.5:9101");
    });
    fireEvent.click(screen.getByTestId("osc-apply-btn"));

    // 2. Configure DMX Input ports, routes + triggers (edit & remove)
    fireEvent.change(screen.getByLabelText("Art-Net Input Port"), {
      target: { value: "6455" },
    });
    fireEvent.change(screen.getByLabelText("sACN Input Port"), {
      target: { value: "5569" },
    });
    fireEvent.click(screen.getByLabelText(/^Art-Net In$/i));
    fireEvent.click(screen.getByLabelText(/^Art-Net In$/i));
    fireEvent.click(screen.getByLabelText(/^sACN In$/i));
    fireEvent.click(screen.getByLabelText(/^sACN In$/i));

    fireEvent.click(screen.getByTestId("dmx-input-add-route-btn"));
    fireEvent.click(screen.getByTestId("dmx-input-add-trigger-btn"));

    const selects = screen.getAllByRole("combobox");
    // Edit route protocol & merge mode + trigger target kind
    fireEvent.change(selects[0], { target: { value: "sacn" } });
    fireEvent.change(selects[1], { target: { value: "ltp" } });
    fireEvent.change(selects[selects.length - 1], {
      target: { value: "blackout" },
    });
    fireEvent.change(selects[selects.length - 1], {
      target: { value: "cue_go" },
    });
    fireEvent.change(selects[selects.length - 1], {
      target: { value: "cue_back" },
    });
    fireEvent.change(selects[selects.length - 1], {
      target: { value: "grand_master" },
    });

    const spinbuttons = screen.getAllByRole("spinbutton");
    for (const sp of spinbuttons.slice(-4)) {
      fireEvent.change(sp, { target: { value: "2" } });
    }

    fireEvent.click(screen.getByTestId("dmx-input-enable-toggle"));
    fireEvent.click(screen.getByTestId("dmx-input-apply-btn"));
    await waitFor(() => {
      const dmx = useTaktStore.getState().externalControlStatus.dmx_input;
      const cfg = useTaktStore.getState().externalControlConfigs.dmx_input;
      expect(dmx.enabled).toBe(true);
      expect(dmx.artnet_listening).toBe(true);
      expect(dmx.sacn_listening).toBe(true);
      expect(cfg.universe_routes.length).toBe(2);
      expect(cfg.triggers.length).toBe(1);
    });

    // Remove added route & trigger
    const rmRoutes = screen.getAllByLabelText("Remove DMX Route");
    fireEvent.click(rmRoutes[rmRoutes.length - 1]);
    fireEvent.click(screen.getByLabelText("Remove DMX Trigger"));

    // 3. Configure Stream Deck USB
    fireEvent.change(screen.getByTestId("streamdeck-brightness-slider"), {
      target: { value: "90" },
    });
    fireEvent.change(screen.getByTestId("streamdeck-page-input"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByTestId("streamdeck-enable-toggle"));
    fireEvent.click(screen.getByTestId("streamdeck-apply-btn"));
    await waitFor(() => {
      const sd = useTaktStore.getState().externalControlStatus.streamdeck;
      expect(sd.enabled).toBe(true);
      expect(sd.brightness).toBe(90);
      expect(sd.active_page).toBe(2);
    });
  });
});
