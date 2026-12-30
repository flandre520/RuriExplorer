use crate::models::*;
use std::{
    fs,
    io::{self, Read},
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_HIDDEN;

pub(crate) mod clipboard;
pub(crate) mod disk_usage;
mod operations;
pub(crate) use operations::rename as rename_no_replace;
pub(crate) mod organize;
mod windows;

// Writers share the read side. Installing an update needs exclusive access
// and blocks new file work until this process exits.
pub(crate) static RESTARTING: std::sync::RwLock<bool> = std::sync::RwLock::new(false);

fn file_job() -> io::Result<std::sync::RwLockReadGuard<'static, bool>> {
    RESTARTING
        .try_read()
        .ok()
        .filter(|guard| !**guard)
        .ok_or_else(|| io::Error::other("正在更新并重启，请稍后再试"))
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn timestamp(time: io::Result<SystemTime>) -> i64 {
    time.map(|t| match t.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_millis() as i64,
        Err(e) => -(e.duration().as_millis() as i64),
    })
    .unwrap_or_default()
}

fn classify(path: &Path, dir: bool) -> (&'static str, String) {
    if dir {
        return ("folder", String::new());
    }
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    let kind = match ext.as_str() {
        "jpg" | "jpeg" | "png" | "gif" | "bmp" | "webp" | "ico" | "svg" | "avif" | "tif"
        | "tiff" | "heic" => "image",
        "md" | "mdx" | "markdown" => "markdown",
        "txt" | "log" | "csv" | "tsv" | "ini" | "conf" | "srt" | "vtt" => "text",
        "js" | "jsx" | "ts" | "tsx" | "mjs" | "cjs" | "vue" | "svelte" | "html" | "css"
        | "scss" | "json" | "jsonc" | "yaml" | "yml" | "toml" | "xml" | "rs" | "go" | "py"
        | "rb" | "php" | "java" | "kt" | "c" | "cpp" | "cs" | "h" | "hpp" | "swift" | "sql"
        | "sh" | "ps1" | "lua" | "gd" => "code",
        "mp4" | "webm" | "mov" | "avi" | "mkv" | "m4v" | "wmv" | "flv" => "video",
        "mp3" | "wav" | "ogg" | "flac" | "m4a" | "aac" | "opus" | "wma" => "audio",
        "pdf" => "pdf",
        "zip" | "rar" | "7z" | "tar" | "gz" | "xz" | "bz2" | "zst" | "iso" => "archive",
        "exe" | "msi" | "bat" | "cmd" | "com" | "msix" => "executable",
        _ if matches!(
            path.file_name().and_then(|n| n.to_str()),
            Some(".gitignore" | ".env" | "Dockerfile" | "Makefile" | "LICENSE" | "README")
        ) =>
        {
            "text"
        }
        _ => "other",
    };
    (kind, ext)
}

#[tauri::command]
pub async fn list_directory(path: String, show_hidden: bool) -> Result<DirectoryListing, String> {
    blocking(move || {
        if path.eq_ignore_ascii_case(explorer::RECYCLE_BIN) {
            return recycle::listing(path);
        }
        let start = Instant::now();
        let mut entries = Vec::new();
        for entry in fs::read_dir(&path)? {
            let entry = entry?;
            let meta = match entry.metadata() {
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                other => other?,
            };
            let is_hidden = meta.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0;
            if is_hidden && !show_hidden {
                continue;
            }
            let is_dir = meta.is_dir();
            let (kind, extension) = classify(&entry.path(), is_dir);
            let path = display(&entry.path());
            entries.push(FileEntry {
                id: path.clone(),
                name: entry.file_name().to_string_lossy().into_owned(),
                thumbnail_url: (kind == "image").then(|| path.clone()),
                path,
                kind: kind.into(),
                extension,
                size: if is_dir { 0 } else { meta.len() },
                modified_at: timestamp(meta.modified()),
                created_at: timestamp(meta.created()),
                is_dir,
                is_hidden,
                is_readonly: meta.permissions().readonly(),
                original_path: None,
                child_count: None,
            });
        }
        windows::sort_by_name(&mut entries);
        Ok(DirectoryListing {
            parent_path: Path::new(&path).parent().map(display),
            path,
            total_count: entries.len(),
            entries,
            elapsed_ms: start.elapsed().as_millis() as u64,
        })
    })
    .await
}

#[tauri::command]
pub async fn folder_images(
    path: String,
    show_hidden: bool,
    job_id: String,
) -> Result<Vec<String>, String> {
    thumbnails::run(job_id, move |cancel| {
        thumbnails::children(Path::new(&path), show_hidden, cancel)
    })
    .await
}

mod thumbnails;

#[tauri::command]
pub async fn grid_thumbnail(path: String, job_id: String) -> Result<tauri::ipc::Response, String> {
    thumbnails::run(job_id, move |cancel| {
        thumbnails::png(Path::new(&path), cancel)
    })
    .await
    .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub fn cancel_thumbnail(job_id: String) {
    thumbnails::cancel(&job_id)
}

#[tauri::command]
pub async fn get_drives() -> Result<Vec<DriveInfo>, String> {
    blocking(windows::drives).await
}

#[tauri::command]
pub async fn get_quick_access() -> Result<Vec<QuickAccessItem>, String> {
    blocking(windows::quick_access).await
}

#[tauri::command]
pub async fn set_quick_access(path: String, pinned: bool) -> Result<Vec<QuickAccessItem>, String> {
    blocking(move || {
        if !Path::new(&path).is_absolute() || (pinned && !Path::new(&path).is_dir()) {
            return Err(io::Error::other("请选择有效的文件夹"));
        }
        explorer::set_pin(&path, pinned).map_err(io::Error::other)?;
        let key = windows::path_key(&path);
        // Explorer can publish the updated list shortly after the command returns.
        for _ in 0..15 {
            let items = windows::quick_access()?;
            if items
                .iter()
                .any(|item| item.pinned && windows::path_key(&item.path) == key)
                == pinned
            {
                return Ok(items);
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        Err(io::Error::other("Windows 未更新快速访问，请刷新后重试"))
    })
    .await
}

fn preview(path: String, limit: usize) -> io::Result<FilePreviewData> {
    let meta = fs::metadata(&path)?;
    let (kind, ext) = classify(Path::new(&path), meta.is_dir());
    let mut data = FilePreviewData {
        path: path.clone(),
        kind: kind.into(),
        mime_type: None,
        text_content: None,
        language: None,
        asset_url: None,
        line_count: None,
        truncated: false,
        dimensions: None,
        duration_seconds: None,
        folder_summary: None,
    };
    if !meta.is_dir() {
        data.mime_type = Some(
            mime_guess::from_path(&path)
                .first_or_octet_stream()
                .to_string(),
        );
    }
    match kind {
        "folder" => {
            let mut summary = FolderSummary {
                file_count: 0,
                folder_count: 0,
                total_size: 0,
                sample_names: vec![],
            };
            for child in fs::read_dir(path)? {
                let child = child?;
                let m = child.metadata()?;
                if m.is_dir() {
                    summary.folder_count += 1
                } else {
                    summary.file_count += 1;
                    summary.total_size += m.len()
                }
                if summary.sample_names.len() < 8 {
                    summary
                        .sample_names
                        .push(child.file_name().to_string_lossy().into_owned())
                }
            }
            data.folder_summary = Some(summary);
        }
        "text" | "code" | "markdown" => {
            let mut bytes = Vec::new();
            fs::File::open(path)?
                .take(limit as u64)
                .read_to_end(&mut bytes)?;
            data.truncated = meta.len() > bytes.len() as u64;
            if data.truncated {
                if let Err(e) = std::str::from_utf8(&bytes) {
                    if e.error_len().is_none() {
                        bytes.truncate(e.valid_up_to())
                    }
                }
            }
            let text = String::from_utf8_lossy(&bytes).into_owned();
            data.line_count = Some(text.lines().count() as u32);
            data.text_content = Some(text);
            if kind == "code" {
                data.language = Some(ext)
            }
        }
        "image" | "audio" | "video" | "pdf" => {
            if kind == "image" {
                data.dimensions = image::image_dimensions(&path).ok()
            }
            data.asset_url = Some(path);
        }
        _ => data.kind = "binary".into(),
    }
    Ok(data)
}

#[tauri::command]
pub async fn read_file_preview(
    path: String,
    max_bytes: Option<usize>,
) -> Result<FilePreviewData, String> {
    blocking(move || preview(path, max_bytes.unwrap_or(128 * 1024))).await
}

#[tauri::command]
pub async fn create_folder(
    parent_path: String,
    name: String,
) -> Result<FileOperationResult, String> {
    operations::batch(vec![parent_path], move |parent| {
        let target = operations::child(parent, &name)?;
        fs::create_dir(&target)?;
        Ok(target)
    })
    .await
}

#[tauri::command]
pub async fn create_text_file(
    parent_path: String,
    name: String,
) -> Result<FileOperationResult, String> {
    operations::batch(vec![parent_path], move |parent| {
        let target = operations::child(parent, &name)?;
        fs::File::create_new(&target)?;
        Ok(target)
    })
    .await
}

#[tauri::command]
pub async fn rename_entry(path: String, new_name: String) -> Result<FileOperationResult, String> {
    operations::batch(vec![path], move |src| {
        operations::rename_entry(src, &new_name)
    })
    .await
}

#[tauri::command]
pub async fn delete_entries(
    paths: Vec<String>,
    to_trash: bool,
    on_progress: tauri::ipc::Channel<usize>,
) -> Result<FileOperationResult, String> {
    let total = paths.len();
    let mut completed = 0;
    let mut last = Instant::now();
    operations::batch(paths, move |src| {
        let target = operations::delete(src, to_trash)?;
        completed += 1;
        // Publish only completed top-level items. The Shell moves a whole
        // directory as one operation and does not report byte progress.
        if completed == 1 || completed == total || last.elapsed().as_millis() >= 80 {
            let _ = on_progress.send(completed);
            last = Instant::now();
        }
        Ok(target)
    })
    .await
}

#[tauri::command]
pub async fn paste_named(destination_dir: String) -> Result<FileOperationResult, String> {
    let (sources, cut_sequence, _) = blocking(clipboard::read_files).await?;
    let result =
        operations::transfer_many(sources, destination_dir, cut_sequence.is_some(), true).await?;
    if let Some(sequence) = cut_sequence.filter(|_| result.ok) {
        clipboard::finish_cut(sequence);
    }
    Ok(result)
}

#[tauri::command]
pub async fn rename_selected_files(
    paths: Vec<String>,
    directory: String,
) -> Result<FileOperationResult, String> {
    blocking(move || operations::rename_selected(paths, Path::new(&directory))).await
}

pub(crate) fn transfer_qq_images(
    sources: Vec<String>,
    destination: &str,
    moving: bool,
) -> io::Result<FileOperationResult> {
    operations::transfer_batch(
        sources,
        Path::new(destination),
        moving,
        Some(&operations::local_stamp()),
        true,
    )
}

#[tauri::command]
pub async fn move_qq_files(
    sources: Vec<String>,
    destination_dir: String,
) -> Result<FileOperationResult, String> {
    blocking(move || transfer_qq_images(sources, &destination_dir, true)).await
}

#[tauri::command]
pub async fn resolve_copy_conflicts(
    decisions: Vec<CopyDecision>,
) -> Result<FileOperationResult, String> {
    blocking(move || operations::resolve(decisions)).await
}

pub(crate) fn clipboard_copy(
    sources: Vec<String>,
    destination: &str,
) -> io::Result<FileOperationResult> {
    operations::transfer_batch(sources, Path::new(destination), false, None, false)
}

#[tauri::command]
pub async fn copy_entries(
    sources: Vec<String>,
    destination_dir: String,
    auto_rename: Option<bool>,
) -> Result<FileOperationResult, String> {
    operations::transfer_many(
        sources,
        destination_dir,
        false,
        auto_rename.unwrap_or(false),
    )
    .await
}

#[tauri::command]
pub async fn move_entries(
    sources: Vec<String>,
    destination_dir: String,
    auto_rename: Option<bool>,
) -> Result<FileOperationResult, String> {
    operations::transfer_many(sources, destination_dir, true, auto_rename.unwrap_or(false)).await
}

#[tauri::command]
pub async fn open_with_default(path: String) -> Result<(), String> {
    blocking(move || windows::open(Path::new(&path))).await
}

#[tauri::command]
pub async fn open_in_terminal(path: String) -> Result<(), String> {
    blocking(move || windows::terminal(Path::new(&path))).await
}

#[tauri::command]
pub async fn apply_window_material(
    window: tauri::WebviewWindow,
    material: String,
    is_dark: bool,
) -> Result<(), String> {
    use window_vibrancy::*;
    if !matches!(material.as_str(), "mica" | "tabbed" | "acrylic" | "none") {
        return Err("未知窗口材质".into());
    }
    let _ = clear_tabbed(&window);
    let _ = clear_mica(&window);
    let _ = clear_acrylic(&window);
    match material.as_str() {
        "mica" => apply_mica(&window, Some(is_dark)),
        "tabbed" => apply_tabbed(&window, Some(is_dark)),
        "acrylic" => apply_acrylic(
            &window,
            Some(if is_dark {
                (20, 20, 24, 150)
            } else {
                (250, 250, 252, 150)
            }),
        ),
        _ => Ok(()),
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn watch_directory(
    window: tauri::WebviewWindow,
    path: String,
    remove: Option<bool>,
) -> Result<(), String> {
    blocking(move || windows::watch(window, path, remove.unwrap_or(false))).await
}

mod explorer;
mod recycle;
#[cfg(test)]
mod tests;
#[tauri::command]
pub async fn restore_entry(id: String) -> Result<(), String> {
    blocking(move || {
        let _job = file_job()?;
        recycle::restore(&id)
    })
    .await
}
