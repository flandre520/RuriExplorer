use std::{env, io, path::Path};
use winreg::{
    enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE},
    RegKey,
};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const NAME: &str = "RuriExplorer";
pub const START_HIDDEN: &str = "--autostart";

fn launch_command(exe: &Path) -> io::Result<String> {
    let path = exe
        .to_str()
        .ok_or_else(|| io::Error::other("程序路径无效"))?;
    let command = format!(r#""{path}" {START_HIDDEN}"#);
    if command.encode_utf16().count() > 260 {
        return Err(io::Error::other("程序路径过长，无法设置开机自启"));
    }
    Ok(command)
}

fn read() -> io::Result<bool> {
    let current = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(RUN, KEY_QUERY_VALUE)
        .and_then(|key| key.get_value::<String, _>(NAME));
    match current {
        Ok(value) => Ok(value.eq_ignore_ascii_case(&launch_command(&env::current_exe()?)?)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn set(enabled: bool) -> io::Result<bool> {
    let user = RegKey::predef(HKEY_CURRENT_USER);
    if enabled {
        let value = launch_command(&env::current_exe()?)?;
        let (key, _) = user.create_subkey_with_flags(RUN, KEY_SET_VALUE)?;
        key.set_value(NAME, &value)?;
    } else if read()? {
        user.open_subkey_with_flags(RUN, KEY_SET_VALUE)?
            .delete_value(NAME)?;
    }
    read()
}

#[tauri::command]
pub fn autostart_enabled() -> Result<bool, String> {
    read().map_err(|e| format!("无法读取开机自启设置，{e}"))
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<bool, String> {
    set(enabled).map_err(|e| format!("无法更改开机自启设置，{e}"))
}

#[test]
fn quotes_application_path() {
    let path = Path::new(r"C:\My Programs\琉璃\RuriExplorer.exe");
    assert_eq!(
        launch_command(path).unwrap(),
        r#""C:\My Programs\琉璃\RuriExplorer.exe" --autostart"#
    );
}
