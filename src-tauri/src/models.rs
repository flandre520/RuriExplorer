use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    // The native identity is always the path (an opaque key for recycled items).
    pub path: String,
    pub kind: String, // "folder" | "image" | "code" | "text" | "markdown" | "video" | "audio" | "pdf" | "archive" | "executable" | "other"
    pub extension: String,
    pub size: u64,
    pub modified_at: i64,
    pub created_at: i64,
    pub is_dir: bool,
    pub is_hidden: bool,
    pub is_readonly: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub original_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub child_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub path: String,
    pub parent_path: Option<String>,
    pub entries: Vec<FileEntry>,
    pub total_count: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
    pub id: String,
    pub label: String,
    pub mount_point: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub drive_type: String, // "fixed" | "removable" | "network" | "unknown"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickAccessItem {
    pub id: String,
    pub label: String,
    pub path: String,
    pub icon: String, // "desktop" | "downloads" | "documents" | "pictures" | "music" | "videos" | "folder" | "star"
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreviewData {
    pub path: String,
    pub kind: String, // "image" | "text" | "code" | "markdown" | "audio" | "video" | "pdf" | "folder" | "binary"
    pub mime_type: Option<String>,
    pub text_content: Option<String>,
    pub language: Option<String>,
    pub asset_url: Option<String>,
    pub line_count: Option<u32>,
    pub truncated: bool,
    pub dimensions: Option<(u32, u32)>,
    pub duration_seconds: Option<f64>,
    pub folder_summary: Option<FolderSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSummary {
    pub file_count: u32,
    pub folder_count: u32,
    pub total_size: u64,
    pub sample_names: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileOperationResult {
    pub ok: bool,
    pub affected_paths: Vec<String>,
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conflicts: Vec<CopyConflict>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyConflict {
    pub source: String,
    pub target: String,
    pub suggested_name: String,
    pub source_size: Option<u64>,
    pub target_size: Option<u64>,
    pub source_modified: i64,
    pub target_modified: i64,
    pub same_file: bool,
    pub can_overwrite: bool,
    pub revision: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum CopyChoice {
    Rename { name: Option<String> },
    Overwrite { revision: String },
}

#[derive(Deserialize)]
pub struct CopyDecision {
    pub source: String,
    pub target: String,
    #[serde(flatten)]
    pub choice: CopyChoice,
}
