//! After confirmation, handle each eligible file as we encounter it.
//! Keep directory work and a small progress snapshot, never a file inventory.
use super::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::Duration,
};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_SYSTEM,
};

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Action {
    Flatten,
    Expire {
        days: u32,
        recursive: bool,
        permanent: bool,
    },
}

#[derive(Clone, Default, Serialize)]
pub struct Progress {
    checked: usize,
    count: usize,
    bytes: u64,
    skipped: usize,
    errors: Vec<String>,
    current: String,
    done: bool,
    stopped: bool,
    failure: Option<String>,
}

impl Progress {
    fn skip(&mut self, path: &Path, error: impl std::fmt::Display) {
        self.skipped += 1;
        if self.errors.len() < 4 {
            self.errors.push(format!("{} — {error}", path.display()));
        }
    }
}

fn special(meta: &fs::Metadata) -> bool {
    meta.file_attributes() & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_SYSTEM) != 0
}

fn move_up(root: &Path, source: &Path, relative: &Path, stop: &AtomicBool) -> io::Result<()> {
    let name = relative
        .to_str()
        .ok_or_else(|| io::Error::other("文件名无法转换"))?
        .replace(['\\', '/'], "_");
    let stem = Path::new(&name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&name);
    let ext = &name[stem.len()..];
    let mut candidate = name.clone();
    let mut counter = 1;
    loop {
        if stop.load(Ordering::Relaxed) {
            return Err(io::Error::other("已停止"));
        }
        if candidate.encode_utf16().count() > 255 {
            return Err(io::Error::other("合并后的文件名超过 255 个字符"));
        }
        let target = operations::child(root, &candidate)?;
        // MoveFileEx without REPLACE_EXISTING also handles a concurrent collision.
        match operations::rename(source, &target) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists || target.exists() => {
                candidate = format!("{stem}_{counter}{ext}");
                counter += 1;
            }
            result => return result,
        }
    }
}

fn process_file(
    root: &Path,
    source: &Path,
    relative: &Path,
    original: &fs::Metadata,
    action: Action,
    stop: &AtomicBool,
) -> io::Result<()> {
    let meta = fs::symlink_metadata(source)?;
    if !meta.is_file()
        || special(&meta)
        || meta.last_write_time() != original.last_write_time()
        || meta.creation_time() != original.creation_time()
        || meta.len() != original.len()
        || !source.canonicalize()?.starts_with(root)
    {
        return Err(io::Error::other("文件已变化"));
    }
    if stop.load(Ordering::Relaxed) {
        return Err(io::Error::other("已停止"));
    }
    match action {
        Action::Flatten => move_up(root, source, relative, stop),
        Action::Expire {
            permanent: false, ..
        } => trash::delete(source).map_err(io::Error::other),
        Action::Expire {
            permanent: true, ..
        } => fs::remove_file(source),
    }
}

fn run(
    path: &Path,
    action: Action,
    stop: &AtomicBool,
    now: SystemTime,
    progress: &mut Progress,
    mut publish: impl FnMut(&Progress),
) -> io::Result<()> {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        || path.to_string_lossy().starts_with(r"\\.\")
    {
        return Err(io::Error::other("请选择有效的文件夹"));
    }
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::other("请打开实际文件夹后再操作"));
    }
    let (cutoff, recursive) = match action {
        Action::Flatten => (None, true),
        Action::Expire {
            days, recursive, ..
        } => {
            if !(1..=365000).contains(&days) {
                return Err(io::Error::other("请输入 1 至 365000 之间的整天数"));
            }
            let limit = now
                .checked_sub(Duration::from_secs(u64::from(days) * 86400))
                .ok_or_else(|| io::Error::other("天数超出系统时间范围"))?;
            (Some(limit), recursive)
        }
    };
    let root = path.canonicalize()?;
    let mut stack = vec![root.clone()];
    let mut last = Instant::now();
    'dirs: while let Some(dir) = stack.pop() {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        if dir != root && !fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir() && !special(&m)) {
            progress.skip(&dir, "目录已变化");
            continue;
        }
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if dir == root => return Err(e),
            Err(e) => {
                progress.skip(&dir, e);
                continue;
            }
        };
        for entry in entries {
            if stop.load(Ordering::Relaxed) {
                break 'dirs;
            }
            let entry = match entry {
                Ok(entry) => entry,
                Err(e) => {
                    progress.skip(&dir, e);
                    continue;
                }
            };
            let source = entry.path();
            let relative = source.strip_prefix(&root).map_err(io::Error::other)?;
            if last.elapsed() >= Duration::from_millis(150) {
                progress.current = display(relative);
                publish(progress);
                last = Instant::now();
            }
            let meta = match entry.metadata() {
                Ok(meta) => meta,
                Err(e) => {
                    progress.skip(relative, e);
                    continue;
                }
            };
            if special(&meta) {
                progress.skip(relative, "系统文件或链接");
                continue;
            }
            if meta.is_dir() {
                if recursive {
                    stack.push(source);
                }
                continue;
            }
            if !meta.is_file() || (cutoff.is_none() && dir == root) {
                continue;
            }
            progress.checked += 1;
            if let Some(limit) = cutoff {
                match meta.modified() {
                    Ok(t) if t < limit => {}
                    Ok(_) => continue,
                    Err(e) => {
                        progress.skip(relative, e);
                        continue;
                    }
                }
            }
            if meta.created().is_ok_and(|created| created > now) {
                progress.skip(relative, "任务启动后新建的文件");
                continue;
            }
            match process_file(&root, &source, relative, &meta, action, stop) {
                Ok(()) => {
                    progress.count += 1;
                    progress.bytes += meta.len();
                }
                Err(_) if stop.load(Ordering::Relaxed) => break 'dirs,
                Err(e) => progress.skip(relative, e),
            }
        }
    }
    progress.stopped = stop.load(Ordering::Relaxed);
    Ok(())
}

struct Job {
    path: String,
    action: Action,
    stop: AtomicBool,
    progress: Mutex<Progress>,
}

static NEXT_JOB: AtomicU64 = AtomicU64::new(1);
static JOBS: LazyLock<Mutex<HashMap<String, Arc<Job>>>> = LazyLock::new(Mutex::default);

fn job_for(window: &WebviewWindow) -> Result<Arc<Job>, String> {
    JOBS.lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .ok_or_else(|| "任务不存在".into())
}

#[tauri::command]
pub fn organize_progress(window: WebviewWindow) -> Result<serde_json::Value, String> {
    let job = job_for(&window)?;
    let progress = job.progress.lock().unwrap().clone();
    Ok(serde_json::json!({"path":job.path, "action":job.action, "progress":progress}))
}

#[tauri::command]
pub fn stop_organize(window: WebviewWindow) -> Result<(), String> {
    job_for(&window)?.stop.store(true, Ordering::Relaxed);
    Ok(())
}

pub fn shutdown(app: &tauri::AppHandle) {
    for (label, window) in app.webview_windows() {
        if label.starts_with("organize-") {
            if let Ok(job) = job_for(&window) {
                job.stop.store(true, Ordering::Relaxed);
            }
            let _ = window.destroy();
        }
    }
}

#[tauri::command]
pub async fn run_organize(
    window: WebviewWindow,
    path: String,
    action: Action,
) -> Result<Progress, String> {
    if window.label() != "main" {
        return Err("请在主窗口确认".into());
    }
    let now = SystemTime::now();
    let label = format!("organize-{}", NEXT_JOB.fetch_add(1, Ordering::Relaxed));
    let job = Arc::new(Job {
        path,
        action,
        stop: AtomicBool::new(false),
        progress: Mutex::default(),
    });
    {
        let mut jobs = JOBS.lock().unwrap();
        if jobs
            .values()
            .any(|j| j.path.eq_ignore_ascii_case(&job.path) && !j.progress.lock().unwrap().done)
        {
            return Err("此目录已有正在运行的整理任务".into());
        }
        jobs.insert(label.clone(), job.clone());
    }
    let title = if matches!(action, Action::Flatten) {
        "提取到当前目录"
    } else {
        "清理过期文件"
    };
    let progress_window =
        WebviewWindowBuilder::new(window.app_handle(), &label, WebviewUrl::default())
            .title(title)
            .inner_size(470., 318.)
            .min_inner_size(390., 285.)
            .center()
            .focused(false)
            .disable_drag_drop_handler()
            .build()
            .map_err(|e| {
                JOBS.lock().unwrap().remove(&label);
                format!("无法打开进度窗口，未执行操作。{e}")
            })?;
    let control = job.clone();
    progress_window.on_window_event(move |event| match event {
        tauri::WindowEvent::CloseRequested { api, .. }
            if !control.progress.lock().unwrap().done =>
        {
            api.prevent_close();
            control.stop.store(true, Ordering::Relaxed);
        }
        tauri::WindowEvent::Destroyed => {
            control.stop.store(true, Ordering::Relaxed);
            JOBS.lock().unwrap().remove(&label);
        }
        _ => {}
    });
    let worker = job.clone();
    let outcome = blocking(move || {
        let _job = file_job()?;
        let mut progress = Progress::default();
        let result = run(
            Path::new(&worker.path),
            action,
            &worker.stop,
            now,
            &mut progress,
            |snapshot| *worker.progress.lock().unwrap() = snapshot.clone(),
        );
        if let Err(e) = result {
            progress.failure = Some(e.to_string());
        }
        Ok(progress)
    })
    .await;
    let mut progress = outcome.unwrap_or_else(|e| Progress {
        failure: Some(e),
        ..Default::default()
    });
    progress.done = true;
    *job.progress.lock().unwrap() = progress.clone();
    Ok(progress)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::tests::Scratch;

    #[test]
    #[ignore = "requires built native frontend, tauri/custom-protocol and a Windows desktop"]
    fn progress_webview_reads_completed_task() {
        let mut context = tauri::generate_context!();
        let main = &mut context.config_mut().app.windows[0];
        main.visible = false;
        main.url = WebviewUrl::External("about:blank".parse().unwrap());
        let root = Scratch::new(&std::env::temp_dir());
        let file = root.0.join("sample.txt");
        fs::File::create(&file)
            .unwrap()
            .set_modified(UNIX_EPOCH + Duration::from_secs(1_600_000_000))
            .unwrap();
        let path = display(&root.0);
        let received = Arc::new(AtomicBool::new(false));
        let seen = received.clone();
        let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool =
            tauri::generate_handler![organize_progress, stop_organize];
        let app = tauri::Builder::default()
            .any_thread()
            .invoke_handler(move |invoke| {
                if invoke.message.command() == "organize_progress" {
                    let window = invoke.message.webview();
                    let jobs = JOBS.lock().unwrap();
                    if jobs
                        .get(window.label())
                        .is_some_and(|job| job.progress.lock().unwrap().done)
                    {
                        seen.store(true, Ordering::Release);
                    }
                }
                handler(invoke)
            })
            .setup(move |app| {
                let main = app.get_webview_window("main").unwrap();
                let handle = app.handle().clone();
                let check = received.clone();
                std::thread::spawn(move || {
                    let result = tauri::async_runtime::block_on(run_organize(
                        main,
                        path,
                        Action::Expire {
                            days: 90,
                            recursive: true,
                            permanent: true,
                        },
                    ));
                    for _ in 0..80 {
                        if check.load(Ordering::Acquire) {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    let ok = result.is_ok_and(|p| p.done && p.count == 1)
                        && check.load(Ordering::Acquire);
                    handle.exit(if ok { 0 } else { 1 });
                });
                Ok(())
            })
            .build(context)
            .unwrap();
        let code = app.run_return(|_, _| {});
        assert_eq!(code, 0);
        assert!(!file.exists());
    }
    fn execute(dir: &Path, action: Action, now: SystemTime) -> io::Result<Progress> {
        let mut progress = Progress::default();
        run(
            dir,
            action,
            &AtomicBool::new(false),
            now,
            &mut progress,
            |_| {},
        )?;
        Ok(progress)
    }

    #[test]
    fn flatten_does_not_overwrite_or_rename_top_level() -> io::Result<()> {
        let root = Scratch::new(&std::env::temp_dir());
        let dir = &root.0;
        fs::create_dir_all(dir.join(r"相册\旅行"))?;
        fs::write(dir.join("相册_旅行_a.JPG"), b"original")?;
        fs::write(dir.join(r"相册\旅行_a.jpg"), b"one")?;
        fs::write(dir.join(r"相册\旅行\a.jpg"), b"two")?;
        let result = execute(dir, Action::Flatten, SystemTime::now())?;
        assert_eq!((result.count, result.skipped), (2, 0));
        assert_eq!(fs::read(dir.join("相册_旅行_a.JPG"))?, b"original");
        assert!(dir.join("相册_旅行_a_1.jpg").exists());
        assert!(dir.join("相册_旅行_a_2.jpg").exists());
        assert!(dir.join(r"相册\旅行").is_dir());
        Ok(())
    }

    #[test]
    fn expire_uses_strict_cutoff_and_subdirectories() -> io::Result<()> {
        let root = Scratch::new(&std::env::temp_dir());
        let dir = &root.0;
        fs::create_dir_all(dir.join(r"子\孙"))?;
        let now = UNIX_EPOCH
            + Duration::from_secs(
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_secs()
                    + 60,
            );
        let threshold = now - Duration::from_secs(90 * 86400);
        let old = threshold - Duration::from_secs(10);
        for (name, time) in [
            ("old", old),
            (r"子\孙\old", old),
            ("boundary", threshold),
            ("recent", now),
        ] {
            fs::File::create(dir.join(name))?.set_modified(time)?;
        }
        let action = |days, recursive| Action::Expire {
            days,
            recursive,
            permanent: true,
        };
        assert!(execute(dir, action(0, true), now).is_err());
        assert_eq!(execute(dir, action(90, false), now)?.count, 1);
        assert!(dir.join(r"子\孙\old").exists());
        let done = execute(dir, action(90, true), now)?;
        assert_eq!((done.checked, done.count, done.skipped), (3, 1, 0));
        assert!(!dir.join(r"子\孙\old").exists());
        for name in ["boundary", "recent", r"子\孙"] {
            assert!(dir.join(name).exists());
        }
        Ok(())
    }

    #[test]
    fn stopping_preserves_remaining_files() -> io::Result<()> {
        let dir = Scratch::new(&std::env::temp_dir());
        let file = dir.0.join("old");
        fs::write(&file, b"still here")?;
        let mut progress = Progress::default();
        run(
            &dir.0,
            Action::Expire {
                days: 1,
                recursive: true,
                permanent: true,
            },
            &AtomicBool::new(true),
            SystemTime::now() + Duration::from_secs(3 * 86400),
            &mut progress,
            |_| {},
        )?;
        assert!(progress.stopped && file.exists() && progress.checked == 0);
        Ok(())
    }

    #[test]
    #[ignore = "recycles and restores one temporary test file on Windows"]
    fn expire_recycle_roundtrip() {
        let root = Scratch::new(&std::env::temp_dir());
        let path = root.0.join("过期验证.txt");
        fs::write(&path, b"temporary").unwrap();
        let action = Action::Expire {
            days: 90,
            recursive: false,
            permanent: false,
        };
        let result = execute(
            &root.0,
            action,
            SystemTime::now() + Duration::from_secs(91 * 86400),
        )
        .unwrap();
        assert_eq!(result.count, 1);
        assert!(!path.exists());
        let entry = trash::os_limited::list()
            .unwrap()
            .into_iter()
            .find(|item| item.original_path() == path)
            .unwrap();
        trash::os_limited::restore_all([entry]).unwrap();
        assert_eq!(fs::read(path).unwrap(), b"temporary");
    }
}
