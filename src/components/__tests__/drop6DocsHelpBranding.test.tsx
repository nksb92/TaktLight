import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOCS_BASE_URL } from "../../lib/helpLinks";
import { HelpLink } from "../HelpLink";
import { TaktLightLogo } from "../TaktLightLogo";
import { TopStatusBar } from "../TopStatusBar";

describe("Drop 6 — Brand Logo, HelpLink, and TopStatusBar Help Menu", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders TaktLightLogo with default and custom classes", () => {
    const { rerender } = render(<TaktLightLogo />);
    const mark = screen.getByTestId("taktlight-logo-mark");
    expect(mark).toBeInTheDocument();
    expect(mark).toHaveAttribute("class", "w-6 h-6");

    rerender(<TaktLightLogo className="w-8 h-8" />);
    expect(screen.getByTestId("taktlight-logo-mark")).toHaveAttribute(
      "class",
      "w-8 h-8",
    );
  });

  it("renders HelpLink in compact and non-compact modes and opens docs on click", () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const { rerender } = render(<HelpLink topic="patch" />);

    const btn = screen.getByTestId("help-link-patch");
    expect(btn).toHaveTextContent("Docs");
    fireEvent.click(btn);
    expect(openSpy).toHaveBeenCalledWith(
      `${DOCS_BASE_URL}/guide/workspaces/#patch`,
      "_blank",
      "noopener,noreferrer",
    );

    rerender(
      <HelpLink
        topic="apiMcp"
        label="API & MCP Guide"
        compact={false}
        testId="custom-api-help"
      />,
    );
    const customBtn = screen.getByTestId("custom-api-help");
    expect(customBtn).toHaveTextContent("API & MCP Guide");
    fireEvent.click(customBtn);
    expect(openSpy).toHaveBeenCalledWith(
      `${DOCS_BASE_URL}/howto/api-and-mcp/`,
      "_blank",
      "noopener,noreferrer",
    );

    rerender(<HelpLink topic="studio" label="Studio Docs" />);
    fireEvent.click(screen.getByTestId("help-link-studio"));
    expect(openSpy).toHaveBeenCalledWith(
      `${DOCS_BASE_URL}/guide/workspaces/#studio`,
      "_blank",
      "noopener,noreferrer",
    );

    rerender(<HelpLink topic="timeline" />);
    fireEvent.click(screen.getByTestId("help-link-timeline"));
    expect(openSpy).toHaveBeenCalledWith(
      `${DOCS_BASE_URL}/guide/workspaces/#timeline`,
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("opens and navigates every entry in the TopStatusBar Help menu", () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    render(<TopStatusBar />);

    expect(screen.getByTestId("taktlight-logo-mark")).toBeInTheDocument();

    const menuItems: Array<{ testId: string; expectedUrl: string }> = [
      {
        testId: "menu-help-quickstart",
        expectedUrl: `${DOCS_BASE_URL}/guide/quickstart/`,
      },
      {
        testId: "menu-help-workspaces",
        expectedUrl: `${DOCS_BASE_URL}/guide/workspaces/`,
      },
      {
        testId: "menu-help-hardware",
        expectedUrl: `${DOCS_BASE_URL}/howto/hardware-and-network/`,
      },
      {
        testId: "menu-help-programming",
        expectedUrl: `${DOCS_BASE_URL}/howto/show-programming/`,
      },
      {
        testId: "menu-help-api",
        expectedUrl: `${DOCS_BASE_URL}/howto/api-and-mcp/`,
      },
      {
        testId: "menu-help-starter-shows",
        expectedUrl: `${DOCS_BASE_URL}/guide/starter-shows/`,
      },
      {
        testId: "menu-help-troubleshooting",
        expectedUrl: `${DOCS_BASE_URL}/howto/troubleshooting/`,
      },
    ];

    const helpBtn = screen.getByTestId("menu-help-btn");
    for (const item of menuItems) {
      fireEvent.click(helpBtn);
      expect(screen.getByTestId("menu-help-dropdown")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId(item.testId));
      expect(openSpy).toHaveBeenCalledWith(
        item.expectedUrl,
        "_blank",
        "noopener,noreferrer",
      );
      expect(screen.queryByTestId("menu-help-dropdown")).not.toBeInTheDocument();
    }

    // Toggling Help button twice closes dropdown cleanly
    fireEvent.click(helpBtn);
    expect(screen.getByTestId("menu-help-dropdown")).toBeInTheDocument();
    fireEvent.click(helpBtn);
    expect(screen.queryByTestId("menu-help-dropdown")).not.toBeInTheDocument();
  });
});
