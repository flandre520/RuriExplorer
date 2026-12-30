use super::*;
use tauri::async_runtime::block_on;

pub(super) struct Scratch(pub(super) PathBuf);
impl Scratch {
    pub(super) fn new(base: &Path) -> Self {
        // Parallel tests can start in the same Windows clock tick.
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = base.join(format!(
            "Ruri 测试 {}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}

#[test]
fn windows_name_order() {
    use ::windows::{
        core::HSTRING,
        Win32::{
            Foundation::LPARAM,
            System::Com::CoTaskMemFree,
            System::Ole::{OleInitialize, OleUninitialize},
            UI::Shell::*,
        },
    };
    let root = Scratch::new(&std::env::temp_dir());
    let dirs = [
        "图10",
        "图2",
        "_导出",
        "Z",
        "001",
        "1",
        "10",
        "2",
        "新建文件夹",
        "新建文件夹 (10)",
        "新建文件夹 (2)",
    ];
    let files = [
        "图001.png",
        "图1.png",
        "图10.png",
        "图2.png",
        "A.txt",
        "file-1.jpg",
        "file.jpg",
        "file (1).jpg",
        "file.txt",
        "file01.jpg",
        "file1.jpg",
        "file2.jpg",
        "file10.jpg",
        "_temp.jpg",
        "20261217_163400.jpg",
        "IMG_2.png",
        "IMG_10.jpg",
        "相册.txt",
        "000.txt",
        "0.txt",
        "a().png",
        "a1.jpg",
        "A+1.jpg",
        "(a).jpg",
        "!1.txt",
    ];
    for dir in dirs {
        fs::create_dir(root.0.join(dir)).unwrap();
    }
    for file in files {
        fs::write(root.0.join(file), "").unwrap();
    }
    let path = display(&root.0);
    unsafe {
        OleInitialize(None).unwrap();
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(&path), None).unwrap();
        let folder: IShellFolder = item.BindToHandler(None, &BHID_SFObject).unwrap();
        let mut ids: Vec<_> = dirs
            .into_iter()
            .chain(files)
            .map(|s| {
                let pidl = ILCreateFromPathW(&HSTRING::from(display(&root.0.join(s))));
                assert!(!pidl.is_null());
                (s, pidl)
            })
            .collect();
        ids.sort_by(|a, b| {
            let result = folder.CompareIDs(LPARAM(0), ILFindLastID(a.1), ILFindLastID(b.1));
            assert!(result.is_ok());
            (result.0 as i16).cmp(&0)
        });
        let expected: Vec<_> = ids.iter().map(|x| x.0).collect();
        for (_, pidl) in ids {
            CoTaskMemFree(Some(pidl.cast()));
        }
        drop(folder);
        drop(item);
        OleUninitialize();
        let result = block_on(list_directory(path, false)).unwrap();
        assert_eq!(
            result
                .entries
                .iter()
                .map(|e| e.name.as_str())
                .collect::<Vec<_>>(),
            expected
        );
    }
}

#[test]
fn listing_and_previews() {
    let root = Scratch::new(&std::env::temp_dir());
    let file = root.0.join("说明.MD");
    fs::write(&file, "你好\nhello").unwrap();
    let hidden = root.0.join("hidden.txt");
    fs::write(&hidden, [0xff]).unwrap();
    let wide = windows::wide(&hidden).unwrap();
    assert_ne!(
        unsafe {
            windows_sys::Win32::Storage::FileSystem::SetFileAttributesW(
                wide.as_ptr(),
                FILE_ATTRIBUTE_HIDDEN,
            )
        },
        0
    );
    let path = display(&root.0);
    let listing = block_on(list_directory(format!("{path}\\"), false)).unwrap();
    assert_eq!(listing.total_count, 1);
    assert_eq!(listing.entries[0].kind, "markdown");
    let wire = serde_json::to_value(&listing.entries[0]).unwrap();
    assert_eq!(wire["path"], display(&file));
    for key in ["id", "childCount", "thumbnailUrl"] {
        assert!(wire.get(key).is_none(), "redundant field: {key}");
    }
    assert_eq!(listing.parent_path, root.0.parent().map(display));
    assert_eq!(
        block_on(list_directory(path.clone(), true))
            .unwrap()
            .total_count,
        2
    );
    let text = block_on(read_file_preview(display(&file), Some(4))).unwrap();
    assert!(text.truncated);
    assert_eq!(text.text_content.as_deref(), Some("你"));
    assert_eq!(
        preview(display(&hidden), 10)
            .unwrap()
            .text_content
            .as_deref(),
        Some("�")
    );
    let image = root.0.join("test.png");
    image::RgbImage::new(12, 9).save(&image).unwrap();
    let with_image = block_on(list_directory(path.clone(), false)).unwrap();
    let photo = with_image
        .entries
        .iter()
        .find(|e| e.kind == "image")
        .unwrap();
    assert_eq!(
        serde_json::to_value(photo).unwrap()["thumbnailUrl"],
        display(&image)
    );
    let data = preview(display(&image), 0).unwrap();
    assert_eq!(data.dimensions, Some((12, 9)));
    assert_eq!(data.asset_url, Some(display(&image)));
    fs::create_dir(root.0.join("empty")).unwrap();
    let summary = preview(path, 0).unwrap().folder_summary.unwrap();
    assert_eq!((summary.file_count, summary.folder_count), (3, 1));
}

#[test]
fn safe_mutations() {
    let root = Scratch::new(&std::env::temp_dir());
    let path = display(&root.0);
    for bad in ["..", "../bad", "a\\b", "a:b", "NUL.txt", "COM1", "bad."] {
        assert!(operations::child(&root.0, bad).is_err());
    }
    assert!(
        block_on(create_folder(path.clone(), "folder.v1".into()))
            .unwrap()
            .ok
    );
    let folder = root.0.join("folder.v1");
    let file = folder.join("a.txt");
    assert!(
        block_on(create_text_file(display(&folder), "a.txt".into()))
            .unwrap()
            .ok
    );
    assert_eq!(fs::metadata(&file).unwrap().len(), 0);
    fs::write(&file, "original").unwrap();
    assert!(
        !block_on(create_text_file(display(&folder), "a.txt".into()))
            .unwrap()
            .ok
    );
    assert_eq!(fs::read_to_string(&file).unwrap(), "original");
    fs::write(folder.join("b.txt"), "other").unwrap();
    assert!(
        !block_on(rename_entry(display(&file), "b.txt".into()))
            .unwrap()
            .ok
    );
    assert_eq!(fs::read_to_string(folder.join("b.txt")).unwrap(), "other");
    assert!(
        block_on(rename_entry(display(&file), "c.txt".into()))
            .unwrap()
            .ok
    );
    assert!(
        !block_on(copy_entries(vec![display(&folder)], display(&folder), None))
            .unwrap()
            .ok
    );
    let copied = block_on(copy_entries(vec![display(&folder)], path.clone(), None)).unwrap();
    assert!(copied.ok && copied.affected_paths.is_empty());
    let [item] = copied.conflicts.as_slice() else {
        panic!("{copied:?}")
    };
    assert!(item.same_file && !item.can_overwrite);
    let copied = block_on(resolve_copy_conflicts(vec![CopyDecision {
        source: item.source.clone(),
        target: item.target.clone(),
        choice: CopyChoice::Rename { name: None },
    }]))
    .unwrap();
    assert!(copied.ok, "{:?}", copied.error);
    let copy = root.0.join("folder.v1 - 副本");
    assert_eq!(fs::read_to_string(copy.join("c.txt")).unwrap(), "original");
    let moved = block_on(move_entries(
        vec![display(&copy.join("c.txt"))],
        display(&folder),
        None,
    ))
    .unwrap();
    assert!(moved.ok, "{:?}", moved.error);
    assert!(folder.join("c - 副本.txt").exists());
    assert!(!copy.join("c.txt").exists());
    let (sent, received) = std::sync::mpsc::channel();
    let progress = tauri::ipc::Channel::new(move |message| {
        if let tauri::ipc::InvokeResponseBody::Json(value) = message {
            sent.send(value).unwrap();
        }
        Ok(())
    });
    let result = block_on(delete_entries(
        vec![display(&copy), display(&copy)],
        false,
        progress,
    ))
    .unwrap();
    assert!(!result.ok);
    assert_eq!(result.affected_paths, vec![display(&copy)]);
    assert_eq!(received.try_iter().collect::<Vec<_>>(), ["1"]);
    assert!(!copy.exists());
}

#[test]
fn copy_conflict_waits_for_a_choice_and_rechecks_before_replacing() {
    let root = Scratch::new(&std::env::temp_dir());
    let dest = root.0.join("目标");
    fs::create_dir(&dest).unwrap();
    let src = root.0.join("已有.txt");
    let other = root.0.join("其他.txt");
    let target = dest.join("已有.txt");
    fs::write(&src, "new data").unwrap();
    fs::write(&other, "other").unwrap();
    fs::write(&target, "old").unwrap();
    let result = block_on(copy_entries(
        vec![display(&src), display(&other)],
        display(&dest),
        None,
    ))
    .unwrap();
    assert!(result.ok);
    assert_eq!(result.affected_paths, [display(&dest.join("其他.txt"))]);
    let [item] = result.conflicts.as_slice() else {
        panic!("{result:?}")
    };
    assert!(item.can_overwrite && !item.same_file);
    assert_eq!(item.source_size, Some(8));
    assert_eq!(item.target_size, Some(3));
    assert_eq!(item.suggested_name, "已有 - 副本.txt");
    assert_eq!(fs::read_to_string(&target).unwrap(), "old");

    let overwrite = |item: &CopyConflict| {
        let decision = serde_json::from_value(serde_json::json!({
            "action": "overwrite", "source": item.source, "target": item.target, "revision": item.revision
        })).unwrap();
        block_on(resolve_copy_conflicts(vec![decision])).unwrap()
    };
    fs::write(&target, "updated by someone else").unwrap();
    let stale = overwrite(item);
    assert!(stale.ok && stale.affected_paths.is_empty());
    assert_eq!(
        fs::read_to_string(&target).unwrap(),
        "updated by someone else"
    );
    let replaced = overwrite(&stale.conflicts[0]);
    assert!(replaced.ok && replaced.conflicts.is_empty());
    assert_eq!(replaced.affected_paths, [display(&target)]);
    assert_eq!(fs::read_to_string(&target).unwrap(), "new data");
    assert_eq!(fs::read_to_string(&src).unwrap(), "new data");
    assert_eq!(fs::read_dir(&dest).unwrap().count(), 2);

    let same = block_on(copy_entries(vec![display(&src)], display(&root.0), None)).unwrap();
    assert!(same.conflicts[0].same_file && !same.conflicts[0].can_overwrite);
    assert!(overwrite(&same.conflicts[0]).affected_paths.is_empty());
    assert_eq!(fs::read_to_string(&src).unwrap(), "new data");
}

#[test]
fn copy_rename_validates_the_name_and_never_silently_replaces_another_file() {
    let root = Scratch::new(&std::env::temp_dir());
    let src = root.0.join("照片.png");
    let taken = root.0.join("照片 - 副本.png");
    fs::write(&src, "picture").unwrap();
    fs::write(&taken, "keep").unwrap();
    let copy = block_on(copy_entries(vec![display(&src)], display(&root.0), None)).unwrap();
    let item = &copy.conflicts[0];
    assert_eq!(item.suggested_name, "照片 - 副本 (2).png");
    let rename = |name: Option<&str>| {
        let decision = serde_json::from_value(serde_json::json!({
            "action": "rename", "source": item.source, "target": item.target, "name": name
        }))
        .unwrap();
        block_on(resolve_copy_conflicts(vec![decision])).unwrap()
    };
    assert!(!rename(Some(r"..\invalid.png")).ok);
    let again = rename(Some("照片 - 副本.png"));
    assert_eq!(again.conflicts[0].target, display(&taken));
    assert_eq!(fs::read_to_string(&taken).unwrap(), "keep");
    for (name, expected) in [
        (Some("自定义.png"), "自定义.png"),
        (None, "照片 - 副本 (2).png"),
        (None, "照片 - 副本 (3).png"),
    ] {
        let result = rename(name);
        assert!(result.ok && result.conflicts.is_empty());
        assert_eq!(result.affected_paths, [display(&root.0.join(expected))]);
        assert_eq!(
            fs::read_to_string(&result.affected_paths[0]).unwrap(),
            "picture"
        );
    }
}

#[test]
fn timestamped_imports_preserve_extensions_and_skip_conflicts() {
    let root = Scratch::new(&std::env::temp_dir());
    let dest = root.0.join("imported");
    fs::create_dir(&dest).unwrap();
    let photo = root.0.join("图片 1.JPG");
    let doc = root.0.join("note.txt");
    let plain = root.0.join("LICENSE");
    let folder = root.0.join("original");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("nested.png"), "nested").unwrap();
    fs::write(&photo, "image").unwrap();
    fs::write(&doc, "text").unwrap();
    fs::write(&plain, "no extension").unwrap();
    let stamp = "20261217_040509";
    let import = |paths: &[&Path], moving| {
        let result = operations::transfer_batch(
            paths.iter().map(|p| display(p)).collect(),
            &dest,
            moving,
            Some(stamp),
            false,
        )
        .unwrap();
        assert!(result.ok, "{:?}", result.error);
        result.affected_paths
    };
    let single = import(&[&photo], false);
    assert_eq!(single, [display(&dest.join("20261217_040509.JPG"))]);
    assert_eq!(fs::read_to_string(&photo).unwrap(), "image");
    // A second paste in the same second must leave the first file intact.
    fs::write(&photo, "changed").unwrap();
    let second = import(&[&photo], false);
    assert_eq!(second, [display(&dest.join("20261217_040509_001.JPG"))]);
    assert_eq!(fs::read_to_string(&single[0]).unwrap(), "image");
    let multiple = import(&[&photo, &folder, &doc, &plain], false);
    assert_eq!(
        multiple,
        [
            display(&dest.join("20261217_040509_002.JPG")),
            display(&dest.join("original")),
            display(&dest.join("20261217_040509_003.txt")),
            display(&dest.join("20261217_040509_004")),
        ]
    );
    assert_eq!(
        fs::read_to_string(dest.join("original/nested.png")).unwrap(),
        "nested"
    );
    assert_eq!(fs::read_to_string(&multiple[0]).unwrap(), "changed");
    let moved = import(&[&doc], true);
    assert!(!doc.exists());
    assert_eq!(fs::read_to_string(&moved[0]).unwrap(), "text");
    assert!(photo.exists() && plain.exists());
}

#[test]
fn manual_timestamp_rename_is_in_place_and_validates_entire_selection() {
    let root = Scratch::new(&std::env::temp_dir());
    let first = root.0.join("原件.JPG");
    let second = root.0.join("data.txt");
    let folder = root.0.join("sub");
    fs::create_dir(&folder).unwrap();
    fs::write(&first, "first").unwrap();
    fs::write(&second, "second").unwrap();
    fs::write(folder.join("nested.txt"), "nested").unwrap();
    for rejected in [&folder, &folder.join("nested.txt")] {
        assert!(
            operations::rename_selected(vec![display(&first), display(rejected)], &root.0).is_err()
        );
        assert!(first.exists());
    }
    let result = block_on(rename_selected_files(
        vec![display(&second), display(&first)],
        display(&root.0),
    ))
    .unwrap();
    assert!(result.ok && !first.exists() && !second.exists());
    assert!(result.affected_paths[0].ends_with("_001.txt"));
    assert!(result.affected_paths[1].ends_with("_002.JPG"));
    assert_eq!(
        fs::read_to_string(&result.affected_paths[1]).unwrap(),
        "first"
    );
    assert!(folder.join("nested.txt").exists());
}

#[test]
fn qq_rename_only_numbers_images_in_mixed_transfers() {
    let root = Scratch::new(&std::env::temp_dir());
    let dest = root.0.join("target");
    fs::create_dir(&dest).unwrap();
    let names = ["一.PNG", "note.txt", "two.jpg"];
    let paths = names.map(|name| {
        let path = root.0.join(name);
        fs::write(&path, name).unwrap();
        display(&path)
    });
    let copy = transfer_qq_images(paths[..2].to_vec(), dest.to_str().unwrap(), false).unwrap();
    assert!(copy.ok && copy.affected_paths[0].ends_with(".PNG"));
    assert_eq!(
        Path::new(&copy.affected_paths[0])
            .file_stem()
            .unwrap()
            .len(),
        15
    );
    assert_eq!(copy.affected_paths[1], display(&dest.join("note.txt")));
    assert!(root.0.join(names[0]).exists());
    let moved = block_on(move_qq_files(paths.to_vec(), display(&dest))).unwrap();
    assert!(moved.ok && moved.affected_paths[0].ends_with("_001.PNG"));
    assert!(moved.affected_paths[2].ends_with("_002.jpg"));
    assert_eq!(
        fs::read_to_string(dest.join("note.txt")).unwrap(),
        "note.txt"
    );
    assert!(!root.0.join(names[0]).exists());
}

#[test]
fn timestamped_command_numbers_only_files_and_reports_partial_failure() {
    let root = Scratch::new(&std::env::temp_dir());
    let file = root.0.join("样本.txt");
    let dest = root.0.join("target");
    fs::create_dir(&dest).unwrap();
    fs::write(&file, "example").unwrap();
    let result = block_on(copy_entries(
        vec![display(&file), display(&file)],
        display(&dest),
        Some(true),
    ))
    .unwrap();
    assert!(result.ok);
    let names: Vec<_> = result
        .affected_paths
        .iter()
        .map(|p| Path::new(p).file_name().unwrap().to_str().unwrap())
        .collect();
    assert_eq!(names[0].len(), 23);
    assert_eq!(&names[0][8..9], "_");
    assert_eq!(&names[0][..15], &names[1][..15]);
    assert!(names[0].ends_with("_001.txt") && names[1].ends_with("_002.txt"));
    let missing = root.0.join("absent");
    let result = block_on(move_entries(
        vec![display(&file), display(&missing)],
        display(&dest),
        Some(true),
    ))
    .unwrap();
    assert!(!result.ok);
    assert_eq!(result.affected_paths.len(), 1);
    assert_eq!(
        fs::read_to_string(&result.affected_paths[0]).unwrap(),
        "example"
    );
    assert!(!file.exists());
}

#[test]
fn move_tree_between_project_and_temp() {
    let src = Scratch::new(Path::new(env!("CARGO_MANIFEST_DIR")));
    let dest = Scratch::new(&std::env::temp_dir());
    let folder = src.0.join("tree");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("nested.txt"), "hello").unwrap();
    let target = operations::move_entry(&folder, &dest.0).unwrap();
    assert!(!folder.exists());
    assert_eq!(
        fs::read_to_string(target.join("nested.txt")).unwrap(),
        "hello"
    );
}

#[test]
fn windows_roots() {
    for root in [r"C:\", r"\\server\share\"] {
        assert!(Path::new(root).parent().is_none());
        assert!(operations::rename_entry(Path::new(root), "new").is_err());
    }
    assert!(!windows::drives().unwrap().is_empty());
}

#[test]
fn tab_watchers_survive_other_tabs_closing() {
    use std::{sync::mpsc, time::Duration};
    let a = Scratch::new(&std::env::temp_dir());
    let b = Scratch::new(&std::env::temp_dir());
    let mut watches = windows::DirectoryWatches::default();
    let (tx, rx) = mpsc::channel();
    for (folder, tab) in [(&a, 1), (&b, 2), (&a, 3)] {
        let tx = tx.clone();
        watches
            .update(display(&folder.0), false, move || {
                let _ = tx.send(tab);
            })
            .unwrap();
    }
    watches.update(display(&a.0), true, || {}).unwrap();
    fs::write(a.0.join("one"), []).unwrap();
    fs::write(b.0.join("two"), []).unwrap();
    let mut events = [0; 2];
    for event in &mut events {
        *event = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    }
    events.sort();
    assert_eq!(events, [1, 2]);
    watches.update(display(&a.0), true, || {}).unwrap();
    fs::write(a.0.join("closed"), []).unwrap();
    assert_eq!(
        rx.recv_timeout(Duration::from_millis(350)),
        Err(mpsc::RecvTimeoutError::Timeout)
    );
}

#[test]
fn watcher_coalesces_writes() {
    use std::{sync::mpsc, time::Duration};
    let root = Scratch::new(&std::env::temp_dir());
    let (tx, rx) = mpsc::channel();
    let watcher = windows::start_watcher(&root.0, move || {
        let _ = tx.send(());
    })
    .unwrap();
    for i in 0..5 {
        fs::write(root.0.join("test.txt"), [i]).unwrap();
        std::thread::sleep(Duration::from_millis(15));
    }
    rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(
        rx.recv_timeout(Duration::from_millis(300)),
        Err(mpsc::RecvTimeoutError::Timeout)
    );
    drop(watcher);
}

#[test]
fn failed_cross_volume_move_keeps_source() {
    use std::os::windows::fs::OpenOptionsExt;
    let src = Scratch::new(Path::new(env!("CARGO_MANIFEST_DIR")));
    let dest = Scratch::new(&std::env::temp_dir());
    if src.0.components().next() == dest.0.components().next() {
        return;
    }
    let folder = src.0.join("locked");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("a.txt"), "keep").unwrap();
    let locked = folder.join("z.txt");
    fs::write(&locked, "locked").unwrap();
    let handle = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&locked)
        .unwrap();
    assert!(operations::move_entry(&folder, &dest.0).is_err());
    drop(handle);
    assert_eq!(fs::read_to_string(folder.join("a.txt")).unwrap(), "keep");
    assert_eq!(fs::read_to_string(locked).unwrap(), "locked");
}

#[test]
#[ignore = "uses the Windows Recycle Bin for one temporary test file"]
fn recycle_roundtrip() {
    let root = Scratch::new(&std::env::temp_dir());
    let file = root.0.join("回收站验证.txt");
    fs::write(&file, "temporary").unwrap();
    operations::delete(&file, true).unwrap();
    let listing = block_on(list_directory(explorer::RECYCLE_BIN.into(), false)).unwrap();
    let entry = listing
        .entries
        .into_iter()
        .find(|e| e.original_path.as_deref() == file.to_str())
        .unwrap();
    block_on(restore_entry(entry.path)).unwrap();
    assert_eq!(entry.name, "回收站验证.txt");
    assert_eq!(entry.size, 9);
    assert_eq!(fs::read_to_string(file).unwrap(), "temporary");
}

#[test]
fn folder_images_are_direct_filtered_and_bounded() {
    let root = Scratch::new(&std::env::temp_dir());
    let path = display(&root.0);
    let images =
        |hidden| block_on(folder_images(path.clone(), hidden, "children-test".into())).unwrap();
    assert!(images(false).is_empty());
    let nested = root.0.join("folder.jpg");
    fs::create_dir(&nested).unwrap();
    fs::write(nested.join("nested.png"), []).unwrap();
    fs::write(root.0.join("notes.txt"), []).unwrap();
    let hidden = root.0.join("hidden.png");
    fs::write(&hidden, []).unwrap();
    let wide = windows::wide(&hidden).unwrap();
    assert_ne!(
        unsafe {
            windows_sys::Win32::Storage::FileSystem::SetFileAttributesW(
                wide.as_ptr(),
                FILE_ATTRIBUTE_HIDDEN,
            )
        },
        0
    );
    assert!(images(false).is_empty());
    assert_eq!(images(true), vec![display(&hidden)]);
    for i in 0..6 {
        image::RgbImage::new(4, 4)
            .save(root.0.join(format!("图片 {i}.PNG")))
            .unwrap();
    }
    let result = images(false);
    assert_eq!(result.len(), 4);
    assert!(result.iter().all(|p| p.ends_with(".PNG")));
}

#[test]
fn windows_executable_icon() {
    let path = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("explorer.exe");
    let bytes = thumbnails::png(&path, &false.into()).unwrap();
    let icon = image::load_from_memory(&bytes).unwrap().into_rgba8();
    assert_eq!(icon.width(), icon.height());
    assert!(icon.width() >= 32 && icon.width() <= 192);
    assert!(icon.pixels().any(|pixel| pixel[3] != 0));
    assert!(icon.pixels().any(|pixel| pixel[3] == 0));
}

#[test]
fn windows_shortcut_icons() {
    use ::windows::{
        core::{Interface, HSTRING},
        Win32::{
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            },
            UI::Shell::{IShellLinkW, ShellLink},
        },
    };
    let root = Scratch::new(&std::env::temp_dir());
    let windows = PathBuf::from(std::env::var_os("SystemRoot").unwrap());
    let target = windows.join("explorer.exe");
    let plain = root.0.join("资源管理器 - 快捷方式.lnk");
    let custom = root.0.join("自定义图标.LNK");
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
        for path in [&plain, &custom] {
            let link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            link.SetPath(&HSTRING::from(target.as_os_str())).unwrap();
            if path == &custom {
                link.SetIconLocation(
                    &HSTRING::from(windows.join("System32/shell32.dll").as_os_str()),
                    3,
                )
                .unwrap();
            }
            link.cast::<IPersistFile>()
                .unwrap()
                .Save(&HSTRING::from(path.as_os_str()), true)
                .unwrap();
        }
        CoUninitialize();
    }
    let icon = |path: &Path| {
        let bytes = thumbnails::png(path, &false.into()).unwrap();
        image::load_from_memory(&bytes).unwrap().into_rgba8()
    };
    let normal = icon(&plain);
    let custom = icon(&custom);
    assert!(normal.pixels().any(|pixel| pixel[3] > 0));
    assert!(custom.pixels().any(|pixel| pixel[3] > 0));
    assert!(normal != custom);
    assert!(
        normal == icon(&target),
        "shortcut should use the target icon"
    );
}

#[test]
fn bounded_thumbnail() {
    let root = Scratch::new(&std::env::temp_dir());
    let file = root.0.join("预览.png");
    image::RgbImage::from_pixel(1024, 512, image::Rgb([220, 30, 5]))
        .save(&file)
        .unwrap();
    let bytes = thumbnails::png(&file, &false.into()).unwrap();
    let img = image::load_from_memory(&bytes).unwrap().into_rgb8();
    assert!(img.width() <= 192 && img.height() <= 192);
    assert!(img.get_pixel(1, 1)[0] > 180);
    assert!(thumbnails::children(&root.0, false, &true.into()).is_err());
}

#[test]
fn cancel_running_thumbnail() {
    thumbnails::cancel("before-start");
    assert!(block_on(thumbnails::run(
        "before-start".into(),
        |_| -> io::Result<()> {
            panic!("cancelled work must not start");
        }
    ))
    .is_err());
    use std::sync::{atomic::Ordering, mpsc};
    let (tx, rx) = mpsc::channel();
    let worker = std::thread::spawn(move || {
        block_on(thumbnails::run("cancel-test".into(), move |flag| {
            tx.send(()).unwrap();
            let start = Instant::now();
            while !flag.load(Ordering::Acquire) && start.elapsed().as_secs() < 2 {
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            Ok(())
        }))
    });
    rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap();
    thumbnails::cancel("cancel-test");
    assert!(worker.join().unwrap().is_err());
}

#[test]
#[ignore = "set RURI_GRID_FIXTURE to a local image collection for a read-only stress test"]
fn grid_collection() {
    let root = std::env::var("RURI_GRID_FIXTURE").unwrap();
    let listing = block_on(list_directory(root.clone(), true)).unwrap();
    let cancel = false.into();
    let mut paths = Vec::new();
    for entry in listing.entries {
        if entry.is_dir {
            let children = thumbnails::children(Path::new(&entry.path), true, &cancel).unwrap();
            assert!(children.len() <= 4);
            assert!(children
                .iter()
                .all(|p| Path::new(p).parent() == Some(Path::new(&entry.path))));
            paths.extend(children);
        } else if entry.kind == "image" {
            paths.push(entry.path)
        }
    }
    let total = paths.len();
    let mut count = 0;
    let mut bytes = 0;
    let mut input = 0;
    for p in paths {
        let path = Path::new(&p);
        input += fs::metadata(path).unwrap().len();
        if let Ok(data) = thumbnails::png(path, &cancel) {
            assert!(data.len() < 200_000);
            bytes += data.len();
            count += 1;
        }
    }
    println!("thumbnails={count}/{total} input={input} output={bytes}");
    assert!(count > 0);
}
