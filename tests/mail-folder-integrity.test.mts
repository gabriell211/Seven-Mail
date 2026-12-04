import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {quickFilterFolder} from "../src/lib/mail-search.ts";
import {countUnreadByFolder} from "../src/lib/mailbox-navigation.ts";
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),"utf8");
test("spam and trash remain isolated and update unread counts after restore",()=>{
 const base={accountId:"a",folder:"Spam",isRead:false,isFlagged:false,isPinned:false,hasAttachments:false,from:{email:"sender@example.test"}};
 const messages=[{...base,id:"spam"},{...base,id:"trash",folder:"Lixeira"},{...base,id:"other",accountId:"b"}];
 const local=messages.filter(m=>m.accountId==="a");
 assert.deepEqual(quickFilterFolder(local,{name:"Spam",role:"spam"},"all","all",false).map(m=>m.id),["spam"]);
 assert.deepEqual(quickFilterFolder(local,{name:"Lixeira",role:"trash"},"all","all",false).map(m=>m.id),["trash"]);
 const restored=local.map(m=>m.id==="spam"?{...m,folder:"Caixa de entrada"}:m);
 assert.equal(countUnreadByFolder(restored,"a").get("Spam"),undefined);
 assert.equal(countUnreadByFolder(restored,"a").get("Caixa de entrada"),1);
});
test("POP3 folders remain local and manual refresh targets inbox",()=>{
 const rust=read("../src-tauri/src/lib.rs"),app=read("../src/App.tsx");
 for(const folder of ["Drafts","Sent","Archive","Junk","Trash"])assert.ok(rust.includes("local:"+folder));
 assert.ok(app.includes('account.incomingProtocol==="pop3";return requestMailboxRef.current'));
 assert.ok(app.includes('account.incomingProtocol==="pop3"&&path.toUpperCase()!=="INBOX"'));
 assert.ok(app.includes('Não é spam'));
 assert.ok(app.includes('Marcar como spam'));
 assert.ok(app.includes('activeAccount.id===draft.accountId'));
});
test("IMAP moves require server discovery and never globally expunge",()=>{
 const rust=read("../src-tauri/src/imap_sync.rs");
 assert.ok(rust.includes("folder_identity(path, attributes)"));
 assert.ok(rust.includes('capabilities.has_str("UIDPLUS")'));
 assert.ok(rust.includes("uid_expunge(remote_id)"));
 assert.doesNotMatch(rust,/\.expunge\(/);
 for(const guessed of ["Trash","Junk","Archive"])assert.ok(!rust.includes('as_deref().unwrap_or("'+guessed+'")'));
});

test("permanent delete requires confirmation, account scope and verified remote identity",()=>{
 const app=read("../src/App.tsx"),rust=read("../src-tauri/src/imap_sync.rs"),storage=read("../src-tauri/src/storage.rs");
 assert.ok(app.includes("Esta ação não pode ser desfeita"));
 assert.ok(app.includes('allowed.has(message.accountId)'));
 assert.ok(app.includes("Excluir definitivamente"));
 assert.ok(app.includes("mensagens sincronizadas"));
 assert.ok(rust.includes('folders.trash.as_deref() != Some(source) && folders.junk.as_deref() != Some(source)'));
 assert.ok(rust.includes("message.id != remote_message_id"));
 assert.ok(rust.includes("remaining.contains(&uid)"));
 assert.doesNotMatch(rust,/\.expunge\(/);
 assert.ok(storage.includes('join("message-tombstones")'));
 assert.ok(storage.includes('message_is_tombstoned(paths, &message.account_id, &message.id)'));
});
test("cloud tombstones cannot silently overwrite another account or revive deleted identities",()=>{
 const cloud=read("../src/lib/neon.ts"),pop3=read("../src-tauri/src/pop3_sync.rs");
 assert.ok(cloud.includes('syncCloudMessageTombstones'));
 assert.ok(cloud.includes('ignoreDuplicates:true'));
 assert.ok(cloud.includes('.eq("owner_id",owner).eq("account_id",accountId).eq("id",id).eq("updated_at",row.updated_at).is("deleted_at",null)'));
 assert.ok(cloud.includes('bridge.applyMessageTombstones(accountId,missing)'));
 assert.ok(pop3.includes('storage::message_is_tombstoned(paths, &account.id, &message_id(&account.id, uid))'));
});

test("failed IMAP moves recover the server-confirmed folder and avoid duplicate pending moves",()=>{
 const storage=read("../src-tauri/src/storage.rs"),imap=read("../src-tauri/src/imap_sync.rs");
 assert.ok(storage.includes('!pending_moves.contains(&id) && message.folder != folder_label'));
 assert.ok(storage.includes('Aguarde a confirmação da movimentação anterior.'));
 assert.ok(imap.includes('let pending_moves = storage::pending_move_message_ids'));
});

test("full remote emptying confirms an exact UID snapshot and protects newer arrivals",()=>{
 const app=read("../src/App.tsx"),imap=read("../src-tauri/src/imap_sync.rs");
 assert.ok(app.includes("inclusive as ainda não baixadas"));
 assert.ok(app.includes("plan.accountId!==account.id||plan.mailbox!==folder.path"));
 assert.ok(imap.includes("validity != plan.uid_validity"));
 assert.ok(imap.includes("plan.uids.chunks(100)"));
 assert.ok(imap.includes("session.uid_expunge(&uid_set)"));
 assert.doesNotMatch(imap,/\.expunge\(/);
});
test("local restore preserves archive origin and IMAP allows explicit destination",()=>{
 const app=read("../src/App.tsx"),storage=read("../src-tauri/src/storage.rs");
 assert.ok(app.includes("Restaurar para a pasta original"));
 assert.ok(app.includes("Restaurar mensagem para outra pasta"));
 assert.ok(storage.includes('join("local-restore")'));
 assert.ok(storage.includes('local_only && matches!(action, "delete" | "spam")'));
});

test("server draft editing preserves the original and does not inject unsanitized HTML",()=>{
 const app=read("../src/App.tsx"),policy=read("../src/lib/mail-html-policy.ts");
 assert.ok(app.includes("Editar cópia local do rascunho"));
 assert.ok(app.includes("doc.payload.sourceDraftId===message.id"));
 assert.ok(app.includes("await bridge.stageMessageAttachments(id,message.accountId,message.id)"));
 assert.ok(app.includes('sanitizeImportedDraftHtml(message.bodyHtml??"")'));
 assert.ok(app.includes("openDraft(saved.payload)"));
 assert.ok(policy.includes('document.createElement("template")'));
 assert.ok(policy.includes('safeMailImage(node.getAttribute("src")??"",false)'));
 assert.ok(policy.includes('if(policy==="drop")return'));
});
