#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // An MCP client invokes the installed executable without booting a second GUI or vault.
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--mcp-stdio")) {
        if let Err(message) = mindroot_lib::run_stdio() {
            eprintln!("{message}");
            std::process::exit(1);
        }
        return;
    }
    mindroot_lib::run()
}
