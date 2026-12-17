import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(path:string)=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
test("only visual composition is exposed and old plain drafts retain their content",()=>{
 const composer=read("src/components/Composer.tsx");
 assert.doesNotMatch(composer,/>HTML<\/button>/);
 assert.doesNotMatch(composer,/>Texto<\/button>/);
 assert.ok(composer.includes('className="editor rich-editor"'));
 assert.ok(composer.includes('initialDraft.bodyHtml||plainTextToHtml(initialDraft.bodyText)'));
 assert.ok(composer.includes('!draft.attachments.some(attachment=>!attachment.inline)'));
});
test("managed signatures precede quoted history and are replaced when selected",()=>{
 const app=read("src/App.tsx"),signature=read("src/lib/signatures.ts"),composer=read("src/components/Composer.tsx");
 assert.ok(app.includes('managedSignatureHtml(signature)}<div data-seven-quote="true"'));
 assert.ok(signature.includes('querySelectorAll("[data-seven-signature]").forEach(node=>node.remove())'));
 assert.ok(signature.includes('insertBefore(block.content,quote)'));
 assert.ok(composer.includes('replaceManagedSignature(current.bodyHtml||plainTextToHtml(current.bodyText),nextSignature)'));
});
test("IMAP and POP3 use one attachment classification and send inline images separately",()=>{
 const imap=read("src-tauri/src/imap_sync.rs"),pop=read("src-tauri/src/pop3_sync.rs"),providers=read("src-tauri/src/providers.rs");
 for(const source of [imap,pop]){
  assert.ok(source.includes("visible_attachment_names(&parsed)"));
  assert.ok(source.includes("has_attachments: !attachment_names.is_empty()"));
 }
 assert.ok(providers.includes("for part in inline_parts { related = related.singlepart(part); }"));
 assert.ok(providers.includes("for part in file_parts { mixed = mixed.singlepart(part); }"));
});

test("compose initializes the caret above signatures and preserves the editor selection",()=>{
 const composer=read("src/components/Composer.tsx"),signature=read("src/lib/signatures.ts"),editor=read("src/components/SignatureEditor.tsx");
 assert.match(composer,/if\(useManualEditor\)\{[\s\S]*?if\(field&&activeEditorHost\.current!==field\)\{[\s\S]*?field\.focus\(\);\s*field\.setSelectionRange\(field\.value\.length,field\.value\.length\)/);
 assert.match(composer,/if\(!mounted&&lastAppliedRichRevision\.current===richHtmlRevision\)return;/);
 assert.match(composer,/if\(mounted\)\{\s*editor\.focus\(\);[\s\S]*?if\(pending\)selectPlainRange\(editor,pending\.start,pending\.end\);\s*else placeComposeCaret\(editor\)/);
 assert.ok(composer.includes("prepareComposeHtml(initialDraft.bodyHtml||plainTextToHtml(initialDraft.bodyText))"));
 assert.ok(composer.includes("prepareComposeHtml(managedSignatureHtml(signature))"));
 assert.ok(composer.includes("onBlur={rememberEditorSelection}"));
 assert.ok(signature.includes('lines.innerHTML="<div><br></div><div><br></div>"'));
 assert.ok(signature.includes("return prepareComposeHtml(template.innerHTML)"));
 assert.doesNotMatch(editor,/img\.width=180/);
});
