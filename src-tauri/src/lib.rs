//! Mindroot backend: file storage for maps, the Git runner used by sync, and plugin files.

mod attachments;
mod client_setup;
mod cloud;
mod gallery;
mod git;
mod hub;
mod net;
mod plugins;
mod secrets;
mod storage;
mod templates;
use tauri::Manager;
pub use hub::run_stdio;

/// Exposed for the contract test in `tests/git_contract.rs`.
pub use git::check_args as check_git_args;
/// Tests keep secrets in memory instead of the OS keychain.
pub use secrets::use_memory_secrets;

/// Adds the plugins and every command the frontend can call. Shared by the app and the tests.
pub fn configure<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
        .manage(hub::Hub::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            hub::hub_start,
            hub::hub_status,
            hub::hub_pair_code,
            hub::hub_revoke,
            hub::hub_reply,
            client_setup::configure_client,
            client_setup::client_config,
            storage::list_maps,
            storage::load_map,
            storage::save_map,
            storage::delete_map,
            storage::save_cache,
            storage::asset_exists,
            storage::save_asset,
            storage::load_asset,
            storage::save_bytes,
            storage::plugin_settings_get,
            storage::plugin_settings_set,
            storage::vault_path,
            storage::device_name,
            git::git_run,
            git::git_available,
            git::git_ensure_repo,
            attachments::open_attachment,
            net::net_request,
            cloud::cloud_request,
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_remove,
            secrets::secret_store_get,
            secrets::secret_store_set,
            templates::template_list,
            templates::template_save,
            templates::template_delete,
            gallery::plugin_install,
            gallery::plugin_uninstall,
            plugins::plugins_list,
            plugins::plugin_read,
            plugins::plugins_path,
        ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = configure(tauri::Builder::default());
    // Updates and restart live here, not in `configure`: the tests build the app without the real config,
    // and the updater needs its public key from tauri.conf.json.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build()).plugin(tauri_plugin_process::init());
    builder
        .build(tauri::generate_context!())
        .expect("error while building Mindroot")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => app.state::<hub::Hub>().stop(),
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            _ => {}
        });
}
