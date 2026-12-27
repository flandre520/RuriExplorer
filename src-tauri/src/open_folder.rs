use serde::Serialize;
use std::{path::Path, sync::Mutex};
use tauri::{Emitter, Manager};

#[derive(Clone, Serialize)]
pub struct Request {
    pub path: String,
    pub selection: Vec<String>,
    pub token: u32,
}

fn parse(args: &[String]) -> Option<Request> {
    let (raw, select) = match args {
        [arg] if arg.starts_with("/select,") => (&arg[8..], true),
        [arg] => (arg.as_str(), false),
        [flag, path] if flag == "--open-folder" => {
            (path.strip_suffix(r"\.").unwrap_or(path), false)
        }
        [flag, path] if flag == "--select" || flag == "/select," => (path.as_str(), true),
        _ => return None,
    };
    let raw = raw.replace('/', "\\");
    let target = Path::new(&raw);
    if !target.is_absolute() || raw.starts_with(r"\\.\") || raw.starts_with(r"\\?\") {
        return None;
    }
    let folder = if select { target.parent()? } else { target };
    Some(Request {
        path: folder.to_string_lossy().into_owned(),
        selection: if select { vec![raw] } else { vec![] },
        token: 0,
    })
}

// A launch can arrive while the WebView is still starting. The event only
// signals work; the queue owns the requests until the UI drains it.
pub struct Queue(Mutex<Vec<Request>>);

impl Queue {
    pub fn initial(args: &[String]) -> Self {
        Self(Mutex::new(parse(args).into_iter().collect()))
    }
}

pub fn enqueue(app: &tauri::AppHandle, request: Request) {
    app.state::<Queue>().0.lock().unwrap().push(request);
    let _ = app.emit("folder-open", ());
}

pub fn another_instance(app: &tauri::AppHandle, args: Vec<String>, _cwd: String) {
    let args = args.get(1..).unwrap_or_default();
    if args
        .first()
        .is_some_and(|s| s == super::startup::START_HIDDEN)
    {
        return;
    }
    if let Some(request) = parse(args) {
        enqueue(app, request);
    }
    let _ = super::summon_main_window(app, false);
}

#[tauri::command]
pub fn take_folder_requests(queue: tauri::State<'_, Queue>) -> Vec<Request> {
    std::mem::take(&mut *queue.0.lock().unwrap())
}

#[test]
fn accept_only_folder_and_selection_arguments() {
    let parse_args = |args: &[&str]| parse(&args.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    for path in [
        r"D:\",
        r"D:\资料\Tencent Files\123",
        r"\\server\share\A & B",
    ] {
        let input = format!(r"{path}\.");
        assert_eq!(parse_args(&["--open-folder", &input]).unwrap().path, path);
    }
    let target = parse_args(&["--select", r"D:\abc\名字.txt"]).unwrap();
    assert_eq!(target.path, r"D:\abc");
    assert_eq!(target.selection, [r"D:\abc\名字.txt"]);
    assert!(parse_args(&["--autostart"]).is_none());
    assert!(parse_args(&["shell:desktop"]).is_none());
    assert!(parse_args(&["--open-folder", r"\\.\PhysicalDrive0"]).is_none());
}
