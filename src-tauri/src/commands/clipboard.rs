use ::windows::Win32::System::Ole::{CF_HDROP, DROPEFFECT_COPY, DROPEFFECT_MOVE};
use std::{io, ptr::null_mut};
use windows_sys::Win32::{
    Foundation::{GlobalFree, HGLOBAL, HWND},
    System::{
        DataExchange::{
            CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardOwner,
            GetClipboardSequenceNumber, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
        },
        Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GHND},
    },
    UI::Shell::{DragQueryFileW, CFSTR_PREFERREDDROPEFFECT, DROPFILES, HDROP},
};

struct Clipboard;
impl Clipboard {
    fn open(owner: HWND) -> io::Result<Self> {
        for delay in [0, 10, 20, 40, 80] {
            std::thread::sleep(std::time::Duration::from_millis(delay));
            if unsafe { OpenClipboard(owner) } != 0 {
                return Ok(Self);
            }
        }
        Err(io::Error::other("剪贴板正在使用中，请重试"))
    }
}
impl Drop for Clipboard {
    fn drop(&mut self) {
        unsafe {
            CloseClipboard();
        }
    }
}

struct Block(HGLOBAL);

impl Drop for Block {
    fn drop(&mut self) {
        unsafe {
            GlobalFree(self.0);
        }
    }
}

impl Block {
    fn new(len: usize, fill: impl FnOnce(*mut u8)) -> io::Result<Self> {
        unsafe {
            let handle = GlobalAlloc(GHND, len);
            if handle.is_null() {
                return Err(io::Error::last_os_error());
            }
            let block = Self(handle);
            let data = GlobalLock(handle);
            if data.is_null() {
                return Err(io::Error::last_os_error());
            }
            fill(data.cast());
            GlobalUnlock(handle);
            Ok(block)
        }
    }

    fn publish(self, format: u32) -> io::Result<()> {
        if unsafe { SetClipboardData(format, self.0) }.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SetClipboardData transfers ownership only on success.
        std::mem::forget(self);
        Ok(())
    }
}

fn drop_effect(value: u32) -> io::Result<(u32, Block)> {
    let format = unsafe { RegisterClipboardFormatW(CFSTR_PREFERREDDROPEFFECT) };
    if format == 0 {
        return Err(io::Error::last_os_error());
    }
    let effect = Block::new(size_of::<u32>(), |data| unsafe {
        data.cast::<u32>().write(value);
    })?;
    Ok((format, effect))
}

// Attach the preference to this drag alone, leaving Ctrl+C and the clipboard intact.
pub(crate) fn prefer_move(data: &::windows::Win32::System::Com::IDataObject) -> io::Result<()> {
    use ::windows::Win32::{
        Foundation::HGLOBAL,
        System::Com::{DVASPECT_CONTENT, FORMATETC, STGMEDIUM, STGMEDIUM_0, TYMED_HGLOBAL},
    };
    let (format, effect) = drop_effect(DROPEFFECT_MOVE.0)?;
    let spec = FORMATETC {
        cfFormat: format as u16,
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
        ..Default::default()
    };
    let medium = STGMEDIUM {
        tymed: spec.tymed,
        u: STGMEDIUM_0 {
            hGlobal: HGLOBAL(effect.0),
        },
        ..Default::default()
    };
    unsafe { data.SetData(&spec, &medium, true) }.map_err(io::Error::other)?;
    std::mem::forget(effect);
    Ok(())
}

fn file_list(files: &[String]) -> io::Result<Block> {
    if files.is_empty()
        || files
            .iter()
            .any(|p| !std::path::Path::new(p).is_absolute() || p.contains('\0'))
    {
        return Err(io::Error::other("没有有效的文件路径"));
    }
    let raw: Vec<u16> = files
        .iter()
        .flat_map(|path| path.encode_utf16().chain([0]))
        .chain([0])
        .collect();
    let header = size_of::<DROPFILES>();
    Block::new(header + raw.len() * 2, |data| unsafe {
        let info = data.cast::<DROPFILES>();
        (*info).pFiles = header as u32;
        (*info).fWide = 1;
        data.add(header)
            .cast::<u16>()
            .copy_from_nonoverlapping(raw.as_ptr(), raw.len());
    })
}

#[tauri::command]
pub async fn copy_files_to_clipboard(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
) -> Result<u32, String> {
    let owner = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
    super::blocking(move || {
        // Prepare both formats before replacing the user's current clipboard.
        let files = file_list(&paths)?;
        let (format, effect) = drop_effect(DROPEFFECT_COPY.0)?;
        let _clipboard = Clipboard::open(owner as HWND)?;
        if unsafe { EmptyClipboard() } == 0 {
            return Err(io::Error::last_os_error());
        }
        files.publish(CF_HDROP.0.into())?;
        effect.publish(format)?;
        Ok(unsafe { GetClipboardSequenceNumber() })
    })
    .await
}

// The caller must keep the HDROP alive while reading the list.
pub(crate) unsafe fn paths(drop: HDROP) -> io::Result<Vec<String>> {
    let count = DragQueryFileW(drop, u32::MAX, null_mut(), 0);
    if count == 0 {
        return Err(io::Error::other("剪贴板中没有可粘贴的文件"));
    }
    let mut files = Vec::new();
    for index in 0..count {
        let len = DragQueryFileW(drop, index, null_mut(), 0);
        if !(1..=32767).contains(&len) {
            return Err(io::Error::other("剪贴板中的文件路径无效"));
        }
        let mut name = vec![0; len as usize + 1];
        if DragQueryFileW(drop, index, name.as_mut_ptr(), len + 1) != len {
            return Err(io::Error::other("读取剪贴板文件路径失败"));
        }
        files.push(String::from_utf16(&name[..len as usize]).map_err(io::Error::other)?);
    }
    Ok(files)
}

pub(crate) fn read_files() -> io::Result<(Vec<String>, Option<u32>, bool)> {
    let _clipboard = Clipboard::open(null_mut())?;
    unsafe {
        let drop = GetClipboardData(CF_HDROP.0 as u32);
        if drop.is_null() {
            return Err(io::Error::other("剪贴板中没有可粘贴的文件"));
        }
        let files = paths(drop)?;
        // Explorer marks cut files with MOVE. A missing or ambiguous flag means copy.
        let format = RegisterClipboardFormatW(CFSTR_PREFERREDDROPEFFECT);
        let handle = GetClipboardData(format);
        let mut cut = false;
        if !handle.is_null() && GlobalSize(handle) >= size_of::<u32>() {
            let data = GlobalLock(handle);
            if !data.is_null() {
                cut = data.cast::<u32>().read_unaligned() == DROPEFFECT_MOVE.0;
                GlobalUnlock(handle);
            }
        }
        let from_qq = crate::qq_folder::is_qq(GetClipboardOwner());
        Ok((files, cut.then(|| GetClipboardSequenceNumber()), from_qq))
    }
}

pub(crate) fn finish_cut(sequence: u32) {
    if let Ok(_clipboard) = Clipboard::open(null_mut()) {
        unsafe {
            // A later copy in any application must survive a long transfer.
            if sequence != 0 && GetClipboardSequenceNumber() == sequence {
                EmptyClipboard();
            }
        }
    }
}

#[test]
fn reads_windows_file_list_without_touching_user_clipboard() {
    let files = ["D:\\资料\\照片 1.PNG", "C:\\Users\\示例\\text.txt"].map(String::from);
    let block = file_list(&files).unwrap();
    assert_eq!(unsafe { paths(block.0) }.unwrap(), files);
    assert!(file_list(&[]).is_err());
    assert!(file_list(&["C:\\one\0D:\\two".into()]).is_err());
}
