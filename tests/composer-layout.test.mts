import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const composer=readFileSync(new URL("../src/components/Composer.tsx",import.meta.url),"utf8");
const css=readFileSync(new URL("../src/styles.css",import.meta.url),"utf8");
test("composer places send beside recipients and keeps draft actions in a separate footer",()=>{
  assert.match(composer,/className="composer-content"[\s\S]*className="form-error composer-error"[\s\S]*<\/div>\s*<footer className="compose-footer composer-footer">/);
  assert.match(composer,/className="composer-envelope"\s*>\s*<button[^>]*className="primary composer-send"[\s\S]*?onClick=\{\(\) => void queueSend\(\)\}[\s\S]*?className="compose-fields composer-fields"/);
  assert.match(composer,/className="composer-actions"[\s\S]*?onClick=\{\(\) => void discard\(\)\}[\s\S]*?onClick=\{\(\)=>void saveAndClose\(\)\}/);
  assert.equal((composer.match(/onClick=\{\(\) => void queueSend\(\)\}/g)??[]).length,1);
  assert.match(css,/\.composer-envelope\{[^}]*grid-template-columns:88px minmax\(0,1fr\)/);
  assert.match(css,/\.composer-pro\{[^}]*grid-template-columns:minmax\(0,1fr\)[^}]*grid-template-rows:auto minmax\(0,1fr\) auto/);
  assert.match(css,/\.composer-content\{[^}]*min-height:0;overflow:auto/);
  assert.match(css,/\.composer-footer>\.composer-options\{[^}]*flex-wrap:wrap[^}]*overflow:auto/);
  assert.match(css,/\.composer-footer>\.composer-actions\{[^}]*flex-wrap:wrap/);
});
test("long content and images fit the editor without expanding the modal",()=>{
  assert.match(css,/\.composer-editor-shell>\.editor\{[^}]*max-width:100%[^}]*overflow-wrap:anywhere/);
  assert.match(css,/\.composer-editor-shell>\.rich-editor img\{max-width:100%/);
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

test("empty composer keeps a native editing position and isolates keyboard events",()=>{
  assert.match(composer,/className="editor manual-editor"\s*value=\{manualText\?\?""\}/);
  assert.ok(composer.includes('onChange={event=>syncManualEditor(event.currentTarget.value)}'));
  assert.ok(composer.includes('contentEditable={true}'));
  assert.ok(composer.includes('onKeyDown={(event)=>event.stopPropagation()}'));
  assert.ok(composer.includes('onCompositionStart={()=>{composingRef.current=true;}}'));
  assert.ok(composer.includes('onCompositionEnd={()=>{composingRef.current=false;syncEditor();}}'));
  assert.ok(composer.includes('if(!editor||composingRef.current)return;'));
  assert.ok(composer.includes('if (!editor||composingRef.current) return;'));
  assert.ok(composer.includes('if(!mounted&&lastAppliedRichRevision.current===richHtmlRevision)return;'));
  assert.ok(!composer.includes('lastLocalMessageHtml'));
  assert.match(composer,/className="composer-editor-placeholder" hidden=\{/);
  assert.match(composer,/className="composer-editor-placeholder"[\s\S]*ref=\{editorRef\}/);
  assert.match(css,/\.composer-editor-placeholder\{[^}]*pointer-events:none/);
  assert.match(css,/\.composer-editor-shell\{[^}]*min-height:140px/);
});

test("the managed footer flows below the editable message without occupying the remaining viewport",()=>{
  assert.match(composer,/ref=\{editorRef\}[\s\S]*?onKeyUp=\{rememberEditorSelection\}[\s\S]*?className="composer-managed-footer"/);
  assert.match(css,/\.composer-editor-shell\.has-managed-footer\{[^}]*flex-direction:column[^}]*overflow:auto/);
  assert.match(css,/\.composer-editor-shell\.has-managed-footer>\.editor\{[^}]*flex:0 0 auto/);
});

test("typing in the composer still resets the native idle lock timer",()=>{
  const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
  assert.ok(app.includes('window.addEventListener(event,onActivity,{passive:true,capture:true})'));
  assert.ok(app.includes('window.removeEventListener(event,onActivity,true)'));
});
