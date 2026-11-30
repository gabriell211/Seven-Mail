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
