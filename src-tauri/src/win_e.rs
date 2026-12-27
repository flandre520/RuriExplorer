//! Win+E is already owned by the shell. Only handle this exact chord while
//! the app is running, leaving Explorer and the system key bindings intact.
use std::{
    cell::Cell,
    io,
    mem::size_of,
    ptr::{null, null_mut},
    sync::{mpsc, Mutex},
    thread,
};
use windows_sys::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    System::{LibraryLoader::GetModuleHandleW, Threading::GetCurrentThreadId},
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
            KEYEVENTF_KEYUP, VK_CONTROL, VK_E, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
        },
        WindowsAndMessaging::{
            CallNextHookEx, GetMessageW, PeekMessageW, PostMessageW, PostThreadMessageW,
            SetWindowsHookExW, UnhookWindowsHookEx, HC_ACTION, KBDLLHOOKSTRUCT, LLKHF_UP, MSG,
            PM_NOREMOVE, WH_KEYBOARD_LL, WM_APP, WM_QUIT,
        },
    },
};

const SHOW: u32 = WM_APP + 1;

// Decide on the initial E down. Repeats and the matching release must follow
// that decision even if the user releases Win first.
thread_local! {
    static E_HELD: Cell<Option<bool>> = const { Cell::new(None) };
}

fn handle_e(held: &Cell<Option<bool>>, up: bool, activate: impl FnOnce() -> bool) -> bool {
    if up {
        return held.take().unwrap_or(false);
    }
    if let Some(consumed) = held.get() {
        return consumed;
    }
    let consumed = activate();
    held.set(Some(consumed));
    consumed
}

fn win_only(down: impl Fn(u16) -> bool) -> bool {
    (down(VK_LWIN) || down(VK_RWIN)) && !down(VK_CONTROL) && !down(VK_MENU) && !down(VK_SHIFT)
}

fn activate() -> bool {
    // Only query the already-held modifiers, never the key currently changing.
    if !win_only(|key| unsafe { GetAsyncKeyState(key as i32) < 0 }) {
        return false;
    }
    // Posting to this thread keeps window operations out of the hook.
    if unsafe { PostMessageW(null_mut(), SHOW, 0, 0) } == 0 {
        return false;
    }
    // A swallowed E must not turn the Win release into a Start-menu tap.
    // Use the same unassigned key pair as PowerToys Keyboard Manager.
    let mask = [0, KEYEVENTF_KEYUP].map(|flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: 0xff,
                dwFlags: flags,
                ..Default::default()
            },
        },
    });
    unsafe { SendInput(2, mask.as_ptr(), size_of::<INPUT>() as i32) };
    true
}

unsafe extern "system" fn shortcut(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // Windows supplies a KBDLLHOOKSTRUCT for the duration of HC_ACTION.
        let key = unsafe { &*(l as *const KBDLLHOOKSTRUCT) };
        if key.vkCode == VK_E as u32
            && E_HELD.with(|held| handle_e(held, key.flags & LLKHF_UP != 0, activate))
        {
            return 1;
        }
    }
    unsafe { CallNextHookEx(null_mut(), code, w, l) }
}

struct Listener {
    id: u32,
    worker: thread::JoinHandle<()>,
}

impl Listener {
    fn start(show: impl Fn() + Send + 'static) -> io::Result<Self> {
        let (ready, started) = mpsc::channel();
        let worker = thread::Builder::new().name("win-e".into()).spawn(move || {
            // The installing thread must pump messages even when WebView is busy.
            let mut msg = MSG::default();
            unsafe {
                PeekMessageW(&mut msg, null_mut(), 0, 0, PM_NOREMOVE);
                let hook =
                    SetWindowsHookExW(WH_KEYBOARD_LL, Some(shortcut), GetModuleHandleW(null()), 0);
                if hook.is_null() {
                    let _ = ready.send(Err(io::Error::last_os_error()));
                    return;
                }
                if ready.send(Ok(GetCurrentThreadId())).is_ok() {
                    while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                        if msg.message == SHOW {
                            show();
                        }
                    }
                }
                UnhookWindowsHookEx(hook);
            }
        })?;
        let id = started.recv().map_err(io::Error::other)??;
        Ok(Self { id, worker })
    }
}

#[derive(Default)]
pub struct Shortcut(Mutex<Option<Listener>>);

impl Shortcut {
    pub fn stop(&self) -> io::Result<()> {
        let mut current = self.0.lock().unwrap();
        if let Some(listener) = current.as_ref() {
            if !listener.worker.is_finished()
                && unsafe { PostThreadMessageW(listener.id, WM_QUIT, 0, 0) } == 0
            {
                return Err(io::Error::last_os_error());
            }
        }
        if let Some(listener) = current.take() {
            let _ = listener.worker.join();
        }
        Ok(())
    }
}

#[tauri::command]
pub fn set_win_e_shortcut(
    app: tauri::AppHandle,
    shortcut: tauri::State<'_, Shortcut>,
    enabled: bool,
) -> Result<bool, String> {
    if !enabled {
        shortcut
            .stop()
            .map_err(|err| format!("无法释放 Win+E，{err}"))?;
        return Ok(false);
    }
    let mut current = shortcut.0.lock().unwrap();
    if current
        .as_ref()
        .is_none_or(|listener| listener.worker.is_finished())
    {
        let listener = Listener::start(move || {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Err(err) = super::summon_main_window(&handle, false) {
                    eprintln!("无法唤出主窗口：{err}");
                }
            });
        })
        .map_err(|err| format!("无法启用 Win+E，{err}"))?;
        *current = Some(listener);
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_windows_modifier_only() {
        assert!(!win_only(|_| false));
        for win in [VK_LWIN, VK_RWIN] {
            assert!(win_only(|key| key == win));
            for extra in [VK_CONTROL, VK_SHIFT, VK_MENU] {
                assert!(!win_only(|key| key == win || key == extra));
            }
        }
    }

    #[test]
    fn one_summon_per_press_and_no_unmatched_key_up() {
        let held = Cell::new(None);
        assert!(handle_e(&held, false, || true));
        assert!(handle_e(&held, false, || panic!("repeat")));
        assert!(handle_e(&held, true, || panic!("Win released before E")));
        assert!(!handle_e(&held, true, || panic!("unmatched up")));
        assert!(!handle_e(&held, false, || false));
        assert!(!handle_e(&held, false, || panic!("E was already down")));
        assert!(!handle_e(&held, true, || panic!("pass E release")));
        assert!(handle_e(&held, false, || true));
    }

    #[test]
    fn install_dispatch_and_release() {
        // Exercise real message queues without sending keys to the user's desktop.
        let state = Shortcut::default();
        for _ in 0..2 {
            let (sent, received) = mpsc::channel();
            let listener = Listener::start(move || {
                let _ = sent.send(());
            })
            .unwrap();
            let id = listener.id;
            *state.0.lock().unwrap() = Some(listener);
            assert_ne!(unsafe { PostThreadMessageW(id, SHOW, 0, 0) }, 0);
            received
                .recv_timeout(std::time::Duration::from_secs(2))
                .unwrap();
            state.stop().unwrap();
            assert!(received.recv().is_err());
        }
        state.stop().unwrap();
    }
}
