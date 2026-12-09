use super::{Availability, CURRENT, Error, RELEASES, Result, Status};
use reqwest::{Client, Response, StatusCode, redirect};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Cursor, Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command},
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::{CloseHandle, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0},
    System::Threading::{
        CREATE_NEW_CONSOLE, CREATE_NO_WINDOW, OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject,
    },
};

const LATEST: &str = "https://api.github.com/repos/MohamadSoloki/Cyrus-the-great/releases/latest";
const DOWNLOAD_MAX: usize = 64 * 1024 * 1024;
const CACHE: Duration = Duration::from_secs(300);
const MIN_CHECK_INTERVAL: Duration = Duration::from_secs(10);
const HELPER: &str = "cyrus-updater.exe";
const STAGE_PREFIX: &str = ".cyrus-update-";
const APPLY_ERROR: &str =
    "Cyrus could not install this update. The current version is still available.";

pub struct Updater {
    launch: Option<Launch>,
    state: Mutex<Cache>,
}

#[derive(Default)]
struct Cache {
    checked: Option<Instant>,
    result: Option<Availability>,
    candidate: Option<Package>,
    restarting: Option<String>,
}

#[derive(Clone)]
struct Package {
    version: String,
    url: String,
    bytes: usize,
    digest: String,
}

#[derive(Clone, Deserialize, Serialize)]
struct Launch {
    executable: PathBuf,
    directory: PathBuf,
    args: Vec<String>,
    health: String,
}

#[derive(Deserialize, Serialize)]
struct Plan {
    launch: Launch,
    version: String,
    parent: u32,
    candidate_digest: String,
}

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
    state: String,
    size: usize,
    browser_download_url: String,
    digest: Option<String>,
}

#[derive(Deserialize)]
struct Health {
    status: String,
    version: String,
}

impl Updater {
    pub fn new(enabled: bool, origin: String) -> Self {
        let launch = (enabled && cfg!(target_arch = "x86_64"))
            .then(|| Launch::capture(origin))
            .flatten();
        Self {
            launch,
            state: Mutex::new(Cache::default()),
        }
    }

    pub async fn check(&self, force: bool) -> Status {
        if self.launch.is_none() {
            return Status::new(Availability::Disabled);
        }
        let mut state = self.state.lock().await;
        if let Some(version) = &state.restarting {
            return Status::new(Availability::Restarting {
                version: version.clone(),
            });
        }
        let ttl = if force { MIN_CHECK_INTERVAL } else { CACHE };
        if let (Some(checked), Some(result)) = (state.checked, &state.result) {
            if checked.elapsed() < ttl {
                return Status::new(result.clone());
            }
        }
        let (availability, candidate) = latest().await.unwrap_or_else(|error| {
            eprintln!("Update check failed: {error}");
            (Availability::Unavailable, None)
        });
        state.checked = Some(Instant::now());
        state.result = Some(availability.clone());
        state.candidate = candidate;
        Status::new(availability)
    }

    pub async fn install(&self, version: String) -> Result<Status> {
        let launch = self.launch.clone().ok_or(Error::forbidden(
            "In-app updates are available for the local Windows desktop build.",
        ))?;
        let mut state = self
            .state
            .try_lock()
            .map_err(|_| Error::conflict("An update operation is already in progress."))?;
        if let Some(version) = &state.restarting {
            return Ok(Status::new(Availability::Restarting {
                version: version.clone(),
            }));
        }
        let candidate = state
            .candidate
            .clone()
            .filter(|package| package.version == version)
            .filter(|_| {
                state
                    .checked
                    .is_some_and(|checked| checked.elapsed() < CACHE)
            })
            .ok_or(Error::conflict(
                "Check for updates again before installing.",
            ))?;
        let download = download(&candidate).await.map_err(|error| {
            eprintln!("Update download failed: {error}");
            Error::bad("Cyrus could not download and verify the Windows update.")
        })?;
        tokio::task::spawn_blocking(move || prepare(&launch, &candidate, download))
            .await.map_err(|_| Error::internal())?
            .map_err(|error| {
                eprintln!("Update preparation failed: {error}");
                Error::bad("Cyrus could not prepare the update. Check that the application folder is writable.")
            })?;
        state.restarting = Some(version.clone());
        Ok(Status::new(Availability::Restarting { version }))
    }
}

impl Launch {
    fn capture(origin: String) -> Option<Self> {
        let executable = std::env::current_exe().ok()?;
        if !executable
            .file_name()?
            .to_str()?
            .eq_ignore_ascii_case("cyrus.exe")
        {
            return None;
        }
        Some(Self {
            executable,
            directory: std::env::current_dir().ok()?,
            args: std::env::args().skip(1).collect(),
            health: format!("{origin}/health"),
        })
    }
}

fn transport() -> std::result::Result<Client, reqwest::Error> {
    Client::builder()
        .user_agent(concat!("Cyrus/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(7))
        .timeout(Duration::from_secs(55))
        .https_only(true)
        .redirect(redirect::Policy::custom(|hop| {
            let allowed = matches!(
                hop.url().host_str(),
                Some(
                    "api.github.com"
                        | "github.com"
                        | "release-assets.githubusercontent.com"
                        | "objects.githubusercontent.com"
                        | "github-releases.githubusercontent.com"
                )
            );
            if allowed && hop.url().scheme() == "https" && hop.previous().len() < 5 {
                hop.follow()
            } else {
                hop.error("Unexpected update redirect")
            }
        }))
        .build()
}

async fn bounded(mut response: Response, max: usize) -> io::Result<Vec<u8>> {
    if response
        .content_length()
        .is_some_and(|bytes| bytes > max as u64)
    {
        return Err(invalid("Update response exceeds its size limit"));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(io::Error::other)? {
        if chunk.len() > max - bytes.len() {
            return Err(invalid("Update response exceeds its size limit"));
        }
        bytes.extend(chunk);
    }
    Ok(bytes)
}

async fn latest() -> io::Result<(Availability, Option<Package>)> {
    let response = transport()
        .map_err(io::Error::other)?
        .get(LATEST)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(io::Error::other)?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok((Availability::NoRelease, None));
    }
    let response = response.error_for_status().map_err(io::Error::other)?;
    let release = serde_json::from_slice(&bounded(response, 512 * 1024).await?)?;
    Ok(evaluate(release, CURRENT))
}

fn version(value: &str) -> Option<[u32; 3]> {
    let mut fields = value.split('.');
    let mut number = || {
        let part = fields.next()?;
        if (part != "0" && part.starts_with('0')) || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        part.parse().ok()
    };
    let result = [number()?, number()?, number()?];
    fields.next().is_none().then_some(result)
}

fn evaluate(release: Release, current: &str) -> (Availability, Option<Package>) {
    let text = release
        .tag_name
        .strip_prefix('v')
        .unwrap_or(&release.tag_name);
    let Some(new) = version(text) else {
        return (Availability::NoRelease, None);
    };
    if release.draft || release.prerelease {
        return (Availability::NoRelease, None);
    }
    if version(current).is_none_or(|current| new <= current) {
        return (Availability::Current, None);
    }
    let name = format!("Cyrus-{text}-windows-x64.zip");
    let url = format!("{RELEASES}/download/{}/{name}", release.tag_name);
    let package = release.assets.into_iter().find_map(|asset| {
        let digest = asset.digest?.strip_prefix("sha256:")?.to_ascii_lowercase();
        if asset.name != name
            || asset.state != "uploaded"
            || asset.browser_download_url != url
            || asset.size == 0
            || asset.size > DOWNLOAD_MAX
            || digest.len() != 64
            || !digest.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            return None;
        }
        Some(Package {
            version: text.into(),
            url: url.clone(),
            bytes: asset.size,
            digest,
        })
    });
    match package {
        Some(package) => (
            Availability::Available {
                version: text.into(),
            },
            Some(package),
        ),
        None => (
            Availability::NoPackage {
                version: text.into(),
            },
            None,
        ),
    }
}

async fn download(package: &Package) -> io::Result<Vec<u8>> {
    let response = transport()
        .map_err(io::Error::other)?
        .get(&package.url)
        .send()
        .await
        .map_err(io::Error::other)?
        .error_for_status()
        .map_err(io::Error::other)?;
    bounded(response, package.bytes).await
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn checksum(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn extract_executable(package: &Package, archive: Vec<u8>) -> io::Result<Vec<u8>> {
    if archive.len() != package.bytes || checksum(&archive) != package.digest {
        return Err(invalid("Downloaded update checksum does not match GitHub"));
    }
    let mut zip = zip::ZipArchive::new(Cursor::new(archive)).map_err(io::Error::other)?;
    let expected = format!("cyrus-{}-windows-x64/cyrus.exe", package.version);
    let mut matches = zip
        .file_names()
        .filter(|name| *name == expected || *name == "cyrus.exe");
    let path = matches
        .next()
        .ok_or(invalid("Update archive does not contain Cyrus"))?
        .to_owned();
    if matches.next().is_some() {
        return Err(invalid(
            "Update archive contains multiple Cyrus executables",
        ));
    }
    drop(matches);
    let executable = zip.by_name(&path).map_err(io::Error::other)?;
    if !executable.is_file() || executable.size() > DOWNLOAD_MAX as u64 {
        return Err(invalid("Cyrus executable exceeds its size limit"));
    }
    let mut bytes = Vec::new();
    executable
        .take(DOWNLOAD_MAX as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > DOWNLOAD_MAX || !is_windows_x64(&bytes) {
        return Err(invalid(
            "Update archive did not contain a Windows x64 executable",
        ));
    }
    Ok(bytes)
}

fn is_windows_x64(bytes: &[u8]) -> bool {
    if !bytes.starts_with(b"MZ") || bytes.len() < 64 {
        return false;
    }
    let offset = u32::from_le_bytes(bytes[60..64].try_into().expect("checked header")) as usize;
    bytes
        .get(offset..)
        .is_some_and(|rest| rest.starts_with(b"PE\0\0\x64\x86"))
}

fn prepare(launch: &Launch, package: &Package, archive: Vec<u8>) -> io::Result<()> {
    let executable = extract_executable(package, archive)?;
    let parent = launch
        .executable
        .parent()
        .ok_or(invalid("Missing installation directory"))?;
    let stage = parent.join(format!("{STAGE_PREFIX}{}", Uuid::new_v4().simple()));
    fs::create_dir(&stage)?;
    let result = (|| {
        let path = stage.join("next.exe");
        let mut output = File::create_new(&path)?;
        output.write_all(&executable)?;
        output.sync_all()?;
        drop(output);
        fs::copy(&launch.executable, stage.join(HELPER))?;
        let plan = Plan {
            launch: launch.clone(),
            version: package.version.clone(),
            parent: std::process::id(),
            candidate_digest: checksum(&executable),
        };
        let mut file = File::create_new(stage.join("plan.json"))?;
        serde_json::to_writer(&mut file, &plan)?;
        file.sync_all()?;
        Command::new(stage.join(HELPER))
            .arg("--apply-update")
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        Ok(())
    })();
    if result.is_err() {
        clean_stage(&stage);
    }
    result
}

fn clean_stage(stage: &Path) {
    for file in ["next.exe", "plan.json", HELPER] {
        let _ = fs::remove_file(stage.join(file));
    }
    let _ = fs::remove_dir(stage);
}

fn wait_for_process(pid: u32) -> io::Result<()> {
    // The acquired handle remains tied to this process even after the numeric PID is reused.
    unsafe {
        let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if handle.is_null() {
            let error = io::Error::last_os_error();
            return if error.raw_os_error() == Some(ERROR_INVALID_PARAMETER as i32) {
                Ok(())
            } else {
                Err(error)
            };
        }
        let status = WaitForSingleObject(handle, 25_000);
        CloseHandle(handle);
        if status != WAIT_OBJECT_0 {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "Cyrus is still running",
            ));
        }
    }
    Ok(())
}

fn child(plan: &Plan) -> io::Result<Child> {
    let flags = if plan.launch.args.iter().any(|arg| arg == "--no-open") {
        CREATE_NO_WINDOW
    } else {
        CREATE_NEW_CONSOLE
    };
    Command::new(&plan.launch.executable)
        .args(&plan.launch.args)
        .current_dir(&plan.launch.directory)
        .env("CYRUS_UPDATE_RESTART", "1")
        .creation_flags(flags)
        .spawn()
}

async fn ready(process: &mut Child, plan: &Plan) -> io::Result<bool> {
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(850))
        .redirect(redirect::Policy::none())
        .build()
        .map_err(io::Error::other)?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(14) {
        if process.try_wait()?.is_some() {
            return Ok(false);
        }
        if let Ok(response) = client.get(&plan.launch.health).send().await {
            if response.status().is_success() {
                if let Ok(bytes) = bounded(response, 4096).await {
                    if let Ok(health) = serde_json::from_slice::<Health>(&bytes) {
                        if health.status == "ok" && health.version == plan.version {
                            return Ok(true);
                        }
                    }
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Ok(false)
}

async fn replace(stage: &Path, plan: &Plan) -> io::Result<()> {
    let next = stage.join("next.exe");
    let previous = stage.join("previous.exe");
    let target = &plan.launch.executable;
    let bytes = fs::read(&next)?;
    if !is_windows_x64(&bytes) || checksum(&bytes) != plan.candidate_digest {
        return Err(invalid("Staged executable changed before installation"));
    }
    wait_for_process(plan.parent)?;
    if let Err(error) = fs::rename(target, &previous) {
        let _ = child(plan);
        return Err(error);
    }
    if let Err(error) = fs::rename(&next, target) {
        fs::rename(&previous, target)?;
        let _ = child(plan);
        return Err(error);
    }
    if let Ok(mut running) = child(plan) {
        if ready(&mut running, plan).await.unwrap_or(false) {
            let _ = fs::remove_file(previous);
            return Ok(());
        }
        let _ = running.kill();
        let _ = running.wait();
    }
    fs::rename(target, &next)?;
    fs::rename(&previous, target)?;
    child(plan)?;
    Err(invalid(
        "New version did not start, so the previous executable was restored",
    ))
}

pub async fn apply() -> Result<()> {
    let result = apply_plan().await;
    if let Err(error) = result {
        eprintln!("Cyrus update could not be completed: {error}");
        return Err(Error::bad(APPLY_ERROR));
    }
    Ok(())
}

async fn apply_plan() -> io::Result<()> {
    let helper = std::env::current_exe()?;
    let stage = helper
        .parent()
        .ok_or(invalid("Update helper is outside its staging folder"))?;
    let name = stage
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    if helper.file_name().and_then(|name| name.to_str()) != Some(HELPER)
        || !name
            .strip_prefix(STAGE_PREFIX)
            .is_some_and(|id| Uuid::parse_str(id).is_ok())
    {
        return Err(invalid("Update helper must run from its staging folder"));
    }
    let plan: Plan = serde_json::from_reader(File::open(stage.join("plan.json"))?)?;
    let target = plan
        .launch
        .executable
        .parent()
        .ok_or(invalid("Invalid installation path"))?;
    if stage.parent() != Some(target)
        || !plan
            .launch
            .executable
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("cyrus.exe"))
        || version(&plan.version).is_none()
    {
        return Err(invalid("Staged update does not match this installation"));
    }
    let result = replace(stage, &plan).await;
    if result.is_err() && stage.join("previous.exe").exists() {
        let _ = fs::write(
            stage.join("restore.txt"),
            "The previous Cyrus executable is retained here as previous.exe.",
        );
    }
    clean_stage(stage);
    result
}

pub fn clean_previous_staging() {
    let Ok(executable) = std::env::current_exe() else {
        return;
    };
    let Some(parent) = executable.parent() else {
        return;
    };
    let Ok(paths) = fs::read_dir(parent) else {
        return;
    };
    for entry in paths.flatten() {
        if !entry.file_type().is_ok_and(|kind| kind.is_dir())
            || !entry
                .file_name()
                .to_str()
                .and_then(|name| name.strip_prefix(STAGE_PREFIX))
                .is_some_and(|id| Uuid::parse_str(id).is_ok())
        {
            continue;
        }
        let path = entry.path();
        let inactive = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age > Duration::from_secs(120));
        if inactive && !path.join("plan.json").exists() && !path.join("previous.exe").exists() {
            clean_stage(&path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, digest: Option<&str>) -> Release {
        let version = tag.trim_start_matches('v');
        let name = format!("Cyrus-{version}-windows-x64.zip");
        Release {
            tag_name: tag.into(),
            draft: false,
            prerelease: false,
            assets: vec![Asset {
                browser_download_url: format!("{RELEASES}/download/{tag}/{name}"),
                name,
                state: "uploaded".into(),
                size: 2_500_000,
                digest: digest.map(str::to_owned),
            }],
        }
    }

    #[test]
    fn ignores_old_and_unverified_releases() {
        let digest = format!("sha256:{}", "a".repeat(64));
        assert!(matches!(
            evaluate(release("v0.9.9", Some(&digest)), "0.10.0").0,
            Availability::Current
        ));
        assert!(matches!(
            evaluate(release("v0.11.0", None), "0.10.0").0,
            Availability::NoPackage { .. }
        ));
        assert!(matches!(
            evaluate(release("v0.11.0-beta.1", Some(&digest)), "0.10.0").0,
            Availability::NoRelease
        ));
        let (_, candidate) = evaluate(release("v0.11.0", Some(&digest)), "0.10.0");
        assert_eq!(candidate.unwrap().version, "0.11.0");
        assert!(version("00.11.0").is_none());
    }

    #[test]
    fn checksum_and_container_are_checked_before_staging() {
        let candidate = evaluate(
            release("v0.11.0", Some(&format!("sha256:{}", "a".repeat(64)))),
            "0.10.0",
        )
        .1
        .unwrap();
        assert!(extract_executable(&candidate, vec![0; candidate.bytes]).is_err());
        let mut bytes = vec![0; 72];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[60..64].copy_from_slice(&64u32.to_le_bytes());
        bytes[64..70].copy_from_slice(b"PE\0\0\x64\x86");
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file(
            "cyrus-0.11.0-windows-x64/cyrus.exe",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        zip.write_all(&bytes).unwrap();
        let archive = zip.finish().unwrap().into_inner();
        let valid = Package {
            bytes: archive.len(),
            digest: checksum(&archive),
            ..candidate
        };
        assert_eq!(extract_executable(&valid, archive).unwrap(), bytes);
    }
}
