use super::*;
use serde_json::json;
use std::io::Cursor;

const ORIGIN: &str = "http://127.0.0.1:4173";

fn hooks(hub: &Hub) -> http::Hooks {
    let shared = hub.0.clone();
    http::Hooks {
        asset: Arc::new(|path| Some(("text/plain".to_string(), path.as_bytes().to_vec()))),
        dispatch: Arc::new(move |req| {
            assert!(req.expires >= now());
            if req.input.get("hold").is_some() {
                return Ok(());
            }
            let result = match req.kind {
                "web" => json!({"received": req.input}),
                "mcp" => json!({"jsonrpc": "2.0", "id": req.input["id"], "result": {"method": req.input["method"]}}),
                _ => unreachable!(),
            };
            let job = shared.lock().unwrap().pending.remove(&req.id).unwrap();
            job.reply.send(Ok(result)).unwrap();
            Ok(())
        }),
    }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(4)).build().unwrap()
}

fn user_request(client: &reqwest::Client, url: &str, token: &str, body: Value) -> reqwest::RequestBuilder {
    client
        .post(url)
        .header("Origin", ORIGIN)
        .bearer_auth(token)
        .header("Content-Type", "application/json")
        .body(body.to_string())
}

#[test]
fn stdio_calls_desktop_over_private_loopback_without_a_runtime_installation() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().to_path_buf();
    let hub = Hub::default();
    let status = hub.configure(base.clone(), 0, true, false, hooks(&hub)).unwrap();
    let session = base.join(SESSION);
    assert!(status.mcp && !status.web);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&session).unwrap().permissions().mode() & 0o777, 0o600);
    }
    let initial = fs::read_to_string(&session).unwrap();
    let input = concat!(
        "{\"jsonrpc\":\"2.0\",\"method\":\"initialize\",\"id\":1}\n",
        "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n",
        "wrong\n",
        "{\"jsonrpc\":\"2.0\",\"method\":\"tools/list\",\"id\":\"list\"}\n"
    );
    let mut output = Vec::new();
    stdio::relay(&base, status.port, Cursor::new(input), &mut output).unwrap();
    let output = String::from_utf8(output).unwrap();
    assert!(!output.contains(&initial));
    let replies: Vec<Value> = output.lines().map(|line| serde_json::from_str(line).unwrap()).collect();
    assert_eq!(replies.len(), 3);
    assert_eq!(replies[0], json!({"jsonrpc":"2.0","id":1,"result":{"method":"initialize"}}));
    assert_eq!(replies[1]["error"]["code"], -32700);
    assert_eq!(replies[2]["id"], "list");
    hub.configure(base.clone(), 0, false, true, hooks(&hub)).unwrap();
    assert!(!session.exists());
    assert!(stdio::relay(&base, status.port, Cursor::new(input), Vec::new()).is_err());
    hub.configure(base, 0, true, true, hooks(&hub)).unwrap();
    assert_ne!(fs::read_to_string(&session).unwrap(), initial);
    hub.stop();
    assert!(!session.exists());
}

#[test]
fn web_pairs_once_is_origin_bound_and_reconnects_until_revoked() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().to_path_buf();
    let hub = Hub::default();
    let status = hub.configure(base.clone(), 0, true, true, hooks(&hub)).unwrap();
    let url = format!("http://127.0.0.1:{}", status.port);
    let web = format!("{url}/web");
    let pair = format!("{url}/pair");
    let code = hub.0.lock().unwrap().code().unwrap();
    let msg = json!({"code":code,"name":"Chrome"});
    let client = client();
    tauri::async_runtime::block_on(async {
        let res = client.request(reqwest::Method::OPTIONS, &web).header("Origin", ORIGIN).send().await.unwrap();
        assert_eq!(res.status(), 204);
        assert_eq!(res.headers()["access-control-allow-origin"], ORIGIN);
        let res = user_request(&client, &pair, "empty", msg.clone()).send().await.unwrap();
        assert_eq!(res.status(), 200);
        let json: Value = serde_json::from_slice(&res.bytes().await.unwrap()).unwrap();
        let token = json["token"].as_str().unwrap();
        assert_eq!(token.len(), 64);
        assert!(!fs::read_to_string(base.join(DEVICES)).unwrap().contains(token));
        assert_eq!(user_request(&client, &pair, "none", msg).send().await.unwrap().status(), 401);
        assert_eq!(user_request(&client, &web, "wrong", json!({})).send().await.unwrap().status(), 401);
        let other_origin = client
            .post(&web)
            .header("Origin", "http://localhost:1420")
            .bearer_auth(token)
            .header("Content-Type", "application/json")
            .body("{}")
            .send()
            .await
            .unwrap();
        assert_eq!(other_origin.status(), 401);
        let read = || user_request(&client, &web, token, json!({"op":"list"})).send();
        let res = read().await.unwrap();
        assert_eq!(res.status(), 200);
        let data: Value = serde_json::from_slice(&res.bytes().await.unwrap()).unwrap();
        assert_eq!(data, json!({"received":{"op":"list"}}));
        let state = hub.configure(base.clone(), 0, true, false, hooks(&hub)).unwrap();
        assert_eq!(state.devices[0].name, "Chrome");
        assert_eq!(read().await.unwrap().status(), 503);
        hub.configure(base.clone(), 0, true, true, hooks(&hub)).unwrap();
        assert_eq!(read().await.unwrap().status(), 200);
        hub.stop();
        let other = Hub::default();
        let status = other.configure(base.clone(), 0, false, true, hooks(&other)).unwrap();
        let web = format!("http://127.0.0.1:{}/web", status.port);
        assert_eq!(status.devices[0].id, state.devices[0].id);
        assert_eq!(user_request(&client, &web, token, json!({})).send().await.unwrap().status(), 200);
        let waiting = tokio::spawn(user_request(&client, &web, token, json!({"hold":true})).send());
        for _ in 0..100 {
            if !other.0.lock().unwrap().pending.is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(other.0.lock().unwrap().pending.len(), 1);
        other.0.lock().unwrap().revoke(&base, &state.devices[0].id).unwrap();
        assert_eq!(waiting.await.unwrap().unwrap().status(), 401);
        assert_eq!(user_request(&client, &web, token, json!({})).send().await.unwrap().status(), 401);
    })
}

#[test]
fn denies_bad_origins_hosts_tokens_and_paths_and_limits_pairing_attempts() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().to_path_buf();
    let hub = Hub::default();
    let status = hub.configure(base.clone(), 0, true, true, hooks(&hub)).unwrap();
    let url = format!("http://127.0.0.1:{}", status.port);
    let token = fs::read_to_string(base.join(SESSION)).unwrap();
    let client = client();
    tauri::async_runtime::block_on(async {
        assert_eq!(client.get(&url).send().await.unwrap().bytes().await.unwrap(), "/index.html");
        for path in ["/assets/index-Ab13.js", "/theme.js", "/sw.js"] {
            assert_eq!(client.get(format!("{url}{path}")).send().await.unwrap().bytes().await.unwrap(), path);
        }
        for path in ["/assets/.secret", "/assets/x%2F..", "/assets/x/y", "/hub.rs", "/desktop.session"] {
            assert_eq!(client.get(format!("{url}{path}")).send().await.unwrap().status(), 404);
        }
        let bad = client.get(&url).header("Host", "some.invalid").send().await.unwrap();
        assert_eq!(bad.status(), 403);
        for origin in ["null", "https://example.org", "http://localhost:1420.evil.invalid", "http://127.0.0.1:1234"] {
            let bad = client.post(format!("{url}/pair")).header("Origin", origin).send().await.unwrap();
            assert_eq!(bad.status(), 403);
            assert!(!bad.headers().contains_key("access-control-allow-origin"));
        }
        let mcp = format!("{url}/mcp");
        let body = json!({"jsonrpc":"2.0","method":"tools/list","id":7});
        assert_eq!(user_request(&client, &mcp, &token, body.clone()).send().await.unwrap().status(), 404);
        let denied =
            client.post(&mcp).body(body.to_string()).header("Content-Type", "application/json").send().await.unwrap();
        assert_eq!(denied.status(), 401);
        assert_eq!(client.post(format!("{url}/web")).bearer_auth(&token).send().await.unwrap().status(), 403);
    });
    let mut inner = hub.0.lock().unwrap();
    let code = inner.code().unwrap();
    for _ in 0..6 {
        assert!(inner.pair(&base, "wrong", "Guest", ORIGIN).is_err());
    }
    assert!(inner.pair(&base, &code, "Guest", ORIGIN).is_err());
    let code = inner.code().unwrap();
    inner.code.as_mut().unwrap().expires = Instant::now();
    assert!(inner.pair(&base, &code, "Guest", ORIGIN).is_err());
}

#[test]
fn main_window_receives_rpc_events_and_answers_by_tauri_ipc() {
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::webview::InvokeRequest;
    use tauri::{Listener, WebviewWindowBuilder};

    let temp = tempfile::tempdir().unwrap();
    let app = crate::configure(mock_builder()).build(mock_context(noop_assets())).unwrap();
    let window = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
    let capture = WebviewWindowBuilder::new(&app, "capture", Default::default()).build().unwrap();
    assert!(require_main(&capture).is_err());
    let hub = app.state::<Hub>();
    let status = hub.configure(temp.path().into(), 0, true, true, desktop_hooks(&window)).unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    window.listen("hub:request", move |event| {
        tx.send(serde_json::from_str::<Value>(event.payload()).unwrap()).unwrap();
    });
    let base = temp.path().to_owned();
    let worker = std::thread::spawn(move || {
        let input = json!({"jsonrpc":"2.0", "method":"tools/list", "id":42}).to_string();
        let mut output = Vec::new();
        stdio::relay(&base, status.port, Cursor::new(input), &mut output).unwrap();
        serde_json::from_slice::<Value>(&output).unwrap()
    });
    let rpc = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(rpc["kind"], "mcp");
    assert_eq!(rpc["input"]["method"], "tools/list");
    assert!(rpc["expires"].as_u64().unwrap() > now());
    let reply = json!({"jsonrpc":"2.0", "id":rpc["input"]["id"], "result":{"tools": []}});
    let request = || InvokeRequest {
        cmd: "hub_reply".into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: "tauri://localhost".parse().unwrap(),
        body: InvokeBody::Json(json!({"id":rpc["id"],"result":reply,"error":null})),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    };
    assert!(get_ipc_response(&capture, request()).is_err());
    get_ipc_response(&window, request()).unwrap();
    assert_eq!(worker.join().unwrap(), reply);
    hub.stop();
}

#[test]
fn offline_worker_precaches_the_local_boot_page_and_only_public_assets() {
    let raw = include_bytes!("../../../public/sw.js");
    let render = |chunk: &str| {
        String::from_utf8(http::worker_script(raw, [chunk.to_string(), "/desktop.session".into()].into_iter())).unwrap()
    };
    let output = render("/assets/chunk-AbC123.js");
    assert!(!output.contains("__PRECACHE__") && !output.contains("__BUILD__"));
    assert!(output.contains("const APP_PAGE = '/'"));
    assert!(output.contains("/assets/chunk-AbC123.js") && output.contains("/theme.js"));
    assert!(!output.contains("desktop.session"));
    let version = |text: &str| text.lines().find(|line| line.starts_with("const BUILD")).unwrap().to_string();
    assert_ne!(version(&output), version(&render("/assets/changed.js")));
}

#[test]
fn failure_to_bind_must_not_replace_another_desktops_session() {
    let temp = tempfile::tempdir().unwrap();
    let hub = Hub::default();
    let other = Hub::default();
    let base = temp.path().to_owned();
    let status = hub.configure(base.clone(), 0, true, false, hooks(&hub)).unwrap();
    let key = fs::read(base.join(SESSION)).unwrap();
    assert!(other.configure(base.clone(), status.port, true, false, hooks(&other)).is_err());
    other.stop();
    assert_eq!(fs::read(base.join(SESSION)).unwrap(), key);
    assert_eq!(hub.configure(base.clone(), 0, true, false, hooks(&hub)).unwrap().port, status.port);
    assert_eq!(fs::read(base.join(SESSION)).unwrap(), key);
}
