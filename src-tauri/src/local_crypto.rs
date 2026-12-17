use aes_gcm::{
    aead::{Aead, KeyInit, OsRng, rand_core::RngCore},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use std::{fs, io::Write, path::Path};
use sha2::{Digest, Sha256};

use crate::credentials;

const MAGIC: &[u8] = b"SEVENMAIL-ENC-1\0";
const NONCE_LEN: usize = 12;
const KEY_LEN: usize = 32;
const KEY_CHECK: &[u8] = b"seven-mail:local-storage-key:v2";

// A running process must not silently switch to a different key if the OS
// vault is reset or a credential is replaced. Keep only its fingerprint.
static FINGERPRINT: std::sync::OnceLock<[u8; 32]> = std::sync::OnceLock::new();
fn pin_process_key(key: [u8; KEY_LEN]) -> Result<[u8; KEY_LEN], String> {
    let digest: [u8; 32] = Sha256::digest(key).into();
    if FINGERPRINT.get_or_init(|| digest) != &digest {
        return Err("A chave do cofre mudou durante a execução. Reinicie após restaurar a chave original.".into());
    }
    Ok(key)
}

fn key_bytes(create: bool) -> Result<[u8; KEY_LEN], String> {
    static KEY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = KEY_LOCK.lock().map_err(|_| "Falha ao acessar chave local.".to_string())?;
    if let Some(encoded) = credentials::load_local_storage_key()? {
        let decoded = BASE64.decode(encoded).map_err(|error| error.to_string())?;
        let bytes: [u8; KEY_LEN] = decoded
            .as_slice()
            .try_into()
            .map_err(|_| "Chave local armazenada possui tamanho inválido.".to_string())?;
        return pin_process_key(bytes);
    }

    if !create || FINGERPRINT.get().is_some() {
        return Err("Chave local ausente no cofre do sistema. Os dados existentes foram preservados; restaure a chave original.".into());
    }
    let mut key = [0u8; KEY_LEN];
    OsRng.fill_bytes(&mut key);
    credentials::store_local_storage_key(&BASE64.encode(key))?;
    // Verify the actual persistent backend before using a newly created key.
    let stored = credentials::load_local_storage_key()?.ok_or_else(|| "Cofre do sistema não persistiu a chave.".to_string())?;
    if BASE64.decode(stored).map_err(|_| "Chave armazenada inválida.".to_string())?.as_slice() != key.as_slice() {
        return Err("Chave persistida diverge da chave gerada.".into());
    }
    pin_process_key(key)
}

pub fn is_encrypted(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

fn encrypt_with_key(plain: &[u8], key: &[u8; KEY_LEN]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|error| error.to_string())?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plain)
        .map_err(|_| "Falha ao criptografar dados locais.".to_string())?;

    let mut output = Vec::with_capacity(MAGIC.len() + NONCE_LEN + ciphertext.len());
    output.extend_from_slice(MAGIC);
    output.extend_from_slice(&nonce_bytes);
    output.extend_from_slice(&ciphertext);
    Ok(output)
}

pub fn decrypt_or_plain(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if !is_encrypted(bytes) {
        return Ok(bytes.to_vec());
    }

    let key = key_bytes(false)?;
    decrypt_with_key(bytes, &key)
}

fn decrypt_with_key(bytes: &[u8], key: &[u8; KEY_LEN]) -> Result<Vec<u8>, String> {
    if !is_encrypted(bytes) || bytes.len() < MAGIC.len() + NONCE_LEN + 16 {
        return Err("Arquivo local criptografado inválido.".to_string());
    }

    let cipher = Aes256Gcm::new_from_slice(key).map_err(|error| error.to_string())?;
    let nonce_start = MAGIC.len();
    let nonce_end = nonce_start + NONCE_LEN;
    cipher
        .decrypt(
            Nonce::from_slice(&bytes[nonce_start..nonce_end]),
            &bytes[nonce_end..],
        )
        .map_err(|_| "Não foi possível descriptografar dados locais. Verifique o Keyring do sistema.".to_string())
}

pub fn read(path: &Path) -> Result<Vec<u8>, String> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    decrypt_or_plain(&bytes)
}

pub fn write(path: &Path, plain: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Caminho local inválido.".to_string())?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    // Never replace an encrypted file if the original key is unavailable.
    let key = key_bytes(false)?;
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() => {
            let previous = fs::read(path).map_err(|error| error.to_string())?;
            if is_encrypted(&previous) { decrypt_with_key(&previous, &key)?; }
        }
        Ok(_) => return Err("Destino local inválido.".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    let encrypted = encrypt_with_key(plain, &key)?;
    atomic_write(path, &encrypted)
}

// The temporary file lives on the same filesystem as the destination.
// Never truncate the existing file before the replacement is durable.
fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Caminho local inválido.".to_string())?;
    let temporary = parent.join(format!(".sevenmail-{}.tmp", uuid::Uuid::new_v4()));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temporary)
        .map_err(|error| error.to_string())?;
    let written = file.write_all(bytes).and_then(|_| file.sync_all());
    drop(file);
    let result = written.and_then(|_| fs::rename(&temporary, path));
    if let Err(error) = result {
        let _ = fs::remove_file(&temporary);
        return Err(error.to_string());
    }
    #[cfg(unix)]
    fs::File::open(parent)
        .and_then(|directory| directory.sync_all())
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn encrypt_file_if_needed(path: &Path, key: &[u8; KEY_LEN]) -> Result<usize, String> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    if is_encrypted(&bytes) {
        // Keep existing ciphertext byte-for-byte, but never accept a different key.
        decrypt_with_key(&bytes, key)?;
        return Ok(0);
    }
    atomic_write(path, &encrypt_with_key(&bytes, key)?)?;
    Ok(1)
}

// On the one-time upgrade from an unauthenticated marker, check all existing
// encrypted files before modifying anything. A missing key cannot authorize
// new encryption when even one encrypted file exists.
fn preflight_tree(path: &Path, key: Option<&[u8; KEY_LEN]>) -> Result<(), String> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    if meta.file_type().is_symlink() { return Err("Link simbólico inesperado nos dados locais.".into()); }
    if meta.is_file() {
        use std::io::Read;
        let mut prefix = [0u8; MAGIC.len()];
        let mut file = fs::File::open(path).map_err(|error| error.to_string())?;
        match file.read_exact(&mut prefix) {
            Ok(()) if is_encrypted(&prefix) => {
                let key = key.ok_or_else(|| "Chave local ausente com arquivos criptografados existentes. Nenhum dado foi alterado.".to_string())?;
                let bytes = fs::read(path).map_err(|error| error.to_string())?;
                decrypt_with_key(&bytes, key)?;
            }
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => {}
            Err(error) => return Err(error.to_string()),
        }
        return Ok(());
    }
    if !meta.is_dir() { return Err("Entrada local inválida.".into()); }
    for entry in fs::read_dir(path).map_err(|error| error.to_string())? {
        preflight_tree(&entry.map_err(|error| error.to_string())?.path(), key)?;
    }
    Ok(())
}

fn encrypt_tree_inner(path: &Path, key: &[u8; KEY_LEN]) -> Result<usize, String> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error.to_string()),
    };
    if meta.file_type().is_symlink() { return Err("Link simbólico inesperado nos dados locais.".into()); }
    if meta.is_file() { return encrypt_file_if_needed(path, key); }
    if !meta.is_dir() { return Err("Entrada local inválida.".into()); }
    let mut count = 0usize;
    for entry in fs::read_dir(path).map_err(|error| error.to_string())? {
        let child = entry.map_err(|error| error.to_string())?.path();
        count += encrypt_tree_inner(&child, key)?;
    }
    Ok(count)
}

pub fn migrate_local_data(root: &Path) -> Result<usize, String> {
    static MIGRATION_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = MIGRATION_LOCK.lock().map_err(|_| "Migração local indisponível.".to_string())?;
    migrate_store(
        root,
        || {
            if credentials::load_local_storage_key()?.is_some() {
                key_bytes(false).map(Some)
            } else {
                Ok(None)
            }
        },
        || key_bytes(true),
    )
}

// The migration receives its key provider so upgrade fixtures never touch the user's OS vault.
fn migrate_store(
    root: &Path,
    load_key: impl FnOnce() -> Result<Option<[u8; KEY_LEN]>, String>,
    create_key: impl FnOnce() -> Result<[u8; KEY_LEN], String>,
) -> Result<usize, String> {
    let marker = root.join(".encrypted-v1");
    let directories = ["config", "cache", "queue", "state"];
    let marker_bytes = match fs::symlink_metadata(&marker) {
        Ok(meta) if meta.is_file() && !meta.file_type().is_symlink() && meta.len() <= 4096 => {
            Some(fs::read(&marker).map_err(|error| error.to_string())?)
        }
        Ok(_) => return Err("Marcador de criptografia inválido.".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.to_string()),
    };
    if let Some(bytes) = marker_bytes.as_deref() {
        if is_encrypted(bytes) {
            // An authenticated marker always requires the original OS vault key.
            let key = load_key()?.ok_or_else(|| "Chave local ausente no cofre do sistema. Os dados existentes foram preservados.".to_string())?;
            if decrypt_with_key(bytes, &key)? != KEY_CHECK {
                return Err("Confirmação da chave local inválida.".into());
            }
            return Ok(0);
        }
        if bytes != b"v1" { return Err("Marcador legado desconhecido.".into()); }
    }
    // Older releases wrote a literal v1 marker even for empty/plaintext-only
    // stores, without necessarily creating a key. Only this known legacy or
    // unmarked format may create a key, after recursively ruling out ciphertext.
    let existing_key = load_key()?;
    for relative in directories { preflight_tree(&root.join(relative), existing_key.as_ref())?; }
    let key = match existing_key {
        Some(key) => key,
        None => create_key()?,
    };
    let mut count = 0usize;
    for relative in directories { count += encrypt_tree_inner(&root.join(relative), &key)?; }
    atomic_write(&marker, &encrypt_with_key(KEY_CHECK, &key)?)?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn migration_fixture(marker: Option<&[u8]>, data: &[u8]) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(root.join("config")).unwrap();
        if let Some(marker) = marker {
            fs::write(root.join(".encrypted-v1"), marker).unwrap();
        }
        fs::write(root.join("config/account.json"), data).unwrap();
        root
    }

    #[test]
    fn legacy_plaintext_marker_without_key_migrates_and_reopens() {
        let root = migration_fixture(Some(b"v1"), b"legacy plain content");
        let key = [42u8; KEY_LEN];
        assert_eq!(migrate_store(&root, || Ok(None), || Ok(key)).unwrap(), 1);
        let marker = fs::read(root.join(".encrypted-v1")).unwrap();
        let record = fs::read(root.join("config/account.json")).unwrap();
        assert_eq!(decrypt_with_key(&record, &key).unwrap(), b"legacy plain content");
        assert_eq!(decrypt_with_key(&marker, &key).unwrap(), KEY_CHECK);
        assert_eq!(migrate_store(&root, || Ok(Some(key)), || panic!("must not generate a second key")).unwrap(), 0);
        assert_eq!(fs::read(root.join("config/account.json")).unwrap(), record);
        assert_eq!(fs::read(root.join(".encrypted-v1")).unwrap(), marker);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn legacy_ciphertext_rejects_missing_or_wrong_key_without_writing() {
        let key = [19u8; KEY_LEN];
        let data = encrypt_with_key(b"private legacy data", &key).unwrap();
        let root = migration_fixture(Some(b"v1"), &data);
        for candidate in [None, Some([7u8; KEY_LEN])] {
            assert!(migrate_store(&root, || Ok(candidate), || panic!("must not replace lost encryption key")).is_err());
            assert_eq!(fs::read(root.join("config/account.json")).unwrap(), data);
            assert_eq!(fs::read(root.join(".encrypted-v1")).unwrap(), b"v1");
        }
        assert_eq!(migrate_store(&root, || Ok(Some(key)), || panic!("original key already exists")).unwrap(), 0);
        assert_eq!(fs::read(root.join("config/account.json")).unwrap(), data);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn authenticated_store_rejects_missing_key_even_when_data_is_plain() {
        let marker = encrypt_with_key(KEY_CHECK, &[12u8; KEY_LEN]).unwrap();
        let root = migration_fixture(Some(&marker), b"original");
        assert!(migrate_store(&root, || Ok(None), || panic!("authenticated store cannot create a new key")).is_err());
        assert_eq!(fs::read(root.join(".encrypted-v1")).unwrap(), marker);
        assert_eq!(fs::read(root.join("config/account.json")).unwrap(), b"original");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn authenticated_marker_rejects_wrong_key_and_tampering() {
        let key = [9u8; KEY_LEN];
        let mut marker = encrypt_with_key(KEY_CHECK, &key).unwrap();
        assert_eq!(decrypt_with_key(&marker, &key).unwrap(), KEY_CHECK);
        assert!(decrypt_with_key(&marker, &[7u8; KEY_LEN]).is_err());
        *marker.last_mut().unwrap() ^= 1;
        assert!(decrypt_with_key(&marker, &key).is_err());
    }

    #[test]
    fn migration_preflight_never_modifies_data_with_wrong_or_missing_key() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let path = root.join("data.json");
        let bytes = encrypt_with_key(b"original", &[3u8; KEY_LEN]).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert!(preflight_tree(&root, None).is_err());
        assert!(preflight_tree(&root, Some(&[4u8; KEY_LEN])).is_err());
        assert!(preflight_tree(&root, Some(&[3u8; KEY_LEN])).is_ok());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn atomic_write_replaces_existing_bytes() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let path = root.join("cache.json");
        atomic_write(&path, b"original").unwrap();
        atomic_write(&path, b"replacement").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"replacement");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_replacement_preserves_destination_and_cleans_temp() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = root.join("occupied");
        fs::create_dir_all(&path).unwrap();
        fs::write(path.join("keep"), b"original").unwrap();
        assert!(atomic_write(&path, b"replacement").is_err());
        assert_eq!(fs::read(path.join("keep")).unwrap(), b"original");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
