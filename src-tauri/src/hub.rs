//! Local bridge owned by the desktop process. Only the main webview handles
//! editor actions. No filesystem path or Tauri command is accepted over HTTP.
mod http;
mod stdio;
#[cfg(test)]
mod tests;

pub use stdio::run_stdio;

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::net::{Ipv4Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{Emitter, Manager, Runtime, State, WebviewWindow};
use tokio::sync::oneshot;

use crate::storage::CmdResult;

const PORT: u16 = 37659;
const LIMIT: usize = 24 * 1024 * 1024;
const DEADLINE: Duration = Duration::from_secs(45);
const SESSION: &str = "desktop.session";
const DEVICES: &str = "desktop.devices";

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn random_hex(len: usize) -> CmdResult<String> {
    let mut bytes = vec![0; len];
    getrandom::fill(&mut bytes).map_err(|_| "Unable to generate a pairing token")?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn config_dir() -> CmdResult<PathBuf> {
    dirs::home_dir().map(|p| p.join(".config/tevin-mind")).ok_or("No home directory".into())
}

/// Never write a token via a pre-existing file or a symlink. NamedTempFile is 0600 on Unix.
fn save_private(path: &Path, bytes: &[u8]) -> CmdResult<()> {
    let dir = path.parent().ok_or("Missing settings directory")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Device {
    id: String,
    name: String,
    origin: String,
    last_seen: u64,
}

#[derive(Deserialize, Serialize, Clone)]
struct Grant {
    device: Device,
    // A copied settings file is insufficient to act as the browser.
    digest: [u8; 32],
}

struct PairCode {
    code: String,
    expires: Instant,
    attempts: u8,
}

#[derive(Serialize)]
pub struct HubStatus {
    mcp: bool,
    web: bool,
    port: u16,
    devices: Vec<Device>,
}

#[derive(Serialize, Clone)]
struct Request {
    id: String,
    kind: &'static str,
    input: Value,
    expires: u64,
}

struct Pending {
    device: Option<String>,
    reply: oneshot::Sender<CmdResult<Value>>,
}

#[derive(Default)]
struct Inner {
    base: Option<PathBuf>,
    port: Option<u16>,
    session: Option<String>,
    web: bool,
    devices: Vec<Grant>,
    loaded: bool,
    code: Option<PairCode>,
    pending: HashMap<String, Pending>,
    worker: Option<tauri::async_runtime::JoinHandle<()>>,
}

impl Inner {
    fn status(&self) -> HubStatus {
        HubStatus {
            mcp: self.session.is_some(),
            web: self.web,
            port: self.port.unwrap_or(PORT),
            devices: self.devices.iter().map(|d| d.device.clone()).collect(),
        }
    }

    fn load_devices(&mut self, base: &Path) -> CmdResult<()> {
        if !self.loaded {
            self.devices = match fs::read(base.join(DEVICES)) {
                Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "Cannot read local browser authorizations")?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
                Err(e) => return Err(e.to_string()),
            };
            self.loaded = true;
        }
        Ok(())
    }

    fn store_devices(&self, base: &Path) -> CmdResult<()> {
        save_private(&base.join(DEVICES), &serde_json::to_vec(&self.devices).map_err(|e| e.to_string())?)
    }

    fn code(&mut self) -> CmdResult<String> {
        if !self.web {
            return Err("Enable Web sharing first".into());
        }
        let mut bytes = [0; 4];
        getrandom::fill(&mut bytes).map_err(|_| "Unable to generate a pairing code")?;
        let code = format!("{:08}", u32::from_le_bytes(bytes) % 100_000_000);
        self.code =
            Some(PairCode { code: code.clone(), expires: Instant::now() + Duration::from_secs(300), attempts: 6 });
        Ok(code)
    }

    fn pair(&mut self, base: &Path, code: &str, name: &str, origin: &str) -> CmdResult<String> {
        let invalid = "Pairing code invalid or expired. Generate a new code in the desktop app.";
        let current = self.code.as_mut().ok_or(invalid)?;
        if !self.web || current.expires <= Instant::now() || current.attempts == 0 {
            return Err(invalid.into());
        }
        current.attempts -= 1;
        if code != current.code {
            return Err(invalid.into());
        }
        self.code = None;
        if self.devices.len() >= 32 {
            return Err("Remove an old browser before pairing another".into());
        }
        let name = name.trim().chars().filter(|c| !c.is_control()).take(60).collect::<String>();
        let token = random_hex(32)?;
        let device = Device {
            id: random_hex(12)?,
            name: if name.is_empty() { "Browser".into() } else { name },
            origin: origin.into(),
            last_seen: now(),
        };
        self.devices.push(Grant { device, digest: Sha256::digest(token.as_bytes()).into() });
        if let Err(err) = self.store_devices(base) {
            self.devices.pop();
            return Err(err);
        }
        Ok(token)
    }

    fn revoke(&mut self, base: &Path, id: &str) -> CmdResult<()> {
        self.pending.retain(|_, job| job.device.as_deref() != Some(id));
        self.devices.retain(|g| g.device.id != id);
        self.store_devices(base)
    }

    fn disable_mcp(&mut self, base: &Path) {
        self.pending.retain(|_, job| job.device.is_some());
        if let Some(secret) = self.session.take() {
            let path = base.join(SESSION);
            if fs::read_to_string(&path).ok().as_ref() == Some(&secret) {
                let _ = fs::remove_file(path);
            }
        }
    }

    fn disable_web(&mut self, base: &Path) {
        self.pending.retain(|_, job| job.device.is_none());
        self.code = None;
        if self.web {
            let _ = self.store_devices(base);
        }
        self.web = false;
    }

    fn stop(&mut self, base: &Path) {
        self.disable_web(base);
        self.disable_mcp(base);
        if let Some(worker) = self.worker.take() {
            worker.abort();
        }
        self.port = None;
    }
}

type Shared = Arc<Mutex<Inner>>;

#[derive(Default)]
pub struct Hub(Shared);

impl Hub {
    pub fn stop(&self) {
        if let Ok(mut inner) = self.0.lock() {
            if let Some(base) = inner.base.take() {
                inner.stop(&base);
            }
        }
    }

    fn configure(&self, base: PathBuf, port: u16, mcp: bool, web: bool, hooks: http::Hooks) -> CmdResult<HubStatus> {
        let mut inner = self.0.lock().map_err(|_| "Hub unavailable")?;
        if !mcp && !web {
            inner.stop(&base);
            inner.load_devices(&base)?;
            return Ok(inner.status());
        }
        // A failed restart must not leave the previously granted access enabled.
        if !mcp {
            inner.disable_mcp(&base);
        }
        if !web {
            inner.disable_web(&base);
        }
        if web {
            inner.load_devices(&base)?;
        }
        let new_listener = if inner.worker.is_none() {
            let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
                .map_err(|e| format!("Cannot listen on 127.0.0.1:{port} ({e})"))?;
            socket.set_nonblocking(true).map_err(|e| e.to_string())?;
            Some(socket)
        } else {
            None
        };
        if mcp && inner.session.is_none() {
            let token = random_hex(32)?;
            save_private(&base.join(SESSION), token.as_bytes())?;
            inner.session = Some(token);
        }
        inner.web = web;
        if let Some(socket) = new_listener {
            inner.port = Some(socket.local_addr().map_err(|e| e.to_string())?.port());
            inner.base = Some(base.clone());
            let shared = self.0.clone();
            inner.worker = Some(tauri::async_runtime::spawn(http::serve(socket, shared, base, hooks)));
        }
        Ok(inner.status())
    }
}

impl Drop for Hub {
    fn drop(&mut self) {
        self.stop()
    }
}

pub(crate) fn require_main<R: Runtime>(window: &WebviewWindow<R>) -> CmdResult<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Only the main editor can control local connections".into())
    }
}

fn desktop_hooks<R: Runtime>(window: &WebviewWindow<R>) -> http::Hooks {
    let app = window.app_handle().clone();
    let resolver = app.asset_resolver();
    http::Hooks {
        dispatch: Arc::new(move |event| app.emit_to("main", "hub:request", event).map_err(|e| e.to_string())),
        asset: Arc::new(move |path| {
            let asset = resolver.get(path.to_owned())?;
            let bytes = if path == "/sw.js" {
                let paths = resolver.iter().map(|(key, _)| format!("/{}", key.trim_start_matches('/')));
                http::worker_script(&asset.bytes, paths)
            } else {
                asset.bytes
            };
            Some((asset.mime_type, bytes))
        }),
    }
}

#[tauri::command]
pub fn hub_start<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, Hub>,
    mcp: bool,
    web: bool,
) -> CmdResult<HubStatus> {
    require_main(&window)?;
    state.configure(config_dir()?, PORT, mcp, web, desktop_hooks(&window))
}

#[tauri::command]
pub fn hub_status<R: Runtime>(window: WebviewWindow<R>, state: State<'_, Hub>) -> CmdResult<HubStatus> {
    require_main(&window)?;
    let mut inner = state.0.lock().map_err(|_| "Hub unavailable")?;
    inner.load_devices(&config_dir()?)?;
    Ok(inner.status())
}

#[tauri::command]
pub fn hub_pair_code<R: Runtime>(window: WebviewWindow<R>, state: State<'_, Hub>) -> CmdResult<String> {
    require_main(&window)?;
    state.0.lock().map_err(|_| "Hub unavailable")?.code()
}

#[tauri::command]
pub fn hub_revoke<R: Runtime>(window: WebviewWindow<R>, state: State<'_, Hub>, id: String) -> CmdResult<()> {
    require_main(&window)?;
    let base = config_dir()?;
    let mut inner = state.0.lock().map_err(|_| "Hub unavailable")?;
    inner.load_devices(&base)?;
    inner.revoke(&base, &id)
}

#[tauri::command]
pub fn hub_reply<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, Hub>,
    id: String,
    result: Option<Value>,
    error: Option<String>,
) -> CmdResult<()> {
    require_main(&window)?;
    let pending = state.0.lock().map_err(|_| "Hub unavailable")?.pending.remove(&id);
    if let Some(job) = pending {
        let _ = job.reply.send(match error {
            Some(e) => Err(e),
            None => Ok(result.unwrap_or(Value::Null)),
        });
    }
    Ok(())
}
