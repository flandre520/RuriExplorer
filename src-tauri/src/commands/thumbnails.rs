use super::*;
use ::windows::{
    core::HSTRING,
    Win32::{
        Foundation::SIZE,
        Graphics::Gdi::*,
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::Shell::{
            IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_ICONONLY,
            SIIGBF_THUMBNAILONLY,
        },
    },
};
use image::ImageEncoder;
use std::collections::{HashMap, VecDeque};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, LazyLock, Mutex,
};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;

#[derive(Default)]
struct Jobs {
    active: HashMap<String, Arc<AtomicBool>>,
    // Synchronous cancellation can arrive before an async command is polled.
    // Bound this list since a cancellation may also race with completion.
    early: VecDeque<String>,
}
static JOBS: LazyLock<Mutex<Jobs>> = LazyLock::new(Mutex::default);

pub(super) fn cancel(id: &str) {
    let mut jobs = JOBS.lock().unwrap();
    if let Some(flag) = jobs.active.get(id) {
        flag.store(true, Ordering::Release);
    } else {
        if jobs.early.len() == 64 {
            jobs.early.pop_front();
        }
        jobs.early.push_back(id.to_owned());
    }
}

pub(super) async fn run<T: Send + 'static>(
    id: String,
    job: impl FnOnce(&AtomicBool) -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut jobs = JOBS.lock().unwrap();
        if let Some(i) = jobs.early.iter().position(|key| key == &id) {
            jobs.early.remove(i);
            return Err("预览已取消".into());
        }
        jobs.active.insert(id.clone(), flag.clone());
    }
    let result = blocking(move || {
        check(&flag)?;
        let value = job(&flag)?;
        check(&flag)?;
        Ok(value)
    })
    .await;
    JOBS.lock().unwrap().active.remove(&id);
    result
}

fn check(cancel: &AtomicBool) -> io::Result<()> {
    if cancel.load(Ordering::Acquire) {
        return Err(io::Error::other("预览已取消"));
    }
    Ok(())
}

pub(super) fn children(
    path: &Path,
    show_hidden: bool,
    cancel: &AtomicBool,
) -> io::Result<Vec<String>> {
    let mut images = Vec::with_capacity(4);
    // Don't follow junctions or symlinks into another directory tree.
    if fs::symlink_metadata(path)?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Ok(images);
    }
    let mut entries = fs::read_dir(path)?;
    loop {
        check(cancel)?;
        let Some(entry) = entries.next() else { break };
        let entry = entry?;
        let path = entry.path();
        if classify(&path, false).0 != "image" {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let flags = meta.file_attributes();
        if !meta.is_file()
            || flags & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || (!show_hidden && flags & FILE_ATTRIBUTE_HIDDEN != 0)
        {
            continue;
        }
        images.push(display(&path));
        if images.len() == 4 {
            break;
        }
    }
    Ok(images)
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}
struct Bitmap(HBITMAP);
impl Drop for Bitmap {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(self.0.into());
        }
    }
}

const EDGE: i32 = 192;

// Ask Shell for a small bitmap, never send the original file to the grid.
pub(super) fn png(path: &Path, cancel: &AtomicBool) -> io::Result<Vec<u8>> {
    let meta = fs::symlink_metadata(path)?;
    let flags = match classify(path, false) {
        ("image", _) => SIIGBF_THUMBNAILONLY,
        // Ask for the shortcut itself so Windows respects its custom icon.
        (_, ext) if matches!(ext.as_str(), "exe" | "lnk") => SIIGBF_ICONONLY,
        _ => return Err(io::Error::other("无可用缩略图")),
    };
    if !meta.is_file() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::other("无可用缩略图"));
    }
    let name = HSTRING::from(path.as_os_str());
    let mut pixels;
    let (width, height);
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(io::Error::other)?;
        let _com = Apartment;
        let factory: IShellItemImageFactory =
            SHCreateItemFromParsingName(&name, None).map_err(io::Error::other)?;
        check(cancel)?;
        let bitmap = Bitmap(
            factory
                .GetImage(SIZE { cx: EDGE, cy: EDGE }, flags)
                .map_err(io::Error::other)?,
        );
        check(cancel)?;
        let mut desc = BITMAP::default();
        let size = std::mem::size_of::<BITMAP>() as i32;
        if GetObjectW(bitmap.0.into(), size, Some((&raw mut desc).cast())) != size {
            return Err(io::Error::last_os_error());
        }
        (width, height) = (desc.bmWidth, desc.bmHeight);
        if !(1..=EDGE).contains(&width) || !(1..=EDGE).contains(&height) {
            return Err(io::Error::other("缩略图尺寸异常"));
        }
        pixels = vec![0u8; (width * height * 4) as usize];
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        let dc = CreateCompatibleDC(None);
        if dc.is_invalid() {
            return Err(io::Error::last_os_error());
        }
        let lines = GetDIBits(
            dc,
            bitmap.0,
            0,
            height as u32,
            Some(pixels.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        );
        let _ = DeleteDC(dc);
        if lines != height {
            return Err(io::Error::other("读取缩略图失败"));
        }
    }
    let opaque = pixels.chunks_exact(4).all(|p| p[3] == 0);
    for p in pixels.chunks_exact_mut(4) {
        p.swap(0, 2);
        if opaque {
            p[3] = 255
        }
    }
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new_with_quality(
        &mut out,
        image::codecs::png::CompressionType::Fast,
        image::codecs::png::FilterType::NoFilter,
    )
    .write_image(
        &pixels,
        width as u32,
        height as u32,
        image::ExtendedColorType::Rgba8,
    )
    .map_err(io::Error::other)?;
    Ok(out)
}
