//! HTTP is exclusively a loopback transport. Browsers and the native adapter
//! have disjoint routes, credentials and origin policies.
use super::*;
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderValue};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, StatusCode};
use hyper_util::rt::TokioIo;
use serde_json::json;
use std::convert::Infallible;
use tokio::sync::Semaphore;
use tokio::time::timeout;

type Response = hyper::Response<Full<Bytes>>;
type ReadAsset = dyn Fn(&str) -> Option<(String, Vec<u8>)> + Send + Sync;

pub(super) struct Hooks {
    pub dispatch: Arc<dyn Fn(Request) -> CmdResult<()> + Send + Sync>,
    pub asset: Arc<ReadAsset>,
}

struct Server {
    shared: Shared,
    base: PathBuf,
    hooks: Hooks,
    host: String,
}

pub(super) async fn serve(socket: TcpListener, shared: Shared, base: PathBuf, hooks: Hooks) {
    let Ok(address) = socket.local_addr() else { return };
    let Ok(listener) = tokio::net::TcpListener::from_std(socket) else { return };
    let server = Arc::new(Server { shared, base, hooks, host: address.to_string() });
    let slots = Arc::new(Semaphore::new(24));
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let Ok(permit) = slots.clone().try_acquire_owned() else { continue };
        let server = server.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let service = service_fn(move |req| {
                let s = server.clone();
                async move { Ok::<_, Infallible>(s.handle(req).await) }
            });
            let mut builder = http1::Builder::new();
            builder.keep_alive(false).max_buf_size(32 * 1024);
            let _ = timeout(Duration::from_secs(55), builder.serve_connection(TokioIo::new(stream), service)).await;
        });
    }
}

fn response(status: StatusCode, mime: &str, bytes: Vec<u8>) -> Response {
    let mut result = Response::new(Full::new(Bytes::from(bytes)));
    *result.status_mut() = status;
    let headers = result.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime).unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    headers.insert("x-frame-options", HeaderValue::from_static("DENY"));
    result
}

fn error(status: StatusCode, msg: &str) -> Response {
    response(
        status,
        "application/json",
        json!({"error": msg.chars().take(2048).collect::<String>()}).to_string().into_bytes(),
    )
}

fn success(value: Value) -> Response {
    let bytes = value.to_string().into_bytes();
    if bytes.len() > LIMIT {
        return error(StatusCode::PAYLOAD_TOO_LARGE, "Result exceeds 24 MiB");
    }
    response(StatusCode::OK, "application/json", bytes)
}

fn allowed_origin(origin: &str) -> bool {
    matches!(
        origin,
        "http://127.0.0.1:37659"
            | "http://127.0.0.1:1420"
            | "http://localhost:1420"
            | "http://127.0.0.1:4173"
            | "http://localhost:4173"
            | "http://127.0.0.1:5173"
            | "http://localhost:5173"
    )
}

/// Check before buffering a potentially large body, then again just before
/// dispatch in case the user disabled sharing or revoked this browser.
fn authorize<'a>(
    inner: &'a mut Inner,
    origin: Option<&str>,
    token: &str,
    pairing: bool,
) -> Result<Option<&'a mut Device>, StatusCode> {
    let Some(origin) = origin else {
        return if inner.session.as_deref() == Some(token) { Ok(None) } else { Err(StatusCode::UNAUTHORIZED) };
    };
    if !inner.web {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    if pairing {
        return Ok(None);
    }
    let digest: [u8; 32] = Sha256::digest(token.as_bytes()).into();
    let grant = inner
        .devices
        .iter_mut()
        .find(|g| g.device.origin == origin && g.digest == digest)
        .ok_or(StatusCode::UNAUTHORIZED)?;
    Ok(Some(&mut grant.device))
}

fn is_asset(path: &str) -> bool {
    matches!(
        path,
        "/index.html"
            | "/favicon.svg"
            | "/theme.js"
            | "/sw.js"
            | "/manifest.webmanifest"
            | "/icon-192.png"
            | "/icon-512.png"
            | "/apple-touch-icon.png"
            | "/og.png"
    ) || path.strip_prefix("/assets/").is_some_and(|name| {
        !name.is_empty()
            && !name.starts_with('.')
            && !name.contains("..")
            && name.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))
    })
}

/// Same build placeholders as scripts/web-layout.mjs, but local web lives at /.
pub(super) fn worker_script(raw: &[u8], paths: impl Iterator<Item = String>) -> Vec<u8> {
    let mut paths: Vec<_> = paths.filter(|p| p.starts_with("/assets/") && is_asset(p)).collect();
    paths.extend(
        [
            "/",
            "/theme.js",
            "/manifest.webmanifest",
            "/favicon.svg",
            "/icon-192.png",
            "/icon-512.png",
            "/apple-touch-icon.png",
        ]
        .map(String::from),
    );
    paths.sort_unstable();
    let version = format!("{:x}", Sha256::digest(paths.join("\n")));
    String::from_utf8_lossy(raw)
        .replace("__BUILD__", &version)
        .replace("/*__PRECACHE__*/ []", &json!(paths).to_string())
        .replace("const APP_PAGE = '/app/'", "const APP_PAGE = '/'")
        .into_bytes()
}

// Remove a request when the client disappears, the webview times out, or the
// connection task is aborted. A late response cannot satisfy another caller.
struct Waiting<'a>(&'a Shared, String);
impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        if let Ok(mut shared) = self.0.lock() {
            shared.pending.remove(&self.1);
        }
    }
}

impl Server {
    async fn handle(&self, req: hyper::Request<Incoming>) -> Response {
        let headers = req.headers();
        let path = req.uri().path();
        if headers.get_all(header::HOST).iter().count() != 1
            || headers[header::HOST] != self.host
            || req.uri().authority().is_some()
        {
            return error(StatusCode::FORBIDDEN, "Invalid host");
        }
        let asset = if matches!(path, "/" | "/app" | "/app/") { "/index.html" } else { path };
        if req.method() == Method::GET && is_asset(asset) {
            if !self.shared.lock().unwrap().web {
                return error(StatusCode::SERVICE_UNAVAILABLE, "Web sharing is off");
            }
            if let Some((mime, bytes)) = (self.hooks.asset)(asset) {
                let mut result = response(StatusCode::OK, &mime, bytes);
                result.headers_mut().insert("cross-origin-resource-policy", HeaderValue::from_static("same-origin"));
                return result;
            }
            return error(StatusCode::NOT_FOUND, "Asset not found");
        }
        if path == "/mcp" && !headers.contains_key(header::ORIGIN) {
            return self.post(req, None).await;
        }
        if !matches!(path, "/pair" | "/web") {
            return error(StatusCode::NOT_FOUND, "Unknown route");
        }
        let Some(origin) = headers.get(header::ORIGIN).cloned() else {
            return error(StatusCode::FORBIDDEN, "Browser origin required");
        };
        if headers.get_all(header::ORIGIN).iter().count() != 1 || !allowed_origin(origin.to_str().unwrap_or("")) {
            return error(StatusCode::FORBIDDEN, "Browser origin denied");
        }
        let mut result = if req.method() == Method::OPTIONS {
            response(StatusCode::NO_CONTENT, "text/plain", vec![])
        } else {
            self.post(req, origin.to_str().ok()).await
        };
        let headers = result.headers_mut();
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
        headers.insert(header::VARY, HeaderValue::from_static("Origin"));
        headers.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("POST, OPTIONS"));
        headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("Authorization, Content-Type"));
        headers.insert(header::ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("600"));
        result
    }

    async fn post(&self, req: hyper::Request<Incoming>, origin: Option<&str>) -> Response {
        let (parts, body) = req.into_parts();
        if parts.method != Method::POST {
            return error(StatusCode::METHOD_NOT_ALLOWED, "POST required");
        }
        let media = parts.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
        if !media.split(';').next().is_some_and(|v| v.trim().eq_ignore_ascii_case("application/json")) {
            return error(StatusCode::UNSUPPORTED_MEDIA_TYPE, "Send JSON");
        }
        let pairing = parts.uri.path() == "/pair";
        let token = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|h| h.strip_prefix("Bearer "))
            .unwrap_or("");
        if let Err(status) = authorize(&mut self.shared.lock().unwrap(), origin, token, pairing) {
            return error(status, "Desktop sharing is off or authorization expired");
        }
        let max = if pairing { 1024 } else { LIMIT };
        let Ok(Ok(body)) = timeout(Duration::from_secs(8), Limited::new(body, max).collect()).await else {
            return error(StatusCode::PAYLOAD_TOO_LARGE, "Request timed out or too large");
        };
        let Ok(input @ Value::Object(_)) = serde_json::from_slice(&body.to_bytes()) else {
            return error(StatusCode::BAD_REQUEST, "Expected a JSON object");
        };
        let Ok(id) = random_hex(16) else { return error(StatusCode::INTERNAL_SERVER_ERROR, "Randomness unavailable") };
        let (reply, receiver) = oneshot::channel();
        {
            let mut inner = self.shared.lock().unwrap();
            let device = match authorize(&mut inner, origin, token, pairing) {
                Ok(device) => device.map(|device| {
                    device.last_seen = now();
                    device.id.clone()
                }),
                Err(status) => return error(status, "Authorization changed"),
            };
            if let Some(origin) = origin {
                if pairing {
                    let code = input["code"].as_str().unwrap_or("");
                    let name = input["name"].as_str().unwrap_or("Browser");
                    return match inner.pair(&self.base, code, name, origin) {
                        Ok(token) => success(json!({ "token": token })),
                        Err(e) => error(StatusCode::UNAUTHORIZED, &e),
                    };
                }
            } else {
                if input["jsonrpc"] != "2.0" || input["method"].as_str().is_none() {
                    return error(StatusCode::BAD_REQUEST, "Invalid JSON-RPC request");
                }
                if input.get("id").is_none() {
                    return response(StatusCode::NO_CONTENT, "application/json", vec![]);
                }
            }
            if inner.pending.len() >= 8 {
                return error(StatusCode::TOO_MANY_REQUESTS, "Mindroot is busy");
            }
            inner.pending.insert(id.clone(), Pending { device, reply });
        }
        let _guard = Waiting(&self.shared, id.clone());
        let kind = if origin.is_some() { "web" } else { "mcp" };
        if (self.hooks.dispatch)(Request { id, kind, input, expires: now() + DEADLINE.as_millis() as u64 }).is_err() {
            return error(StatusCode::SERVICE_UNAVAILABLE, "Editor unavailable");
        }
        match timeout(DEADLINE, receiver).await {
            Ok(Ok(Ok(value))) => success(value),
            Ok(Ok(Err(msg))) => error(StatusCode::BAD_REQUEST, &msg),
            Ok(Err(_)) if !self.shared.lock().unwrap().web => error(StatusCode::SERVICE_UNAVAILABLE, "Sharing is off"),
            Ok(Err(_)) => error(StatusCode::UNAUTHORIZED, "Access revoked"),
            Err(_) => error(StatusCode::GATEWAY_TIMEOUT, "Editor timed out. Check state before retrying"),
        }
    }
}
