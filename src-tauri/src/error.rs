use serde::Serialize;

/// Structured error returned to the frontend. `code` is stable and machine
/// readable; `message` is a human readable Chinese sentence.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub byte_size: Option<u64>,
}

pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            byte_size: None,
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("INTERNAL_ERROR", message)
    }

    pub fn file_too_large(byte_size: u64) -> Self {
        Self {
            code: "FILE_TOO_LARGE",
            message: format!("文件大小为 {} MiB，打开前需要确认", byte_size / 1024 / 1024),
            byte_size: Some(byte_size),
        }
    }
}
