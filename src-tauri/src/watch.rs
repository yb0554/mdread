use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

use crate::error::{AppError, AppResult};
use crate::model::{DocumentRef, FileChangedEvent, WatchSession};

/// Only one watcher is alive at a time: the document currently on screen.
pub struct ActiveWatch {
    pub id: String,
    pub path: PathBuf,
    _watcher: RecommendedWatcher,
}

#[derive(Default)]
pub struct WatchState {
    active: Mutex<Option<ActiveWatch>>,
}

impl WatchState {
    fn lock(&self) -> AppResult<std::sync::MutexGuard<'_, Option<ActiveWatch>>> {
        self.active
            .lock()
            .map_err(|_| AppError::internal("文件监听状态不可用"))
    }

    /// Drop the active watcher when it points at a path that is no longer
    /// authorized (workspace removed or standalone document released).
    pub fn clear_if<F>(&self, predicate: F) -> AppResult<()>
    where
        F: Fn(&Path) -> bool,
    {
        let mut active = self.lock()?;
        if active.as_ref().is_some_and(|watch| predicate(&watch.path)) {
            *active = None;
        }
        Ok(())
    }

    pub fn stop(&self, session_id: Option<&str>) -> AppResult<()> {
        let mut active = self.lock()?;
        if session_id.is_none_or(|id| active.as_ref().is_some_and(|watch| watch.id == id)) {
            *active = None;
        }
        Ok(())
    }

    /// Watch a single file. Events are debounced for 220 ms before the
    /// frontend is notified, so editor "save storms" cause one reload.
    pub fn start(
        &self,
        app: &AppHandle,
        path: PathBuf,
        document_ref: DocumentRef,
    ) -> AppResult<WatchSession> {
        let session_id = format!(
            "watch-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        );
        let event_session = session_id.clone();
        let app_handle = app.clone();
        let (sender, receiver) = std::sync::mpsc::channel::<()>();
        let parent = path
            .parent()
            .ok_or_else(|| AppError::new("IO_ERROR", "无法确定文档所在目录，不能监听文件变化"))?;
        let target_name = path.file_name().map(std::ffi::OsStr::to_os_string);

        let mut watcher =
            notify::recommended_watcher(move |result: Result<notify::Event, notify::Error>| {
                if let Ok(event) = result {
                    let kind_matches = matches!(
                        event.kind,
                        EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
                    );
                    let path_matches = event.paths.is_empty()
                        || event.paths.iter().any(|candidate| {
                            candidate.file_name().map(std::ffi::OsStr::to_os_string) == target_name
                        });
                    if kind_matches && path_matches {
                        let _ = sender.send(());
                    }
                }
            })
            .map_err(|error| AppError::new("IO_ERROR", format!("无法创建文件监听器: {error}")))?;
        watcher
            .watch(parent, RecursiveMode::NonRecursive)
            .map_err(|error| AppError::new("IO_ERROR", format!("无法监听文档目录: {error}")))?;

        {
            let mut active = self.lock()?;
            *active = Some(ActiveWatch {
                id: session_id.clone(),
                path,
                _watcher: watcher,
            });
        }

        std::thread::spawn(move || {
            while receiver.recv().is_ok() {
                std::thread::sleep(Duration::from_millis(220));
                while receiver.try_recv().is_ok() {}
                let _ = app_handle.emit(
                    "file-changed",
                    FileChangedEvent {
                        session_id: event_session.clone(),
                        document_ref: document_ref.clone(),
                    },
                );
            }
        });

        Ok(WatchSession { id: session_id })
    }
}
