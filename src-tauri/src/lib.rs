//! mdread backend: a read-only, authorization-first file access layer.
//!
//! The frontend can only address files through workspace ids, document ids
//! and workspace-relative paths. Every path is canonicalized and re-checked
//! against the authorized root before it is read, listed, searched or watched.

mod commands;
mod error;
mod model;
mod paths;
mod registry;
mod search;
mod watch;

use std::path::Path;
#[cfg(any(target_os = "macos", target_os = "ios"))]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

#[cfg(any(target_os = "macos", target_os = "ios"))]
use tauri::RunEvent;
use tauri::{Emitter, Manager};

use crate::model::OpenDocumentsEvent;
use crate::paths::collect_markdown_launch_paths;
#[cfg(any(target_os = "macos", target_os = "ios"))]
use crate::paths::is_markdown;
use crate::registry::WorkspaceRegistry;
use crate::search::SearchState;
use crate::watch::WatchState;

#[derive(Default)]
struct LaunchState {
    initial_paths: Mutex<Vec<String>>,
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    frontend_ready: AtomicBool,
}

#[tauri::command]
fn take_initial_launch_paths(
    state: tauri::State<'_, LaunchState>,
) -> error::AppResult<Vec<String>> {
    // From now on the OS delivers files as events instead of queueing them
    // here, so nothing can be lost between launch and startup.
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    state.frontend_ready.store(true, Ordering::SeqCst);
    let mut paths = state
        .initial_paths
        .lock()
        .map_err(|_| error::AppError::internal("启动参数状态不可用"))?;
    Ok(std::mem::take(&mut *paths))
}

/// macOS delivers "open these files" through an AppleEvent, not argv.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn markdown_paths_from_urls(urls: &[tauri::Url]) -> Vec<String> {
    urls.iter()
        .filter_map(|url| url.to_file_path().ok())
        .filter(|path| is_markdown(path))
        .map(|path| path.to_string_lossy().to_string())
        .collect()
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn deliver_os_paths(app: &tauri::AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    let Some(state) = app.try_state::<LaunchState>() else {
        return;
    };
    if state.frontend_ready.load(Ordering::SeqCst) {
        let _ = app.emit("open-documents", OpenDocumentsEvent { paths });
        return;
    }
    let mut queued = match state.initial_paths.lock() {
        Ok(queued) => queued,
        Err(_) => return,
    };
    queued.extend(paths);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let current_directory = std::env::current_dir().unwrap_or_default();
    let initial_paths = collect_markdown_launch_paths(std::env::args().skip(1), &current_directory);

    let app = tauri::Builder::default()
        // Single instance must be registered first so a second launch
        // forwards its files to the running window.
        .plugin(tauri_plugin_single_instance::init(
            |app, arguments, current_directory| {
                let paths = collect_markdown_launch_paths(arguments, Path::new(&current_directory));
                if !paths.is_empty() {
                    let _ = app.emit("open-documents", OpenDocumentsEvent { paths });
                }
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            },
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Mutex::new(WorkspaceRegistry::default()))
        .manage(WatchState::default())
        .manage(SearchState::default())
        .manage(LaunchState {
            initial_paths: Mutex::new(initial_paths),
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            frontend_ready: AtomicBool::new(false),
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
            take_initial_launch_paths
        ])
        .build(tauri::generate_context!())
        .expect("error while running mdread");

    app.run(|app, event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        {
            if let RunEvent::Opened { urls, .. } = event {
                deliver_os_paths(app, markdown_paths_from_urls(&urls));
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        {
            let _ = (app, event);
        }
    });
}
