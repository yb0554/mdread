use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDescriptor {
    pub id: String,
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub relative_path: String,
    pub is_dir: bool,
    pub extension: Option<String>,
}

/// The only shape the frontend can use to address a file. Absolute paths are
/// never accepted by read, list, search or watch commands.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRef {
    pub workspace_id: Option<String>,
    pub document_id: Option<String>,
    pub relative_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentPayload {
    pub document_ref: DocumentRef,
    pub name: String,
    pub content: String,
    pub encoding: String,
    pub byte_size: u64,
    pub modified_at: u64,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchSession {
    pub id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChangedEvent {
    pub session_id: String,
    pub document_ref: DocumentRef,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub document_ref: DocumentRef,
    pub name: String,
    pub relative_path: String,
    pub match_kind: String,
    pub snippet: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub results: Vec<SearchResult>,
    pub cancelled: bool,
}

/// Flat document listing used by the command palette for instant quick open.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDocument {
    pub document_ref: DocumentRef,
    pub name: String,
    pub relative_path: String,
}

/// A document that exists only in memory (stdin, clipboard or a benchmark).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StdinDocument {
    pub name: String,
    pub content: String,
    pub encoding: String,
    pub byte_size: u64,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchPayload {
    pub files: Vec<String>,
    pub directories: Vec<String>,
    pub pending: Vec<String>,
    pub stdin: Option<StdinDocument>,
    pub watch: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardReadEvent {
    pub document: Option<StdinDocument>,
    pub error: Option<crate::error::AppError>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    pub shortcut: String,
    pub enabled: bool,
    pub registered: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickLookStatus {
    pub supported: bool,
    pub installed: bool,
    pub path: Option<String>,
    pub message: String,
}
