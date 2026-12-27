use super::{multi_properties, selection_data, Apartment};
use std::{fs, path::PathBuf, time::Duration};
use windows::Win32::{
    System::{
        Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
        DataExchange::RegisterClipboardFormatW,
        Ole::ReleaseStgMedium,
    },
    UI::Shell::CFSTR_SHELLIDLIST,
};
use windows_sys::Win32::System::Memory::{GlobalLock, GlobalUnlock};

// Three top-level items. Only a recursive count yields 123,457 bytes.
struct Sample(PathBuf);
impl Sample {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "Ruri 属性测试 {}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&path).unwrap();
        let sample = Self(path);
        fs::create_dir_all(sample.0.join("Assets/图片")).unwrap();
        fs::create_dir(sample.0.join("Library")).unwrap();
        fs::write(sample.0.join("Assets/图片/a.png"), vec![1; 120_000]).unwrap();
        fs::write(sample.0.join("Library/b.bin"), vec![2; 3_054]).unwrap();
        fs::write(sample.0.join("music.sln"), [3; 403]).unwrap();
        sample
    }

    fn paths(&self) -> [String; 3] {
        ["Assets", "Library", "music.sln"].map(|name| self.0.join(name).display().to_string())
    }
}

impl Drop for Sample {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn shell_id_list_includes_all_selected_items() {
    let _apt = Apartment::enter().unwrap();
    let sample = Sample::new();
    let paths = sample.paths();
    let files = [
        paths[2].clone(),
        sample.0.join("Library/b.bin").display().to_string(),
    ];
    for selection in [&paths[..], &paths[..2], &files[..]] {
        let data = selection_data(selection).unwrap_or_else(|e| panic!("{selection:?}: {e}"));
        unsafe {
            let mut medium = data
                .GetData(&FORMATETC {
                    cfFormat: RegisterClipboardFormatW(CFSTR_SHELLIDLIST) as u16,
                    dwAspect: DVASPECT_CONTENT.0,
                    lindex: -1,
                    tymed: TYMED_HGLOBAL.0 as u32,
                    ..Default::default()
                })
                .unwrap();
            let handle = medium.u.hGlobal.0;
            let ptr = GlobalLock(handle).cast::<u32>();
            assert!(!ptr.is_null());
            let count = ptr.read_unaligned(); // CIDA.cidl
            GlobalUnlock(handle);
            ReleaseStgMedium(&mut medium);
            assert_eq!(count as usize, selection.len());
        }
    }
}

#[test]
#[ignore = "opens and closes the test process's native Windows properties dialog"]
fn merged_properties_displays_recursive_size() {
    use std::time::Instant;
    use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};

    unsafe extern "system" fn read_size(child: HWND, result: isize) -> i32 {
        let mut buf = [0; 256];
        let n = GetWindowTextW(child, buf.as_mut_ptr(), buf.len() as i32);
        let digits: String = String::from_utf16_lossy(&buf[..n as usize])
            .chars()
            .filter(char::is_ascii_digit)
            .collect();
        if digits.contains("123457") {
            *(result as *mut bool) = true;
            return 0;
        }
        1
    }
    unsafe extern "system" fn inspect(hwnd: HWND, state: isize) -> i32 {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid != std::process::id() || IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let mut class = [0; 32];
        let len = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if String::from_utf16_lossy(&class[..len as usize]) != "#32770" {
            return 1;
        }
        let (found, timed_out) = &mut *(state as *mut (bool, bool));
        EnumChildWindows(hwnd, Some(read_size), std::ptr::from_mut(found) as isize);
        if *found || *timed_out {
            PostMessageW(hwnd, WM_CLOSE, 0, 0);
        }
        1
    }

    let _apt = Apartment::enter().unwrap();
    let sample = Sample::new();
    let check = std::thread::spawn(|| {
        let start = Instant::now();
        loop {
            std::thread::sleep(Duration::from_millis(100));
            let mut state = (false, start.elapsed() > Duration::from_secs(10));
            unsafe { EnumWindows(Some(inspect), std::ptr::from_mut(&mut state) as isize) };
            if state.0 || state.1 {
                return state.0;
            }
        }
    });
    multi_properties(&sample.paths()).unwrap();
    while !check.is_finished() {
        unsafe {
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(
        check.join().unwrap(),
        "missing the combined 123,457-byte total"
    );
}
