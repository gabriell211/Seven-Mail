import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createSingleFlight,mailboxTransferKey,summarizeQueue,feedbackFromResult} from "../src/lib/mail-transfer.ts";
import {notificationPayloads,recentNotificationMessages} from "../src/lib/notification-policy.ts";
test("overlapping transfer requests share one native operation and recover after errors",async()=>{
 const run=createSingleFlight<number>();let calls=0;
 const first=run("a",async()=>{calls++;return 42;});
 assert.equal(first,run("a",async()=>{calls++;return 0;}));
 assert.equal(await first,42);assert.equal(calls,1);
 await assert.rejects(run("a",async()=>{throw Error("offline");}),/offline/);
 assert.equal(await run("a",async()=>7),7);
 assert.equal(mailboxTransferKey("a","inbox"),mailboxTransferKey("a","INBOX"));
 assert.notEqual(mailboxTransferKey("a","INBOX"),mailboxTransferKey("b","INBOX"));
});
test("300 newly discovered messages yield one notification; old mail is silent",()=>{
 const now=Date.now();
 const msg=(id:string,receivedAt:string)=>({id,accountId:"a",folder:"Caixa de entrada",isRead:false,from:{email:"mail@example.com"},subject:"mail",receivedAt});
 const items=Array.from({length:300},(_,i)=>msg(String(i),new Date(now).toISOString()));
 assert.deepEqual(notificationPayloads(items),[{title:"Seven Mail",body:"300 novas mensagens"}]);
 assert.equal(recentNotificationMessages([...items,msg("old",new Date(now-86_400_000).toISOString())],now).length,300);
});
test("the queue distinguishes waiting, retry and uncertain delivery",()=>{
 const op=(id:string,state:string,kind:"send"|"read"="send")=>({id,kind,accountId:"a",createdAt:"",attempts:0,payload:{_deliveryState:state}});
 assert.deepEqual(summarizeQueue([op("1",""),op("2","retry_pending"),op("3","delivery_unknown"),op("4","retry_exhausted"),op("5","","read")]),{pending:1,retry:1,failed:2,uncertain:1});
 assert.equal(feedbackFromResult({sent:0,sentAccountIds:[],sentCopyWarnings:[]}),null);
 assert.equal(feedbackFromResult({sent:1,sentAccountIds:["a"],sentCopyWarnings:[],deliveryWarnings:["failure"]})?.state,"error");
});
test("transfer diagnostics are available on demand outside the top bar",()=>{
 const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
 assert.ok(app.includes('className="mail-transfer-status"'));
 const topbarStart=app.indexOf('<header className="topbar desktop-header"');
 const topbarEnd=app.indexOf('<aside className="nav-rail"',topbarStart);
 assert.ok(topbarStart>=0&&topbarEnd>topbarStart,"desktop header boundary must exist");
 const topbar=app.slice(topbarStart,topbarEnd);
 assert.ok(topbar.includes('className="theme-toggle"')||topbar.includes('className="icon-button theme-toggle"'));
 assert.ok(!topbar.includes('mail-transfer-status'));
 assert.match(app,/<CommandMenu label="Mais comandos" className="ribbon-more">\s*\{transferDetails\}/);
 assert.ok(app.includes('Detalhes de envio e recebimento'));
 assert.ok(app.includes('Enviar/Receber contas'));
 assert.ok(app.includes('outboxSummary.uncertain>0'));
 assert.ok(!app.includes('className={"send-feedback "'));
 assert.ok(app.includes("requestMailboxRef.current"));
 // The active IMAP folder has its own fallback poll, but POP3 must use
 // the common account scheduler, never a second protocol-specific timer.
 assert.doesNotMatch(app,/profileAccounts\.filter\(\s*\(account\)\s*=>\s*account\.incomingProtocol==="pop3"/);
 assert.match(app,/const poll=async\(accountId:string\)=>/);
 assert.match(app,/activeAccount\.incomingProtocol==="pop3"\|\|activeAccount\.muted/);
 assert.match(app,/return scheduleMailbox\(accountId,path,priority,async\(\)=>/);
 assert.match(app,/timers\.set\(accountId,window\.setTimeout\(\(\)=>void poll\(accountId\),delay\)\)/);
 assert.ok(app.includes("subscribeOutbox(event=>"));
});
