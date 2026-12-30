use reqwest::{blocking::Client, redirect::Policy, StatusCode};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{ipc::Channel, Manager};
use tempfile::NamedTempFile;

pub(crate) mod install;

const LATEST: &str = "https://api.github.com/repos/flandre520/RuriExplorer/releases/latest";
const MANIFEST: &str =
    "https://github.com/flandre520/RuriExplorer/releases/latest/download/update.json";
const DOWNLOAD: &str = "https://github.com/flandre520/RuriExplorer/releases/download";
const MAX_SIZE: u64 = 128 * 1024 * 1024;
const BUSY: &str = "正在检查或下载更新，请稍候";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
    digest: Option<String>,
}

#[derive(Debug)]
struct Package {
    version: String,
    size: u64,
    sha256: [u8; 32],
}

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    size: u64,
    path: Option<String>,
}

// Only the native check can choose the asset, digest and destination.
pub struct Updater {
    cached: Mutex<Option<Package>>,
    original: Option<install::ImageId>,
}

impl Default for Updater {
    fn default() -> Self {
        Self {
            cached: Mutex::default(),
            original: std::env::current_exe()
                .ok()
                .and_then(|path| install::image_id(&path).ok()),
        }
    }
}

fn select(release: Release, current: &str) -> Result<Option<Package>, String> {
    if release.draft || release.prerelease {
        return Ok(None);
    }
    let tag = release.tag_name;
    let version = Version::parse(tag.strip_prefix('v').ok_or("无法识别 GitHub 版本标签")?)
        .map_err(|_| "无法识别 GitHub 版本标签")?;
    if !version.pre.is_empty()
        || !version.build.is_empty()
        || version <= Version::parse(current).map_err(|_| "无法识别当前版本")?
    {
        return Ok(None);
    }
    let asset = release
        .assets
        .into_iter()
        .find(|a| a.name == "RuriExplorer.exe")
        .ok_or("最新版本缺少 RuriExplorer.exe，请稍后重试")?;
    if !(1..=MAX_SIZE).contains(&asset.size) {
        return Err("更新文件大小异常".into());
    }
    let hex = asset
        .digest
        .as_deref()
        .and_then(|s| s.strip_prefix("sha256:"))
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("GitHub 未提供有效的 SHA-256 校验值，已停止下载")?;
    let sha256 = std::array::from_fn(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap());
    Ok(Some(Package {
        version: tag,
        size: asset.size,
        sha256,
    }))
}

fn allowed_redirect(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && match url.host_str() {
            Some("release-assets.githubusercontent.com" | "objects.githubusercontent.com") => true,
            Some("github.com") => {
                url.path()
                    .starts_with("/flandre520/RuriExplorer/releases/download/")
                    && url.path().ends_with("/update.json")
            }
            _ => false,
        }
}

fn client() -> Result<Client, String> {
    Client::builder()
        .user_agent(concat!("RuriExplorer/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(300))
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() <= 3 && allowed_redirect(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| "无法初始化更新服务".into())
}

fn latest(current: &str) -> Result<Option<Package>, String> {
    let client = client()?;
    let get = |url: &str| client.get(url).timeout(Duration::from_secs(20)).send();
    // Shared networks can exhaust the anonymous API quota. The release
    // manifest mirrors the subset of GitHub metadata used by select().
    let response = match get(LATEST) {
        Ok(r) if r.status() == StatusCode::OK => r,
        Ok(r) if r.status() == StatusCode::NOT_FOUND => return Ok(None),
        _ => get(MANIFEST).map_err(|_| "无法连接 GitHub，请检查网络后重试")?,
    };
    match response.status() {
        StatusCode::OK => (),
        StatusCode::NOT_FOUND => return Err("无法读取 GitHub 更新清单，请稍后重试".into()),
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => {
            return Err("GitHub 限制了访问，请稍后重试".into())
        }
        code => return Err(format!("检查更新失败（HTTP {}）", code.as_u16())),
    }
    let release = serde_json::from_reader(response.take(2 * 1024 * 1024))
        .map_err(|_| "无法读取 GitHub 版本信息")?;
    select(release, current)
}

impl Package {
    fn destination(&self, dir: &Path) -> PathBuf {
        dir.join(format!("RuriExplorer-{}.exe", self.version))
    }

    fn existing(&self, path: &Path) -> Result<bool, String> {
        let metadata = match fs::symlink_metadata(path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(e.to_string()),
            Ok(data) => data,
        };
        if metadata.is_file() && metadata.len() == self.size {
            let file = File::open(path).map_err(|e| e.to_string())?;
            if self.copy_verified(file, io::sink(), |_| {}).is_ok() {
                return Ok(true);
            }
        }
        Err(format!("已有不同的同名文件，请先移走 {}", path.display()))
    }

    fn copy_verified(
        &self,
        mut reader: impl Read,
        mut writer: impl Write,
        progress: impl Fn(u64),
    ) -> Result<(), String> {
        let mut hash = Sha256::new();
        let mut buffer = [0u8; 64 * 1024];
        let mut received = 0;
        loop {
            let n = reader.read(&mut buffer).map_err(|_| "下载中断，请重试")?;
            if n == 0 {
                break;
            }
            if received + n as u64 > self.size {
                return Err("文件超过预期大小，已停止下载".into());
            }
            writer.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
            hash.update(&buffer[..n]);
            let before = received * 100 / self.size;
            received += n as u64;
            if received < self.size && received * 100 / self.size != before {
                progress(received);
            }
        }
        if received != self.size || hash.finalize()[..] != self.sha256 {
            return Err("文件大小或 SHA-256 校验失败，已丢弃下载".into());
        }
        Ok(())
    }

    fn stage(
        &self,
        reader: impl Read,
        dir: &Path,
        progress: impl Fn(u64),
    ) -> Result<NamedTempFile, String> {
        let mut temp = NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
        self.copy_verified(reader, &mut temp, progress)?;
        temp.as_file().sync_all().map_err(|e| e.to_string())?;
        // Keep the Windows Internet zone mark on filesystems supporting alternate streams.
        let mut zone = temp.path().as_os_str().to_owned();
        zone.push(":Zone.Identifier");
        let _ = fs::write(zone, b"[ZoneTransfer]\r\nZoneId=3\r\n");
        Ok(temp)
    }

    fn save(&self, reader: impl Read, path: &Path, progress: impl Fn(u64)) -> Result<(), String> {
        let temp = self.stage(reader, path.parent().unwrap(), progress)?;
        temp.persist_noclobber(path)
            .map_err(|e| format!("保存更新失败：{}", e.error))?;
        Ok(())
    }

    fn download(&self, dir: &Path, progress: impl Fn(u64)) -> Result<String, String> {
        let path = self.destination(dir);
        if !self.existing(&path)? {
            let url = format!("{DOWNLOAD}/{}/RuriExplorer.exe", self.version);
            let response = client()?
                .get(url)
                .send()
                .map_err(|_| "无法连接 GitHub 下载服务，请重试")?;
            if response.status() != StatusCode::OK {
                return Err(format!("下载失败（HTTP {}）", response.status().as_u16()));
            }
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            self.save(response, &path, progress)?;
        }
        Ok(path.to_string_lossy().into_owned())
    }
}

fn downloads() -> Result<PathBuf, String> {
    dirs::download_dir().ok_or_else(|| "找不到系统下载文件夹".into())
}

#[tauri::command]
pub async fn check_for_update(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let updater = app.state::<Updater>();
        let mut cached = updater.cached.try_lock().map_err(|_| BUSY)?;
        *cached = None;
        let Some(package) = latest(env!("CARGO_PKG_VERSION"))? else {
            return Ok(None);
        };
        let file = package.destination(&downloads()?);
        let info = UpdateInfo {
            version: package.version.clone(),
            size: package.size,
            path: package
                .existing(&file)?
                .then(|| file.to_string_lossy().into_owned()),
        };
        *cached = Some(package);
        Ok(Some(info))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn download_update(
    app: tauri::AppHandle,
    version: String,
    on_progress: Channel<u64>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let updater = app.state::<Updater>();
        let cached = updater.cached.try_lock().map_err(|_| BUSY)?;
        let package = cached
            .as_ref()
            .filter(|p| p.version == version)
            .ok_or("请重新检查更新")?;
        package.download(&downloads()?, |bytes| {
            let _ = on_progress.send(bytes);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str) -> Release {
        Release {
            tag_name: tag.to_owned(),
            draft: false,
            prerelease: false,
            assets: vec![Asset {
                name: "RuriExplorer.exe".into(),
                size: 3,
                digest: Some(
                    "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
                        .into(),
                ),
            }],
        }
    }

    #[test]
    fn redirects_only_follow_https_release_assets() {
        for url in [
            "http://release-assets.githubusercontent.com/path",
            "https://release-assets.githubusercontent.com.example.com/path",
            "https://github.com/unrelated/repo/releases/download/v1/update.json",
            "https://github.com/flandre520/RuriExplorer/releases/download/v1/other.exe",
        ] {
            assert!(!allowed_redirect(&url.parse().unwrap()));
        }
        assert!(allowed_redirect(
            &format!("{DOWNLOAD}/v1.0.0/update.json").parse().unwrap()
        ));
        assert!(allowed_redirect(
            &"https://release-assets.githubusercontent.com/path"
                .parse()
                .unwrap()
        ));
    }

    #[test]
    fn only_a_newer_stable_release_can_be_offered() {
        for tag in ["v0.1.100", "v0.2.9", "v0.3.0-beta.1", "v0.4.0+test"] {
            assert!(select(release(tag), "0.2.9").unwrap().is_none());
        }
        assert!(select(release("v0.2.10"), "0.2.9").unwrap().is_some());
        let mut draft = release("v1.0.0");
        draft.draft = true;
        assert!(select(draft, "0.2.9").unwrap().is_none());
        let mut beta = release("v1.0.0");
        beta.prerelease = true;
        assert!(select(beta, "0.2.9").unwrap().is_none());
        assert!(select(release("v1.0.0/../../other"), "0.2.9").is_err());
    }

    #[test]
    fn requires_exact_asset_name_size_and_digest() {
        for digest in [None, Some("sha256:ab"), Some("md5:123")] {
            let mut data = release("v1.0.0");
            data.assets[0].digest = digest.map(str::to_owned);
            assert!(select(data, "0.1.0").is_err());
        }
        for size in [0, MAX_SIZE + 1] {
            let mut data = release("v1.0.0");
            data.assets[0].size = size;
            assert!(select(data, "0.1.0").is_err());
        }
        let mut data = release("v1.0.0");
        data.assets[0].name = "other.exe".into();
        assert!(select(data, "0.1.0").is_err());
    }

    #[test]
    fn download_is_verified_before_publication_and_never_overwrites_files() {
        let root = tempfile::tempdir().unwrap();
        let package = select(release("v1.0.0"), "0.1.0").unwrap().unwrap();
        let path = package.destination(root.path());
        for invalid in ["ab", "abd", "abcd"] {
            assert!(package.save(invalid.as_bytes(), &path, |_| {}).is_err());
            assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
        }
        package.save("abc".as_bytes(), &path, |_| {}).unwrap();
        assert!(package.existing(&path).unwrap());
        assert_eq!(
            package.download(root.path(), |_| panic!()).unwrap(),
            path.to_string_lossy()
        );
        fs::write(&path, "xyz").unwrap();
        assert!(package.existing(&path).is_err());
        assert!(package.save("abc".as_bytes(), &path, |_| {}).is_err());
        assert_eq!(fs::read(path).unwrap(), b"xyz");
    }

    #[test]
    #[ignore = "downloads the public GitHub release to a temporary directory, never runs it"]
    fn public_release_download() {
        let Some(package) = latest("0.0.0").unwrap() else {
            println!("No stable release published yet");
            return;
        };
        let root = tempfile::tempdir().unwrap();
        let received = std::cell::Cell::new(0);
        let path = package
            .download(root.path(), |bytes| {
                assert!(bytes > received.replace(bytes) && bytes < package.size);
            })
            .unwrap();
        assert!(received.get() > 0);
        assert!(package.existing(Path::new(&path)).unwrap());
        let mut header = [0; 2];
        File::open(path).unwrap().read_exact(&mut header).unwrap();
        assert_eq!(&header, b"MZ");
        println!("Verified {} ({} bytes)", package.version, package.size);
    }
}
