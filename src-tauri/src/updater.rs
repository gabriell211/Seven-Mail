use crate::storage::AppPaths;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::{Read, Write}, path::{Path, PathBuf}, process::Command, time::Duration};

const LATEST_RELEASE_URL: &str = "https://api.github.com/repos/gabriell211/Seven-Mail/releases/latest";
const MAX_UPDATE_BYTES: u64 = 600 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub version: String,
    pub release_url: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub digest: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ReleaseAsset {
    name: String,
    browser_download_url: String,
    size: u64,
    #[serde(default)]
    digest: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    assets: Vec<ReleaseAsset>,
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(45))
        .https_only(true)
        .user_agent("Seven-Mail-Updater")
        .build()
        .map_err(|error| format!("Falha ao preparar o atualizador: {error}"))
}

fn version_tuple(value: &str) -> Vec<u64> {
    value
        .trim()
        .trim_start_matches('v')
        .split(|character: char| character == '.' || character == '-')
        .take(3)
        .map(|part| part.parse::<u64>().unwrap_or(0))
        .chain(std::iter::repeat(0))
        .take(3)
        .collect()
}

fn is_newer(candidate: &str, current: &str) -> bool {
    version_tuple(candidate) > version_tuple(current)
}

fn matches_arch(name: &str, arch: &str, allow_universal: bool) -> bool {
    let name = name.to_ascii_lowercase();
    let markers = name.split(|character: char| !character.is_ascii_alphanumeric()).collect::<Vec<_>>();
    let x64 = markers.iter().any(|marker| ["x64", "amd64", "x8664"].contains(marker))
        || name.contains("x86_64");
    let arm64 = markers.iter().any(|marker| ["arm64", "aarch64"].contains(marker));
    let universal = allow_universal && markers.contains(&"universal") && !x64 && !arm64;
    match arch {
        "x86_64" => (x64 && !arm64) || universal,
        "aarch64" => (arm64 && !x64) || universal,
        _ => false,
    }
}

fn select_asset_for<'a>(assets: &'a [ReleaseAsset], platform: &str, arch: &str, appimage: bool) -> Option<&'a ReleaseAsset> {
    let extensions: &[&str] = match platform {
        "windows" => &["-setup.exe"],
        "linux" if appimage => &[".appimage"],
        "linux" => &[".deb", ".appimage"],
        "macos" => &[".dmg"],
        _ => return None,
    };
    for &extension in extensions {
        if let Some(asset) = assets.iter().find(|asset| {
            asset.name.to_ascii_lowercase().ends_with(extension)
                && matches_arch(&asset.name, arch, platform == "macos")
        }) {
            return Some(asset);
        }
    }
    None
}

fn select_asset(assets: &[ReleaseAsset]) -> Option<&ReleaseAsset> {
    select_asset_for(assets, std::env::consts::OS, std::env::consts::ARCH, std::env::var_os("APPIMAGE").is_some())
}

pub fn check() -> Result<UpdateInfo, String> {
    if option_env!("SEVEN_MAIL_STORE_BUILD") == Some("1") {
        return Err("As atualizações desta edição são gerenciadas pela Microsoft Store.".into());
    }
    let current = env!("CARGO_PKG_VERSION").to_string();
    let release = client()?
        .get(LATEST_RELEASE_URL)
        .send()
        .map_err(|error| format!("Não foi possível consultar atualizações: {error}"))?
        .error_for_status()
        .map_err(|error| format!("Servidor de atualização recusou a consulta: {error}"))?
        .json::<GithubRelease>()
        .map_err(|error| format!("Resposta de atualização inválida: {error}"))?;

    let available = is_newer(&release.tag_name, &current);
    let asset = if available { select_asset(&release.assets) } else { None };

    Ok(UpdateInfo {
        available,
        current_version: current,
        version: release.tag_name.trim_start_matches('v').to_string(),
        release_url: release.html_url,
        asset_name: asset.map(|value| value.name.clone()),
        asset_url: asset.map(|value| value.browser_download_url.clone()),
        asset_size: asset.map(|value| value.size),
        digest: asset.and_then(|value| value.digest.clone()),
        notes: release.body,
    })
}

fn update_directory() -> Result<PathBuf, String> {
    let directory = AppPaths::resolve()?.root.join("updates");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Não foi possível preparar a pasta de atualizações: {error}"))?;
    let metadata = fs::symlink_metadata(&directory).map_err(|error| error.to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("Pasta de atualizações inválida.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))
            .map_err(|error| error.to_string())?;
    }
    Ok(directory)
}

fn expected_sha256(digest: Option<&str>) -> Result<String, String> {
    let digest = digest
        .ok_or_else(|| "A release não publicou digest SHA-256 para este instalador.".to_string())?
        .trim();
    let value = digest.strip_prefix("sha256:").unwrap_or(digest);
    if value.len() != 64 || !value.chars().all(|character| character.is_ascii_hexdigit()) {
        return Err("Digest SHA-256 da release é inválido.".to_string());
    }
    Ok(value.to_ascii_lowercase())
}

fn trusted_destination(info: &UpdateInfo) -> Result<PathBuf, String> {
    let name = info.asset_name.as_deref()
        .ok_or_else(|| "Nome do instalador ausente.".to_string())?;
    let mut components = Path::new(name).components();
    if !matches!(components.next(), Some(std::path::Component::Normal(_)))
        || components.next().is_some()
        || name.contains('/') || name.contains('\\') || name.contains(':')
    {
        return Err("Nome do instalador inválido.".to_string());
    }
    Ok(update_directory()?.join(name))
}

fn verify_installer(path: &Path, info: &UpdateInfo) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err("O instalador não é um arquivo regular.".to_string());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("O instalador contém um ponto de reanálise.".into());
        }
    }
    let size = info.asset_size.ok_or_else(|| "Tamanho do instalador ausente.".to_string())?;
    if size == 0 || size > MAX_UPDATE_BYTES || metadata.len() != size {
        return Err("Tamanho do instalador inválido.".to_string());
    }
    let expected = expected_sha256(info.digest.as_deref())?;
    let mut file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let count = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if count == 0 { break; }
        total += count as u64;
        if total > MAX_UPDATE_BYTES {
            return Err("O instalador excede o limite de segurança.".to_string());
        }
        hasher.update(&buffer[..count]);
    }
    if total != size || format!("{:x}", hasher.finalize()) != expected {
        return Err("A verificação SHA-256 do instalador falhou.".to_string());
    }
    Ok(())
}

pub fn download(requested: &UpdateInfo) -> Result<String, String> {
    // Never trust a URL, asset name, size or digest from the webview.
    let info = check()?;
    if !info.available || requested.version != info.version {
        return Err("A atualização mudou ou não está disponível. Consulte novamente.".to_string());
    }
    let url = info.asset_url.as_deref()
        .ok_or_else(|| "Não há instalador compatível com esta plataforma na release.".to_string())?;
    let parsed = reqwest::Url::parse(url).map_err(|error| error.to_string())?;
    if parsed.scheme() != "https" || parsed.host_str() != Some("github.com")
        || !parsed.path().to_ascii_lowercase().starts_with("/gabriell211/seven-mail/releases/download/")
    {
        return Err("Origem do instalador inválida.".to_string());
    }
    let size = info.asset_size.ok_or_else(|| "Tamanho do instalador ausente.".to_string())?;
    if size > MAX_UPDATE_BYTES {
        return Err("O instalador excede o limite de segurança do atualizador.".to_string());
    }

    let expected = expected_sha256(info.digest.as_deref())?;
    let destination = trusted_destination(&info)?;
    if verify_installer(&destination, &info).is_ok() {
        return Ok(destination.to_string_lossy().to_string());
    }
    let partial = destination.with_extension(format!("{}.download", uuid::Uuid::new_v4()));

    let mut response = client()?
        .get(url)
        .send()
        .map_err(|error| format!("Falha ao baixar atualização: {error}"))?
        .error_for_status()
        .map_err(|error| format!("Falha no download da atualização: {error}"))?;

    if response.content_length().unwrap_or(0) > MAX_UPDATE_BYTES {
        return Err("O download excede o limite de segurança.".to_string());
    }

    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(&partial)
        .map_err(|error| format!("Não foi possível criar o arquivo temporário: {error}"))?;
    // Declared before the shadowed file so cleanup runs after its handle is closed.
    struct PartialCleanup(PathBuf);
    impl Drop for PartialCleanup {
        fn drop(&mut self) { let _ = fs::remove_file(&self.0); }
    }
    let _cleanup = PartialCleanup(partial.clone());
    let mut file = file;
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    let mut buffer = [0u8; 64 * 1024];

    loop {
        let count = response.read(&mut buffer)
            .map_err(|error| format!("Falha ao receber atualização: {error}"))?;
        if count == 0 { break; }
        total = total.saturating_add(count as u64);
        if total > MAX_UPDATE_BYTES {
            let _ = fs::remove_file(&partial);
            return Err("O download excedeu o limite de segurança.".to_string());
        }
        file.write_all(&buffer[..count])
            .map_err(|error| format!("Falha ao gravar atualização: {error}"))?;
        hasher.update(&buffer[..count]);
    }
    file.sync_all().map_err(|error| format!("Falha ao finalizar atualização: {error}"))?;
    drop(file);

    let actual = format!("{:x}", hasher.finalize());
    if actual != expected || total != size {
        let _ = fs::remove_file(&partial);
        return Err("A verificação SHA-256 falhou. O instalador foi descartado.".to_string());
    }

    fs::rename(&partial, &destination)
        .map_err(|error| format!("Não foi possível finalizar o download: {error}"))?;

    #[cfg(unix)]
    if destination.extension().and_then(|value| value.to_str()).map(|value| value.eq_ignore_ascii_case("AppImage")).unwrap_or(false) {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = fs::metadata(&destination).map_err(|error| error.to_string())?.permissions();
        permissions.set_mode(0o700);
        fs::set_permissions(&destination, permissions).map_err(|error| error.to_string())?;
    }

    Ok(destination.to_string_lossy().to_string())
}

fn verified_update(path: &str) -> Result<UpdateInfo, String> {
    let info = check()?;
    if !info.available {
        return Err("Nenhuma atualização está disponível.".to_string());
    }
    let trusted = trusted_destination(&info)?;
    if Path::new(path) != trusted.as_path() {
        return Err("O caminho não corresponde ao instalador oficial.".to_string());
    }
    verify_installer(&trusted, &info)?;
    Ok(info)
}

pub fn install(path: &str) -> Result<String, String> {
    let info = verified_update(path)?;
    let trusted = trusted_destination(&info)?;
    let path = trusted.as_path();

    #[cfg(target_os = "windows")]
    {
        Command::new(path)
            .spawn()
            .map_err(|error| format!("Não foi possível iniciar o instalador: {error}"))?;
        return Ok("Instalador iniciado. O Seven Mail pode ser fechado quando solicitado.".to_string());
    }

    #[cfg(target_os = "linux")]
    {
        let extension = path.extension().and_then(|value| value.to_str()).unwrap_or("");
        if extension.eq_ignore_ascii_case("AppImage") {
            Command::new(path)
                .spawn()
                .map_err(|error| format!("Não foi possível iniciar a nova AppImage: {error}"))?;
            return Ok("Nova AppImage iniciada. Feche esta versão após confirmar a abertura.".to_string());
        }
        Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|error| format!("Não foi possível abrir o instalador Linux: {error}"))?;
        return Ok("Pacote de atualização aberto no instalador do sistema.".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|error| format!("Não foi possível abrir a atualização: {error}"))?;
        return Ok("Imagem de atualização aberta. Conclua a substituição do aplicativo.".to_string());
    }

    #[allow(unreachable_code)]
    Err("Instalação automática não disponível nesta plataforma.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installer_selection_never_falls_back_to_other_architecture() {
        fn asset(name: &str) -> ReleaseAsset {
            ReleaseAsset { name: name.into(), browser_download_url: String::new(), size: 1, digest: None }
        }
        let assets = vec![asset("Seven Mail_1.0.2_x64-setup.exe"), asset("Seven Mail_1.0.2_amd64.deb"),
            asset("Seven Mail_1.0.2_amd64.AppImage"), asset("Seven Mail_1.0.2_aarch64.dmg"),
            asset("Seven Mail_1.0.2_universal.dmg")];
        assert!(select_asset_for(&assets, "windows", "aarch64", false).is_none());
        assert!(select_asset_for(&assets, "linux", "aarch64", false).is_none());
        assert!(select_asset_for(&assets, "linux", "x86_64", true).unwrap().name.ends_with(".AppImage"));
        assert!(select_asset_for(&assets, "macos", "x86_64", false).unwrap().name.contains("universal"));
        assert!(!matches_arch("Seven Mail_1.0.2_arm64_x64.dmg", "x86_64", true));
        assert!(matches_arch("Seven Mail_1.0.2_x86_64.dmg", "x86_64", true));
    }

    #[test]
    fn installer_hash_and_size_are_verified_again() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let original = b"verified installer";
        fs::write(&path, original).unwrap();
        let info = UpdateInfo {
            available: true,
            current_version: "1.0.1".into(),
            version: "1.1.0".into(),
            release_url: String::new(),
            asset_name: None,
            asset_url: None,
            asset_size: Some(original.len() as u64),
            digest: Some(format!("sha256:{:x}", Sha256::digest(original))),
            notes: None,
        };
        assert!(verify_installer(&path, &info).is_ok());
        let mut invalid = info.clone();
        invalid.digest = None;
        assert!(verify_installer(&path, &invalid).is_err());
        invalid.digest = info.digest.clone();
        invalid.asset_size = Some(0);
        assert!(verify_installer(&path, &invalid).is_err());
        invalid.asset_size = Some(original.len() as u64 + 1);
        assert!(verify_installer(&path, &invalid).is_err());
        #[cfg(unix)]
        {
            let link = path.with_extension("link");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert!(verify_installer(&link, &info).is_err());
            fs::remove_file(link).unwrap();
        }
        fs::write(&path, b"tampered installer").unwrap();
        assert!(verify_installer(&path, &info).is_err());
        fs::remove_file(path).unwrap();
    }
}

#[cfg(target_os = "windows")]
pub(crate) mod silent {
    use super::*;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0},
        System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
    };

    const HELPER_FLAG: &str = "--seven-mail-silent-update";
    const HELPER_PREFIX: &str = "seven-mail-update-helper-";

    pub struct PendingUpdate {
        helper: PathBuf,
        version: String,
        installer: PathBuf,
    }

    impl Drop for PendingUpdate {
        fn drop(&mut self) {
            if !self.helper.as_os_str().is_empty() {
                let _ = fs::remove_file(&self.helper);
            }
        }
    }

    pub fn supported() -> bool {
        std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join("uninstall.exe")))
            .is_some_and(|uninstaller| uninstaller.is_file())
    }

    pub fn prepare(path: &str) -> Result<PendingUpdate, String> {
        if !supported() {
            return Err("Instalação silenciosa disponível somente para instalações Windows NSIS.".into());
        }
        let info = verified_update(path)?;
        let installer = trusted_destination(&info)?;
        if !installer.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.to_ascii_lowercase().ends_with("-setup.exe")) {
            return Err("Instalador NSIS inválido.".into());
        }
        let directory = update_directory()?;
        let helper = directory.join(format!("{HELPER_PREFIX}{}-{}.exe", env!("CARGO_PKG_VERSION"), uuid::Uuid::new_v4()));
        let mut input = fs::File::open(std::env::current_exe().map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
        let mut output = fs::OpenOptions::new().write(true).create_new(true).open(&helper)
            .map_err(|error| error.to_string())?;
        let copied = std::io::copy(&mut input, &mut output).and_then(|_| output.sync_all());
        drop(output);
        if let Err(error) = copied {
            let _ = fs::remove_file(&helper);
            return Err(error.to_string());
        }
        Ok(PendingUpdate { helper, version: info.version, installer })
    }

    pub fn cleanup_stale_helpers() {
        // A second instance of the same version must never delete a pending
        // helper. Clean older-version copies only after a successful upgrade.
        let current_prefix = format!("{HELPER_PREFIX}{}-", env!("CARGO_PKG_VERSION"));
        if let Ok(directory) = update_directory() {
            if let Ok(entries) = fs::read_dir(directory) {
                for entry in entries.flatten() {
                    let name = entry.file_name();
                    let name = name.to_string_lossy();
                    if name.starts_with(HELPER_PREFIX) && !name.starts_with(&current_prefix) && name.ends_with(".exe") {
                        let _ = fs::remove_file(entry.path());
                    }
                }
            }
        }
    }

    impl PendingUpdate {
        pub fn launch(mut self) -> Result<(), String> {
            // The helper is independent of the installed executable and waits
            // for the real application process to exit before NSIS starts.
            let result = Command::new(&self.helper)
                .arg(HELPER_FLAG)
                .arg(std::process::id().to_string())
                .arg(&self.version)
                .arg(&self.installer)
                .spawn()
                .map_err(|error| error.to_string());
            if result.is_ok() {
                // Leave the running helper for cleanup on a subsequent launch.
                self.helper = PathBuf::new();
            }
            result.map(|_| ())
        }
    }

    fn wait_for_exit(pid: u32) -> Result<(), String> {
        // SAFETY: OpenProcess returns an owned process handle; wait and close
        // are called only for a non-null handle, exactly once.
        unsafe {
            let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
            if handle.is_null() {
                let error = std::io::Error::last_os_error();
                if error.raw_os_error() == Some(ERROR_INVALID_PARAMETER as i32) {
                    return Ok(());
                }
                return Err(error.to_string());
            }
            let result = WaitForSingleObject(handle, 120_000);
            CloseHandle(handle);
            if result != WAIT_OBJECT_0 {
                return Err("O Seven Mail não encerrou a tempo; atualização cancelada.".into());
            }
        }
        Ok(())
    }

    pub fn run_helper() -> Option<Result<(), String>> {
        let args = std::env::args_os().collect::<Vec<_>>();
        if args.get(1).and_then(|value| value.to_str()) != Some(HELPER_FLAG) {
            return None;
        }
        Some((|| {
            if args.len() != 5 {
                return Err("Argumentos do atualizador inválidos.".into());
            }
            let pid = args[2].to_str().and_then(|value| value.parse::<u32>().ok())
                .filter(|pid| *pid != 0 && *pid != std::process::id())
                .ok_or_else(|| "PID do aplicativo inválido.".to_string())?;
            let version = args[3].to_str().ok_or_else(|| "Versão inválida.".to_string())?;
            let installer = PathBuf::from(&args[4]);
            wait_for_exit(pid)?;
            // Re-fetch trusted release metadata and verify the exact asset again.
            let info = check()?;
            if !info.available || info.version != version || trusted_destination(&info)? != installer {
                return Err("A atualização agendada mudou ou deixou de estar disponível.".into());
            }
            verify_installer(&installer, &info)?;
            let result = Command::new(&installer).args(["/S", "/UPDATE", "/NS"])
                .status().map_err(|error| error.to_string())?;
            if !result.success() {
                return Err(format!("Instalação silenciosa falhou: {result}"));
            }
            Ok(())
        })())
    }
}
