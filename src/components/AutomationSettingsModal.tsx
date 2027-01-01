import {
  Check,
  Copy,
  KeyRound,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Terminal,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  generateRandomBearerToken,
  validateApiPort,
} from "../lib/automationEcosystemLogic";
import { buildQrSvgPath, encodeQrMatrix } from "../lib/qrCodeSvg";
import { useTaktStore } from "../store/useTaktStore";
import { HelpTooltip } from "./HelpTooltip";
import { Switch } from "./Switch";
import { ScrollArea } from "./ui";

export function AutomationSettingsContent({ active }: { active: boolean }) {
  const apiStatus = useTaktStore((s) => s.localApiStatus);
  const mcpConfigs = useTaktStore((s) => s.mcpClientConfigs);
  const configureLocalApi = useTaktStore((s) => s.configureLocalApi);

  const [enabledDraft, setEnabledDraft] = useState(apiStatus.enabled);
  const [allowLanDraft, setAllowLanDraft] = useState(apiStatus.allow_lan_bind);
  const [portDraft, setPortDraft] = useState(String(apiStatus.port));
  const [tokenDraft, setTokenDraft] = useState("");
  const [lastAppliedToken, setLastAppliedToken] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!active) return;
    setEnabledDraft(apiStatus.enabled);
    setAllowLanDraft(apiStatus.allow_lan_bind);
    setPortDraft(String(apiStatus.port));
  }, [active, apiStatus.enabled, apiStatus.allow_lan_bind, apiStatus.port]);

  const parsedPort = Number.parseInt(portDraft.trim(), 10);
  const portError = validateApiPort(parsedPort);
  const displayPort = portError === null ? parsedPort : apiStatus.port;
  const restBaseUrl = apiStatus.running
    ? apiStatus.base_url
    : `http://127.0.0.1:${displayPort}`;
  const remoteUrl = apiStatus.running
    ? apiStatus.remote_url
    : `http://${allowLanDraft && apiStatus.lan_ipv4 ? apiStatus.lan_ipv4 : "127.0.0.1"}:${displayPort}/remote`;
  const qrTargetUrl = useMemo(() => {
    const tok = tokenDraft.trim() || lastAppliedToken;
    return tok ? `${remoteUrl}#token=${encodeURIComponent(tok)}` : remoteUrl;
  }, [remoteUrl, tokenDraft, lastAppliedToken]);
  const qrSvg = useMemo(() => {
    if (!showQr) return null;
    try {
      return buildQrSvgPath(encodeQrMatrix(qrTargetUrl));
    } catch {
      return null;
    }
  }, [showQr, qrTargetUrl]);
  const mcpUrl = apiStatus.running ? apiStatus.mcp_url : `${restBaseUrl}/mcp`;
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
    nextAllowLan?: boolean,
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
        allow_lan_bind: nextAllowLan ?? allowLanDraft,
      });
      if (clearBearerToken) {
        setTokenDraft("");
        setLastAppliedToken(null);
      } else if (trimmedToken.length > 0) {
        setLastAppliedToken(trimmedToken);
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
    <ScrollArea className="flex-1 min-h-0 bg-pitch">
      <div className="p-4 flex flex-col gap-3">
        {/* Server Controls */}
        <div className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-pine shrink-0" />
              <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                <span>Localhost API &amp; MCP Server</span>
                <HelpTooltip text="Bound strictly to 127.0.0.1 and disabled by default for venue safety. Serves REST, WebSocket, and MCP HTTP." />
              </span>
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
              <span className="text-[11px] text-fog">Port</span>
              <input
                type="number"
                min={1024}
                max={65535}
                data-testid="local-api-port-input"
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
                className="h-8 px-2.5 rounded bg-pitch border border-steel text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
              />
              {portError && (
                <span className="text-[11px] text-signal">{portError}</span>
              )}
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-fog flex items-center gap-1">
                <KeyRound className="w-3 h-3" />
                <span>Bearer Token</span>
              </span>
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  data-testid="local-api-token-input"
                  placeholder={
                    apiStatus.auth_required
                      ? "Token active (enter to replace)"
                      : "None"
                  }
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  className="flex-1 min-w-0 h-8 px-2.5 rounded bg-pitch border border-steel text-frost focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ember focus-visible:border-ember"
                />
                <button
                  type="button"
                  data-testid="local-api-generate-token-btn"
                  title="Generate random token"
                  onClick={() => setTokenDraft(generateRandomBearerToken())}
                  className="h-8 w-8 shrink-0 rounded border border-steel bg-ink text-mist hover:border-fog inline-flex items-center justify-center"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                {tokenDraft.trim().length > 0 && (
                  <button
                    type="button"
                    data-testid="local-api-copy-token-btn"
                    title="Copy token draft"
                    onClick={() => void copyText("token", tokenDraft.trim())}
                    className="h-8 w-8 shrink-0 rounded border border-steel bg-ink text-mist hover:border-fog inline-flex items-center justify-center"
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
                    className="h-8 px-2.5 rounded border border-signal/70 bg-signal/15 text-frost hover:bg-signal/30 text-xs font-semibold shrink-0 disabled:opacity-40 inline-flex items-center justify-center"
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
              <strong className={apiStatus.running ? "text-pine" : "text-mist"}>
                {apiStatus.running
                  ? `LISTENING ${apiStatus.bind_address}:${apiStatus.port}`
                  : "STOPPED"}
              </strong>
              {" · "}WS:{" "}
              <strong className="text-mist">{apiStatus.ws_clients}</strong>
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

        {/* Tablet & Phone Touch Web Remote + Opt-In LAN + Offline QR Code */}
        <div
          data-testid="touch-remote-card"
          className="rounded-md border border-steel bg-slate-dark p-3.5 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-ember shrink-0" />
              <span className="font-sans text-xs font-semibold text-frost flex items-center gap-1.5">
                <span>Touch Web Remote &amp; Opt-In LAN Access</span>
                <HelpTooltip text="Opt-in 0.0.0.0 bind for tablets/phones on your venue Wi-Fi. Requires a Bearer token or PIN (4+ chars) and serves /remote offline." />
              </span>
            </div>
            <Switch
              checked={allowLanDraft}
              disabled={busy || portError !== null}
              testId="local-api-lan-toggle"
              ariaLabel="Allow LAN Remote Access"
              size="md"
              accent="ember"
              onChange={(next) => {
                setAllowLanDraft(next);
                if (enabledDraft) {
                  void applyApiSettings(undefined, false, next);
                }
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 bg-pitch px-2.5 py-1.5 rounded border border-steel/60 font-mono text-xs">
            <span className="text-fog w-28 shrink-0">Touch Remote</span>
            <span
              data-testid="endpoint-url-remote"
              className="text-mist truncate flex-1 select-all"
            >
              {remoteUrl}
            </span>
            <button
              type="button"
              data-testid="toggle-remote-qr-btn"
              onClick={() => setShowQr((v) => !v)}
              className={`h-7 px-2 rounded border text-[11px] inline-flex items-center gap-1 shrink-0 ${
                showQr
                  ? "border-ember bg-ember/20 text-frost"
                  : "border-steel bg-ink text-mist hover:border-fog"
              }`}
            >
              <QrCode className="w-3 h-3" />
              <span>{showQr ? "Hide QR" : "QR Code"}</span>
            </button>
            <button
              type="button"
              data-testid="copy-endpoint-remote"
              onClick={() => void copyText("remote", remoteUrl)}
              className="h-7 px-2 rounded border border-steel bg-ink text-[11px] text-mist hover:border-fog inline-flex items-center gap-1 shrink-0"
            >
              {copiedKey === "remote" ? (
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

          {showQr && qrSvg && (
            <div
              data-testid="remote-qr-panel"
              className="flex flex-col sm:flex-row items-center gap-4 rounded border border-steel/70 bg-pitch p-3"
            >
              <div className="p-2 rounded bg-frost shrink-0">
                <svg
                  data-testid="remote-qr-svg"
                  width={156}
                  height={156}
                  viewBox={`0 0 ${qrSvg.viewBoxSize} ${qrSvg.viewBoxSize}`}
                  shapeRendering="crispEdges"
                  role="img"
                  aria-label="Touch Web Remote QR Code"
                >
                  <rect
                    width={qrSvg.viewBoxSize}
                    height={qrSvg.viewBoxSize}
                    fill="#F2F6FB"
                  />
                  <path d={qrSvg.path} fill="#0A0F18" />
                </svg>
              </div>
              <div className="flex flex-col gap-1.5 font-mono text-[11px] text-fog min-w-0">
                <div className="text-frost font-semibold">
                  Scan on Tablet or Phone
                </div>
                <div className="text-mist break-all">{remoteUrl}</div>
                <div>
                  {apiStatus.allow_lan_bind
                    ? "LAN access enabled with mandatory token authentication."
                    : "Loopback only (127.0.0.1). Set a PIN/Token and enable LAN Access for phone/tablet Wi-Fi."}
                </div>
              </div>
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
            {mcpConfigs && (
              <span className="text-[10px] text-fog">
                {mcpConfigs.tool_count} MCP tools
              </span>
            )}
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
              <span>MCP Client Config</span>
            </span>
          </summary>
          <div className="mt-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="mcp-copy-snippet-btn"
                onClick={() => void copyText("mcp_snippet", genericMcpSnippet)}
                className="h-7 px-2.5 rounded border border-steel bg-ink text-mist hover:border-ember inline-flex items-center justify-center gap-1"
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
          </div>
        </details>
      </div>
    </ScrollArea>
  );
}
