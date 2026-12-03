import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const composer=readFileSync(new URL("../src/components/Composer.tsx",import.meta.url),"utf8");
const css=readFileSync(new URL("../src/styles.css",import.meta.url),"utf8");
test("composer keeps send and close in a separate footer outside scrolling content",()=>{
  assert.match(composer,/className="composer-content"[\s\S]*className="form-error composer-error"[\s\S]*<\/div>\s*<footer className="compose-footer composer-footer">/);
  assert.match(composer,/className="composer-actions"[\s\S]*onClick=\{\(\)=>void saveAndClose\(\)\}[\s\S]*queueSend\(\)/);
  assert.match(css,/\.composer-pro\{[^}]*grid-template-columns:minmax\(0,1fr\)[^}]*grid-template-rows:auto minmax\(0,1fr\) auto/);
  assert.match(css,/\.composer-content\{[^}]*min-height:0;overflow:auto/);
  assert.match(css,/\.composer-footer>\.composer-options\{[^}]*flex-wrap:wrap[^}]*overflow:auto/);
  assert.match(css,/\.composer-footer>\.composer-actions\{[^}]*flex-wrap:wrap/);
});
test("long content and images fit the editor without expanding the modal",()=>{
  assert.match(css,/\.composer-content>\.editor\{[^}]*max-width:100%[^}]*overflow-wrap:anywhere/);
  assert.match(css,/\.composer-content>\.rich-editor img\{max-width:100%/);
  assert.match(css,/\.composer-from-row\{[^}]*grid-template-columns:minmax\(0,\.65fr\) minmax\(0,1fr\)/);
  assert.match(css,/\.composer-pro\{width:100%;height:100dvh/);
});

test("draft close awaits the final save and prevents late autosave after discard",()=>{
 assert.ok(composer.includes("await persistDraft(draft)"));
 assert.ok(composer.includes("await draftWrites.current.catch"));
 assert.ok(composer.includes("if(finishedRef.current||closingRef.current)return;"));
 assert.ok(composer.includes("Boolean(initialDraft?.cc)"));
 assert.ok(composer.includes("Boolean(initialDraft?.bcc)"));
});
