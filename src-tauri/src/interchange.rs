use crate::{local_crypto, models::{AccountProfile, MailAddress, MailAttachmentInfo, MailAttachmentPreview, MailMessage}, storage::{self, AppPaths}};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use mail_parser::{MessageParser, MimeHeaders};
use msg_parser::Outlook;
use std::{fs, io::{Cursor, Read, Seek, SeekFrom}, path::Path, rc::Rc};

use outlook_pst::{
    ltp::prop_context::PropertyValue,
    messaging::{
        attachment::{AnsiAttachment, Attachment, AttachmentData, UnicodeAttachment},
        folder::Folder as PstFolder,
        message::{AnsiMessage, Message as PstMessage, UnicodeMessage},
        store::{AnsiStore, Store, UnicodeStore},
    },
    ndb::node_id::NodeId,
    AnsiPstFile, UnicodePstFile,
};
#[cfg(test)]
use outlook_pst_rw::{UnicodePstFile as WritablePstFile, UnicodePstMessage, UnicodePstRecipient, UnicodePstRecipientType};

const MAX_TEXT_FILE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_EML_FILE_BYTES: u64 = 64 * 1024 * 1024;

fn ensure_readable_file(path: &str, max_bytes: u64) -> Result<std::path::PathBuf, String> {
    let path = Path::new(path);
    let metadata = fs::metadata(path).map_err(|error| format!("Não foi possível acessar o arquivo: {error}"))?;
    if !metadata.is_file() {
        return Err("O caminho selecionado não é um arquivo.".to_string());
    }
    if metadata.len() > max_bytes {
        return Err(format!("O arquivo excede o limite de {} MB.", max_bytes / 1024 / 1024));
    }
    Ok(path.to_path_buf())
}

pub fn read_text_file(path: &str) -> Result<String, String> {
    let path = ensure_readable_file(path, MAX_TEXT_FILE_BYTES)?;
    fs::read_to_string(path).map_err(|error| format!("Não foi possível ler o arquivo: {error}"))
}

pub fn write_text_file(path: &str, content: &str) -> Result<(), String> {
    let path = Path::new(path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Não foi possível preparar a pasta: {error}"))?;
    }
    fs::write(path, content.as_bytes()).map_err(|error| format!("Não foi possível salvar o arquivo: {error}"))
}

pub fn read_file_data_url(path: &str) -> Result<String, String> {
    let path = ensure_readable_file(path, 8 * 1024 * 1024)?;
    let bytes = fs::read(&path).map_err(|error| format!("Não foi possível ler o arquivo: {error}"))?;
    let extension = path.extension().and_then(|value| value.to_str()).unwrap_or("").to_ascii_lowercase();
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return Err("Use uma imagem PNG, JPG, GIF ou WebP.".to_string()),
    };
    Ok(format!("data:{mime};base64,{}", BASE64.encode(bytes)))
}

fn mail_address(address: Option<&mail_parser::Addr<'_>>) -> MailAddress {
    MailAddress {
        name: address.and_then(|value| value.name()).map(ToOwned::to_owned),
        email: address
            .and_then(|value| value.address())
            .unwrap_or("desconhecido@localhost")
            .to_owned(),
    }
}

fn recipients(addresses: Option<&mail_parser::Address<'_>>) -> Vec<MailAddress> {
    addresses
        .map(|items| {
            items
                .iter()
                .map(|item| MailAddress {
                    name: item.name().map(ToOwned::to_owned),
                    email: item.address().unwrap_or("desconhecido@localhost").to_owned(),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn outlook_person(person: &msg_parser::Person) -> MailAddress {
    MailAddress {
        name: if person.name.trim().is_empty() { None } else { Some(person.name.clone()) },
        email: if person.email.trim().is_empty() { "desconhecido@localhost".to_string() } else { person.email.clone() },
    }
}

pub fn import_msg(paths: &AppPaths, account: &AccountProfile, path: &str) -> Result<MailMessage, String> {
    let source = ensure_readable_file(path, MAX_EML_FILE_BYTES)?;
    let raw = fs::read(&source).map_err(|error| format!("Não foi possível ler o MSG: {error}"))?;
    let outlook = Outlook::from_slice(&raw).map_err(|error| format!("Não foi possível interpretar o MSG: {error}"))?;

    let body_html = if !outlook.html.trim().is_empty() {
        Some(outlook.html.clone())
    } else {
        outlook.html_from_rtf().filter(|value| !value.trim().is_empty())
    };
    let body_text = if outlook.body.trim().is_empty() { None } else { Some(outlook.body.clone()) };
    let preview = body_text.as_deref()
        .unwrap_or_else(|| body_html.as_deref().unwrap_or(""))
        .chars()
        .take(180)
        .collect::<String>();

    let attachment_names = outlook.attachments.iter().map(|attachment| {
        if !attachment.long_file_name.trim().is_empty() {
            attachment.long_file_name.clone()
        } else if !attachment.file_name.trim().is_empty() {
            attachment.file_name.clone()
        } else if !attachment.display_name.trim().is_empty() {
            attachment.display_name.clone()
        } else {
            "anexo".to_string()
        }
    }).collect::<Vec<_>>();

    let received_at = [
        outlook.message_delivery_time.as_str(),
        outlook.client_submit_time.as_str(),
        outlook.creation_time.as_str(),
    ].into_iter().find(|value| !value.trim().is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| chrono::Utc::now().to_rfc3339());

    let message = MailMessage {
        id: format!("{}-msg-{}", account.id, uuid::Uuid::new_v4()),
        account_id: account.id.clone(),
        remote_id: None,
        remote_folder: None,
        folder: "Caixa de entrada".to_string(),
        subject: if outlook.subject.trim().is_empty() { "(sem assunto)".to_string() } else { outlook.subject.clone() },
        preview,
        from: outlook_person(&outlook.sender),
        to: outlook.to.iter().map(outlook_person).collect(),
        cc: outlook.cc.iter().map(outlook_person).collect(),
        bcc: outlook.bcc.iter().map(outlook_person).collect(),
        received_at,
        is_read: false,
        is_flagged: false,
        is_pinned: false,
        has_attachments: !outlook.attachments.is_empty(),
        body_html,
        body_text,
        categories: vec!["Importado".to_string(), "MSG".to_string()],
        applied_rule_ids: Vec::new(),
        size_bytes: Some(raw.len() as u64),
        attachment_names,
        importance: Some(match outlook.importance { 2 => "high", 0 => "low", _ => "normal" }.to_string()),
        snoozed_until: None,
        is_muted: false,
        is_phishing: false,
        is_important: outlook.importance == 2,
        source_format: Some("msg".to_string()),
    };

    storage::cache_message(paths, &message)?;
    storage::cache_raw_message(paths, &message.account_id, &message.id, &raw)?;
    Ok(message)
}

pub fn read_oft_template(path: &str) -> Result<serde_json::Value, String> {
    let source = ensure_readable_file(path, MAX_EML_FILE_BYTES)?;
    let outlook = Outlook::from_path(&source).map_err(|error| format!("Não foi possível interpretar o OFT: {error}"))?;
    let body_html = if !outlook.html.trim().is_empty() {
        outlook.html.clone()
    } else {
        outlook.html_from_rtf().unwrap_or_default()
    };
    let body_text = outlook.body.clone();
    let name = source.file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("Modelo OFT")
        .to_string();
    Ok(serde_json::json!({
        "name": name,
        "subject": outlook.subject,
        "bodyText": body_text,
        "bodyHtml": body_html,
        "sourceFormat": "oft"
    }))
}

pub fn save_original_message(paths: &AppPaths, account_id: &str, message_id: &str, destination: &str) -> Result<(), String> {
    let raw = storage::read_raw_message(paths, account_id, message_id)?;
    let destination = Path::new(destination);
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Não foi possível preparar a pasta: {error}"))?;
    }
    fs::write(destination, raw).map_err(|error| format!("Não foi possível salvar a mensagem original: {error}"))
}

pub fn import_eml(paths: &AppPaths, account: &AccountProfile, path: &str) -> Result<MailMessage, String> {
    let source = ensure_readable_file(path, MAX_EML_FILE_BYTES)?;
    let raw = fs::read(&source).map_err(|error| format!("Não foi possível ler o EML: {error}"))?;
    let parsed = MessageParser::default()
        .parse(&raw)
        .ok_or_else(|| "O arquivo EML não pôde ser interpretado.".to_string())?;

    let received_at = parsed
        .date()
        .map(|date| date.to_rfc3339())
        .unwrap_or_else(|| chrono::Utc::now().to_rfc3339());

    let body_text = parsed.body_text(0).map(|value| value.into_owned());
    let body_html = body_html_with_inline_images(&parsed);
    let preview = parsed
        .body_preview(180)
        .map(|value| value.into_owned())
        .unwrap_or_default();
    let attachment_names = visible_attachment_names(&parsed);

    let message = MailMessage {
        id: format!("{}-import-{}", account.id, uuid::Uuid::new_v4()),
        account_id: account.id.clone(),
        remote_id: None,
        remote_folder: None,
        folder: "Caixa de entrada".to_string(),
        subject: parsed.subject().unwrap_or("(sem assunto)").to_owned(),
        preview,
        from: mail_address(parsed.from().and_then(|value| value.first())),
        to: recipients(parsed.to()),
        cc: recipients(parsed.cc()),
        bcc: recipients(parsed.bcc()),
        received_at,
        is_read: false,
        is_flagged: false,
        is_pinned: false,
        has_attachments: !attachment_names.is_empty(),
        body_html,
        body_text,
        categories: vec!["Importado".to_string()],
        applied_rule_ids: Vec::new(),
        size_bytes: Some(raw.len() as u64),
        attachment_names,
        importance: Some("normal".to_string()),
        snoozed_until: None,
        is_muted: false,
        is_phishing: false,
        is_important: false,
        source_format: Some("eml".to_string()),
    };

    storage::cache_message(paths, &message)?;
    storage::cache_raw_message(paths, &message.account_id, &message.id, &raw)?;
    Ok(message)
}


// Content-ID alone is not an attachment disposition. Only referenced raster
// images belonging to the HTML body are inline; explicit attachments win.
fn cid_image_pattern() -> &'static regex::Regex {
    static PATTERN: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r#"(?i)\bsrc\s*=\s*["']cid:([^"']+)["']"#).expect("CID source pattern"));
    &PATTERN
}
fn cid_key(value: &str) -> String {
    value.trim().trim_matches(['<','>']).to_ascii_lowercase()
}
fn inline_body_image(part: &mail_parser::MessagePart<'_>, html: &str) -> bool {
    if part.content_disposition().is_some_and(|d| d.is_attachment()) { return false; }
    if !part.content_type().is_some_and(|ct| ct.ctype().eq_ignore_ascii_case("image")) { return false; }
    let Some(id) = part.content_id() else { return false; };
    let id = cid_key(id);
    !id.is_empty() && cid_image_pattern().captures_iter(html).any(|c| cid_key(&c[1]) == id)
}

pub(crate) fn visible_attachment_names(parsed: &mail_parser::Message<'_>) -> Vec<String> {
    let html = parsed.body_html(0).unwrap_or_default();
    (0..parsed.attachment_count()).filter_map(|i| parsed.attachment(i as u32))
        .filter(|part| !inline_body_image(part, &html))
        .map(|part| part.attachment_name().unwrap_or("anexo").to_owned()).collect()
}

// Embed only bounded raster images from the original MIME, not remote URLs.
// The existing HTML sanitizer still applies when the message is displayed.
pub(crate) fn body_html_with_inline_images(parsed: &mail_parser::Message<'_>) -> Option<String> {
    let html = parsed.body_html(0)?;
    let mut images = std::collections::HashMap::new();
    let mut total = 0usize;
    for index in 0..parsed.attachment_count() {
        let Some(part) = parsed.attachment(index as u32) else { continue; };
        if !inline_body_image(part, &html) { continue; }
        let bytes = part.contents();
        if bytes.len() > 512 * 1024 || total.saturating_add(bytes.len()) > 2 * 1024 * 1024 { continue; }
        let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { "image/png" }
            else if bytes.starts_with(&[0xff,0xd8,0xff]) { "image/jpeg" }
            else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") { "image/gif" }
            else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") { "image/webp" }
            else { continue; };
        if let Some(id) = part.content_id() {
            images.insert(cid_key(id),format!("data:{mime};base64,{}",BASE64.encode(bytes)));
            total += bytes.len();
        }
    }
    Some(cid_image_pattern().replace_all(&html, |caps: &regex::Captures<'_>| {
        images.get(&cid_key(&caps[1])).map(|url| format!("src=\"{url}\"")).unwrap_or_else(|| caps[0].to_owned())
    }).into_owned())
}

fn attachment_mime(name: &str) -> String {
    let ext = name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase());
    match ext.as_deref() {
        Some("pdf") => "application/pdf",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("txt") => "text/plain",
        Some("csv") => "text/csv",
        Some("html" | "htm") => "text/html",
        Some("json") => "application/json",
        Some("xml") => "application/xml",
        Some("zip") => "application/zip",
        Some("7z") => "application/x-7z-compressed",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("xlsx") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Some("pptx") => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
    .to_string()
}

fn safe_attachment_name(value: &str, index: usize) -> String {
    let cleaned = value
        .chars()
        .map(|ch| if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { ch })
        .collect::<String>();
    let cleaned = cleaned.trim_matches(|c: char| c.is_whitespace() || c == '.');
    let device = cleaned.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ["COM", "LPT"].iter().any(|prefix| device.strip_prefix(*prefix)
            .is_some_and(|suffix| matches!(suffix, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")));
    // Leave room for UUID prefixes and export collision suffixes. Preserve
    // normal extensions so a truncated filename retains its file type.
    let cleaned = if cleaned.len() > 160 {
        let extension = Path::new(cleaned).extension().and_then(|v| v.to_str())
            .filter(|v| v.len() <= 20).map(|v| format!(".{v}")).unwrap_or_default();
        let stem = if extension.is_empty() { cleaned } else { &cleaned[..cleaned.len()-extension.len()] };
        let mut end = (160 - extension.len()).min(stem.len());
        while !stem.is_char_boundary(end) { end -= 1; }
        format!("{}{extension}", &stem[..end])
    } else { cleaned.to_owned() };
    let cleaned = cleaned.trim_end_matches(|c: char| c.is_whitespace() || c == '.');
    if cleaned.is_empty() { format!("anexo-{}", index.saturating_add(1)) }
    else if reserved { format!("_{cleaned}") }
    else { cleaned.to_owned() }
}

pub fn read_message_source(paths: &AppPaths, account_id: &str, message_id: &str) -> Result<String, String> {
    let raw = storage::read_raw_message(paths, account_id, message_id)?;
    Ok(String::from_utf8_lossy(&raw).into_owned())
}

pub fn list_message_attachments(
    paths: &AppPaths,
    account_id: &str,
    message_id: &str,
) -> Result<Vec<MailAttachmentInfo>, String> {
    let raw = storage::read_raw_message(paths, account_id, message_id)?;
    let parsed = MessageParser::default()
        .parse(&raw)
        .ok_or_else(|| "Não foi possível interpretar a fonte da mensagem.".to_string())?;

    let mut attachments = Vec::new();
    for index in 0..parsed.attachment_count() {
        let Some(part) = parsed.attachment(index as u32) else { continue; };
        let name = safe_attachment_name(part.attachment_name().unwrap_or("anexo"), index);
        attachments.push(MailAttachmentInfo {
            index,
            name: name.clone(),
            size: part.len() as u64,
            mime: attachment_mime(&name),
            inline: inline_body_image(part, &parsed.body_html(0).unwrap_or_default()),
        });
    }
    Ok(attachments)
}

fn strip_xml_text(value: &str) -> String {
    let mut output = String::with_capacity(value.len().min(120_000));
    let mut in_tag = false;
    for ch in value.chars() {
        match ch {
            '<' => {
                in_tag = true;
                if !output.ends_with(' ') { output.push(' '); }
            }
            '>' => in_tag = false,
            _ if !in_tag => output.push(ch),
            _ => {}
        }
        if output.len() >= 120_000 { break; }
    }
    output
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn zip_summary(bytes: &[u8], extension: &str) -> Result<String, String> {
    let cursor = Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor)
        .map_err(|error| format!("Arquivo compactado inválido: {error}"))?;

    let mut entries = Vec::new();
    for index in 0..archive.len().min(250) {
        let entry = archive.by_index(index)
            .map_err(|error| format!("Falha ao ler item compactado: {error}"))?;
        if !entry.is_dir() {
            entries.push(format!("{} · {} bytes", entry.name(), entry.size()));
        }
    }

    let mut details = String::new();
    match extension {
        "docx" => {
            if let Ok(document) = archive.by_name("word/document.xml") {
                let mut xml = String::new();
                let _ = document.take(2 * 1024 * 1024).read_to_string(&mut xml);
                let text = strip_xml_text(&xml);
                if !text.is_empty() {
                    details.push_str("Texto extraído do documento:\n\n");
                    details.push_str(&text);
                    details.push_str("\n\n");
                }
            }
        }
        "xlsx" => {
            if let Ok(workbook) = archive.by_name("xl/workbook.xml") {
                let mut xml = String::new();
                let _ = workbook.take(2 * 1024 * 1024).read_to_string(&mut xml);
                let text = strip_xml_text(&xml);
                if !text.is_empty() {
                    details.push_str("Estrutura da planilha:\n\n");
                    details.push_str(&text);
                    details.push_str("\n\n");
                }
            }
        }
        "pptx" => {
            let slides = entries.iter().filter(|value| value.contains("ppt/slides/slide")).count();
            details.push_str(&format!("Apresentação com aproximadamente {slides} slide(s).\n\n"));
        }
        _ => {}
    }

    details.push_str("Conteúdo do pacote:\n");
    details.push_str(&entries.join("\n"));
    Ok(details)
}

pub fn preview_message_attachment(
    paths: &AppPaths,
    account_id: &str,
    message_id: &str,
    index: usize,
) -> Result<MailAttachmentPreview, String> {
    let raw = storage::read_raw_message(paths, account_id, message_id)?;
    let parsed = MessageParser::default()
        .parse(&raw)
        .ok_or_else(|| "Não foi possível interpretar a fonte da mensagem.".to_string())?;
    let attachment_index = u32::try_from(index).map_err(|_| "Índice de anexo inválido.".to_string())?;
    let part = parsed
        .attachment(attachment_index)
        .ok_or_else(|| "Anexo não encontrado.".to_string())?;

    let name = safe_attachment_name(part.attachment_name().unwrap_or("anexo"), index);
    let mime = attachment_mime(&name);
    let bytes = part.contents();
    let size = bytes.len() as u64;
    if size > 20 * 1024 * 1024 {
        return Ok(MailAttachmentPreview {
            name,
            mime,
            size,
            data_url: None,
            text: Some("Pré-visualização limitada a anexos de até 20 MB. Use Salvar para abrir este arquivo no aplicativo adequado.".to_string()),
            kind: "large".to_string(),
        });
    }

    let extension = name.rsplit_once('.').map(|(_, value)| value.to_ascii_lowercase()).unwrap_or_default();
    if mime.starts_with("image/") && mime != "image/svg+xml" {
        return Ok(MailAttachmentPreview {
            name,
            mime: mime.clone(),
            size,
            data_url: Some(format!("data:{mime};base64,{}", BASE64.encode(bytes))),
            text: None,
            kind: "image".to_string(),
        });
    }
    if mime == "application/pdf" {
        return Ok(MailAttachmentPreview {
            name,
            mime: mime.clone(),
            size,
            data_url: Some(format!("data:{mime};base64,{}", BASE64.encode(bytes))),
            text: None,
            kind: "pdf".to_string(),
        });
    }
    if mime.starts_with("text/") || matches!(extension.as_str(), "json" | "xml") {
        return Ok(MailAttachmentPreview {
            name,
            mime,
            size,
            data_url: None,
            text: Some(String::from_utf8_lossy(bytes).chars().take(120_000).collect()),
            kind: "text".to_string(),
        });
    }
    if matches!(extension.as_str(), "zip" | "docx" | "xlsx" | "pptx") {
        return Ok(MailAttachmentPreview {
            name,
            mime,
            size,
            data_url: None,
            text: Some(zip_summary(bytes, &extension)?),
            kind: if extension == "zip" { "archive".to_string() } else { "office".to_string() },
        });
    }

    Ok(MailAttachmentPreview {
        name,
        mime,
        size,
        data_url: None,
        text: Some("Este tipo de arquivo não possui pré-visualização segura interna. Salve-o para abrir no aplicativo associado.".to_string()),
        kind: "binary".to_string(),
    })
}

// Never traverse a symlink or a Windows reparse-point directory during cleanup.
fn is_plain_export_directory(metadata: &fs::Metadata) -> bool {
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return false;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return false;
        }
    }
    true
}

#[cfg(windows)]
fn restrict_export_directory(path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let system_root = std::env::var_os("SystemRoot")
        .ok_or_else(|| "Diretório do sistema Windows indisponível.".to_string())?;
    let powershell = std::path::PathBuf::from(system_root)
        .join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe");
    // Do not interpolate paths into a script or inherit permissive access rules.
    // The current user and SYSTEM are the only explicit access principals.
    let script = r#"
$ErrorActionPreference = 'Stop'
$path = $env:SEVEN_MAIL_PRIVATE_EXPORT
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$acl = [System.Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
$inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
foreach ($sid in @($user, $system)) {
    $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', $inherit, 'None', 'Allow')
    $acl.AddAccessRule($rule)
}
[System.IO.Directory]::SetAccessControl($path, $acl)
"#;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let output = std::process::Command::new(powershell)
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("SEVEN_MAIL_PRIVATE_EXPORT", path)
        .creation_flags(CREATE_NO_WINDOW)
        .output().map_err(|error| format!("Não foi possível configurar as permissões do anexo: {error}"))?;
    if !output.status.success() {
        return Err("Não foi possível restringir as permissões do anexo temporário.".into());
    }
    Ok(())
}

fn create_private_export_directory(path: &Path) -> Result<(), String> {
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = builder;
        builder.mode(0o700);
        builder
    };
    builder.create(path).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    if let Err(error) = restrict_export_directory(path) {
        let _ = fs::remove_dir(path);
        return Err(error);
    }
    Ok(())
}

// The old cache is derived from local raw messages, not the outgoing queue or
// user-selected exports. Refuse redirected entries before removing anything.
fn validate_legacy_cache_tree(path: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if metadata.file_type().is_symlink() {
        return Err("Link inesperado no cache legado de anexos.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("Ponto de reanálise no cache legado de anexos.".into());
        }
    }
    if metadata.is_dir() {
        for entry in fs::read_dir(path).map_err(|error| error.to_string())? {
            validate_legacy_cache_tree(&entry.map_err(|error| error.to_string())?.path())?;
        }
    } else if !metadata.is_file() {
        return Err("Entrada inválida no cache legado de anexos.".into());
    }
    Ok(())
}

pub fn cleanup_legacy_attachment_cache(paths: &AppPaths) -> Result<(), String> {
    storage::staging_directory(&paths.root)?;
    storage::staging_directory(&paths.cache)?;
    purge_legacy_attachment_cache(&paths.attachment_cache)
}

fn purge_legacy_attachment_cache(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if is_plain_export_directory(&metadata) => {
            validate_legacy_cache_tree(path)?;
            fs::remove_dir_all(path).map_err(|error| error.to_string())?;
        }
        Ok(_) => return Err("Cache legado de anexos inválido.".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    fs::create_dir(path).map_err(|error| error.to_string())
}

fn cleanup_expired_attachment_exports(root: &Path) -> Result<(), String> {
    cleanup_attachment_exports_at(root, std::time::SystemTime::now())
}

fn cleanup_attachment_exports_at(root: &Path, now: std::time::SystemTime) -> Result<(), String> {
    let metadata = match fs::symlink_metadata(root) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    if !is_plain_export_directory(&metadata) {
        return Err("Pasta de anexos temporários inválida.".into());
    }
    for entry in fs::read_dir(root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        if uuid::Uuid::parse_str(&entry.file_name().to_string_lossy()).is_err() {
            continue;
        }
        let metadata = match fs::symlink_metadata(entry.path()) {
            Ok(metadata) => metadata,
            // Another cleanup may already have removed this directory.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.to_string()),
        };
        if is_plain_export_directory(&metadata) &&
            metadata.modified().ok().and_then(|time| now.duration_since(time).ok())
                .map(|age| age >= std::time::Duration::from_secs(3600)).unwrap_or(false)
        {
            // A file may still be in use by an external application on Windows.
            let _ = fs::remove_dir_all(entry.path());
        }
    }
    Ok(())
}

pub fn cleanup_attachment_exports(paths: &AppPaths) -> Result<(), String> {
    let root = paths.root.join("attachment-exports");
    cleanup_expired_attachment_exports(&root)
}

pub fn cache_message_attachment(
    paths: &AppPaths,
    account_id: &str,
    message_id: &str,
    index: usize,
) -> Result<String, String> {
    let raw = storage::read_raw_message(paths, account_id, message_id)?;
    let parsed = MessageParser::default()
        .parse(&raw)
        .ok_or_else(|| "Não foi possível interpretar a fonte da mensagem.".to_string())?;
    let attachment_index = u32::try_from(index).map_err(|_| "Índice de anexo inválido.".to_string())?;
    let part = parsed
        .attachment(attachment_index)
        .ok_or_else(|| "Anexo não encontrado.".to_string())?;
    let name = safe_attachment_name(part.attachment_name().unwrap_or("anexo"), index);

    if part.contents().len() > 64 * 1024 * 1024 {
        return Err("O anexo excede o limite de materialização de 64 MB.".to_string());
    }
    // Raw message storage is encrypted. Materialize only for an explicit
    // external-open or drag operation, in an isolated transient directory.
    let root = paths.root.join("attachment-exports");
    materialize_attachment_export(&root, index, &name, part.contents())
}

fn materialize_attachment_export(root: &Path, index: usize, name: &str, bytes: &[u8]) -> Result<String, String> {
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    cleanup_expired_attachment_exports(root)?;
    let directory = root.join(uuid::Uuid::new_v4().to_string());
    create_private_export_directory(&directory)?;
    let destination = directory.join(format!("{index:03}-{name}"));
    // The drag plugin needs a real image file, not an empty icon path.
    let written = write_new_attachment(&directory.join(".drag-preview.png"), include_bytes!("../icons/32x32.png"))
        .and_then(|_| write_new_attachment(&destination, bytes));
    if let Err(error) = written {
        let _ = fs::remove_dir_all(&directory);
        return Err(format!("Não foi possível materializar o anexo: {error}"));
    }
    Ok(destination.display().to_string())
}

pub fn save_message_attachment(
    paths: &AppPaths,
    account_id: &str,
    message_id: &str,
    index: usize,
    destination: &str,
) -> Result<(), String> {
    let raw = storage::read_raw_message(paths, account_id, message_id)?;
    let parsed = MessageParser::default()
        .parse(&raw)
        .ok_or_else(|| "Não foi possível interpretar a fonte da mensagem.".to_string())?;
    let attachment_index = u32::try_from(index).map_err(|_| "Índice de anexo inválido.".to_string())?;
    let part = parsed
        .attachment(attachment_index)
        .ok_or_else(|| "Anexo não encontrado.".to_string())?;
    let destination = Path::new(destination);
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Não foi possível preparar a pasta: {error}"))?;
    }
    write_new_attachment(destination, part.contents())
        .map_err(|error| format!("Não foi possível salvar o anexo sem sobrescrever arquivos: {error}"))
}

pub fn stage_message_attachments(
    paths: &AppPaths,
    operation_id: &str,
    account_id: &str,
    message_id: &str,
) -> Result<Vec<crate::models::QueuedAttachment>, String> {
    let raw = storage::read_raw_message(paths, account_id, message_id)?;
    let parsed = MessageParser::default()
        .parse(&raw)
        .ok_or_else(|| "Não foi possível interpretar a fonte da mensagem.".to_string())?;

    if uuid::Uuid::parse_str(operation_id).is_err() {
        return Err("Identificador de operação de anexo inválido.".to_string());
    }
    if parsed.attachment_count() > 256 {
        return Err("Quantidade de anexos acima do limite.".into());
    }
    // Validate the complete batch before creating any staged files.
    let mut total = 0usize;
    let html = parsed.body_html(0).unwrap_or_default();
    for index in 0..parsed.attachment_count() {
        let Some(part) = parsed.attachment(index as u32) else { continue; };
        if inline_body_image(part, &html) { continue; }
        total = total.saturating_add(part.contents().len());
        if part.contents().len() > 64 * 1024 * 1024 || total > 100 * 1024 * 1024 {
            return Err("Anexos excedem o limite de 64 MB por arquivo ou 100 MB no total.".into());
        }
    }
    let directory = storage::prepare_attachment_directory(&paths.queue_attachments, operation_id)?;
    let mut output: Vec<crate::models::QueuedAttachment> = Vec::new();
    for index in 0..parsed.attachment_count() {
        let Some(part) = parsed.attachment(index as u32) else { continue; };
        if inline_body_image(part, &html) { continue; }
        let name = safe_attachment_name(part.attachment_name().unwrap_or("anexo"), index);
        let staged_name = format!("{}-{index:03}-{name}", uuid::Uuid::new_v4());
        let path = directory.join(staged_name);
        if let Err(error) = local_crypto::write(&path, part.contents()) {
            for attachment in &output { let _ = fs::remove_file(&attachment.path); }
            return Err(format!("Não foi possível preparar o anexo {name}: {error}"));
        }
        output.push(crate::models::QueuedAttachment {
            name,
            path: path.display().to_string(),
            size: part.len() as u64,
            inline: false,
            content_id: None,
        });
    }
    Ok(output)
}

// create_new performs the existence check and creation together, including dangling symlinks.
fn write_new_attachment(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(error);
    }
    Ok(())
}

fn export_unique_attachment(directory: &Path, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    let original = Path::new(name);
    let stem = original.file_stem().and_then(|value| value.to_str()).unwrap_or("anexo");
    let ext = original.extension().and_then(|value| value.to_str()).unwrap_or("");
    for suffix in 0..1000 {
        let candidate = if suffix == 0 {
            name.to_owned()
        } else if ext.is_empty() {
            format!("{stem}-{suffix}")
        } else {
            format!("{stem}-{suffix}.{ext}")
        };
        match write_new_attachment(&directory.join(candidate), bytes) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "Limite de nomes de anexo atingido"))
}

pub fn save_all_message_attachments(
    paths: &AppPaths,
    account_id: &str,
    message_id: &str,
    directory: &str,
) -> Result<usize, String> {
    let raw = storage::read_raw_message(paths, account_id, message_id)?;
    let parsed = MessageParser::default()
        .parse(&raw)
        .ok_or_else(|| "Não foi possível interpretar a fonte da mensagem.".to_string())?;
    let directory = Path::new(directory);
    fs::create_dir_all(directory).map_err(|error| format!("Não foi possível preparar a pasta: {error}"))?;

    let html = parsed.body_html(0).unwrap_or_default();
    let mut saved = 0usize;
    for index in 0..parsed.attachment_count() {
        let Some(part) = parsed.attachment(index as u32) else { continue; };
        if inline_body_image(part, &html) { continue; }
        let name = safe_attachment_name(part.attachment_name().unwrap_or("anexo"), index);
        export_unique_attachment(directory, &name, part.contents())
            .map_err(|error| format!("Não foi possível salvar o anexo {name}: {error}"))?;
        saved += 1;
    }
    Ok(saved)
}


fn pst_property_text(value: Option<&PropertyValue>) -> Option<String> {
    match value {
        Some(PropertyValue::String8(value)) => Some(value.to_string()),
        Some(PropertyValue::Unicode(value)) => Some(value.to_string()),
        _ => None,
    }
}

#[derive(Default)]
struct PstRecipients {
    to: Vec<MailAddress>,
    cc: Vec<MailAddress>,
    bcc: Vec<MailAddress>,
}

fn pst_integer(value: Option<&PropertyValue>) -> Option<i32> {
    match value {
        Some(PropertyValue::Integer32(value)) => Some(*value),
        _ => None,
    }
}

fn pst_recipients(message: &dyn PstMessage) -> Result<PstRecipients, String> {
    let mut recipients = PstRecipients::default();
    let Some(table) = message.recipient_table() else { return Ok(recipients); };
    for row in table.rows_matrix() {
        let columns = row.columns(table.context())
            .map_err(|error| format!("Falha ao ler destinatários PST: {error}"))?;
        let mut name = None;
        let mut address = None;
        let mut smtp = None;
        let mut kind = None;
        for (column, value) in table.context().columns().iter().zip(columns.iter()) {
            if !matches!(column.prop_id(), 0x3001 | 0x3003 | 0x39FE | 0x0C15) { continue; }
            let Some(value) = value else { continue; };
            let value = table.read_column(value, column.prop_type())
                .map_err(|error| format!("Falha ao ler propriedade de destinatário PST: {error}"))?;
            match column.prop_id() {
                0x3001 => name = pst_property_text(Some(&value)),
                0x3003 => address = pst_property_text(Some(&value)),
                0x39FE => smtp = pst_property_text(Some(&value)),
                0x0C15 => kind = pst_integer(Some(&value)),
                _ => {}
            }
        }
        let Some(email) = smtp.filter(|value| !value.trim().is_empty())
            .or_else(|| address.filter(|value| !value.trim().is_empty())) else { continue; };
        let recipient = MailAddress { name, email };
        match kind {
            Some(1) => recipients.to.push(recipient),
            Some(2) => recipients.cc.push(recipient),
            Some(3) => recipients.bcc.push(recipient),
            _ => {}
        }
    }
    Ok(recipients)
}

fn pst_export_folder(message: &MailMessage, separate_accounts: bool) -> Vec<&str> {
    let mut components = Vec::new();
    if separate_accounts {
        components.push(message.account_id.as_str());
    }
    components.extend(message.folder.split('/').filter(|part| !part.trim().is_empty()));
    if components.is_empty() || (separate_accounts && components.len() == 1) {
        components.push("Inbox");
    }
    components
}

#[cfg(test)]
fn pst_export_recipients<'a>(
    to: &'a [MailAddress], cc: &'a [MailAddress], bcc: &'a [MailAddress],
) -> Vec<UnicodePstRecipient<'a>> {
    let mut output = Vec::with_capacity(to.len() + cc.len() + bcc.len());
    for (addresses, recipient_type) in [
        (to, UnicodePstRecipientType::To),
        (cc, UnicodePstRecipientType::Cc),
        (bcc, UnicodePstRecipientType::Bcc),
    ] {
        output.extend(addresses.iter().map(|recipient| UnicodePstRecipient {
            name: recipient.name.as_deref().unwrap_or(recipient.email.as_str()),
            email: recipient.email.as_str(),
            recipient_type,
        }));
    }
    output
}

fn pst_received_iso(value: Option<&PropertyValue>) -> String {
    let filetime = match value {
        Some(PropertyValue::Time(value)) => *value,
        _ => 0,
    };
    if filetime <= 0 {
        return chrono::Utc::now().to_rfc3339();
    }
    let unix = filetime / 10_000_000 - 11_644_473_600;
    chrono::DateTime::<chrono::Utc>::from_timestamp(unix, 0)
        .map(|value| value.to_rfc3339())
        .unwrap_or_else(|| chrono::Utc::now().to_rfc3339())
}


#[derive(Default)]
struct PstNamedIds {
    numeric: std::collections::BTreeMap<(u32, u32), u16>,
    keywords: Option<u16>,
}

impl PstNamedIds {
    fn read(store: &dyn outlook_pst::messaging::store::Store) -> Result<Self, String> {
        let map = store.named_property_map().map_err(|e| format!("Mapa MAPI PST: {e}"))?;
        let props = map.properties();
        let binary = |id| match props.get(id) {
            Some(PropertyValue::Binary(value)) => Ok(value.buffer()),
            None => Ok(&[][..]),
            _ => Err(format!("Fluxo MAPI PST inválido: {id:#06x}.")),
        };
        Self::from_streams(binary(0x0002)?, binary(0x0003)?, binary(0x0004)?)
    }

    // MS-PST 2.4.7.1: wGuid 1/2 are reserved; custom GUIDs are indexed by wGuid-3.
    // outlook-pst-rw 1.2.9 lookup_guid indexes with wGuid directly and can panic.
    fn from_streams(guids: &[u8], entries: &[u8], strings: &[u8]) -> Result<Self, String> {
        const TAIL: [u8; 12] = [0, 0, 0, 0, 0xc0, 0, 0, 0, 0, 0, 0, 0x46];
        if guids.len() % 16 != 0 || entries.len() % 8 != 0 {
            return Err("Mapa de propriedades PST truncado.".into());
        }
        let mut ids = Self::default();
        let mut property_ids = std::collections::BTreeSet::new();
        for entry in entries.chunks_exact(8) {
            let name = u32::from_le_bytes([entry[0], entry[1], entry[2], entry[3]]);
            let flags = u16::from_le_bytes([entry[4], entry[5]]);
            let index = u16::from_le_bytes([entry[6], entry[7]]);
            if index >= 0x7fff || !property_ids.insert(index) {
                return Err("Índice de propriedade MAPI inválido ou duplicado.".into());
            }
            let id = 0x8000 + index;
            let guid_index = flags >> 1;
            let set = match guid_index {
                0 => None,
                1 => Some(0x00020328),
                2 => Some(0x00020329),
                n => {
                    let offset = usize::from(n - 3) * 16;
                    let guid = guids.get(offset..offset + 16)
                        .ok_or("GUID de propriedade MAPI fora do mapa PST.")?;
                    if guid[4..] == TAIL {
                        Some(u32::from_le_bytes([guid[0], guid[1], guid[2], guid[3]]))
                    } else { None }
                }
            };
            if flags & 1 == 0 {
                if let Some(set @ (0x00062002 | 0x00062003 | 0x00062004 | 0x00062008)) = set {
                    ids.numeric.entry((set, name)).or_insert(id);
                }
            } else {
                let offset = usize::try_from(name).map_err(|_| "Offset MAPI inválido.")?;
                let data = strings.get(offset..).ok_or("Nome MAPI fora do mapa PST.")?;
                let size = data.get(..4).ok_or("Comprimento de nome MAPI truncado.")?;
                let length = usize::try_from(u32::from_le_bytes([size[0], size[1], size[2], size[3]]))
                    .map_err(|_| "Comprimento de nome MAPI inválido.")?;
                if offset % 4 != 0 || length % 2 != 0 {
                    return Err("Alinhamento de nome MAPI inválido.".into());
                }
                let end = 4usize.checked_add(length).ok_or("Comprimento de nome MAPI excedido.")?;
                let bytes = data.get(4..end).ok_or("Nome MAPI truncado.")?;
                if set == Some(0x00020329) {
                    let units = bytes.chunks_exact(2).map(|v| u16::from_le_bytes([v[0], v[1]]));
                    if units.eq("Keywords".encode_utf16()) && ids.keywords.is_none() {
                        ids.keywords = Some(id);
                    }
                }
            }
        }
        Ok(ids)
    }

    fn get<'a>(&self, message: &'a dyn PstMessage, set: u32, lid: u32) -> Option<&'a PropertyValue> {
        self.numeric.get(&(set, lid)).and_then(|id| message.properties().get(*id))
    }

    fn categories(&self, message: &dyn PstMessage) -> Vec<String> {
        let mut result: Vec<String> = match self.keywords.and_then(|id| message.properties().get(id)) {
            Some(PropertyValue::MultipleUnicode(values)) => values.iter().map(ToString::to_string).collect(),
            Some(PropertyValue::MultipleString8(values)) => values.iter().map(ToString::to_string).collect(),
            _ => Vec::new(),
        };
        for value in &mut result { *value = value.trim_end_matches('\0').trim().to_owned(); }
        result.retain(|value| !value.is_empty());
        result.sort();
        result.dedup();
        result
    }
}

fn pst_optional_date(value: Option<&PropertyValue>) -> Option<String> {
    let Some(PropertyValue::Time(ticks)) = value else { return None; };
    // Outlook uses a far-future sentinel for unset dates.
    if *ticks <= 0 { return None; }
    let seconds = ticks / 10_000_000 - 11_644_473_600;
    let date = chrono::DateTime::<chrono::Utc>::from_timestamp(seconds, 0)?;
    use chrono::Datelike;
    if date.year() >= 4501 { return None; }
    Some(date.to_rfc3339())
}

fn pst_register_categories(paths: &AppPaths, names: &[String], existing: &mut std::collections::BTreeSet<String>) -> Result<(), String> {
    for name in names {
        if existing.contains(name) { continue; }
        let id = uuid::Uuid::new_v4().to_string();
        crate::workspace::upsert(paths, crate::models::WorkspaceDocument {
            id: id.clone(), kind: "category".into(), updated_at: chrono::Utc::now().to_rfc3339(),
            payload: serde_json::json!({"id": id, "name": name, "color": "#64748b", "favorite": false}),
            deleted_at: None,
        })?;
        existing.insert(name.clone());
    }
    Ok(())
}

fn pst_workspace_item(
    message: &dyn PstMessage, named: &PstNamedIds, account: &AccountProfile,
    folder: &str, categories: &[String],
) -> Result<Option<crate::models::WorkspaceDocument>, String> {
    use serde_json::json;
    const APPT: u32 = 0x00062002;
    const TASK: u32 = 0x00062003;
    const ADDRESS: u32 = 0x00062004;
    const COMMON: u32 = 0x00062008;
    let props = message.properties();
    let class = pst_property_text(props.get(0x001A)).unwrap_or_else(|| "IPM.Note".into());
    let class = class.to_ascii_lowercase();
    let text = |id| pst_property_text(props.get(id)).unwrap_or_default();
    let named_text = |set, lid| pst_property_text(named.get(message, set, lid)).unwrap_or_default();
    let date = |set, lid| pst_optional_date(named.get(message, set, lid));
    let id = uuid::Uuid::new_v4().to_string();
    let title = text(0x0037);
    let body = text(0x1000);
    let (kind, payload) = if class == "ipm.appointment" {
        let start = date(APPT, 0x820D).or_else(|| pst_optional_date(props.get(0x0060)))
            .ok_or_else(|| "Compromisso PST sem data inicial válida.".to_string())?;
        let end = date(APPT, 0x820E).or_else(|| pst_optional_date(props.get(0x0061)))
            .ok_or_else(|| "Compromisso PST sem data final válida.".to_string())?;
        if chrono::DateTime::parse_from_rfc3339(&end).ok() < chrono::DateTime::parse_from_rfc3339(&start).ok() {
            return Err("Compromisso PST com intervalo inválido.".into());
        }
        // Do not silently flatten recurring series.
        if matches!(named.get(message, APPT, 0x8223), Some(PropertyValue::Boolean(true))) || named.get(message, APPT, 0x8216).is_some() {
            return Err("Recorrência de calendário PST ainda não suportada; arquivo original preservado.".into());
        }
        let recipients = pst_recipients(message)?;
        ("calendar", json!({
            "id": id, "title": title, "description": body, "location": named_text(APPT, 0x8208),
            "startAt": start, "endAt": end,
            "allDay": matches!(named.get(message, APPT, 0x8215), Some(PropertyValue::Boolean(true))),
            "color": "#64748b", "participants": recipients.to.iter().chain(recipients.cc.iter()).map(|r| &r.email).collect::<Vec<_>>(),
            "accountId": account.id, "categories": categories, "status": "confirmed", "recurrence": "none",
            "pstFolder": folder,
            "freeBusyStatus": match pst_integer(named.get(message, APPT, 0x8205)) { Some(0) => "free", Some(1) => "tentative", _ => "busy" },
            "isPrivate": matches!(named.get(message, COMMON, 0x8506), Some(PropertyValue::Boolean(true))),
            "reminderAt": if matches!(named.get(message, COMMON, 0x8503), Some(PropertyValue::Boolean(true))) { date(COMMON, 0x8502) } else { None }
        }))
    } else if class == "ipm.contact" {
        let first = text(0x3A06);
        let last = text(0x3A11);
        let name = [text(0x3001), named_text(ADDRESS, 0x8005), title, format!("{first} {last}").trim().to_owned()]
            .into_iter().find(|s| !s.trim().is_empty()).unwrap_or_else(|| "Contato PST".into());
        let emails = [0x8083, 0x8093, 0x80A3].into_iter().map(|lid| named_text(ADDRESS, lid))
            .filter(|s| !s.trim().is_empty()).collect::<Vec<_>>();
        let phones = [0x3A08, 0x3A09, 0x3A1C, 0x3A1B, 0x3A2F].into_iter().map(text)
            .filter(|s| !s.trim().is_empty()).collect::<Vec<_>>();
        ("contact", json!({"id": id, "displayName": name, "firstName": first, "lastName": last,
            "email": emails.first().cloned().unwrap_or_default(), "emails": emails,
            "phone": phones.first().cloned().unwrap_or_default(), "phones": phones,
            "company": text(0x3A16), "jobTitle": text(0x3A17), "nickname": text(0x3A4F), "notes": body,
            "favorite": false, "accountId": account.id, "categories": categories, "pstFolder": folder}))
    } else if class == "ipm.task" {
        if matches!(named.get(message, TASK, 0x8126), Some(PropertyValue::Boolean(true))) || named.get(message, TASK, 0x8116).is_some() {
            return Err("Recorrência de tarefa PST ainda não suportada; arquivo original preservado.".into());
        }
        let priority = match pst_integer(props.get(0x0017)) { Some(0) => "low", Some(2) => "high", _ => "normal" };
        let completed = date(TASK, 0x810F);
        let mut payload = json!({"id": id, "title": title, "notes": body, "priority": priority,
            "listName": folder, "categories": categories, "pstFolder": folder});
        for (key, value) in [("startsAt", date(TASK, 0x8104)), ("dueAt", date(TASK, 0x8105)), ("completedAt", completed), ("reminderAt", if matches!(named.get(message, COMMON, 0x8503), Some(PropertyValue::Boolean(true))) { date(COMMON, 0x8502) } else { None })] {
            if let Some(value) = value { payload[key] = json!(value); }
        }
        ("task", payload)
    } else if class == "ipm.note" || class.starts_with("ipm.note.") {
        return Ok(None);
    } else {
        return Err(format!("Classe de item PST não suportada: {class}. Arquivo original preservado."));
    };
    Ok(Some(crate::models::WorkspaceDocument { id, kind: kind.into(), payload,
        updated_at: chrono::Utc::now().to_rfc3339(), deleted_at: None }))
}

// The archive reader owns a read-only handle, including for legacy PST files.
// The native OST reader needs the concrete message type to access attachments.
enum OutlookArchive {
    Ansi(Rc<AnsiStore>),
    Unicode(Rc<UnicodeStore>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ArchiveFormat { Pst, Ost }

impl ArchiveFormat {
    fn name(self) -> &'static str {
        match self { Self::Pst => "pst", Self::Ost => "ost" }
    }
}

fn archive_header(header: &[u8]) -> Result<(ArchiveFormat, bool), String> {
    if header.len() < 14 || &header[..4] != b"!BDN" {
        return Err("Arquivo inválido ou incompleto: selecione um PST ou OST do Outlook.".into());
    }
    let client = &header[8..10];
    let version = u16::from_le_bytes([header[10], header[11]]);
    let format = match (client, version) {
        (b"SO", _) | (b"SM", 36) => ArchiveFormat::Ost,
        (b"SM", _) => ArchiveFormat::Pst,
        _ => return Err("Identificação de arquivo Outlook não reconhecida.".into()),
    };
    match version {
        14 | 15 => Ok((format, false)),
        23 | 36 => Ok((format, true)),
        _ => Err(format!("Versão de arquivo Outlook ainda não suportada: {version}.")),
    }
}

impl OutlookArchive {
    fn open(path: &Path) -> Result<(Self, ArchiveFormat), String> {
        let mut reader = fs::File::open(path).map_err(|e| format!("Não foi possível abrir o arquivo Outlook: {e}"))?;
        let mut header = [0u8; 14];
        reader.read_exact(&mut header).map_err(|_| "Cabeçalho PST/OST incompleto.".to_string())?;
        let (format, unicode) = archive_header(&header)?;
        reader.seek(SeekFrom::Start(0)).map_err(|e| format!("Falha ao ler arquivo Outlook: {e}"))?;
        let archive = if unicode {
            let file = UnicodePstFile::read_from(Box::new(reader)).map_err(|e| format!("Não foi possível interpretar o arquivo Outlook: {e}"))?;
            Self::Unicode(UnicodeStore::read(Rc::new(file)).map_err(|e| format!("Não foi possível abrir a caixa Outlook: {e}"))?)
        } else {
            let file = AnsiPstFile::read_from(Box::new(reader)).map_err(|e| format!("Não foi possível interpretar o arquivo Outlook: {e}"))?;
            Self::Ansi(AnsiStore::read(Rc::new(file)).map_err(|e| format!("Não foi possível abrir a caixa Outlook: {e}"))?)
        };
        Ok((archive, format))
    }

    fn store(&self) -> Rc<dyn Store> {
        match self { Self::Ansi(store) => store.clone(), Self::Unicode(store) => store.clone() }
    }

    fn attachments(&self, node: NodeId) -> Result<(Vec<ArchiveAttachment>, usize), String> {
        // Only by-value attachments can be reconstructed faithfully here.
        // Embedded messages, references and unavailable offline data are reported.
        macro_rules! read_attachments {
            ($store:expr, $message:ty, $attachment:ty) => {{
                let entry = $store.properties().make_entry_id(node).map_err(|e| e.to_string())?;
                let message = <$message>::read($store.clone(), &entry, None).map_err(|e| e.to_string())?;
                let mut attachments = Vec::new();
                let mut unavailable = 0;
                let mut total_bytes = 0usize;
                if let Some(table) = message.attachment_table() {
                    for row in table.rows_matrix() {
                        let attachment = match <$attachment>::read(message.clone(), NodeId::from(u32::from(row.id())), None) {
                            Ok(value) => value,
                            Err(_) => { unavailable += 1; continue; }
                        };
                        let Some(AttachmentData::Binary(data)) = attachment.data() else {
                            unavailable += 1;
                            continue;
                        };
                        let bytes = data.buffer();
                        if bytes.len() > MAX_EML_FILE_BYTES as usize || total_bytes.saturating_add(bytes.len()) > MAX_EML_FILE_BYTES as usize {
                            unavailable += 1;
                            continue;
                        }
                        total_bytes += bytes.len();
                        let props = attachment.properties();
                        let name = pst_property_text(props.get(0x3707))
                            .or_else(|| pst_property_text(props.get(0x3704)))
                            .or_else(|| pst_property_text(props.get(0x3001)))
                            .unwrap_or_else(|| "anexo".into());
                        let name = safe_attachment_name(&name, attachments.len());
                        let content_id = pst_property_text(props.get(0x3712)).and_then(|id| {
                            let id = id.trim().trim_matches(['<', '>']);
                            (!id.is_empty() && id.len() <= 200 && id.bytes().all(|b| b.is_ascii_graphic() && !matches!(b, b'<' | b'>' | b'"'))).then(|| id.to_owned())
                        });
                        attachments.push(ArchiveAttachment { name, content_id, bytes: bytes.to_vec() });
                    }
                }
                Ok((attachments, unavailable))
            }};
        }
        match self {
            Self::Ansi(store) => read_attachments!(store, AnsiMessage, AnsiAttachment),
            Self::Unicode(store) => read_attachments!(store, UnicodeMessage, UnicodeAttachment),
        }
    }
}

struct ArchiveAttachment {
    name: String,
    content_id: Option<String>,
    bytes: Vec<u8>,
}

fn archive_html(value: Option<&PropertyValue>) -> Option<String> {
    match value {
        Some(PropertyValue::Binary(data)) => Some(String::from_utf8_lossy(data.buffer()).trim_end_matches('\0').to_owned()),
        _ => pst_property_text(value),
    }
}

// Reconstruct a local EML for the existing attachment viewer/exporter.
// Untrusted metadata is encoded, never interpolated as raw MIME headers.
fn archive_mime(subject: &str, sender: &str, recipients: &PstRecipients, date: &str, body_text: Option<&str>, body_html: Option<&str>, attachments: &[ArchiveAttachment]) -> Vec<u8> {
    fn encoded_header(value: &str) -> String {
        // Fold encoded words at UTF-8 character boundaries.
        let mut words = Vec::new();
        let mut chunk = String::new();
        for c in value.chars().filter(|c| !c.is_control()) {
            if chunk.len() + c.len_utf8() > 36 {
                words.push(format!("=?UTF-8?B?{}?=", BASE64.encode(chunk.as_bytes())));
                chunk.clear();
            }
            chunk.push(c);
        }
        if !chunk.is_empty() { words.push(format!("=?UTF-8?B?{}?=", BASE64.encode(chunk.as_bytes()))); }
        words.join("\r\n ")
    }
    fn safe_email(value: &str) -> Option<&str> {
        (value.contains('@') && value.len() <= 254 && value.bytes().all(|b| b.is_ascii_graphic() && !matches!(b, b'<' | b'>' | b',' | b';' | b'"' | b'(' | b')' | b'\\'))).then_some(value)
    }
    fn base64_part(out: &mut String, bytes: &[u8]) {
        let encoded = BASE64.encode(bytes);
        for line in encoded.as_bytes().chunks(76) {
            // Base64 output is ASCII.
            out.push_str(std::str::from_utf8(line).unwrap());
            out.push_str("\r\n");
        }
    }
    fn percent_name(name: &str) -> String {
        name.bytes().map(|b| {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.') {
                (b as char).to_string()
            } else { format!("%{b:02X}") }
        }).collect::<Vec<_>>().concat()
    }
    let boundary = format!("seven-{}", uuid::Uuid::new_v4());
    let alternative = format!("{boundary}-alternative");
    let mut out = format!("Subject: {}\r\nFrom: <{}>\r\n", encoded_header(subject), safe_email(sender).unwrap_or("desconhecido@localhost"));
    if let Ok(date) = chrono::DateTime::parse_from_rfc3339(date) { out.push_str(&format!("Date: {}\r\n", date.to_rfc2822())); }
    for (label, addresses) in [("To", &recipients.to), ("Cc", &recipients.cc), ("Bcc", &recipients.bcc)] {
        let emails = addresses.iter().filter_map(|a| safe_email(&a.email)).map(|email| format!("<{email}>")).collect::<Vec<_>>();
        if !emails.is_empty() { out.push_str(&format!("{label}: {}\r\n", emails.join(",\r\n "))); }
    }
    out.push_str(&format!("MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"{boundary}\"\r\n\r\n--{boundary}\r\nContent-Type: multipart/alternative; boundary=\"{alternative}\"\r\n\r\n"));
    for (kind, value) in [("plain", Some(body_text.unwrap_or(""))), ("html", body_html)] {
        if let Some(value) = value {
            out.push_str(&format!("--{alternative}\r\nContent-Type: text/{kind}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"));
            base64_part(&mut out, value.as_bytes());
        }
    }
    out.push_str(&format!("--{alternative}--\r\n"));
    for attachment in attachments {
        let name = percent_name(&attachment.name);
        let disposition = if attachment.content_id.is_some() { "inline" } else { "attachment" };
        // Prefer the safe filename extension over untrusted MAPI MIME headers.
        let mime = match Path::new(&attachment.name).extension().and_then(|v| v.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
            "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif",
            "webp" => "image/webp", "pdf" => "application/pdf", _ => "application/octet-stream",
        };
        out.push_str(&format!("--{boundary}\r\nContent-Type: {mime}\r\nContent-Disposition: {disposition}; filename*=UTF-8''{name}\r\nContent-Transfer-Encoding: base64\r\n"));
        if let Some(id) = &attachment.content_id { out.push_str(&format!("Content-ID: <{id}>\r\n")); }
        out.push_str("\r\n");
        base64_part(&mut out, &attachment.bytes);
    }
    out.push_str(&format!("--{boundary}--\r\n"));
    out.into_bytes()
}

#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveImportReport {
    pub format: String,
    pub imported: usize,
    pub skipped_items: usize,
    pub skipped_folders: usize,
    pub unavailable_attachments: usize,
    pub named_properties_unavailable: bool,
}

fn import_pst_folder(
    paths: &AppPaths,
    account: &AccountProfile,
    archive: &OutlookArchive,
    format: ArchiveFormat,
    folder: Rc<dyn PstFolder>,
    parent_label: Option<&str>,
    named: &PstNamedIds,
    existing_categories: &mut std::collections::BTreeSet<String>,
    report: &mut ArchiveImportReport,
    visited: &mut std::collections::BTreeSet<u32>,
    depth: usize,
) -> Result<(), String> {
    if depth >= 128 { report.skipped_folders += 1; return Ok(()); }
    let label = folder
        .properties()
        .display_name()
        .map(|value| value.to_string())
        .unwrap_or_else(|_| format.name().to_uppercase());
    let full_label = parent_label
        .filter(|value| !value.trim().is_empty())
        .map(|parent| format!("{parent}/{label}"))
        .unwrap_or_else(|| format!("Importado {}/{}", format.name().to_uppercase(), label));

    if let Some(contents) = folder.contents_table() {
        for row in contents.rows_matrix() {
            let node = NodeId::from(u32::from(row.id()));
            let item_result = (|| -> Result<(), String> {
            let entry_id = folder
                .store()
                .properties()
                .make_entry_id(node)
                .map_err(|error| format!("Falha ao resolver mensagem PST: {error}"))?;
            let message = folder
                .store()
                .open_message(&entry_id, None)
                .map_err(|error| format!("Falha ao abrir mensagem PST: {error}"))?;
            let categories = named.categories(message.as_ref());
            if let Some(document) = pst_workspace_item(message.as_ref(), named, account, &full_label, &categories)? {
                pst_register_categories(paths, &categories, existing_categories)?;
                crate::workspace::upsert(paths, document)?;
                return Ok(());
            }
            pst_register_categories(paths, &categories, existing_categories)?;
            let properties = message.properties();

            let subject = pst_property_text(properties.get(0x0037))
                .filter(|value| !value.trim().is_empty())
                .unwrap_or_else(|| "(sem assunto)".to_string());
            let body_text = pst_property_text(properties.get(0x1000));
            let body_html = archive_html(properties.get(0x1013));
            let preview = body_text
                .as_deref()
                .or(body_html.as_deref())
                .unwrap_or("")
                .chars()
                .take(180)
                .collect::<String>();
            let sender_name = pst_property_text(properties.get(0x0C1A));
            let sender_email = pst_property_text(properties.get(0x5D01))
                .or_else(|| pst_property_text(properties.get(0x0C1F)))
                .unwrap_or_else(|| "desconhecido@localhost".to_string());
            let received_at = pst_received_iso(properties.get(0x0E06));

            let recipients = pst_recipients(message.as_ref())?;
            let flags = pst_integer(properties.get(0x0E07)).unwrap_or(0);
            let flag_status = pst_integer(properties.get(0x1090));
            let importance = pst_integer(properties.get(0x0017));
            let (attachments, unavailable) = if message.attachment_table().is_some() {
                archive.attachments(NodeId::from(u32::from(row.id()))).unwrap_or_else(|_| (Vec::new(), 1))
            } else { (Vec::new(), 0) };
            report.unavailable_attachments += unavailable;
            let raw = archive_mime(&subject, &sender_email, &recipients, &received_at, body_text.as_deref(), body_html.as_deref(), &attachments);
            let parsed = MessageParser::default().parse(&raw);
            let attachment_names = parsed.as_ref().map(visible_attachment_names).unwrap_or_default();
            let body_html = parsed.as_ref().and_then(body_html_with_inline_images).or(body_html);
            let local = MailMessage {
                id: format!("{}-{}-{}", account.id, format.name(), uuid::Uuid::new_v4()),
                account_id: account.id.clone(),
                remote_id: None,
                remote_folder: None,
                folder: full_label.clone(),
                subject,
                preview,
                from: MailAddress { name: sender_name, email: sender_email },
                to: recipients.to,
                cc: recipients.cc,
                bcc: recipients.bcc,
                received_at,
                is_read: flags & 1 != 0,
                is_flagged: flag_status == Some(2),
                is_pinned: false,
                has_attachments: unavailable > 0 || !attachment_names.is_empty(),
                body_html,
                body_text,
                categories,
                applied_rule_ids: Vec::new(),
                size_bytes: Some(raw.len() as u64),
                attachment_names,
                importance: importance.and_then(|value| match value { 0 => Some("low"), 1 => Some("normal"), 2 => Some("high"), _ => None }).map(str::to_owned),
                snoozed_until: None,
                is_muted: false,
                is_phishing: false,
                is_important: importance == Some(2),
                source_format: Some(format.name().to_string()),
            };
            storage::cache_raw_message(paths, &local.account_id, &local.id, &raw)?;
            storage::cache_message(paths, &local)?;
            Ok(())
            })();
            match item_result {
                Ok(()) => report.imported += 1,
                Err(_) => report.skipped_items += 1,
            }
        }
    }

    if let Some(hierarchy) = folder.hierarchy_table() {
        for row in hierarchy.rows_matrix() {
            let id = u32::from(row.id());
            if !visited.insert(id) { report.skipped_folders += 1; continue; }
            let store = folder.store();
            let child = store.properties().make_entry_id(NodeId::from(id)).ok()
                .and_then(|entry| store.open_folder(&entry).ok());
            match child {
                Some(child) => import_pst_folder(paths, account, archive, format, child, Some(&full_label), named, existing_categories, report, visited, depth + 1)?,
                None => report.skipped_folders += 1,
            }
        }
    }
    Ok(())
}

pub fn import_pst(paths: &AppPaths, account: &AccountProfile, source: &str) -> Result<ArchiveImportReport, String> {
    let source = ensure_readable_file(source, 16 * 1024 * 1024 * 1024)?;
    let (archive, format) = OutlookArchive::open(&source)?;
    let store = archive.store();
    let mut report = ArchiveImportReport { format: format.name().to_owned(), ..Default::default() };
    let named = match PstNamedIds::read(store.as_ref()) {
        Ok(named) => named,
        Err(_) => {
            report.named_properties_unavailable = true;
            PstNamedIds::default()
        }
    };
    let mut existing_categories = crate::workspace::list(paths, "category")?.into_iter()
        .filter_map(|doc| doc.payload.get("name").and_then(|value| value.as_str()).map(str::to_owned))
        .collect::<std::collections::BTreeSet<_>>();
    let subtree_id = store.properties().ipm_sub_tree_entry_id()
        .map_err(|error| format!("Arquivo Outlook sem árvore de mensagens: {error}"))?;
    let subtree = store.open_folder(&subtree_id)
        .map_err(|error| format!("Não foi possível abrir a árvore Outlook: {error}"))?;
    let hierarchy = subtree.hierarchy_table()
        .ok_or_else(|| "Arquivo Outlook sem pastas de mensagens.".to_string())?;
    let mut visited = std::collections::BTreeSet::new();
    for row in hierarchy.rows_matrix() {
        let id = u32::from(row.id());
        if !visited.insert(id) { report.skipped_folders += 1; continue; }
        let folder = store.properties().make_entry_id(NodeId::from(id)).ok()
            .and_then(|entry| store.open_folder(&entry).ok());
        match folder {
            Some(folder) => import_pst_folder(paths, account, &archive, format, folder, None, &named, &mut existing_categories, &mut report, &mut visited, 0)?,
            None => report.skipped_folders += 1,
        }
    }
    Ok(report)
}

fn pst_filetime(value: &str) -> i64 {
    let unix = chrono::DateTime::parse_from_rfc3339(value)
        .map(|date| date.timestamp())
        .unwrap_or_else(|_| chrono::Utc::now().timestamp());
    (unix.saturating_add(11_644_473_600)).saturating_mul(10_000_000)
}


mod native_pst_writer {
    use super::{pst_filetime, MailMessage, MailAddress};
    use crate::models::WorkspaceDocument;
    use pstsmith::{UnicodePstBatchMessage as Batch, UnicodePstMessage as Item, UnicodePstRecipient as Recipient,
        UnicodePstRecipientType as Role, UnicodePstSender as Sender, UnicodePstImportance as Importance,
        UnicodePstNamedProperty as Named, UnicodePstProperty as Tagged, UnicodePstPropertyName as Name,
        UnicodePstValue as Value, UnicodePstWriter as Writer};
    use serde_json::Value as Json;

    const APPOINTMENT: u32 = 0x00062002;
    const TASK: u32 = 0x00062003;
    const CONTACT: u32 = 0x00062004;
    const COMMON: u32 = 0x00062008;

    fn named(set: u32, lid: u32, value: Value<'_>) -> Named<'_> {
        Named { set: pstsmith::guid_bytes(set, 0, 0, [0xc0, 0, 0, 0, 0, 0, 0, 0x46]),
            name: Name::Lid(lid), value }
    }

    fn role_rows<'a>(to: &'a [MailAddress], cc: &'a [MailAddress], bcc: &'a [MailAddress]) -> Vec<Recipient<'a>> {
        let mut result = Vec::new();
        for (addresses, role) in [(to, Role::To), (cc, Role::Cc), (bcc, Role::Bcc)] {
            result.extend(addresses.iter().map(|a| Recipient { name: a.name.as_deref().unwrap_or(&a.email),
                email: &a.email, recipient_type: role, properties: &[] }));
        }
        result
    }

    fn importance(value: Option<&str>) -> Importance {
        match value { Some("low") => Importance::Low, Some("high") => Importance::High, _ => Importance::Normal }
    }

    fn append(writer: &mut Writer, folder: &[&str], item: Item<'_>, attachments: &[pstsmith::UnicodePstAttachment<'_>]) -> Result<(), String> {
        writer.append_many_in_folder_with_attachments(folder, &[Batch { message: item, attachments }])
            .map_err(|e| format!("Falha ao gravar item PST: {e}"))
    }

    pub fn mail(writer: &mut Writer, folder: &[&str], m: &MailMessage, raw: Option<&[u8]>) -> Result<(), String> {
        let rows = role_rows(&m.to, &m.cc, &m.bcc);
        let cats = m.categories.iter().map(String::as_str).collect::<Vec<_>>();
        let properties = [Tagged { id: 0x1090, value: Value::Integer32(if m.is_flagged { 2 } else { 0 }) }];
        let time = pst_filetime(&m.received_at);
        let parsed = raw.and_then(|bytes| mail_parser::MessageParser::default().parse(bytes));
        let mut parts = Vec::new();
        if let Some(ref parsed) = parsed {
            for index in 0..parsed.attachment_count() {
                if let Some(part) = parsed.attachment(index as u32) {
                    use mail_parser::MimeHeaders;
                    parts.push(pstsmith::UnicodePstAttachment {
                        filename: part.attachment_name().unwrap_or("attachment"),
                        mime_type: "application/octet-stream",
                        content_id: part.content_id(),
                        data: part.contents(), stream: None, hidden: part.content_id().is_some(),
                        attached_message: None,
                    });
                }
            }
        }
        if m.has_attachments && parts.is_empty() {
            return Err("Uma mensagem possui anexos cuja fonte original está indisponível; exportação interrompida para evitar perda de dados.".into());
        }
        append(writer, folder, Item {
            message_class: "IPM.Note", subject: &m.subject,
            sender: Some(Sender { name: m.from.name.as_deref().unwrap_or(&m.from.email), email: &m.from.email, address_type: "SMTP" }),
            recipients: &rows, body: m.body_text.as_deref().unwrap_or(&m.preview), html_body: m.body_html.as_deref(),
            message_id: Some(&m.id), delivery_time: Some(time), creation_time: time, last_modification_time: time,
            unsent: false, properties: &properties, named_properties: &[], search_key: None,
            is_read: m.is_read, importance: importance(m.importance.as_deref()), client_submit_time: None,
            categories: &cats, transport_headers: None,
        }, &parts)
    }

    fn string<'a>(p: &'a Json, key: &str) -> &'a str { p.get(key).and_then(Json::as_str).unwrap_or("") }

    fn strings<'a>(p: &'a Json, key: &str) -> Vec<&'a str> {
        p.get(key).and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str)
            .filter(|s| !s.trim().is_empty()).collect()
    }

    fn time(p: &Json, key: &str) -> Result<Option<i64>, String> {
        let Some(v) = p.get(key).and_then(Json::as_str).filter(|s| !s.is_empty()) else { return Ok(None); };
        let d = chrono::DateTime::parse_from_rfc3339(v).map_err(|_| format!("Data PST inválida em {key}."))?;
        let ticks = (d.timestamp() + 11_644_473_600).checked_mul(10_000_000)
            .and_then(|s| s.checked_add(i64::from(d.timestamp_subsec_nanos() / 100)))
            .filter(|v| *v >= 0).ok_or_else(|| format!("Data PST fora do intervalo em {key}."))?;
        Ok(Some(ticks))
    }

    fn add_text<'a>(props: &mut Vec<Tagged<'a>>, id: u16, value: &'a str) {
        if !value.is_empty() { props.push(Tagged { id, value: Value::Unicode(value) }); }
    }

    fn add_date(props: &mut Vec<Named<'_>>, p: &Json, set: u32, lid: u32, key: &str) -> Result<(), String> {
        if let Some(value) = time(p, key)? { props.push(named(set, lid, Value::Time(value))); }
        Ok(())
    }

    pub fn workspace(writer: &mut Writer, doc: &WorkspaceDocument) -> Result<(), String> {
        let p = &doc.payload;
        let cats = strings(p, "categories");
        let mut props = Vec::new();
        let mut names = Vec::new();
        let modified = chrono::DateTime::parse_from_rfc3339(&doc.updated_at)
            .map_err(|_| "Versão de documento inválida para PST.".to_string())?;
        let stamp = pst_filetime(&modified.to_rfc3339());
        let mut recipients = Vec::new();
        let emails = strings(p, "emails");
        let phones = strings(p, "phones");
        let (class, folder, subject, body) = match doc.kind.as_str() {
            "calendar" => {
                if !matches!(string(p, "recurrence"), "" | "none") || !strings(p, "recurrenceExceptions").is_empty() {
                    return Err("O evento possui recorrência que ainda não pode ser gravada sem perda de dados.".into());
                }
                let start = time(p, "startAt")?.ok_or("Evento sem início.")?;
                let end = time(p, "endAt")?.ok_or("Evento sem término.")?;
                if end < start { return Err("Intervalo de calendário inválido.".into()); }
                names.extend([
                    named(APPOINTMENT, 0x820D, Value::Time(start)),
                    named(APPOINTMENT, 0x820E, Value::Time(end)),
                    named(APPOINTMENT, 0x8208, Value::Unicode(string(p, "location"))),
                    named(APPOINTMENT, 0x8215, Value::Boolean(p.get("allDay").and_then(Json::as_bool).unwrap_or(false))),
                    named(APPOINTMENT, 0x8223, Value::Boolean(false)),
                    named(APPOINTMENT, 0x8205, Value::Integer32(match string(p, "freeBusyStatus") { "free"=>0, "tentative"=>1, _=>2 })),
                    named(COMMON, 0x8516, Value::Time(start)), named(COMMON, 0x8517, Value::Time(end)),
                    named(COMMON, 0x8506, Value::Boolean(p.get("isPrivate").and_then(Json::as_bool).unwrap_or(false))),
                ]);
                add_date(&mut names, p, COMMON, 0x8502, "reminderAt")?;
                names.push(named(COMMON, 0x8503, Value::Boolean(time(p,"reminderAt")?.is_some())));
                for address in strings(p, "participants") {
                    recipients.push(Recipient { name: address, email: address, recipient_type: Role::To, properties: &[] });
                }
                ("IPM.Appointment", "Calendar", string(p,"title"), string(p,"description"))
            }
            "contact" => {
                for (id, key) in [(0x3A06,"firstName"),(0x3A11,"lastName"),(0x3A16,"company"),(0x3A17,"jobTitle"),(0x3A4F,"nickname")] {
                    add_text(&mut props,id,string(p,key));
                }
                let display = string(p, "displayName");
                names.push(named(CONTACT,0x8005,Value::Unicode(display)));
                let selected_emails = if emails.is_empty() { vec![string(p,"email")] } else { emails.clone() };
                if selected_emails.len() > 3 { return Err("Contato possui mais de três endereços de e-mail; não é possível exportá-los sem perda.".into()); }
                for (index,email) in selected_emails.into_iter().filter(|e| !e.is_empty()).enumerate() {
                    let base=0x8080 + index as u32 * 0x10;
                    names.extend([named(CONTACT,base,Value::Unicode(display)),
                        named(CONTACT,base+2,Value::Unicode("SMTP")), named(CONTACT,base+3,Value::Unicode(email))]);
                }
                let selected_phones=if phones.is_empty() { vec![string(p,"phone")] } else { phones.clone() };
                if selected_phones.len() > 5 { return Err("Contato possui telefones além dos campos de exportação.".into()); }
                for (id, phone) in [0x3A08,0x3A09,0x3A1C,0x3A1B,0x3A2F].into_iter().zip(selected_phones) { add_text(&mut props,id,phone); }
                ("IPM.Contact", "Contacts", display, string(p,"notes"))
            }
            "task" => {
                if !matches!(string(p,"recurrence"), ""|"none") {
                    return Err("A tarefa possui recorrência ainda não representável sem perda de dados.".into());
                }
                let completed=time(p,"completedAt")?;
                names.extend([named(TASK,0x8101,Value::Integer32(if completed.is_some(){2}else{0})),
                    named(TASK,0x811C,Value::Boolean(completed.is_some())),
                    named(TASK,0x8126,Value::Boolean(false))]);
                for (key,lid) in [("startsAt",0x8104),("dueAt",0x8105),("completedAt",0x810F)] {
                    add_date(&mut names,p,TASK,lid,key)?;
                }
                add_date(&mut names,p,COMMON,0x8502,"reminderAt")?;
                names.push(named(COMMON,0x8503,Value::Boolean(time(p,"reminderAt")?.is_some())));
                ("IPM.Task", "Tasks", string(p,"title"), string(p,"notes"))
            }
            _ => return Err(format!("Tipo de documento PST desconhecido: {}",doc.kind)),
        };
        let imported_folder = string(p, "pstFolder");
        let mut path = vec!["Seven Workspace", folder];
        let existing = imported_folder.split('/').filter(|s| !s.is_empty()).collect::<Vec<_>>();
        if existing.starts_with(&["Seven Workspace", folder]) { path.extend_from_slice(&existing[2..]); }
        else if !imported_folder.is_empty() && imported_folder != folder { path.extend(existing); }
        else if doc.kind == "task" && !string(p,"listName").is_empty() { path.push(string(p,"listName")); }
        let container = match doc.kind.as_str() { "calendar" => "IPF.Appointment", "contact" => "IPF.Contact", "task" => "IPF.Task", _ => unreachable!() };
        for depth in 2..=path.len() {
            writer.ensure_typed_folder_path(&path[..depth], container)
                .map_err(|error| format!("Falha ao criar pasta PST tipada: {error}"))?;
        }
        append(writer, &path, Item {
            message_class: class, subject, sender: None, recipients: &recipients, body, html_body: None,
            message_id: None, delivery_time: None, creation_time: stamp, last_modification_time: stamp, unsent: false,
            properties: &props, named_properties: &names, search_key: Some(doc.id.as_bytes()), is_read: true,
            importance: importance(p.get("priority").and_then(Json::as_str)), client_submit_time: None,
            categories: &cats, transport_headers: None,
        }, &[])
    }
}

pub fn export_pst(paths: &AppPaths, account_id: Option<&str>, destination: &str) -> Result<usize, String> {
    let mut messages = storage::list_cached_messages(paths, account_id)?;
    let mut documents = Vec::new();
    for kind in ["calendar", "contact", "task"] {
        documents.extend(crate::workspace::list(paths, kind)?.into_iter().filter(|doc| {
            account_id.is_none() || doc.payload.get("accountId").and_then(|v| v.as_str()) == account_id
        }));
    }
    if messages.is_empty() && documents.is_empty() {
        return Err("Não há mensagens nem itens de workspace para exportar.".to_string());
    }

    let destination = Path::new(destination);
    let parent = destination.parent().filter(|path| !path.as_os_str().is_empty()).unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|error| format!("Não foi possível preparar a pasta: {error}"))?;
    if fs::symlink_metadata(destination).is_ok() {
        return Err("O PST de destino já existe. Escolha outro nome para preservar o arquivo original.".to_string());
    }

    // Recover CC/BCC for messages cached before the recipient fields were introduced.
    for message in &mut messages {
        if !message.cc.is_empty() && !message.bcc.is_empty() { continue; }
        if let Ok(raw) = storage::read_raw_message(paths, &message.account_id, &message.id) {
            if message.source_format.as_deref() == Some("msg") {
                if let Ok(parsed) = Outlook::from_slice(&raw) {
                    if message.cc.is_empty() { message.cc = parsed.cc.iter().map(outlook_person).collect(); }
                    if message.bcc.is_empty() { message.bcc = parsed.bcc.iter().map(outlook_person).collect(); }
                }
            } else if let Some(parsed) = MessageParser::default().parse(&raw) {
                if message.cc.is_empty() { message.cc = recipients(parsed.cc()); }
                if message.bcc.is_empty() { message.bcc = recipients(parsed.bcc()); }
            }
        }
    }

    let separate_accounts = messages.iter().map(|message| message.account_id.as_str())
        .collect::<std::collections::BTreeSet<_>>().len() > 1;
    let mut folders = std::collections::BTreeMap::<Vec<&str>, Vec<&MailMessage>>::new();
    for message in &messages {
        folders.entry(pst_export_folder(message, separate_accounts)).or_default().push(message);
    }

    // Build beside the destination, then publish without replacing existing files.
    let temporary = parent.join(format!(".seven-mail-pst-{}", uuid::Uuid::new_v4()));
    let directory = fs::DirBuilder::new();
    #[cfg(unix)]
    let directory = {
        use std::os::unix::fs::DirBuilderExt;
        let mut directory = directory;
        directory.mode(0o700);
        directory
    };
    directory.create(&temporary).map_err(|error| format!("Não foi possível preparar a exportação: {error}"))?;
    let archive = temporary.join("archive.pst");
    let result = (|| -> Result<(), String> {
        let mut writer = pstsmith::UnicodePstWriter::create(&archive)
            .map_err(|error| format!("Falha ao criar PST: {error}"))?;
        for (folder, items) in folders {
            for message in items {
                let raw = storage::read_raw_message(paths, &message.account_id, &message.id).ok();
                native_pst_writer::mail(&mut writer, &folder, message, raw.as_deref())?;
            }
        }
        for document in &documents {
            native_pst_writer::workspace(&mut writer, document)?;
        }
        writer.close().map_err(|error| format!("Falha ao finalizar PST: {error}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&archive, fs::Permissions::from_mode(0o600))
                .map_err(|error| format!("Não foi possível proteger o arquivo PST: {error}"))?;
        }
        fs::hard_link(&archive, destination)
            .map_err(|error| format!("Não foi possível publicar o PST sem sobrescrever o destino (use uma unidade que suporte hard links): {error}"))?;
        Ok(())
    })();
    let _ = fs::remove_dir_all(&temporary);
    result?;
    Ok(messages.len() + documents.len())
}

#[cfg(test)]
mod attachment_export_safety_tests {
    use super::*;

    #[test]
    fn outlook_archive_header_recognizes_pst_ost_and_rejects_unknown_versions() {
        let mut header = [0u8; 14];
        header[..4].copy_from_slice(b"!BDN");
        header[8..10].copy_from_slice(b"SM");
        header[10..12].copy_from_slice(&23u16.to_le_bytes());
        assert_eq!(archive_header(&header).unwrap(), (ArchiveFormat::Pst, true));
        header[8..10].copy_from_slice(b"SO");
        header[10..12].copy_from_slice(&36u16.to_le_bytes());
        assert_eq!(archive_header(&header).unwrap(), (ArchiveFormat::Ost, true));
        header[10..12].copy_from_slice(&99u16.to_le_bytes());
        assert!(archive_header(&header).is_err());
        assert!(archive_header(b"!BDN").is_err());
        assert!(archive_header(b"not an archive").is_err());
    }

    #[test]
    fn reconstructed_archive_mime_preserves_body_and_attachment_bytes() {
        let source = vec![0u8, 1, 2, 255, 13, 10];
        let parts = [ArchiveAttachment { name: "Relatório.pdf".into(), content_id: None, bytes: source.clone() }];
        let raw = archive_mime("Mensagem de teste", "sender@example.test", &PstRecipients::default(),
            "2026-12-17T12:00:00Z", Some("Olá!"), Some("<p>Olá!</p>"), &parts);
        let parsed = MessageParser::default().parse(&raw).unwrap();
        assert_eq!(parsed.subject(), Some("Mensagem de teste"));
        assert!(parsed.body_text(0).unwrap().contains("Olá!"));
        assert!(parsed.body_html(0).unwrap().contains("<p>Olá!</p>"));
        let part = parsed.attachment(0).unwrap();
        assert_eq!(part.attachment_name(), Some("Relatório.pdf"));
        assert_eq!(part.contents(), source.as_slice());
    }

    #[test]
    fn writable_pst_fixture_can_be_opened_read_only_without_mutating_source() {
        let root = std::env::temp_dir().join(format!("seven-archive-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let path = root.join("fixture.pst");
        let fixture = UnicodePstMessage {
            subject: "Archive fixture", sender_name: "Sender", sender_email: "sender@example.test",
            recipients: &[], body: "Offline message", html_body: Some("<p>Offline message</p>"),
            message_id: "<seven-archive@example.test>", delivery_time: 133_750_080_000_000_000,
        };
        WritablePstFile::create_in_folder(&path, &["Inbox"], &fixture).unwrap();
        let before = fs::read(&path).unwrap();
        {
            let (archive, format) = OutlookArchive::open(&path).unwrap();
            assert_eq!(format, ArchiveFormat::Pst);
            let store = archive.store();
            let subtree = store.open_folder(&store.properties().ipm_sub_tree_entry_id().unwrap()).unwrap();
            assert!(subtree.hierarchy_table().is_some());
        }
        assert_eq!(fs::read(&path).unwrap(), before);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn attachment_names_are_portable_and_bounded() {
        for name in ["CON.txt", "NUL", "COM1.pdf", "LPT².txt", "CONIN$", "AUX .doc"] {
            assert!(safe_attachment_name(name, 0).starts_with('_'), "{name}");
        }
        assert_eq!(safe_attachment_name(" . ", 0), "anexo-1");
        assert_eq!(safe_attachment_name("report.pdf. ", 0), "report.pdf");
        assert_eq!(safe_attachment_name("../a\\b:stream", 0), "_a_b_stream");
        let long = safe_attachment_name(&format!("{}.pdf", "á".repeat(200)), 0);
        assert!(long.len() <= 160);
        assert!(long.ends_with(".pdf"));
    }

    #[test]
    fn cleanup_only_removes_expired_uuid_directories() {
        use std::time::{Duration, SystemTime};
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let expired = root.join(uuid::Uuid::new_v4().to_string());
        let unrelated = root.join("keep");
        let file = root.join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&expired).unwrap();
        fs::create_dir(&unrelated).unwrap();
        fs::write(&file, b"keep").unwrap();
        fs::write(expired.join("attachment.txt"), b"temporary").unwrap();
        let modified = fs::metadata(&expired).unwrap().modified().unwrap();
        cleanup_attachment_exports_at(&root, SystemTime::now()).unwrap();
        assert!(expired.is_dir());
        cleanup_attachment_exports_at(&root, modified + Duration::from_secs(3600)).unwrap();
        assert!(!expired.exists());
        assert!(unrelated.is_dir());
        assert!(file.is_file());
        fs::remove_dir_all(&root).unwrap();
        assert!(cleanup_attachment_exports_at(&root, SystemTime::now()).is_ok());
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn cleanup_rejects_redirected_export_directories() {
        use std::time::{Duration, SystemTime};
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let exports = root.join("exports");
        let external = root.join("external");
        fs::create_dir_all(&exports).unwrap();
        fs::create_dir(&external).unwrap();
        let sentinel = external.join("keep.txt");
        fs::write(&sentinel, b"preserve").unwrap();
        let redirected = exports.join(uuid::Uuid::new_v4().to_string());
        #[cfg(unix)]
        std::os::unix::fs::symlink(&external, &redirected).unwrap();
        #[cfg(windows)]
        {
            // A junction exercises reparse-point protection without requiring
            // the privileges needed to create Windows symbolic links.
            let status = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command",
                    "New-Item -ItemType Junction -Path $env:SEVEN_MAIL_TEST_LINK -Target $env:SEVEN_MAIL_TEST_TARGET -ErrorAction Stop | Out-Null"])
                .env("SEVEN_MAIL_TEST_LINK", &redirected)
                .env("SEVEN_MAIL_TEST_TARGET", &external)
                .status().unwrap();
            assert!(status.success(), "could not create test junction");
        }
        let expired = SystemTime::now() + Duration::from_secs(7200);
        assert!(cleanup_attachment_exports_at(&redirected, expired).is_err());
        cleanup_attachment_exports_at(&exports, expired).unwrap();
        assert!(fs::symlink_metadata(&redirected).is_ok());
        assert_eq!(fs::read(&sentinel).unwrap(), b"preserve");
        #[cfg(unix)]
        fs::remove_file(&redirected).unwrap();
        #[cfg(windows)]
        fs::remove_dir(&redirected).unwrap();
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn drag_exports_are_fresh_and_have_valid_preview_files() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let first = std::path::PathBuf::from(materialize_attachment_export(&root, 0, "sample.txt", b"attachment").unwrap());
        let second = std::path::PathBuf::from(materialize_attachment_export(&root, 0, "sample.txt", b"attachment").unwrap());
        assert_ne!(first, second);
        for path in [first, second] {
            assert_eq!(fs::read(&path).unwrap(), b"attachment");
            let icon = fs::read(path.parent().unwrap().join(".drag-preview.png")).unwrap();
            assert!(icon.starts_with(b"\x89PNG\r\n\x1a\n"));
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
            }
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn legacy_cache_cleanup_preserves_other_data() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let legacy = root.join("attachments");
        let queue = root.join("queue");
        fs::create_dir_all(legacy.join("account/message")).unwrap();
        fs::create_dir(&queue).unwrap();
        fs::write(legacy.join("account/message/old.txt"), b"old plaintext").unwrap();
        fs::write(queue.join("pending"), b"preserve").unwrap();
        purge_legacy_attachment_cache(&legacy).unwrap();
        assert_eq!(fs::read_dir(&legacy).unwrap().count(), 0);
        assert_eq!(fs::read(queue.join("pending")).unwrap(), b"preserve");
        purge_legacy_attachment_cache(&legacy).unwrap();
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn materialized_export_directory_is_private() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        create_private_export_directory(&root).unwrap();
        let file = root.join("attachment.txt");
        fs::write(&file, b"test").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&root).unwrap().permissions().mode() & 0o777, 0o700);
        }
        #[cfg(windows)]
        {
            let script = r#"
$ErrorActionPreference = 'Stop'
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$allowed = @($user, 'S-1-5-18')
$directoryAcl = [System.IO.Directory]::GetAccessControl($env:SEVEN_MAIL_TEST_PRIVATE)
$fileAcl = [System.IO.File]::GetAccessControl($env:SEVEN_MAIL_TEST_FILE)
if (-not $directoryAcl.AreAccessRulesProtected) { throw 'Directory inherits access rules' }
$fullControl = [System.Security.AccessControl.FileSystemRights]::FullControl
foreach ($acl in @($directoryAcl, $fileAcl)) {
    $rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
    $seen = @{}
    foreach ($rule in $rules) {
        $sid = $rule.IdentityReference.Value
        if ($sid -notin $allowed -or $rule.AccessControlType -ne 'Allow') { throw 'Unexpected access rule' }
        if (($rule.FileSystemRights -band $fullControl) -eq $fullControl) {
            $seen[$sid] = $true
        }
    }
    foreach ($sid in $allowed) {
        if (-not $seen.ContainsKey($sid)) { throw "Required full-control access missing: $sid" }
    }
}
"#;
            let powershell = std::path::PathBuf::from(std::env::var_os("SystemRoot").expect("Windows system root"))
                .join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe");
            let status = std::process::Command::new(powershell)
                .args(["-NoProfile", "-NonInteractive", "-Command", script])
                .env("SEVEN_MAIL_TEST_PRIVATE", &root)
                .env("SEVEN_MAIL_TEST_FILE", &file)
                .status().unwrap();
            assert!(status.success(), "private export ACL validation failed");
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn exporting_does_not_overwrite_original_or_previous_collision() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        fs::write(root.join("report.pdf"), b"original").unwrap();
        fs::write(root.join("report-1.pdf"), b"previous").unwrap();
        assert!(write_new_attachment(&root.join("report.pdf"), b"replacement").is_err());
        export_unique_attachment(&root, "report.pdf", b"new").unwrap();
        assert_eq!(fs::read(root.join("report.pdf")).unwrap(), b"original");
        assert_eq!(fs::read(root.join("report-1.pdf")).unwrap(), b"previous");
        assert_eq!(fs::read(root.join("report-2.pdf")).unwrap(), b"new");
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn dangling_symlink_is_not_followed_when_exporting() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let target = root.join("target");
        std::os::unix::fs::symlink(&target, root.join("link")).unwrap();
        assert!(write_new_attachment(&root.join("link"), b"data").is_err());
        assert!(!target.exists());
        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod pst_interop_tests {
    use super::*;

    #[test]
    fn pst_roundtrip_preserves_nested_folder_and_recipient_roles() {
        let root = std::env::temp_dir().join(format!("seven-pst-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let archive = root.join("fixture.pst");
        let to = vec![MailAddress { name: Some("Primary".into()), email: "to@example.test".into() }];
        let cc = vec![MailAddress { name: Some("Copy".into()), email: "cc@example.test".into() }];
        let bcc = vec![MailAddress { name: Some("Blind".into()), email: "bcc@example.test".into() }];
        let recipients = pst_export_recipients(&to, &cc, &bcc);
        let fixture = UnicodePstMessage {
            subject: "Nested fixture",
            sender_name: "Sender",
            sender_email: "sender@example.test",
            recipients: &recipients,
            body: "PST interoperability",
            html_body: Some("<p>PST interoperability</p>"),
            message_id: "<seven-pst-fixture@example.test>",
            delivery_time: 133_750_080_000_000_000,
        };
        {
            WritablePstFile::create_in_folder(&archive, &["Projects", "2026"], &fixture).unwrap();
        }
        {
            let store = outlook_pst::open_store(&archive).unwrap();
            let subtree = store.open_folder(&store.properties().ipm_sub_tree_entry_id().unwrap()).unwrap();
            fn child(parent: &dyn PstFolder, name: &str) -> Rc<dyn PstFolder> {
                for row in parent.hierarchy_table().unwrap().rows_matrix() {
                    let node = NodeId::from(u32::from(row.id()));
                    let store = parent.store();
                    let entry = store.properties().make_entry_id(node).unwrap();
                    let folder = store.open_folder(&entry).unwrap();
                    if folder.properties().display_name().unwrap().to_string() == name {
                        return folder;
                    }
                }
                panic!("Missing folder {name}");
            }
            let projects = child(subtree.as_ref(), "Projects");
            let year = child(projects.as_ref(), "2026");
            let row = year.contents_table().unwrap().rows_matrix().next().unwrap();
            let entry = store.properties().make_entry_id(NodeId::from(u32::from(row.id()))).unwrap();
            let imported = store.open_message(&entry, None).unwrap();
            let decoded = pst_recipients(imported.as_ref()).unwrap();
            assert_eq!(decoded.to.len(), 1);
            assert_eq!(decoded.cc.len(), 1);
            assert_eq!(decoded.bcc.len(), 1);
            assert_eq!(decoded.to[0].email, "to@example.test");
            assert_eq!(decoded.cc[0].email, "cc@example.test");
            assert_eq!(decoded.bcc[0].email, "bcc@example.test");
        }
        fs::remove_dir_all(root).unwrap();
    }


    #[test]
    fn native_pst_workspace_roundtrip_has_typed_folders_and_named_properties() {
        use crate::models::WorkspaceDocument;
        use serde_json::json;
        let root = std::env::temp_dir().join(format!("seven-native-pst-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let archive = root.join("workspace.pst");
        let stamp = "2026-11-27T14:00:00Z";
        let fixtures = [
            ("calendar", "Calendar", "IPF.Appointment", "IPM.Appointment",
             json!({"id":"appt","title":"Reunião","description":"Agenda","location":"Sala A",
                "startAt":stamp,"endAt":"2026-11-27T15:00:00Z","allDay":false,
                "participants":["person@example.test"],"categories":["Projetos"]})),
            ("contact", "Contacts", "IPF.Contact", "IPM.Contact",
             json!({"id":"contact","displayName":"Pessoa","firstName":"Pessoa","email":"person@example.test",
                "phone":"+55 48 99999-0000","company":"Seven","jobTitle":"Engenharia","categories":["Projetos"]})),
            ("task", "Tasks", "IPF.Task", "IPM.Task",
             json!({"id":"task","title":"Entrega","notes":"Revisar","dueAt":stamp,
                "completedAt":"2026-11-27T15:00:00Z","priority":"high","categories":["Projetos"]})),
        ];
        {
            let mut writer = pstsmith::UnicodePstWriter::create(&archive).unwrap();
            for (kind, _, _, _, payload) in &fixtures {
                native_pst_writer::workspace(&mut writer, &WorkspaceDocument {
                    id: payload["id"].as_str().unwrap().into(), kind: (*kind).into(),
                    updated_at: stamp.into(), payload: payload.clone(), deleted_at: None,
                }).unwrap();
            }
            // A mail folder must not be silently reclassified.
            writer.ensure_folder_path(&["Ordinary Mail"]).unwrap();
            assert!(writer.ensure_typed_folder_path(&["Ordinary Mail"], "IPF.Contact").is_err());
            writer.close().unwrap();
        }
        {
            let store = outlook_pst::open_store(&archive).unwrap();
            let named = PstNamedIds::read(store.as_ref()).unwrap();
            let subtree = store.open_folder(&store.properties().ipm_sub_tree_entry_id().unwrap()).unwrap();
            fn child(parent: &dyn PstFolder, name: &str) -> Rc<dyn PstFolder> {
                for row in parent.hierarchy_table().unwrap().rows_matrix() {
                    let store = parent.store();
                    let entry = store.properties().make_entry_id(NodeId::from(u32::from(row.id()))).unwrap();
                    let folder = store.open_folder(&entry).unwrap();
                    if folder.properties().display_name().unwrap().to_string() == name {
                        return folder;
                    }
                }
                panic!("Missing folder {name}");
            }
            let workspace = child(subtree.as_ref(), "Seven Workspace");
            let account: AccountProfile = serde_json::from_value(json!({
                "id":"fixture","displayName":"Fixture","email":"fixture@example.test",
                "provider":"custom","color":"#64748b","isDefault":true
            })).unwrap();
            for (kind, folder_name, container, class, _) in fixtures {
                let folder = child(workspace.as_ref(), folder_name);
                assert_eq!(pst_property_text(folder.properties().get(0x3613)).as_deref(), Some(container));
                let row = folder.contents_table().unwrap().rows_matrix().next().unwrap();
                let entry = store.properties().make_entry_id(NodeId::from(u32::from(row.id()))).unwrap();
                let message = store.open_message(&entry, None).unwrap();
                assert_eq!(pst_property_text(message.properties().get(0x001A)).as_deref(), Some(class));
                let cats = named.categories(message.as_ref());
                assert_eq!(cats, vec!["Projetos".to_string()]);
                let doc = pst_workspace_item(message.as_ref(), &named, &account, folder_name, &cats).unwrap().unwrap();
                assert_eq!(doc.kind, kind);
                match kind {
                    "calendar" => {
                        assert_eq!(doc.payload["location"], "Sala A");
                        assert_eq!(doc.payload["startAt"], "2026-11-27T14:00:00+00:00");
                        assert_eq!(doc.payload["participants"][0], "person@example.test");
                    }
                    "contact" => {
                        assert_eq!(doc.payload["email"], "person@example.test");
                        assert_eq!(doc.payload["company"], "Seven");
                    }
                    "task" => {
                        assert_eq!(doc.payload["priority"], "high");
                        assert_eq!(doc.payload["completedAt"], "2026-11-27T15:00:00+00:00");
                    }
                    _ => unreachable!(),
                }
            }
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn pst_nameid_stream_resolves_reserved_and_last_custom_guid() {
        fn record(name: u32, flags: u16, index: u16) -> Vec<u8> {
            [name.to_le_bytes().as_slice(), flags.to_le_bytes().as_slice(), index.to_le_bytes().as_slice()].concat()
        }
        let mut guids = vec![0; 6 * 16];
        guids.extend(pstsmith::guid_bytes(0x00062008, 0, 0, [0xc0,0,0,0,0,0,0,0x46]));
        let mut strings = 16u32.to_le_bytes().to_vec();
        for unit in "Keywords".encode_utf16() { strings.extend(unit.to_le_bytes()); }
        let entries = [record(0, (2 << 1) | 1, 0), record(0x8502, 9 << 1, 1)].concat();
        let ids = PstNamedIds::from_streams(&guids, &entries, &strings).unwrap();
        assert_eq!(ids.keywords, Some(0x8000));
        assert_eq!(ids.numeric.get(&(0x00062008, 0x8502)), Some(&0x8001));
        assert!(PstNamedIds::from_streams(&guids[..96], &entries, &strings).is_err());
        assert!(PstNamedIds::from_streams(&guids, &entries[..15], &strings).is_err());
        assert!(PstNamedIds::from_streams(&guids, &entries, &strings[..19]).is_err());
        let duplicate = [record(0, 5, 0), record(0x8502, 18, 0)].concat();
        assert!(PstNamedIds::from_streams(&guids, &duplicate, &strings).is_err());
    }

    #[test]
    fn pst_named_dates_reject_missing_and_unset_values() {
        assert!(pst_optional_date(None).is_none());
        assert!(pst_optional_date(Some(&PropertyValue::Time(0))).is_none());
        assert!(pst_optional_date(Some(&PropertyValue::Time(pst_filetime("4501-01-01T00:00:00Z")))).is_none());
        let encoded = pst_filetime("2026-11-27T14:00:00Z");
        assert_eq!(pst_optional_date(Some(&PropertyValue::Time(encoded))).as_deref(), Some("2026-11-27T14:00:00+00:00"));
    }

    #[test]
    fn pst_flags_use_mapi_integer_values_only() {
        assert_eq!(pst_integer(Some(&PropertyValue::Integer32(2))), Some(2));
        assert_eq!(pst_integer(None), None);
        assert_eq!(pst_integer(Some(&PropertyValue::Boolean(true))), None);
    }
}


#[cfg(test)]
mod mime_attachment_regression {
    use super::*;

    #[test]
    fn separates_signature_cid_from_explicit_and_unreferenced_attachments() {
        let raw = concat!(
            "From: sender@example.test\r\nTo: reader@example.test\r\nSubject: MIME fixture\r\n",
            "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=outer\r\n\r\n",
            "--outer\r\nContent-Type: multipart/related; boundary=inner\r\n\r\n",
            "--inner\r\nContent-Type: text/html; charset=utf-8\r\n\r\n",
            "<p>Mensagem</p><img src=\"cid:logo@example.test\"><img src=\"cid:file@example.test\">\r\n",
            "--inner\r\nContent-Type: image/png; name=logo.png\r\nContent-Disposition: inline\r\n",
            "Content-ID: <logo@example.test>\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n",
            "--inner--\r\n",
            "--outer\r\nContent-Type: application/pdf; name=report.pdf\r\nContent-Disposition: attachment; filename=report.pdf\r\n",
            "Content-ID: <file@example.test>\r\n\r\n%PDF-1.4\r\n",
            "--outer\r\nContent-Type: image/jpeg; name=photo.jpg\r\nContent-Disposition: attachment; filename=photo.jpg\r\n",
            "Content-ID: <photo@example.test>\r\n\r\nphoto\r\n--outer--\r\n"
        );
        let parsed=MessageParser::default().parse(raw.as_bytes()).unwrap();
        let names=visible_attachment_names(&parsed);
        assert!(!names.iter().any(|name|name=="logo.png"));
        assert!(names.iter().any(|name|name=="report.pdf"));
        assert!(names.iter().any(|name|name=="photo.jpg"));
        let html=body_html_with_inline_images(&parsed).unwrap();
        assert!(html.contains("data:image/png;base64,iVBORw0KGgo="));
        assert!(html.contains("cid:file@example.test"));
    }

    #[test]
    fn body_only_and_inline_signature_only_are_not_files() {
        let raw=b"From: sender@example.test\r\nSubject: Normal\r\nContent-Type: text/plain\r\n\r\ntexto";
        let parsed=MessageParser::default().parse(raw).unwrap();
        assert!(visible_attachment_names(&parsed).is_empty());
        let raw=concat!("From: sender@example.test\r\nMIME-Version: 1.0\r\n",
            "Content-Type: multipart/related; boundary=b\r\n\r\n",
            "--b\r\nContent-Type: text/html\r\n\r\n<img src='cid:logo'>\r\n",
            "--b\r\nContent-Type: image/png\r\nContent-ID: <logo>\r\n",
            "Content-Disposition: inline; filename=logo.png\r\n",
            "Content-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n--b--\r\n");
        let parsed=MessageParser::default().parse(raw.as_bytes()).unwrap();
        assert!(visible_attachment_names(&parsed).is_empty());
        assert!(body_html_with_inline_images(&parsed).unwrap().contains("data:image/png;base64,"));
    }
}
