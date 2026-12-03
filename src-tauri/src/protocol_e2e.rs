use crate::{
    imap_sync,
    models::{AccountProfile, QueueOperation},
    pop3_sync,
    providers,
    storage::{self, AppPaths},
};

fn enabled() -> bool {
    std::env::var("SEVEN_MAIL_PROTOCOL_E2E").ok().as_deref() == Some("1")
}

fn test_account(id: &str, incoming_protocol: &str) -> AccountProfile {
    serde_json::from_value(serde_json::json!({
        "id": id,
        "displayName": "Seven Mail CI",
        "email": "seven@test.local",
        "provider": "imap",
        "color": "#6d5dfc",
        "isDefault": true,
        "username": "seven",
        "incomingProtocol": incoming_protocol,
        "imapHost": "127.0.0.1",
        "imapPort": 3993,
        "imapSecurityMode": "tls",
        "pop3Host": "127.0.0.1",
        "pop3Port": 3995,
        "pop3SecurityMode": "tls",
        "smtpHost": "127.0.0.1",
        "smtpPort": 3025,
        "smtpSecurityMode": "plain",
        "securityMode": "tls",
        "connectionTimeoutSeconds": 10
    }))
    .expect("CI account must deserialize")
}

#[test]
fn smtp_imap_pop3_roundtrip() {
    if !enabled() {
        eprintln!("Seven Mail protocol E2E skipped (set SEVEN_MAIL_PROTOCOL_E2E=1 to enable).");
        return;
    }

    let imap_account = test_account("ci-protocol-imap", "imap");
    let pop3_account = test_account("ci-protocol-pop3", "pop3");
    let mut plain_account = test_account("ci-protocol-imap-plain", "imap");
    plain_account.imap_port = Some(3143);
    plain_account.imap_security_mode = Some("plain".into());
    assert!(imap_sync::test(&plain_account).expect("Plain IMAP login failed"));
    let mut oauth_plain = plain_account.clone();
    oauth_plain.oauth_enabled = true;
    assert!(imap_sync::test(&oauth_plain).expect_err("OAuth must reject plaintext").contains("OAuth exige TLS"));

    assert!(
        providers::test_smtp(&imap_account).expect("SMTP connection test failed"),
        "SMTP did not confirm the connection"
    );
    assert!(
        imap_sync::test(&imap_account).expect("IMAPS connection test failed"),
        "IMAP SELECT did not confirm the connection"
    );
    assert!(
        pop3_sync::test(&pop3_account).expect("POP3S connection test failed"),
        "POP3 STAT did not confirm the connection"
    );

    let marker = uuid::Uuid::new_v4().to_string();
    let subject = format!("Seven Mail protocol E2E {marker}");
    let operation = QueueOperation {
        id: uuid::Uuid::new_v4().to_string(),
        kind: "send".to_string(),
        account_id: imap_account.id.clone(),
        created_at: chrono::Utc::now().to_rfc3339(),
        attempts: 0,
        payload: serde_json::json!({
            "fromAddress": imap_account.email,
            "to": "seven@test.local",
            "cc": "",
            "bcc": "",
            "subject": subject,
            "bodyText": format!("Seven Mail SMTP -> IMAP + POP3 round-trip marker: {marker}"),
            "bodyHtml": "",
            "attachments": [],
            "priority": "normal",
            "requestReadReceipt": false,
            "requestDeliveryReceipt": false
        }),
    };

    let paths = AppPaths::resolve().expect("Seven Mail app paths must resolve in CI");
    storage::clear_cache(&paths).expect("CI cache must be clean");

    // GreenMail does not auto-create/save Sent for a generic SMTP client.
    // Create it so Seven Mail's IMAP APPEND fallback is exercised.
    imap_sync::create_folder(&imap_account, "Sent").expect("create generic Sent folder");
    let raw = providers::send_queued_raw(&imap_account, &operation).expect("Seven Mail SMTP send failed");
    let sent_folder = imap_sync::ensure_sent_copy(&paths, &imap_account, &operation.id, &raw, 25)
        .expect("Seven Mail must reconcile a Sent copy")
        .expect("IMAP account must expose a Sent folder");
    assert_eq!(sent_folder.role, "sent");

    let sent_messages = storage::list_cached_messages(&paths, Some(&imap_account.id))
        .expect("Sent cache must be readable");
    assert!(
        sent_messages.iter().any(|message| message.folder == "Enviados" && message.subject == subject),
        "Seven Mail did not cache the generic IMAP Sent copy"
    );

    let mut imap_ok = false;
    let mut imap_error = None;
    for _ in 0..20 {
        match imap_sync::sync_latest(&paths, &imap_account, 25) {
            Ok(_) => {
                let messages = storage::list_cached_messages(&paths, Some(&imap_account.id))
                    .expect("IMAP cache must be readable");
                if messages.iter().any(|message| {
                    message.subject == subject
                        && message.body_text.as_deref().is_some_and(|body| body.contains(&marker))
                }) {
                    imap_ok = true;
                    break;
                }
            }
            Err(error) => imap_error = Some(error),
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    assert!(
        imap_ok,
        "SMTP accepted the message, but Seven Mail could not observe it through IMAP. Last error: {}",
        imap_error.unwrap_or_else(|| "none".to_string())
    );

    assert!(imap_sync::test_find_subject(&plain_account, "INBOX", &subject)
        .expect("Plain IMAP search must succeed"));
    imap_sync::sync_latest(&paths, &plain_account, 25).expect("Plain IMAP sync must succeed");
    assert!(storage::list_cached_messages(&paths, Some(&plain_account.id))
        .expect("Plain IMAP cache must be readable").iter().any(|message| message.subject == subject));

    let mut pop3_ok = false;
    let mut pop3_error = None;
    for _ in 0..20 {
        match pop3_sync::sync_latest(&paths, &pop3_account, 25) {
            Ok(_) => {
                let messages = storage::list_cached_messages(&paths, Some(&pop3_account.id))
                    .expect("POP3 cache must be readable");
                if messages.iter().any(|message| {
                    message.subject == subject
                        && message.body_text.as_deref().is_some_and(|body| body.contains(&marker))
                }) {
                    pop3_ok = true;
                    break;
                }
            }
            Err(error) => pop3_error = Some(error),
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    assert!(
        pop3_ok,
        "SMTP accepted the message, but Seven Mail could not observe it through POP3. Last error: {}",
        pop3_error.unwrap_or_else(|| "none".to_string())
    );

    // Repeated UIDL sync must not duplicate downloads. A separate local
    // cache must still retrieve the original message from the server.
    let before = storage::list_cached_messages(&paths, Some(&pop3_account.id))
        .expect("read POP3 cache");
    let original = before.iter().find(|message| message.subject == subject)
        .expect("POP3 message exists");
    let uid = original.remote_id.as_deref().expect("POP3 UIDL must be stored");
    assert!(!uid.is_empty());
    let raw_before = storage::read_raw_message(&paths, &pop3_account.id, &original.id)
        .expect("original POP3 source is available");
    for _ in 0..3 {
        assert_eq!(pop3_sync::sync_latest(&paths, &pop3_account, 25)
            .expect("repeated POP3 sync"), 0);
        let after = storage::list_cached_messages(&paths, Some(&pop3_account.id))
            .expect("read repeated POP3 cache");
        assert_eq!(after.len(), before.len());
        assert_eq!(after.iter().filter(|message| message.remote_id.as_deref() == Some(uid)).count(), 1);
        assert_eq!(storage::read_raw_message(&paths, &pop3_account.id, &original.id)
            .expect("POP3 source remains readable"), raw_before);
    }
    let second_account = test_account("ci-protocol-pop3-fresh", "pop3");
    assert!(pop3_sync::sync_latest(&paths, &second_account, 25)
        .expect("fresh POP3 synchronization") > 0);
    let fresh = storage::list_cached_messages(&paths, Some(&second_account.id))
        .expect("fresh POP3 cache");
    let same = fresh.iter().find(|message| message.remote_id.as_deref() == Some(uid))
        .expect("message remains on server");
    assert_eq!(same.subject, subject);
    assert_eq!(storage::read_raw_message(&paths, &second_account.id, &same.id)
        .expect("fresh source"), raw_before);

    // This is the isolated GreenMail fixture, not an external account.
    let original_id = original.id.clone();
    storage::apply_message_action(&paths, &pop3_account.id, &original_id, "archive").unwrap();
    storage::apply_message_action(&paths, &pop3_account.id, &original_id, "spam").unwrap();
    storage::apply_message_action(&paths, &pop3_account.id, &original_id, "delete").unwrap();
    assert_eq!(storage::apply_message_action(&paths, &pop3_account.id, &original_id, "restore").unwrap().folder, "Arquivados");
    storage::apply_message_action(&paths, &pop3_account.id, &original_id, "delete")
        .expect("move POP3 message to local Trash");
    let deleted = storage::load_message_for_permanent_delete(&paths, &pop3_account.id, &original_id)
        .expect("message is in local Trash");
    storage::tombstone_message(&paths, &pop3_account.id, &original_id).expect("persist local deletion");
    assert!(storage::message_is_tombstoned(&paths, &pop3_account.id, &original_id).unwrap());
    storage::cache_message(&paths, &deleted).expect("ignore stale cloud copy");
    storage::cache_raw_message(&paths, &pop3_account.id, &original_id, &raw_before).expect("ignore stale raw copy");
    assert!(storage::read_raw_message(&paths, &pop3_account.id, &original_id).is_err());
    pop3_sync::sync_latest(&paths, &pop3_account, 25).expect("POP3 resync after local deletion");
    assert!(!storage::list_cached_messages(&paths, Some(&pop3_account.id)).unwrap().iter().any(|m|m.id==original_id));
    assert!(imap_sync::test_find_subject(&imap_account, "INBOX", &subject).unwrap(),
        "POP3 local deletion must not delete the original server message");

    let inbox_message = storage::list_cached_messages(&paths, Some(&imap_account.id)).unwrap()
        .into_iter().find(|m|m.subject==subject && m.remote_folder.as_deref()==Some("INBOX"))
        .expect("IMAP inbox identity");
    assert!(storage::load_message_for_permanent_delete(&paths, &imap_account.id, &inbox_message.id).is_err());
    assert!(imap_sync::permanently_delete(&paths, &imap_account, &inbox_message).is_err(),
        "permanent delete must reject an Inbox UID even if called directly");
    assert!(imap_sync::test_find_subject(&imap_account, "INBOX", &subject).unwrap());

    assert!(imap_sync::prepare_folder_deletion(&imap_account, "INBOX").is_err());
    imap_sync::create_folder(&imap_account, "Trash").expect("create isolated Trash");
    let first = format!("From: seven@test.local\r\nTo: seven@test.local\r\nSubject: Trash before confirmation {marker}\r\n\r\nold");
    let second = format!("From: seven@test.local\r\nTo: seven@test.local\r\nSubject: Trash after confirmation {marker}\r\n\r\nnew");
    imap_sync::append_raw_message(&imap_account, "Trash", first.as_bytes()).unwrap();
    assert!(imap_sync::test_find_subject(&imap_account, "Trash", &format!("Trash before confirmation {marker}")).unwrap(), "fixture must contain a valid MIME subject before deletion");
    match imap_sync::prepare_folder_deletion(&imap_account, "Trash") {
        Ok(mut plan) => {
            assert_eq!(plan.uids.len(), 1);
            imap_sync::append_raw_message(&imap_account, "Trash", second.as_bytes()).unwrap();
            assert!(imap_sync::test_find_subject(&imap_account, "Trash", &format!("Trash after confirmation {marker}")).unwrap(), "new arrival must exist before deletion");
            let original_generation = plan.uid_validity;
            plan.uid_validity = if original_generation == 1 { 2 } else { 1 };
            assert!(imap_sync::execute_folder_deletion(&paths, &imap_account, &plan).is_err());
            plan.uid_validity = original_generation;
            assert_eq!(imap_sync::execute_folder_deletion(&paths, &imap_account, &plan).unwrap(), 1);
            assert!(!imap_sync::test_find_subject(&imap_account, "Trash", &format!("Trash before confirmation {marker}")).unwrap());
            assert!(imap_sync::test_find_subject(&imap_account, "Trash", &format!("Trash after confirmation {marker}")).unwrap());
            let deleted_id = imap_sync::remote_message_id(&imap_account.id, "Trash", plan.uid_validity, plan.uids[0]);
            assert!(storage::message_is_tombstoned(&paths, &imap_account.id, &deleted_id).unwrap());
        }
        Err(reason) => {
            // A server without UIDPLUS is deliberately unsupported, rather than
            // risking a global EXPUNGE. The message must remain untouched.
            assert!(reason.contains("não oferece exclusão segura por UID"), "{reason}");
            assert!(imap_sync::test_find_subject(&imap_account, "Trash", &format!("Trash before confirmation {marker}")).unwrap());
        }
    }
    assert!(imap_sync::test_find_subject(&imap_account, "INBOX", &subject).unwrap());
}


#[test]
fn external_smtp_smoke() {
    if std::env::var("SEVEN_MAIL_EXTERNAL_SMOKE").ok().as_deref() != Some("1") {
        eprintln!("Seven Mail external SMTP smoke skipped.");
        return;
    }

    let required = |name: &str| {
        std::env::var(name).unwrap_or_else(|_| panic!("missing required environment variable {name}"))
    };

    let email = required("SEVEN_MAIL_EXTERNAL_EMAIL");
    let username = std::env::var("SEVEN_MAIL_EXTERNAL_USERNAME").unwrap_or_else(|_| email.clone());
    let smtp_host = required("SEVEN_MAIL_EXTERNAL_SMTP_HOST");
    let smtp_port = required("SEVEN_MAIL_EXTERNAL_SMTP_PORT")
        .parse::<u16>()
        .expect("SEVEN_MAIL_EXTERNAL_SMTP_PORT must be a valid port");
    let smtp_security = std::env::var("SEVEN_MAIL_EXTERNAL_SMTP_SECURITY")
        .unwrap_or_else(|_| "starttls".to_string());
    let recipient = std::env::var("SEVEN_MAIL_EXTERNAL_RECIPIENT")
        .unwrap_or_else(|_| "roval90075@hiredify.com".to_string());

    let account: AccountProfile = serde_json::from_value(serde_json::json!({
        "id": "ci-external-smtp",
        "displayName": "Seven Mail External CI",
        "email": email,
        "provider": "imap",
        "color": "#6d5dfc",
        "isDefault": true,
        "username": username,
        "incomingProtocol": "imap",
        "smtpHost": smtp_host,
        "smtpPort": smtp_port,
        "smtpSecurityMode": smtp_security,
        "securityMode": smtp_security,
        "connectionTimeoutSeconds": 20
    }))
    .expect("external SMTP account must deserialize");

    assert!(
        providers::test_smtp(&account).expect("external SMTP connection/authentication failed"),
        "external SMTP connection did not pass"
    );

    let marker = uuid::Uuid::new_v4().to_string();
    let operation = QueueOperation {
        id: uuid::Uuid::new_v4().to_string(),
        kind: "send".to_string(),
        account_id: account.id.clone(),
        created_at: chrono::Utc::now().to_rfc3339(),
        attempts: 0,
        payload: serde_json::json!({
            "fromAddress": account.email,
            "to": recipient,
            "cc": "",
            "bcc": "",
            "subject": format!("Seven Mail external smoke {marker}"),
            "bodyText": format!("Mensagem enviada pelo backend real do Seven Mail no CI. Marker: {marker}"),
            "bodyHtml": "",
            "attachments": [],
            "priority": "normal",
            "requestReadReceipt": false,
            "requestDeliveryReceipt": false
        }),
    };

    providers::send_queued(&account, &operation)
        .expect("external SMTP server did not accept the Seven Mail message");

    println!("Seven Mail external SMTP accepted recipient={recipient} marker={marker}");
}



#[test]
fn external_outbox_sent_smoke() {
    if std::env::var("SEVEN_MAIL_EXTERNAL_SMOKE").ok().as_deref() != Some("1") {
        eprintln!("Seven Mail external outbox/Sent smoke skipped.");
        return;
    }

    let required = |name: &str| {
        std::env::var(name).unwrap_or_else(|_| panic!("missing required environment variable {name}"))
    };

    let email = required("SEVEN_MAIL_EXTERNAL_EMAIL");
    let username = std::env::var("SEVEN_MAIL_EXTERNAL_USERNAME").unwrap_or_else(|_| email.clone());
    let smtp_host = required("SEVEN_MAIL_EXTERNAL_SMTP_HOST");
    let smtp_port = required("SEVEN_MAIL_EXTERNAL_SMTP_PORT")
        .parse::<u16>()
        .expect("SEVEN_MAIL_EXTERNAL_SMTP_PORT must be a valid port");
    let smtp_security = std::env::var("SEVEN_MAIL_EXTERNAL_SMTP_SECURITY")
        .unwrap_or_else(|_| "tls".to_string());
    let recipient = std::env::var("SEVEN_MAIL_EXTERNAL_RECIPIENT")
        .unwrap_or_else(|_| "roval90075@hiredify.com".to_string());

    let account_id = format!("ci-external-sent-{}", uuid::Uuid::new_v4());
    let account: AccountProfile = serde_json::from_value(serde_json::json!({
        "id": account_id,
        "displayName": "Seven Mail External Sent",
        "email": email,
        "provider": "gmail",
        "color": "#6d5dfc",
        "isDefault": false,
        "username": username,
        "incomingProtocol": "imap",
        "imapHost": "imap.gmail.com",
        "imapPort": 993,
        "imapSecurityMode": "tls",
        "smtpHost": smtp_host,
        "smtpPort": smtp_port,
        "smtpSecurityMode": smtp_security,
        "securityMode": smtp_security,
        "connectionTimeoutSeconds": 20
    }))
    .expect("external Gmail account must deserialize");

    let paths = AppPaths::resolve().expect("Seven Mail app paths must resolve in external CI");
    storage::save_account(&paths, account.clone()).expect("save external test account");

    let marker = uuid::Uuid::new_v4().to_string();
    let subject = format!("Seven Mail live Sent smoke {marker}");
    let operation = QueueOperation {
        id: uuid::Uuid::new_v4().to_string(),
        kind: "send".to_string(),
        account_id: account.id.clone(),
        created_at: chrono::Utc::now().to_rfc3339(),
        attempts: 0,
        payload: serde_json::json!({
            "fromAddress": account.email,
            "to": recipient,
            "cc": "",
            "bcc": "",
            "subject": subject,
            "bodyText": format!("Seven Mail queue -> SMTP -> Gmail Sent marker: {marker}"),
            "bodyHtml": "",
            "attachments": [],
            "priority": "normal",
            "requestReadReceipt": false,
            "requestDeliveryReceipt": false,
            "sendAt": chrono::Utc::now().to_rfc3339()
        }),
    };
    storage::queue_operation(&paths, &operation).expect("queue external Sent smoke");

    let result = crate::flush_outbox_blocking().expect("Seven Mail outbox flush must succeed");
    assert!(result.sent >= 1, "outbox did not report a sent message");
    assert!(
        result.sent_account_ids.iter().any(|value| value == &account.id),
        "outbox result did not include the sending account"
    );
    assert!(
        result.sent_copy_warnings.is_empty(),
        "Gmail accepted SMTP but Sent reconciliation warned: {:?}",
        result.sent_copy_warnings
    );

    let messages = storage::list_cached_messages(&paths, Some(&account.id))
        .expect("read external Sent cache");
    assert!(
        messages.iter().any(|message| message.folder == "Enviados" && message.subject == subject),
        "Gmail Sent copy was not synchronized into Seven Mail"
    );

    let _ = storage::delete_account(&paths, &account.id);
    println!("Seven Mail Gmail outbox/Sent confirmed recipient={recipient} marker={marker}");
}

#[test]
fn external_receive_smoke() {
    if std::env::var("SEVEN_MAIL_EXTERNAL_SMOKE").ok().as_deref() != Some("1") {
        eprintln!("Seven Mail external receive smoke skipped.");
        return;
    }

    let required = |name: &str| {
        std::env::var(name).unwrap_or_else(|_| panic!("missing required environment variable {name}"))
    };

    let email = required("SEVEN_MAIL_EXTERNAL_EMAIL");
    let username = std::env::var("SEVEN_MAIL_EXTERNAL_USERNAME").unwrap_or_else(|_| email.clone());
    // Every run owns its fixture; do not depend on a message from a past run.
    let marker = uuid::Uuid::new_v4().to_string();
    let expected_subject = format!("Seven Mail inbound receive smoke {marker}");
    let pop_username = std::env::var("SEVEN_MAIL_EXTERNAL_POP3_USERNAME")
        .ok().filter(|value| !value.trim().is_empty()).unwrap_or_else(|| username.clone());
    let fixture_sender = required("SEVEN_MAIL_EXTERNAL_FIXTURE_SENDER");
    let fixture_password = required("SEVEN_MAIL_EXTERNAL_FIXTURE_PASSWORD");
    assert!(!fixture_sender.eq_ignore_ascii_case(&email),
        "The inbound fixture must originate from a separate test mailbox");

    let imap_account: AccountProfile = serde_json::from_value(serde_json::json!({
        "id": "ci-external-imap",
        "displayName": "Seven Mail External IMAP",
        "email": email,
        "provider": "gmail",
        "color": "#6d5dfc",
        "isDefault": true,
        "username": username,
        "incomingProtocol": "imap",
        "imapHost": "imap.gmail.com",
        "imapPort": 993,
        "imapSecurityMode": "tls",
        "smtpHost": "smtp.gmail.com",
        "smtpPort": 465,
        "smtpSecurityMode": "tls",
        "securityMode": "tls",
        "connectionTimeoutSeconds": 20
    }))
    .expect("external IMAP account must deserialize");

    let pop3_account: AccountProfile = serde_json::from_value(serde_json::json!({
        "id": "ci-external-pop3",
        "displayName": "Seven Mail External POP3",
        "email": imap_account.email,
        "provider": "gmail",
        "color": "#6d5dfc",
        "isDefault": false,
        "username": pop_username,
        "incomingProtocol": "pop3",
        "pop3Host": "pop.gmail.com",
        "pop3Port": 995,
        "pop3SecurityMode": "tls",
        "smtpHost": "smtp.gmail.com",
        "smtpPort": 465,
        "smtpSecurityMode": "tls",
        "securityMode": "tls",
        "connectionTimeoutSeconds": 20
    }))
    .expect("external POP3 account must deserialize");

    let paths = AppPaths::resolve().expect("Seven Mail app paths must resolve in external CI");
    storage::clear_cache(&paths).expect("external receive cache must be clean");

    assert!(imap_sync::test(&imap_account).expect("External IMAP authentication failed"));
    assert!(pop3_sync::test(&pop3_account).expect("External POP3 authentication failed; verify the configured POP username and Gmail POP settings"));

    // Gmail may omit messages submitted by the same account from POP.
    // A distinct dedicated sender creates a genuine inbound fixture.
    use lettre::{Message, SmtpTransport, Transport, transport::smtp::authentication::Credentials};
    let fixture = Message::builder()
        .from(fixture_sender.parse().expect("Invalid fixture sender address"))
        .to(imap_account.email.parse().expect("Invalid inbound test mailbox address"))
        .subject(&expected_subject)
        .body(format!("Seven Mail inbound protocol fixture {marker}"))
        .expect("Could not construct inbound fixture");
    let sender = SmtpTransport::relay("smtp.gmail.com")
        .expect("Could not initialize fixture SMTP TLS")
        .credentials(Credentials::new(fixture_sender, fixture_password))
        .timeout(Some(std::time::Duration::from_secs(20)))
        .build();
    sender.send(&fixture).expect("Fixture sender SMTP delivery failed");

    let matches_fixture = |message: &crate::models::MailMessage| {
        message.subject == expected_subject
            && message.body_text.as_deref().is_some_and(|body| body.contains(&marker))
    };
    let mut imap_found = false;
    let mut pop3_found = false;
    let mut imap_error = None;
    let mut pop3_error = None;
    // Gmail may expose the new message to IMAP and POP at different times.
    // Retry reads only; never resend the fixture or clear the cache between attempts.
    for attempt in 1..=6 {
        if !imap_found {
            match imap_sync::test_find_subject(&imap_account, "INBOX", &expected_subject) {
                Ok(true) => match imap_sync::sync_folder(&paths, &imap_account, "INBOX", "Teste externo", 100) {
                    Ok(_) => {
                        let messages = storage::list_cached_messages(&paths, Some(&imap_account.id))
                            .expect("External IMAP cache must be readable");
                        imap_found = messages.iter().any(&matches_fixture);
                        imap_error = None;
                    }
                    Err(error) => imap_error = Some(error),
                },
                Ok(false) => imap_error = None,
                Err(error) => imap_error = Some(error),
            }
        }
        if !pop3_found {
            match pop3_sync::sync_latest(&paths, &pop3_account, 100) {
                Ok(_) => pop3_error = None,
                Err(error) => pop3_error = Some(error),
            }
            let messages = storage::list_cached_messages(&paths, Some(&pop3_account.id))
                .expect("External POP3 cache must be readable");
            pop3_found = messages.iter().any(&matches_fixture);
        }
        println!("External receive attempt {attempt}/6: IMAP={imap_found}, POP3={pop3_found}");
        if imap_found && pop3_found { break; }
        if attempt < 6 { std::thread::sleep(std::time::Duration::from_secs(10)); }
    }
    assert!(
        imap_found && pop3_found,
        "Fresh inbound fixture not received: IMAP={imap_found}; POP3={pop3_found}; IMAP last_error={}; POP3 last_error={}",
        imap_error.as_deref().unwrap_or("none"),
        pop3_error.as_deref().unwrap_or("none")
    );
}
