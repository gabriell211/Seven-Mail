use serde::Deserialize;
use crate::app_lock;

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
pub struct MailToast {
    sender: String,
    subject: String,
    preview: String,
    account_id: Option<String>,
    message_id: Option<String>,
    avatar_data_url: Option<String>,
}

fn clean(value: &str, max: usize) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control() && !matches!(*c, '\u{fffe}' | '\u{ffff}')).take(max).collect()
}

#[cfg(any(target_os="windows",test))]
fn xml(value: &str) -> String {
    value.replace('&',"&amp;").replace('<',"&lt;").replace('>',"&gt;").replace('"',"&quot;").replace('\'',"&apos;")
}

#[cfg(any(target_os="windows",test))]
fn encode(value: &str) -> String {
    use std::fmt::Write;
    let mut encoded=String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte,b'-'|b'_'|b'.'|b'~') {encoded.push(char::from(byte));}
        else {let _=write!(encoded,"%{byte:02X}");}
    }
    encoded
}

#[cfg(any(target_os="windows",test))]
fn activation_uri(payload: &MailToast) -> String {
    match (&payload.account_id,&payload.message_id) {
        (Some(account),Some(message)) if !account.is_empty() && !message.is_empty() && account.len()<=180 && message.len()<=180 =>
            format!("seven-mail://notification/open?account={}&message={}",encode(account),encode(message)),
        _ => "seven-mail://notification/inbox".into(),
    }
}

#[cfg(any(target_os="windows",test))]
fn toast_xml(payload: &MailToast, avatar: &str) -> String {
    let sender=xml(&clean(&payload.sender,160));
    let subject=xml(&clean(&payload.subject,180));
    let preview=xml(&clean(&payload.preview,320));
    let launch=xml(&activation_uri(payload));
    let avatar=xml(avatar);
    format!(r#"<toast activationType="protocol" launch="{launch}"><visual><binding template="ToastGeneric"><image placement="appLogoOverride" hint-crop="circle" src="{avatar}"/><text>{sender}</text><text>{subject}</text><text>{preview}</text></binding></visual><actions><action content="Ignorar" activationType="system" arguments="dismiss"/></actions></toast>"#)
}

#[cfg(target_os="windows")]
fn avatar_path(app: &tauri::AppHandle, data: Option<&str>) -> Result<String,String> {
    use tauri::Manager;
    use base64::{Engine as _,engine::general_purpose::STANDARD};
    use sha2::{Digest,Sha256};
    use std::{fs,path::PathBuf};
    const DEFAULT:&str="iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAACDklEQVR4nO2bUW7CMBAF06qX5IJwzX6sVKEiGNvZfXaSN7+QZHfyYqPYfN3v982853t2AatjQYAFARYEWBBgQYAFARYEWBBgQYAFAT+zC9i2bbvdbu8+ejweykpemSzog5rnL0zUNE0Qqnn98hRNEwR1qXk9UKxJPUgP20k8QxdSQVm9KR3pBOV2JXMkElTRj8aRfygCCkF1t1oQIicIKBdUfZOrz+8EAbWCNBNN6VWcIMCCAAsCLAiwIMCCAAsCLAioFaR5PVp6FScIKBdUHaLq8ztBgEJQ3U0WjHFOECASVHGrNVOkLkG5/cjWV6WPWFZXytVn9Ri0vzfx2vyEzQvR4cB70qvs7gi6NF1xf1CAmq6+wyyYbuED/qEIrL5HMbjWGDQwfz0fctppPn17mcaUQlDR0rBmT2etIMHafLWmKkHivah1mkqmebGd0usmJ2iWmn8FJEYpM0HT7fyRWEmaoHXsBFn15AhazU6QUlWCoDXtBPtr2ytoZTvBzgp3CVrfTrCnznFBR7ETDFc7KOhYdoKxmv3CDBgRdMT4BAOVO0FAt6Djxiforb9P0NHtBF1d+BEDLAjoEHSO5yto78UJAiwIaBV0pucraOzICQIsCLAgoEnQ+QagoKUvJwiwIMCCAAsCLAiwIMCCAAsCLAiwIKBJ0Mp/FdhDS19OEGBBgAUBrYLONww1duQEAb+dUI8l+ya9HAAAAABJRU5ErkJggg==";
    let custom=data.filter(|value|value.len()<=350_000).and_then(|value|{
        let (prefix,encoded)=value.split_once(',')?;
        let bytes=STANDARD.decode(encoded).ok()?;
        let extension=match prefix{
            "data:image/png;base64" if bytes.starts_with(b"\x89PNG\r\n\x1a\n")=>"png",
            "data:image/jpeg;base64" if bytes.starts_with(&[0xff,0xd8,0xff])=>"jpg",
            _=>return None,
        };
        Some((bytes,extension))
    });
    let (bytes,extension)=match custom {Some(value)=>value,None=>(STANDARD.decode(DEFAULT).map_err(|e|e.to_string())?,"png")};
    let directory=app.path().app_cache_dir().map_err(|e|e.to_string())?.join("notification-avatars");
    fs::create_dir_all(&directory).map_err(|e|e.to_string())?;
    let path=directory.join(format!("{:x}.{extension}",Sha256::digest(&bytes)));
    if !path.exists(){fs::write(&path,bytes).map_err(|e|e.to_string())?;}
    // Only local generated assets. Limit stale cached contact images.
    let mut entries:Vec<(std::time::SystemTime,PathBuf)>=fs::read_dir(&directory).into_iter().flatten().flatten().filter_map(|entry|{
        let meta=entry.metadata().ok()?;
        if !meta.is_file()||entry.path()==path{return None;}
        Some((meta.modified().ok()?,entry.path()))
    }).collect();
    entries.sort_by_key(|item|item.0);
    let excess=entries.len().saturating_sub(127);
    for (_,old) in entries.into_iter().take(excess){let _=fs::remove_file(old);}
    let raw=path.to_string_lossy().replace('\\',"/");
    let mut uri=String::from("file:///");
    for (index,part) in raw.split('/').enumerate(){
        if index>0{uri.push('/');}
        if index==0 && part.ends_with(':'){uri.push_str(part);}
        else{uri.push_str(&encode(part));}
    }
    Ok(uri)
}

#[tauri::command]
pub fn show_mail_notification(app:tauri::AppHandle,payload:MailToast)->Result<(),String>{
    app_lock::require_unlocked()?;
    if clean(&payload.sender,160).is_empty(){return Err("Remetente inválido.".into());}
    #[cfg(target_os="windows")]
    {
        use windows::{core::HSTRING,Data::Xml::Dom::XmlDocument,UI::Notifications::{ToastNotification,ToastNotificationManager}};
        let avatar=avatar_path(&app,payload.avatar_data_url.as_deref())?;
        let doc=XmlDocument::new().map_err(|e|e.to_string())?;
        doc.LoadXml(&HSTRING::from(toast_xml(&payload,&avatar))).map_err(|e|e.to_string())?;
        let toast=ToastNotification::CreateToastNotification(&doc).map_err(|e|e.to_string())?;
        let notifier=ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app.config().identifier.as_str())).map_err(|e|e.to_string())?;
        notifier.Show(&toast).map_err(|e|e.to_string())
    }
    #[cfg(not(target_os="windows"))]
    {
        // The other desktop platforms use their own notification renderer.
        let _=(&payload.account_id,&payload.message_id,&payload.avatar_data_url);
        let body=format!("{}\n{}",clean(&payload.subject,180),clean(&payload.preview,320));
        crate::show_native_notification(app,payload.sender,body)
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn toast_contains_three_lines_circle_and_system_dismiss(){
        let payload=MailToast{sender:"Rafael & <teste>".into(),subject:"A & B".into(),preview:"Texto\nnovo".into(),account_id:Some("a&b".into()),message_id:Some("x?y".into()),avatar_data_url:None};
        let content=toast_xml(&payload,"file:///C:/avatar.png");
        assert!(content.contains("Rafael &amp; &lt;teste&gt;"));
        assert!(content.contains("<text>A &amp; B</text><text>Texto novo</text>"));
        assert!(content.contains("hint-crop=\"circle\""));
        assert!(content.contains("account=a%26b&amp;message=x%3Fy"));
        assert!(content.contains("activationType=\"system\" arguments=\"dismiss\""));
        assert_eq!(activation_uri(&payload),"seven-mail://notification/open?account=a%26b&message=x%3Fy");
    }
    #[test]
    fn group_toast_opens_inbox(){
        let payload=MailToast{sender:"Seven Mail".into(),subject:"300 novas mensagens".into(),preview:"".into(),account_id:None,message_id:None,avatar_data_url:None};
        assert_eq!(activation_uri(&payload),"seven-mail://notification/inbox");
    }
}
