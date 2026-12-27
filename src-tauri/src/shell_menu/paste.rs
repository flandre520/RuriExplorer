use super::*;
use crate::commands::clipboard;
use std::sync::Arc;
use windows::core::{implement, Ref, HRESULT};

// The Shell handles moves and copies without known conflicts. Record the
// completed shell item so the UI can select the actual destination.
#[implement(IFileOperationProgressSink)]
struct PasteSink {
    paths: Arc<Mutex<Vec<String>>>,
    destination: std::path::PathBuf,
}

impl PasteSink {
    fn record(&self, status: HRESULT, created: Ref<IShellItem>) {
        if status.is_err() {
            return;
        }
        let Some(item) = created.as_ref() else {
            return;
        };
        unsafe {
            let Ok(name) = item.GetDisplayName(SIGDN_FILESYSPATH) else {
                return;
            };
            let path = name.to_string();
            CoTaskMemFree(Some(name.0.cast()));
            if let Ok(path) = path {
                // Windows reports descendants of a pasted folder as well.
                if Path::new(&path).parent().is_some_and(|p| {
                    p == self.destination
                        || p.as_os_str()
                            .eq_ignore_ascii_case(self.destination.as_os_str())
                }) {
                    if let Ok(mut paths) = self.paths.lock() {
                        paths.push(path);
                    }
                }
            }
        }
    }
}

#[rustfmt::skip]
impl IFileOperationProgressSink_Impl for PasteSink_Impl {
    fn PostMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR, status: HRESULT, created: Ref<IShellItem>) -> Result<()> {
        self.record(status, created);
        Ok(())
    }
    fn PostCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR, status: HRESULT, created: Ref<IShellItem>) -> Result<()> {
        self.record(status, created);
        Ok(())
    }
    fn StartOperations(&self) -> Result<()> { Ok(()) }
    fn FinishOperations(&self, _: HRESULT) -> Result<()> { Ok(()) }
    fn PreRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
    fn PostRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Result<()> { Ok(()) }
    fn PreMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
    fn PreCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
    fn PreDeleteItem(&self, _: u32, _: Ref<IShellItem>) -> Result<()> { Ok(()) }
    fn PostDeleteItem(&self, _: u32, _: Ref<IShellItem>, _: HRESULT, _: Ref<IShellItem>) -> Result<()> { Ok(()) }
    fn PreNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
    fn PostNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR, _: &PCWSTR, _: u32, _: HRESULT, _: Ref<IShellItem>) -> Result<()> { Ok(()) }
    fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> { Ok(()) }
    fn ResetTimer(&self) -> Result<()> { Ok(()) }
    fn PauseTimer(&self) -> Result<()> { Ok(()) }
    fn ResumeTimer(&self) -> Result<()> { Ok(()) }
}

fn transfer(
    owner: HWND,
    sources: Vec<String>,
    destination: &str,
    moving: bool,
) -> std::result::Result<FileOperationResult, String> {
    if !moving && has_conflicts(&sources, Path::new(destination)) {
        crate::commands::clipboard_copy(sources, destination).map_err(|e| e.to_string())
    } else {
        shell_transfer(owner, &sources, destination, moving).map_err(|e| e.to_string())
    }
}

fn shell_transfer(
    owner: HWND,
    sources: &[String],
    destination: &str,
    moving: bool,
) -> Result<FileOperationResult> {
    let _apt = Apartment::enter()?;
    let paths = Arc::new(Mutex::new(Vec::new()));
    let sink: IFileOperationProgressSink = PasteSink {
        paths: paths.clone(),
        destination: destination.into(),
    }
    .into();
    unsafe {
        let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
        op.SetOwnerWindow(owner)?;
        let flags = if cfg!(test) {
            FOF_SILENT | FOF_NOERRORUI
        } else {
            FOF_ALLOWUNDO | FOFX_ADDUNDORECORD | FOFX_SHOWELEVATIONPROMPT | FOF_NOCONFIRMMKDIR
        };
        op.SetOperationFlags(flags)?;
        let folder: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(destination), None)?;
        for src in sources {
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(src), None)?;
            if moving {
                op.MoveItem(&item, &folder, PCWSTR::null(), &sink)?;
            } else {
                op.CopyItem(&item, &folder, PCWSTR::null(), &sink)?;
            }
        }
        let error = match op.PerformOperations() {
            Err(e) => Some(e.to_string()),
            Ok(()) if op.GetAnyOperationsAborted()?.as_bool() => {
                Some("部分项目已跳过或取消".into())
            }
            Ok(()) => None,
        };
        let affected_paths = std::mem::take(&mut *paths.lock().unwrap());
        Ok(FileOperationResult {
            ok: error.is_none(),
            affected_paths,
            error,
            conflicts: vec![],
        })
    }
}

#[test]
fn reports_actual_shell_targets() {
    use std::fs;
    let root = std::env::temp_dir().join(format!("ruri-shell-paste-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let destination = root.join("粘贴");
    fs::create_dir(&destination).unwrap();
    let folder = root.join("目录");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("nested.txt"), "nested").unwrap();
    let file = root.join("示例.txt");
    fs::write(&file, "original").unwrap();
    let sources = [file.display().to_string(), folder.display().to_string()];
    let dest = destination.to_str().unwrap();
    assert!(!has_conflicts(&sources, &destination));
    assert!(has_conflicts(
        &[sources[0].clone(), sources[0].clone()],
        &destination
    ));
    let copy = transfer(HWND::default(), sources.to_vec(), dest, false).unwrap();
    assert!(has_conflicts(&sources, &destination));
    let pending = transfer(HWND::default(), sources.to_vec(), dest, false).unwrap();
    assert_eq!(pending.conflicts.len(), 2);
    assert!(pending.affected_paths.is_empty());
    let same_folder = transfer(
        HWND::default(),
        sources[..1].to_vec(),
        root.to_str().unwrap(),
        false,
    )
    .unwrap();
    let item = &same_folder.conflicts[0];
    assert!(item.same_file && !item.can_overwrite);
    let duplicate = tauri::async_runtime::block_on(crate::commands::resolve_copy_conflicts(vec![
        crate::models::CopyDecision {
            source: item.source.clone(),
            target: item.target.clone(),
            choice: crate::models::CopyChoice::Rename { name: None },
        },
    ]))
    .unwrap();
    let moved = transfer(
        HWND::default(),
        duplicate.affected_paths.clone(),
        dest,
        true,
    )
    .unwrap();
    let duplicate_path = Path::new(&duplicate.affected_paths[0]);
    assert!(copy.ok && duplicate.ok && moved.ok);
    assert_eq!(copy.affected_paths.len(), 2, "{copy:?}");
    assert!(copy
        .affected_paths
        .contains(&destination.join("示例.txt").display().to_string()));
    assert!(copy
        .affected_paths
        .contains(&destination.join("目录").display().to_string()));
    assert_ne!(duplicate_path, file);
    assert!(!duplicate_path.exists() && file.exists());
    assert_eq!(
        moved.affected_paths,
        [destination
            .join(duplicate_path.file_name().unwrap())
            .display()
            .to_string()]
    );
    assert_eq!(
        fs::read_to_string(&moved.affected_paths[0]).unwrap(),
        "original"
    );
    fs::remove_dir_all(root).unwrap();
}

fn has_conflicts(sources: &[String], destination: &Path) -> bool {
    let mut names = std::collections::HashSet::new();
    sources.iter().any(|source| {
        Path::new(source).file_name().is_some_and(|name| {
            !names.insert(name.to_string_lossy().to_lowercase())
                || std::fs::symlink_metadata(destination.join(name)).is_ok()
        })
    })
}

pub(super) async fn run(
    window: tauri::WebviewWindow,
    destination: String,
    qq_images_only: bool,
) -> std::result::Result<FileOperationResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (sources, cut, from_qq) = clipboard::read_files().map_err(|e| e.to_string())?;
        let owner = window.hwnd().map_err(|e| e.to_string())?;
        let count = sources.len();
        let result = if qq_images_only && from_qq {
            crate::commands::transfer_qq_images(sources, &destination, cut.is_some())
                .map_err(|e| e.to_string())?
        } else {
            transfer(owner, sources, &destination, cut.is_some())?
        };
        if let Some(sequence) = cut.filter(|_| result.ok && result.affected_paths.len() == count) {
            clipboard::finish_cut(sequence);
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
