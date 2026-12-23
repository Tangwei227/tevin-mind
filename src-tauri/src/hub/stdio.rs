//! Agent clients launch the installed application with --mcp-stdio. This branch
//! never starts a GUI, touches a map, or invokes a shell or a JS runtime.
use super::*;
use serde_json::json;
use std::io::{self, BufRead, Read};

const UNAVAILABLE: &str = "Open Tevin Mind Desktop and enable MCP under Settings → Agents & connections";

fn read_session(base: &Path) -> CmdResult<String> {
    let path = base.join(SESSION);
    let stat = fs::symlink_metadata(&path).map_err(|_| UNAVAILABLE)?;
    if !stat.is_file() || stat.len() != 64 {
        return Err(UNAVAILABLE.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if stat.mode() & 0o077 != 0 {
            return Err("Desktop session must be private".into());
        }
    }
    let token = fs::read_to_string(path).map_err(|_| UNAVAILABLE)?;
    if !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(UNAVAILABLE.into());
    }
    Ok(token)
}

async fn send(client: &reqwest::Client, base: &Path, port: u16, line: Vec<u8>) -> CmdResult<Value> {
    // Always refresh the session after a desktop restart. Local requests must
    // never be forwarded to a system HTTP proxy or follow a redirect.
    let mut res = client
        .post(format!("http://127.0.0.1:{port}/mcp"))
        .bearer_auth(read_session(base)?)
        .header("content-type", "application/json")
        .body(line)
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?;
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "Desktop disconnected")? {
        if bytes.len() + chunk.len() > LIMIT {
            return Err("MCP response exceeds 24 MiB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid desktop response")?;
    if !res.status().is_success() {
        return Err(data["error"].as_str().unwrap_or(UNAVAILABLE).into());
    }
    Ok(data)
}

fn rpc_error(id: Value, code: i32, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

pub(super) fn relay(base: &Path, port: u16, mut input: impl BufRead, mut output: impl Write) -> CmdResult<()> {
    read_session(base)?;
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(52))
        .build()
        .map_err(|e| e.to_string())?;
    loop {
        let mut line = Vec::new();
        let count = input.by_ref().take((LIMIT + 1) as u64).read_until(b'\n', &mut line).map_err(|e| e.to_string())?;
        if count == 0 {
            return Ok(());
        }
        if count > LIMIT {
            return Err("MCP request exceeds 24 MiB".into());
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let response = match serde_json::from_slice::<Value>(&line) {
            Err(_) => rpc_error(Value::Null, -32700, "Invalid JSON"),
            Ok(value) if value.get("id").is_none() => continue, // notifications never have a response
            Ok(mut value) => {
                let id = value["id"].take();
                runtime.block_on(send(&client, base, port, line)).unwrap_or_else(|e| rpc_error(id, -32000, &e))
            }
        };
        writeln!(output, "{response}").and_then(|_| output.flush()).map_err(|e| e.to_string())?;
    }
}

pub fn run_stdio() -> CmdResult<()> {
    relay(&config_dir()?, PORT, io::stdin().lock(), io::stdout().lock())
}
