import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const native = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");

test("selected local Outlook archive never enters the IMAP push/poll effect", () => {
  const call = app.indexOf("bridge.waitForMailPush(accountId,path,55)");
  assert.ok(call >= 0);
  const start = app.lastIndexOf("useEffect(()=>{", call);
  assert.ok(start >= 0);
  const effect = app.slice(start, call);
  const guard = effect.indexOf('selectedFolder.path.startsWith("local:outlook:"))return;');
  assert.ok(guard >= 0, "local archive must exit before creating the polling loop");
  assert.ok(guard < effect.indexOf("void poll();"));
});

test("native commands also reject synthetic folders before IMAP network operations", () => {
  const wait = native.slice(native.indexOf("async fn wait_for_mail_push("), native.indexOf("async fn sync_inbox("));
  assert.ok(wait.includes('if folder.starts_with("local:outlook:") { return Ok(false); }'));
  assert.ok(wait.indexOf('folder.starts_with("local:outlook:")') < wait.indexOf("imap_sync::wait_for_folder_change"));
  const sync = native.slice(native.indexOf("fn sync_mail_folder_blocking("), native.indexOf("fn create_mail_folder("));
  assert.ok(sync.includes('if path.starts_with("local:outlook:") { return Ok(0); }'));
  assert.ok(sync.indexOf('path.starts_with("local:outlook:")') < sync.indexOf("imap_sync::sync_folder"));
});

test("move and copy cannot queue a synthetic archive destination as an IMAP mailbox", () => {
  for (const name of ["move_message_to_folder", "copy_message_to_folder"]) {
    const start = native.indexOf("fn " + name + "(");
    const end = native.indexOf("#[tauri::command]", start + 1);
    assert.ok(start >= 0 && end > start);
    const command = native.slice(start, end);
    assert.ok(command.includes('if target_path.starts_with("local:outlook:")'));
  }
});

test("local archive selection survives the remote folder list refresh", () => {
  assert.ok(app.includes('setSelectedFolder(target?.path.startsWith("local:outlook:")?target:'));
});
