use std::io::{IsTerminal, Read};
use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};
use crate::model::StdinDocument;
use crate::paths::{decode_markdown, is_markdown};

pub const MAX_STDIN_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliCommand {
    Run {
        positional: Vec<String>,
        stdin: bool,
        watch: bool,
    },
    Help,
    Version,
    QuickLookPreview {
        args: Vec<String>,
    },
    InstallQuickLook,
    UninstallQuickLook,
    QuickLookStatus,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LaunchTargets {
    pub files: Vec<String>,
    pub directories: Vec<String>,
    pub pending: Vec<String>,
}

/// Parse arguments after the program name. Unknown `-flags` are ignored so
/// launchers (macOS `-psn_*`, webview flags) cannot break normal startup.
pub fn parse_args(args: &[String]) -> CliCommand {
    let mut positional = Vec::new();
    let mut watch = false;
    let mut explicit_stdin = false;
    let mut after_separator = false;

    let mut index = 0;
    while index < args.len() {
        let argument = &args[index];
        index += 1;

        if after_separator {
            positional.push(argument.clone());
            continue;
        }
        if argument == "--" {
            after_separator = true;
            continue;
        }
        match argument.as_str() {
            "-h" | "--help" => return CliCommand::Help,
            "-V" | "--version" => return CliCommand::Version,
            "-w" | "--watch" => {
                watch = true;
            }
            "-" | "--stdin" => {
                explicit_stdin = true;
            }
            "--install-quicklook" => return CliCommand::InstallQuickLook,
            "--uninstall-quicklook" => return CliCommand::UninstallQuickLook,
            "--quicklook-status" => return CliCommand::QuickLookStatus,
            "--quicklook-preview" => {
                return CliCommand::QuickLookPreview {
                    args: args[index..].to_vec(),
                };
            }
            other if other.starts_with('-') => {
                // Ignore OS/launcher flags (including macOS `-psn_*`).
            }
            other => positional.push(other.to_string()),
        }
    }

    CliCommand::Run {
        positional,
        stdin: explicit_stdin,
        watch,
    }
}

/// Classify positional arguments into Markdown files, folders (workspaces)
/// and — in `--watch` mode — Markdown files that do not exist yet.
pub fn collect_launch_targets(positional: &[String], cwd: &Path, watch: bool) -> LaunchTargets {
    let mut targets = LaunchTargets::default();

    for argument in positional {
        let raw = PathBuf::from(argument);
        let candidate = if raw.is_absolute() {
            raw
        } else {
            cwd.join(&raw)
        };

        match std::fs::canonicalize(&candidate) {
            Ok(canonical) if canonical.is_file() => {
                if is_markdown(&canonical) {
                    push_unique(&mut targets.files, canonical.to_string_lossy().to_string());
                }
            }
            Ok(canonical) if canonical.is_dir() => {
                push_unique(
                    &mut targets.directories,
                    canonical.to_string_lossy().to_string(),
                );
            }
            Ok(_) => {}
            Err(_) => {
                if watch && is_markdown(&candidate) && !looks_like_flag(argument) {
                    let absolute = std::path::absolute(&candidate).unwrap_or(candidate);
                    push_unique(&mut targets.pending, absolute.to_string_lossy().to_string());
                }
            }
        }
    }

    targets
}

fn looks_like_flag(argument: &str) -> bool {
    argument.starts_with('-')
}

fn push_unique(list: &mut Vec<String>, value: String) {
    if !list.iter().any(|existing| existing == &value) {
        list.push(value);
    }
}

/// Extract the file path from the arguments Quick Look passes to a generator
/// (`-p <file>` / `-t -s <size> <file>`). Only existing files are considered.
pub fn quicklook_input_path(args: &[String]) -> Option<PathBuf> {
    let mut index = 0;
    while index < args.len() {
        let argument = &args[index];
        index += 1;
        if argument == "-s" || argument == "-o" {
            index += 1;
            continue;
        }
        if argument.starts_with('-') {
            continue;
        }
        if let Ok(path) = std::fs::canonicalize(PathBuf::from(argument)) {
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

pub fn stdin_is_terminal() -> bool {
    std::io::stdin().is_terminal()
}

/// Read a Markdown document from standard input without touching disk.
pub fn read_stdin_document() -> AppResult<Option<StdinDocument>> {
    let mut buffer = Vec::new();
    std::io::stdin()
        .lock()
        .take(MAX_STDIN_BYTES + 1)
        .read_to_end(&mut buffer)
        .map_err(|error| AppError::new("IO_ERROR", format!("无法读取标准输入: {error}")))?;
    if buffer.len() as u64 > MAX_STDIN_BYTES {
        return Err(AppError::new(
            "FILE_TOO_LARGE",
            "标准输入内容超过 200 MiB 上限",
        ));
    }
    if buffer.is_empty() {
        return Ok(None);
    }
    document_from_bytes("stdin.md", buffer).map(Some)
}

pub fn document_from_bytes(name: &str, bytes: Vec<u8>) -> AppResult<StdinDocument> {
    if bytes.len() as u64 > MAX_STDIN_BYTES {
        return Err(AppError::new("FILE_TOO_LARGE", "内容超过 200 MiB 上限"));
    }
    let byte_size = bytes.len() as u64;
    let (content, encoding, warnings) = decode_markdown(bytes);
    Ok(StdinDocument {
        name: name.into(),
        content,
        encoding,
        byte_size,
        warnings,
    })
}

pub fn document_from_text(name: &str, text: String) -> AppResult<StdinDocument> {
    if text.trim().is_empty() {
        return Err(AppError::new("EMPTY_DOCUMENT", "剪贴板中没有可阅读的文本"));
    }
    if text.len() as u64 > MAX_STDIN_BYTES {
        return Err(AppError::new(
            "FILE_TOO_LARGE",
            "剪贴板文本超过 200 MiB 上限",
        ));
    }
    let byte_size = text.len() as u64;
    let (content, encoding, warnings) = decode_markdown(text.into_bytes());
    Ok(StdinDocument {
        name: name.into(),
        content,
        encoding,
        byte_size,
        warnings,
    })
}

/// Usage text for `mdread --help`.
pub fn help_text() -> String {
    format!(
        "mdread {version} — 轻量、本地优先、只读的 Markdown 阅读器\n\
         \n\
         用法:\n\
           mdread [选项] [文件.md | 文件夹 ...]\n\
           <命令> | mdread -                 从标准输入读取 Markdown\n\
         \n\
         选项:\n\
           -w, --watch              监听文件变化；文件尚不存在时等待它出现\n\
           --stdin, -               从标准输入读取 Markdown（内容不会写入磁盘）\n\
           --install-quicklook      安装 macOS Quick Look 空格预览（仅 macOS）\n\
           --uninstall-quicklook    移除 Quick Look 预览\n\
           --quicklook-status       查看 Quick Look 预览是否已安装\n\
           -h, --help               显示帮助\n\
           -V, --version            显示版本号\n",
        version = env!("CARGO_PKG_VERSION")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn strings(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    fn temp_dir(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "mdread-cli-{label}-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time before Unix epoch")
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).expect("create temporary directory");
        root
    }

    #[test]
    fn parses_watch_stdin_and_positionals() {
        let command = parse_args(&strings(&[
            "--watch",
            "-",
            "guide.md",
            "--unknown-flag",
            "-psn_0_12345",
        ]));
        assert_eq!(
            command,
            CliCommand::Run {
                positional: vec!["guide.md".into()],
                stdin: true,
                watch: true,
            }
        );
    }

    #[test]
    fn parses_meta_commands() {
        assert_eq!(parse_args(&strings(&["--help"])), CliCommand::Help);
        assert_eq!(parse_args(&strings(&["-V"])), CliCommand::Version);
        assert_eq!(
            parse_args(&strings(&["--quicklook-preview", "-p", "/tmp/a.md"])),
            CliCommand::QuickLookPreview {
                args: vec!["-p".into(), "/tmp/a.md".into()]
            }
        );
    }

    #[test]
    fn collects_files_directories_and_pending_watch_targets() {
        let root = temp_dir("targets");
        let doc = root.join("guide.md");
        let notes = root.join("notes.txt");
        let docs = root.join("docs");
        std::fs::write(&doc, "# Guide").unwrap();
        std::fs::write(&notes, "not markdown").unwrap();
        std::fs::create_dir_all(&docs).unwrap();

        let targets = collect_launch_targets(
            &strings(&["guide.md", "notes.txt", "docs", "future.md", "ignored.txt"]),
            &root,
            true,
        );
        assert_eq!(
            targets.files,
            vec![std::fs::canonicalize(&doc)
                .unwrap()
                .to_string_lossy()
                .to_string()]
        );
        assert_eq!(
            targets.directories,
            vec![std::fs::canonicalize(&docs)
                .unwrap()
                .to_string_lossy()
                .to_string()]
        );
        assert_eq!(
            targets.pending,
            vec![std::path::absolute(root.join("future.md"))
                .unwrap()
                .to_string_lossy()
                .to_string()]
        );

        let without_watch = collect_launch_targets(&strings(&["future.md"]), &root, false);
        assert!(without_watch.pending.is_empty());

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finds_quicklook_input_file() {
        let root = temp_dir("quicklook");
        let doc = root.join("guide.md");
        std::fs::write(&doc, "# Guide").unwrap();
        let path = doc.to_string_lossy().to_string();

        assert_eq!(
            quicklook_input_path(&strings(&["-p", &path])),
            Some(std::fs::canonicalize(&doc).unwrap())
        );
        assert_eq!(
            quicklook_input_path(&strings(&["-t", "-s", "800", &path])),
            Some(std::fs::canonicalize(&doc).unwrap())
        );
        assert!(quicklook_input_path(&strings(&["-p", "/missing/file.md"])).is_none());

        std::fs::remove_dir_all(root).unwrap();
    }
}
