use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, AppResult};
use crate::model::{
    DocumentPayload, DocumentRef, FileEntry, SearchResponse, WatchSession, WorkspaceDescriptor,
    WorkspaceDocument,
};
use crate::paths::{
    canonical_existing, canonical_workspace_member, decode_markdown, is_ignored_name, is_markdown,
    modified_at, resolve_workspace_path,
};
use crate::registry::WorkspaceRegistry;
use crate::search::{self, SearchState};
use crate::watch::WatchState;

const LARGE_FILE_CONFIRMATION_BYTES: u64 = 25 * 1024 * 1024;

type Registry<'a> = State<'a, Mutex<WorkspaceRegistry>>;

fn lock_registry<'a>(
    state: &'a Registry<'a>,
) -> AppResult<std::sync::MutexGuard<'a, WorkspaceRegistry>> {
    state
        .lock()
        .map_err(|_| AppError::internal("工作区状态不可用，请重启应用"))
}

fn describe_workspace(id: String, root: &std::path::Path) -> WorkspaceDescriptor {
    WorkspaceDescriptor {
        id,
        name: root
            .file_name()
            .and_then(|name| name.to_str())
            .map(str::to_string)
            .unwrap_or_else(|| root.to_string_lossy().to_string()),
        path: root.to_string_lossy().to_string(),
    }
}

#[tauri::command]
pub fn register_workspace(
    path: String,
    app: AppHandle,
    state: Registry<'_>,
) -> AppResult<WorkspaceDescriptor> {
    let root = canonical_existing(std::path::Path::new(&path))?;
    if !root.is_dir() {
        return Err(AppError::new("NOT_FOUND", "请选择一个文件夹"));
    }

    let mut registry = lock_registry(&state)?;
    let (id, is_new) = registry.register_workspace(root.clone());
    if let Err(error) = registry.apply_asset_scope(&app) {
        if is_new {
            registry.remove_workspace(&id)?;
        }
        return Err(error);
    }
    Ok(describe_workspace(id, &root))
}

#[tauri::command]
pub fn remove_workspace(
    workspace_id: String,
    app: AppHandle,
    state: Registry<'_>,
    watch_state: State<'_, WatchState>,
) -> AppResult<()> {
    let root = {
        let mut registry = lock_registry(&state)?;
        let root = registry.remove_workspace(&workspace_id)?;
        registry.apply_asset_scope(&app)?;
        root
    };
    watch_state.clear_if(|path| path.starts_with(&root))
}

#[tauri::command]
pub fn list_directory(
    workspace_id: String,
    relative_path: Option<String>,
    state: Registry<'_>,
) -> AppResult<Vec<FileEntry>> {
    let registry = lock_registry(&state)?;
    let root = registry.workspace_root(&workspace_id)?;
    let directory = resolve_workspace_path(root, &relative_path.unwrap_or_default())?;
    if !directory.is_dir() {
        return Err(AppError::new("NOT_FOUND", "目标不是文件夹"));
    }

    let mut result = Vec::new();
    for entry in fs::read_dir(&directory)
        .map_err(|error| AppError::new("IO_ERROR", format!("无法读取目录: {error}")))?
    {
        let entry =
            entry.map_err(|error| AppError::new("IO_ERROR", format!("读取条目失败: {error}")))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if is_ignored_name(&name) {
            continue;
        }
        let file_type = entry
            .file_type()
            .map_err(|error| AppError::new("IO_ERROR", format!("无法读取条目类型: {error}")))?;
        if file_type.is_symlink() {
            continue;
        }
        let path = match canonical_workspace_member(root, &entry.path()) {
            Some(path) => path,
            None => continue,
        };
        let relative = path
            .strip_prefix(root)
            .map_err(|_| AppError::new("NOT_AUTHORIZED", "目录条目超出工作区范围"))?
            .to_string_lossy()
            .replace('\\', "/");

        if file_type.is_dir() {
            result.push(FileEntry {
                name,
                relative_path: relative,
                is_dir: true,
                extension: None,
            });
        } else if file_type.is_file() && is_markdown(&path) {
            result.push(FileEntry {
                name,
                relative_path: relative,
                is_dir: false,
                extension: path
                    .extension()
                    .and_then(|extension| extension.to_str())
                    .map(|extension| extension.to_lowercase()),
            });
        }
    }

    result.sort_by(|left, right| match (left.is_dir, right.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => left.name.to_lowercase().cmp(&right.name.to_lowercase()),
    });
    Ok(result)
}

#[tauri::command]
pub fn list_documents(
    workspace_id: String,
    limit: Option<usize>,
    state: Registry<'_>,
) -> AppResult<Vec<WorkspaceDocument>> {
    let root = {
        let registry = lock_registry(&state)?;
        registry.workspace_root(&workspace_id)?.clone()
    };
    search::list_documents(&root, &workspace_id, limit.unwrap_or(2000).min(5000))
}

#[tauri::command]
pub fn authorize_document(
    path: String,
    app: AppHandle,
    state: Registry<'_>,
) -> AppResult<DocumentRef> {
    let path = canonical_existing(std::path::Path::new(&path))?;
    if !is_markdown(&path) {
        return Err(AppError::new(
            "NOT_AUTHORIZED",
            "只支持 .md 和 .markdown 文件",
        ));
    }

    let mut registry = lock_registry(&state)?;
    let document_ref = registry.authorize_document(&path);
    if document_ref.document_id.is_some() {
        registry.apply_asset_scope(&app)?;
    }
    Ok(document_ref)
}

#[tauri::command]
pub fn release_document(
    document_id: String,
    app: AppHandle,
    state: Registry<'_>,
    watch_state: State<'_, WatchState>,
) -> AppResult<()> {
    let path = {
        let mut registry = lock_registry(&state)?;
        let document = registry.release_document(&document_id)?;
        registry.apply_asset_scope(&app)?;
        document.path
    };
    watch_state.clear_if(|watched| watched == path)
}

#[tauri::command]
pub fn open_document(
    document_ref: DocumentRef,
    allow_large: Option<bool>,
    state: Registry<'_>,
) -> AppResult<DocumentPayload> {
    let (path, document_ref) = {
        let mut registry = lock_registry(&state)?;
        let path = registry.resolve_document(&document_ref)?;
        let reference = registry.document_ref_for_opened(&path);
        (path, reference)
    };

    let metadata = fs::metadata(&path)
        .map_err(|error| AppError::new("IO_ERROR", format!("无法读取文档元数据: {error}")))?;
    let byte_size = metadata.len();
    if byte_size > LARGE_FILE_CONFIRMATION_BYTES && !allow_large.unwrap_or(false) {
        return Err(AppError::file_too_large(byte_size));
    }

    let bytes = fs::read(&path)
        .map_err(|error| AppError::new("IO_ERROR", format!("读取文件失败: {error}")))?;
    let (content, encoding, warnings) = decode_markdown(bytes);
    Ok(DocumentPayload {
        document_ref,
        name: path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("Markdown 文档")
            .to_string(),
        content,
        encoding,
        byte_size,
        modified_at: modified_at(&path),
        warnings,
    })
}

#[tauri::command]
pub fn reveal_document(
    document_ref: DocumentRef,
    app: AppHandle,
    state: Registry<'_>,
) -> AppResult<()> {
    let path = {
        let registry = lock_registry(&state)?;
        registry.resolve_document(&document_ref)?
    };
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|error| AppError::new("IO_ERROR", format!("无法在文件管理器中显示文档: {error}")))
}

#[tauri::command]
pub fn watch_document(
    document_ref: DocumentRef,
    app: AppHandle,
    state: Registry<'_>,
    watch_state: State<'_, WatchState>,
) -> AppResult<WatchSession> {
    let path = {
        let registry = lock_registry(&state)?;
        registry.resolve_document(&document_ref)?
    };
    watch_state.start(&app, path, document_ref)
}

#[tauri::command]
pub fn unwatch_document(session_id: Option<String>, state: State<'_, WatchState>) -> AppResult<()> {
    state.stop(session_id.as_deref())
}

#[tauri::command]
pub fn cancel_search(request_id: String, state: State<'_, SearchState>) -> AppResult<()> {
    state.cancel(&request_id)
}

#[tauri::command]
pub async fn search_workspace(
    workspace_id: String,
    query: String,
    mode: Option<String>,
    limit: Option<usize>,
    request_id: String,
    state: Registry<'_>,
    search_state: State<'_, SearchState>,
) -> AppResult<SearchResponse> {
    let root: PathBuf = {
        let registry = lock_registry(&state)?;
        registry.workspace_root(&workspace_id)?.clone()
    };

    let query = query.trim().to_lowercase();
    let mode = mode.unwrap_or_else(|| "filename".into());
    let limit = limit.unwrap_or(100).min(500);
    let search_state = search_state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        search::run_search(
            &root,
            &workspace_id,
            &query,
            &mode,
            limit,
            &request_id,
            &search_state,
        )
    })
    .await
    .map_err(|error| AppError::internal(format!("搜索任务失败: {error}")))?
}
