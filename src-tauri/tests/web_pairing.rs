//! The opener command alone grants no URLs. Resolve the packaged ACL without
//! launching an actual browser or disclosing a one-time code to it.
use serde_json::Value;
use tauri::{test::mock_builder, WebviewWindowBuilder};

#[test]
fn main_window_can_open_the_local_web_pairing_url() {
    let app = mock_builder().build(tauri::generate_context!()).unwrap();
    let window = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
    let scope = window.resolve_command_scope::<Value>("opener", "open_url").unwrap().unwrap();
    let pattern = "http://127.0.0.1:37659/#/pair/????????";
    assert!(scope.command_scope().allows().iter().any(|entry| entry["url"] == pattern));
}
