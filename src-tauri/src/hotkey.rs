use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::cli::document_from_text;
use crate::model::{ClipboardReadEvent, HotkeyStatus};

pub const CLIPBOARD_SHORTCUT: &str = "CommandOrControl+Alt+Shift+M";

#[derive(Default)]
pub struct HotkeyState {
    enabled: Mutex<bool>,
    registered: Mutex<bool>,
    error: Mutex<Option<String>>,
}

impl HotkeyState {
    fn status(&self) -> HotkeyStatus {
        let enabled = self.enabled.lock().map(|value| *value).unwrap_or(false);
        let registered = self.registered.lock().map(|value| *value).unwrap_or(false);
        let error = self.error.lock().ok().and_then(|value| value.clone());
        HotkeyStatus {
            shortcut: CLIPBOARD_SHORTCUT.into(),
            enabled,
            registered,
            error,
        }
    }

    fn set_result(&self, enabled: bool, registered: bool, error: Option<String>) {
        if let Ok(mut value) = self.enabled.lock() {
            *value = enabled;
        }
        if let Ok(mut value) = self.registered.lock() {
            *value = registered;
        }
        if let Ok(mut value) = self.error.lock() {
            *value = error;
        }
    }
}

fn emit_clipboard_event<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn_blocking(move || {
        let clipboard_app = app.clone();
        let result = clipboard_app
            .clipboard()
            .read_text()
            .map_err(|error| {
                crate::error::AppError::new(
                    "CLIPBOARD_ERROR",
                    format!("无法读取系统剪贴板: {error}"),
                )
            })
            .and_then(|text| document_from_text("剪贴板.md", text));
        let event = match result {
            Ok(document) => ClipboardReadEvent {
                document: Some(document),
                error: None,
            },
            Err(error) => ClipboardReadEvent {
                document: None,
                error: Some(error),
            },
        };
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
        let _ = app.emit("clipboard-read", event);
    });
}

pub fn register<R: Runtime>(app: &AppHandle<R>, state: &HotkeyState) -> HotkeyStatus {
    if state.registered.lock().map(|value| *value).unwrap_or(false) {
        return state.status();
    }
    let handle = app.clone();
    match app
        .global_shortcut()
        .on_shortcut(CLIPBOARD_SHORTCUT, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                emit_clipboard_event(handle.clone());
            }
        }) {
        Ok(()) => {
            state.set_result(true, true, None);
        }
        Err(error) => {
            state.set_result(true, false, Some(error.to_string()));
        }
    }
    state.status()
}

pub fn unregister<R: Runtime>(app: &AppHandle<R>, state: &HotkeyState) -> HotkeyStatus {
    if app.global_shortcut().is_registered(CLIPBOARD_SHORTCUT) {
        if let Err(error) = app.global_shortcut().unregister(CLIPBOARD_SHORTCUT) {
            state.set_result(true, true, Some(error.to_string()));
            return state.status();
        }
    }
    state.set_result(false, false, None);
    state.status()
}

pub fn status(state: &HotkeyState) -> HotkeyStatus {
    state.status()
}

#[tauri::command]
pub fn clipboard_hotkey_status(state: tauri::State<'_, HotkeyState>) -> HotkeyStatus {
    status(&state)
}

#[tauri::command]
pub fn set_clipboard_hotkey(
    enabled: bool,
    app: AppHandle,
    state: tauri::State<'_, HotkeyState>,
) -> HotkeyStatus {
    if enabled {
        register(&app, &state)
    } else {
        unregister(&app, &state)
    }
}

#[tauri::command]
pub async fn read_clipboard_markdown(
    app: AppHandle,
) -> crate::error::AppResult<crate::model::StdinDocument> {
    tauri::async_runtime::spawn_blocking(move || {
        let text = app.clipboard().read_text().map_err(|error| {
            crate::error::AppError::new("CLIPBOARD_ERROR", format!("无法读取系统剪贴板: {error}"))
        })?;
        document_from_text("剪贴板.md", text)
    })
    .await
    .map_err(|error| crate::error::AppError::internal(format!("读取剪贴板任务失败: {error}")))?
}
