//! Current-user filesystem folders only. Never change Folder (virtual objects),
//! the desktop shell, Explorer.exe or another application's command.
use std::{env, io, path::Path, ptr::null};
use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
use winreg::{
    enums::{HKEY_CURRENT_USER, REG_CREATED_NEW_KEY},
    transaction::Transaction,
    RegKey, RegValue,
};

const CLASSES: &str = r"Software\Classes";
const TARGETS: [&str; 2] = [r"Directory\shell", r"Drive\shell"];
const OWNER: &str = "RuriExplorer.Command";
const PREVIOUS: &str = "RuriExplorer.PreviousVerb";

fn command(exe: &Path) -> io::Result<String> {
    let path = exe
        .to_str()
        .ok_or_else(|| io::Error::other("程序路径无效"))?;
    // A drive root ends in a backslash, which would escape a closing quote.
    Ok(format!(r#""{path}" --open-folder "%1\.""#))
}

fn optional<T>(value: io::Result<T>) -> io::Result<Option<T>> {
    match value {
        Ok(v) => Ok(Some(v)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn default_verb(shell: &RegKey) -> bool {
    shell
        .get_value::<String, _>("")
        .is_ok_and(|v| v.eq_ignore_ascii_case("open"))
}

fn registered(root: &RegKey, base: &str, expected: &str) -> io::Result<bool> {
    for target in TARGETS {
        let Some(shell) = optional(root.open_subkey(format!(r"{base}\{target}")))? else {
            return Ok(false);
        };
        let Some(open) = optional(shell.open_subkey("open"))? else {
            return Ok(false);
        };
        let owner = optional(open.get_value::<String, _>(OWNER))?;
        let current = optional(
            open.open_subkey("command")
                .and_then(|key| key.get_value::<String, _>("")),
        )?;
        // Windows may preserve the case of whichever shortcut launched us.
        if !default_verb(&shell)
            || owner != current
            || !owner.is_some_and(|s| s.eq_ignore_ascii_case(expected))
        {
            return Ok(false);
        }
    }
    Ok(true)
}

fn change(root: &RegKey, base: &str, expected: &str, enabled: bool) -> io::Result<()> {
    // Commit both classes together, including the exact original registry value.
    let tx = Transaction::new()?;
    for target in TARGETS {
        let path = format!(r"{base}\{target}");
        if !enabled && optional(root.open_subkey(format!(r"{path}\open")))?.is_none() {
            continue;
        }
        let (shell, _) = root.create_subkey_transacted(&path, &tx)?;
        let (open, disposition) = shell.create_subkey_transacted("open", &tx)?;
        if disposition == REG_CREATED_NEW_KEY {
            if !enabled {
                continue;
            }
            if let Some(old) = optional(shell.get_raw_value(""))? {
                open.set_raw_value(PREVIOUS, &old)?;
            }
        } else {
            let owner = optional(open.get_value::<String, _>(OWNER))?;
            if !enabled && owner.is_none() {
                continue;
            }
            let intact = owner.as_ref().is_some_and(|saved| {
                open.open_subkey_transacted("command", &tx)
                    .and_then(|key| key.get_value::<String, _>(""))
                    .is_ok_and(|v| v == *saved)
            });
            if !intact {
                return Err(io::Error::other(format!(
                    "{target} 的打开命令已由其他程序设置，未覆盖"
                )));
            }
        }
        if enabled {
            open.set_value(OWNER, &expected)?;
            open.set_value("", &"用 RuriExplorer 打开")?;
            open.create_subkey_transacted("command", &tx)?
                .0
                .set_value("", &expected)?;
            shell.set_value("", &"open")?;
        } else {
            if default_verb(&shell) {
                let old: Option<RegValue> = optional(open.get_raw_value(PREVIOUS))?;
                if let Some(old) = old {
                    shell.set_raw_value("", &old)?;
                } else {
                    shell.delete_value("")?;
                }
            }
            open.delete_subkey_transacted("command", &tx)?;
            drop(open);
            shell.delete_subkey_transacted("open", &tx)?;
        }
    }
    tx.commit()
}

fn configure(desired: Option<bool>) -> io::Result<bool> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let expected = command(&env::current_exe()?)?;
    if let Some(enabled) = desired {
        change(&root, CLASSES, &expected, enabled)?;
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, null(), null()) };
    }
    registered(&root, CLASSES, &expected)
}

#[tauri::command]
pub fn folder_default(app: tauri::AppHandle, enabled: Option<bool>) -> Result<bool, String> {
    let active = configure(enabled).map_err(|e| format!("无法设置默认文件管理器，{e}"))?;
    let handle = app.clone();
    app.run_on_main_thread(move || super::qq_folder::set_enabled(&handle, active))
        .map_err(|e| e.to_string())?;
    Ok(active)
}

#[test]
fn association_roundtrip_and_conflict() -> io::Result<()> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let base = format!(r"Software\RuriExplorer-Test-{}", std::process::id());
    let (sandbox, disposition) = root.create_subkey(&base)?;
    assert_eq!(disposition, REG_CREATED_NEW_KEY);
    let expected = command(Path::new(r"C:\测试 目录\RuriExplorer.exe"))?;
    assert_eq!(
        expected,
        r#""C:\测试 目录\RuriExplorer.exe" --open-folder "%1\.""#
    );
    let original = sandbox.create_subkey(TARGETS[0])?.0;
    original.set_value("", &"original")?;
    let result = (|| -> io::Result<()> {
        change(&root, &base, &expected, true)?;
        assert!(registered(&root, &base, &expected)?);
        assert!(registered(&root, &base, &expected.to_ascii_lowercase())?);
        change(&root, &base, &expected, true)?;
        change(&root, &base, &expected, false)?;
        assert!(!registered(&root, &base, &expected)?);
        assert_eq!(original.get_value::<String, _>("")?, "original");
        let drive = sandbox.open_subkey(TARGETS[1])?;
        assert!(optional(drive.get_raw_value(""))?.is_none());
        sandbox
            .create_subkey(r"Drive\shell\open\command")?
            .0
            .set_value("", &"another")?;
        assert!(change(&root, &base, &expected, true).is_err());
        assert_eq!(original.get_value::<String, _>("")?, "original");
        assert!(optional(original.open_subkey("open"))?.is_none());
        Ok(())
    })();
    drop(original);
    drop(sandbox);
    root.delete_subkey_all(&base)?;
    result
}

#[cfg(test)]
mod desktop_tests {
    use super::*;
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::{
        core::w,
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };

    fn open(path: &Path, explicit: bool) -> io::Result<()> {
        let project = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let expected = command(&project.join("RuriExplorer.exe"))?;
        assert!(registered(
            &RegKey::predef(HKEY_CURRENT_USER),
            CLASSES,
            &expected
        )?);
        let file: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
        let verb = if explicit { w!("open") } else { null() };
        let result = unsafe {
            ShellExecuteW(
                null_mut(),
                verb,
                file.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            )
        };
        assert!(result as isize > 32);
        Ok(())
    }

    #[test]
    #[ignore = "opens the project tests directory with the registered Windows default"]
    fn shell_default_folder() -> io::Result<()> {
        open(
            &Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .join("tests"),
            false,
        )
    }

    #[test]
    #[ignore = "opens the project source directory with the Windows open verb"]
    fn shell_explicit_open() -> io::Result<()> {
        open(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), true)
    }

    #[test]
    #[ignore = "opens the project drive with the registered Windows default"]
    fn shell_default_drive() -> io::Result<()> {
        open(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .ancestors()
                .last()
                .unwrap(),
            false,
        )
    }
}
