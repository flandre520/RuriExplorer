use super::*;
mod conflicts;
pub(super) use conflicts::resolve;
use windows_sys::Win32::{
    Foundation::ERROR_NOT_SAME_DEVICE,
    Storage::FileSystem::{CopyFileW, MoveFileExW, FILE_ATTRIBUTE_REPARSE_POINT},
};

pub(super) async fn batch(
    paths: Vec<String>,
    mut action: impl FnMut(&Path) -> io::Result<PathBuf> + Send + 'static,
) -> Result<FileOperationResult, String> {
    blocking(move || run_batch(paths, String::as_str, |path, _| action(path).map(Some))).await
}

fn run_batch<T>(
    items: Vec<T>,
    source: impl Fn(&T) -> &str,
    mut action: impl FnMut(&Path, &T) -> io::Result<Option<PathBuf>>,
) -> io::Result<FileOperationResult> {
    let _job = file_job()?;
    let mut affected_paths = vec![];
    for item in items {
        let raw = source(&item);
        let path = Path::new(raw);
        let result = if !path.is_absolute()
            || path
                .components()
                .any(|c| c == std::path::Component::ParentDir)
        {
            Err(io::Error::other("请使用绝对路径"))
        } else {
            action(path, &item)
        };
        match result {
            Ok(Some(target)) => affected_paths.push(display(&target)),
            Ok(None) => continue,
            Err(e) => {
                return Ok(FileOperationResult {
                    ok: false,
                    affected_paths,
                    error: Some(format!("{raw} — {e}")),
                    conflicts: vec![],
                })
            }
        }
    }
    Ok(FileOperationResult {
        ok: true,
        affected_paths,
        error: None,
        conflicts: vec![],
    })
}

pub(super) fn child(parent: &Path, name: &str) -> io::Result<PathBuf> {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if name.is_empty()
        || name.ends_with([' ', '.'])
        || name.contains(['<', '>', ':', '"', '/', '\\', '|', '?', '*'])
        || name.chars().any(char::is_control)
        || matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        || stem
            .strip_prefix("COM")
            .or_else(|| stem.strip_prefix("LPT"))
            .is_some_and(|s| {
                matches!(
                    s,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
    {
        return Err(io::Error::other("无效的 Windows 文件名"));
    }
    Ok(parent.join(name))
}

fn parent(path: &Path) -> io::Result<&Path> {
    path.parent()
        .ok_or_else(|| io::Error::other("不能操作根目录"))
}

// No MOVEFILE_REPLACE_EXISTING or MOVEFILE_COPY_ALLOWED. A collision must
// fail atomically, and only a volume boundary should trigger our fallback.
pub(crate) fn rename(src: &Path, dst: &Path) -> io::Result<()> {
    let from = windows::wide(src)?;
    let to = windows::wide(dst)?;
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

pub(super) fn rename_entry(src: &Path, name: &str) -> io::Result<PathBuf> {
    let target = child(parent(src)?, name)?;
    rename(src, &target)?;
    Ok(target)
}

pub(super) fn delete(path: &Path, to_trash: bool) -> io::Result<PathBuf> {
    parent(path)?;
    let meta = fs::symlink_metadata(path)?;
    if to_trash {
        trash::delete(path).map_err(io::Error::other)?
    } else if !meta.is_dir() {
        fs::remove_file(path)?
    } else if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        fs::remove_dir(path)?
    } else {
        fs::remove_dir_all(path)?
    }
    Ok(path.into())
}

fn target_name(src: &Path, dest: &Path, dir: bool) -> io::Result<PathBuf> {
    let name = src
        .file_name()
        .ok_or_else(|| io::Error::other("缺少文件名"))?;
    let mut target = dest.join(name);
    let stem = if dir {
        name
    } else {
        src.file_stem().unwrap_or(name)
    };
    let mut n = 1;
    loop {
        match fs::symlink_metadata(&target) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(target),
            Err(e) => return Err(e),
            Ok(_) => {}
        }
        let mut next = stem.to_owned();
        next.push(" - 副本");
        if n > 1 {
            next.push(format!(" ({n})"))
        }
        if !dir {
            if let Some(ext) = src.extension() {
                next.push(".");
                next.push(ext)
            }
        }
        target = dest.join(next);
        n += 1;
    }
}

// Record only successfully copied items in postorder. Never recursively
// delete the source tree, which could now contain newly created files.
fn copy_tree(
    src: &Path,
    dst: &Path,
    mut cleanup: Option<&mut Vec<(PathBuf, bool)>>,
) -> io::Result<()> {
    let meta = fs::symlink_metadata(src)?;
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::other(format!(
            "不支持递归复制重解析点 {}",
            src.display()
        )));
    }
    if meta.is_dir() {
        fs::create_dir(dst)?;
        for item in fs::read_dir(src)? {
            let item = item?;
            copy_tree(
                &item.path(),
                &dst.join(item.file_name()),
                cleanup.as_deref_mut(),
            )?;
        }
    } else {
        let from = windows::wide(src)?;
        let to = windows::wide(dst)?;
        if unsafe { CopyFileW(from.as_ptr(), to.as_ptr(), 1) } == 0 {
            return Err(io::Error::last_os_error());
        }
    }
    if let Some(items) = cleanup {
        items.push((src.into(), meta.is_dir()))
    }
    Ok(())
}

pub(super) fn local_stamp() -> String {
    let mut now = windows_sys::Win32::Foundation::SYSTEMTIME::default();
    unsafe { windows_sys::Win32::System::SystemInformation::GetLocalTime(&mut now) };
    format!(
        "{:04}{:02}{:02}_{:02}{:02}{:02}",
        now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond
    )
}

pub(super) async fn transfer_many(
    sources: Vec<String>,
    destination: String,
    moving: bool,
    auto_rename: bool,
) -> Result<FileOperationResult, String> {
    let stamp = auto_rename.then(local_stamp);
    blocking(move || {
        transfer_batch(
            sources,
            Path::new(&destination),
            moving,
            stamp.as_deref(),
            false,
        )
    })
    .await
}

pub(super) fn rename_selected(
    paths: Vec<String>,
    directory: &Path,
) -> io::Result<FileOperationResult> {
    if paths.is_empty() || !directory.is_absolute() || !directory.is_dir() {
        return Err(io::Error::other("请选择当前目录中的文件"));
    }
    for raw in &paths {
        let path = Path::new(raw);
        if parent(path)? != directory || !fs::symlink_metadata(path)?.is_file() {
            return Err(io::Error::other(format!(
                "只能更名当前目录中的普通文件：{raw}"
            )));
        }
    }
    transfer_batch(paths, directory, true, Some(&local_stamp()), false)
}

pub(super) fn transfer_batch(
    sources: Vec<String>,
    dest: &Path,
    moving: bool,
    stamp: Option<&str>,
    images_only: bool,
) -> io::Result<FileOperationResult> {
    let eligible = |path: &Path| !images_only || classify(path, false).0 == "image";
    // Folders retain their entire structure. Only top-level files use the sequence.
    let numbered = stamp.is_some()
        && sources
            .iter()
            .filter(|s| eligible(Path::new(s)) && Path::new(s).is_file())
            .nth(1)
            .is_some();
    let mut next = usize::from(numbered);
    let mut conflicts = Vec::new();
    let mut result = run_batch(sources, String::as_str, |src, _| {
        let named = stamp.is_some() && eligible(src) && !fs::symlink_metadata(src)?.is_dir();
        if !named {
            if moving {
                return move_entry(src, dest).map(Some);
            }
            return conflicts::copy(src, dest, None, &mut conflicts);
        }
        let stamp = stamp.unwrap();
        parent(src)?;
        if !dest.is_absolute() || !dest.is_dir() {
            return Err(io::Error::other("目标必须是有效目录"));
        }
        loop {
            let mut name = std::ffi::OsString::from(stamp);
            if next != 0 {
                name.push(format!("_{next:03}"));
            }
            next += 1;
            if let Some(ext) = src.extension() {
                name.push(".");
                name.push(ext);
            }
            let target = dest.join(name);
            if fs::symlink_metadata(&target).is_ok() {
                continue;
            }
            // The OS also refuses overwrites if another drop races our check.
            match transfer_to(src, target, moving) {
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                other => return other.map(Some),
            }
        }
    })?;
    result.conflicts = conflicts;
    Ok(result)
}

pub(super) fn move_entry(src: &Path, dest: &Path) -> io::Result<PathBuf> {
    let base = parent(src)?;
    if !dest.is_absolute() || !dest.is_dir() {
        return Err(io::Error::other("目标必须是有效目录"));
    }
    let meta = fs::symlink_metadata(src)?;
    let resolved = dest.canonicalize()?;
    if base.canonicalize()? == resolved {
        return Ok(src.into());
    }
    if meta.is_dir() && resolved.starts_with(src.canonicalize()?) {
        return Err(io::Error::other("不能将文件夹放入自身或其子目录"));
    }
    let target = target_name(src, dest, meta.is_dir())?;
    transfer_to(src, target, true)
}

fn transfer_to(src: &Path, target: PathBuf, moving: bool) -> io::Result<PathBuf> {
    if moving {
        match rename(src, &target) {
            Ok(()) => return Ok(target),
            Err(e) if e.raw_os_error() == Some(ERROR_NOT_SAME_DEVICE as i32) => {}
            Err(e) => return Err(e),
        }
    }
    let mut cleanup = Vec::new();
    copy_tree(src, &target, moving.then_some(&mut cleanup))?;
    for (path, dir) in cleanup {
        if dir {
            fs::remove_dir(path)?
        } else {
            fs::remove_file(path)?
        }
    }
    Ok(target)
}
