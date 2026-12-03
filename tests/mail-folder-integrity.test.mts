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
