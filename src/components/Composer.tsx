import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Icon } from "../icons";
import { bridge } from "../lib/bridge";
import { defaultSignature,managedSignatureHtml,replaceManagedSignature,composedPlainText,prepareComposeHtml,placeComposeCaret,splitComposeHtml } from "../lib/signatures";
import type { AccountProfile, AppSettings, ContactItem, ContentBlockItem, MailTemplateItem, QueuedAttachment, SignatureItem, WorkspaceDocument } from "../types";

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export interface QueuedSendInfo {
  id: string;
  accountId: string;
  sendAt: string;
  canUndo: boolean;
}

export interface ComposeDraft {
  id: string;
  accountId: string;
  fromAddress?: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  mode: "rich" | "plain";
  sendAt?: string;
  priority?: "low" | "normal" | "high";
  requestReadReceipt?: boolean;
  requestDeliveryReceipt?: boolean;
  smimeSign?: boolean;
  smimeEncrypt?: boolean;
  disallowReactions?: boolean;
  attachments: QueuedAttachment[];
  sourceDraftId?: string;
}

function sanitizeOutgoingHtml(raw: string): string {
  if (!raw.trim()) return "";
  const documentNode = new DOMParser().parseFromString(raw, "text/html");

  documentNode
    .querySelectorAll("script, iframe, object, embed, form, meta, link")
    .forEach((node) => node.remove());

  documentNode.querySelectorAll("*").forEach((node) => {
    for (const attribute of [...node.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim().toLowerCase();
      if (name.startsWith("on") || ((name === "href" || name === "src") && value.startsWith("javascript:"))) {
        node.removeAttribute(attribute.name);
      }
    }
  });

  return documentNode.body.innerHTML;
}

function plainTextToHtml(value: string): string {
  const node = document.createElement("div");
  node.textContent = value;
  return node.innerHTML.replace(/\n/g, "<br>");
}

// Text-only messages use the native textarea, avoiding contentEditable/Range
// normalization differences between Chromium and the installed Windows WebView2.
function plainComposeText(html: string): string | null {
  if (html === "<div><br></div><div><br></div>" || html === "<div><br></div>") return "";
  const template = document.createElement("template");
  template.innerHTML = html;
  const nodes = Array.from(template.content.childNodes);
  if (nodes.every(node => node.nodeType === Node.TEXT_NODE || node instanceof HTMLBRElement)) {
    return nodes.map(node => node instanceof HTMLBRElement ? "\n" : node.textContent ?? "").join("");
  }
  // Keep actual rich formatting, tables, links, and inline images in the rich editor.
  if (Array.from(template.content.querySelectorAll("*")).every(node =>
    ["DIV", "P", "BR"].includes(node.tagName) && node.attributes.length === 0)) {
    return composedPlainText(html);
  }
  return null;
}

function selectPlainRange(editor: HTMLElement, start: number, end: number): void {
  const selection = editor.ownerDocument.getSelection();
  if (!selection) return;
  const range = editor.ownerDocument.createRange();
  function position(offset: number): { node: Node; offset: number } {
    for (const [index, node] of Array.from(editor.childNodes).entries()) {
      if (node.nodeType === Node.TEXT_NODE) {
        const length = node.textContent?.length ?? 0;
        if (offset <= length) return { node, offset };
        offset -= length;
      } else if (node instanceof HTMLBRElement) {
        if (offset === 0) return { node: editor, offset: index };
        offset -= 1;
      }
    }
    return { node: editor, offset: editor.childNodes.length };
  }
  const first = position(start);
  const last = position(end);
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset);
  selection.removeAllRanges();
  selection.addRange(range);
}

function parseMergeCsv(raw:string):{headers:string[];rows:Array<Record<string,string>>}{
  const text=raw.replace(/^\uFEFF/,"");
  const records:string[][]=[];
  let row:string[]=[];
  let field="";
  let quoted=false;
  for(let index=0;index<text.length;index+=1){
    const char=text[index];
    if(char==='"'){
      if(quoted&&text[index+1]==='"'){
        field+='"';
        index+=1;
      }else{
        quoted=!quoted;
      }
      continue;
    }
    if(char===","&&!quoted){
      row.push(field);
      field="";
      continue;
    }
    if((char==="\n"||char==="\r")&&!quoted){
      if(char==="\r"&&text[index+1]==="\n") index+=1;
      row.push(field);
      field="";
      if(row.some((value)=>value.trim())) records.push(row);
      row=[];
      continue;
    }
    field+=char;
  }
  row.push(field);
  if(row.some((value)=>value.trim())) records.push(row);
  const headers=(records.shift()??[]).map((value,index)=>value.trim()||`coluna_${index+1}`);
  const rows=records.map((values)=>Object.fromEntries(headers.map((header,index)=>[header,(values[index]??"").trim()])));
  return {headers,rows};
}

function mergeFields(template:string,row:Record<string,string>):string{
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(_,key:string)=>row[key]??"");
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function applyTypingAssists(value:string,settings:AppSettings):string {
  let next=value;
  if(settings.autoCorrectEnabled){
    const language=(settings.composeLanguage??"pt-BR").toLowerCase();
    const corrections:Record<string,string>=language.startsWith("pt")
      ? {nao:"não",voce:"você",tambem:"também",sera:"será",esta:"está",obrigado:"obrigado"}
      : {teh:"the",adn:"and",recieve:"receive",adress:"address"};
    const custom=new Set((settings.customDictionary??[]).map((word)=>word.toLocaleLowerCase("pt-BR")));
    next=next.replace(/\b[\p{L}']+\b/gu,(word)=>{
      const lower=word.toLocaleLowerCase("pt-BR");
      if(custom.has(lower)||!corrections[lower]) return word;
      const replacement=corrections[lower];
      return /^[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(word)
        ? replacement.charAt(0).toLocaleUpperCase("pt-BR")+replacement.slice(1)
        : replacement;
    });
  }
  if(settings.autoCapitalizeEnabled){
    next=next.replace(/(^|[.!?]\s+)([a-zà-ÿ])/g,(_,prefix:string,letter:string)=>prefix+letter.toLocaleUpperCase("pt-BR"));
  }
  return next;
}

export function Composer({
  accounts,
  signatures,
  initialAccountId,
  settings,
  initialDraft,
  onClose,
  onQueued,
}: {
  accounts: AccountProfile[];
  signatures: SignatureItem[];
  initialAccountId?: string;
  settings: AppSettings;
  initialDraft?: ComposeDraft;
  onClose: () => void;
  onQueued: (info: QueuedSendInfo) => void;
}) {
  const [draft, setDraft] = useState<ComposeDraft>(() => {
    if (initialDraft) return {...initialDraft,mode:"rich",bodyHtml:prepareComposeHtml(initialDraft.bodyHtml||plainTextToHtml(initialDraft.bodyText))};

    const accountId = initialAccountId ?? accounts.find((account) => account.isDefault)?.id ?? accounts[0]?.id ?? "";
    const signature = defaultSignature(signatures,accountId);
    const signatureText = signature?.bodyText.trim() ?? "";

    return {
      id: crypto.randomUUID(),
      accountId,
      fromAddress: accounts.find((item)=>item.id===accountId)?.email ?? "",
      to: "",
      cc: "",
      bcc: "",
      subject: "",
      bodyText: signatureText ? `\n\n${signatureText}` : "",
      bodyHtml: signature ? prepareComposeHtml(managedSignatureHtml(signature)) : "",
      mode: "rich",
      priority: "normal",
      requestReadReceipt: false,
      requestDeliveryReceipt: false,
      smimeSign: false,
      smimeEncrypt: false,
      disallowReactions: false,
      attachments: [],
    };
  });
  const [showCc, setShowCc] = useState(Boolean(initialDraft?.cc));
  const [showBcc, setShowBcc] = useState(Boolean(initialDraft?.bcc));
  const [showSchedule, setShowSchedule] = useState(false);
  const [showMerge,setShowMerge]=useState(false);
  const [mergeHeaders,setMergeHeaders]=useState<string[]>([]);
  const [mergeRows,setMergeRows]=useState<Array<Record<string,string>>>([]);
  const [mergeEmailColumn,setMergeEmailColumn]=useState("");
  const [mergeFileName,setMergeFileName]=useState("");
  const [mergeBusy,setMergeBusy]=useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [templates, setTemplates] = useState<MailTemplateItem[]>([]);
  const [contentBlocks, setContentBlocks] = useState<ContentBlockItem[]>([]);
  const [recipientDirectory,setRecipientDirectory]=useState<Array<{name:string;email:string;source:"contact"|"ldap"}>>([]);
  const [recipientSuggestionsOpen,setRecipientSuggestionsOpen]=useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [dictating,setDictating]=useState(false);
  const [smimeIdentity,setSmimeIdentity]=useState(false);
  const [uploadProgress,setUploadProgress]=useState<{done:number;total:number;name:string}|null>(null);
  const {messageHtml,footerHtml}=useMemo(()=>splitComposeHtml(draft.bodyHtml),[draft.bodyHtml]);
  const [forceRichEditor,setForceRichEditor]=useState(false);
  const [richHtmlRevision,setRichHtmlRevision]=useState(0);
  const manualText=useMemo(()=>plainComposeText(messageHtml),[messageHtml]);
  const useManualEditor=!forceRichEditor&&manualText!==null;
  const manualEditorRef=useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const activeEditorHost=useRef<HTMLElement|null>(null);
  const lastAppliedRichRevision=useRef(-1);
  const pendingRichSelection=useRef<{start:number;end:number}|null>(null);
  const composingRef=useRef(false);
  const safeFooterHtml=useMemo(()=>sanitizeOutgoingHtml(footerHtml),[footerHtml]);
  const editorSelection=useRef<Range|null>(null);
  const finishedRef = useRef(false);
  const closingRef=useRef(false);
  const lastDraftVersion=useRef(0);
  const draftWrites=useRef<Promise<unknown>>(Promise.resolve());
  const recognitionRef=useRef<SpeechRecognitionLike|null>(null);
  const cancelUploadRef=useRef(false);

  const linkPreview=useMemo(()=>{
    const match=draft.bodyText.match(/https?:\/\/[^\s<>"']+/i);
    if(!match) return null;
    try{
      const url=new URL(match[0]);
      return {href:url.href,host:url.hostname,path:`${url.pathname}${url.search}`};
    }catch{return null;}
  },[draft.bodyText]);

  const account = useMemo(
    () => accounts.find((item) => item.id === draft.accountId) ?? accounts[0],
    [accounts, draft.accountId],
  );

  const accountSignatures = useMemo(
    () => signatures.filter((item) => item.accountId === draft.accountId),
    [draft.accountId, signatures],
  );

  const fromAddresses = useMemo(() => {
    if (!account) return [] as string[];
    return [account.email, ...(account.aliases ?? [])].filter((value,index,array)=>value && array.indexOf(value)===index);
  }, [account]);

  const recipientToken=useMemo(()=>{
    const pieces=draft.to.split(/[;,]/);
    return (pieces[pieces.length-1]??"").trim().toLocaleLowerCase("pt-BR");
  },[draft.to]);

  const recipientSuggestions=useMemo(()=>{
    if(!recipientToken) return recipientDirectory.slice(0,8);
    return recipientDirectory.filter((item)=>
      item.email.toLocaleLowerCase("pt-BR").includes(recipientToken)||
      item.name.toLocaleLowerCase("pt-BR").includes(recipientToken)
    ).slice(0,8);
  },[recipientDirectory,recipientToken]);

  function chooseRecipient(email:string){
    const pieces=draft.to.split(/([;,])/);
    let lastValueIndex=-1;
    for(let index=pieces.length-1;index>=0;index-=1){
      if(pieces[index]!==","&&pieces[index]!==";"){lastValueIndex=index;break;}
    }
    if(lastValueIndex<0){
      setDraft((current)=>({...current,to:email}));
    }else{
      pieces[lastValueIndex]=` ${email}`;
      setDraft((current)=>({...current,to:pieces.join("").replace(/^\s+/,"")}));
    }
    setRecipientSuggestionsOpen(false);
  }

  useEffect(() => {
    void Promise.all([
      bridge.listWorkspace<MailTemplateItem>("template").catch(() => []),
      bridge.listWorkspace<ContentBlockItem>("content-block").catch(() => []),
    ]).then(([templateDocs,blockDocs])=>{
      setTemplates(templateDocs.map((document)=>document.payload));
      setContentBlocks(blockDocs.map((document)=>document.payload));
    });
  }, []);

  useEffect(()=>{
    let disposed=false;
    const loadDirectory=async()=>{
      const localDocs=await bridge.listWorkspace<ContactItem>("contact").catch(()=>[]);
      const local=localDocs.flatMap((document)=>{
        const contact=document.payload;
        const emails=(contact.emails?.length?contact.emails:[contact.email]).filter(Boolean);
        return emails.map((email)=>({name:contact.displayName||email,email,source:"contact" as const}));
      });

      let ldap:Array<{name:string;email:string;source:"ldap"}>=[];
      if(account?.ldapUrl?.trim()){
        const directory=await bridge.syncLdap(account.id).catch(()=>[]);
        ldap=directory.filter((item)=>item.email).map((item)=>({name:item.displayName||item.email,email:item.email,source:"ldap" as const}));
      }

      if(disposed) return;
      const seen=new Set<string>();
      setRecipientDirectory([...local,...ldap].filter((item)=>{
        const key=item.email.toLocaleLowerCase("pt-BR");
        if(seen.has(key)) return false;
        seen.add(key);
        return true;
      }));
    };
    void loadDirectory();
    return ()=>{disposed=true;};
  },[account?.id,account?.ldapUrl]);

  useLayoutEffect(() => {
    if(useManualEditor){
      const field=manualEditorRef.current;
      if(field&&activeEditorHost.current!==field){
        activeEditorHost.current=field;
        field.focus();
        field.setSelectionRange(field.value.length,field.value.length);
      }
      return;
    }
    const editor=editorRef.current;
    if(!editor||composingRef.current)return;
    const mounted=activeEditorHost.current!==editor;
    if(!mounted&&lastAppliedRichRevision.current===richHtmlRevision)return;
    activeEditorHost.current=editor;
    lastAppliedRichRevision.current=richHtmlRevision;
    // Only hydrate a newly mounted host or apply explicit external document edits.
    // Input/autosave/parent renders must never rewrite the native editing DOM or caret.
    const nextHtml=mounted&&pendingRichSelection.current&&manualText!==null
      ? plainTextToHtml(manualText)||"<br>"
      : messageHtml||"<br>";
    if(editor.innerHTML!==nextHtml){
      editor.innerHTML=nextHtml;
      editorSelection.current=null;
    }
    if(mounted){
      editor.focus();
      const pending=pendingRichSelection.current;
      pendingRichSelection.current=null;
      if(pending)selectPlainRange(editor,pending.start,pending.end);
      else placeComposeCaret(editor);
      rememberEditorSelection();
    }
  }, [messageHtml,manualText,useManualEditor,richHtmlRevision]);

  useEffect(() => {
    if (!account) return;
    if (!draft.fromAddress || !fromAddresses.includes(draft.fromAddress)) {
      setDraft((current)=>({...current,fromAddress:account.email}));
    }
  }, [account?.id,fromAddresses.join("|")]);

  useEffect(()=>{
    let disposed=false;
    if(!account){
      setSmimeIdentity(false);
      return;
    }
    void bridge.smimeIdentityStatus(account.id)
      .then((status)=>{if(!disposed)setSmimeIdentity(status.configured);})
      .catch(()=>{if(!disposed)setSmimeIdentity(false);});
    return ()=>{disposed=true;};
  },[account?.id]);

  useEffect(() => {
    let unlisten: (()=>void) | undefined;
    void getCurrentWebview().onDragDropEvent((event)=>{
      if (event.payload.type === "over") {
        setDraggingFiles(true);
      } else if (event.payload.type === "leave") {
        setDraggingFiles(false);
      } else if (event.payload.type === "drop") {
        setDraggingFiles(false);
        void stageFiles(event.payload.paths);
      }
    }).then((fn)=>{unlisten=fn;}).catch(()=>undefined);
    return ()=>unlisten?.();
  }, [draft.id,settings.maxAttachmentMb]);

  useEffect(()=>{
    return ()=>recognitionRef.current?.stop();
  },[]);

  function persistDraft(snapshot:ComposeDraft):Promise<WorkspaceDocument<ComposeDraft>> {
    lastDraftVersion.current=Math.max(Date.now(),lastDraftVersion.current+1);
    const document:WorkspaceDocument<ComposeDraft>={
      id:snapshot.id,kind:"draft",updatedAt:new Date(lastDraftVersion.current).toISOString(),payload:snapshot,
    };
    const write=draftWrites.current.catch(()=>undefined).then(()=>bridge.upsertWorkspace(document));
    draftWrites.current=write;
    return write;
  }

  useEffect(() => {
    if(finishedRef.current||closingRef.current)return;
    const timer=window.setTimeout(()=>{
      if(finishedRef.current||closingRef.current)return;
      void persistDraft(draft).catch(reason=>{if(!finishedRef.current&&!closingRef.current)setError(reason instanceof Error?reason.message:String(reason));});
    },450);
    return()=>window.clearTimeout(timer);
  },[draft]);

  async function saveAndClose() {
    if(busy||mergeBusy||closingRef.current||finishedRef.current)return;
    closingRef.current=true;
    setBusy(true);
    try{
      await persistDraft(draft);
      finishedRef.current=true;
      onClose();
    }catch(reason){
      closingRef.current=false;
      setError(reason instanceof Error?reason.message:String(reason));
      setBusy(false);
    }
  }

  function rememberEditorSelection(){
    const editor=editorRef.current;
    const selection=window.getSelection();
    if(editor&&selection?.rangeCount&&editor.contains(selection.getRangeAt(0).commonAncestorContainer)){
      editorSelection.current=selection.getRangeAt(0).cloneRange();
    }
  }

  function focusMessageEditor(){
    const field=manualEditorRef.current;
    if(field){field.focus();return;}
    const editor=editorRef.current;
    if(!editor)return;
    const selection=window.getSelection();
    const range=selection?.rangeCount&&editor.contains(selection.getRangeAt(0).commonAncestorContainer)
      ? selection.getRangeAt(0).cloneRange()
      : editorSelection.current;
    editor.focus();
    if(selection&&range&&editor.contains(range.commonAncestorContainer)){
      selection.removeAllRanges();
      selection.addRange(range);
    }else if(selection){
      const end=editor.ownerDocument.createRange();
      end.selectNodeContents(editor);
      end.collapse(false);
      selection.removeAllRanges();
      selection.addRange(end);
    }
  }

  function syncManualEditor(text:string){
    // Capture the complete native control value synchronously. Never reconstruct from a key.
    setDraft(current=>{
      const {footerHtml}=splitComposeHtml(current.bodyHtml);
      return {...current,bodyHtml:plainTextToHtml(text)+footerHtml,
        bodyText:footerHtml?[text.trimEnd(),composedPlainText(footerHtml).trimStart()].filter(Boolean).join("\n\n"):text};
    });
  }

  function insertManualText(text:string):boolean{
    const field=manualEditorRef.current;
    if(!field)return false;
    field.focus();
    field.setRangeText(text,field.selectionStart,field.selectionEnd,"end");
    syncManualEditor(field.value);
    return true;
  }

  function syncEditor() {
    const editor = editorRef.current;
    if (!editor||composingRef.current) return;
    rememberEditorSelection();
    // Capture the DOM now, not inside a deferred React state updater.
    const text=editor.innerText;
    const html=editor.innerHTML;
    setDraft(current=>{
      const {footerHtml}=splitComposeHtml(current.bodyHtml);
      return {...current,bodyHtml:html+footerHtml,
        bodyText:footerHtml?[text.trimEnd(),composedPlainText(footerHtml).trimStart()].filter(Boolean).join("\n\n"):text};
    });
  }

  function toggleDictation() {
    if(dictating){
      recognitionRef.current?.stop();
      setDictating(false);
      return;
    }

    const speechWindow=window as typeof window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const Constructor=speechWindow.SpeechRecognition??speechWindow.webkitSpeechRecognition;
    if(!Constructor){
      window.alert("Ditado por voz não está disponível neste sistema.");
      return;
    }

    const recognition=new Constructor();
    recognition.lang=settings.composeLanguage??"pt-BR";
    recognition.continuous=true;
    recognition.interimResults=false;
    recognition.onresult=(event)=>{
      let transcript="";
      for(let index=0;index<event.results.length;index+=1){
        const result=event.results[index];
        if(result?.isFinal) transcript+=result[0]?.transcript??"";
      }
      const text=transcript.trim();
      if(!text) return;
      if(insertManualText(`${text} `))return;
      if(draft.mode==="rich"){
        focusMessageEditor();
        document.execCommand("insertText",false,`${text} `);
        syncEditor();
      }else{
        setDraft((current)=>({...current,bodyText:`${current.bodyText}${current.bodyText&&!/\s$/.test(current.bodyText)?" ":""}${text} `}));
      }
    };
    recognition.onerror=()=>setDictating(false);
    recognition.onend=()=>setDictating(false);
    recognitionRef.current=recognition;
    recognition.start();
    setDictating(true);
  }

  function format(command: string, value?: string) {
    const field=manualEditorRef.current;
    if(field){
      pendingRichSelection.current={start:field.selectionStart,end:field.selectionEnd};
      // Mount rich editor before applying the requested formatting to the same selection.
      flushSync(()=>setForceRichEditor(true));
    }
    focusMessageEditor();
    document.execCommand(command, false, value);
    syncEditor();
  }

  function insertSignature(signatureId: string) {
    const signature=accountSignatures.find(item=>item.id===signatureId);
    if(!signature)return;
    setRichHtmlRevision(current=>current+1);
    setDraft(current=>{
      const html=replaceManagedSignature(current.bodyHtml||plainTextToHtml(current.bodyText),signature);
      return {...current,bodyHtml:html,bodyText:composedPlainText(html),mode:"rich"};
    });
  }

  async function addLink() {
    const url = window.prompt("URL do link");
    if (!url?.trim()) return;
    const normalized = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    format("createLink", normalized);
  }

  async function stageFiles(sources: string[]) {
    if (sources.length === 0) return;
    setError("");
    cancelUploadRef.current=false;
    const added:QueuedAttachment[]=[];
    try {
      const perFile = settings.maxAttachmentMb ?? 25;
      for(let index=0;index<sources.length;index+=1){
        if(cancelUploadRef.current) break;
        const source=sources[index];
        const name=source.split(/[\\/]/).pop()||`arquivo ${index+1}`;
        setUploadProgress({done:index,total:sources.length,name});
        const staged=await bridge.stageAttachments(draft.id,[source],perFile,Math.min(perFile*4,500));
        added.push(...staged);
        setUploadProgress({done:index+1,total:sources.length,name});
      }
      if(added.length){
        setDraft((current)=>({...current,attachments:[...current.attachments,...added]}));
      }
      if(cancelUploadRef.current){
        setError("Upload de anexos cancelado. Os arquivos já concluídos foram mantidos.");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setUploadProgress(null);
      cancelUploadRef.current=false;
    }
  }

  async function pickAttachments() {
    const selected = await open({ multiple: true, directory: false });
    const sources = Array.isArray(selected) ? selected : selected ? [selected] : [];
    await stageFiles(sources);
  }

  async function pickInlineImage() {
    if(draft.mode!=="rich") return;
    const selected=await open({
      multiple:false,
      directory:false,
      filters:[{name:"Imagem",extensions:["png","jpg","jpeg","gif","webp"]}],
    });
    if(!selected||Array.isArray(selected)) return;
    setError("");
    try{
      const [staged]=await bridge.stageAttachments(draft.id,[selected],settings.maxAttachmentMb??25,Math.min((settings.maxAttachmentMb??25)*4,500));
      if(!staged) return;
      const contentId=`seven-${crypto.randomUUID()}`;
      const inline={...staged,inline:true,contentId};
      setDraft((current)=>({...current,attachments:[...current.attachments,inline]}));
      const safeName=staged.name.replace(/[&<>"']/g,(char)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]??char));
      format("insertHTML",`<img src="cid:${contentId}" alt="${safeName}" style="max-width:100%;height:auto"><br>`);
    }catch(reason){
      setError(reason instanceof Error?reason.message:String(reason));
    }
  }

  function insertTable() {
    if (draft.mode !== "rich") return;
    format("insertHTML", '<table border="1" cellpadding="6" cellspacing="0"><tbody><tr><td>&nbsp;</td><td>&nbsp;</td></tr><tr><td>&nbsp;</td><td>&nbsp;</td></tr></tbody></table><p><br></p>');
  }

  function insertEmoji() {
    const emoji = window.prompt("Emoji para inserir", "🙂")?.trim();
    if (!emoji) return;
    if(insertManualText(emoji))return;
    if (draft.mode === "rich") {
      format("insertText", emoji);
    } else {
      setDraft((current)=>({...current,bodyText:`${current.bodyText}${emoji}`}));
    }
  }

  function insertMention() {
    const query=window.prompt("Nome ou e-mail para mencionar")?.trim();
    if(!query) return;
    const needle=query.toLocaleLowerCase("pt-BR");
    const match=recipientDirectory.find((item)=>
      item.email.toLocaleLowerCase("pt-BR")===needle||
      item.email.toLocaleLowerCase("pt-BR").includes(needle)||
      item.name.toLocaleLowerCase("pt-BR").includes(needle)
    );
    const name=(match?.name||query).replace(/[<>]/g,"").trim();
    const email=(match?.email||query).replace(/[\r\n<>"']/g,"").trim();
    if(!email.includes("@")){
      window.alert("Escolha um contato ou informe um e-mail válido.");
      return;
    }
    if(draft.mode==="rich"){
      const safeName=name.replace(/&/g,"&amp;").replace(/"/g,"&quot;");
      const safeEmail=email.replace(/&/g,"&amp;").replace(/"/g,"&quot;");
      format("insertHTML",`<a href="mailto:${safeEmail}" data-seven-mention="${safeEmail}">@${safeName}</a>&nbsp;`);
    }else{
      setDraft((current)=>({...current,bodyText:`${current.bodyText}${current.bodyText&&!/\s$/.test(current.bodyText)?" ":""}@${name} <${email}> `}));
    }
  }

  function useTemplate(id: string) {
    const template = templates.find((item)=>item.id===id);
    if (!template) return;
    setRichHtmlRevision(current=>current+1);
    setDraft(current=>{
      const currentParts=splitComposeHtml(current.bodyHtml);
      const templateParts=splitComposeHtml(template.bodyHtml||plainTextToHtml(template.bodyText));
      const html=templateParts.messageHtml+(currentParts.footerHtml||templateParts.footerHtml);
      return {...current,subject:template.subject,bodyText:composedPlainText(html),bodyHtml:html,mode:"rich"};
    });
  }

  function insertContentBlock(id: string) {
    const block = contentBlocks.find((item)=>item.id===id);
    if (!block) return;
    setRichHtmlRevision(current=>current+1);
    setDraft(current=>{
      const {messageHtml,footerHtml}=splitComposeHtml(current.bodyHtml);
      const html=messageHtml+(composedPlainText(messageHtml).trim()?"<br><br>":"")+(block.bodyHtml||plainTextToHtml(block.bodyText))+footerHtml;
      return {...current,bodyText:composedPlainText(html),bodyHtml:html,mode:"rich"};
    });
  }

  function recipientsValid(raw: string): boolean {
    const values = raw.split(/[;,]/).map((value)=>value.trim()).filter(Boolean);
    return values.every((value)=>/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value.replace(/^.*<([^>]+)>$/,"$1")));
  }

  async function pickMergeCsv(){
    if(draft.attachments.length>0){
      setError("Mala direta com anexos ainda não é permitida neste modo. Remova os anexos antes de criar o lote.");
      return;
    }
    const selected=await open({
      multiple:false,
      directory:false,
      filters:[{name:"Lista CSV",extensions:["csv"]}],
    });
    if(!selected||Array.isArray(selected)) return;
    const raw=await bridge.readTextFile(selected);
    const parsed=parseMergeCsv(raw);
    if(parsed.headers.length===0||parsed.rows.length===0){
      setError("O CSV não possui cabeçalho e linhas válidas.");
      return;
    }
    if(parsed.rows.length>500){
      setError("A mala direta aceita no máximo 500 destinatários por lote.");
      return;
    }
    const emailHeader=parsed.headers.find((header)=>/^(e-?mail|email_address|correo)$/i.test(header))
      ?? parsed.headers.find((header)=>header.toLowerCase().includes("mail"))
      ?? parsed.headers[0];
    setMergeHeaders(parsed.headers);
    setMergeRows(parsed.rows);
    setMergeEmailColumn(emailHeader);
    setMergeFileName(selected.split(/[\\/]/).pop()??"lista.csv");
    setError("");
  }

  async function queueMailMerge(){
    if(!account||mergeBusy||mergeRows.length===0||!mergeEmailColumn) return;
    if(draft.attachments.length>0){
      setError("Remova os anexos antes de enviar mala direta.");
      return;
    }
    const validRows=mergeRows.filter((row)=>/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(row[mergeEmailColumn]??""));
    if(validRows.length===0){
      setError("Nenhum endereço válido foi encontrado na coluna selecionada.");
      return;
    }
    if(!window.confirm(`Enfileirar ${validRows.length} mensagens personalizadas? Cada destinatário receberá uma mensagem separada.`)) return;

    setMergeBusy(true);
    setError("");
    try{
      const now=Date.now();
      for(let index=0;index<validRows.length;index+=1){
        const row=validRows[index];
        const id=crypto.randomUUID();
        const sendAt=new Date(now+index*350).toISOString();
        await bridge.queueOperation({
          id,
          kind:"send",
          accountId:account.id,
          createdAt:new Date().toISOString(),
          attempts:0,
          payload:{
            fromAddress:draft.fromAddress||account.email,
            to:row[mergeEmailColumn],
            cc:"",
            bcc:"",
            subject:mergeFields(draft.subject,row),
            bodyText:mergeFields(draft.bodyText,row),
            bodyHtml:draft.mode==="rich"?sanitizeOutgoingHtml(mergeFields(draft.bodyHtml,row)):"",
            attachments:[],
            priority:draft.priority??"normal",
            requestReadReceipt:Boolean(draft.requestReadReceipt),
            requestDeliveryReceipt:Boolean(draft.requestDeliveryReceipt),
            smimeSign:Boolean(draft.smimeSign),
            smimeEncrypt:Boolean(draft.smimeEncrypt),
            disallowReactions:Boolean(draft.disallowReactions),
            sendAt,
          },
        });
      }
      setShowMerge(false);
      setMergeRows([]);
      setMergeHeaders([]);
      setMergeFileName("");
      window.alert(`${validRows.length} mensagens foram adicionadas à fila local.`);
      void bridge.flushOutbox().catch(()=>undefined);
    }catch(reason){
      setError(reason instanceof Error?reason.message:String(reason));
    }finally{
      setMergeBusy(false);
    }
  }

  async function discard() {
    if(busy||mergeBusy||closingRef.current||finishedRef.current||!window.confirm("Descartar este rascunho?"))return;
    closingRef.current=true;
    setBusy(true);
    try{
      await draftWrites.current.catch(()=>undefined);
      await bridge.deleteWorkspace("draft",draft.id);
      finishedRef.current=true;
      await bridge.cancelOperation(draft.id).catch(()=>false);
      onClose();
    }catch(reason){
      closingRef.current=false;
      setError(reason instanceof Error?reason.message:String(reason));
      setBusy(false);
    }
  }

  async function queueSend() {
    if (!account || busy || !draft.to.trim()) return;

    if (!recipientsValid(draft.to) || (draft.cc.trim()&&!recipientsValid(draft.cc)) || (draft.bcc.trim()&&!recipientsValid(draft.bcc))) {
      setError("Revise os destinatários: há um endereço de e-mail inválido.");
      return;
    }
    if (settings.confirmBeforeSend && !window.confirm("Enviar esta mensagem?")) return;
    if (!draft.subject.trim() && !window.confirm("O assunto está vazio. Enviar mesmo assim?")) return;

    const mentionsAttachment = /\b(anex(?:o|os|ei|ado|ados|ar)|attach(?:ed|ment|ments)?)\b/i.test(
      `${draft.subject} ${draft.bodyText}`,
    );
    if (mentionsAttachment && !draft.attachments.some(attachment=>!attachment.inline) && !window.confirm("A mensagem menciona anexo, mas nenhum arquivo foi adicionado. Enviar mesmo assim?")) {
      return;
    }

    if(draft.smimeSign&&!smimeIdentity){
      setError("Configure uma identidade S/MIME para esta conta antes de assinar.");
      return;
    }
    if(draft.smimeEncrypt){
      const recipients=[draft.to,draft.cc,draft.bcc]
        .flatMap((value)=>value.split(/[;,]/))
        .map((value)=>value.trim().replace(/^.*<([^>]+)>.*$/,"$1"))
        .filter((value)=>value.includes("@"));
      const missing:string[]=[];
      for(const email of [...new Set(recipients)]){
        if(!(await bridge.hasSmimeRecipientCertificate(email).catch(()=>false))) missing.push(email);
      }
      if(missing.length){
        setError(`Faltam certificados S/MIME para: ${missing.join(", ")}`);
        return;
      }
    }

    setBusy(true);
    setError("");

    try {
      const explicitSchedule = draft.sendAt ? new Date(draft.sendAt) : null;
      const now = Date.now();
      const delayMs = settings.sendDelaySeconds * 1000;
      const effectiveSendAt =
        explicitSchedule && Number.isFinite(explicitSchedule.getTime()) && explicitSchedule.getTime() > now
          ? explicitSchedule
          : new Date(now + delayMs);

      const bodyHtml = draft.mode === "rich" ? sanitizeOutgoingHtml(draft.bodyHtml) : "";
      const bodyText = draft.bodyText.trim();

      await bridge.queueOperation({
        id: draft.id,
        kind: "send",
        accountId: account.id,
        createdAt: new Date().toISOString(),
        attempts: 0,
        payload: {
          fromAddress: draft.fromAddress || account.email,
          to: draft.to.trim(),
          cc: draft.cc.trim(),
          bcc: draft.bcc.trim(),
          subject: draft.subject,
          bodyText,
          bodyHtml,
          attachments: draft.attachments.filter(attachment=>!attachment.inline||(attachment.contentId&&bodyHtml.includes(`cid:${attachment.contentId}`))),
          priority: draft.priority ?? "normal",
          requestReadReceipt: Boolean(draft.requestReadReceipt),
          requestDeliveryReceipt: Boolean(draft.requestDeliveryReceipt),
          smimeSign: Boolean(draft.smimeSign),
          smimeEncrypt: Boolean(draft.smimeEncrypt),
          disallowReactions: Boolean(draft.disallowReactions),
          sendAt: effectiveSendAt.toISOString(),
        },
      });

      finishedRef.current = true;
      await draftWrites.current.catch(()=>undefined);
      await bridge.deleteWorkspace("draft", draft.id).catch(() => undefined);

      const isExplicitlyScheduled =
        explicitSchedule !== null &&
        Number.isFinite(explicitSchedule.getTime()) &&
        explicitSchedule.getTime() > now + Math.max(delayMs, 1000);

      onQueued({
        id: draft.id,
        accountId: account.id,
        sendAt: effectiveSendAt.toISOString(),
        canUndo: !isExplicitlyScheduled && settings.sendDelaySeconds > 0,
      });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop composer-backdrop" onMouseDown={()=>void saveAndClose()}>
      <section className={draggingFiles?"modal compose-modal composer-pro dragging-files":"modal compose-modal composer-pro"} role="dialog" aria-modal="true" aria-labelledby="composer-title" onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event)=>event.stopPropagation()}>
        {draggingFiles&&<div className="composer-drop-overlay"><Icon name="paperclip" size={28}/><b>Solte para anexar</b></div>}
        <header className="modal-header compact-header">
          <div>
            <span className="eyebrow">NOVA MENSAGEM</span>
            <h2 id="composer-title">Escrever e-mail</h2>
          </div>
          <div className="composer-header-actions">
            <span className="draft-state"><i /> Rascunho salvo localmente</span>
            <button className="icon-button" onClick={()=>void saveAndClose()} disabled={busy} aria-label="Salvar e fechar"><Icon name="x" /></button>
          </div>
        </header>

        <div className="composer-content">
        <div className="composer-envelope">
          <button type="button" className="primary composer-send" disabled={!account || !draft.to.trim() || busy} onClick={() => void queueSend()}>
            <Icon name="send" size={22} /> {busy ? "Preparando..." : draft.sendAt ? "Agendar" : "Enviar"}
          </button>
        <div className="compose-fields composer-fields">
          <label>
            <span>De</span>
            <div className="composer-from-row">
              <select
                value={account?.id ?? ""}
                onChange={(event) => {
                  const next=accounts.find((item)=>item.id===event.target.value);
                  if(!next)return;
                  const nextSignature=defaultSignature(signatures,next.id,draft.bodyHtml.includes("data-seven-quote"));
                  setRichHtmlRevision(current=>current+1);
                  setDraft(current=>{
                    const html=replaceManagedSignature(current.bodyHtml||plainTextToHtml(current.bodyText),nextSignature);
                    return {...current,accountId:next.id,fromAddress:next.email,bodyHtml:html,bodyText:composedPlainText(html),mode:"rich"};
                  });
                }}
                disabled={accounts.length === 0}
              >
                {accounts.map((item) => <option value={item.id} key={item.id}>{item.displayName}</option>)}
              </select>
              <select value={draft.fromAddress || account?.email || ""} onChange={(event)=>setDraft((current)=>({...current,fromAddress:event.target.value}))} aria-label="Endereço remetente">
                {fromAddresses.map((address)=><option key={address} value={address}>{address}</option>)}
              </select>
            </div>
          </label>
          <label className="recipient-field">
            <span>Para</span>
            <input value={draft.to} onFocus={()=>setRecipientSuggestionsOpen(true)} onChange={(event) => {setDraft((current) => ({ ...current, to: event.target.value }));setRecipientSuggestionsOpen(true);}} placeholder="destinatario@dominio.com" autoComplete="off" />
            {recipientSuggestionsOpen&&recipientSuggestions.length>0&&<div className="recipient-suggestions" role="listbox">
              {recipientSuggestions.map((item)=><button type="button" key={item.email} onMouseDown={(event)=>event.preventDefault()} onClick={()=>chooseRecipient(item.email)}>
                <span className="avatar">{item.name[0]?.toUpperCase()||"@"}</span>
                <span><b>{item.name}</b><small>{item.email}</small></span>
                <em>{item.source==="ldap"?"Diretório":"Contato"}</em>
              </button>)}
            </div>}
          </label>
          {(showCc||Boolean(draft.cc.trim())) && <label><span>CC</span><input value={draft.cc} onChange={(event) => setDraft((current) => ({ ...current, cc: event.target.value }))} placeholder="copia@dominio.com" /></label>}
          {(showBcc||Boolean(draft.bcc.trim())) && <label><span>CCO</span><input value={draft.bcc} onChange={(event) => setDraft((current) => ({ ...current, bcc: event.target.value }))} placeholder="copia.oculta@dominio.com" /></label>}
          <label>
            <span>Assunto</span>
            <input value={draft.subject} onChange={(event) => setDraft((current) => ({ ...current, subject: event.target.value }))} placeholder="Assunto" />
          </label>
        </div>
        </div>

          <div className={`composer-editor-shell${footerHtml?" has-managed-footer":""}`} onMouseDown={(event)=>{if(event.target===event.currentTarget){event.preventDefault();focusMessageEditor();}}}>
          {useManualEditor?<textarea
            ref={manualEditorRef}
            className="editor manual-editor"
            value={manualText??""}
            onChange={event=>syncManualEditor(event.currentTarget.value)}
            onFocus={()=>setRecipientSuggestionsOpen(false)}
            spellCheck
            lang={settings.composeLanguage??"pt-BR"}
            autoCorrect={settings.autoCorrectEnabled?"on":"off"}
            autoCapitalize={settings.autoCapitalizeEnabled?"sentences":"off"}
            aria-label="Corpo da mensagem"
            placeholder="Escreva sua mensagem..."
          />:<>
          <span className="composer-editor-placeholder" hidden={Boolean(messageHtml&&messageHtml!=="<br>"&&messageHtml!=="<div><br></div><div><br></div>")} aria-hidden="true">Escreva sua mensagem...</span>
          <div
            ref={editorRef}
            className="editor rich-editor"
            contentEditable={true}
            tabIndex={0}
            suppressContentEditableWarning
            spellCheck
            lang={settings.composeLanguage??"pt-BR"}
            autoCorrect={settings.autoCorrectEnabled?"on":"off"}
            autoCapitalize={settings.autoCapitalizeEnabled?"sentences":"off"}
            role="textbox"
            aria-label="Corpo da mensagem"
            aria-multiline="true"
            aria-placeholder="Escreva sua mensagem..."
            onFocus={()=>setRecipientSuggestionsOpen(false)}
            onInput={syncEditor}
            onCompositionStart={()=>{composingRef.current=true;}}
            onCompositionEnd={()=>{composingRef.current=false;syncEditor();}}
            onBlur={rememberEditorSelection}
            onMouseUp={rememberEditorSelection}
            onKeyUp={rememberEditorSelection}
          />
          </>}
          {footerHtml&&<div className="composer-managed-footer" aria-label="Assinatura e histórico da mensagem" dangerouslySetInnerHTML={{__html:safeFooterHtml}}/>}
          </div>


        {linkPreview&&<div className="composer-link-preview"><span className="link-preview-glyph">↗</span><div><b>{linkPreview.host}</b><small>{linkPreview.path||"/"}</small><code>{linkPreview.href}</code></div></div>}

                {draft.attachments.length > 0 && (
          <div className="attachment-strip">
            {draft.attachments.map((attachment, index) => (
              <div className="attachment-chip" key={`${attachment.path}-${index}`}>
                <Icon name="paperclip" size={15} />
                <span><b>{attachment.name}</b><small>{humanSize(attachment.size)}{attachment.inline?" · imagem no corpo":""}</small></span>
                <button
                  className="icon-button"
                  aria-label={`Remover ${attachment.name}`}
                  onClick={() => {setRichHtmlRevision(current=>current+1);setDraft((current) => {
                    const html=document.createElement("template");html.innerHTML=current.bodyHtml;
                    if(attachment.inline&&attachment.contentId)html.content.querySelectorAll("img").forEach(image=>{if(image.getAttribute("src")===`cid:${attachment.contentId}`)image.remove();});
                    return {...current,bodyHtml:html.innerHTML,bodyText:composedPlainText(html.innerHTML),attachments:current.attachments.filter((_,itemIndex)=>itemIndex!==index)};
                  });}}
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        {showMerge&&<div className="mail-merge-panel">
          <header><div><span className="eyebrow">MALA DIRETA</span><b>Envio personalizado por CSV</b></div><button className="icon-button" onClick={()=>setShowMerge(false)}><Icon name="x" size={14}/></button></header>
          <p>Use placeholders como <code>{"{{nome}}"}</code> ou <code>{"{{empresa}}"}</code> no assunto e no corpo da mensagem.</p>
          <div className="mail-merge-controls">
            <button className="secondary" onClick={()=>void pickMergeCsv()}><Icon name="upload" size={14}/>{mergeFileName||"Selecionar CSV"}</button>
            {mergeHeaders.length>0&&<label><span>Coluna de e-mail</span><select value={mergeEmailColumn} onChange={(event)=>setMergeEmailColumn(event.target.value)}>{mergeHeaders.map((header)=><option key={header} value={header}>{header}</option>)}</select></label>}
            {mergeRows.length>0&&<span className="merge-count"><b>{mergeRows.length}</b> linhas</span>}
            <button className="primary" disabled={mergeRows.length===0||!mergeEmailColumn||mergeBusy} onClick={()=>void queueMailMerge()}>{mergeBusy?"Enfileirando...":"Criar lote"}</button>
          </div>
          {mergeHeaders.length>0&&<small>Campos disponíveis: {mergeHeaders.map((header)=>`{{${header}}}`).join(" · ")}</small>}
        </div>}

        {showSchedule && (
          <div className="schedule-row">
            <Icon name="clock" size={16} />
            <label>
              <span>Enviar em</span>
              <input
                type="datetime-local"
                value={draft.sendAt ?? ""}
                min={new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)}
                onChange={(event) => setDraft((current) => ({ ...current, sendAt: event.target.value || undefined }))}
              />
            </label>
            {draft.sendAt && <button className="ghost" onClick={() => setDraft((current) => ({ ...current, sendAt: undefined }))}>Limpar</button>}
          </div>
        )}

        {uploadProgress&&<div className="attachment-upload-progress">
          <div><span><b>{uploadProgress.done}/{uploadProgress.total}</b> {uploadProgress.name}</span><small>{Math.round((uploadProgress.done/uploadProgress.total)*100)}%</small></div>
          <progress max={uploadProgress.total} value={uploadProgress.done}/>
          <button className="secondary" onClick={()=>{cancelUploadRef.current=true;}}>Cancelar upload</button>
        </div>}
        {error && <div className="form-error composer-error" role="alert">{error}</div>}
        </div>

        <footer className="compose-footer composer-footer">
          <div className="composer-options" role="group" aria-label="Opções de envio">
            <button className="icon-button attachment-button" title="Anexar arquivo" onClick={() => void pickAttachments()}><Icon name="paperclip" /></button>
            <button className={dictating?"icon-button active":"icon-button"} title={dictating?"Parar ditado":"Ditado por voz"} onClick={toggleDictation}><Icon name="mic"/></button>
            <details className="composer-advanced">
              <summary>Mais opções</summary>
              <div className="composer-advanced-options">
                <label className="composer-mini-check" title="Remova os endereços antes de ocultar o campo"><input type="checkbox" checked={showCc||Boolean(draft.cc.trim())} disabled={Boolean(draft.cc.trim())} onChange={(event)=>setShowCc(event.target.checked)}/> Mostrar CC</label>
                <label className="composer-mini-check" title="Remova os endereços antes de ocultar o campo"><input type="checkbox" checked={showBcc||Boolean(draft.bcc.trim())} disabled={Boolean(draft.bcc.trim())} onChange={(event)=>setShowBcc(event.target.checked)}/> Mostrar CCO</label>
            {accountSignatures.length > 0 && <select className="signature-picker" aria-label="Inserir assinatura" defaultValue="" onChange={(event) => { if (event.target.value) insertSignature(event.target.value); event.currentTarget.value = ""; }}><option value="">Assinatura</option>{accountSignatures.map((signature) => <option key={signature.id} value={signature.id}>{signature.name}{signature.isDefault ? " · padrão" : ""}</option>)}</select>}
            {templates.length>0&&<select className="signature-picker" aria-label="Aplicar modelo" defaultValue="" onChange={(event)=>{if(event.target.value)useTemplate(event.target.value);event.currentTarget.value="";}}><option value="">Modelo</option>{templates.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select>}
            {contentBlocks.length>0&&<select className="signature-picker" aria-label="Inserir bloco" defaultValue="" onChange={(event)=>{if(event.target.value)insertContentBlock(event.target.value);event.currentTarget.value="";}}><option value="">Bloco</option>{contentBlocks.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select>}
            <select className="signature-picker" value={draft.priority??"normal"} onChange={(event)=>setDraft((current)=>({...current,priority:event.target.value as ComposeDraft["priority"]}))} aria-label="Prioridade"><option value="low">Baixa</option><option value="normal">Normal</option><option value="high">Alta</option></select>
            <button className={showSchedule ? "ghost active" : "ghost"} onClick={() => setShowSchedule((value) => !value)}><Icon name="clock" size={15} /> Programar</button>
            <button className={showMerge?"ghost active":"ghost"} onClick={()=>setShowMerge((value)=>!value)}><Icon name="people" size={15}/> Mala direta</button>
            <label className="composer-mini-check"><input type="checkbox" checked={Boolean(draft.requestReadReceipt)} onChange={(event)=>setDraft((current)=>({...current,requestReadReceipt:event.target.checked}))}/> Recibo leitura</label>
            <label className="composer-mini-check"><input type="checkbox" checked={Boolean(draft.requestDeliveryReceipt)} onChange={(event)=>setDraft((current)=>({...current,requestDeliveryReceipt:event.target.checked}))}/> Recibo entrega</label>
            <label className="composer-mini-check"><input type="checkbox" disabled={!smimeIdentity} checked={Boolean(draft.smimeSign)} onChange={(event)=>setDraft((current)=>({...current,smimeSign:event.target.checked}))}/> Assinar S/MIME</label>
            <label className="composer-mini-check"><input type="checkbox" checked={Boolean(draft.smimeEncrypt)} onChange={(event)=>setDraft((current)=>({...current,smimeEncrypt:event.target.checked}))}/> Criptografar S/MIME</label>
            <label className="composer-mini-check" title="Exchange Online e clientes compatíveis respeitam esta política quando suportada pelo provedor"><input type="checkbox" checked={Boolean(draft.disallowReactions)} onChange={(event)=>setDraft((current)=>({...current,disallowReactions:event.target.checked}))}/> Bloquear reações</label>
              </div>
            <details className="composer-format-menu">
              <summary>Formatação</summary>
              <div className="composer-format-options" role="group" aria-label="Formatação da mensagem">
            <button type="button" aria-label="Negrito" onClick={() => format("bold")}><b>B</b></button>
            <button type="button" aria-label="Itálico" onClick={() => format("italic")}><i>I</i></button>
            <button type="button" aria-label="Sublinhado" onClick={() => format("underline")}><u>U</u></button>
            <button type="button" aria-label="Tachado" onClick={() => format("strikeThrough")}><s>S</s></button>
            
            <button type="button" onClick={() => format("insertUnorderedList")}>• Lista</button>
            <button type="button" onClick={() => format("insertOrderedList")}>1. Lista</button>
            <button type="button" onClick={() => format("outdent")}>← Recuo</button>
            <button type="button" onClick={() => format("indent")}>Recuo →</button>
            <button type="button" onClick={() => format("justifyLeft")}>← Texto</button>
            <button type="button" onClick={() => format("justifyCenter")}>↔ Texto</button>
            <button type="button" onClick={() => format("justifyRight")}>Texto →</button>
            
            <button type="button" onClick={() => void addLink()}>Link</button>
            <button type="button" onClick={() => void pickInlineImage()}>Imagem</button>
            <button type="button" onClick={insertTable}>Tabela</button>
            <button type="button" onClick={insertEmoji}>Emoji</button>
            <button type="button" onClick={insertMention}>@ Menção</button>
            <button type="button" onClick={() => format("removeFormat")}>Limpar</button>
            {!useManualEditor&&manualText!==null&&<button type="button" onClick={()=>setForceRichEditor(false)}>Digitação simples</button>}
        </div>
            </details>
            <span className="send-delay">{settings.sendDelaySeconds > 0 ? `Desfazer por ${settings.sendDelaySeconds}s` : "Envio imediato"}</span>
            </details>
          </div>
          <div className="composer-actions" role="group" aria-label="Ações da mensagem">
            <button className="danger-ghost" onClick={() => void discard()}>Descartar</button>
            <button className="secondary" disabled={busy} onClick={()=>void saveAndClose()}>Salvar e fechar</button>
          </div>
        </footer>
      </section>
    </div>
  );
}
