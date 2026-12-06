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

    // Open View -> Automation & API...
    fireEvent.click(screen.getByTestId("menu-view-btn"));
    fireEvent.click(screen.getByTestId("menu-view-automation-api"));

    expect(screen.getByTestId("automation-settings-modal")).toBeInTheDocument();
    expect(screen.getByTestId("automation-modal-status-badge")).toHaveTextContent(
      "API STOPPED",
    );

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
      expect(screen.getByTestId("automation-modal-status-badge")).toHaveTextContent(
        "LISTENING 127.0.0.1:9090",
      );
    });
    expect(screen.getByTestId("topbar-local-api-pill")).toHaveTextContent("API :9090");

    // MCP tab reflects updated port and auth header across all 4 clients
    fireEvent.click(screen.getByTestId("automation-tab-mcp"));
    expect(screen.getByTestId("mcp-client-tab-claude_desktop")).toBeInTheDocument();
    expect(screen.getByTestId("mcp-client-tab-cursor")).toBeInTheDocument();
    expect(screen.getByTestId("mcp-client-tab-antigravity")).toBeInTheDocument();
    expect(screen.getByTestId("mcp-client-tab-generic")).toBeInTheDocument();

    const cursorSnippet = screen.getByTestId("mcp-config-snippet").textContent ?? "";
    expect(cursorSnippet).toContain("http://127.0.0.1:9090/mcp");
    expect(cursorSnippet).toContain("Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>");

    fireEvent.click(screen.getByTestId("mcp-client-tab-claude_desktop"));
    const claudeSnippet = screen.getByTestId("mcp-config-snippet").textContent ?? "";
    expect(claudeSnippet).toContain("taktlight-mcp");
    expect(claudeSnippet).toContain("TAKTLIGHT_API_TOKEN");

    // Bundles tab triggers export flow
    fireEvent.click(screen.getByTestId("automation-tab-bundles"));
    fireEvent.click(screen.getByTestId("bundle-export-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("bundle-last-activity")).toBeInTheDocument();
    });
  });

  it("exposes Export Bundle and Import Bundle actions in the File menu", () => {
    render(<App />);
    fireEvent.click(screen.getByTestId("menu-file-btn"));
    expect(screen.getByTestId("menu-file-export-bundle")).toBeInTheDocument();
    expect(screen.getByTestId("menu-file-import-bundle")).toBeInTheDocument();
  });
});
