use super::*;
use std::sync::atomic::{AtomicU64, Ordering};
use windows_sys::Win32::Storage::FileSystem::MOVEFILE_REPLACE_EXISTING;

fn revision(meta: &fs::Metadata) -> String {
    format!(
        "{}:{}:{}:{}",
        meta.creation_time(),
        meta.last_write_time(),
        meta.len(),
        meta.file_attributes()
    )
}

fn conflict(
    src: &Path,
    target: &Path,
    input: &fs::Metadata,
    existing: &fs::Metadata,
) -> io::Result<CopyConflict> {
    // A dangling link at the destination can still be skipped or renamed around.
    let same_file = if src == target {
        Some(true)
    } else {
        src.canonicalize()
            .ok()
            .zip(target.canonicalize().ok())
            .map(|(a, b)| a == b)
    };
    let ordinary =
        |m: &fs::Metadata| m.is_file() && m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0;
    let suggestion = target_name(target, parent(target)?, input.is_dir())?;
    Ok(CopyConflict {
        source: display(src),
        target: display(target),
        suggested_name: suggestion
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned(),
        source_size: input.is_file().then(|| input.len()),
        target_size: existing.is_file().then(|| existing.len()),
        source_modified: timestamp(input.modified()),
        target_modified: timestamp(existing.modified()),
        same_file: same_file == Some(true),
        can_overwrite: same_file == Some(false)
            && ordinary(input)
            && ordinary(existing)
            && !existing.permissions().readonly(),
        revision: revision(existing),
    })
}

// Copy fully before replacing the destination. Never truncate the previous file
// on a failed read, full disk, or access error.
fn replace(src: &Path, target: &Path, expected: &str) -> io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dest = parent(target)?;
    let from = windows::wide(src)?;
    let staging = loop {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = dest.join(format!(".ruri-copy-{}-{id}.tmp", std::process::id()));
        if path == target {
            continue;
        }
        let to = windows::wide(&path)?;
        if unsafe { CopyFileW(from.as_ptr(), to.as_ptr(), 1) } != 0 {
            break path;
        }
        let err = io::Error::last_os_error();
        if err.kind() != io::ErrorKind::AlreadyExists {
            return Err(err);
        }
    };
    let result = (|| {
        if revision(&fs::symlink_metadata(target)?) != expected {
            return Err(io::Error::other("复制期间目标文件已变化，已停止覆盖"));
        }
        let from = windows::wide(&staging)?;
        let to = windows::wide(target)?;
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_REPLACE_EXISTING) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&staging);
    }
    result
}

pub(super) fn copy(
    src: &Path,
    dest: &Path,
    decision: Option<&CopyDecision>,
    pending: &mut Vec<CopyConflict>,
) -> io::Result<Option<PathBuf>> {
    if !dest.is_absolute()
        || dest
            .components()
            .any(|c| c == std::path::Component::ParentDir)
        || !dest.is_dir()
    {
        return Err(io::Error::other("目标必须是有效目录"));
    }
    let input = fs::symlink_metadata(src)?;
    if input.is_dir() && dest.canonicalize()?.starts_with(src.canonicalize()?) {
        return Err(io::Error::other("不能将文件夹放入自身或其子目录"));
    }
    let name = src
        .file_name()
        .ok_or_else(|| io::Error::other("不能操作根目录"))?;
    let target = match decision {
        Some(CopyDecision {
            choice: CopyChoice::Rename { name: Some(name) },
            ..
        }) => child(dest, name)?,
        Some(CopyDecision {
            choice: CopyChoice::Rename { name: None },
            target,
            ..
        }) => target_name(Path::new(target), dest, input.is_dir())?,
        Some(decision) => PathBuf::from(&decision.target),
        None => dest.join(name),
    };
    match fs::symlink_metadata(&target) {
        Ok(existing) => {
            let item = conflict(src, &target, &input, &existing)?;
            if let Some(CopyDecision {
                choice: CopyChoice::Overwrite { revision },
                ..
            }) = decision
            {
                if item.can_overwrite && item.revision == *revision {
                    replace(src, &target, revision)?;
                    return Ok(Some(target));
                }
            }
            // New collisions and stale choices must be approved again.
            pending.push(item);
            Ok(None)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            match transfer_to(src, target.clone(), false) {
                // A second paste can win the race after the initial name check.
                Err(e) if input.is_file() && e.kind() == io::ErrorKind::AlreadyExists => {
                    pending.push(conflict(
                        src,
                        &target,
                        &input,
                        &fs::symlink_metadata(&target)?,
                    )?);
                    Ok(None)
                }
                result => result.map(Some),
            }
        }
        Err(e) => Err(e),
    }
}

pub(in crate::commands) fn resolve(
    decisions: Vec<CopyDecision>,
) -> io::Result<FileOperationResult> {
    let mut conflicts = Vec::new();
    let mut result = run_batch(
        decisions,
        |item| &item.source,
        |source, item| {
            let target = Path::new(&item.target);
            let dest = parent(target)?;
            let name = target
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or_else(|| io::Error::other("无效文件名"))?;
            child(dest, name)?;
            copy(source, dest, Some(item), &mut conflicts)
        },
    )?;
    result.conflicts = conflicts;
    Ok(result)
}
