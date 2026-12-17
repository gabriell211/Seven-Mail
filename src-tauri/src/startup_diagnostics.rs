//! Local startup milestones. Never record mail content, accounts, paths or credential values.
use std::{fs, io::Write, path::PathBuf};

const MAX_LOG_BYTES: u64 = 128 * 1024;
static STARTUP_READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static STARTUP_FAILURE: std::sync::OnceLock<&'static str> = std::sync::OnceLock::new();

pub fn recovery_required(stage: &'static str) {
    let _ = STARTUP_FAILURE.set(stage);
    let _ = append_record(stage, "recovery_required", "none");
}

pub fn mark_ready() {
    STARTUP_READY.store(true, std::sync::atomic::Ordering::Release);
    mark("setup_complete");
}

pub fn is_ready() -> bool {
    STARTUP_READY.load(std::sync::atomic::Ordering::Acquire)
}

pub fn status() -> &'static str {
    if is_ready() { "ready" }
    else if let Some(stage) = STARTUP_FAILURE.get() { stage }
    else { "initializing" }
}


fn diagnostics_dir() -> Option<PathBuf> {
    let base = dirs::data_local_dir().or_else(dirs::data_dir)?;
    Some(base.join(if cfg!(windows) { "Seven Mail" } else { "seven-mail" }).join("Diagnostics"))
}

fn append_record(stage: &str, status: &str, category: &str) -> std::io::Result<()> {
    let Some(dir) = diagnostics_dir() else { return Ok(()) };
    fs::create_dir_all(&dir)?;
    let path = dir.join("startup.log");
    if let Ok(meta) = fs::symlink_metadata(&path) {
        if !meta.is_file() || meta.file_type().is_symlink() {
            return Ok(());
        }
        if meta.len() > MAX_LOG_BYTES {
            fs::OpenOptions::new().write(true).truncate(true).open(&path)?;
        }
    }
    let mut file = fs::OpenOptions::new().create(true).append(true).open(path)?;
    writeln!(file, "{} pid={} version={} stage={} status={} category={}",
        chrono::Utc::now().to_rfc3339(),
        std::process::id(), env!("CARGO_PKG_VERSION"), stage, status, category)
}

fn category(message: &str) -> &'static str {
    let lower = message.to_lowercase();
    if lower.contains("armazenamento está em uso") || lower.contains("wouldblock") || lower.contains("lock violation") {
        "storage_busy"
    } else if lower.contains("chave") || lower.contains("keyring") || lower.contains("credential") || lower.contains("cofre") || lower.contains("descriptograf") {
        "credential_or_encryption"
    } else if lower.contains("webview") || lower.contains("edge runtime") {
        "webview"
    } else if lower.contains("access is denied") || lower.contains("acesso negado") || lower.contains("permission denied") || lower.contains("0x80070005") {
        "access_denied"
    } else if lower.contains("not found") || lower.contains("não foi possível localizar") || lower.contains("0x80070002") {
        "not_found"
    } else if lower.contains("bloqueio") || lower.contains("lock") {
        "storage_lock"
    } else {
        "other"
    }
}

pub fn mark(stage: &str) {
    let _ = append_record(stage, "reached", "none");
}

pub fn failure(stage: &str, error: &str) {
    let _ = append_record(stage, "failed", category(error));
}

pub fn step<T, E: std::fmt::Display>(stage: &str, result: Result<T, E>) -> Result<T, E> {
    match &result {
        Ok(_) => { let _ = append_record(stage, "ok", "none"); }
        Err(error) => failure(stage, &error.to_string()),
    }
    result
}

pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(message) = info.payload().downcast_ref::<String>() {
            failure("panic", message);
        } else if let Some(message) = info.payload().downcast_ref::<&str>() {
            failure("panic", message);
        } else {
            failure("panic", "");
        }
        previous(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::category;

    #[test]
    fn diagnostic_categories_do_not_return_original_details() {
        assert_eq!(category("O armazenamento está em uso."), "storage_busy");
        assert_eq!(category("Chave local ausente no cofre do sistema."), "credential_or_encryption");
        assert_eq!(category("WebView2 initialization failed"), "webview");
        assert_eq!(category("0x80070005: access denied"), "access_denied");
        assert_eq!(category("unknown private email pessoa@example.com"), "other");
    }
}
