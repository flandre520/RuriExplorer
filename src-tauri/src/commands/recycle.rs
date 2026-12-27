use super::*;
use trash::os_limited::{list, metadata, restore_all};

// Keep shell identifiers opaque. They must never be used as filesystem paths.
fn key(item: &trash::TrashItem) -> String {
    format!("recycle:{}", item.id.to_string_lossy())
}

pub(super) fn listing(path: String) -> io::Result<DirectoryListing> {
    let start = Instant::now();
    let mut entries = Vec::new();
    for item in list().map_err(io::Error::other)? {
        let info = metadata(&item).map_err(io::Error::other)?;
        let is_dir = info.size.entries().is_some();
        let original = item.original_path();
        let (kind, extension) = classify(&original, is_dir);
        let deleted = item.time_deleted * 1000;
        entries.push(FileEntry {
            id: key(&item),
            path: key(&item),
            name: item.name.to_string_lossy().into_owned(),
            original_path: Some(display(&original)),
            kind: kind.into(),
            extension,
            size: info.size.size().unwrap_or(0),
            modified_at: deleted,
            created_at: deleted,
            is_dir,
            is_hidden: false,
            is_readonly: true,
            child_count: info.size.entries().and_then(|n| n.try_into().ok()),
            thumbnail_url: None,
        });
    }
    windows::sort_by_name(&mut entries);
    Ok(DirectoryListing {
        path,
        parent_path: None,
        total_count: entries.len(),
        entries,
        elapsed_ms: start.elapsed().as_millis() as u64,
    })
}

pub(super) fn restore(id: &str) -> io::Result<()> {
    let item = list()
        .map_err(io::Error::other)?
        .into_iter()
        .find(|item| key(item) == id)
        .ok_or_else(|| io::Error::other("该项目已不在回收站，请刷新"))?;
    if item.original_path().try_exists()? {
        return Err(io::Error::other("原位置已有同名项目，未还原"));
    }
    restore_all([item]).map_err(io::Error::other)
}
