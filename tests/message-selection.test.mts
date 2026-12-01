import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { messageKey, findSelectedMessage, resolveMessageFocus, selectionAfterAction } from "../src/lib/message-selection.ts";
const rafael={accountId:"santa",id:"123",subject:"Erro ao enviar e-mails",from:"Rafael"};
const seven={accountId:"other",id:"123",subject:"Chamado em espera",from:"Seven Keys"};
test("a duplicated local ID across accounts cannot select the other message",()=>{
  assert.notEqual(messageKey(rafael),messageKey(seven));
  assert.deepEqual(findSelectedMessage([seven,rafael],messageKey(rafael)),rafael);
  assert.deepEqual(findSelectedMessage([rafael,seven],messageKey(rafael)),rafael);
  assert.equal(findSelectedMessage([seven],messageKey(rafael)),undefined);
});
test("ambiguous cache entries and accountless deep links fail closed",()=>{
  assert.equal(findSelectedMessage([rafael,{...rafael,subject:"other"}],messageKey(rafael)),undefined);
  assert.equal(resolveMessageFocus([seven,rafael],{id:"123"}),undefined);
  assert.equal(resolveMessageFocus([seven,rafael],{id:"123",accountId:"santa"}),rafael);
});
test("an asynchronous action cannot replace a more recent selection",()=>{
  assert.equal(selectionAfterAction(messageKey(rafael),messageKey(seven),seven),messageKey(rafael));
  assert.equal(selectionAfterAction(messageKey(seven),messageKey(seven),rafael),messageKey(rafael));
  assert.equal(selectionAfterAction(undefined,messageKey(seven),rafael),undefined);
});
test("reading pane, list keys, native actions and focus consumption share identity",()=>{
  const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
  assert.ok(app.includes("const selected = findSelectedMessage(messages,selectedId)"));
  assert.ok(app.includes("selectedId===key && selected===message"));
  assert.ok(app.includes("onConsumeMessageFocus(focusMessageId)"));
  assert.ok(app.includes("messageKey(row.message)"));
  assert.ok(app.includes("markReadRef.current(identity"));
  assert.ok(app.includes("selectionAfterAction(current,key,next)"));
});

test("switching messages in the same account replaces all reader metadata after a cache refresh",()=>{
  const first={...seven,accountId:"santa",id:"one",to:"A",receivedAt:"2026-12-01T10:58:02",body:"first",attachments:["one.pdf"]};
  const second={...rafael,accountId:"santa",id:"two",to:"B",receivedAt:"2026-12-01T11:00:00",body:"second",attachments:["two.pdf"]};
  let key=messageKey(first);
  assert.deepEqual(findSelectedMessage([first,second],key),first);
  key=messageKey(second);
  assert.deepEqual(findSelectedMessage([first,second],key),second);
  const refreshed={...second,isRead:true};
  assert.deepEqual(findSelectedMessage([{...first},refreshed],key),refreshed);
  assert.equal(findSelectedMessage([first],key),undefined);
});
test("the reader is remounted on selection and quick actions cannot overlap message text",()=>{
  const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../src/styles.css",import.meta.url),"utf8");
  assert.ok(app.includes('className="reading-pane" key={selected?messageKey(selected):"empty"}'));
  assert.ok(app.includes('<SafeMessageBody key={messageKey(selected)} message={selected}'));
  assert.ok(app.includes('className="message-row-controls"'));
  assert.ok(app.includes('event.target===event.currentTarget'));
  assert.ok(app.includes('setDetails(null);},[selectedId]'));
  assert.match(css,/\.message-quick-actions\{[^}]*visibility:hidden;pointer-events:none/);
  assert.doesNotMatch(css,/\.message-quick-actions\{[^}]*position:absolute/);
  assert.match(css,/\.message-quick-actions>button\{/);
});


test("the virtualized reader never reuses another selection's policy or details",()=>{
  const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../src/styles.css",import.meta.url),"utf8");
  assert.ok(app.includes("policySnapshot?.key===selectedKey"));
  assert.ok(app.includes("if(!cancelled)setProviderPolicy({key,policy})"));
  assert.ok(app.includes("details&&selected&&messageKey(details.message)===selectedKey"));
  assert.ok(app.includes("message={selected} initialTab={details.tab}"));
  assert.doesNotMatch(css,/\.message-list \.message\{[^}]*content-visibility:auto/);
  for(const mode of ["reply","replyAll","forward"]){
    assert.ok(app.includes('onComposeFromMessage(selected,"'+mode+'")'));
  }
});
