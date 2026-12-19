use std::ffi::CStr;
use std::fs;
use std::io::Read;
use std::os::raw::c_char;
use std::path::{Component, Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use encoding_rs::GBK;
use pulldown_cmark::{html, Event, Options, Parser, Tag, TagEnd};

pub const QUICKLOOK_MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_SINGLE_IMAGE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_EMBEDDED_IMAGE_BYTES: usize = 24 * 1024 * 1024;

const STYLE: &str = r#"
:root { color-scheme: light dark; --bg:#fbfaf7; --fg:#25231f; --muted:#747067; --line:#dedad1; --code:#f0ede6; --accent:#a34b2c; }
@media (prefers-color-scheme: dark) { :root { --bg:#1c1b19; --fg:#e9e5dc; --muted:#a8a297; --line:#3a3732; --code:#282622; --accent:#e48d68; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.72 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC",sans-serif; }
main { max-width:760px; margin:0 auto; padding:42px 48px 72px; overflow-wrap:break-word; }
.brand { margin:0 0 28px; color:var(--muted); font-size:11px; font-weight:650; letter-spacing:.08em; text-transform:uppercase; }
h1,h2,h3,h4 { margin:1.65em 0 .55em; line-height:1.3; }
h1 { margin-top:0; font-size:2em; } h2 { padding-bottom:.25em; border-bottom:1px solid var(--line); font-size:1.48em; } h3 { font-size:1.22em; }
p,ul,ol,blockquote,pre,table { margin:0 0 1em; }
a { color:var(--accent); text-decoration:none; border-bottom:1px solid color-mix(in srgb,var(--accent),transparent 65%); }
blockquote { margin-left:0; padding:.35em 1em; border-left:3px solid var(--accent); color:var(--muted); }
code { padding:.14em .38em; border:1px solid var(--line); border-radius:4px; background:var(--code); font: .87em/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; }
pre { padding:1em 1.1em; border:1px solid var(--line); border-radius:9px; background:var(--code); overflow:auto; line-height:1.55; }
pre code { padding:0; border:0; background:none; font-size:.86em; }
table { display:block; width:100%; overflow-x:auto; border-collapse:collapse; }
th,td { padding:.46em .75em; border:1px solid var(--line); text-align:left; } th { background:var(--code); }
img { display:block; max-width:100%; height:auto; margin:1em auto; border-radius:8px; }
hr { margin:2em 0; border:0; border-top:1px solid var(--line); }
kbd { padding:.1em .42em; border:1px solid var(--line); border-bottom-width:2px; border-radius:4px; background:var(--code); font: .82em ui-monospace,monospace; }
.limit { margin:2.2em 0 0; padding:12px 14px; border:1px solid var(--line); border-radius:8px; color:var(--muted); background:var(--code); font-size:12.5px; }
@media (max-width:600px) { main { padding:28px 24px 52px; } }
"#;

#[repr(C)]
pub struct QuickLookBuffer {
    pub data: *mut u8,
    pub len: usize,
}

fn html_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn safe_link(destination: &str) -> bool {
    let lower = destination.trim().to_ascii_lowercase();
    lower.starts_with('#')
        || lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:")
}

fn raster_mime(path: &Path) -> Option<&'static str> {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("webp") => Some("image/webp"),
        Some("avif") => Some("image/avif"),
        Some("bmp") => Some("image/bmp"),
        _ => None,
    }
}

fn data_image(destination: &str) -> Option<String> {
    let lower = destination.trim().to_ascii_lowercase();
    let allowed = [
        "data:image/png",
        "data:image/jpeg",
        "data:image/gif",
        "data:image/webp",
        "data:image/avif",
        "data:image/bmp",
    ]
    .iter()
    .any(|prefix| lower.starts_with(prefix));
    (allowed && destination.len() <= MAX_EMBEDDED_IMAGE_BYTES)
        .then(|| destination.trim().to_string())
}

fn local_image(document_directory: &Path, destination: &str) -> Option<PathBuf> {
    let trimmed = destination.trim();
    let lower = trimmed.to_ascii_lowercase();
    if trimmed.is_empty() || lower.starts_with("//") || trimmed.contains(':') {
        return None;
    }

    let raw_path = trimmed
        .split(['?', '#'])
        .next()
        .unwrap_or(trimmed)
        .trim()
        .replace('\\', "/");
    let unsafe_encoding = ["%2e", "%2f", "%5c"]
        .iter()
        .any(|encoded| raw_path.to_ascii_lowercase().contains(encoded));
    if raw_path.starts_with(['/', '\\']) || unsafe_encoding {
        return None;
    }

    let relative = raw_path.trim_start_matches("./");
    let path = Path::new(relative);
    let traverses = path.components().any(|component| {
        matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    });
    if traverses || raster_mime(path).is_none() {
        return None;
    }

    let canonical_directory = fs::canonicalize(document_directory).ok()?;
    let canonical_image = fs::canonicalize(canonical_directory.join(path)).ok()?;
    if !canonical_image.starts_with(&canonical_directory) {
        return None;
    }
    let metadata = fs::metadata(&canonical_image).ok()?;
    (metadata.is_file() && metadata.len() <= MAX_SINGLE_IMAGE_BYTES).then_some(canonical_image)
}

fn image_destination(
    document_directory: &Path,
    destination: &str,
    embedded_bytes: &mut usize,
) -> Option<String> {
    if let Some(existing) = data_image(destination) {
        *embedded_bytes = embedded_bytes.saturating_add(existing.len());
        return (*embedded_bytes <= MAX_EMBEDDED_IMAGE_BYTES).then_some(existing);
    }

    let path = local_image(document_directory, destination)?;
    let mime = raster_mime(&path)?;
    let size = fs::metadata(&path).ok()?.len() as usize;
    let encoded_size = size.div_ceil(3) * 4;
    if embedded_bytes.saturating_add(encoded_size) > MAX_EMBEDDED_IMAGE_BYTES {
        return None;
    }
    let bytes = fs::read(&path).ok()?;
    *embedded_bytes = embedded_bytes.saturating_add(encoded_size);
    Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

fn sanitized_events<'a>(parser: Parser<'a>, document_directory: &Path) -> Vec<Event<'a>> {
    let mut events = Vec::new();
    let mut suppressed_links = 0usize;
    let mut suppressed_images = 0usize;
    let mut embedded_bytes = 0usize;

    for event in parser {
        match event {
            Event::Start(Tag::Link {
                link_type,
                dest_url,
                title,
                id,
            }) => {
                if safe_link(&dest_url) {
                    events.push(Event::Start(Tag::Link {
                        link_type,
                        dest_url,
                        title,
                        id,
                    }));
                } else {
                    suppressed_links += 1;
                }
            }
            Event::End(TagEnd::Link) => {
                if suppressed_links == 0 {
                    events.push(Event::End(TagEnd::Link));
                } else {
                    suppressed_links -= 1;
                }
            }
            Event::Start(Tag::Image {
                link_type,
                dest_url,
                title,
                id,
            }) => {
                if let Some(rewritten) =
                    image_destination(document_directory, &dest_url, &mut embedded_bytes)
                {
                    events.push(Event::Start(Tag::Image {
                        link_type,
                        dest_url: rewritten.into(),
                        title,
                        id,
                    }));
                } else {
                    suppressed_images += 1;
                }
            }
            Event::End(TagEnd::Image) => {
                if suppressed_images == 0 {
                    events.push(Event::End(TagEnd::Image));
                } else {
                    suppressed_images -= 1;
                }
            }
            Event::Html(raw) | Event::InlineHtml(raw) => events.push(Event::Text(raw)),
            other => events.push(other),
        }
    }
    events
}

pub fn render_markdown_for_quicklook(
    markdown: &str,
    document_path: &Path,
    truncated: bool,
) -> String {
    let options = Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_FOOTNOTES;
    let directory = document_path.parent().unwrap_or_else(|| Path::new("."));
    let parser = Parser::new_ext(markdown, options);
    let events = sanitized_events(parser, directory);
    let mut body = String::new();
    html::push_html(&mut body, events.into_iter());
    let notice = if truncated {
        format!(
            "<aside class=\"limit\">这个文件超过 {} MiB，Quick Look 只渲染了开头部分。使用 mdread 打开可阅读完整文档。</aside>",
            QUICKLOOK_MAX_BYTES / 1024 / 1024
        )
    } else {
        String::new()
    };
    format!(
        "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\"><title>{}</title><style>{STYLE}</style></head><body><main><p class=\"brand\">mdread · Quick Look</p>{body}{notice}</main></body></html>",
        html_escape(
            document_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Markdown")
        )
    )
}

fn decode_markdown(bytes: Vec<u8>, truncated: bool) -> (String, String, Vec<String>) {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let content = match std::str::from_utf8(&bytes[3..]) {
            Ok(content) => content.to_string(),
            Err(error) if truncated && error.error_len().is_none() => {
                String::from_utf8_lossy(&bytes[3..3 + error.valid_up_to()]).into_owned()
            }
            Err(_) => String::from_utf8_lossy(&bytes[3..]).into_owned(),
        };
        return (content, "utf-8".into(), Vec::new());
    }
    match String::from_utf8(bytes) {
        Ok(content) => (content, "utf-8".into(), Vec::new()),
        Err(error) if truncated && error.utf8_error().error_len().is_none() => {
            let valid_up_to = error.utf8_error().valid_up_to();
            let bytes = error.into_bytes();
            (
                String::from_utf8_lossy(&bytes[..valid_up_to]).into_owned(),
                "utf-8".into(),
                Vec::new(),
            )
        }
        Err(error) => {
            let bytes = error.into_bytes();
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

pub fn preview_html(path: &Path) -> Result<String, String> {
    let file = fs::File::open(path).map_err(|error| format!("无法读取文档: {error}"))?;
    let mut bytes = Vec::new();
    file.take(QUICKLOOK_MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("无法读取文档: {error}"))?;
    let truncated = bytes.len() as u64 > QUICKLOOK_MAX_BYTES;
    if truncated {
        bytes.truncate(QUICKLOOK_MAX_BYTES as usize);
    }
    let (content, _, _) = decode_markdown(bytes, truncated);
    Ok(render_markdown_for_quicklook(&content, path, truncated))
}

pub fn render_error_html(message: &str) -> String {
    format!(
        "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>{STYLE}.error{{border:1px solid var(--line);border-radius:9px;padding:18px;background:var(--code)}}</style></head><body><main><p class=\"brand\">mdread · Quick Look</p><div class=\"error\"><h1>无法生成预览</h1><p>{}</p></div></main></body></html>",
        html_escape(message)
    )
}

fn into_buffer(html: String) -> QuickLookBuffer {
    let boxed = html.into_bytes().into_boxed_slice();
    let len = boxed.len();
    QuickLookBuffer {
        data: Box::into_raw(boxed) as *mut u8,
        len,
    }
}

/// Render a Markdown file to a self-contained HTML byte buffer for Quick Look.
///
/// The returned buffer is owned by the caller and must be released with
/// `mdread_quicklook_free_buffer`.
///
/// # Safety
///
/// `path` must be either null or point to a valid, NUL-terminated C string for
/// the duration of this call.
#[no_mangle]
pub unsafe extern "C" fn mdread_quicklook_render_path(path: *const c_char) -> QuickLookBuffer {
    if path.is_null() {
        return into_buffer(render_error_html("未收到文档路径"));
    }
    let path = CStr::from_ptr(path).to_string_lossy();
    let result = preview_html(Path::new(path.as_ref()));
    into_buffer(match result {
        Ok(html) => html,
        Err(message) => render_error_html(&message),
    })
}

/// Release a buffer returned by [`mdread_quicklook_render_path`].
///
/// # Safety
///
/// `buffer` must be a value returned by `mdread_quicklook_render_path` that
/// has not already been released, and its byte range must remain valid.
#[no_mangle]
pub unsafe extern "C" fn mdread_quicklook_free_buffer(buffer: QuickLookBuffer) {
    if buffer.data.is_null() {
        return;
    }
    let slice = std::ptr::slice_from_raw_parts_mut(buffer.data, buffer.len);
    drop(Box::from_raw(slice));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CString;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "mdread-quicklook-{label}-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time before Unix epoch")
                .as_nanos()
        ));
        fs::create_dir_all(&root).expect("create temporary directory");
        root
    }

    fn one_pixel_png() -> Vec<u8> {
        STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl8nK0AAAAASUVORK5CYII=")
            .expect("valid PNG fixture")
    }

    #[test]
    fn preview_renders_gfm_and_blocks_active_content() {
        let html = render_markdown_for_quicklook(
            "# 标题\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[坏链接](javascript:alert(1)) [好链接](https://example.com)",
            Path::new("/tmp/guide.md"),
            false,
        );
        assert!(html.contains("<h1>标题</h1>"));
        assert!(html.contains("<table>"));
        assert!(!html.contains("<script>"));
        assert!(!html.contains("javascript:"));
        assert!(html.contains("https://example.com"));
        assert!(html.contains("&lt;script&gt;"));
    }

    #[test]
    fn preview_embeds_local_images_and_blocks_remote_or_escaping_paths() {
        let root = temp_dir("images");
        let docs = root.join("docs");
        let images = docs.join("images");
        fs::create_dir_all(&images).unwrap();
        fs::write(images.join("a.png"), one_pixel_png()).unwrap();
        fs::write(root.join("secret.png"), one_pixel_png()).unwrap();
        let document = docs.join("guide.md");

        let html = render_markdown_for_quicklook(
            "![local](images/a.png)\n\n![remote](https://example.com/a.png)\n\n![file](file:///etc/passwd)\n\n![escape](../secret.png)\n\n![data](data:image/png;base64,AAAA)",
            &document,
            true,
        );
        assert!(html.contains("data:image/png;base64,"));
        assert!(!html.contains("https://example.com/a.png"));
        assert!(!html.contains("file:///etc/passwd"));
        assert!(!html.contains("secret.png"));
        assert!(html.contains("Quick Look 只渲染了开头部分"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ffi_returns_and_frees_a_self_contained_document() {
        let root = temp_dir("ffi");
        let document = root.join("guide.md");
        fs::write(&document, "# 快速预览\n\nterminalneedle").unwrap();
        let path = CString::new(document.to_string_lossy().as_ref()).unwrap();
        let buffer = unsafe { mdread_quicklook_render_path(path.as_ptr()) };
        assert!(!buffer.data.is_null());
        let html = unsafe { std::slice::from_raw_parts(buffer.data, buffer.len) }.to_vec();
        unsafe { mdread_quicklook_free_buffer(buffer) };
        let html = String::from_utf8(html).unwrap();
        assert!(html.contains("<h1>快速预览</h1>"));
        assert!(html.contains("terminalneedle"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn truncated_utf8_document_does_not_fall_back_to_gbk() {
        let mut bytes = vec![b'a'; QUICKLOOK_MAX_BYTES as usize - 1];
        bytes.extend_from_slice(&"中".as_bytes()[..2]);

        let (content, encoding, warnings) = decode_markdown(bytes, true);

        assert_eq!(encoding, "utf-8");
        assert!(warnings.is_empty());
        assert_eq!(content.len(), QUICKLOOK_MAX_BYTES as usize - 1);
        assert!(content.bytes().all(|byte| byte == b'a'));
    }
}
