//! mdread backend: a read-only, authorization-first file access layer.
//!
//! The frontend can only address files through workspace ids, document ids
//! and workspace-relative paths. Every path is canonicalized and re-checked
//! against the authorized root before it is read, listed, searched or watched.

mod cli;
mod commands;
mod error;
mod hotkey;
mod model;
mod paths;
mod quicklook;
mod registry;
mod search;
mod watch;

use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

#[cfg(any(target_os = "macos", target_os = "ios"))]
use tauri::RunEvent;
use tauri::{Emitter, Manager};

use crate::cli::{CliCommand, LaunchTargets};
use crate::hotkey::HotkeyState;
use crate::model::{LaunchPayload, QuickLookStatus};
use crate::registry::WorkspaceRegistry;
use crate::search::SearchState;
use crate::watch::WatchState;

struct LaunchState {
    initial: Mutex<LaunchPayload>,
    frontend_ready: AtomicBool,
}

impl LaunchState {
    fn new(initial: LaunchPayload) -> Self {
        Self {
            initial: Mutex::new(initial),
            frontend_ready: AtomicBool::new(false),
        }
    }
}

#[tauri::command]
fn take_initial_launch(state: tauri::State<'_, LaunchState>) -> error::AppResult<LaunchPayload> {
    // From now on the OS delivers files as events instead of queueing them
    // here, so nothing can be lost between launch and startup.
    state.frontend_ready.store(true, Ordering::SeqCst);
    let mut payload = state
        .initial
        .lock()
        .map_err(|_| error::AppError::internal("启动参数状态不可用"))?;
    Ok(std::mem::take(&mut *payload))
}

#[tauri::command]
fn quicklook_status() -> QuickLookStatus {
    quicklook::status()
}

#[tauri::command]
async fn install_quicklook() -> error::AppResult<QuickLookStatus> {
    tauri::async_runtime::spawn_blocking(quicklook::install)
        .await
        .map_err(|error| error::AppError::internal(format!("Quick Look 安装任务失败: {error}")))?
}

#[tauri::command]
async fn uninstall_quicklook() -> error::AppResult<QuickLookStatus> {
    tauri::async_runtime::spawn_blocking(quicklook::uninstall)
        .await
        .map_err(|error| error::AppError::internal(format!("Quick Look 卸载任务失败: {error}")))?
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn targets_from_urls(urls: &[tauri::Url]) -> LaunchTargets {
    let paths = urls
        .iter()
        .filter_map(|url| url.to_file_path().ok())
        .map(|path| path.to_string_lossy().to_string())
        .collect::<Vec<_>>();
    cli::collect_launch_targets(&paths, Path::new("/"), false)
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn deliver_os_targets(app: &tauri::AppHandle, targets: LaunchTargets) {
    if targets.files.is_empty() && targets.directories.is_empty() {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let payload = LaunchPayload {
        files: targets.files,
        directories: targets.directories,
        pending: targets.pending,
        stdin: None,
        watch: false,
    };
    deliver_launch_payload(app, payload);
}

fn deliver_launch_payload<R: tauri::Runtime>(app: &tauri::AppHandle<R>, payload: LaunchPayload) {
    if !has_launch_targets(&payload) {
        return;
    }
    let Some(state) = app.try_state::<LaunchState>() else {
        return;
    };
    if state.frontend_ready.load(Ordering::SeqCst) {
        let _ = app.emit("open-launch", payload);
        return;
    }
    let Ok(mut queued) = state.initial.lock() else {
        return;
    };
    queued.files.extend(payload.files);
    queued.directories.extend(payload.directories);
    queued.pending.extend(payload.pending);
    queued.watch |= payload.watch;
    if queued.stdin.is_none() {
        queued.stdin = payload.stdin;
    }
}

fn drain_launch_targets(command: &CliCommand, current_directory: &Path) -> (LaunchTargets, bool) {
    if let CliCommand::Run {
        positional, watch, ..
    } = command
    {
        (
            cli::collect_launch_targets(positional, current_directory, *watch),
            *watch,
        )
    } else {
        (LaunchTargets::default(), false)
    }
}

fn has_launch_targets(payload: &LaunchPayload) -> bool {
    !payload.files.is_empty() || !payload.directories.is_empty() || !payload.pending.is_empty()
}

fn handle_meta_command(command: &CliCommand) -> Option<i32> {
    match command {
        CliCommand::Help => {
            print!("{}", cli::help_text());
            Some(0)
        }
        CliCommand::Version => {
            println!("mdread {}", env!("CARGO_PKG_VERSION"));
            Some(0)
        }
        CliCommand::QuickLookPreview { args } => {
            let Some(path) = cli::quicklook_input_path(args) else {
                eprintln!("mdread: Quick Look 未收到可读取的 Markdown 文件");
                return Some(1);
            };
            match quicklook::preview_html(&path).and_then(|html| {
                std::io::stdout()
                    .write_all(html.as_bytes())
                    .map_err(|error| {
                        error::AppError::new("IO_ERROR", format!("无法输出预览: {error}"))
                    })
            }) {
                Ok(()) => Some(0),
                Err(error) => {
                    eprintln!("mdread: {}", error.message);
                    Some(1)
                }
            }
        }
        CliCommand::InstallQuickLook => match quicklook::install() {
            Ok(status) => {
                println!("{}", status.message);
                if let Some(path) = status.path {
                    println!("{}", path);
                }
                Some(0)
            }
            Err(error) => {
                eprintln!("mdread: {}", error.message);
                Some(1)
            }
        },
        CliCommand::UninstallQuickLook => match quicklook::uninstall() {
            Ok(status) => {
                println!("{}", status.message);
                Some(0)
            }
            Err(error) => {
                eprintln!("mdread: {}", error.message);
                Some(1)
            }
        },
        CliCommand::QuickLookStatus => {
            let status = quicklook::status();
            println!("{}", status.message);
            Some(0)
        }
        CliCommand::Run { .. } => None,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let raw_arguments = std::env::args().skip(1).collect::<Vec<_>>();
    let command = cli::parse_args(&raw_arguments);
    if let Some(code) = handle_meta_command(&command) {
        if code != 0 {
            std::process::exit(code);
        }
        return;
    }

    let current_directory = std::env::current_dir().unwrap_or_default();
    let (targets, watch) = drain_launch_targets(&command, &current_directory);

    let explicit_stdin = matches!(command, CliCommand::Run { stdin: true, .. });
    let positional_empty = matches!(
        &command,
        CliCommand::Run { positional, .. } if positional.is_empty()
    );
    let should_read_stdin = explicit_stdin || (positional_empty && !cli::stdin_is_terminal());
    let stdin_document = if should_read_stdin {
        match cli::read_stdin_document() {
            Ok(document) => document,
            Err(error) => {
                eprintln!("mdread: {}", error.message);
                std::process::exit(1);
            }
        }
    } else {
        None
    };

    let initial = LaunchPayload {
        files: targets.files,
        directories: targets.directories,
        pending: targets.pending,
        stdin: stdin_document,
        watch,
    };

    // Stdin content only exists in this process. Let it open an independent
    // reader instead of forwarding argv to an existing instance and losing it.
    let builder = tauri::Builder::default();
    let builder = if initial.stdin.is_some() {
        builder
    } else {
        // Single instance must be registered first so a second launch
        // forwards its files and folders to the running window.
        builder.plugin(tauri_plugin_single_instance::init(
            |app, arguments, current_directory| {
                let arguments = arguments.into_iter().skip(1).collect::<Vec<_>>();
                let command = cli::parse_args(&arguments);
                let (targets, watch) =
                    drain_launch_targets(&command, Path::new(&current_directory));
                let payload = LaunchPayload {
                    files: targets.files,
                    directories: targets.directories,
                    pending: targets.pending,
                    stdin: None,
                    watch,
                };
                deliver_launch_payload(app, payload);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            },
        ))
    };
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Mutex::new(WorkspaceRegistry::default()))
        .manage(WatchState::default())
        .manage(SearchState::default())
        .manage(HotkeyState::default())
        .manage(LaunchState::new(initial))
        .setup(|app| {
            let handle = app.handle().clone();
            let state = app.state::<HotkeyState>();
            hotkey::register(&handle, &state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::register_workspace,
            commands::remove_workspace,
            commands::list_directory,
            commands::list_documents,
            commands::authorize_document,
            commands::release_document,
            commands::open_document,
            commands::reveal_document,
            commands::watch_document,
            commands::unwatch_document,
            commands::cancel_search,
            commands::search_workspace,
            hotkey::clipboard_hotkey_status,
            hotkey::set_clipboard_hotkey,
            hotkey::read_clipboard_markdown,
            quicklook_status,
            install_quicklook,
            uninstall_quicklook,
            take_initial_launch
        ])
        .build(tauri::generate_context!())
        .expect("error while running mdread");

    app.run(|app, event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        {
            if let RunEvent::Opened { urls, .. } = event {
                deliver_os_targets(app, targets_from_urls(&urls));
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        {
            let _ = (app, event);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forwards_launch_payloads_with_pending_watch_targets() {
        assert!(has_launch_targets(&LaunchPayload {
            pending: vec!["/tmp/future.md".into()],
            watch: true,
            ..LaunchPayload::default()
        }));
        assert!(has_launch_targets(&LaunchPayload {
            files: vec!["/tmp/guide.md".into()],
            ..LaunchPayload::default()
        }));
        assert!(has_launch_targets(&LaunchPayload {
            directories: vec!["/tmp/docs".into()],
            ..LaunchPayload::default()
        }));
        assert!(!has_launch_targets(&LaunchPayload::default()));
    }
}
