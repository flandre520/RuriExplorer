use ::windows::{
    core::{Interface, Result, GUID, HSTRING},
    Win32::{
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL,
                COINIT_APARTMENTTHREADED,
            },
            Variant::VARIANT,
        },
        UI::Shell::{
            FolderItem, FolderItem2, FolderItems, IExecuteCommand, IObjectWithSelection,
            IShellDispatch, IShellItem, IShellItemArray, SHCreateItemFromParsingName,
            SHCreateShellItemArrayFromShellItem, Shell,
        },
    },
};

pub(super) const RECYCLE_BIN: &str = "::{645FF040-5081-101B-9F08-00AA002F954E}";

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

const QUICK_ACCESS: &str = "shell:::{679F85CB-0220-4080-B29B-5540CC05AAB6}";

fn with_home<T>(run: impl FnOnce(&FolderItems) -> Result<T>) -> Result<T> {
    // Keep Shell interfaces on this thread and release them before COM teardown.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let _apartment = Apartment;
        let shell: IShellDispatch = CoCreateInstance(&Shell, None, CLSCTX_ALL)?;
        let home = shell.NameSpace(&VARIANT::from(QUICK_ACCESS))?;
        let items = home.Items()?;
        run(&items)
    }
}

fn pinned(item: &FolderItem) -> Result<bool> {
    // The Quick Access namespace also contains frequently visited folders.
    unsafe {
        item.cast::<FolderItem2>()
            .and_then(|item| item.ExtendedProperty(&"System.Home.IsPinned".into()))
            .and_then(|value| bool::try_from(&value))
    }
}

pub(super) fn folders() -> Result<Vec<(String, String, bool)>> {
    with_home(|items| unsafe {
        let mut entries = Vec::new();
        for index in 0..items.Count()? {
            let Ok(item) = items.Item(&VARIANT::from(index)) else {
                continue;
            };
            if !item.IsFolder().is_ok_and(|v| v.as_bool()) {
                continue;
            }
            let Ok(value) = item.Path() else { continue };
            let path = value.to_string();
            if !path.eq_ignore_ascii_case(RECYCLE_BIN) && !std::path::Path::new(&path).is_absolute()
            {
                continue;
            }
            let label = item
                .Name()
                .map(|v| v.to_string())
                .unwrap_or_else(|_| path.clone());
            entries.push((path, label, pinned(&item).unwrap_or(false)));
        }
        Ok(entries)
    })
}

pub(super) fn set_pin(path: &str, enable: bool) -> Result<()> {
    with_home(|items| unsafe {
        let key = super::windows::path_key(path);
        let mut current = false;
        for index in 0..items.Count()? {
            let Ok(item) = items.Item(&VARIANT::from(index)) else {
                continue;
            };
            let Ok(value) = item.Path() else { continue };
            if super::windows::path_key(&value.to_string()) != key {
                continue;
            }
            // The delegate toggles. Don't act on an unknown state.
            current = pinned(&item)?;
            break;
        }
        if enable != current {
            // Folder\shell\pintohome\command DelegateExecute. Avoid loading the
            // full set of third-party context menu handlers for a single verb.
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None)?;
            let selection: IShellItemArray = SHCreateShellItemArrayFromShellItem(&item)?;
            let delegate: IExecuteCommand = CoCreateInstance(
                &GUID::from_u128(0xb455f46e_e4af_4035_b0a4_cf18d2f6f28e),
                None,
                CLSCTX_ALL,
            )?;
            delegate
                .cast::<IObjectWithSelection>()?
                .SetSelection(&selection)?;
            delegate.Execute()?;
        }
        Ok(())
    })
}

#[test]
#[ignore = "requires a Windows Explorer user session"]
fn read_explorer() {
    use super::windows::path_key;
    let entries = folders().unwrap();
    let merged = tauri::async_runtime::block_on(super::get_quick_access()).unwrap();
    let mut paths = std::collections::HashSet::new();
    for item in &merged {
        assert!(paths.insert(path_key(&item.path)));
    }
    let mut expected: Vec<_> = Vec::new();
    for (path, _, pinned) in &entries {
        let key = path_key(path);
        if *pinned && !expected.contains(&key) {
            expected.push(key);
        }
    }
    let actual: Vec<_> = merged
        .iter()
        .filter(|item| item.icon != "star")
        .map(|item| {
            assert!(item.pinned);
            path_key(&item.path)
        })
        .collect();
    assert_eq!(actual, expected);
    println!("Explorer: {}, sidebar pins: {}", entries.len(), actual.len());
}

#[test]
#[ignore = "temporarily pins and unpins a unique scratch folder in Windows Quick Access"]
fn quick_access_roundtrip() {
    let root = super::tests::Scratch::new(&std::env::temp_dir());
    let path = super::display(&root.0);
    let update =
        |enable| tauri::async_runtime::block_on(super::set_quick_access(path.clone(), enable));
    let result = update(true);
    let repeated = update(true);
    let unpinned = update(false).unwrap();
    assert!(!unpinned.iter().any(|item| item.path == path));
    assert_eq!(
        repeated
            .unwrap()
            .iter()
            .filter(|item| item.path == path && item.pinned)
            .count(),
        1
    );
    assert!(result
        .unwrap()
        .iter()
        .any(|item| item.path == path && item.pinned));
}
