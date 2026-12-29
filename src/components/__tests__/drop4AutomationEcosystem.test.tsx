import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import {
  buildFallbackMcpClientConfigs,
  DEFAULT_LOCAL_API_STATUS,
  validateApiPort,
} from "../../lib/automationEcosystemLogic";
import { useTaktStore } from "../../store/useTaktStore";

describe("Drop 4 — Automation, Local API, MCP & Portable Show Bundles UI", () => {
  beforeEach(() => {
    useTaktStore.setState({
      automationModalOpen: false,
      localApiStatus: { ...DEFAULT_LOCAL_API_STATUS },
      mcpClientConfigs: buildFallbackMcpClientConfigs(8765, false),
      lastBundleActivity: null,
      patchToast: null,
    });
  });

  it("keeps Local API disabled by default with no active topbar pill, and toggles opt-in via Automation modal", async () => {
    render(<App />);

    expect(screen.queryByTestId("topbar-local-api-pill")).toBeNull();
    expect(screen.queryByTestId("automation-settings-modal")).toBeNull();

    // Open Settings -> Automation & API
    fireEvent.click(screen.getByTestId("topbar-settings-btn"));
    fireEvent.click(screen.getByTestId("settings-tab-automation"));

    expect(screen.getByTestId("settings-panel-automation")).toBeInTheDocument();
    expect(useTaktStore.getState().localApiStatus.running).toBe(false);

    // Reject privileged port validation
    expect(validateApiPort(80)).not.toBeNull();
    expect(validateApiPort(8765)).toBeNull();

    // Change port to 9090, generate bearer token, and toggle enabled
    fireEvent.change(screen.getByTestId("local-api-port-input"), {
      target: { value: "9090" },
    });
    fireEvent.click(screen.getByTestId("local-api-generate-token-btn"));
    const tokenInput = screen.getByTestId("local-api-token-input") as HTMLInputElement;
    expect(tokenInput.value.length).toBeGreaterThanOrEqual(16);

    fireEvent.click(screen.getByTestId("local-api-enable-toggle"));

    await waitFor(() => {
      expect(screen.getByTestId("topbar-local-api-pill")).toHaveTextContent("API :9090");
    });

    // Direct Endpoints card reflects updated port across REST, MCP, OpenAPI & WS (#80)
    expect(screen.getByTestId("endpoint-url-rest")).toHaveTextContent("http://127.0.0.1:9090");
    expect(screen.getByTestId("endpoint-url-mcp")).toHaveTextContent("http://127.0.0.1:9090/mcp");
    expect(screen.getByTestId("endpoint-url-openapi")).toHaveTextContent(
      "http://127.0.0.1:9090/openapi.json",
    );

    // Collapsed generic MCP JSON details block reflects updated port and auth header
    const details = screen.getByTestId("mcp-generic-details");
    expect(details).toBeInTheDocument();
    const genericSnippet = screen.getByTestId("mcp-config-snippet").textContent ?? "";
    expect(genericSnippet).toContain("http://127.0.0.1:9090/mcp");
    expect(genericSnippet).toContain("Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>");

    // Per-client snippet tabs & duplicate Bundles tab removed (#80)
    expect(screen.queryByTestId("automation-tab-mcp")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mcp-client-tab-cursor")).not.toBeInTheDocument();
    expect(screen.queryByTestId("automation-tab-bundles")).not.toBeInTheDocument();
  });

  it("exposes Export Bundle and Import Bundle actions in the File menu", () => {
    render(<App />);
    fireEvent.click(screen.getByTestId("menu-file-btn"));
    expect(screen.getByTestId("menu-file-export-bundle")).toBeInTheDocument();
    expect(screen.getByTestId("menu-file-import-bundle")).toBeInTheDocument();
  });
});
