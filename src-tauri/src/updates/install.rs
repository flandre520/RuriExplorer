//! Windows permits renaming a running image. Keep the old process alive
//! until the verified replacement, at the original path, acknowledges it.
use super::{downloads, Package, Updater, BUSY};
use crate::commands::{rename_no_replace, RESTARTING};
use std::{
    fs::{self, File, OpenOptions},
    io,
    os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::Path,
    process::{self, Command},
};
use tauri::Manager;
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HANDLE, WAIT_OBJECT_0},
    Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
    },
    System::Threading::{
        CreateEventW, OpenEventW, OpenProcess, SetEvent, WaitForMultipleObjects,
        WaitForSingleObject, EVENT_MODIFY_STATE, PROCESS_SYNCHRONIZE,
    },
};

pub(crate) const RESTART: &str = "--ruri-restart-after-update";

fn event_name(pid: u32) -> Vec<u16> {
    format!(r"Local\RuriExplorer-Update-{pid}")
        .encode_utf16()
        .chain([0])
        .collect()
}

// All three Win32 constructors below return an owned handle or NULL.
fn owned(handle: HANDLE) -> io::Result<OwnedHandle> {
    if handle.is_null() {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
}

// Run before Tauri acquires the single-instance mutex, hotkeys or WebView.
// The restart argument carries a PID only, never a path or a command.
pub(crate) fn wait_for_previous(pid: u32) -> io::Result<()> {
    let parent = owned(unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) })?;
    let ready = owned(unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, event_name(pid).as_ptr()) })?;
    if unsafe { SetEvent(ready.as_raw_handle()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { WaitForSingleObject(parent.as_raw_handle(), 60_000) } != WAIT_OBJECT_0 {
        return Err(io::Error::other("旧版本未正常退出"));
    }
    Ok(())
}

fn launch(mut command: Command) -> io::Result<()> {
    let name = event_name(process::id());
    let ready = owned(unsafe { CreateEventW(std::ptr::null(), 0, 0, name.as_ptr()) })?;
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        return Err(io::Error::other("已有更新正在启动"));
    }
    let child = command.spawn()?;
    let handles = [child.as_raw_handle(), ready.as_raw_handle()];
    if unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, 15_000) } != WAIT_OBJECT_0 + 1 {
        return Err(io::Error::other("新版未能确认启动"));
    }
    Ok(())
}

fn read_image(path: &Path) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::other("程序路径不是普通文件"));
    }
    Ok(file)
}

// A portable EXE can be moved aside and replaced externally while running.
// Never update a different file that has taken over the original path.
pub(super) type ImageId = (u32, u32, u32);

pub(super) fn image_id(path: &Path) -> io::Result<ImageId> {
    let file = read_image(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ))
}

fn replace(
    package: &Package,
    source: &Path,
    target: &Path,
    original: ImageId,
    restart: impl FnOnce(&Path) -> io::Result<()>,
) -> Result<(), String> {
    let dir = target.parent().ok_or("无法定位原程序目录")?;
    let input = read_image(source).map_err(|e| format!("请重新下载更新，无法读取文件：{e}"))?;
    // Stage on the same volume. No change to the running EXE until the
    // download has been rehashed and all writes have succeeded.
    let staged = package
        .stage(input, dir, |_| {})
        .map_err(|e| format!("准备更新失败：{e}"))?;
    let backup = target.with_extension(concat!("exe.v", env!("CARGO_PKG_VERSION"), ".bak"));
    if image_id(target).ok() != Some(original) {
        return Err("原程序已被替换、移动或占用，请重新启动后再检查更新".into());
    }
    rename_no_replace(target, &backup)
        .map_err(|e| format!("无法备份原程序，请检查文件夹权限、文件占用或已有的备份。{e}"))?;
    if let Err(e) = staged.persist_noclobber(target) {
        rename_no_replace(&backup, target)
            .map_err(|err| format!("更新失败，原程序保存在 {}：{err}", backup.display()))?;
        return Err(format!("替换失败，已恢复原程序：{}", e.error));
    }
    // Keep the final image locked against writes and renames through spawn.
    let result = read_image(target)
        .map_err(|e| e.to_string())
        .and_then(|locked| {
            package.copy_verified(&locked, io::sink(), |_| {})?;
            restart(target).map_err(|e| e.to_string())
        });
    if let Err(error) = result {
        fs::rename(&backup, target)
            .map_err(|e| format!("新版启动失败，原程序保存在 {}：{e}", backup.display()))?;
        return Err(format!("新版启动失败，已恢复原程序：{error}"));
    }
    Ok(())
}

#[tauri::command]
pub async fn install_update(window: tauri::WebviewWindow, version: String) -> Result<(), String> {
    if window.label() != "main" || cfg!(debug_assertions) {
        return Err("请在正式版主窗口中安装更新".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let updater = app.state::<Updater>();
        let cached = updater.cached.try_lock().map_err(|_| BUSY)?;
        let package = cached
            .as_ref()
            .filter(|p| p.version == version)
            .ok_or("请重新检查更新")?;
        let mut restarting = RESTARTING
            .try_write()
            .map_err(|_| "有文件操作正在进行，完成后请重试")?;
        if *restarting {
            return Err("正在更新并重启".to_owned());
        }
        let target = std::env::current_exe().map_err(|e| e.to_string())?;
        replace(
            package,
            &package.destination(&downloads()?),
            &target,
            updater.original.ok_or("无法确认原程序身份，请手动更新")?,
            |path| {
                let mut command = Command::new(path);
                command.arg(RESTART).arg(process::id().to_string());
                launch(command)
            },
        )?;
        *restarting = true;
        Ok::<_, String>(())
    })
    .await
    .map_err(|e| e.to_string())??;
    window.app_handle().exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::io::Write;

    fn package(bytes: &[u8]) -> Package {
        Package {
            version: "v9.9.9".into(),
            size: bytes.len() as u64,
            sha256: Sha256::digest(bytes).into(),
        }
    }

    #[test]
    fn tampering_or_a_missing_download_cannot_replace_the_running_file() {
        let dir = tempfile::tempdir().unwrap();
        let current = dir.path().join("app.exe");
        let source = dir.path().join("update.exe");
        fs::write(&current, b"old").unwrap();
        let expected = package(b"good");
        let original = image_id(&current).unwrap();
        let run = || {
            replace(&expected, &source, &current, original, |_| {
                panic!("must not run")
            })
        };
        assert!(run().is_err());
        fs::write(&source, b"evil").unwrap();
        assert!(run().is_err());
        assert_eq!(fs::read(&current).unwrap(), b"old");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
        fs::write(&source, b"good").unwrap();
        fs::rename(&current, dir.path().join("moved.exe")).unwrap();
        fs::write(&current, b"another program").unwrap();
        assert!(run().is_err());
        assert_eq!(fs::read(&current).unwrap(), b"another program");
    }

    #[test]
    fn failed_launch_rolls_back_and_existing_backups_are_preserved() {
        let dir = tempfile::tempdir().unwrap();
        let current = dir.path().join("app.exe");
        let source = dir.path().join("update.exe");
        let backup = current.with_extension(concat!("exe.v", env!("CARGO_PKG_VERSION"), ".bak"));
        fs::write(&current, b"old").unwrap();
        fs::write(&source, b"new").unwrap();
        let expected = package(b"new");
        let original = image_id(&current).unwrap();
        let failed = replace(&expected, &source, &current, original, |installed| {
            assert_eq!(fs::read(installed)?, b"new");
            assert_eq!(fs::read(&backup)?, b"old");
            Err(io::Error::other("test launch failed"))
        });
        assert!(failed.unwrap_err().contains("已恢复原程序"));
        assert!(!backup.exists());
        fs::write(&backup, b"keep me").unwrap();
        assert!(replace(&expected, &source, &current, original, |_| panic!()).is_err());
        assert_eq!(fs::read(&current).unwrap(), b"old");
        assert_eq!(fs::read(&backup).unwrap(), b"keep me");
    }

    // Run two copies of the test harness in a private temporary directory.
    // The first replaces its *own* mapped image and waits for the second to
    // signal readiness. The second proceeds only once the old PID has exited.
    #[test]
    fn running_image_handoff() {
        const TEST: &str = "updates::install::tests::running_image_handoff";
        const NAME: &str = "琉璃 & 测试.exe";
        const ROLE: &str = "RURI_HANDOFF_TEST";
        let exe = std::env::current_exe().unwrap();
        if let Ok(role) = std::env::var(ROLE) {
            assert_eq!(exe.file_name().unwrap(), NAME);
            let dir = exe.parent().unwrap();
            if role == "old" {
                let source = dir.join("download.exe");
                let expected = package(&fs::read(&source).unwrap());
                replace(&expected, &source, &exe, image_id(&exe).unwrap(), |path| {
                    let mut child = Command::new(path);
                    child
                        .args(["--exact", TEST])
                        .env(ROLE, process::id().to_string());
                    launch(child)
                })
                .unwrap();
                assert!(!dir.join("ready").exists());
            } else {
                wait_for_previous(role.parse().unwrap()).unwrap();
                File::create_new(dir.join("ready")).unwrap();
            }
            return;
        }
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join(NAME);
        let download = root.path().join("download.exe");
        fs::copy(&exe, &target).unwrap();
        fs::copy(&exe, &download).unwrap();
        OpenOptions::new()
            .append(true)
            .open(&download)
            .unwrap()
            .write_all(b"updated")
            .unwrap();
        let output = Command::new(&target)
            .args(["--exact", TEST])
            .env(ROLE, "old")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{} {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        for _ in 0..100 {
            if root.path().join("ready").exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        assert!(
            root.path().join("ready").exists(),
            "replacement did not resume"
        );
        let backup = target.with_extension(concat!("exe.v", env!("CARGO_PKG_VERSION"), ".bak"));
        assert_eq!(
            fs::metadata(backup).unwrap().len(),
            fs::metadata(exe).unwrap().len()
        );
        assert_eq!(
            fs::metadata(target).unwrap().len(),
            fs::metadata(download).unwrap().len()
        );
    }
}
