use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};

use crate::error::{AppError, AppResult};
use crate::model::{DocumentRef, SearchResponse, SearchResult, WorkspaceDocument};
use crate::paths::{canonical_workspace_member, decode_markdown, is_ignored_name, is_markdown};

const SEARCH_FILE_LIMIT_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Clone, Default)]
pub struct SearchState {
    cancelled_requests: Arc<Mutex<HashSet<String>>>,
}

impl SearchState {
    pub fn cancel(&self, request_id: &str) -> AppResult<()> {
        self.cancelled_requests
            .lock()
            .map_err(|_| AppError::internal("搜索状态不可用"))?
            .insert(request_id.to_string());
        Ok(())
    }

    fn is_cancelled(&self, request_id: &str) -> bool {
        self.cancelled_requests
            .lock()
            .map(|requests| requests.contains(request_id))
            .unwrap_or(true)
    }

    /// Remove the marker; returns true when the request was cancelled before
    /// it started scanning.
    fn take_cancelled(&self, request_id: &str) -> AppResult<bool> {
        Ok(self
            .cancelled_requests
            .lock()
            .map_err(|_| AppError::internal("搜索状态不可用"))?
            .remove(request_id))
    }
}

#[derive(Clone, Copy)]
struct LowercaseSpan {
    lower_start: usize,
    lower_end: usize,
    original_start: usize,
    original_end: usize,
}

/// Case-insensitive match that maps lowercase byte offsets back to the
/// original string, so Unicode content stays on char boundaries.
pub fn find_case_insensitive_span(content: &str, lowered_query: &str) -> Option<(usize, usize)> {
    if lowered_query.is_empty() {
        return None;
    }

    let mut lowered = String::with_capacity(content.len());
    let mut spans = Vec::new();
    for (original_start, character) in content.char_indices() {
        let original_end = original_start + character.len_utf8();
        let lower_start = lowered.len();
        lowered.extend(character.to_lowercase());
        let lower_end = lowered.len();
        spans.push(LowercaseSpan {
            lower_start,
            lower_end,
            original_start,
            original_end,
        });
    }

    let match_start = lowered.find(lowered_query)?;
    let match_end = match_start + lowered_query.len();
    let mut matches = spans
        .iter()
        .filter(|span| span.lower_start < match_end && span.lower_end > match_start);
    let first = matches.next()?;
    let last = matches.next_back().unwrap_or(first);
    Some((first.original_start, last.original_end))
}

pub fn snippet_around(content: &str, match_start: usize, match_end: usize) -> String {
    let start = content[..match_start]
        .char_indices()
        .rev()
        .nth(40)
        .map(|(index, _)| index)
        .unwrap_or(0);
    let end = content[match_end..]
        .char_indices()
        .nth(140)
        .map(|(index, _)| match_end + index)
        .unwrap_or(content.len());
    content[start..end].replace('\n', " ")
}

struct SearchContext<'a> {
    root: &'a Path,
    query: &'a str,
    mode: &'a str,
    limit: usize,
    workspace_id: &'a str,
    request_id: &'a str,
    state: &'a SearchState,
}

impl SearchContext<'_> {
    fn done(&self, results: &[SearchResult]) -> bool {
        results.len() >= self.limit || self.state.is_cancelled(self.request_id)
    }
}

fn relative_to(root: &Path, path: &Path) -> AppResult<String> {
    Ok(path
        .strip_prefix(root)
        .map_err(|_| AppError::new("NOT_AUTHORIZED", "搜索条目超出工作区范围"))?
        .to_string_lossy()
        .replace('\\', "/"))
}

/// Walk a directory, skipping hidden entries, `node_modules` and symlinks
/// that leave the workspace. Returns true when the scan was cancelled.
fn search_directory(
    context: &SearchContext<'_>,
    directory: &Path,
    results: &mut Vec<SearchResult>,
) -> AppResult<bool> {
    if context.done(results) {
        return Ok(context.state.is_cancelled(context.request_id));
    }
    for entry in fs::read_dir(directory)
        .map_err(|error| AppError::new("IO_ERROR", format!("无法搜索目录: {error}")))?
    {
        if context.done(results) {
            return Ok(context.state.is_cancelled(context.request_id));
        }
        let entry = entry
            .map_err(|error| AppError::new("IO_ERROR", format!("读取搜索条目失败: {error}")))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if is_ignored_name(&name) {
            continue;
        }
        let file_type = entry
            .file_type()
            .map_err(|error| AppError::new("IO_ERROR", format!("无法读取搜索条目类型: {error}")))?;
        if file_type.is_symlink() {
            continue;
        }
        let path = match canonical_workspace_member(context.root, &entry.path()) {
            Some(path) => path,
            None => continue,
        };
        if file_type.is_dir() {
            if search_directory(context, &path, results)? {
                return Ok(true);
            }
            continue;
        }
        if !file_type.is_file() || !is_markdown(&path) {
            continue;
        }

        let relative_path = relative_to(context.root, &path)?;
        let name_matches = name.to_lowercase().contains(context.query);
        let mut snippet = None;
        let content_matches = if context.mode == "content"
            && fs::metadata(&path)
                .map(|metadata| metadata.len())
                .unwrap_or(0)
                <= SEARCH_FILE_LIMIT_BYTES
        {
            if context.state.is_cancelled(context.request_id) {
                return Ok(true);
            }
            let bytes = fs::read(&path).unwrap_or_default();
            if context.state.is_cancelled(context.request_id) {
                return Ok(true);
            }
            let (content, _, _) = decode_markdown(bytes);
            match find_case_insensitive_span(&content, context.query) {
                Some((match_start, match_end)) => {
                    snippet = Some(snippet_around(&content, match_start, match_end));
                    true
                }
                None => false,
            }
        } else {
            false
        };

        if name_matches || content_matches {
            results.push(SearchResult {
                document_ref: DocumentRef {
                    workspace_id: Some(context.workspace_id.to_string()),
                    document_id: None,
                    relative_path: Some(relative_path.clone()),
                },
                name,
                relative_path,
                match_kind: if name_matches { "filename" } else { "content" }.into(),
                snippet,
            });
        }
    }
    Ok(false)
}

pub fn run_search(
    root: &Path,
    workspace_id: &str,
    query: &str,
    mode: &str,
    limit: usize,
    request_id: &str,
    state: &SearchState,
) -> AppResult<SearchResponse> {
    if state.take_cancelled(request_id)? {
        return Ok(SearchResponse {
            results: Vec::new(),
            cancelled: true,
        });
    }
    if query.is_empty() {
        return Ok(SearchResponse {
            results: Vec::new(),
            cancelled: false,
        });
    }

    let mut results = Vec::new();
    let context = SearchContext {
        root,
        query,
        mode,
        limit,
        workspace_id,
        request_id,
        state,
    };
    let cancelled = search_directory(&context, root, &mut results)?;
    let cancelled = cancelled || state.take_cancelled(request_id)?;
    Ok(SearchResponse { results, cancelled })
}

/// Flat list of every Markdown file in a workspace (capped), used by the
/// command palette for instant fuzzy quick open. Content is never read.
pub fn list_documents(
    root: &Path,
    workspace_id: &str,
    limit: usize,
) -> AppResult<Vec<WorkspaceDocument>> {
    let mut documents = Vec::new();
    collect_documents(root, root, workspace_id, limit, &mut documents)?;
    documents.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(documents)
}

fn collect_documents(
    root: &Path,
    directory: &Path,
    workspace_id: &str,
    limit: usize,
    documents: &mut Vec<WorkspaceDocument>,
) -> AppResult<()> {
    if documents.len() >= limit {
        return Ok(());
    }
    for entry in fs::read_dir(directory)
        .map_err(|error| AppError::new("IO_ERROR", format!("无法读取目录: {error}")))?
    {
        if documents.len() >= limit {
            return Ok(());
        }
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
        if file_type.is_dir() {
            collect_documents(root, &path, workspace_id, limit, documents)?;
            continue;
        }
        if !file_type.is_file() || !is_markdown(&path) {
            continue;
        }
        let relative_path = relative_to(root, &path)?;
        documents.push(WorkspaceDocument {
            document_ref: DocumentRef {
                workspace_id: Some(workspace_id.to_string()),
                document_id: None,
                relative_path: Some(relative_path.clone()),
            },
            name,
            relative_path,
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "mdread-{label}-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time before Unix epoch")
                .as_nanos()
        ));
        fs::create_dir_all(&root).expect("create temporary directory");
        // macOS temporary directories are symlinked; the registry only ever
        // works with canonical roots.
        fs::canonicalize(&root).expect("canonical temporary directory")
    }

    #[test]
    fn finds_unicode_content_without_using_lowercase_byte_offsets() {
        let content = "İstanbul — café";
        let (start, end) = find_case_insensitive_span(content, "i").expect("find Unicode match");
        assert_eq!(&content[start..end], "İ");

        let (start, end) = find_case_insensitive_span(content, "é").expect("find accented match");
        assert_eq!(&content[start..end], "é");
        assert_eq!(snippet_around(content, start, end), content);
    }

    #[test]
    fn cancelled_search_returns_before_scanning_files() {
        let root = temp_dir("cancel-search");
        fs::write(root.join("guide.md"), "# Guide").expect("write search fixture");
        let state = SearchState::default();
        state.cancel("request-1").expect("cancel request");

        let response = run_search(
            &root,
            "workspace",
            "guide",
            "filename",
            100,
            "request-1",
            &state,
        )
        .expect("search fixture");

        assert!(response.cancelled);
        assert!(response.results.is_empty());
        fs::remove_dir_all(root).expect("remove search fixture");
    }

    #[test]
    fn searches_names_and_contents_with_snippets() {
        let root = temp_dir("search-modes");
        fs::write(root.join("guide.md"), "# Guide\n\nmdread keeps files local")
            .expect("write guide");
        fs::write(root.join("notes.md"), "# Notes\n\nnothing here").expect("write notes");
        fs::write(root.join("skip.txt"), "mdread").expect("write text file");

        let state = SearchState::default();
        let by_name =
            run_search(&root, "ws", "guide", "filename", 10, "r1", &state).expect("name search");
        assert_eq!(by_name.results.len(), 1);
        assert_eq!(by_name.results[0].match_kind, "filename");

        let by_content = run_search(&root, "ws", "keeps files", "content", 10, "r2", &state)
            .expect("content search");
        assert_eq!(by_content.results.len(), 1);
        assert_eq!(by_content.results[0].match_kind, "content");
        assert!(by_content.results[0]
            .snippet
            .as_deref()
            .unwrap_or_default()
            .contains("keeps files"));

        fs::remove_dir_all(root).expect("remove search fixture");
    }

    #[test]
    fn lists_only_markdown_documents() {
        let root = temp_dir("list-documents");
        fs::create_dir_all(root.join("docs")).expect("create docs");
        fs::write(root.join("docs/guide.md"), "# Guide").expect("write guide");
        fs::write(root.join("notes.markdown"), "# Notes").expect("write notes");
        fs::write(root.join("skip.txt"), "text").expect("write text");

        let documents = list_documents(&root, "ws", 100).expect("list documents");
        let paths: Vec<&str> = documents
            .iter()
            .map(|document| document.relative_path.as_str())
            .collect();
        assert_eq!(paths, vec!["docs/guide.md", "notes.markdown"]);

        fs::remove_dir_all(root).expect("remove list fixture");
    }
}
