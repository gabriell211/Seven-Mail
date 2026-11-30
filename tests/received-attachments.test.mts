import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (file: string) => readFileSync(new URL("../"+file, import.meta.url), "utf8");
const app = read("src/App.tsx");
const body = read("src/components/SafeMessageBody.tsx");
const component = read("src/components/ReceivedAttachments.tsx");
const css = read("src/styles.css");
test("received attachments appear before the message body and reset on account or message changes", () => {
  assert.match(app, /beforeBody=\{selected\.hasAttachments \? <ReceivedAttachments key=\{JSON\.stringify\(\[selected\.accountId,selected\.id\]\)/);
  assert.ok(body.indexOf("{beforeBody}") < body.indexOf('<article className="mail-body safe-html"'));
  assert.match(css, /\.received-attachment-grid\{[^}]*flex-wrap:wrap/);
});
test("received attachments use local bounded raster thumbnails and native preview and export", () => {
  assert.match(component, /bridge\.listMessageAttachments\(accountId, id\)/);
  assert.match(component, /filter\(item => !item\.inline\)/);
  assert.match(component, /file\.size <= 512 \* 1024/);
  assert.match(component, /slice\(0, 8\)/);
  assert.match(component, /rasterData\.test\(url\)/);
  assert.match(component, /bridge\.previewMessageAttachment\(accountId, id, item\.index\)/);
  assert.match(component, /bridge\.saveMessageAttachment\(accountId, id, item\.index, destination\)/);
  assert.match(component, /if \(!canCopy \|\| saveBusy/);
  assert.match(component, /request === previewRequest\.current/);
});
