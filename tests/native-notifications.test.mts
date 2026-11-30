import test from "node:test";
import assert from "node:assert/strict";
import {freshNotificationMessages,notificationPayloads} from "../src/lib/notification-policy.ts";
import {readFileSync} from "node:fs";
import {mailToastPayload,parseMailToastLink,contactAvatar} from "../src/lib/mail-toast.ts";
const msg=(id:string,accountId="a")=>({id,accountId,folder:"Caixa de entrada",isRead:false,isMuted:false,from:{email:"sender@example.com"},subject:"Assunto"});
test("only unread unmuted inbox mail is notified",()=>{
 assert.equal(notificationPayloads([msg("1"),{...msg("2"),isRead:true},{...msg("3"),isMuted:true},{...msg("4"),folder:"Spam"}]).length,1);
});
test("deduplication is scoped to account and summaries count only unread arrivals",()=>{
 const seen=new Set<string>();
 assert.equal(freshNotificationMessages([msg("1"),msg("1"),msg("1","b")],seen).length,2);
 assert.equal(freshNotificationMessages([msg("1")],seen).length,0);
 const payloads=notificationPayloads([msg("1"),msg("2"),msg("3"),msg("4"),{...msg("5"),isRead:true}]);
 assert.equal(payloads.length,1);
 assert.equal(payloads[0].body,"4 novas mensagens");
});
test("native transport is registered and has no test button or redundant in-app notification",()=>{
 const native=readFileSync(new URL("../src-tauri/src/lib.rs",import.meta.url),"utf8");
 const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
 const transport=readFileSync(new URL("../src/lib/notifications.ts",import.meta.url),"utf8");
 assert.ok(native.includes("show_native_notification,"));
 assert.ok(native.includes("app.notification().builder().title(title).body(body).show()"));
 assert.ok(transport.includes('invoke("show_native_notification"'));
 assert.ok(!app.includes("ensureNotificationPermission"));
 assert.ok(app.includes("if(await notifyNewMessages(visible))return;"));
 assert.ok(!app.includes("Testar notificação nativa"));
});

test("single mail contains sender subject preview and scoped activation",()=>{
 const message={...msg("same","a"),preview:"Linha 1\nLinha 2"};
 assert.deepEqual(mailToastPayload([message]),{sender:"sender@example.com",subject:"Assunto",preview:"Linha 1 Linha 2",accountId:"a",messageId:"same"});
 assert.deepEqual(parseMailToastLink("seven-mail://notification/open?account=a&message=same"),{kind:"open",accountId:"a",messageId:"same"});
 assert.equal(parseMailToastLink("seven-mail://notification/open?account=a&account=b&message=same"),undefined);
 assert.equal(parseMailToastLink("https://notification/open?account=a&message=same"),undefined);
 assert.equal(mailToastPayload([message,{...message,accountId:"b"}])?.messageId,undefined);
});
test("avatar is local contact data only and never borrowed from another account",()=>{
 const message={...msg("1"),preview:"body"};
 const contact={id:"c",displayName:"Contact",email:"sender@example.com",phone:"",company:"",jobTitle:"",notes:"",favorite:false,accountId:"b",photoDataUrl:"data:image/png;base64,AAAA"};
 assert.equal(contactAvatar(message,[contact]),undefined);
 assert.equal(contactAvatar(message,[{...contact,accountId:"a",photoDataUrl:"https://example.com/avatar.png"}]),undefined);
 assert.equal(contactAvatar(message,[{...contact,accountId:"a"}]),contact.photoDataUrl);
});
