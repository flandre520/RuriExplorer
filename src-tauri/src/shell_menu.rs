mod paste;
#[cfg(test)]
mod properties_tests;
use crate::models::FileOperationResult;
use std::{
    path::Path,
    ptr::{null, null_mut},
    sync::{mpsc, Mutex},
    time::Duration,
};
use windows::{
    core::{w, Interface, Result, HSTRING, PCSTR, PCWSTR, PSTR},
    Win32::{
        Foundation::{ERROR_CANCELLED, HWND, LPARAM, LRESULT, POINT, WPARAM},
        System::{
            Com::{CoCreateInstance, CoTaskMemFree, IDataObject, CLSCTX_INPROC_SERVER},
            DataExchange::{GetClipboardSequenceNumber, IsClipboardFormatAvailable},
            Ole::{OleInitialize, OleUninitialize, CF_HDROP, DROPEFFECT_COPY, DROPEFFECT_MOVE},
        },
        UI::{
            Shell::{Common::ITEMIDLIST, *},
            WindowsAndMessaging::*,
        },
    },
};
use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CLASSES_ROOT, RRF_RT_ANY};

struct Apartment;
impl Apartment {
    fn enter() -> Result<Self> {
        unsafe {
            OleInitialize(None)?;
        }
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { OleUninitialize() }
    }
}

struct Pidl(*mut ITEMIDLIST);
impl Drop for Pidl {
    fn drop(&mut self) {
        unsafe { CoTaskMemFree(Some(self.0.cast())) }
    }
}

// Shell extensions can take a long time to load. Keep both the COM objects
// and the popup message loop on a worker STA with its own hidden window.
struct PopupHost(HWND);
impl PopupHost {
    fn create() -> Result<Self> {
        unsafe {
            CreateWindowExW(
                WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!("RuriExplorer"),
                WS_POPUP,
                0,
                0,
                0,
                0,
                None,
                None,
                None,
                None,
            )
            .map(Self)
        }
    }
}
impl Drop for PopupHost {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}

struct Menu {
    root: HMENU,
    context: IContextMenu,
}
impl Drop for Menu {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyMenu(self.root);
        }
    }
}

fn shell_items(paths: &[String]) -> Result<IShellItemArray> {
    unsafe {
        let mut ids = Vec::with_capacity(paths.len());
        for path in paths {
            let mut id = std::ptr::null_mut();
            // Rust accepts mixed separators, but Shell parsing can reject them.
            let name = HSTRING::from(path.replace('/', "\\"));
            SHParseDisplayName(&name, None, &mut id, 0, None)?;
            ids.push(Pidl(id));
        }
        let pointers: Vec<_> = ids.iter().map(|id| id.0.cast_const()).collect();
        SHCreateShellItemArrayFromIDLists(&pointers)
    }
}

fn selection_data(paths: &[String]) -> Result<IDataObject> {
    unsafe { shell_items(paths)?.BindToHandler(None, &BHID_DataObject) }
}

fn drag_data(paths: &[String]) -> std::result::Result<IDataObject, String> {
    let data = selection_data(paths).map_err(|e| e.to_string())?;
    crate::commands::clipboard::prefer_move(&data).map_err(|e| e.to_string())?;
    Ok(data)
}

#[tauri::command]
pub async fn drag_files(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
) -> std::result::Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    if paths.is_empty() || !paths.iter().all(|p| valid_path(p)) {
        return Err("没有可拖动的文件".into());
    }
    on_owner(window, move |owner| {
        let data = drag_data(&paths)?;
        // The user may already have released the button during IPC or Shell lookup.
        unsafe {
            if GetAsyncKeyState(VK_LBUTTON as i32) < 0 {
                // Let Explorer move files while still supporting copy-only targets like chat apps.
                SHDoDragDrop(Some(owner), &data, None, DROPEFFECT_MOVE | DROPEFFECT_COPY)
                    .map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })
    .await
}

#[test]
fn shell_drag_exports_real_files() {
    use windows::Win32::System::{
        Com::{DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
        Ole::ReleaseStgMedium,
    };
    let _apt = Apartment::enter().unwrap();
    let paths = ["Cargo.toml", "src"].map(|name| {
        std::env::current_dir()
            .unwrap()
            .join(name)
            .display()
            .to_string()
    });
    let data = drag_data(&paths).unwrap();
    unsafe {
        let mut medium = data
            .GetData(&FORMATETC {
                cfFormat: CF_HDROP.0,
                dwAspect: DVASPECT_CONTENT.0,
                lindex: -1,
                tymed: TYMED_HGLOBAL.0 as u32,
                ..Default::default()
            })
            .unwrap();
        let files = crate::commands::clipboard::paths(medium.u.hGlobal.0);
        ReleaseStgMedium(&mut medium);
        assert_eq!(files.unwrap(), paths);
        use windows_sys::Win32::System::Memory::{GlobalLock, GlobalUnlock};
        let mut effect = data
            .GetData(&FORMATETC {
                cfFormat: windows::Win32::System::DataExchange::RegisterClipboardFormatW(
                    CFSTR_PREFERREDDROPEFFECT,
                ) as u16,
                dwAspect: DVASPECT_CONTENT.0,
                lindex: -1,
                tymed: TYMED_HGLOBAL.0 as u32,
                ..Default::default()
            })
            .unwrap();
        let handle = effect.u.hGlobal.0;
        let ptr = GlobalLock(handle).cast::<u32>();
        assert!(!ptr.is_null());
        let value = ptr.read_unaligned();
        GlobalUnlock(handle);
        ReleaseStgMedium(&mut effect);
        assert_eq!(value, DROPEFFECT_MOVE.0);
    }
}

impl Menu {
    fn create(owner: HWND, paths: &[String], background: bool, flags: u32) -> Result<Self> {
        unsafe {
            let context: IContextMenu = if background {
                let item: IShellItem =
                    SHCreateItemFromParsingName(&HSTRING::from(&paths[0]), None)?;
                let folder: IShellFolder = item.BindToHandler(None, &BHID_SFObject)?;
                folder.CreateViewObject(owner)?
            } else {
                shell_items(paths)?.BindToHandler(None, &BHID_SFUIObject)?
            };
            let menu = Self {
                root: CreatePopupMenu()?,
                context,
            };
            menu.context
                .QueryContextMenu(menu.root, 0, 1, 0x7fff, flags)
                .ok()?;
            Ok(menu)
        }
    }
    fn verb(&self, id: u32) -> String {
        if !(1..=0x7fff).contains(&id) {
            return String::new();
        }
        let mut buf = [0u16; 256];
        unsafe {
            if self
                .context
                .GetCommandString(
                    (id - 1) as usize,
                    GCS_VERBW,
                    None,
                    PSTR(buf.as_mut_ptr().cast()),
                    buf.len() as u32,
                )
                .is_err()
            {
                return String::new();
            }
        }
        String::from_utf16_lossy(buf.split(|v| *v == 0).next().unwrap_or_default())
    }
}

const TOOLS: [&str; 6] = [
    "AnyCode",
    "git_gui",
    "git_shell",
    "UGit",
    "UGitGitBash",
    "UGitShowLog",
];

#[tauri::command]
pub fn explorer_tools() -> Vec<String> {
    // Detect registered tools only. Windows resolves their command lines itself.
    TOOLS
        .iter()
        .filter(|verb| {
            let key = HSTRING::from(format!(r"Directory\Background\shell\{verb}\command"));
            let mut size = 0;
            unsafe {
                RegGetValueW(
                    HKEY_CLASSES_ROOT,
                    key.as_ptr(),
                    null(),
                    RRF_RT_ANY,
                    null_mut(),
                    null_mut(),
                    &mut size,
                ) == 0
                    && size > 2
            }
        })
        .map(|verb| verb.to_string())
        .collect()
}

#[tauri::command]
pub fn clipboard_state() -> (u32, bool) {
    unsafe {
        (
            GetClipboardSequenceNumber(),
            IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_ok(),
        )
    }
}

// Some extensions populate or draw their submenus only in response to window
// messages. Use a scoped subclass on the window's owning thread.
struct Handler {
    v3: Option<IContextMenu3>,
    v2: Option<IContextMenu2>,
    initialized: Option<HMENU>,
}
impl Handler {
    fn dispatch(&self, msg: u32, w: WPARAM, l: LPARAM) -> Option<LRESULT> {
        unsafe {
            let mut result = LRESULT(0);
            if msg == WM_INITMENUPOPUP
                && self.initialized.is_some_and(|menu| w.0 == menu.0 as usize)
            {
                return Some(result);
            }
            if let Some(h) = &self.v3 {
                h.HandleMenuMsg2(msg, w, l, Some(&mut result)).ok()?;
            } else {
                self.v2.as_ref()?.HandleMenuMsg(msg, w, l).ok()?;
            }
            Some(result)
        }
    }
}
unsafe extern "system" fn menu_proc(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    data: usize,
) -> LRESULT {
    if matches!(
        msg,
        WM_INITMENUPOPUP | WM_UNINITMENUPOPUP | WM_MENUCHAR | WM_DRAWITEM | WM_MEASUREITEM
    ) {
        if let Some(result) = (*(data as *const Handler)).dispatch(msg, w, l) {
            return result;
        }
    }
    DefSubclassProc(hwnd, msg, w, l)
}

impl Menu {
    fn command(&self, verb: &str) -> Option<u32> {
        unsafe {
            (0..GetMenuItemCount(Some(self.root))).find_map(|i| {
                let id = GetMenuItemID(self.root, i);
                let state = GetMenuState(self.root, i as u32, MF_BYPOSITION);
                (state & (MF_DISABLED.0 | MF_GRAYED.0) == 0
                    && self.verb(id).eq_ignore_ascii_case(verb))
                .then_some(id)
            })
        }
    }

    fn submenu(&self, action: &str) -> Option<(HMENU, i32)> {
        unsafe {
            for pos in 0..GetMenuItemCount(Some(self.root)) {
                let popup = GetSubMenu(self.root, pos);
                if popup.is_invalid() {
                    continue;
                }
                let mut buf = [0; 256];
                let len = GetMenuStringW(self.root, pos as u32, Some(&mut buf), MF_BYPOSITION);
                let label = String::from_utf16_lossy(&buf[..len as usize])
                    .replace('&', "")
                    .to_lowercase();
                let matches = match action {
                    "new" => label.starts_with("新建") || label == "new",
                    "sharing" => {
                        label.starts_with("授予访问权限")
                            || label.starts_with("共享")
                            || label.starts_with("give access to")
                            || label.starts_with("share with")
                    }
                    _ => false,
                };
                if matches {
                    return Some((popup, pos));
                }
            }
        }
        None
    }

    fn prepare(&self, action: &str) -> Option<(HMENU, Handler)> {
        let mut handler = Handler {
            v3: self.context.cast().ok(),
            v2: self.context.cast().ok(),
            initialized: None,
        };
        if action == "system" {
            return Some((self.root, handler));
        }
        // Populate the submenu at its original index before displaying it on its own.
        let (menu, pos) = self.submenu(action)?;
        handler.dispatch(
            WM_INITMENUPOPUP,
            WPARAM(menu.0 as usize),
            LPARAM(pos as isize),
        );
        let populated = unsafe { GetSubMenu(self.root, pos) };
        if populated.is_invalid() || unsafe { GetMenuItemCount(Some(populated)) } <= 0 {
            handler.dispatch(WM_UNINITMENUPOPUP, WPARAM(menu.0 as usize), LPARAM(0));
            return None;
        }
        handler.initialized = Some(populated);
        Some((populated, handler))
    }

    fn popup(&self, owner: HWND, action: &str) -> std::result::Result<Option<u32>, String> {
        let Some((menu, handler)) = self.prepare(action) else {
            if action == "sharing" {
                return Ok(None);
            }
            return Err("此位置没有该子菜单，请使用 Windows 原生菜单".into());
        };
        unsafe {
            let mut cursor = POINT::default();
            GetCursorPos(&mut cursor).map_err(|e| e.to_string())?;
            let handler = Box::new(handler);
            let data = (&raw const *handler) as usize;
            if !SetWindowSubclass(owner, Some(menu_proc), data, data).as_bool() {
                return Err("无法连接系统菜单".into());
            }
            let _ = SetForegroundWindow(owner);
            let selected = TrackPopupMenu(
                menu,
                TPM_RETURNCMD | TPM_RIGHTBUTTON,
                cursor.x,
                cursor.y,
                None,
                owner,
                None,
            );
            // Never free callback data if Windows still has the subclass installed.
            if !RemoveWindowSubclass(owner, Some(menu_proc), data).as_bool() {
                std::mem::forget(handler);
            }
            Ok(Some(selected.0 as u32))
        }
    }

    fn invoke(&self, owner: HWND, id: u32) -> std::result::Result<(), String> {
        if id == 0 {
            return Ok(());
        } // Popup dismissed.
        if id > 0x7fff {
            return Err("无效的系统菜单项".into());
        }
        let info = CMINVOKECOMMANDINFO {
            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
            fMask: SEE_MASK_NOASYNC,
            hwnd: owner,
            // QueryContextMenu assigned command IDs starting at one.
            lpVerb: PCSTR((id - 1) as usize as *const u8),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        unsafe { self.context.InvokeCommand(&info).map_err(|e| e.to_string()) }
    }
}

// Dispatch outside WebView's IPC callback so that Shell can run modal dialogs.
async fn on_owner<T: Send + 'static>(
    window: tauri::WebviewWindow,
    run: impl FnOnce(HWND) -> std::result::Result<T, String> + Send + 'static,
) -> std::result::Result<T, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let parent = window.clone();
    window
        .run_on_main_thread(move || {
            let result = (|| {
                let _apt = Apartment::enter().map_err(|e| e.to_string())?;
                let owner = parent.hwnd().map_err(|e| e.to_string())?;
                run(owner)
            })();
            let _ = tx.try_send(result);
        })
        .map_err(|e| e.to_string())?;
    rx.recv().await.ok_or("系统窗口已关闭")?
}

fn valid_path(path: &str) -> bool {
    Path::new(path).is_absolute() && !path.contains('\0')
}

fn properties(owner: HWND, path: &str, page: PCWSTR) -> std::result::Result<(), String> {
    let path = HSTRING::from(path);
    if unsafe { SHObjectProperties(Some(owner), SHOP_FILEPATH, &path, page) }.as_bool() {
        Ok(())
    } else {
        Err("此位置不支持该属性页".into())
    }
}

// Ask Shell for the merged page directly. Some mixed selections have no
// "properties" verb in IContextMenu even though their PIDLs are valid.
fn multi_properties(paths: &[String]) -> Result<()> {
    let data = selection_data(paths)?;
    unsafe { SHMultiFileProperties(&data, 0) }
}

enum PopupOutcome {
    Done,
    SharingPage,
    Paste,
}

fn show_popup(
    menu: &Menu,
    host: &PopupHost,
    owner: HWND,
    action: &str,
) -> std::result::Result<PopupOutcome, String> {
    if unsafe { GetForegroundWindow() } != owner {
        return Ok(PopupOutcome::Done);
    }
    let Some(id) = menu.popup(host.0, action)? else {
        return Ok(PopupOutcome::SharingPage);
    };
    if unsafe { GetForegroundWindow() } == host.0 {
        unsafe {
            let _ = SetForegroundWindow(owner);
        }
    }
    if action == "system" && menu.verb(id).eq_ignore_ascii_case("paste") && clipboard_state().1 {
        return Ok(PopupOutcome::Paste);
    }
    menu.invoke(owner, id)?;
    Ok(PopupOutcome::Done)
}

// Wait for the extensions to load, never for a user's menu choice. If a provider
// stalls, leave at most one worker behind. A late result cannot open a second menu.
fn system_menu(
    parent: tauri::WebviewWindow,
    paths: Vec<String>,
    background: bool,
) -> std::result::Result<PopupOutcome, String> {
    static EXTENSIONS: Mutex<()> = Mutex::new(());
    let (ready, loading) = mpsc::sync_channel(0);
    let targets = paths.clone();
    let window = parent.clone();
    let worker = std::thread::Builder::new()
        .name("shell-menu".into())
        .spawn(move || {
            let Ok(_guard) = EXTENSIONS.try_lock() else {
                return Ok(PopupOutcome::Done);
            };
            let _apt = Apartment::enter().map_err(|e| e.to_string())?;
            let host = PopupHost::create().map_err(|e| e.to_string())?;
            let flags = if background {
                CMF_NORMAL
            } else {
                CMF_ITEMMENU | CMF_ASYNCVERBSTATE
            };
            let menu =
                Menu::create(host.0, &targets, background, flags).map_err(|e| e.to_string())?;
            if ready.send(()).is_ok() {
                let owner = window.hwnd().map_err(|e| e.to_string())?;
                return show_popup(&menu, &host, owner, "system");
            }
            Ok(PopupOutcome::Done)
        })
        .map_err(|e| e.to_string())?;
    if loading.recv_timeout(Duration::from_secs(2)).is_ok() {
        return worker.join().map_err(|_| "系统菜单意外关闭")?;
    }
    drop(loading);
    let _apt = Apartment::enter().map_err(|e| e.to_string())?;
    let host = PopupHost::create().map_err(|e| e.to_string())?;
    let menu = Menu::create(host.0, &paths, background, CMF_NOVERBS).map_err(|e| e.to_string())?;
    let owner = parent.hwnd().map_err(|e| e.to_string())?;
    show_popup(&menu, &host, owner, "system")
}

#[tauri::command]
pub async fn explorer_action(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    background: bool,
    action: String,
    auto_rename: Option<bool>,
    qq_images_only: Option<bool>,
) -> std::result::Result<Option<FileOperationResult>, String> {
    if paths.is_empty() || (background && paths.len() != 1) || !paths.iter().all(|p| valid_path(p))
    {
        return Err("请选择本地文件或目录".into());
    }
    if action == "properties" || action == "customize" {
        return on_owner(window, move |owner| {
            if action == "properties" && paths.len() > 1 {
                return multi_properties(&paths)
                    .map_err(|e| format!("无法打开所选项目的属性：{e}"));
            }
            let page = if action == "customize" {
                w!("自定义")
            } else {
                PCWSTR::null()
            };
            properties(owner, &paths[0], page)
        })
        .await
        .map(|_| None);
    }
    let parent = window.clone();
    let target = paths[0].clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if action == "system" {
            return system_menu(parent, paths, background);
        }
        if action == "paste" {
            return Ok(PopupOutcome::Paste);
        }
        let _apt = Apartment::enter().map_err(|e| e.to_string())?;
        let host = PopupHost::create().map_err(|e| e.to_string())?;
        let menu =
            Menu::create(host.0, &paths, background, CMF_NORMAL).map_err(|e| e.to_string())?;
        let owner = parent.hwnd().map_err(|e| e.to_string())?;
        let id = match action.as_str() {
            "new" | "sharing" => {
                return show_popup(&menu, &host, owner, &action);
            }
            verb if background && TOOLS.contains(&verb) => {
                menu.command(verb).ok_or("此目录没有该 Windows 菜单项")?
            }
            _ => return Err("未知菜单项".into()),
        };
        menu.invoke(owner, id)?;
        Ok::<_, String>(PopupOutcome::Done)
    })
    .await
    .map_err(|e| e.to_string())??;
    match result {
        PopupOutcome::SharingPage => {
            on_owner(window, move |owner| properties(owner, &target, w!("共享"))).await?
        }
        PopupOutcome::Paste => {
            let result = if auto_rename.unwrap_or(false) {
                crate::commands::paste_named(target).await?
            } else {
                paste::run(window, target, qq_images_only.unwrap_or(false)).await?
            };
            return Ok(Some(result));
        }
        PopupOutcome::Done => {}
    }
    Ok(None)
}

#[tauri::command]
pub async fn choose_menu_program(
    window: tauri::WebviewWindow,
) -> std::result::Result<Option<String>, String> {
    on_owner(window, move |owner| unsafe {
        let picker: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| e.to_string())?;
        picker
            .SetFileTypes(&[Common::COMDLG_FILTERSPEC {
                pszName: w!("应用程序"),
                pszSpec: w!("*.exe"),
            }])
            .map_err(|e| e.to_string())?;
        if let Err(err) = picker.Show(Some(owner)) {
            if err.code() == ERROR_CANCELLED.to_hresult() {
                return Ok(None);
            }
            return Err(err.to_string());
        }
        let item = picker.GetResult().map_err(|e| e.to_string())?;
        let name = item
            .GetDisplayName(SIGDN_FILESYSPATH)
            .map_err(|e| e.to_string())?;
        let result = name.to_string();
        CoTaskMemFree(Some(name.0.cast()));
        result.map(Some).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn open_menu_program(
    program: String,
    paths: Vec<String>,
) -> std::result::Result<(), String> {
    if !valid_path(&program)
        || !program.to_ascii_lowercase().ends_with(".exe")
        || paths.is_empty()
        || !paths.iter().all(|p| valid_path(p))
    {
        return Err("无效的应用程序或目标路径".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // Always pass paths as separate arguments; no command interpreter.
        std::process::Command::new(program)
            .args(paths)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[test]
#[ignore = "requires Windows Explorer with Chinese or English menu labels"]
fn inspect_shell_menu() {
    let _apt = Apartment::enter().unwrap();
    let host = PopupHost::create().unwrap();
    let path = std::env::current_dir().unwrap().display().to_string();
    println!("checking folder properties");
    let item = Menu::create(host.0, std::slice::from_ref(&path), false, CMF_NOVERBS).unwrap();
    assert!(item.command("properties").is_some());
    drop(item);
    let bg = Menu::create(host.0, std::slice::from_ref(&path), true, CMF_NORMAL).unwrap();
    for tool in explorer_tools() {
        println!("checking {tool}");
        assert!(bg.command(&tool).is_some());
    }
    for action in ["new", "sharing"] {
        assert!(bg.submenu(action).is_some());
        let Some((menu, handler)) = bg.prepare(action) else {
            assert_eq!(action, "sharing");
            println!("empty sharing submenu, using the Windows Sharing tab");
            continue;
        };
        let count = unsafe { GetMenuItemCount(Some(menu)) };
        println!("{action} submenu has {count} entries");
        assert!(count > 0);
        handler.dispatch(WM_UNINITMENUPOPUP, WPARAM(menu.0 as usize), LPARAM(0));
    }
    drop(bg);
}
