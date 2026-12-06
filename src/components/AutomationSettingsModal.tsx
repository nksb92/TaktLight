import {
  Archive,
  Check,
  Copy,
  KeyRound,
  PackageOpen,
  Plug,
  RefreshCw,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  generateRandomBearerToken,
  validateApiPort,
} from "../lib/automationEcosystemLogic";
import { useTaktStore } from "../store/useTaktStore";

type AutomationTab = "api" | "mcp" | "bundles";

export function AutomationSettingsModal() {
  const open = useTaktStore((s) => s.automationModalOpen);
  const setOpen = useTaktStore((s) => s.setAutomationModalOpen);
  const apiStatus = useTaktStore((s) => s.localApiStatus);
  const mcpConfigs = useTaktStore((s) => s.mcpClientConfigs);
  const lastBundleActivity = useTaktStore((s) => s.lastBundleActivity);
  const configureLocalApi = useTaktStore((s) => s.configureLocalApi);
  const exportShowBundle = useTaktStore((s) => s.exportShowBundle);
  const importShowBundle = useTaktStore((s) => s.importShowBundle);

  const [tab, setTab] = useState<AutomationTab>("api");
  const [enabledDraft, setEnabledDraft] = useState(apiStatus.enabled);
  const [portDraft, setPortDraft] = useState(String(apiStatus.port));
  const [tokenDraft, setTokenDraft] = useState("");
  const [selectedClientId, setSelectedClientId] = useState("cursor");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEnabledDraft(apiStatus.enabled);
    setPortDraft(String(apiStatus.port));
  }, [open, apiStatus.enabled, apiStatus.port]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const parsedPort = Number.parseInt(portDraft.trim(), 10);
  const portError = validateApiPort(parsedPort);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard API may be unavailable in headless test environments
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? null : cur));
    }, 1500);
  };

  const applyApiSettings = async (nextEnabled?: boolean) => {
    const portNum = Number.parseInt(portDraft.trim(), 10);
    if (validateApiPort(portNum)) return;
    setBusy(true);
    try {
      await configureLocalApi({
        enabled: nextEnabled ?? enabledDraft,
        port: portNum,
        bearer_token: tokenDraft.trim().length > 0 ? tokenDraft.trim() : null,
      });
    } finally {
      setBusy(false);
    }
  };

  const activeSnippet =
    mcpConfigs?.snippets.find((s) => s.id === selectedClientId) ??
    mcpConfigs?.snippets[0] ??
    null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Automation, Local API, MCP & Bundles"
      data-testid="automation-settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-2xl rounded-panel border border-steel bg-slate-dark shadow-2xl flex flex-col max-h-[88vh] overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-steel flex items-center justify-between gap-3 bg-pitch">
          <div className="flex items-center gap-2.5">
            <Plug className="w-4 h-4 text-ember" />
            <h2 className="font-sans text-sm font-semibold text-frost">
              Automation, Local API &amp; Ecosystem
            </h2>
            <span
              data-testid="automation-modal-status-badge"
              className={`px-2 py-0.5 rounded border font-mono text-[10px] ${
                apiStatus.running
                  ? "bg-pine/20 border-pine text-frost"
                  : "bg-ink border-steel text-fog"
              }`}
            >
              {apiStatus.running
                ? `LISTENING 127.0.0.1:${apiStatus.port}`
                : "API STOPPED"}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close Automation Settings"
            data-testid="automation-modal-close"
            onClick={() => setOpen(false)}
            className="p-1 rounded border border-steel bg-ink text-fog hover:text-frost hover:border-fog"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-2.5 border-b border-steel/80 flex items-center gap-1.5 bg-slate-dark font-mono text-xs">
          <button
            type="button"
            data-testid="automation-tab-api"
            onClick={() => setTab("api")}
            className={`px-3 py-1.5 rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
              tab === "api"
                ? "bg-pitch border-ember text-frost"
                : "bg-ink/60 border-steel/60 text-fog hover:text-mist"
            }`}
          >
            <Plug className="w-3.5 h-3.5" />
            <span>Local HTTP / WS API</span>
          </button>
          <button
            type="button"
            data-testid="automation-tab-mcp"
            onClick={() => setTab("mcp")}
            className={`px-3 py-1.5 rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
              tab === "mcp"
                ? "bg-pitch border-ember text-frost"
                : "bg-ink/60 border-steel/60 text-fog hover:text-mist"
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>MCP Server</span>
          </button>
          <button
            type="button"
            data-testid="automation-tab-bundles"
            onClick={() => setTab("bundles")}
            className={`px-3 py-1.5 rounded-t border-t border-x transition-colors flex items-center gap-1.5 ${
              tab === "bundles"
                ? "bg-pitch border-ember text-frost"
                : "bg-ink/60 border-steel/60 text-fog hover:text-mist"
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Show Bundles (.takt.zip)</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1 flex flex-col gap-3 bg-pitch">
          {tab === "api" && (
            <>
              <div className="rounded-md border border-steel bg-slate-dark p-3 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-pine shrink-0" />
                    <span className="font-sans text-xs font-semibold text-frost">
                      Opt-In Localhost Server (127.0.0.1 Only)
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabledDraft}
                    data-testid="local-api-enable-toggle"
                    onClick={() => {
                      const next = !enabledDraft;
                      setEnabledDraft(next);
                      void applyApiSettings(next);
                    }}
                    disabled={busy || portError !== null}
                    className={`px-3 py-1 rounded border font-mono text-xs font-semibold transition-colors ${
                      enabledDraft
                        ? "bg-pine/30 border-pine text-frost"
                        : "bg-ink border-steel text-fog hover:text-mist"
                    }`}
                  >
                    {enabledDraft ? "ENABLED" : "DISABLED"}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-fog">Localhost Port (1024..65535)</span>
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      data-testid="local-api-port-input"
                      value={portDraft}
                      onChange={(e) => setPortDraft(e.target.value)}
                      className="px-2.5 py-1.5 rounded bg-pitch border border-steel text-frost focus:outline-none focus:border-ember"
                    />
                    {portError && (
                      <span className="text-[11px] text-signal">{portError}</span>
                    )}
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-fog flex items-center gap-1">
                      <KeyRound className="w-3 h-3" />
                      <span>Optional Bearer Token</span>
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        data-testid="local-api-token-input"
                        placeholder={
                          apiStatus.auth_required
                            ? "Token active (enter to replace)"
                            : "None (open to localhost)"
                        }
                        value={tokenDraft}
                        onChange={(e) => setTokenDraft(e.target.value)}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-pitch border border-steel text-frost focus:outline-none focus:border-ember"
                      />
                      <button
                        type="button"
                        data-testid="local-api-generate-token-btn"
                        title="Generate random token"
                        onClick={() => setTokenDraft(generateRandomBearerToken())}
                        className="p-1.5 rounded border border-steel bg-ink text-mist hover:border-fog"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="font-mono text-[11px] text-fog">
                    WebSocket clients: <strong className="text-mist">{apiStatus.ws_clients}</strong>
                    {apiStatus.auth_required ? " · Bearer Auth ON" : " · No Auth"}
                  </span>
                  <button
                    type="button"
                    data-testid="local-api-apply-btn"
                    disabled={busy || portError !== null}
                    onClick={() => void applyApiSettings()}
                    className="px-3 py-1 rounded bg-ember hover:bg-burnt disabled:opacity-40 text-frost font-mono text-xs font-semibold"
                  >
                    Apply Settings
                  </button>
                </div>

                {apiStatus.last_error && (
                  <div className="rounded border border-signal/70 bg-signal/15 px-2.5 py-1.5 font-mono text-[11px] text-frost">
                    {apiStatus.last_error}
                  </div>
                )}
              </div>

              {/* Endpoints summary */}
              <div className="rounded-md border border-steel bg-slate-dark p-3 flex flex-col gap-2 font-mono text-xs">
                <span className="text-[11px] uppercase tracking-wider text-fog">
                  Local Endpoints &amp; Self-Documenting Schemas
                </span>
                {[
                  { key: "base", label: "REST Base", url: apiStatus.base_url },
                  { key: "ws", label: "WebSocket", url: apiStatus.ws_url },
                  { key: "docs", label: "API Explorer", url: apiStatus.docs_url },
                  { key: "openapi", label: "OpenAPI 3.1", url: apiStatus.openapi_url },
                  {
                    key: "ws_schema",
                    label: "WS Schema",
                    url: `${apiStatus.base_url}/api/v1/schemas/ws-events.json`,
                  },
                  { key: "mcp", label: "MCP HTTP", url: apiStatus.mcp_url },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-2 bg-pitch px-2.5 py-1.5 rounded border border-steel/60"
                  >
                    <span className="text-fog w-24 shrink-0">{item.label}</span>
                    <span className="text-mist truncate flex-1">{item.url}</span>
                    <button
                      type="button"
                      onClick={() => void copyText(item.key, item.url)}
                      className="px-2 py-0.5 rounded border border-steel bg-ink text-[11px] text-mist hover:border-fog flex items-center gap-1"
                    >
                      {copiedKey === item.key ? (
                        <>
                          <Check className="w-3 h-3 text-pine" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === "mcp" && (
            <div className="rounded-md border border-steel bg-slate-dark p-3 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
                <span className="text-frost font-semibold">
                  MCP {mcpConfigs?.protocol_version ?? "2025-03-26"}
                </span>
                <span className="text-fog">
                  {mcpConfigs?.tool_count ?? 18} tools · {mcpConfigs?.resource_count ?? 8} read-only resources
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                {(mcpConfigs?.snippets ?? []).map((snippet) => (
                  <button
                    key={snippet.id}
                    type="button"
                    data-testid={`mcp-client-tab-${snippet.id}`}
                    onClick={() => setSelectedClientId(snippet.id)}
                    className={`px-2.5 py-1 rounded border transition-colors ${
                      activeSnippet?.id === snippet.id
                        ? "bg-slate border-ember text-frost"
                        : "bg-ink border-steel text-fog hover:text-mist"
                    }`}
                  >
                    {snippet.client_name}
                  </button>
                ))}
              </div>

              {activeSnippet && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-fog">
                    <span>
                      {activeSnippet.transport} · <code>{activeSnippet.config_path_hint}</code>
                    </span>
                    <button
                      type="button"
                      data-testid="mcp-copy-snippet-btn"
                      onClick={() => void copyText("mcp_snippet", activeSnippet.snippet_json)}
                      className="px-2.5 py-1 rounded border border-steel bg-ink text-mist hover:border-ember flex items-center gap-1"
                    >
                      {copiedKey === "mcp_snippet" ? (
                        <>
                          <Check className="w-3 h-3 text-pine" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy JSON</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre
                    data-testid="mcp-config-snippet"
                    className="p-3 rounded border border-steel bg-void text-mist font-mono text-[11px] overflow-x-auto max-h-60"
                  >
                    {activeSnippet.snippet_json}
                  </pre>
                  <span className="text-[11px] text-fog">{activeSnippet.notes}</span>
                </div>
              )}
            </div>
          )}

          {tab === "bundles" && (
            <div className="rounded-md border border-steel bg-slate-dark p-3 flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                <button
                  type="button"
                  data-testid="bundle-export-btn"
                  onClick={() => void exportShowBundle()}
                  className="px-3 py-2 rounded bg-ember hover:bg-burnt text-frost font-semibold flex items-center gap-2"
                >
                  <Archive className="w-4 h-4" />
                  <span>Export Portable Bundle (.takt.zip)</span>
                </button>
                <button
                  type="button"
                  data-testid="bundle-import-btn"
                  onClick={() => void importShowBundle()}
                  className="px-3 py-2 rounded border border-steel bg-ink hover:border-fog text-mist flex items-center gap-2"
                >
                  <PackageOpen className="w-4 h-4 text-cobalt" />
                  <span>Import &amp; Verify Bundle (.takt.zip)</span>
                </button>
              </div>

              <div className="rounded border border-steel/70 bg-pitch p-2.5 font-mono text-[11px] text-fog flex flex-col gap-1">
                <span>
                  Contents: <code className="text-mist">show.takt.xml</code>, custom user OFL{" "}
                  <code className="text-mist">.json</code> profiles, linked timeline audio tracks, and{" "}
                  <code className="text-mist">manifest.json</code> SHA-256 digests.
                </span>
              </div>

              {lastBundleActivity && (
                <div
                  data-testid="bundle-last-activity"
                  className="rounded border border-pine/70 bg-pine/10 p-2.5 font-mono text-xs flex flex-col gap-1"
                >
                  <span className="text-frost font-semibold uppercase text-[10px]">
                    Last {lastBundleActivity.kind}
                  </span>
                  <span className="text-mist">{lastBundleActivity.summaryText}</span>
                  {lastBundleActivity.sha256 && (
                    <span className="text-[10px] text-fog break-all">
                      SHA-256: {lastBundleActivity.sha256}
                    </span>
                  )}
                  {lastBundleActivity.warnings.map((w, idx) => (
                    <span key={idx} className="text-[11px] text-ember">
                      Warning: {w}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
