use std::path::Path;

use crate::error::{AppError, AppResult};

/// Render a file for the diagnostic `--quicklook-preview` command.
///
/// The shipping Quick Look preview runs in the embedded App Extension and
/// calls the same core library directly, so both paths share identical
/// decoding, sanitization, and local-image rules.
pub fn preview_html(path: &Path) -> AppResult<String> {
    mdread_quicklook_core::preview_html(path).map_err(|message| AppError::new("IO_ERROR", message))
}

#[cfg(target_os = "macos")]
mod macos {
    use std::path::{Path, PathBuf};
    use std::process::{Command, Output};

    use crate::error::{AppError, AppResult};
    use crate::model::QuickLookStatus;

    const PLUGIN_ID: &str = "com.mdread.reader.quicklook";
    const EXTENSION_POINT: &str = "com.apple.quicklook.preview";
    const EXTENSION_NAME: &str = "mdread-quicklook.appex";
    const EXTENSION_BINARY: &str = "mdread-quicklook";
    const LEGACY_GENERATOR: &str = "mdread.qlgenerator";

    fn app_bundle_path() -> AppResult<PathBuf> {
        let executable = std::env::current_exe()
            .map_err(|error| AppError::new("IO_ERROR", format!("无法确定应用位置: {error}")))?;
        let contents = executable
            .parent()
            .and_then(Path::parent)
            .ok_or_else(|| AppError::new("NOT_FOUND", "无法确定 mdread 应用包位置"))?;
        let bundle = contents
            .parent()
            .filter(|path| path.extension().is_some_and(|extension| extension == "app"))
            .ok_or_else(|| {
                AppError::new("NOT_FOUND", "Quick Look 扩展只能从打包后的 mdread.app 安装")
            })?;
        Ok(bundle.to_path_buf())
    }

    fn extension_path_for(bundle: &Path) -> PathBuf {
        bundle.join("Contents").join("PlugIns").join(EXTENSION_NAME)
    }

    fn extension_binary(extension: &Path) -> PathBuf {
        extension
            .join("Contents")
            .join("MacOS")
            .join(EXTENSION_BINARY)
    }

    fn extension_is_complete(extension: &Path) -> bool {
        extension.join("Contents").join("Info.plist").is_file()
            && extension_binary(extension).is_file()
    }

    fn legacy_generator_path() -> Option<PathBuf> {
        std::env::var_os("HOME").map(|home| {
            PathBuf::from(home)
                .join("Library")
                .join("QuickLook")
                .join(LEGACY_GENERATOR)
        })
    }

    fn lsregister_path() -> &'static str {
        "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
    }

    fn run_checked(program: &str, arguments: &[&str], action: &str) -> AppResult<Output> {
        let output = Command::new(program)
            .args(arguments)
            .output()
            .map_err(|error| AppError::new("IO_ERROR", format!("{action}失败: {error}")))?;
        if output.status.success() {
            Ok(output)
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            Err(AppError::new(
                "IO_ERROR",
                if detail.is_empty() {
                    format!("{action}失败（退出码 {}）", output.status)
                } else {
                    format!("{action}失败: {detail}")
                },
            ))
        }
    }

    fn run_best_effort(program: &str, arguments: &[&str]) {
        let _ = Command::new(program).args(arguments).output();
    }

    fn refresh_quicklook() {
        run_best_effort("/usr/bin/qlmanage", &["-r", "cache"]);
        run_best_effort("/usr/bin/qlmanage", &["-r"]);
    }

    fn is_registered(extension: &Path) -> bool {
        let Ok(output) = Command::new("/usr/bin/pluginkit")
            .args(["-m", "-v", "-i", PLUGIN_ID])
            .output()
        else {
            return false;
        };
        if !output.status.success() {
            return false;
        }
        let expected = extension.to_string_lossy();
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .any(|line| line.contains(expected.as_ref()))
    }

    fn remove_path(path: &Path) -> AppResult<bool> {
        let Ok(metadata) = std::fs::symlink_metadata(path) else {
            return Ok(false);
        };
        if metadata.is_dir() {
            std::fs::remove_dir_all(path)
        } else {
            std::fs::remove_file(path)
        }
        .map_err(|error| AppError::new("IO_ERROR", format!("无法移除旧组件: {error}")))?;
        Ok(true)
    }

    pub fn status() -> QuickLookStatus {
        let Ok(bundle) = app_bundle_path() else {
            return QuickLookStatus {
                supported: true,
                installed: false,
                path: None,
                message: "请从打包后的 mdread.app 运行并安装 Quick Look 预览".into(),
            };
        };
        let extension = extension_path_for(&bundle);
        let path = Some(extension.to_string_lossy().to_string());
        if !extension_is_complete(&extension) {
            return QuickLookStatus {
                supported: true,
                installed: false,
                path,
                message: "当前应用包未包含 Quick Look 扩展；请重新构建或安装 mdread".into(),
            };
        }
        let installed = is_registered(&extension);
        QuickLookStatus {
            supported: true,
            installed,
            path,
            message: if installed {
                "已启用。在 Finder 中选择 Markdown 文件并按空格即可预览".into()
            } else {
                "尚未启用。安装后可在 Finder 中按空格预览 Markdown".into()
            },
        }
    }

    pub fn install() -> AppResult<QuickLookStatus> {
        let bundle = app_bundle_path()?;
        let extension = extension_path_for(&bundle);
        if !extension_is_complete(&extension) {
            return Err(AppError::new(
                "NOT_FOUND",
                "应用包中缺少 Quick Look 扩展；请重新构建或安装 mdread",
            ));
        }

        // Register the containing app first so its exported Markdown UTI is
        // known before ExtensionKit evaluates the preview provider.
        run_checked(
            lsregister_path(),
            &["-f", &bundle.to_string_lossy()],
            "注册 mdread 应用",
        )?;
        let extension_string = extension.to_string_lossy();
        // Remove any prior record first so ExtensionKit refreshes the cached
        // entitlements and binary identity after an app upgrade.
        run_best_effort("/usr/bin/pluginkit", &["-r", &extension_string]);
        run_checked(
            "/usr/bin/pluginkit",
            &["-a", &extension_string],
            "注册 Quick Look 扩展",
        )?;
        run_checked(
            "/usr/bin/pluginkit",
            &["-e", "use", "-p", EXTENSION_POINT, "-i", PLUGIN_ID],
            "启用 Quick Look 扩展",
        )?;
        refresh_quicklook();

        let current = status();
        if !current.installed {
            return Err(AppError::new(
                "IO_ERROR",
                "Quick Look 扩展已提交注册，但系统尚未确认启用；请稍后重试或重新启动 Finder",
            ));
        }
        Ok(current)
    }

    pub fn uninstall() -> AppResult<QuickLookStatus> {
        run_best_effort(
            "/usr/bin/pluginkit",
            &["-e", "ignore", "-p", EXTENSION_POINT, "-i", PLUGIN_ID],
        );
        if let Ok(bundle) = app_bundle_path() {
            let extension = extension_path_for(&bundle);
            if extension.exists() {
                run_best_effort("/usr/bin/pluginkit", &["-r", &extension.to_string_lossy()]);
            }
        }
        if let Some(legacy) = legacy_generator_path() {
            remove_path(&legacy)?;
        }
        refresh_quicklook();
        Ok(status())
    }
}

#[cfg(not(target_os = "macos"))]
mod non_macos {
    use crate::error::{AppError, AppResult};
    use crate::model::QuickLookStatus;

    pub fn status() -> QuickLookStatus {
        QuickLookStatus {
            supported: false,
            installed: false,
            path: None,
            message: "Quick Look 仅支持 macOS".into(),
        }
    }

    pub fn install() -> AppResult<QuickLookStatus> {
        Err(AppError::new("UNSUPPORTED", "Quick Look 仅支持 macOS"))
    }

    pub fn uninstall() -> AppResult<QuickLookStatus> {
        Err(AppError::new("UNSUPPORTED", "Quick Look 仅支持 macOS"))
    }
}

#[cfg(target_os = "macos")]
pub use macos::{install, status, uninstall};
#[cfg(not(target_os = "macos"))]
pub use non_macos::{install, status, uninstall};

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_file(contents: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!(
            "mdread-quicklook-main-{}-{}.md",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time before Unix epoch")
                .as_nanos()
        ));
        std::fs::write(&path, contents).expect("write Markdown fixture");
        path
    }

    #[test]
    fn preview_html_uses_the_embedded_renderer() {
        let path = temp_file("# Quick Look\n\n<script>alert(1)</script>\n\nterminalneedle");
        let html = preview_html(&path).expect("render preview");
        assert!(html.contains("<h1>Quick Look</h1>"));
        assert!(html.contains("terminalneedle"));
        assert!(!html.contains("<script>"));
        assert!(html.contains("&lt;script&gt;"));
        assert!(html.contains("default-src 'none'; img-src data:; style-src 'unsafe-inline'"));
        std::fs::remove_file(path).expect("remove fixture");
    }

    #[test]
    fn preview_html_reports_missing_files() {
        let error = preview_html(Path::new("/private/tmp/mdread-does-not-exist.md"))
            .expect_err("missing file should fail");
        assert_eq!(error.code, "IO_ERROR");
        assert!(error.message.contains("无法读取文档"));
    }
}
