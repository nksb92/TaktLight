use axum::http::{header, HeaderMap, HeaderValue};
use axum::response::{Html, IntoResponse};

const REMOTE_HTML: &str = include_str!("remote.html");

/// Serves the embedded, zero-CDN, offline-first Touch Web Remote UI (`GET /remote`).
/// The HTML shell loads without headers so tablets/phones can scan the QR code or
/// enter the PIN/Bearer token in the built-in auth screen; all API & WebSocket calls
/// strictly enforce the configured Bearer token.
pub async fn touch_remote_handler() -> impl IntoResponse {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, max-age=0"),
    );
    (headers, Html(REMOTE_HTML))
}
