//! QQ can launch Explorer directly, bypassing the Directory verb. Only consider
//! a *new* filesystem window that became foreground immediately after QQ.
use crate::open_folder::{enqueue, Request};
use std::{
    cell::RefCell,
    path::Path,
    ptr::null_mut,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use windows::{
    core::Interface,
    Win32::{
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL,
                COINIT_APARTMENTTHREADED,
            },
            Variant::VARIANT,
        },
        UI::Shell::{Folder2, IShellFolderViewDual, IShellWindows, IWebBrowser2, ShellWindows},
    },
};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{CloseHandle, HWND},
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::{
            Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
            WindowsAndMessaging::{
                FindWindowExW, GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId,
                EVENT_SYSTEM_FOREGROUND, GUITHREADINFO, WINEVENT_OUTOFCONTEXT,
            },
        },
    },
};

struct Watcher {
    app: AppHandle,
    hook: HWINEVENTHOOK,
    enabled: Arc<AtomicBool>,
    before: Option<Vec<isize>>,
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.enabled.store(false, Ordering::Release);
        unsafe { UnhookWinEvent(self.hook) };
    }
}

thread_local! {
    static WATCHER: RefCell<Option<Watcher>> = const { RefCell::new(None) };
}

// Install and remove on the Tauri event loop thread. No polling while idle.
pub fn set_enabled(app: &AppHandle, enabled: bool) {
    WATCHER.with(|slot| {
        let mut state = slot.borrow_mut();
        if !enabled {
            *state = None;
        } else if state.is_none() {
            let hook = unsafe {
                SetWinEventHook(
                    EVENT_SYSTEM_FOREGROUND,
                    EVENT_SYSTEM_FOREGROUND,
                    null_mut(),
                    Some(foreground_changed),
                    0,
                    0,
                    WINEVENT_OUTOFCONTEXT,
                )
            };
            if !hook.is_null() {
                *state = Some(Watcher {
                    app: app.clone(),
                    hook,
                    enabled: Arc::new(AtomicBool::new(true)),
                    before: before_qq(unsafe { GetForegroundWindow() }),
                });
            }
        }
    });
}

fn process_name(window: HWND) -> Option<String> {
    if window.is_null() {
        return None;
    }
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        let proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if proc.is_null() {
            return None;
        }
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(proc, 0, buf.as_mut_ptr(), &mut size);
        CloseHandle(proc);
        if ok == 0 {
            return None;
        }
        let path = String::from_utf16_lossy(&buf[..size as usize]);
        Some(path.rsplit('\\').next()?.to_ascii_lowercase())
    }
}

pub(crate) fn is_qq(window: HWND) -> bool {
    process_name(window).as_deref() == Some("qq.exe")
}

// Sample once at drag entry. By drop time focus may already have switched
// to RuriExplorer. Never infer the sending application from a folder name.
static DRAG_FROM_QQ: AtomicBool = AtomicBool::new(false);

pub(crate) fn record_drag_source() {
    let mut info = GUITHREADINFO {
        cbSize: size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    let from_qq = unsafe { GetGUIThreadInfo(0, &mut info) } != 0
        && is_qq(if info.hwndCapture.is_null() {
            info.hwndActive
        } else {
            info.hwndCapture
        });
    DRAG_FROM_QQ.store(from_qq, Ordering::Release);
}

#[tauri::command]
pub fn drag_from_qq() -> bool {
    DRAG_FROM_QQ.load(Ordering::Acquire)
}

fn cabinets() -> Vec<isize> {
    let mut result = Vec::new();
    let mut current = null_mut();
    loop {
        current = unsafe { FindWindowExW(null_mut(), current, w!("CabinetWClass"), null_mut()) };
        if current.is_null() || result.contains(&(current as isize)) {
            break;
        }
        result.push(current as isize);
    }
    result
}

fn before_qq(hwnd: HWND) -> Option<Vec<isize>> {
    is_qq(hwnd).then(cabinets)
}

unsafe extern "system" fn foreground_changed(
    hook: HWINEVENTHOOK,
    _: u32,
    hwnd: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    WATCHER.with(|slot| {
        let Ok(mut current) = slot.try_borrow_mut() else {
            return;
        };
        let Some(watcher) = current.as_mut().filter(|w| w.hook == hook) else {
            return;
        };
        let before = std::mem::replace(&mut watcher.before, before_qq(hwnd));
        let id = hwnd as isize;
        if !before.is_some_and(|old| !old.contains(&id))
            || !cabinets().contains(&id)
            || process_name(hwnd).as_deref() != Some("explorer.exe")
        {
            return;
        }
        let app = watcher.app.clone();
        let enabled = watcher.enabled.clone();
        let _ = thread::Builder::new()
            .name("qq-folder".into())
            .spawn(move || {
                if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok() {
                    transfer(&app, &enabled, id);
                    CoUninitialize();
                }
            });
    });
}

#[derive(PartialEq)]
struct Target {
    path: String,
    selection: Vec<String>,
}

// Ignore virtual folders, dialogs and windows containing more than one tab.
fn read_target(shell: &IShellWindows, id: isize) -> Option<(IWebBrowser2, Target)> {
    unsafe {
        let hwnd = id as HWND;
        let tab = FindWindowExW(hwnd, null_mut(), w!("ShellTabWindowClass"), null_mut());
        if !tab.is_null()
            && !FindWindowExW(hwnd, tab, w!("ShellTabWindowClass"), null_mut()).is_null()
        {
            return None;
        }
        let mut browser = None;
        for i in 0..shell.Count().ok()? {
            let Ok(item) = shell
                .Item(&VARIANT::from(i))
                .and_then(|v| v.cast::<IWebBrowser2>())
            else {
                continue;
            };
            if item.HWND().ok().is_some_and(|h| h.0 == id) {
                if browser.is_some() {
                    return None;
                }
                browser = Some(item);
            }
        }
        let browser = browser?;
        let view: IShellFolderViewDual = browser.Document().ok()?.cast().ok()?;
        let folder: Folder2 = view.Folder().ok()?.cast().ok()?;
        let item = folder.Self_().ok()?;
        let path = item.Path().ok()?.to_string();
        if !item.IsFileSystem().ok()?.as_bool() || !Path::new(&path).is_absolute() {
            return None;
        }
        let selected = view.SelectedItems().ok()?;
        let count = selected.Count().ok()?;
        if !(0..=128).contains(&count) {
            return None;
        }
        let mut selection = Vec::new();
        for i in 0..count {
            selection.push(
                selected
                    .Item(&VARIANT::from(i))
                    .ok()?
                    .Path()
                    .ok()?
                    .to_string(),
            );
        }
        Some((browser, Target { path, selection }))
    }
}

#[test]
#[ignore = "opens a real Windows Explorer window on the project services directory"]
fn direct_explorer_request() -> windows::core::Result<()> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(r"src\services");
    let existing = cabinets();
    let explorer =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("explorer.exe");
    let mut process = std::process::Command::new(explorer)
        .arg(&path)
        .spawn()
        .unwrap();
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
    let shell: IShellWindows = unsafe { CoCreateInstance(&ShellWindows, None, CLSCTX_ALL)? };
    let mut found = false;
    for _ in 0..20 {
        thread::sleep(Duration::from_millis(160));
        let id = unsafe { GetForegroundWindow() as isize };
        if existing.contains(&id) || !cabinets().contains(&id) {
            continue;
        }
        if let Some((_, target)) = read_target(&shell, id) {
            if target.path.eq_ignore_ascii_case(&path.to_string_lossy()) {
                found = true;
                break;
            }
        }
    }
    drop(shell);
    unsafe { CoUninitialize() };
    let _ = process.try_wait();
    assert!(
        found,
        "no new foreground Explorer window displaying the expected directory"
    );
    Ok(())
}

static NEXT_TOKEN: AtomicU32 = AtomicU32::new(1);
static PENDING: Mutex<Option<(u32, Sender<()>)>> = Mutex::new(None);

#[tauri::command]
pub fn confirm_folder_open(token: u32) {
    if let Some((_, tx)) = PENDING.lock().unwrap().take_if(|(id, _)| *id == token) {
        let _ = tx.send(());
    }
}

fn transfer(app: &AppHandle, enabled: &AtomicBool, id: isize) {
    let still_active =
        || enabled.load(Ordering::Acquire) && unsafe { GetForegroundWindow() as isize == id };
    let start = Instant::now();
    let Ok(shell): windows::core::Result<IShellWindows> =
        (unsafe { CoCreateInstance(&ShellWindows, None, CLSCTX_ALL) })
    else {
        return;
    };
    let target = loop {
        thread::sleep(Duration::from_millis(160));
        if !still_active() || start.elapsed() > Duration::from_secs(2) {
            return;
        }
        if let Some((_, target)) = read_target(&shell, id) {
            break target;
        }
    };
    if !still_active() {
        return;
    }
    let token = NEXT_TOKEN.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = mpsc::channel();
    *PENDING.lock().unwrap() = Some((token, tx));
    enqueue(
        app,
        Request {
            path: target.path.clone(),
            selection: target.selection.clone(),
            token,
        },
    );
    if rx.recv_timeout(Duration::from_secs(3)).is_err() {
        PENDING.lock().unwrap().take_if(|(id, _)| *id == token);
        return;
    }
    // Leave Explorer untouched if the user navigated, selected another item,
    // changed focus, disabled integration, or Ruri could not show the folder.
    let Some((browser, now)) = read_target(&shell, id) else {
        return;
    };
    if now != target || !still_active() || super::summon_main_window(app, false).is_err() {
        return;
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if enabled.load(Ordering::Acquire)
        && window.is_visible().unwrap_or(false)
        && !window.is_minimized().unwrap_or(true)
    {
        unsafe {
            let _ = browser.Quit();
        }
    }
}
