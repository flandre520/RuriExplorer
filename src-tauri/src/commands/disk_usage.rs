//! Read-only directory snapshots. The WebView only receives a page of children
//! and a bounded treemap, even when a volume contains millions of files.
use super::*;
use serde::Serialize;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::Duration,
};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;

const PAGE: usize = 100;
const TILES: usize = 64;

#[derive(Default, Clone, Copy, Serialize)]
struct Totals {
    bytes: u64,
    files: u64,
    folders: u64,
    skipped: u64,
}

impl Totals {
    fn since(self, start: Self) -> Self {
        Self {
            bytes: self.bytes - start.bytes,
            files: self.files - start.files,
            folders: self.folders - start.folders,
            skipped: self.skipped - start.skipped,
        }
    }
}

#[derive(Clone, Serialize)]
struct Item {
    name: Box<str>,
    bytes: u64,
    folder: Option<usize>,
}

fn rank(a: &Item, b: &Item) -> std::cmp::Ordering {
    b.bytes.cmp(&a.bytes).then_with(|| a.name.cmp(&b.name))
}

#[derive(Default)]
struct Folder {
    parent: usize,
    name: Box<str>,
    items: Vec<Item>,
    total: Totals,
}

struct Tree(Vec<Folder>);

#[derive(Clone, Serialize)]
struct Tile {
    #[serde(flatten)]
    item: Item,
    children: Vec<Item>,
}

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Report {
    path: String,
    total: Totals,
    count: usize,
    page_size: usize,
    rows: Vec<Item>,
    tiles: Vec<Tile>,
    current: String,
    done: bool,
    stopped: bool,
    error: Option<String>,
}

impl Tree {
    fn path(&self, id: usize) -> PathBuf {
        let mut names = vec![];
        let mut next = id;
        while next != 0 {
            names.push(self.0[next].name.as_ref());
            next = self.0[next].parent;
        }
        let mut path = PathBuf::from(self.0[0].name.as_ref());
        path.extend(names.into_iter().rev());
        path
    }

    fn report(&self, id: usize, page: usize, running: Option<&Path>) -> Result<Report, String> {
        let dir = self.0.get(id).ok_or("找不到此目录")?;
        let offset = page.checked_mul(PAGE).ok_or("页码无效")?;
        let mut report = Report {
            path: display(&self.path(id)),
            count: dir.items.len(),
            page_size: PAGE,
            total: dir.total,
            done: running.is_none(),
            ..Report::default()
        };
        if let Some(current) = running {
            // The root is still unsorted. Retain only the largest items for live updates.
            report.current = display(current);
            let mut top: Vec<_> = dir.items.iter().collect();
            if top.len() > PAGE {
                top.select_nth_unstable_by(PAGE, |a, b| rank(a, b));
                top.truncate(PAGE);
            }
            top.sort_unstable_by(|a, b| rank(a, b));
            report.rows = top.into_iter().cloned().collect();
        } else {
            report.rows = dir.items.iter().skip(offset).take(PAGE).cloned().collect();
        }
        let tiles = if running.is_some() {
            &report.rows
        } else {
            &dir.items
        };
        report.tiles = tiles
            .iter()
            .take(TILES)
            .take_while(|item| item.bytes > 0)
            .map(|item| {
                let children = item
                    .folder
                    .filter(|_| running.is_none())
                    .map(|child| {
                        self.0[child]
                            .items
                            .iter()
                            .take(16)
                            .take_while(|i| i.bytes > 0)
                            .cloned()
                            .collect()
                    })
                    .unwrap_or_default();
                Tile {
                    item: item.clone(),
                    children,
                }
            })
            .collect();
        Ok(report)
    }
}

struct Frame {
    id: usize,
    entries: fs::ReadDir,
    start: Totals,
}

fn scan(root: &Path, stop: &AtomicBool, mut publish: impl FnMut(Report)) -> io::Result<Tree> {
    let meta = fs::symlink_metadata(root)?;
    if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::other(
            "请选择实际文件夹或磁盘，不能分析链接或目录联接",
        ));
    }
    let mut path = root.to_owned();
    let mut total = Totals::default();
    let mut stack = vec![Frame {
        id: 0,
        entries: fs::read_dir(root)?,
        start: total,
    }];
    let mut tree = Tree(vec![Folder {
        name: display(root).into(),
        ..Folder::default()
    }]);
    let mut last = Instant::now();
    // Iterative depth-first traversal. A frame owns just one directory iterator,
    // and the completed subtree's byte count is folded into its parent once.
    while !stack.is_empty() {
        let stopped = stop.load(Ordering::Relaxed);
        if !stopped && last.elapsed() >= Duration::from_millis(250) {
            if let Some(child) = stack.get(1) {
                tree.0[0].items.last_mut().unwrap().bytes = total.bytes - child.start.bytes;
            }
            tree.0[0].total = total;
            publish(tree.report(0, 0, Some(&path)).map_err(io::Error::other)?);
            last = Instant::now();
        }
        let frame = stack.last_mut().unwrap();
        let id = frame.id;
        let next = if stopped { None } else { frame.entries.next() };
        let Some(entry) = next else {
            let size = total.since(frame.start);
            let dir = &mut tree.0[id];
            dir.total = size;
            dir.items.sort_unstable_by(rank);
            stack.pop();
            if let Some(parent) = stack.last() {
                tree.0[parent.id].items.last_mut().unwrap().bytes = size.bytes;
                path.pop();
            }
            continue;
        };
        let Ok(entry) = entry else {
            total.skipped += 1;
            continue;
        };
        let Ok(meta) = entry.metadata() else {
            total.skipped += 1;
            continue;
        };
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            total.skipped += 1;
            continue;
        }
        let name: Box<str> = entry.file_name().to_string_lossy().into();
        if meta.is_dir() {
            let Ok(entries) = fs::read_dir(entry.path()) else {
                total.skipped += 1;
                continue;
            };
            let child = tree.0.len();
            total.folders += 1;
            path.push(entry.file_name());
            tree.0.push(Folder {
                name: name.clone(),
                parent: id,
                ..Folder::default()
            });
            tree.0[id].items.push(Item {
                name,
                bytes: 0,
                folder: Some(child),
            });
            stack.push(Frame {
                id: child,
                entries,
                start: total,
            });
        } else if meta.is_file() {
            total.bytes = total.bytes.saturating_add(meta.len());
            total.files += 1;
            tree.0[id].items.push(Item {
                name,
                bytes: meta.len(),
                folder: None,
            });
        }
    }
    Ok(tree)
}

enum State {
    Running(Report),
    Complete(Arc<Tree>, bool),
    Failed(String),
}

struct Job {
    root: PathBuf,
    stop: AtomicBool,
    state: Mutex<State>,
}

impl Job {
    fn start(self: &Arc<Self>) {
        let job = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let result = scan(&job.root, &job.stop, |progress| {
                *job.state.lock().unwrap() = State::Running(progress);
            });
            *job.state.lock().unwrap() = match result {
                Ok(tree) => State::Complete(Arc::new(tree), job.stop.load(Ordering::Relaxed)),
                Err(e) => State::Failed(e.to_string()),
            };
        });
    }

    fn initial(root: &Path) -> State {
        State::Running(Report {
            path: display(root),
            page_size: PAGE,
            ..Report::default()
        })
    }
}

static NEXT: AtomicU64 = AtomicU64::new(1);
static JOBS: LazyLock<Mutex<HashMap<String, Arc<Job>>>> = LazyLock::new(Mutex::default);

fn job_for(window: &WebviewWindow) -> Result<Arc<Job>, String> {
    JOBS.lock()
        .unwrap()
        .get(window.label())
        .cloned()
        .ok_or_else(|| "分析窗口已关闭".into())
}

#[tauri::command]
pub async fn open_disk_analysis(window: WebviewWindow, path: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    if window.label() != "main"
        || !root.is_absolute()
        || path.starts_with(r"\\.\")
        || path.starts_with(r"\\?\")
    {
        return Err("请选择文件夹或磁盘".into());
    }
    let label = format!("disk-analysis-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let job = Arc::new(Job {
        state: Mutex::new(Job::initial(&root)),
        root,
        stop: AtomicBool::new(false),
    });
    JOBS.lock().unwrap().insert(label.clone(), job.clone());
    WebviewWindowBuilder::new(window.app_handle(), &label, WebviewUrl::default())
        .title(format!("磁盘分析  ·  {path}"))
        .inner_size(1160., 740.)
        .min_inner_size(790., 510.)
        .center()
        .visible(!cfg!(test))
        .disable_drag_drop_handler()
        .build()
        .map_err(|error| {
            JOBS.lock().unwrap().remove(&label);
            error.to_string()
        })?;
    job.start();
    Ok(())
}

#[tauri::command]
pub async fn disk_report(
    window: WebviewWindow,
    folder: usize,
    page: usize,
) -> Result<Report, String> {
    let job = job_for(&window)?;
    let (tree, stopped) = match &*job.state.lock().unwrap() {
        State::Running(report) => return Ok(report.clone()),
        State::Failed(error) => {
            return Ok(Report {
                path: display(&job.root),
                error: Some(error.clone()),
                done: true,
                page_size: PAGE,
                ..Report::default()
            })
        }
        State::Complete(tree, stopped) => (tree.clone(), *stopped),
    };
    let mut report = tree.report(folder, page, None)?;
    report.stopped = stopped;
    Ok(report)
}

#[tauri::command]
pub async fn control_disk_analysis(window: WebviewWindow, restart: bool) -> Result<(), String> {
    let job = job_for(&window)?;
    if !restart {
        job.stop.store(true, Ordering::Relaxed);
        return Ok(());
    }
    {
        let mut state = job.state.lock().unwrap();
        if matches!(*state, State::Running(_)) {
            return Err("正在分析，请先停止".into());
        }
        job.stop.store(false, Ordering::Relaxed);
        *state = Job::initial(&job.root);
    }
    job.start();
    Ok(())
}

#[tauri::command]
pub async fn reveal_disk_item(
    window: WebviewWindow,
    folder: usize,
    index: Option<usize>,
) -> Result<(), String> {
    let job = job_for(&window)?;
    let tree = match &*job.state.lock().unwrap() {
        State::Complete(tree, _) => tree.clone(),
        _ => return Err("请等待分析结束".into()),
    };
    let dir = tree.0.get(folder).ok_or("找不到此目录")?;
    let path = tree.path(folder);
    let mut selection = Vec::new();
    if let Some(index) = index {
        let item = dir.items.get(index).ok_or("找不到此项目")?;
        selection.push(display(&path.join(item.name.as_ref())));
    }
    let app = window.app_handle();
    crate::open_folder::enqueue(
        app,
        crate::open_folder::Request {
            path: display(&path),
            selection,
            token: 0,
        },
    );
    crate::summon_main_window(app, false).map_err(|e| e.to_string())
}

pub fn close(label: &str) {
    let removed = JOBS.lock().unwrap().remove(label);
    if let Some(job) = removed {
        job.stop.store(true, Ordering::Relaxed);
        // A volume-sized index can take time to free. Keep it off the UI thread.
        tauri::async_runtime::spawn_blocking(move || drop(job));
    }
}

pub fn shutdown(app: &tauri::AppHandle) {
    for (label, window) in app.webview_windows() {
        if label.starts_with("disk-analysis-") {
            close(&label);
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::tests::Scratch;

    #[test]
    fn subtree_totals_include_hidden_and_empty_entries() {
        let root = Scratch::new(&std::env::temp_dir());
        let nested = root.0.join("图片").join("原图");
        fs::create_dir_all(&nested).unwrap();
        fs::create_dir(root.0.join("空目录")).unwrap();
        fs::write(nested.join("photo.raw"), [1; 700]).unwrap();
        fs::write(nested.join("zero"), []).unwrap();
        fs::write(root.0.join("图片").join("preview.jpg"), [2; 50]).unwrap();
        let hidden = root.0.join("other.txt");
        fs::write(&hidden, [0; 250]).unwrap();
        let name = windows::wide(&hidden).unwrap();
        assert_ne!(
            unsafe {
                windows_sys::Win32::Storage::FileSystem::SetFileAttributesW(
                    name.as_ptr(),
                    FILE_ATTRIBUTE_HIDDEN,
                )
            },
            0
        );
        let tree = scan(&root.0, &AtomicBool::new(false), |_| {}).unwrap();
        let report = tree.report(0, 0, None).unwrap();
        assert_eq!(
            (report.total.bytes, report.total.files, report.total.folders),
            (1000, 4, 3)
        );
        assert_eq!(report.total.skipped, 0);
        assert_eq!(report.rows.len(), 3);
        assert_eq!(report.tiles.len(), 2);
        assert_eq!(report.tiles[0].item.bytes, 750);
        assert_eq!(report.tiles[0].children[0].bytes, 700);
        let images = tree
            .report(report.rows[0].folder.unwrap(), 0, None)
            .unwrap();
        assert_eq!((images.total.files, images.total.folders), (3, 1));
        let original = tree
            .report(images.rows[0].folder.unwrap(), 0, None)
            .unwrap();
        assert_eq!(original.path, display(&nested));
        assert_eq!(original.rows[1].bytes, 0);
        assert!(tree.report(usize::MAX, 0, None).is_err());
        assert!(scan(&hidden, &AtomicBool::new(false), |_| {}).is_err());
    }

    #[test]
    fn large_directories_keep_every_file_but_bound_the_webview_payload() {
        let mut dir = Folder {
            name: "D:\\".into(),
            ..Folder::default()
        };
        for i in 1..=10_003 {
            dir.items.push(Item {
                name: i.to_string().into(),
                bytes: i,
                folder: None,
            });
            dir.total.bytes += i;
            dir.total.files += 1;
        }
        let mut tree = Tree(vec![dir]);
        let live = tree.report(0, 0, Some(Path::new(r"D:\"))).unwrap();
        assert!(!live.done);
        assert_eq!(live.rows.len(), PAGE);
        assert_eq!(live.tiles.len(), TILES);
        assert_eq!(live.tiles[0].item.bytes, 10_003);
        tree.0[0].items.sort_unstable_by(rank);
        let last = tree.report(0, 100, None).unwrap();
        assert_eq!(last.count, 10_003);
        assert_eq!(last.rows.len(), 3);
        assert_eq!(last.rows[2].bytes, 1);
        assert_eq!(last.tiles[0].item.bytes, 10_003);
        assert_eq!(last.total.bytes, (10_003 * 10_004) / 2);
    }

    #[test]
    fn stop_does_not_visit_files_and_empty_directories_have_no_tiles() {
        let root = Scratch::new(&std::env::temp_dir());
        let stop = AtomicBool::new(false);
        let empty = scan(&root.0, &stop, |_| {})
            .unwrap()
            .report(0, 0, None)
            .unwrap();
        assert!(empty.done && empty.rows.is_empty() && empty.tiles.is_empty());
        fs::write(root.0.join("unchanged.txt"), b"data").unwrap();
        stop.store(true, Ordering::Relaxed);
        let partial = scan(&root.0, &stop, |_| {}).unwrap();
        assert_eq!(partial.0[0].total.files, 0);
        assert_eq!(fs::read(root.0.join("unchanged.txt")).unwrap(), b"data");
    }

    #[test]
    #[ignore = "requires built native frontend, tauri/custom-protocol and a Windows desktop"]
    fn analysis_webview_reads_native_report_and_releases_index() {
        let mut context = tauri::generate_context!();
        let main = &mut context.config_mut().app.windows[0];
        main.visible = false;
        main.url = WebviewUrl::External("about:blank".parse().unwrap());
        let root = Scratch::new(&std::env::temp_dir());
        fs::write(root.0.join("测试文件.txt"), b"1234567890").unwrap();
        let path = display(&root.0);
        let seen = Arc::new(AtomicBool::new(false));
        let read = seen.clone();
        let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool =
            tauri::generate_handler![disk_report, control_disk_analysis, reveal_disk_item];
        let app = tauri::Builder::default()
            .any_thread()
            .invoke_handler(move |invoke| {
                if invoke.message.command() == "disk_report" {
                    let window = invoke.message.webview();
                    if let Some(job) = JOBS.lock().unwrap().get(window.label()) {
                        if matches!(&*job.state.lock().unwrap(), State::Complete(tree, false) if tree.0[0].total.bytes == 10) {
                            read.store(true, Ordering::Release);
                        }
                    }
                }
                handler(invoke)
            })
            .on_window_event(|window, event| {
                if matches!(event, tauri::WindowEvent::Destroyed) { close(window.label()); }
            })
            .setup(move |app| {
                let handle = app.handle().clone();
                let main = app.get_webview_window("main").unwrap();
                std::thread::spawn(move || {
                    let opened = tauri::async_runtime::block_on(open_disk_analysis(main, path));
                    for _ in 0..100 {
                        if seen.load(Ordering::Acquire) || opened.is_err() { break; }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    for (label, viewer) in handle.webview_windows() {
                        if label.starts_with("disk-analysis-") { let _ = viewer.destroy(); }
                    }
                    for _ in 0..40 {
                        if JOBS.lock().unwrap().is_empty() { break; }
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    let ok = opened.is_ok() && seen.load(Ordering::Acquire) && JOBS.lock().unwrap().is_empty();
                    handle.exit(if ok { 0 } else { 1 });
                });
                Ok(())
            })
            .build(context).unwrap();
        assert_eq!(app.run_return(|_, _| {}), 0);
    }
}
