use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use encoding_rs::GBK;

use crate::error::{AppError, AppResult};

/// mdread reads exactly two extensions. Everything else is rejected.
pub fn is_markdown(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|extension| extension.to_str()),
        Some(extension)
            if extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
    )
}

/// Entries that never appear in the tree or in search results.
pub fn is_ignored_name(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

pub fn canonical_existing(path: &Path) -> AppResult<PathBuf> {
    fs::canonicalize(path).map_err(|error| {
        let code = if error.kind() == std::io::ErrorKind::NotFound {
            "NOT_FOUND"
        } else {
            "IO_ERROR"
        };
        AppError::new(code, format!("无法访问路径: {error}"))
    })
}

/// Reject absolute paths and any `..` component before touching the filesystem.
pub fn safe_relative_path(relative_path: &str) -> AppResult<&Path> {
    let relative = Path::new(relative_path);
    if relative.as_os_str().is_empty() {
        return Ok(relative);
    }
    if relative.is_absolute()
        || relative.components().any(|component| {
            matches!(
                component,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err(AppError::new(
            "NOT_AUTHORIZED",
            "路径必须位于已授权工作区内",
        ));
    }
    Ok(relative)
}

/// Resolve a workspace-relative path and prove that the canonical result is
/// still inside the canonical workspace root (defeats symlink escapes).
pub fn resolve_workspace_path(root: &Path, relative_path: &str) -> AppResult<PathBuf> {
    let relative = safe_relative_path(relative_path)?;
    let resolved = canonical_existing(&root.join(relative))?;
    if !resolved.starts_with(root) {
        return Err(AppError::new("NOT_AUTHORIZED", "目标路径不属于当前工作区"));
    }
    Ok(resolved)
}

pub fn canonical_workspace_member(root: &Path, candidate: &Path) -> Option<PathBuf> {
    fs::canonicalize(candidate)
        .ok()
        .filter(|resolved| resolved.starts_with(root))
}

/// UTF-8 BOM → strict UTF-8 → GBK fallback, with a warning when the fallback
/// is used so the reader knows the text may not be byte-exact.
pub fn decode_markdown(bytes: Vec<u8>) -> (String, String, Vec<String>) {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return (
            String::from_utf8_lossy(&bytes[3..]).into_owned(),
            "utf-8".into(),
            Vec::new(),
        );
    }

    match String::from_utf8(bytes.clone()) {
        Ok(content) => (content, "utf-8".into(), Vec::new()),
        Err(_) => {
            let (content, _, had_errors) = GBK.decode(&bytes);
            let warnings = if had_errors {
                vec!["文件不是有效 UTF-8，GBK 解码中包含无法识别的字符".into()]
            } else {
                vec!["文件已按 GBK/GB18030 兼容模式读取".into()]
            };
            (content.into_owned(), "gbk".into(), warnings)
        }
    }
}

pub fn modified_at(path: &Path) -> u64 {
    path.metadata()
        .ok()
        .and_then(|metadata| metadata.modified().ok())
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or_default()
}

/// Turn process arguments into canonical Markdown file paths.
pub fn collect_markdown_launch_paths(
    arguments: impl IntoIterator<Item = String>,
    current_directory: &Path,
) -> Vec<String> {
    arguments
        .into_iter()
        .filter(|argument| !argument.starts_with('-'))
        .filter_map(|argument| {
            let candidate = PathBuf::from(argument);
            let candidate = if candidate.is_absolute() {
                candidate
            } else {
                current_directory.join(candidate)
            };
            let path = fs::canonicalize(candidate).ok()?;
            (path.is_file() && is_markdown(&path)).then(|| path.to_string_lossy().to_string())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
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
        root
    }

    #[test]
    fn rejects_parent_and_absolute_paths() {
        assert!(safe_relative_path("../secret.md").is_err());
        assert!(safe_relative_path("/secret.md").is_err());
        assert!(safe_relative_path("docs/readme.md").is_ok());
        assert!(safe_relative_path("").is_ok());
    }

    #[test]
    fn accepts_markdown_extensions_only() {
        assert!(is_markdown(Path::new("guide.md")));
        assert!(is_markdown(Path::new("guide.MARKDOWN")));
        assert!(!is_markdown(Path::new("guide.txt")));
        assert!(!is_markdown(Path::new("guide.mdx")));
    }

    #[test]
    fn ignores_hidden_and_dependency_directories() {
        assert!(is_ignored_name(".git"));
        assert!(is_ignored_name("node_modules"));
        assert!(!is_ignored_name("docs"));
    }

    #[test]
    fn decodes_utf8_bom() {
        let (content, encoding, warnings) =
            decode_markdown(vec![0xEF, 0xBB, 0xBF, b'#', b' ', b'A']);
        assert_eq!(content, "# A");
        assert_eq!(encoding, "utf-8");
        assert!(warnings.is_empty());
    }

    #[test]
    fn falls_back_to_gbk_with_warning() {
        // "中文" in GBK.
        let (content, encoding, warnings) = decode_markdown(vec![0xD6, 0xD0, 0xCE, 0xC4]);
        assert_eq!(content, "中文");
        assert_eq!(encoding, "gbk");
        assert_eq!(warnings.len(), 1);
    }

    #[test]
    fn rejects_workspace_members_resolving_outside_root() {
        let root = temp_dir("workspace-member");
        let workspace = root.join("workspace");
        let outside = root.join("outside.md");
        let inside = workspace.join("inside.md");
        fs::create_dir_all(&workspace).expect("create workspace");
        fs::write(&inside, "# Inside").expect("write workspace document");
        fs::write(&outside, "# Outside").expect("write outside document");

        let canonical_workspace = fs::canonicalize(&workspace).expect("canonical workspace");
        assert!(canonical_workspace_member(&canonical_workspace, &inside).is_some());
        assert!(canonical_workspace_member(&canonical_workspace, &outside).is_none());

        fs::remove_dir_all(root).expect("remove temporary workspace");
    }

    #[test]
    fn collects_only_existing_markdown_launch_paths() {
        let root = temp_dir("launch-paths");
        let markdown = root.join("guide.md");
        let non_markdown = root.join("notes.txt");
        fs::write(&markdown, "# Guide").expect("write Markdown fixture");
        fs::write(&non_markdown, "not Markdown").expect("write text fixture");

        let paths = collect_markdown_launch_paths(
            vec![
                "--debug".to_string(),
                "guide.md".to_string(),
                "notes.txt".to_string(),
                "missing.md".to_string(),
            ],
            &root,
        );

        assert_eq!(
            paths,
            vec![fs::canonicalize(&markdown)
                .unwrap()
                .to_string_lossy()
                .to_string()]
        );
        fs::remove_dir_all(root).expect("remove temporary launch directory");
    }
}
