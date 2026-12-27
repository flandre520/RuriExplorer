//! Smoke test the release build using only messages sent to the child process.
use std::{
    path::Path,
    process::{Child, Command},
    thread::sleep,
    time::{Duration, Instant},
};
use tauri_plugin_global_shortcut::Shortcut;
use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};

#[derive(Default)]
struct TestWindows {
    pid: u32,
    main: HWND,
    hotkey: HWND,
}

unsafe extern "system" fn find_child_window(hwnd: HWND, data: isize) -> i32 {
    let windows = &mut *(data as *mut TestWindows);
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    if pid == windows.pid {
        let mut buf = [0u16; 128];
        let len = GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if String::from_utf16_lossy(&buf[..len as usize]) == "global_hotkey_app" {
            windows.hotkey = hwnd;
        }
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if String::from_utf16_lossy(&buf[..len as usize]) == "RuriExplorer" {
            windows.main = hwnd;
        }
    }
    1
}

fn wait_for(message: &str, mut ready: impl FnMut() -> bool) {
    let start = Instant::now();
    while !ready() {
        assert!(start.elapsed() < Duration::from_secs(8), "{message}");
        sleep(Duration::from_millis(50));
    }
}

struct Instance(Child);
impl Drop for Instance {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
#[ignore = "requires a desktop session with Alt+W free, and a release build"]
fn autostart_and_alt_w() {
    let target = Path::new(env!("CARGO_MANIFEST_DIR")).join("target");
    let mut app = Instance(
        Command::new(target.join("release/ruri-explorer.exe"))
            .env(
                "WEBVIEW2_USER_DATA_FOLDER",
                target.join("window-test-profile"),
            )
            .arg("--autostart")
            .spawn()
            .unwrap(),
    );
    let mut windows = TestWindows {
        pid: app.0.id(),
        ..Default::default()
    };
    let key: Shortcut = "Alt+W".parse().unwrap();
    unsafe {
        wait_for("window and shortcut listener must both exist", || {
            EnumWindows(Some(find_child_window), (&raw mut windows) as isize);
            !windows.main.is_null() && !windows.hotkey.is_null()
        });
        sleep(Duration::from_millis(900));
        assert_eq!(
            IsWindowVisible(windows.main),
            0,
            "startup must be hidden with Alt+W free"
        );
        let toggle = || {
            let mut pid = 0;
            GetWindowThreadProcessId(windows.hotkey, &mut pid);
            assert_eq!(pid, windows.pid);
            assert_ne!(
                PostMessageW(
                    windows.hotkey,
                    WM_HOTKEY,
                    key.id() as usize,
                    (0x57 << 16) | 1
                ),
                0
            );
        };
        toggle();
        wait_for("first shortcut must show the app", || {
            IsWindowVisible(windows.main) != 0
        });
        wait_for("window must be foreground", || {
            GetForegroundWindow() == windows.main
        });
        toggle();
        wait_for("second shortcut must hide it", || {
            IsWindowVisible(windows.main) == 0
        });
        toggle();
        wait_for("third shortcut must restore it", || {
            IsWindowVisible(windows.main) != 0
        });
        PostMessageW(windows.main, WM_CLOSE, 0, 0);
        wait_for("the test instance should exit", || {
            app.0.try_wait().unwrap().is_some()
        });
    }
}
