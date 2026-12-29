import {
  Check,
  Copy,
  KeyRound,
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
import { useModalA11y } from "../lib/useModalA11y";
import { useTaktStore } from "../store/useTaktStore";
import { HelpLink } from "./HelpLink";
import { Switch } from "./Switch";

export function AutomationSettingsContent({ active }: { active: boolean }) {
  const apiStatus = useTaktStore((s) => s.localApiStatus);
  const mcpConfigs = useTaktStore((s) => s.mcpClientConfigs);
  const configureLocalApi = useTaktStore((s) => s.configureLocalApi);

  const [enabledDraft, setEnabledDraft] = useState(apiStatus.enabled);
  const [portDraft, setPortDraft] = useState(String(apiStatus.port));
  const [tokenDraft, setTokenDraft] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!active) return;
    setEnabledDraft(apiStatus.enabled);
    setPortDraft(String(apiStatus.port));
  }, [active, apiStatus.enabled, apiStatus.port]);

  const parsedPort = Number.parseInt(portDraft.trim(), 10);
  const portError = validateApiPort(parsedPort);
  const displayPort = portError === null ? parsedPort : apiStatus.port;
  const restBaseUrl = apiStatus.running
    ? apiStatus.base_url
    : `http://127.0.0.1:${displayPort}`;
  const mcpUrl = apiStatus.running
    ? apiStatus.mcp_url
    : `${restBaseUrl}/mcp`;
  const openApiUrl = apiStatus.running
    ? apiStatus.openapi_url
    : `${restBaseUrl}/openapi.json`;
  const wsUrl = apiStatus.running
    ? apiStatus.ws_url
    : `ws://127.0.0.1:${displayPort}/api/v1/ws`;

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

  const applyApiSettings = async (
    nextEnabled?: boolean,
    clearBearerToken = false,
  ) => {
    const portNum = Number.parseInt(portDraft.trim(), 10);
    if (validateApiPort(portNum)) return;
    setBusy(true);
    try {
      const trimmedToken = tokenDraft.trim();
      await configureLocalApi({
        enabled: nextEnabled ?? enabledDraft,
        port: portNum,
        bearer_token:
          !clearBearerToken && trimmedToken.length > 0 ? trimmedToken : null,
        clear_bearer_token: clearBearerToken,
      });
      if (clearBearerToken || trimmedToken.length > 0) {
        setTokenDraft("");
      }
    } finally {
      setBusy(false);
    }
  };

  const genericMcpSnippet = JSON.stringify(
    {
      mcpServers: {
        taktlight: {
          url: mcpUrl,
          ...(apiStatus.auth_required
            ? {
                headers: {
                  Authorization: "Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>",
                },
              }
            : {}),
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-pitch">
      <div className="p-4 flex flex-col gap-3">
        {/* Server Controls */}
        <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-pine shrink-0" />
              <div className="flex flex-col">
                <span className="font-sans text-xs font-semibold text-frost">
                  Localhost API &amp; MCP Server (127.0.0.1 Only)
                </span>
                <span className="font-mono text-[10px] text-fog">
                  Disabled by default for venue safety · REST, WebSocket &amp; MCP HTTP
                </span>
              </div>
            </div>
            <Switch
              checked={enabledDraft}
              disabled={busy || portError !== null}
              testId="local-api-enable-toggle"
              ariaLabel="Enable Localhost API Server"
              size="md"
              accent="ember"
              onChange={(next) => {
                setEnabledDraft(next);
                void applyApiSettings(next);
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-fog">
                Localhost Port (1024..65535)
              </span>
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
                  className="h-8 px-2 rounded border border-steel bg-ink text-mist hover:border-fog inline-flex items-center justify-center"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                {tokenDraft.trim().length > 0 && (
                  <button
                    type="button"
                    data-testid="local-api-copy-token-btn"
                    title="Copy token draft"
                    onClick={() => void copyText("token", tokenDraft.trim())}
                    className="h-8 px-2 rounded border border-steel bg-ink text-mist hover:border-fog inline-flex items-center justify-center"
                  >
                    {copiedKey === "token" ? (
                      <Check className="w-3.5 h-3.5 text-pine" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
                {apiStatus.auth_required && (
                  <button
                    type="button"
                    data-testid="local-api-clear-token-btn"
                    title="Remove bearer token authentication"
                    disabled={busy || portError !== null}
                    onClick={() => void applyApiSettings(undefined, true)}
                    className="h-8 px-2 rounded border border-signal/70 bg-signal/15 text-frost hover:bg-signal/30 text-[10px] font-semibold shrink-0 disabled:opacity-40 inline-flex items-center justify-center"
                  >
                    Clear
                  </button>
                )}
              </div>
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="font-mono text-[11px] text-fog">
              Status:{" "}
              <strong
                className={apiStatus.running ? "text-pine" : "text-mist"}
              >
                {apiStatus.running
                  ? `LISTENING 127.0.0.1:${apiStatus.port}`
                  : "STOPPED"}
              </strong>
              {" · "}WS: <strong className="text-mist">{apiStatus.ws_clients}</strong>
              {apiStatus.auth_required ? " · Bearer Auth ON" : " · No Auth"}
            </span>
            <button
              type="button"
              data-testid="local-api-apply-btn"
              disabled={busy || portError !== null}
              onClick={() => void applyApiSettings()}
              className="h-8 px-3 rounded bg-ember hover:bg-burnt disabled:opacity-40 text-frost font-mono text-xs font-semibold inline-flex items-center justify-center"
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

        {/* Direct Endpoints (copyable URLs) */}
        <div
          data-testid="automation-endpoints-card"
          className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-2 font-mono text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] uppercase tracking-wider text-fog font-semibold">
              Direct Endpoints
            </span>
            <span className="text-[10px] text-fog">
              MCP {mcpConfigs?.protocol_version ?? "2025-03-26"} ·{" "}
              {mcpConfigs?.tool_count ?? 25} tools ·{" "}
              {mcpConfigs?.resource_count ?? 8} resources
            </span>
          </div>
          {[
            { key: "rest", label: "REST Base URL", url: restBaseUrl },
            { key: "mcp", label: "MCP Endpoint", url: mcpUrl },
            { key: "openapi", label: "OpenAPI Spec", url: openApiUrl },
            { key: "ws", label: "WebSocket", url: wsUrl },
          ].map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between gap-2 bg-pitch px-2.5 py-1.5 rounded border border-steel/60"
            >
              <span className="text-fog w-28 shrink-0">{item.label}</span>
              <span
                data-testid={`endpoint-url-${item.key}`}
                className="text-mist truncate flex-1 select-all"
              >
                {item.url}
              </span>
              <button
                type="button"
                data-testid={`copy-endpoint-${item.key}`}
                onClick={() => void copyText(item.key, item.url)}
                className="h-7 px-2 rounded border border-steel bg-ink text-[11px] text-mist hover:border-fog inline-flex items-center gap-1 shrink-0"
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

        {/* Optional collapsed generic MCP JSON / stdio hint */}
        <details
          data-testid="mcp-generic-details"
          className="rounded-md border border-steel bg-slate-dark p-3 font-mono text-xs"
        >
          <summary className="cursor-pointer select-none flex items-center justify-between gap-2 text-mist hover:text-frost">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-fog" />
              <span>Generic MCP JSON &amp; stdio Wrapper Hint</span>
            </span>
            <span className="text-[10px] text-fog">Optional</span>
          </summary>
          <div className="mt-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 text-[11px] text-fog">
              <span>
                HTTP MCP endpoint or stdio bridge binary{" "}
                <code className="text-mist">taktlight-mcp</code>
              </span>
              <button
                type="button"
                data-testid="mcp-copy-snippet-btn"
                onClick={() => void copyText("mcp_snippet", genericMcpSnippet)}
                className="h-7 px-2.5 rounded border border-steel bg-ink text-mist hover:border-ember inline-flex items-center gap-1"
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
              className="p-2.5 rounded border border-steel bg-void text-mist font-mono text-[11px] overflow-x-auto max-h-52"
            >
              {genericMcpSnippet}
            </pre>
            <span className="text-[10px] text-fog">
              For stdio-only hosts, run <code>taktlight-mcp</code> with{" "}
              <code>TAKTLIGHT_API_URL={restBaseUrl}</code>
              {apiStatus.auth_required ? " and TAKTLIGHT_API_TOKEN=<token>" : ""}.
            </span>
          </div>
        </details>
      </div>
    </div>
  );
}

export function AutomationSettingsModal() {
  const open = useTaktStore((s) => s.automationModalOpen);
  const setOpen = useTaktStore((s) => s.setAutomationModalOpen);
  const apiStatus = useTaktStore((s) => s.localApiStatus);
  const dialogRef = useModalA11y(open, () => setOpen(false));

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Automation, Local API, MCP & Bundles"
      data-testid="automation-settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-2xl rounded-panel border border-steel bg-slate-dark shadow-2xl flex flex-col max-h-[88vh] overflow-hidden">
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
            <HelpLink topic="apiMcp" label="API & MCP Docs" />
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

        <AutomationSettingsContent active={open} />
      </div>
    </div>
  );
}
