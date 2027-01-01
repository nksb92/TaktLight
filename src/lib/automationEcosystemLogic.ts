export interface LocalApiConfigDto {
  enabled: boolean;
  port: number;
  bearer_token: string | null;
  clear_bearer_token?: boolean;
  allow_lan_bind?: boolean;
}

export interface LocalApiStatusDto {
  enabled: boolean;
  running: boolean;
  bind_address: string;
  allow_lan_bind: boolean;
  port: number;
  base_url: string;
  remote_url: string;
  lan_ipv4: string | null;
  ws_url: string;
  openapi_url: string;
  docs_url: string;
  mcp_url: string;
  auth_required: boolean;
  ws_clients: number;
  last_error: string | null;
}

export interface McpClientConfigSnippet {
  id: string;
  client_name: string;
  transport: string;
  config_path_hint: string;
  snippet_json: string;
  notes: string;
}

export interface McpClientConfigsBundleDto {
  protocol_version: string;
  mcp_http_url: string;
  tool_count: number;
  resource_count: number;
  snippets: McpClientConfigSnippet[];
}

export interface BundleExportReport {
  show_name: string;
  show_xml_sha256: string;
  bundle_sha256: string;
  total_bytes: number;
  fixtures_bundled: number;
  audio_files_bundled: number;
  missing_fixtures: string[];
  missing_audio: string[];
  warnings: string[];
}

export interface BundleExportResponseDto {
  path: string;
  report: BundleExportReport;
}

export interface BundleImportSummary {
  show_name: string;
  show_xml_sha256: string;
  fixtures_imported: string[];
  audio_extracted: string[];
  verified_sha256_count: number;
  warnings: string[];
}

export interface BundleImportResponseDto {
  snapshot: import("../store/useTaktStore").ShowSnapshotDto;
  summary: BundleImportSummary;
}

export interface LastBundleActivity {
  kind: "export" | "import";
  path?: string;
  summaryText: string;
  sha256?: string;
  warnings: string[];
}

export const DEFAULT_LOCAL_API_PORT = 8765;

export function buildLocalApiStatus(
  port: number,
  enabled: boolean,
  running: boolean,
  authRequired: boolean,
  wsClients = 0,
  lastError: string | null = null,
  allowLanBind = false,
  lanIpv4: string | null = null,
): LocalApiStatusDto {
  const safePort = Number.isFinite(port) ? Math.round(port) : DEFAULT_LOCAL_API_PORT;
  const baseUrl = `http://127.0.0.1:${safePort}`;
  const remoteHost = allowLanBind && lanIpv4 ? lanIpv4 : "127.0.0.1";
  return {
    enabled,
    running,
    bind_address: allowLanBind ? "0.0.0.0" : "127.0.0.1",
    allow_lan_bind: allowLanBind,
    port: safePort,
    base_url: baseUrl,
    remote_url: `http://${remoteHost}:${safePort}/remote`,
    lan_ipv4: lanIpv4,
    ws_url: `ws://127.0.0.1:${safePort}/api/v1/ws`,
    openapi_url: `${baseUrl}/openapi.json`,
    docs_url: `${baseUrl}/docs`,
    mcp_url: `${baseUrl}/mcp`,
    auth_required: authRequired,
    ws_clients: wsClients,
    last_error: lastError,
  };
}

export const DEFAULT_LOCAL_API_STATUS: LocalApiStatusDto = buildLocalApiStatus(
  DEFAULT_LOCAL_API_PORT,
  false,
  false,
  false,
);

export function validateApiPort(port: number): string | null {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return "Port must be an integer between 1024 and 65535.";
  }
  return null;
}

export function generateRandomBearerToken(): string {
  const alphabet = "abcdef0123456789";
  const len = 32;
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  }
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export function buildFallbackMcpClientConfigs(
  port: number,
  authRequired: boolean,
): McpClientConfigsBundleDto {
  const baseUrl = `http://127.0.0.1:${port}`;
  const mcpUrl = `${baseUrl}/mcp`;
  const stdioEnv: Record<string, string> = {
    TAKTLIGHT_API_URL: baseUrl,
    ...(authRequired ? { TAKTLIGHT_API_TOKEN: "<YOUR_TAKTLIGHT_BEARER_TOKEN>" } : {}),
  };
  const authHeaders = authRequired
    ? { Authorization: "Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>" }
    : undefined;

  return {
    protocol_version: "2025-03-26",
    mcp_http_url: mcpUrl,
    tool_count: 18,
    resource_count: 8,
    snippets: [
      {
        id: "claude_desktop",
        client_name: "Claude Desktop",
        transport: "stdio (taktlight-mcp)",
        config_path_hint: "%APPDATA%/Claude/claude_desktop_config.json",
        snippet_json: JSON.stringify(
          {
            mcpServers: {
              taktlight: {
                command: "taktlight-mcp",
                args: [],
                env: stdioEnv,
              },
            },
          },
          null,
          2,
        ),
        notes:
          "Requires taktlight-mcp on PATH (or full binary path) and TaktLight Local API enabled.",
      },
      {
        id: "cursor",
        client_name: "Cursor",
        transport: "Streamable HTTP",
        config_path_hint: ".cursor/mcp.json",
        snippet_json: JSON.stringify(
          {
            mcpServers: {
              taktlight: authHeaders ? { url: mcpUrl, headers: authHeaders } : { url: mcpUrl },
            },
          },
          null,
          2,
        ),
        notes: "Connects directly to TaktLight's localhost /mcp endpoint.",
      },
      {
        id: "antigravity",
        client_name: "Antigravity",
        transport: "Streamable HTTP",
        config_path_hint: "~/.gemini/antigravity/mcp_config.json",
        snippet_json: JSON.stringify(
          {
            mcpServers: {
              taktlight: authHeaders
                ? { serverUrl: mcpUrl, headers: authHeaders }
                : { serverUrl: mcpUrl },
            },
          },
          null,
          2,
        ),
        notes: "Connects directly to TaktLight's localhost /mcp endpoint.",
      },
      {
        id: "generic",
        client_name: "Generic stdio / HTTP",
        transport: "stdio or Streamable HTTP",
        config_path_hint: "Any MCP 2025-03-26 / 2024-11-05 host",
        snippet_json: JSON.stringify(
          {
            streamable_http: {
              url: mcpUrl,
              method: "POST",
              headers: authRequired
                ? {
                    "Content-Type": "application/json",
                    Authorization: "Bearer <YOUR_TAKTLIGHT_BEARER_TOKEN>",
                  }
                : { "Content-Type": "application/json" },
            },
            stdio: {
              command: "taktlight-mcp",
              args: ["--url", baseUrl],
              env: stdioEnv,
            },
          },
          null,
          2,
        ),
        notes: "Use Streamable HTTP or taktlight-mcp for stdio-only hosts.",
      },
    ],
  };
}
