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
