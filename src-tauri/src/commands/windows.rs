use super::*;
use notify::{RecursiveMode, Watcher};
use std::{
    collections::{HashMap, HashSet},
    os::windows::ffi::OsStrExt,
    process::Command,
    ptr::{null, null_mut},
    sync::{mpsc, LazyLock, Mutex},
    time::Duration,
};
use tauri::Emitter;
use windows_sys::Win32::{
    Storage::FileSystem::*,
    System::WindowsProgramming::{DRIVE_FIXED, DRIVE_REMOTE, DRIVE_REMOVABLE},
    UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
};

pub(super) fn wide(path: &Path) -> io::Result<Vec<u16>> {
    let mut units: Vec<_> = path.as_os_str().encode_wide().collect();
    if units.contains(&0) {
        return Err(io::Error::other("无效路径"));
    }
    units.push(0);
    Ok(units)
}

// Prepare UTF-16 only once per name, then compare in memory on the listing
// worker. No individual file lookups or round trips to the WebView are needed.
pub(super) fn sort_by_name(entries: &mut Vec<FileEntry>) {
    use ::windows::{core::HSTRING, Win32::UI::Shell::StrCmpLogicalW};
    let mut keyed: Vec<_> = entries
        .drain(..)
        .map(|entry| (HSTRING::from(&entry.name), entry))
        .collect();
    keyed.sort_unstable_by(|(a, left), (b, right)| {
        right
            .is_dir
            .cmp(&left.is_dir)
            .then_with(|| unsafe { StrCmpLogicalW(a, b) }.cmp(&0))
            .then_with(|| left.name.cmp(&right.name))
            .then_with(|| left.path.cmp(&right.path))
    });
    entries.extend(keyed.into_iter().map(|(_, entry)| entry));
}

pub(super) fn drives() -> io::Result<Vec<DriveInfo>> {
    let mask = unsafe { GetLogicalDrives() };
    if mask == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut result = vec![];
    for i in 0..26 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let mount_point = format!("{}:\\", (b'A' + i) as char);
        let root = wide(Path::new(&mount_point))?;
        let mut buf = [0u16; 261];
        let (mut available_bytes, mut total_bytes) = (0, 0);
        // An empty removable drive can still be listed without volume information.
        let drive_type = unsafe {
            GetDiskFreeSpaceExW(
                root.as_ptr(),
                &mut available_bytes,
                &mut total_bytes,
                null_mut(),
            );
            GetVolumeInformationW(
                root.as_ptr(),
                buf.as_mut_ptr(),
                buf.len() as u32,
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
                0,
            );
            match GetDriveTypeW(root.as_ptr()) {
                DRIVE_FIXED => "fixed",
                DRIVE_REMOVABLE => "removable",
                DRIVE_REMOTE => "network",
                _ => "unknown",
            }
        };
        let label = String::from_utf16_lossy(buf.split(|c| *c == 0).next().unwrap_or_default());
        result.push(DriveInfo {
            id: mount_point.clone(),
            label: if label.is_empty() {
                mount_point[..2].into()
            } else {
                label
            },
            mount_point,
            total_bytes,
            available_bytes,
            drive_type: drive_type.into(),
        });
    }
    Ok(result)
}

#[derive(serde::Deserialize)]
#[serde(untagged)]
enum Pin {
    Path(PathBuf),
    Named {
        path: PathBuf,
        label: Option<String>,
    },
}

pub(super) fn path_key(path: &str) -> String {
    path.trim_end_matches(['\\', '/'])
        .replace('/', "\\")
        .to_lowercase()
}

fn shell_shortcuts(
    shell: Option<Vec<(String, String, bool)>>,
    seen: &mut HashSet<String>,
) -> Vec<QuickAccessItem> {
    let mut defaults = vec![];
    for (icon, label, path) in [
        ("desktop", "桌面", dirs::desktop_dir()),
        ("downloads", "下载", dirs::download_dir()),
        ("documents", "文档", dirs::document_dir()),
        ("pictures", "图片", dirs::picture_dir()),
        ("music", "音乐", dirs::audio_dir()),
        ("videos", "视频", dirs::video_dir()),
    ] {
        if let Some(path) = path {
            defaults.push(QuickAccessItem {
                id: format!("qa-{icon}"),
                label: label.into(),
                path: display(&path),
                icon: icon.into(),
                pinned: false,
            })
        }
    }
    let Some(folders) = shell else {
        defaults.retain(|item| seen.insert(path_key(&item.path)));
        return defaults;
    };
    let mut items = vec![];
    for (path, label, pinned) in folders {
        // Explorer mixes frequent visits with pins. Filter before deduplication
        // so a suggestion cannot hide a later pin or a local favorite.
        if !pinned {
            continue;
        }
        let key = path_key(&path);
        if !seen.insert(key.clone()) {
            continue;
        }
        if let Some(known) = defaults.iter().find(|item| path_key(&item.path) == key) {
            items.push(QuickAccessItem {
                pinned,
                ..known.clone()
            });
        } else {
            let recycle = path.eq_ignore_ascii_case(explorer::RECYCLE_BIN);
            items.push(QuickAccessItem {
                id: format!("shell-{key}"),
                label,
                path,
                icon: if recycle { "recycle" } else { "folder" }.into(),
                pinned,
            });
        }
    }
    items
}

pub(super) fn quick_access() -> io::Result<Vec<QuickAccessItem>> {
    let mut seen = HashSet::new();
    let mut items = shell_shortcuts(explorer::folders().ok(), &mut seen);
    if let Some(data) = dirs::data_dir() {
        let bytes = match fs::read(data.join("RuriExplorer/pins.json")) {
            Ok(b) => b,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(items),
            Err(e) => return Err(e),
        };
        for pin in serde_json::from_slice::<Vec<Pin>>(&bytes)? {
            let (path, label) = match pin {
                Pin::Path(p) => (p, None),
                Pin::Named { path, label } => (path, label),
            };
            if !path.is_absolute() {
                continue;
            }
            let raw = display(&path);
            if !seen.insert(path_key(&raw)) {
                continue;
            }
            let label = label.unwrap_or_else(|| {
                path.file_name()
                    .map(|v| v.to_string_lossy().into_owned())
                    .unwrap_or_else(|| raw.clone())
            });
            items.push(QuickAccessItem {
                id: format!("pin-{raw}"),
                label,
                path: raw,
                icon: "star".into(),
                // Legacy local favorites aren't necessarily pinned in Windows.
                pinned: false,
            })
        }
    }
    Ok(items)
}

#[test]
fn quick_access_ignores_frequent_folders_before_deduplication() {
    let mut seen = HashSet::new();
    let entries = vec![
        (r"D:\Recent".into(), "常用目录".into(), false),
        (r"d:\work\".into(), "自动推荐".into(), false),
        (r"D:\Photos".into(), "照片".into(), true),
        (r"D:\Work".into(), "工作".into(), true),
        (r"d:\photos".into(), "重复".into(), true),
        (explorer::RECYCLE_BIN.into(), "回收站".into(), true),
    ];
    let items = shell_shortcuts(Some(entries), &mut seen);
    let labels: Vec<_> = items.iter().map(|item| item.label.as_str()).collect();
    assert_eq!(labels, ["照片", "工作", "回收站"]);
    assert_eq!(items[2].icon, "recycle");
    assert!(!seen.contains(&path_key(r"D:\Recent")));
    let unpinned = vec![(r"D:\Work".into(), "工作".into(), false)];
    assert!(shell_shortcuts(Some(unpinned), &mut HashSet::new()).is_empty());
}

pub(super) fn open(path: &Path) -> io::Result<()> {
    fs::metadata(path)?;
    let file = wide(&std::path::absolute(path)?)?;
    let code = unsafe {
        ShellExecuteW(
            null_mut(),
            null(),
            file.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    } as isize;
    if code <= 32 {
        return Err(io::Error::other(format!(
            "无法打开文件 (ShellExecuteW {code})"
        )));
    }
    Ok(())
}

pub(super) fn terminal(path: &Path) -> io::Result<()> {
    if !path.is_absolute() || !path.is_dir() {
        return Err(io::Error::other("无效的终端目录"));
    }
    // Pass the working directory through the OS, keeping user input out of WT's command syntax.
    if Command::new("wt.exe")
        .args(["-d", "."])
        .current_dir(path)
        .spawn()
        .is_err()
    {
        Command::new("powershell.exe")
            .arg("-NoExit")
            .current_dir(path)
            .spawn()?;
    }
    Ok(())
}

// All tabs showing the same path share one native watcher. The last tab
// drops it, disconnecting the channel and stopping the debounce worker.
#[derive(Default)]
pub(super) struct DirectoryWatches(HashMap<String, (notify::RecommendedWatcher, usize)>);

impl DirectoryWatches {
    pub(super) fn update(
        &mut self,
        path: String,
        remove: bool,
        emit: impl Fn() + Send + 'static,
    ) -> io::Result<()> {
        if let Some((_, users)) = self.0.get_mut(&path) {
            if !remove {
                *users += 1;
            } else if *users > 1 {
                *users -= 1;
            } else {
                self.0.remove(&path);
            }
        } else if !remove {
            let watcher = start_watcher(Path::new(&path), emit)?;
            self.0.insert(path, (watcher, 1));
        }
        Ok(())
    }
}

static WATCHERS: LazyLock<Mutex<DirectoryWatches>> = LazyLock::new(Mutex::default);

pub(super) fn watch(window: tauri::WebviewWindow, path: String, remove: bool) -> io::Result<()> {
    let mut active = WATCHERS
        .lock()
        .map_err(|_| io::Error::other("监听器不可用"))?;
    let watched = path.clone();
    active.update(path, remove, move || {
        let _ = window.emit("fs-changed", serde_json::json!({"path":watched}));
    })
}

pub(super) fn start_watcher(
    path: &Path,
    emit: impl Fn() + Send + 'static,
) -> io::Result<notify::RecommendedWatcher> {
    let (tx, rx) = mpsc::sync_channel(1);
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if !matches!(event, Ok(ref e) if e.kind.is_access()) {
            let _ = tx.try_send(());
        }
    })
    .map_err(io::Error::other)?;
    watcher
        .watch(path, RecursiveMode::NonRecursive)
        .map_err(io::Error::other)?;
    std::thread::Builder::new().spawn(move || {
        while rx.recv().is_ok() {
            loop {
                match rx.recv_timeout(Duration::from_millis(150)) {
                    Ok(()) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                }
            }
            emit();
        }
    })?;
    Ok(watcher)
}
