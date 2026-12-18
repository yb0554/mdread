use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::model::DocumentRef;
use crate::paths::{canonical_existing, is_markdown, resolve_workspace_path};

/// A standalone (non-workspace) document the user explicitly opened.
#[derive(Debug, Clone)]
pub struct AuthorizedDocument {
    pub path: PathBuf,
    /// Parent directory, needed so relative images next to a standalone
    /// document can be served through the asset protocol.
    pub scope_root: Option<PathBuf>,
}

/// The single source of truth for "what may be read".
///
/// The frontend never sends absolute paths to read/list/search/watch; it sends
/// a workspace id plus a relative path, or a document id created here.
#[derive(Default)]
pub struct WorkspaceRegistry {
    next_id: u64,
    workspaces: HashMap<String, PathBuf>,
    documents: HashMap<String, AuthorizedDocument>,
    applied_asset_scopes: Vec<PathBuf>,
}

impl WorkspaceRegistry {
    /// Register a canonical directory. Returns the id and whether it is new.
    pub fn register_workspace(&mut self, root: PathBuf) -> (String, bool) {
        if let Some(id) = self
            .workspaces
            .iter()
            .find_map(|(id, value)| (value == &root).then(|| id.clone()))
        {
            return (id, false);
        }
        self.next_id += 1;
        let id = format!("ws-{}", self.next_id);
        self.workspaces.insert(id.clone(), root);
        (id, true)
    }

    pub fn workspace_root(&self, workspace_id: &str) -> AppResult<&PathBuf> {
        self.workspaces
            .get(workspace_id)
            .ok_or_else(|| AppError::new("NOT_AUTHORIZED", "工作区未授权或已移除"))
    }

    /// Remove a workspace. Standalone documents that live inside it are
    /// revoked unless another remaining workspace still covers them.
    pub fn remove_workspace(&mut self, workspace_id: &str) -> AppResult<PathBuf> {
        let root = self
            .workspaces
            .remove(workspace_id)
            .ok_or_else(|| AppError::new("NOT_FOUND", "工作区不存在"))?;
        let remaining: Vec<PathBuf> = self.workspaces.values().cloned().collect();
        self.documents.retain(|_, document| {
            !document.path.starts_with(&root)
                || remaining
                    .iter()
                    .any(|remaining_root| document.path.starts_with(remaining_root))
        });
        Ok(root)
    }

    pub fn is_workspace_document(&self, path: &Path) -> bool {
        self.workspaces.values().any(|root| path.starts_with(root))
    }

    fn document_id_for(&mut self, path: &Path, scope_root: Option<PathBuf>) -> String {
        if let Some((id, document)) = self
            .documents
            .iter_mut()
            .find(|(_, document)| document.path.as_path() == path)
        {
            if document.scope_root.is_none() && scope_root.is_some() {
                document.scope_root = scope_root;
            }
            return id.clone();
        }
        self.next_id += 1;
        let id = format!("doc-{}", self.next_id);
        self.documents.insert(
            id.clone(),
            AuthorizedDocument {
                path: path.to_path_buf(),
                scope_root,
            },
        );
        id
    }

    /// Build the reference the frontend uses for an already resolved path.
    pub fn document_ref_for(&self, path: &Path, document_id: Option<String>) -> DocumentRef {
        let workspace = self
            .workspaces
            .iter()
            .filter(|(_, root)| path.starts_with(root))
            .max_by_key(|(_, root)| root.components().count());

        if let Some((workspace_id, root)) = workspace {
            let relative_path = path
                .strip_prefix(root)
                .ok()
                .and_then(|value| value.to_str())
                .unwrap_or_default()
                .replace('\\', "/");
            DocumentRef {
                workspace_id: Some(workspace_id.clone()),
                document_id,
                relative_path: Some(relative_path),
            }
        } else {
            DocumentRef {
                workspace_id: None,
                document_id,
                relative_path: None,
            }
        }
    }

    /// Authorize a single file chosen by the user (drag & drop, recent file,
    /// OS file association). Files already inside a workspace need no extra
    /// authorization.
    pub fn authorize_document(&mut self, path: &Path) -> DocumentRef {
        if self.is_workspace_document(path) {
            return self.document_ref_for(path, None);
        }
        let scope_root = path.parent().map(Path::to_path_buf);
        let document_id = self.document_id_for(path, scope_root);
        self.document_ref_for(path, Some(document_id))
    }

    /// Ensure a document opened by reference keeps a stable id when it is not
    /// covered by a workspace.
    pub fn document_ref_for_opened(&mut self, path: &Path) -> DocumentRef {
        let document_id =
            (!self.is_workspace_document(path)).then(|| self.document_id_for(path, None));
        self.document_ref_for(path, document_id)
    }

    pub fn release_document(&mut self, document_id: &str) -> AppResult<AuthorizedDocument> {
        self.documents
            .remove(document_id)
            .ok_or_else(|| AppError::new("NOT_FOUND", "文档授权不存在或已释放"))
    }

    /// Resolve a frontend reference to a canonical Markdown file.
    pub fn resolve_document(&self, document_ref: &DocumentRef) -> AppResult<PathBuf> {
        if let Some(document_id) = &document_ref.document_id {
            if let Some(document) = self.documents.get(document_id) {
                let path = canonical_existing(&document.path)?;
                return Self::ensure_markdown(path);
            }
        }

        let workspace_id = document_ref
            .workspace_id
            .as_ref()
            .ok_or_else(|| AppError::new("NOT_AUTHORIZED", "文档未授权"))?;
        let relative_path = document_ref
            .relative_path
            .as_ref()
            .ok_or_else(|| AppError::new("NOT_AUTHORIZED", "缺少工作区内相对路径"))?;
        let root = self.workspace_root(workspace_id)?;
        let path = resolve_workspace_path(root, relative_path)?;
        Self::ensure_markdown(path)
    }

    fn ensure_markdown(path: PathBuf) -> AppResult<PathBuf> {
        if is_markdown(&path) {
            Ok(path)
        } else {
            Err(AppError::new(
                "NOT_AUTHORIZED",
                "只支持 .md 和 .markdown 文件",
            ))
        }
    }

    fn desired_asset_scope_roots(&self) -> Vec<PathBuf> {
        self.workspaces
            .values()
            .cloned()
            .chain(
                self.documents
                    .values()
                    .filter_map(|document| document.scope_root.clone()),
            )
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }

    /// Re-apply the asset protocol scope so local images can be displayed for
    /// exactly the authorized roots and nothing else.
    pub fn apply_asset_scope(&mut self, app: &AppHandle) -> AppResult<()> {
        let previous = std::mem::take(&mut self.applied_asset_scopes);
        for root in &previous {
            let _ = app.asset_protocol_scope().forbid_directory(root, true);
        }

        let desired = self.desired_asset_scope_roots();
        for root in &desired {
            if let Err(error) = app.asset_protocol_scope().allow_directory(root, true) {
                for previous_root in &previous {
                    let _ = app
                        .asset_protocol_scope()
                        .allow_directory(previous_root, true);
                }
                self.applied_asset_scopes = previous;
                return Err(AppError::new(
                    "IO_ERROR",
                    format!("无法授权文档资源: {error}"),
                ));
            }
        }
        self.applied_asset_scopes = desired;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn releases_standalone_document_authorization() {
        let root = PathBuf::from("C:/mdread-fixture");
        let document = root.join("guide.md");
        let mut registry = WorkspaceRegistry::default();
        let reference = registry.authorize_document(&document);
        let id = reference.document_id.expect("standalone document id");

        let released = registry.release_document(&id).expect("release document");
        assert_eq!(released.path, document);
        assert_eq!(released.scope_root, Some(root));
        assert!(registry.release_document(&id).is_err());
    }

    #[test]
    fn workspace_documents_do_not_create_standalone_authorizations() {
        let root = PathBuf::from("C:/mdread-fixture/workspace");
        let document = root.join("guide.md");
        let mut registry = WorkspaceRegistry::default();
        registry.register_workspace(root);

        let reference = registry.authorize_document(&document);
        assert!(reference.workspace_id.is_some());
        assert_eq!(reference.relative_path.as_deref(), Some("guide.md"));
        assert!(reference.document_id.is_none());
    }

    #[test]
    fn removing_a_workspace_keeps_nested_scopes_and_other_authorizations() {
        let parent = PathBuf::from("C:/mdread-fixture/parent");
        let nested = parent.join("nested");
        let outside = PathBuf::from("C:/mdread-fixture/outside/guide.md");
        let mut registry = WorkspaceRegistry::default();
        let (parent_id, _) = registry.register_workspace(parent);
        registry.register_workspace(nested.clone());
        let outside_id = registry
            .authorize_document(&outside)
            .document_id
            .expect("standalone document id");

        registry
            .remove_workspace(&parent_id)
            .expect("remove parent");

        // Unrelated standalone documents stay authorized.
        assert!(registry.documents.contains_key(&outside_id));
        // The nested workspace keeps its own asset scope, and so does the
        // standalone document's directory.
        let roots = registry.desired_asset_scope_roots();
        assert!(roots.contains(&nested));
        assert!(roots.contains(&outside.parent().expect("parent directory").to_path_buf()));
        assert!(!roots.iter().any(|root| root.ends_with("parent")));
    }

    #[test]
    fn resolve_document_rejects_unknown_workspace_and_bad_extension() {
        let registry = WorkspaceRegistry::default();
        let missing = DocumentRef {
            workspace_id: Some("ws-404".into()),
            document_id: None,
            relative_path: Some("guide.md".into()),
        };
        assert!(registry.resolve_document(&missing).is_err());

        let unauthorized = DocumentRef {
            workspace_id: None,
            document_id: None,
            relative_path: Some("guide.md".into()),
        };
        assert!(registry.resolve_document(&unauthorized).is_err());
    }
}
