//! Register the installed desktop executable as a stdio server. No key, shell,
//! repository path or external runtime is part of an MCP client registration.

use jsonc_parser::cst::{CstInputValue, CstObject, CstRootNode};
use jsonc_parser::ParseOptions;
use serde_json::json;
use std::collections::HashSet;
use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Runtime, WebviewWindow};
use tempfile::{Builder, NamedTempFile};
use toml_edit::{Array, DocumentMut, InlineTable, Item, Table, Value};

const NAME: &str = "tevin-mind";
const ARG: &str = "--mcp-stdio";
const INVALID: &str = "Invalid MCP client configuration. The original file was left unchanged.";
const CONFLICT: &str = "A non-stdio server named tevin-mind already exists. Check its configuration.";
const UNSAFE: &str = "The client configuration path is not a regular writable location.";
static SETUP: Mutex<()> = Mutex::new(());

fn executable() -> Result<String, String> {
    let path = env::current_exe().map_err(io_error)?;
    let command = path.to_str().ok_or("The application path must be valid UTF-8.")?;
    // Claude Code and Cursor expand placeholders even in a command field.
    if !path.is_absolute() || command.contains("${") || command.chars().any(char::is_control) {
        return Err("Move the application to a standard installation path and try again.".into());
    }
    Ok(command.into())
}

#[tauri::command]
pub fn client_config<R: Runtime>(window: WebviewWindow<R>) -> Result<String, String> {
    crate::hub::require_main(&window)?;
    let value = json!({ "mcpServers": { (NAME): {
        "type": "stdio", "command": executable()?, "args": [ARG]
    } } });
    serde_json::to_string_pretty(&value).map_err(|e| e.to_string())
}

fn config_path(client: &str) -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or("Could not find the home directory.")?;
    let override_dir = |key: &str| env::var_os(key).filter(|s| !s.is_empty()).map(PathBuf::from);
    let path = match client {
        "codex" => override_dir("CODEX_HOME")
            .unwrap_or_else(|| home.join(".codex"))
            .join("config.toml"),
        "claude" => override_dir("CLAUDE_CONFIG_DIR").unwrap_or(home).join(".claude.json"),
        "cursor" => home.join(".cursor/mcp.json"),
        _ => return Err("Unknown MCP client.".into()),
    };
    if !path.is_absolute() {
        return Err(UNSAFE.into());
    }
    Ok(path)
}

#[tauri::command(async)]
pub fn configure_client<R: Runtime>(window: WebviewWindow<R>, client: String) -> Result<String, String> {
    crate::hub::require_main(&window)?;
    let _lock = SETUP.lock().map_err(|_| "Setup is unavailable.")?;
    let path = config_path(&client)?;
    configure(&path, &client, &executable()?)?;
    Ok(path.display().to_string())
}

fn update_codex(source: &str, exe: &str) -> Result<String, String> {
    let mut doc = source.parse::<DocumentMut>().map_err(|_| INVALID)?;
    let servers = doc.entry("mcp_servers").or_insert_with(|| {
        let mut table = Table::new();
        table.set_implicit(true);
        Item::Table(table)
    });
    let inline = servers.is_inline_table();
    let entry = servers
        .as_table_like_mut()
        .ok_or(INVALID)?
        .entry(NAME)
        .or_insert_with(|| {
            if inline {
                Item::Value(InlineTable::new().into())
            } else {
                Item::Table(Table::new())
            }
        });
    let server = entry.as_table_like_mut().ok_or(INVALID)?;
    if server.contains_key("url") {
        return Err(CONFLICT.into());
    }
    let command = server.entry("command").or_insert_with(|| Item::Value(exe.into()));
    if command.as_str().ok_or(INVALID)? != exe {
        let old = command.as_value_mut().ok_or(INVALID)?;
        let mut next = Value::from(exe);
        *next.decor_mut() = old.decor().clone();
        *old = next;
    }
    let args = server.entry("args").or_insert_with(|| Item::Value(Array::new().into()));
    let args = args.as_array_mut().ok_or(INVALID)?;
    if args.iter().any(|arg| !arg.is_str()) {
        return Err(INVALID.into());
    }
    // Preserve comments inside a one-element legacy command line.
    if args.is_empty() {
        args.push(ARG);
    } else {
        if args.get(0).and_then(Value::as_str) != Some(ARG) {
            args.replace(0, ARG);
        }
        while args.len() > 1 {
            args.remove(args.len() - 1);
        }
    }
    let updated = doc.to_string();
    updated.parse::<DocumentMut>().map_err(|_| INVALID)?;
    Ok(updated)
}

// A duplicate key can mean different things to different clients. Never edit
// an ambiguous object, and never include its contents in a diagnostic.
fn unique(object: CstObject) -> Result<CstObject, String> {
    let mut keys = HashSet::new();
    for prop in object.properties() {
        let name = prop.name().ok_or(INVALID)?.decoded_value().map_err(|_| INVALID)?;
        if !keys.insert(name) {
            return Err(INVALID.into());
        }
    }
    Ok(object)
}

fn update_json(source: &str, exe: &str, cursor: bool) -> Result<String, String> {
    let options = ParseOptions {
        allow_comments: cursor,
        allow_trailing_commas: cursor,
        allow_loose_object_property_names: false,
        allow_missing_commas: false,
        allow_single_quoted_strings: false,
        allow_hexadecimal_numbers: false,
        allow_unary_plus_numbers: false,
    };
    // Edit just the registration so unrelated values, whitespace and comments
    // in a Cursor JSONC file survive, even for numbers beyond f64 precision.
    let root = CstRootNode::parse(source, &options).map_err(|_| INVALID)?;
    let config = unique(root.object_value_or_create().ok_or(INVALID)?)?;
    let servers = unique(config.object_value_or_create("mcpServers").ok_or(INVALID)?)?;
    let server = unique(servers.object_value_or_create(NAME).ok_or(INVALID)?)?;
    if server.get("url").is_some()
        || server.get("type").is_some_and(|prop| {
            prop.value()
                .and_then(|v| v.as_string_lit())
                .and_then(|s| s.decoded_value().ok())
                .as_deref()
                != Some("stdio")
        })
    {
        return Err(CONFLICT.into());
    }
    if server
        .get("command")
        .is_some_and(|v| v.value().and_then(|v| v.as_string_lit()).is_none())
    {
        return Err(INVALID.into());
    }
    for (name, value) in [("type", "stdio"), ("command", exe)] {
        if let Some(prop) = server.get(name) {
            prop.set_value(value.into());
        } else {
            server.append(name, value.into());
        }
    }
    let args = server.array_value_or_create("args").ok_or(INVALID)?;
    let elements = args.elements();
    if elements.iter().any(|element| element.as_string_lit().is_none()) {
        return Err(INVALID.into());
    }
    if let [arg] = elements.as_slice() {
        arg.as_string_lit()
            .ok_or(INVALID)?
            .set_raw_value(json!(ARG).to_string());
    } else {
        server
            .get("args")
            .ok_or(INVALID)?
            .set_value(CstInputValue::Array(vec![ARG.into()]));
    }
    let output = root.to_string();
    CstRootNode::parse(&output, &options).map_err(|_| INVALID)?;
    Ok(output)
}

fn io_error(e: io::Error) -> String {
    format!("Could not update the MCP client configuration. {e}")
}

fn read_config(path: &Path) -> Result<Option<String>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_error(e)),
    };
    if !metadata.is_file() || metadata.permissions().readonly() || metadata.len() > 16 * 1024 * 1024 {
        return Err(UNSAFE.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.nlink() != 1 {
            return Err(UNSAFE.into());
        }
    }
    fs::read_to_string(path).map(Some).map_err(io_error)
}

fn staged_file(parent: &Path, data: &str, suffix: &str) -> Result<NamedTempFile, String> {
    // Same directory for an atomic rename. tempfile uses mode 0600 on Unix.
    let mut file = Builder::new()
        .prefix(".tevin-mind-")
        .suffix(suffix)
        .tempfile_in(parent)
        .map_err(io_error)?;
    file.write_all(data.as_bytes()).map_err(io_error)?;
    file.as_file().sync_all().map_err(io_error)?;
    Ok(file)
}

fn configure(path: &Path, client: &str, exe: &str) -> Result<(), String> {
    let parent = path.parent().ok_or(UNSAFE)?;
    let mut mkdir = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        mkdir.mode(0o700);
    }
    mkdir.recursive(true).create(parent).map_err(io_error)?;
    if !fs::symlink_metadata(parent).map_err(io_error)?.is_dir() {
        return Err(UNSAFE.into());
    }

    let before = read_config(path)?;
    let source = before.as_deref().unwrap_or_default();
    let updated = match client {
        "codex" => update_codex(source, exe)?,
        "claude" | "cursor" => update_json(source, exe, client == "cursor")?,
        _ => return Err("Unknown MCP client.".into()),
    };
    if updated == source {
        return Ok(());
    }
    let next = staged_file(parent, &updated, ".tmp")?;
    if let Some(old) = before {
        // Use a fresh private backup for each change, never clobbering an
        // unrelated file or an earlier pre-migration copy.
        let backup = staged_file(parent, &old, &format!(".{client}.bak"))?;
        if read_config(path)?.as_ref() != Some(&old) {
            return Err("The client configuration changed. Retry after the client has finished saving.".into());
        }
        backup.keep().map_err(|e| io_error(e.error))?;
        next.persist(path).map_err(|e| io_error(e.error))?;
    } else {
        next.persist_noclobber(path).map_err(|e| io_error(e.error))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value as Json;
    use tempfile::tempdir;

    const EXE: &str = "/Applications/中文 Tevin Mind.app/Contents/MacOS/mindroot";

    #[test]
    fn only_the_editor_can_request_a_registration() {
        let app = tauri::test::mock_app();
        let window = |label| {
            tauri::WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap()
        };
        let main = window("main");
        let capture = window("capture");
        let output: Json = serde_json::from_str(&client_config(main.clone()).unwrap()).unwrap();
        assert_eq!(
            output,
            json!({"mcpServers":{(NAME):{
                "command":executable().unwrap(), "args":[ARG], "type":"stdio"
            }}})
        );
        assert!(client_config(capture.clone()).is_err());
        // Never pass a real client name to the environment-based command in tests.
        assert_ne!(
            configure_client(capture, "unknown".into()),
            configure_client(main, "unknown".into())
        );
    }

    #[test]
    fn migrates_codex_from_the_node_server_without_touching_other_settings() {
        let original = r#"# local options
model = 'local'
[mcp_servers.other]
command = "demo" # keep me

[mcp_servers.tevin-mind]
command = "/bin/node" # has moved
args = [
    # Keep my explanation
    "/repo/server/mcp/index.mjs"
]
disabled_tools = ["mindroot_manage_map"]
"#;
        let updated = update_codex(original, EXE).unwrap();
        let doc = updated.parse::<DocumentMut>().unwrap();
        let entry = &doc["mcp_servers"][NAME];
        assert_eq!(entry["command"].as_str(), Some(EXE));
        assert_eq!(entry["args"][0].as_str(), Some(ARG));
        assert_eq!(entry["disabled_tools"][0].as_str(), Some("mindroot_manage_map"));
        assert!(updated.starts_with(original.split("[mcp_servers.tevin-mind]").next().unwrap()));
        assert!(updated.contains("# has moved"));
        assert!(updated.contains("# Keep my explanation"));
        assert!(!updated.contains("/bin/node"));
        assert_eq!(update_codex(&updated, EXE).unwrap(), updated);
    }

    #[test]
    fn supports_new_or_inline_toml_tables_and_windows_paths() {
        let exe = r#"C:\Program Files\Tevin Mind\mindroot.exe"#;
        for initial in ["", "mcp_servers = {}", "[mcp_servers]\nother = { command = 'demo' }"] {
            let updated = update_codex(initial, exe).unwrap();
            let doc = updated.parse::<DocumentMut>().unwrap();
            assert_eq!(doc["mcp_servers"][NAME]["command"].as_str(), Some(exe));
            assert_eq!(update_codex(&updated, exe).unwrap(), updated);
        }
    }

    #[test]
    fn claude_keeps_its_project_and_account_data_and_cursor_keeps_comments() {
        let original = r#"{"account":{"value":12345678901234567890123},"projects":{"here":{"mcpServers":{}}},"mcpServers":{"other":{"command":"other"}}}"#;
        let updated = update_json(original, EXE, false).unwrap();
        let config: Json = serde_json::from_str(&updated).unwrap();
        assert_eq!(
            config["mcpServers"][NAME],
            json!({"type":"stdio","command": EXE, "args": [ARG]})
        );
        assert_eq!(config["mcpServers"]["other"]["command"], "other");
        assert!(updated.contains("12345678901234567890123"));
        assert!(config["projects"]["here"]["mcpServers"][NAME].is_null());
        assert_eq!(update_json(&updated, EXE, false).unwrap(), updated);
        let cursor = r#"{
          // another server is intentionally disabled
          "mcpServers": {
            "tevin-mind": {"command":"old", "args": [/* keep this */ "old"], "disabled": true},
          },
        }"#;
        let updated = update_json(cursor, EXE, true).unwrap();
        assert!(updated.contains("// another server is intentionally disabled"));
        assert!(updated.contains("/* keep this */"));
        assert!(updated.contains("\"disabled\": true"));
        assert!(updated.contains(EXE));
        assert!(!updated.contains("\"old\""));
        assert_eq!(update_json(&updated, EXE, true).unwrap(), updated);
    }

    #[test]
    fn first_registration_and_repeated_setup_use_only_one_private_backup_per_change() {
        let folder = tempdir().unwrap();
        let file = folder.path().join("client/config.json");
        configure(&file, "claude", EXE).unwrap();
        let first = fs::read_to_string(&file).unwrap();
        assert_eq!(
            serde_json::from_str::<Json>(&first).unwrap()["mcpServers"][NAME]["command"],
            EXE
        );
        configure(&file, "claude", EXE).unwrap();
        configure(&file, "claude", r#"C:\Apps\Tevin Mind\mindroot.exe"#).unwrap();
        let backups: Vec<_> = fs::read_dir(file.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p != &file)
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(&backups[0]).unwrap(), first);
        #[cfg(unix)]
        for item in [file, backups[0].clone()] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(item).unwrap().permissions().mode() & 0o077, 0);
        }
    }

    #[test]
    fn invalid_or_conflicting_settings_are_left_intact_and_not_echoed() {
        let folder = tempdir().unwrap();
        let file = folder.path().join("settings");
        for (client, original) in [
            ("codex", "key = 'private'\n[broken"),
            ("codex", "mcp_servers = 'private'"),
            ("codex", "[mcp_servers.tevin-mind]\nurl = 'private'"),
            ("claude", r#"{"private":true,}"#),
            ("claude", r#"{"private":1,"mcpServers":[]}"#),
            (
                "cursor",
                r#"{"mcpServers":{"tevin-mind":{"type":"http","url":"private"}}}"#,
            ),
            ("cursor", r#"{"mcpServers":{},"mcpServers":{"private":{}}}"#),
            ("cursor", r#"{"mcpServers":{} "private":{}}"#),
            ("cursor", r#"{"mcpServers":{"tevin-mind":{"args":"private"}}}"#),
        ] {
            fs::write(&file, original).unwrap();
            let err = configure(&file, client, EXE).unwrap_err();
            assert!(!err.contains("private"));
            assert_eq!(fs::read_to_string(&file).unwrap(), original);
        }
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinked_files_and_client_directories() {
        use std::os::unix::fs::symlink;
        let folder = tempdir().unwrap();
        let target = folder.path().join("unrelated");
        fs::write(&target, "{}").unwrap();
        let file = folder.path().join("mcp.json");
        symlink(&target, &file).unwrap();
        assert!(configure(&file, "cursor", EXE).is_err());
        let linked = folder.path().join("client");
        symlink(folder.path(), &linked).unwrap();
        assert!(configure(&linked.join("unrelated"), "cursor", EXE).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "{}");
    }
}
