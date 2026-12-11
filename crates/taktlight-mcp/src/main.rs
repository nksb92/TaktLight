//! Standalone stdio MCP (Model Context Protocol) wrapper over the TaktLight Local HTTP API.
//!
//! Bridges stdin/stdout JSON-RPC 2.0 MCP hosts (such as Claude Desktop or generic stdio MCP
//! clients) to TaktLight's opt-in localhost (`127.0.0.1`) `/mcp` endpoint.

use std::env;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::time::Duration;

use serde_json::{json, Value};

const DEFAULT_API_URL: &str = "http://127.0.0.1:8765";

#[derive(Debug, Clone, PartialEq, Eq)]
struct TargetEndpoint {
    host: String,
    port: u16,
    path: String,
}

fn parse_loopback_endpoint(raw_url: &str) -> Result<TargetEndpoint, String> {
    let trimmed = raw_url.trim().trim_end_matches('/');
    let rest = trimmed
        .strip_prefix("http://")
        .ok_or_else(|| format!("Unsupported TAKTLIGHT_API_URL '{raw_url}': expected http://127.0.0.1:<port>"))?;

    let (host_port, base_path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };

    let (host, port_str) = match host_port.rsplit_once(':') {
        Some((h, p)) => (h, p),
        None => (host_port, "8765"),
    };

    if host != "127.0.0.1" && !host.eq_ignore_ascii_case("localhost") {
        return Err(format!(
            "Refusing non-loopback host '{host}': TaktLight MCP wrapper only connects to 127.0.0.1 / localhost"
        ));
    }

    let port: u16 = port_str
        .parse()
        .map_err(|_| format!("Invalid port '{port_str}' in TAKTLIGHT_API_URL"))?;

    let path = if base_path.ends_with("/mcp") {
        base_path.to_string()
    } else if base_path.is_empty() {
        "/mcp".to_string()
    } else {
        format!("{}/mcp", base_path.trim_end_matches('/'))
    };

    Ok(TargetEndpoint {
        host: "127.0.0.1".to_string(),
        port,
        path,
    })
}

fn decode_chunked_body(raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos < raw.len() {
        let Some(rel_end) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
            return Err("Malformed chunked HTTP response: missing chunk size CRLF".to_string());
        };
        let size_line = std::str::from_utf8(&raw[pos..pos + rel_end])
            .map_err(|e| format!("Invalid UTF-8 chunk size: {e}"))?;
        let hex_size = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_size, 16)
            .map_err(|e| format!("Invalid hex chunk size '{hex_size}': {e}"))?;
        pos += rel_end + 2;
        if chunk_len == 0 {
            break;
        }
        if pos + chunk_len > raw.len() {
            return Err("Truncated chunked HTTP response body".to_string());
        }
        out.extend_from_slice(&raw[pos..pos + chunk_len]);
        pos += chunk_len;
        if raw.get(pos..pos + 2) == Some(b"\r\n") {
            pos += 2;
        }
    }
    Ok(out)
}

fn post_mcp_http(
    endpoint: &TargetEndpoint,
    bearer_token: Option<&str>,
    body_json: &str,
) -> Result<(u16, String), String> {
    let addr = format!("{}:{}", endpoint.host, endpoint.port);
    let mut stream = TcpStream::connect(&addr).map_err(|e| {
        format!(
            "Could not connect to TaktLight Local API at http://{addr} ({e}). Open TaktLight and enable the opt-in Local API in View -> Automation & API."
        )
    })?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let mut req = format!(
        "POST {} HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nAccept: application/json\r\nConnection: close\r\nContent-Length: {}\r\n",
        endpoint.path,
        addr,
        body_json.len()
    );
    if let Some(tok) = bearer_token.map(str::trim).filter(|s| !s.is_empty()) {
        req.push_str(&format!("Authorization: Bearer {tok}\r\n"));
    }
    req.push_str("\r\n");
    req.push_str(body_json);

    stream
        .write_all(req.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| format!("Failed sending request to TaktLight Local API: {e}"))?;

    let mut raw_resp = Vec::new();
    stream
        .read_to_end(&mut raw_resp)
        .map_err(|e| format!("Failed reading response from TaktLight Local API: {e}"))?;

    let Some(header_end) = raw_resp.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Err("Invalid HTTP response from TaktLight Local API".to_string());
    };
    let header_str = String::from_utf8_lossy(&raw_resp[..header_end]);
    let status_code = header_str
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| "Missing HTTP status code in response".to_string())?;

    let is_chunked = header_str.lines().any(|l| {
        let lower = l.to_ascii_lowercase();
        lower.starts_with("transfer-encoding:") && lower.contains("chunked")
    });

    let body_slice = &raw_resp[header_end + 4..];
    let body_bytes = if is_chunked {
        decode_chunked_body(body_slice)?
    } else {
        body_slice.to_vec()
    };

    Ok((
        status_code,
        String::from_utf8_lossy(&body_bytes).into_owned(),
    ))
}

fn rpc_error_line(id: Value, code: i64, message: impl Into<String>) -> String {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message.into(),
        }
    })
    .to_string()
}

/// Forwards a single JSON-RPC request string to the local TaktLight `/mcp` endpoint.
/// Returns `Ok(Some(response_json))` for requests with an `id`, or `Ok(None)` for notifications.
fn forward_jsonrpc_message(
    endpoint: &TargetEndpoint,
    bearer_token: Option<&str>,
    raw_message: &str,
) -> Option<String> {
    let parsed: Value = match serde_json::from_str(raw_message) {
        Ok(v) => v,
        Err(err) => {
            return Some(rpc_error_line(
                Value::Null,
                -32700,
                format!("Parse error: {err}"),
            ));
        }
    };

    let id_opt = parsed.get("id").cloned();

    match post_mcp_http(endpoint, bearer_token, raw_message) {
        Ok((202, _)) => None,
        Ok((status, body)) if (200..300).contains(&status) => {
            let trimmed = body.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        Ok((401, body)) => id_opt.map(|id| {
            rpc_error_line(
                id,
                -32002,
                format!(
                    "Unauthorized (HTTP 401): configure TAKTLIGHT_API_TOKEN matching TaktLight Automation & API settings. Server said: {body}"
                ),
            )
        }),
        Ok((status, body)) => id_opt.map(|id| {
            rpc_error_line(
                id,
                -32000,
                format!("TaktLight Local API returned HTTP {status}: {body}"),
            )
        }),
        Err(err) => id_opt.map(|id| rpc_error_line(id, -32001, err)),
    }
}

fn read_next_stdio_message<R: BufRead>(reader: &mut R) -> io::Result<Option<(String, bool)>> {
    let mut line = String::new();
    loop {
        line.clear();
        let n = reader.read_line(&mut line)?;
        if n == 0 {
            return Ok(None);
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Support Content-Length header framing if an MCP host uses LSP-style headers
        if trimmed.to_ascii_lowercase().starts_with("content-length:") {
            let len_str = trimmed
                .split_once(':')
                .map(|(_, v)| v.trim())
                .unwrap_or("0");
            let content_len: usize = len_str.parse().unwrap_or(0);
            // Consume remaining headers until blank line
            loop {
                line.clear();
                let hn = reader.read_line(&mut line)?;
                if hn == 0 || line.trim().is_empty() {
                    break;
                }
            }
            let mut buf = vec![0u8; content_len];
            reader.read_exact(&mut buf)?;
            return Ok(Some((
                String::from_utf8_lossy(&buf).into_owned(),
                true,
            )));
        }
        return Ok(Some((trimmed.to_string(), false)));
    }
}

fn parse_cli_args() -> (String, Option<String>) {
    let mut url = env::var("TAKTLIGHT_API_URL").unwrap_or_else(|_| DEFAULT_API_URL.to_string());
    let mut token = env::var("TAKTLIGHT_API_TOKEN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut args = env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--url" => {
                if let Some(v) = args.next() {
                    url = v;
                }
            }
            "--token" => {
                if let Some(v) = args.next() {
                    token = Some(v);
                }
            }
            "--help" | "-h" => {
                eprintln!(
                    "taktlight-mcp {}\nStdio MCP wrapper for the TaktLight Local HTTP API (127.0.0.1).\n\nOptions:\n  --url <URL>      TaktLight Local API base URL (default: TAKTLIGHT_API_URL or {DEFAULT_API_URL})\n  --token <TOKEN>  Optional Bearer token (default: TAKTLIGHT_API_TOKEN)",
                    env!("CARGO_PKG_VERSION")
                );
                std::process::exit(0);
            }
            _ => {}
        }
    }
    (url, token)
}

fn main() {
    let (raw_url, token) = parse_cli_args();
    let endpoint = match parse_loopback_endpoint(&raw_url) {
        Ok(ep) => ep,
        Err(err) => {
            eprintln!("taktlight-mcp error: {err}");
            std::process::exit(2);
        }
    };

    let stdin = io::stdin();
    let mut reader = BufReader::new(stdin.lock());
    let stdout = io::stdout();
    let mut writer = stdout.lock();

    while let Ok(Some((msg, use_content_length))) = read_next_stdio_message(&mut reader) {
        if let Some(resp) = forward_jsonrpc_message(&endpoint, token.as_deref(), &msg) {
            let write_res = if use_content_length {
                write!(
                    writer,
                    "Content-Length: {}\r\n\r\n{}",
                    resp.len(),
                    resp
                )
            } else {
                writeln!(writer, "{resp}")
            };
            if write_res.is_err() || writer.flush().is_err() {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn rejects_non_loopback_api_urls() {
        assert!(parse_loopback_endpoint("http://192.168.1.20:8765").is_err());
        assert!(parse_loopback_endpoint("http://example.com:8765").is_err());

        let ep = parse_loopback_endpoint("http://127.0.0.1:9123").unwrap();
        assert_eq!(ep.host, "127.0.0.1");
        assert_eq!(ep.port, 9123);
        assert_eq!(ep.path, "/mcp");

        let ep2 = parse_loopback_endpoint("http://localhost:8765/mcp").unwrap();
        assert_eq!(ep2.host, "127.0.0.1");
        assert_eq!(ep2.port, 8765);
        assert_eq!(ep2.path, "/mcp");
    }

    #[test]
    fn forwards_jsonrpc_request_with_bearer_token_to_localhost_mcp() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();

        let server = thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut req_bytes = Vec::new();
            let mut buf = [0u8; 4096];
            let mut expected_total: Option<usize> = None;
            loop {
                let n = sock.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                req_bytes.extend_from_slice(&buf[..n]);
                if expected_total.is_none() {
                    if let Some(hdr_end) = req_bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        let hdr_str = String::from_utf8_lossy(&req_bytes[..hdr_end]);
                        let content_len = hdr_str
                            .lines()
                            .find_map(|l| {
                                let lower = l.to_ascii_lowercase();
                                lower
                                    .strip_prefix("content-length:")
                                    .and_then(|v| v.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        expected_total = Some(hdr_end + 4 + content_len);
                    }
                }
                if let Some(total) = expected_total {
                    if req_bytes.len() >= total {
                        break;
                    }
                }
            }
            let req = String::from_utf8_lossy(&req_bytes);
            assert!(req.contains("POST /mcp HTTP/1.1"));
            assert!(req.contains("Authorization: Bearer test-secret"));
            assert!(req.contains(r#""method":"ping""#));
            let body = r#"{"jsonrpc":"2.0","id":7,"result":{"ok":true}}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            sock.write_all(resp.as_bytes()).unwrap();
            sock.flush().unwrap();
            let _ = sock.shutdown(std::net::Shutdown::Both);
        });

        let ep = parse_loopback_endpoint(&format!("http://127.0.0.1:{port}")).unwrap();
        let out = forward_jsonrpc_message(
            &ep,
            Some("test-secret"),
            r#"{"jsonrpc":"2.0","id":7,"method":"ping","params":{}}"#,
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["id"], 7);
        assert_eq!(parsed["result"]["ok"], true);
        server.join().unwrap();
    }

    #[test]
    fn returns_actionable_offline_error_when_taktlight_api_is_unreachable() {
        // Bind and immediately drop a listener to guarantee an unused closed localhost port
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_port = listener.local_addr().unwrap().port();
        drop(listener);

        let ep = parse_loopback_endpoint(&format!("http://127.0.0.1:{closed_port}")).unwrap();
        let out = forward_jsonrpc_message(
            &ep,
            None,
            r#"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}"#,
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["error"]["code"], -32001);
        assert!(parsed["error"]["message"]
            .as_str()
            .unwrap()
            .contains("Automation & API"));
    }

    #[test]
    fn reads_both_newline_and_content_length_framed_stdio_messages() {
        let input = "Content-Length: 43\r\n\r\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\r\n\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}\n";
        let mut cursor = BufReader::new(input.as_bytes());
        let (m1, framed1) = read_next_stdio_message(&mut cursor).unwrap().unwrap();
        assert!(framed1);
        assert!(m1.contains("\"id\":1"));

        let (m2, framed2) = read_next_stdio_message(&mut cursor).unwrap().unwrap();
        assert!(!framed2);
        assert!(m2.contains("\"id\":2"));
    }
}
