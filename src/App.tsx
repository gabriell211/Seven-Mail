import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { applyTheme, nextTheme, resolveTheme } from "./lib/theme";
import { listen } from "@tauri-apps/api/event";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { open, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { disable as disableAutostart, enable as enableAutostart } from "@tauri-apps/plugin-autostart";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon, type IconName } from "./icons";
import { bridge, subscribeOutbox } from "./lib/bridge";
import { feedbackFromResult, sameFeedback, summarizeQueue, type TransferFeedback } from "./lib/mail-transfer";
import { createMailboxScheduler, nextMailboxDelay, replaceAccountSnapshot, type SyncPriority } from "./lib/mailbox-scheduler";
import { GeminiPanel,GeminiMark } from "./components/GeminiPanel";
import { GeminiConnectionDialog } from "./components/GeminiConnectionDialog";
import { PersistentCalendarView, PersistentNotesView, PersistentPeopleView, PersistentRulesView, PersistentTasksView } from "./components/WorkspaceViews";
import { CloudPanel } from "./components/CloudPanel";
import { AccountsPanel } from "./components/AccountsPanel";
import { SignaturesPanel } from "./components/SignaturesPanel";
import { defaultSignature,managedSignatureHtml,signatureTextHtml } from "./lib/signatures";
import { SmimePanel } from "./components/SmimePanel";
import { CorporatePoliciesPanel } from "./components/CorporatePoliciesPanel";
import { MessageDetailsModal, SenderPoliciesPanel } from "./components/AdvancedMailPanels";
import { ComposerAssetsPanel } from "./components/ComposerAssetsPanel";
import { ProfilesPanel } from "./components/ProfilesPanel";
import { ExtensionsPanel } from "./components/ExtensionsPanel";
import { SafeMessageBody } from "./components/SafeMessageBody";
import { sanitizeImportedDraftHtml } from "./lib/mail-html-policy";
import { ReceivedAttachments } from "./components/ReceivedAttachments";
import { ReadingAssist } from "./components/ReadingAssist";
import { VirtualList } from "./components/VirtualList";
import { BrandLogo } from "./components/BrandLogo";
import { ProviderSelector } from "./components/ProviderSelector";
import { AccountSwitcher } from "./components/AccountSwitcher";
import { CommandMenu } from "./components/CommandMenu";
import { AccountFolderSection } from "./components/AccountFolderSection";
import { countUnreadByFolder, isUnreadMessage, mailboxMessages, readExpandedMailboxes } from "./lib/mailbox-navigation";
import { messageKey, findSelectedMessage, resolveMessageFocus, selectionAfterAction, type MessageFocus, type MessageIdentity } from "./lib/message-selection";
import { ConnectionError } from "./components/ConnectionError";
import { SettingsAbout } from "./components/SettingsAbout";
import { SettingsNavigation, AppearanceSettings, type SettingsCategory } from "./components/SettingsNavigation";
import { DesktopMenu } from "./components/DesktopMenu";
import { applyAccent } from "./lib/accent-theme";
import { LaunchScreen } from "./components/LaunchScreen";
import { revealNativeStartup } from "./lib/native-startup-window";
import { AppLockScreen } from "./components/AppLockScreen";
import { QuickNotificationStack } from "./components/QuickNotificationStack";
import { UpdateBanner, type UpdateInfo } from "./components/UpdateBanner";
import { Composer, type ComposeDraft, type QueuedSendInfo } from "./components/Composer";
import { notifyCalendarReminder, notifyNewMessages, notifyTaskReminder } from "./lib/notifications";
import { parseMailToastLink } from "./lib/mail-toast";
import { freshNotificationMessages, recentNotificationMessages } from "./lib/notification-policy";
import { pullCloudAccounts, pullCloudMessages, pushCloudAccount, pushCloudAccounts, pushCloudDocument, pushCloudMessage, pushCloudMessages, syncCloudMessageTombstones } from "./lib/neon";
import { syncWorkspaceCollection } from "./lib/workspace-sync";
import { matchesMailQuery, quickFilterFolder, type InboxTab, type MailQuickFilter } from "./lib/mail-search";
import { pendingRulesForMessage } from "./lib/rules";
import { takePendingOAuth } from "./lib/oauth-client";
import { setApplicationLocale } from "./lib/i18n";
import { contactsFromVcard, eventInvitationToIcs, eventsFromIcs, messageToEml, safeExportName } from "./lib/interchange";
import type { AccountProfile, AppSection, AppSettings, CalendarEvent, CalendarListItem, CategoryItem, ContactItem, MailFolder, MailMessage, MailTemplateItem, ProfileItem, ProviderSettings, RuleItem, RuntimeInfo, SavedSearchItem, SignatureItem, TaskItem, WorkspaceDocument, WorkspaceKind } from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  readingPane: "right",
  compact: false,
  previewLines: 2,
  markReadDelayMs: 1200,
  confirmBeforeDelete: true,
  confirmBeforeSend: false,
  startWithSystem: false,
  minimizeToTray: true,
  sendDelaySeconds: 10,
  notificationsEnabled: false,
  syncIntervalMinutes: 5,
  autoUpdateEnabled: true,
  focusInboxEnabled: true,
  mailPageSize: 50,
  maxAttachmentMb: 25,
  openNextAfterDelete: true,
  showSenderPhotos: true,
  blockedSenders: [],
  trustedSenders: [],
  blockedDomains: [],
  favoriteFolders: {},
  folderOrder: {},
  fontSize: "medium",
  uiScale: 1,
  highContrast: false,
  reduceMotion: false,
  closeBehavior: "tray",
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  ignoredConversationKeys: [],
  cleanupSenders: {},
  autoReplyEnabled: false,
  autoReplySubject: "Resposta automática",
  autoReplyBody: "",
  autoForwardEnabled: false,
  autoForwardAddress: "",
  quickActions: ["archive","flag","read"],
  conditionalMailRules: [],
  autoCorrectEnabled: true,
  autoCapitalizeEnabled: true,
  composeLanguage: "pt-BR",
  customDictionary: [],
  connectionTimeoutSeconds: 30,
  localRetentionDays: 90,
  maxConcurrentSyncs: 2,
  batterySaverEnabled: false,
  memorySaverEnabled: false,
  autoDeclineConflicts: false,
  blockRemoteContent: true,
  remoteContentAllowedSenders: [],
  warnSuspiciousLinks: true,
  appLockEnabled: false,
  appLockMinutes: 5,
  locale: "pt-BR",
  dateFormat: "short",
  timeFormat: "24",
  firstDayOfWeek: 0,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  secondaryTimezones: [],
  workDays: [1,2,3,4,5],
  workHours: {
    "1":{start:"08:00",end:"18:00"},
    "2":{start:"08:00",end:"18:00"},
    "3":{start:"08:00",end:"18:00"},
    "4":{start:"08:00",end:"18:00"},
    "5":{start:"08:00",end:"18:00"}
  },
  workplace: "",
  navOrder: ["mail","calendar","people","tasks","notes","rules","settings"],
  hiddenNavItems: [],
  quickSteps: [],
  shortcuts: {
    newMessage:"ctrl+n",
    search:"ctrl+k",
    reply:"r",
    replyAll:"shift+r",
    forward:"f",
    archive:"e",
    delete:"delete",
    toggleRead:"u"
  }
};

const NAV: Array<{id:AppSection;label:string;icon:IconName}> = [
  {id:"mail",label:"E-mail",icon:"mail"},
  {id:"calendar",label:"Calendário",icon:"calendar"},
  {id:"people",label:"Pessoas",icon:"people"},
  {id:"tasks",label:"Tarefas",icon:"check"},
  {id:"notes",label:"Notas",icon:"note"},
  {id:"rules",label:"Regras",icon:"rule"},
  {id:"settings",label:"Configurações",icon:"settings"}
];

const FALLBACK_FOLDERS: MailFolder[] = [
  {name:"Caixa de entrada",path:"INBOX",role:"inbox"},
  {name:"Rascunhos",path:"Drafts",role:"drafts"},
  {name:"Enviados",path:"Sent",role:"sent"},
  {name:"Arquivados",path:"Archive",role:"archive"},
  {name:"Spam",path:"Junk",role:"spam"},
  {name:"Lixeira",path:"Trash",role:"trash"}
];

const POP3_FOLDERS = FALLBACK_FOLDERS.map(folder=>folder.role==="inbox"?folder:{...folder,path:`local:${folder.path}`});

function folderIcon(role: MailFolder["role"]): IconName {
  switch (role) {
    case "inbox": return "inbox";
    case "drafts": return "draft";
    case "sent": return "send";
    case "archive": return "archive";
    case "spam": return "spam";
    case "trash": return "trash";
    case "flagged": return "flag";
    default: return "mail";
  }
}

const COLORS = ["#7868ff","#21a6a1","#ef7350","#cb59d8","#3d83f6"];

function conversationKey(subject: string): string {
  return subject.toLocaleLowerCase("pt-BR").replace(/^(re|enc|fw|fwd):\s*/g,"").replace(/\s+/g," ").trim();
}

function shortcutMatches(event:KeyboardEvent,binding:string|undefined):boolean {
  if(!binding) return false;
  const parts=binding.toLocaleLowerCase("en-US").split("+").map((part)=>part.trim()).filter(Boolean);
  const key=parts.at(-1);
  if(!key) return false;
  const normalizedKey=event.key.toLocaleLowerCase("en-US");
  const keyMatch=key==="delete"?event.key==="Delete":normalizedKey===key;
  return keyMatch
    && event.ctrlKey===parts.includes("ctrl")
    && event.metaKey===parts.includes("meta")
    && event.altKey===parts.includes("alt")
    && event.shiftKey===parts.includes("shift");
}

function notificationsMutedNow(settings: AppSettings): boolean {
  if(!settings.quietHoursEnabled) return false;
  const start=settings.quietHoursStart??"22:00";
  const end=settings.quietHoursEnd??"07:00";
  const [sh,sm]=start.split(":").map(Number);
  const [eh,em]=end.split(":").map(Number);
  if(!Number.isFinite(sh)||!Number.isFinite(sm)||!Number.isFinite(eh)||!Number.isFinite(em)) return false;
  const now=new Date();
  const minutes=now.getHours()*60+now.getMinutes();
  const startMinutes=sh*60+sm;
  const endMinutes=eh*60+em;
  return startMinutes<=endMinutes
    ? minutes>=startMinutes&&minutes<endMinutes
    : minutes>=startMinutes||minutes<endMinutes;
}

function bytesToBase64(bytes:Uint8Array):string {
  let binary="";
  const chunk=0x8000;
  for(let index=0;index<bytes.length;index+=chunk){
    binary+=String.fromCharCode(...bytes.subarray(index,Math.min(index+chunk,bytes.length)));
  }
  return btoa(binary);
}

function base64ToBytes(value:string):Uint8Array<ArrayBuffer> {
  const binary=atob(value);
  const buffer=new ArrayBuffer(binary.length);
  const bytes=new Uint8Array(buffer);
  for(let index=0;index<binary.length;index+=1) bytes[index]=binary.charCodeAt(index);
  return bytes;
}

function ownedBytes(bytes:Uint8Array):Uint8Array<ArrayBuffer>{
  const buffer=new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Uint8Array(buffer);
}

async function deriveBackupKey(password:string,salt:Uint8Array):Promise<CryptoKey> {
  const material=await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {name:"PBKDF2",salt:ownedBytes(salt),iterations:250_000,hash:"SHA-256"},
    material,
    {name:"AES-GCM",length:256},
    false,
    ["encrypt","decrypt"],
  );
}

async function encryptBackupJson(plain:string,password:string):Promise<string> {
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await deriveBackupKey(password,salt);
  const encrypted=await crypto.subtle.encrypt(
    {name:"AES-GCM",iv:ownedBytes(iv)},
    key,
    new TextEncoder().encode(plain),
  );
  return JSON.stringify({
    format:"seven-mail-backup-encrypted",
    version:1,
    algorithm:"AES-256-GCM",
    kdf:"PBKDF2-SHA256",
    iterations:250000,
    salt:bytesToBase64(salt),
    iv:bytesToBase64(iv),
    data:bytesToBase64(new Uint8Array(encrypted)),
  },null,2);
}

async function decryptBackupJson(raw:string,password:string):Promise<string> {
  const envelope=JSON.parse(raw) as {format?:string;salt?:string;iv?:string;data?:string};
  if(envelope.format!=="seven-mail-backup-encrypted"||!envelope.salt||!envelope.iv||!envelope.data){
    throw new Error("Backup criptografado inválido.");
  }
  const key=await deriveBackupKey(password,base64ToBytes(envelope.salt));
  try{
    const decrypted=await crypto.subtle.decrypt(
      {name:"AES-GCM",iv:ownedBytes(base64ToBytes(envelope.iv))},
      key,
      ownedBytes(base64ToBytes(envelope.data)),
    );
    return new TextDecoder().decode(decrypted);
  }catch{
    throw new Error("Senha incorreta ou backup corrompido.");
  }
}

function AddAccountModal({onClose,onAdded}:{onClose:()=>void;onAdded:(account:AccountProfile)=>void}) {
  const [provider,setProvider] = useState<AccountProfile["provider"]>("gmail");
  const [displayName,setDisplayName] = useState("");
  const [email,setEmail] = useState("");
  const [secret,setSecret] = useState("");
  const [incomingProtocol,setIncomingProtocol] = useState<"imap"|"pop3">("imap");
  const [pop3Host,setPop3Host] = useState("");
  const [pop3Port,setPop3Port] = useState(995);
  const [server,setServer] = useState<ProviderSettings>({
    imapHost:"",
    imapPort:993,
    pop3Host:"",
    pop3Port:995,
    pop3SecurityMode:"tls",
    smtpHost:"",
    smtpPort:465,
    securityMode:"tls",
    imapSecurityMode:"tls",
    smtpSecurityMode:"tls"
  });
  const [busy,setBusy] = useState(false);
  const [connectionStep,setConnectionStep] = useState("");
  const [error,setError] = useState("");

  async function resolveServer(): Promise<ProviderSettings> {
    const discovered = await bridge.discoverProvider(email.trim());
    if (provider !== "imap") return discovered;
    return {
      imapHost: server.imapHost.trim() || discovered.imapHost,
      imapPort: server.imapPort || discovered.imapPort,
      pop3Host: pop3Host.trim() || server.pop3Host?.trim() || discovered.pop3Host,
      pop3Port: pop3Port || server.pop3Port || discovered.pop3Port,
      pop3SecurityMode: server.pop3SecurityMode ?? discovered.pop3SecurityMode ?? "tls",
      smtpHost: server.smtpHost.trim() || discovered.smtpHost,
      smtpPort: server.smtpPort || discovered.smtpPort,
      securityMode: server.securityMode,
      imapSecurityMode: server.imapSecurityMode ?? discovered.imapSecurityMode ?? "tls",
      smtpSecurityMode: server.smtpSecurityMode ?? server.securityMode
    };
  }

  async function connect() {
    if (!email.trim() || busy) return;
    setBusy(true);
    setError("");
    setConnectionStep("Preparando configuração...");
    let stagedAccountId:string|undefined;
    try {
      const settings = await resolveServer();
      const account: AccountProfile = {
        id: crypto.randomUUID(),
        displayName: displayName.trim() || email.split("@")[0],
        email: email.trim(),
        username: email.trim(),
        provider,
        incomingProtocol,
        connectionTimeoutSeconds:30,
        color: COLORS[Math.floor(Math.random()*COLORS.length)],
        isDefault: false,
        ...settings,
        pop3Host: incomingProtocol==="pop3" ? (pop3Host.trim() || settings.pop3Host) : undefined,
        pop3Port: incomingProtocol==="pop3" ? (pop3Port || settings.pop3Port || 995) : undefined,
        pop3SecurityMode: incomingProtocol==="pop3" ? (settings.pop3SecurityMode ?? "tls") : undefined
      };
      if (incomingProtocol==="pop3" && !account.pop3Host) {
        throw new Error("Este provedor não oferece POP3. Use IMAP.");
      }

      // Os comandos nativos de teste carregam a conta pelo armazenamento local.
      // Ela só é promovida à UI depois que entrada, SMTP e a primeira sincronização passam.
      await bridge.saveAccount(account);
      stagedAccountId=account.id;
      if (secret.trim()) await bridge.storeSecret(account.id, secret.trim());

      const incomingLabel=account.incomingProtocol==="pop3"?"POP3":"IMAP";
      setConnectionStep(`Validando ${incomingLabel} e SMTP...`);
      const [incomingResult,smtpResult]=await Promise.allSettled([
        bridge.testImapConnection(account.id),
        bridge.testSmtpConnection(account.id),
      ]);
      const failures:string[]=[];
      if(incomingResult.status==="rejected"){
        failures.push(`${incomingLabel}: ${incomingResult.reason instanceof Error?incomingResult.reason.message:String(incomingResult.reason)}`);
      }else if(!incomingResult.value){
        failures.push(`${incomingLabel}: o servidor não confirmou a conexão.`);
      }
      if(smtpResult.status==="rejected"){
        failures.push(`SMTP: ${smtpResult.reason instanceof Error?smtpResult.reason.message:String(smtpResult.reason)}`);
      }else if(!smtpResult.value){
        failures.push("SMTP: o servidor não confirmou a conexão.");
      }
      if(failures.length) throw new Error(failures.join(" · "));

      // Credentials and both protocols have been validated. Do not block
      // account creation on downloading every message and attachment.
      stagedAccountId=undefined;
      onAdded(account);
      onClose();
    } catch (reason) {
      if(stagedAccountId){
        await bridge.deleteAccount(stagedAccountId).catch(()=>undefined);
      }
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setConnectionStep("");
      setBusy(false);
    }
  }

  return <div className="modal-backdrop" onMouseDown={onClose}>
    <section className="modal account-modal" role="dialog" aria-modal="true" aria-labelledby="connect-account-title" onMouseDown={e=>e.stopPropagation()}>
      <header className="modal-header">
        <div><span className="eyebrow">NOVA CONTA</span><h2 id="connect-account-title">Conectar e-mail</h2><p>Configuração automática para provedores conhecidos e modo manual para servidores corporativos.</p></div>
        <button className="icon-button" onClick={onClose} aria-label="Fechar"><Icon name="x"/></button>
      </header>
      <div className="account-modal-body">
      <ProviderSelector value={provider} onChange={setProvider}/>
      <div className="form-grid">
        <label><span>Nome</span><input value={displayName} onChange={e=>setDisplayName(e.target.value)} placeholder="Seu nome"/></label>
        <label><span>E-mail</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="voce@dominio.com"/></label>
        <label className="full"><span>Senha / senha de aplicativo</span><input type="password" value={secret} onChange={e=>setSecret(e.target.value)} placeholder="Armazenada no Windows Credential Manager / Keyring"/></label>
      </div>
      {provider==="imap"&&<div className="server-grid">
        <label className="full"><span>Protocolo de entrada</span><select value={incomingProtocol} onChange={e=>setIncomingProtocol(e.target.value as "imap"|"pop3")}><option value="imap">IMAP</option><option value="pop3">POP3 (TLS)</option></select></label>
        {incomingProtocol==="imap"?<>
          <label><span>IMAP</span><input value={server.imapHost} onChange={e=>setServer(v=>({...v,imapHost:e.target.value}))} placeholder="imap.dominio.com"/></label>
          <label><span>Porta IMAP</span><input type="number" value={server.imapPort} onChange={e=>setServer(v=>({...v,imapPort:Number(e.target.value)}))}/></label>
          <label className="account-server-security"><span>Segurança IMAP</span><select value={server.imapSecurityMode??"tls"} onChange={e=>{const mode=e.target.value as NonNullable<ProviderSettings["imapSecurityMode"]>;setServer(v=>({...v,imapSecurityMode:mode,imapPort:mode==="tls"&&v.imapPort===143?993:mode!=="tls"&&v.imapPort===993?143:v.imapPort}));}}><option value="tls">TLS direto</option><option value="starttls">STARTTLS</option><option value="plain">Nenhum (sem criptografia)</option></select></label>
          {server.imapSecurityMode==="plain"&&<div className="full secure-note smtp-plain-warning" role="status"><Icon name="shield" size={16}/><span>IMAP sem criptografia: mensagens e senhas podem ser interceptadas. Use somente servidores confiáveis. A porta habitual é 143. OAuth exige TLS.</span></div>}
        </>:<>
          <label><span>POP3</span><input value={pop3Host} onChange={e=>setPop3Host(e.target.value)} placeholder="pop.dominio.com"/></label>
          <label><span>Porta POP</span><input type="number" value={pop3Port} onChange={e=>setPop3Port(Number(e.target.value))}/></label>
          <label className="account-server-security"><span>Segurança POP3</span><select value={server.pop3SecurityMode??"tls"} onChange={e=>setServer(v=>({...v,pop3SecurityMode:e.target.value as "tls"|"starttls"}))}><option value="tls">TLS direto</option><option value="starttls">STARTTLS (STLS)</option></select></label>
        </>}
        <label><span>SMTP</span><input value={server.smtpHost} onChange={e=>setServer(v=>({...v,smtpHost:e.target.value}))} placeholder="smtp.dominio.com"/></label>
        <label><span>Porta SMTP</span><input type="number" value={server.smtpPort} onChange={e=>setServer(v=>({...v,smtpPort:Number(e.target.value)}))}/></label>
        <label className="account-server-security"><span>Segurança SMTP</span><select value={server.smtpSecurityMode??server.securityMode} onChange={e=>{const value=e.target.value as NonNullable<ProviderSettings["smtpSecurityMode"]>;setServer(v=>({...v,smtpSecurityMode:value,securityMode:value==="plain"?v.securityMode:value}));}}><option value="tls">TLS direto</option><option value="starttls">STARTTLS</option><option value="plain">Nenhum (sem criptografia)</option></select></label>
        {server.smtpSecurityMode==="plain"&&<div className="full secure-note smtp-plain-warning" role="status"><Icon name="shield" size={16}/><span>SMTP sem criptografia: mensagens e senhas podem ser interceptadas. Use somente servidores confiáveis. A porta habitual é 25.</span></div>}
      </div>}
      <div className="secure-note"><Icon name="lock" size={16}/><span>Senha protegida pelo armazenamento seguro do sistema. Entrada e SMTP serão validados.</span></div>
      {connectionStep&&<div className="connection-progress" role="status"><Icon name="refresh" size={14}/><span>{connectionStep}</span></div>}
      {error&&<div className="form-error"><ConnectionError error={error} email={email} provider={provider}/></div>}
      </div>
      <footer className="modal-footer"><button className="secondary" onClick={onClose}>Cancelar</button><button className="primary" disabled={!email.trim()||busy} onClick={connect}>{busy?"Conectando...":"Conectar"}</button></footer>
    </section>
  </div>;
}

function ComposeModal({account,onClose}:{account?:AccountProfile;onClose:()=>void}) {
  const [to,setTo] = useState("");
  const [subject,setSubject] = useState("");
  const [body,setBody] = useState("");

  async function send() {
    if (!account || !to.trim()) return;
    await bridge.queueOperation({
      id: crypto.randomUUID(),
      kind: "send",
      accountId: account.id,
      createdAt: new Date().toISOString(),
      attempts: 0,
      payload: {to,subject,body}
    });
    onClose();
    void bridge.flushOutbox().catch(() => undefined);
  }

  return <div className="modal-backdrop" onMouseDown={onClose}>
    <section className="modal compose-modal" role="dialog" aria-modal="true" onMouseDown={e=>e.stopPropagation()}>
      <header className="modal-header compact-header">
        <div><span className="eyebrow">NOVA MENSAGEM</span><h2>Escrever e-mail</h2></div>
        <button className="icon-button" onClick={onClose} aria-label="Fechar"><Icon name="x"/></button>
      </header>
      <div className="compose-fields">
        <label><span>De</span><div>{account ? account.email : "Adicione uma conta"}</div></label>
        <label><span>Para</span><input value={to} onChange={e=>setTo(e.target.value)} placeholder="destinatario@dominio.com"/></label>
        <label><span>Assunto</span><input value={subject} onChange={e=>setSubject(e.target.value)} placeholder="Assunto"/></label>
      </div>
      <div className="format-bar">{["B","I","U","S","• Lista","1. Lista","Link","Tabela"].map(item=><button key={item}>{item}</button>)}</div>
      <textarea className="editor" value={body} onChange={e=>setBody(e.target.value)} placeholder="Escreva sua mensagem..." />
      <footer className="compose-footer">
        <div><button className="icon-button"><Icon name="paperclip"/></button><button className="ghost">Assinatura</button><button className="ghost"><Icon name="clock" size={15}/> Programar</button></div>
        <div><button className="secondary" onClick={onClose}>Cancelar</button><button className="primary" disabled={!account||!to.trim()} onClick={send}><Icon name="send" size={15}/> Enviar</button></div>
      </footer>
    </section>
  </div>;
}

function EmptyInbox({onAdd}:{onAdd:()=>void}) {
  return <div className="empty-state">
    <div className="empty-symbol"><Icon name="mail" size={34}/></div>
    <span className="eyebrow">COMECE POR AQUI</span>
    <h2>Sua caixa, do seu jeito.</h2>
    <p>Adicione uma conta para sincronizar mensagens e pastas. A fila offline fica segura no diretório nativo do Seven Mail.</p>
    <button className="primary" onClick={onAdd}><Icon name="plus" size={16}/> Adicionar primeira conta</button>
    <div className="trust"><span><Icon name="shield" size={14}/> Keyring</span><span><Icon name="cloud" size={14}/> Nuvem Seven</span></div>
  </div>;
}

function MailView({transferDetails,onEditRemoteDraft,onEmptyRemoteFolder,onPermanentlyDelete,onSelectedMessage,accounts,messages,unfilteredMessages,activeAccount,folders,folder,localDrafts,categories,savedSearches,onOpenDraft,onComposeFromMessage,onForwardAsAttachment,onComposeWithAttachments,onResendMessage,onRedirectMessage,onRecallMessage,onCreateTaskFromMessage,onCreateEventFromMessage,onImportEml,onExportEml,onCreateCategory,onEditCategory,onDeleteCategory,onToggleCategory,onToggleCategoryFavorite,onUseSavedSearch,onDeleteSavedSearch,onCreateFolder,onCreateSubfolder,onRenameFolder,onDeleteFolder,onMoveToFolder,onCopyToFolder,onMoveToAccount,onToggleFolderFavorite,onReorderFolder,onUpdateMetadata,onIgnoreConversation,onSetSenderCleanup,onAllowRemoteContent,onBlockSender,onTrustSender,onReleaseSender,focusMessageId,onConsumeMessageFocus,onFolderChange,onAccountFolderChange,onCompose,onNewMeeting,onOpenPeople,onAdd,onRefresh,onRefreshAll,onMessageAction,syncing,settings}:{transferDetails:ReactNode;onEditRemoteDraft:(message:MailMessage)=>Promise<void>;onEmptyRemoteFolder:(folder:MailFolder)=>Promise<void>;onPermanentlyDelete:(messages:MailMessage[])=>Promise<void>;onSelectedMessage:(message:MailMessage|undefined)=>void;accounts:AccountProfile[];messages:MailMessage[];unfilteredMessages:MailMessage[];activeAccount?:AccountProfile;folders:MailFolder[];folder:MailFolder;localDrafts:ComposeDraft[];categories:CategoryItem[];savedSearches:SavedSearchItem[];onOpenDraft:(draft:ComposeDraft)=>void;onComposeFromMessage:(message:MailMessage,mode:"reply"|"replyAll"|"forward")=>void;onForwardAsAttachment:(message:MailMessage)=>void;onComposeWithAttachments:(message:MailMessage)=>void;onResendMessage:(message:MailMessage)=>void;onRedirectMessage:(message:MailMessage)=>void;onRecallMessage:(message:MailMessage)=>void;onCreateTaskFromMessage:(message:MailMessage)=>void;onCreateEventFromMessage:(message:MailMessage)=>void;onImportEml?:()=>void;onExportEml:(message:MailMessage)=>void;onCreateCategory:()=>void;onEditCategory:(category:CategoryItem)=>void;onDeleteCategory:(category:CategoryItem)=>void;onToggleCategory:(message:MailMessage,category:CategoryItem)=>void;onToggleCategoryFavorite:(category:CategoryItem)=>void;onUseSavedSearch:(item:SavedSearchItem)=>void;onDeleteSavedSearch:(item:SavedSearchItem)=>void;onCreateFolder?:()=>void;onCreateSubfolder?:(folder:MailFolder)=>void;onRenameFolder?:(folder:MailFolder)=>void;onDeleteFolder?:(folder:MailFolder)=>void;onMoveToFolder?:(message:MailMessage,folder:MailFolder)=>void;onCopyToFolder?:(message:MailMessage,folder:MailFolder)=>void;onMoveToAccount?:(message:MailMessage,targetAccountId:string)=>void;onToggleFolderFavorite?:(folder:MailFolder)=>void;onReorderFolder?:(folder:MailFolder,direction:-1|1)=>void;onUpdateMetadata:(message:MailMessage,metadata:{importance?:"low"|"normal"|"high";snoozedUntil?:string;isMuted?:boolean;isPhishing?:boolean;isImportant?:boolean})=>void;onIgnoreConversation:(message:MailMessage)=>void;onSetSenderCleanup:(message:MailMessage)=>void;onAllowRemoteContent:(sender:string)=>void;onBlockSender:(email:string)=>void;onTrustSender:(email:string)=>void;onReleaseSender:(email:string)=>void;focusMessageId?:MessageFocus;onConsumeMessageFocus:(request:MessageFocus)=>void;onFolderChange:(folder:MailFolder)=>void;onAccountFolderChange:(accountId:string,folder:MailFolder)=>void;onCompose:()=>void;onNewMeeting:()=>void;onOpenPeople:()=>void;onAdd:()=>void;onRefresh:()=>void;onRefreshAll:()=>void;onMessageAction:(message:MessageIdentity,action:"read"|"unread"|"flag"|"unflag"|"pin"|"unpin"|"archive"|"delete"|"spam"|"inbox"|"restore")=>Promise<boolean>;syncing:boolean;settings:AppSettings}) {
  const [selectedId,setSelectedId] = useState<string>();
  const selectedMailboxId=activeAccount?.id??"__all__";
  const [expandedMailboxes,setExpandedMailboxes]=useState<string[]>(()=>readExpandedMailboxes());
  useEffect(()=>{
    setExpandedMailboxes(current=>current.includes(selectedMailboxId)?current:[...current,selectedMailboxId]);
    setSelectedId(undefined);
  },[selectedMailboxId,folder.path]);
  useEffect(()=>{try{localStorage.setItem("seven-mail:expanded-mailboxes",JSON.stringify(expandedMailboxes));}catch{/* optional preference */}},[expandedMailboxes]);
  const toggleMailbox=(id:string)=>setExpandedMailboxes(current=>current.includes(id)?current.filter(item=>item!==id):[...current,id]);
  const [quickFilter,setQuickFilter] = useState<MailQuickFilter>("all");
  const [readingToolsOpen,setReadingToolsOpen]=useState(false);
  const [immersiveOpen,setImmersiveOpen]=useState(false);
  useEffect(()=>{setReadingToolsOpen(false);setImmersiveOpen(false);setDetails(null);},[selectedId]);
  const [sort,setSort] = useState<"newest"|"oldest"|"sender"|"subject"|"unread"|"size"|"status">("newest");
  const [focusTab,setFocusTab] = useState<InboxTab>("all");
  const [conversationView,setConversationView] = useState(false);
  const [visibleCount,setVisibleCount] = useState<number>(settings.mailPageSize ?? 50);
  const [details,setDetails] = useState<{message:MailMessage;tab:"attachments"|"headers"|"source"}|null>(null);
  const [policySnapshot,setProviderPolicy] = useState<{key:string;policy:Awaited<ReturnType<typeof bridge.providerMessagePolicy>>} | undefined>();
  const [reactionBusy,setReactionBusy] = useState(false);
  const swipeStartRef=useRef<{id:string;x:number;y:number}|null>(null);
  const selected = findSelectedMessage(messages,selectedId);
  const selectedKey=selected?messageKey(selected):undefined;
  const providerPolicy=selectedKey&&policySnapshot?.key===selectedKey?policySnapshot.policy:undefined;
  useEffect(()=>{onSelectedMessage(selected);},[selected,onSelectedMessage]);
  useEffect(()=>()=>onSelectedMessage(undefined),[onSelectedMessage]);
  function selectMessage(message:MailMessage){
    if(focusMessageId)onConsumeMessageFocus(focusMessageId);
    setSelectedId(messageKey(message));
  }
  const markReadRef=useRef(onMessageAction);
  useEffect(()=>{markReadRef.current=onMessageAction;},[onMessageAction]);
  useEffect(()=>{
    if(!selected||!isUnreadMessage(selected))return;
    const identity={accountId:selected.accountId,id:selected.id};
    const timer=window.setTimeout(()=>{void markReadRef.current(identity,"read").catch(()=>undefined);},Math.max(0,settings.markReadDelayMs));
    return()=>window.clearTimeout(timer);
  },[selected?.id,selected?.accountId,selected?.isRead,settings.markReadDelayMs]);

  useEffect(()=>{
    let cancelled=false;
    setProviderPolicy(undefined);
    if(!selected) return;
    const key=messageKey(selected);
    void bridge.providerMessagePolicy(selected.accountId,selected.id)
      .then((policy)=>{if(!cancelled)setProviderPolicy({key,policy});})
      .catch(()=>undefined);
    return ()=>{cancelled=true;};
  },[selected?.id,selected?.accountId]);

  const now = Date.now();
  const cachedFolderCount=messages.filter(message=>message.folder===folder.name).length;
  const visibleUnreadCount=quickFilterFolder(messages,folder,"unread","all",false).length;
  const baseFolderMessages=quickFilterFolder(messages,folder,quickFilter,focusTab,Boolean(settings.focusInboxEnabled),settings.trustedSenders,now);
  function chooseQuickFilter(filter:MailQuickFilter){
    setQuickFilter(filter);
    if(filter!=="all")setFocusTab("all");
  }
  const sortedFolderMessages = [...baseFolderMessages]
    .sort((a,b)=>{
      const pinned = Number(b.isPinned)-Number(a.isPinned);
      if (pinned!==0) return pinned;
      if (sort==="oldest") return a.receivedAt.localeCompare(b.receivedAt);
      if (sort==="sender") return (a.from.name||a.from.email).localeCompare(b.from.name||b.from.email);
      if (sort==="subject") return a.subject.localeCompare(b.subject);
      if (sort==="unread") return Number(a.isRead)-Number(b.isRead)||b.receivedAt.localeCompare(a.receivedAt);
      if (sort==="size") return (b.sizeBytes??0)-(a.sizeBytes??0);
      if (sort==="status") return Number(a.isRead)-Number(b.isRead)||Number(b.isFlagged)-Number(a.isFlagged)||b.receivedAt.localeCompare(a.receivedAt);
      return b.receivedAt.localeCompare(a.receivedAt);
    });

  const conversationKey=(message:MailMessage)=>message.subject.toLocaleLowerCase("pt-BR").replace(/^(re|enc|fw|fwd):\s*/g,"").trim()||message.id;
  const conversationCounts=new Map<string,number>();
  for(const message of sortedFolderMessages){
    const key=conversationKey(message);
    conversationCounts.set(key,(conversationCounts.get(key)??0)+1);
  }
  const displayMessages=conversationView&&quickFilter==="all"
    ? sortedFolderMessages.filter((message,index,array)=>array.findIndex((item)=>conversationKey(item)===conversationKey(message))===index)
    : sortedFolderMessages;
  const folderMessages=displayMessages.slice(0,visibleCount);

  useEffect(()=>{
    if(!focusMessageId)return;
    const target=resolveMessageFocus(messages,focusMessageId);
    if(target){
      setSelectedId(messageKey(target));
      onConsumeMessageFocus(focusMessageId);
    }
  },[focusMessageId,messages,onConsumeMessageFocus]);

  useEffect(()=>{
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable='true']")) return;

      const current = findSelectedMessage(messages,selectedId);
      const index = folderMessages.findIndex((message)=>messageKey(message)===selectedId);

      if (event.key==="ArrowDown" && folderMessages.length) {
        event.preventDefault();
        selectMessage(folderMessages[Math.min(folderMessages.length-1,Math.max(0,index+1))]);
        return;
      }
      if (event.key==="ArrowUp" && folderMessages.length) {
        event.preventDefault();
        selectMessage(folderMessages[Math.max(0,index<=0?0:index-1)]);
        return;
      }
      if (!current) return;

      const quickStep=(settings.quickSteps??[]).find((step)=>shortcutMatches(event,step.shortcut));
      if(quickStep){
        event.preventDefault();
        void runQuickStep(current,quickStep);
        return;
      }

      const bindings=settings.shortcuts??DEFAULT_SETTINGS.shortcuts!;
      if(shortcutMatches(event,bindings.replyAll)){
        event.preventDefault();
        onComposeFromMessage(current,"replyAll");
      }else if(shortcutMatches(event,bindings.reply)){
        event.preventDefault();
        onComposeFromMessage(current,"reply");
      }else if(shortcutMatches(event,bindings.forward)){
        event.preventDefault();
        onComposeFromMessage(current,"forward");
      }else if(shortcutMatches(event,bindings.archive)){
        event.preventDefault();
        void act(current,"archive");
      }else if(shortcutMatches(event,bindings.toggleRead)){
        event.preventDefault();
        void act(current,current.isRead?"unread":"read");
      }else if(shortcutMatches(event,bindings.delete)){
        event.preventDefault();
        void act(current,"delete");
      }
    };
    window.addEventListener("keydown",onKeyDown);
    return ()=>window.removeEventListener("keydown",onKeyDown);
  },[selectedId,folderMessages,messages,settings.shortcuts,settings.quickSteps,focusMessageId,onConsumeMessageFocus]);

  useEffect(()=>{
    setVisibleCount(settings.mailPageSize ?? 50);
  },[folder.path,quickFilter,sort,focusTab,conversationView,settings.mailPageSize]);

  const folderPrefKey=activeAccount?.id??"__all__";
  const preferredOrder=settings.folderOrder?.[folderPrefKey]??[];
  const baseVisibleFolders=folders.length?folders:FALLBACK_FOLDERS;
  const visibleFolders=[...baseVisibleFolders].sort((a,b)=>{
    const ai=preferredOrder.indexOf(a.path);
    const bi=preferredOrder.indexOf(b.path);
    if(ai===-1&&bi===-1) return 0;
    if(ai===-1) return 1;
    if(bi===-1) return -1;
    return ai-bi;
  });
  const favoriteFolderPaths=settings.favoriteFolders?.[folderPrefKey]??[];
  const favoriteFolders=visibleFolders.filter((item)=>favoriteFolderPaths.includes(item.path));
  const favoriteCategories=categories.filter((item)=>item.favorite);
  function conditionalAccent(message:MailMessage):string|undefined {
    for(const rule of settings.conditionalMailRules??[]){
      const value=rule.value.toLocaleLowerCase("pt-BR");
      const match=rule.field==="from"
        ? `${message.from.name??""} ${message.from.email}`.toLocaleLowerCase("pt-BR").includes(value)
        : rule.field==="subject"
          ? message.subject.toLocaleLowerCase("pt-BR").includes(value)
          : rule.field==="category"
            ? message.categories.some((item)=>item.toLocaleLowerCase("pt-BR").includes(value))
            : (message.importance??"normal")===rule.value;
      if(match) return rule.accent;
    }
    return undefined;
  }

  function renderMessageRow(message:MailMessage) {
    const accent=conditionalAccent(message);
    const sender=message.from.name||message.from.email;
    const key=messageKey(message);
    const selectedRow=selectedId===key && selected===message;
    const unread=isUnreadMessage(message);
    return <div
      role="option"
      aria-selected={selectedRow}
      aria-label={`${unread?"Não lida":"Lida"}, de ${sender}, assunto ${message.subject||"sem assunto"}`}
      tabIndex={selectedRow?0:-1}
      draggable={Boolean(onMoveToFolder)}
      onDragStart={(event)=>{event.dataTransfer.effectAllowed="move";event.dataTransfer.setData("application/x-seven-mail-message",key);}}
      onPointerDown={(event)=>{if(event.pointerType!=="mouse"||event.button===0)swipeStartRef.current={id:key,x:event.clientX,y:event.clientY};}}
      onPointerCancel={()=>{swipeStartRef.current=null;}}
      onPointerUp={(event)=>{const start=swipeStartRef.current;swipeStartRef.current=null;if(!start||start.id!==key)return;const dx=event.clientX-start.x;const dy=event.clientY-start.y;if(Math.abs(dx)<72||Math.abs(dx)<Math.abs(dy)*1.35)return;event.preventDefault();event.stopPropagation();void act(message,dx>0?"archive":"delete");}}
      onKeyDown={(event)=>{if(event.target===event.currentTarget&&(event.key==="Enter"||event.key===" ")){event.preventDefault();selectMessage(message);}}}
      style={accent?{borderLeftColor:accent}:undefined}
      className={"message swipeable "+(accent?"conditional ":"")+(selectedRow?"selected ":"")+(unread?"unread ":"")+(message.isPhishing?"phishing ":"")+(message.isImportant?"important ":"")+(isBlocked(message)?"blocked ":"")}
      onClick={()=>selectMessage(message)}
    >
      {settings.showSenderPhotos!==false&&<span className="avatar" aria-hidden="true">{sender[0].toUpperCase()}</span>}
      <span className="message-copy"><span className="message-meta">{unread&&<i className="message-unread-dot" aria-hidden="true"/>}<b>{sender}</b><time>{new Date(message.receivedAt).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</time></span><strong>{message.subject||"(sem assunto)"}{conversationView&&(conversationCounts.get(conversationKey(message))??0)>1&&<em className="conversation-count"> {conversationCounts.get(conversationKey(message))}</em>}</strong><small>{message.preview}</small>{message.categories.length>0&&<span className="message-category-dots" aria-label={`Categorias: ${message.categories.join(", ")}`}>{message.categories.slice(0,4).map(name=>{const category=categories.find(item=>item.name===name);return <i key={name} title={name} style={{background:category?.color||"#888"}}/>;})}</span>}</span>
      <span className="message-row-controls"><span className="message-indicators" aria-hidden="true">{message.isImportant&&<Icon name="star" size={13}/>} {message.isMuted&&<Icon name="moon" size={13}/>} {message.isPinned&&<Icon name="pin" size={13}/>} {message.hasAttachments&&<Icon name="paperclip" size={14}/>}</span>
      <span className="message-quick-actions" aria-label="Ações rápidas">{(settings.quickActions??["archive","flag","read"]).map((action)=><button type="button" title={action} aria-label={action} key={action} onClick={(event)=>runQuickAction(event as unknown as MouseEvent,message,action)}><Icon name={quickActionIcon(action)} size={12}/></button>)}</span></span>
    </div>;
  }

  function runQuickAction(event:MouseEvent,message:MailMessage,action:NonNullable<AppSettings["quickActions"]>[number]){
    event.preventDefault();
    event.stopPropagation();
    if(action==="flag") void act(message,message.isFlagged?"unflag":"flag");
    else if(action==="read") void act(message,message.isRead?"unread":"read");
    else if(action==="pin") void act(message,message.isPinned?"unpin":"pin");
    else void act(message,action);
  }

  function quickActionIcon(action:NonNullable<AppSettings["quickActions"]>[number]):IconName {
    if(action==="delete") return "trash";
    if(action==="flag") return "flag";
    if(action==="read") return "mail";
    if(action==="pin") return "pin";
    return "archive";
  }

  async function runQuickStep(message:MailMessage,step:NonNullable<AppSettings["quickSteps"]>[number]){
    let current=findSelectedMessage(messages,messageKey(message))??message;
    for(const action of step.actions){
      if(action.kind==="archive"||action.kind==="delete"||action.kind==="read"||action.kind==="flag"||action.kind==="pin"){
        const mapped=action.kind==="read"
          ? (current.isRead?"unread":"read")
          : action.kind==="flag"
            ? (current.isFlagged?"unflag":"flag")
            : action.kind==="pin"
              ? (current.isPinned?"unpin":"pin")
              : action.kind;
        if(!await onMessageAction(current,mapped))return;
        current={...current,
          isRead:mapped==="read"?true:mapped==="unread"?false:current.isRead,
          isFlagged:mapped==="flag"?true:mapped==="unflag"?false:current.isFlagged,
          isPinned:mapped==="pin"?true:mapped==="unpin"?false:current.isPinned,
        };
      }else if(action.kind==="category"&&action.target){
        const category=categories.find((item)=>item.name===action.target||item.id===action.target);
        if(category&&!current.categories.includes(category.name)){
          onToggleCategory(current,category);
          current={...current,categories:[...current.categories,category.name]};
        }
      }else if(action.kind==="move"&&action.target&&onMoveToFolder){
        const target=folders.find((item)=>item.path===action.target||item.name===action.target);
        if(target) onMoveToFolder(current,target);
      }
    }
  }

  async function act(message:MailMessage, action:"read"|"unread"|"flag"|"unflag"|"pin"|"unpin"|"archive"|"delete"|"spam"|"inbox"|"restore") {
    const key=messageKey(message);
    const currentIndex=folderMessages.findIndex(item=>messageKey(item)===key);
    try{if(!await onMessageAction(message, action))return;}catch(reason){window.alert(reason instanceof Error?reason.message:String(reason));return;}
    if (["archive","delete","spam","inbox","restore"].includes(action)) {
      const next=settings.openNextAfterDelete && currentIndex>=0 ? folderMessages[currentIndex+1]??folderMessages[currentIndex-1] : undefined;
      setSelectedId(current=>selectionAfterAction(current,key,next));
    }
  }

  function snooze(message:MailMessage){
    const defaultValue=new Date(Date.now()+24*60*60*1000).toISOString().slice(0,16);
    const value=window.prompt("Adiar até (AAAA-MM-DDTHH:MM)",defaultValue)?.trim();
    if(!value) return;
    const date=new Date(value);
    if(!Number.isFinite(date.getTime())) return;
    onUpdateMetadata(message,{snoozedUntil:date.toISOString()});
    setSelectedId(undefined);
  }

  function openMessageWindow(message:MailMessage){
    const label=`message-${message.id.replace(/[^a-zA-Z0-9_-]/g,"-").slice(0,70)}-${Date.now()}`;
    const view=new WebviewWindow(label,{
      url:`/?message=${encodeURIComponent(message.id)}&account=${encodeURIComponent(message.accountId)}`,
      title:message.subject||"Seven Mail",
      width:1000,
      height:760,
      center:true,
      resizable:true,
    });
    view.once("tauri://error",(error)=>console.error(error));
  }

  function isBlocked(message:MailMessage){
    const email=message.from.email.toLocaleLowerCase("pt-BR");
    const domain=email.split("@")[1]??"";
    return (settings.blockedSenders??[]).includes(email)||(settings.blockedDomains??[]).includes(domain);
  }

  function isTrusted(message:MailMessage){
    return (settings.trustedSenders??[]).includes(message.from.email.toLocaleLowerCase("pt-BR"));
  }

  const activeUnreadCounts=useMemo(()=>countUnreadByFolder(unfilteredMessages,activeAccount?.id),[unfilteredMessages,activeAccount?.id]);
  const activeFolderNavigation=(<nav className="folders">
        {visibleFolders.map(item=>{
          const unread = activeUnreadCounts.get(item.name)??0;
          const button=<button
            className={folder.path===item.path?"folder active":"folder"} aria-current={folder.path===item.path?"page":undefined}
            onClick={()=>onFolderChange(item)}
            onDragOver={(event)=>{if(onMoveToFolder)event.preventDefault();}}
            onDrop={(event)=>{
              if(!onMoveToFolder)return;
              event.preventDefault();
              const messageId=event.dataTransfer.getData("application/x-seven-mail-message");
              const dragged=findSelectedMessage(messages,messageId);
              if(dragged&&dragged.remoteFolder!==item.path) onMoveToFolder(dragged,item);
            }}
          >
            <Icon name={folderIcon(item.role)} size={17}/><span>{item.name}</span>{unread>0&&<b>{unread}</b>}
          </button>;
          if(item.role!=="custom"||!activeAccount||item.path.startsWith("local:outlook:")) return <div className="organizer-row folder-organizer" key={item.path}>{button}<div className="folder-actions"><button className={favoriteFolderPaths.includes(item.path)?"organizer-delete active":"organizer-delete"} aria-label={`Favoritar ${item.name}`} onClick={()=>onToggleFolderFavorite?.(item)}><Icon name="star" size={12}/></button></div></div>;
          return <div className="organizer-row folder-organizer" key={item.path}>{button}<div className="folder-actions"><button className={favoriteFolderPaths.includes(item.path)?"organizer-delete active":"organizer-delete"} aria-label={`Favoritar ${item.name}`} onClick={()=>onToggleFolderFavorite?.(item)}><Icon name="star" size={12}/></button><button className="organizer-delete" title="Nova subpasta" aria-label={`Nova subpasta em ${item.name}`} onClick={()=>onCreateSubfolder?.(item)}><Icon name="plus" size={12}/></button><button className="organizer-delete" title="Mover acima" onClick={()=>onReorderFolder?.(item,-1)}>↑</button><button className="organizer-delete" title="Mover abaixo" onClick={()=>onReorderFolder?.(item,1)}>↓</button><button className="organizer-delete folder-edit" aria-label={`Renomear ${item.name}`} onClick={()=>onRenameFolder?.(item)}><Icon name="settings" size={12}/></button><button className="organizer-delete" aria-label={`Excluir ${item.name}`} onClick={()=>onDeleteFolder?.(item)}><Icon name="x" size={12}/></button></div></div>;
        })}
      </nav>);
  const canForward=Boolean(selected&&providerPolicy?.canForward!==false);
  const canCopy=Boolean(selected&&providerPolicy?.canCopy!==false);
  const messageCommand=(action:"read"|"unread"|"flag"|"unflag"|"archive"|"delete"|"pin"|"unpin")=>{if(selected)void act(selected,action);};
  return <><div className="mail-workspace"><div className="mail-ribbon" role="toolbar" aria-label="Comandos de e-mail">
    <div className="ribbon-group">
      <button type="button" className="ribbon-command" onClick={onCompose}><Icon name="mail" size={18}/><span>Novo e-mail</span></button>
      <button type="button" className="ribbon-command seven-desk-meeting" onClick={onNewMeeting}><img src="/integrations/seven-desk.svg" alt="" width={20} height={20}/><span>Nova reunião</span></button>
    </div>
    <div className="ribbon-group">
      <button type="button" className="ribbon-command ribbon-icon" aria-label="Excluir" title="Excluir" disabled={!selected} onClick={()=>messageCommand("delete")}><Icon name="trash" size={18}/></button>
      <button type="button" className="ribbon-command ribbon-icon" aria-label="Arquivar" title="Arquivar" disabled={!selected} onClick={()=>messageCommand("archive")}><Icon name="archive" size={18}/></button>
      <label className="ribbon-move" title="Mover para uma pasta"><Icon name="inbox" size={17}/><select aria-label="Mover para" disabled={!selected||!onMoveToFolder} value="" onChange={event=>{const target=folders.find(item=>item.path===event.target.value);if(selected&&target)onMoveToFolder?.(selected,target);}}><option value="">Mover para</option>{folders.filter(item=>item.path!==selected?.remoteFolder).map(item=><option key={item.path} value={item.path}>{item.name}</option>)}</select></label>
    </div>
    <div className="ribbon-group ribbon-replies">
      <button type="button" className="ribbon-command ribbon-icon" title="Responder" aria-label="Responder" disabled={!selected} onClick={()=>selected&&onComposeFromMessage(selected,"reply")}><Icon name="reply" size={19}/></button>
      <button type="button" className="ribbon-command ribbon-icon" title="Responder a todos" aria-label="Responder a todos" disabled={!selected} onClick={()=>selected&&onComposeFromMessage(selected,"replyAll")}><Icon name="people" size={18}/></button>
      <button type="button" className="ribbon-command ribbon-icon" title="Encaminhar" aria-label="Encaminhar" disabled={!canForward} onClick={()=>selected&&onComposeFromMessage(selected,"forward")}><Icon name="forward" size={19}/></button>
    </div>
    <div className="ribbon-group">
      <button type="button" className="ribbon-command" disabled={!selected} onClick={()=>messageCommand(selected?.isRead?"unread":"read")}><Icon name="mail" size={18}/><span>{selected?.isRead?"Não lido":"Lido / Não lido"}</span></button>
      <button type="button" className="ribbon-command ribbon-icon" title="Sinalizar mensagem" aria-label="Sinalizar mensagem" aria-pressed={Boolean(selected?.isFlagged)} disabled={!selected} onClick={()=>messageCommand(selected?.isFlagged?"unflag":"flag")}><Icon name="flag" size={18}/></button>
    </div>
    <div className="ribbon-group">
      <button type="button" className="ribbon-command" onClick={onOpenPeople}><Icon name="people" size={18}/><span>Pesquisar pessoas</span></button>
      
    </div>
    <div className="ribbon-group">
      <button type="button" className="ribbon-command" disabled={accounts.length===0||syncing} onClick={onRefreshAll}><Icon name="refresh" size={18}/><span>Enviar/Receber contas</span></button>
      <CommandMenu label="Mais comandos" className="ribbon-more">
        {transferDetails}
        {(folder.role==="trash"||folder.role==="spam")&&<button type="button" className="danger-lite" disabled={!unfilteredMessages.some(message=>message.folder===folder.name)} onClick={()=>void onPermanentlyDelete(unfilteredMessages.filter(message=>message.folder===folder.name))}><Icon name="trash" size={16}/> Esvaziar {folder.role==="trash"?"lixeira":"spam"} (mensagens sincronizadas)</button>}
        {activeAccount&&activeAccount.incomingProtocol!=="pop3"&&(folder.role==="trash"||folder.role==="spam")&&<button type="button" className="danger-lite" onClick={()=>void onEmptyRemoteFolder(folder)}><Icon name="trash" size={16}/> Esvaziar toda a pasta no servidor</button>}
        <button type="button" onClick={onRefresh} disabled={accounts.length===0||syncing}><Icon name="refresh" size={16}/> Sincronizar pasta atual</button>
        {onImportEml&&<button type="button" onClick={onImportEml}><Icon name="upload" size={16}/> Importar EML ou MSG</button>}
        <button type="button" onClick={()=>setConversationView(value=>!value)}><Icon name="people" size={16}/> {conversationView?"Exibir mensagens individuais":"Agrupar por conversa"}</button>
      </CommandMenu>
    </div>
  </div><div className={`mail-layout reading-${settings.readingPane} preview-${settings.previewLines}`}>
    <aside className="folder-pane">
      <button className="compose-button" onClick={onCompose}><Icon name="plus" size={17}/> Novo e-mail</button>
      <div className="group-title folder-group-title"><span>CONTAS E PASTAS</span><button className="group-add" aria-label="Adicionar conta" title="Adicionar conta" onClick={onAdd}><Icon name="plus" size={14}/></button></div>
      {accounts.length===0&&<button className="folder" onClick={onAdd}><Icon name="userplus" size={17}/><span>Adicionar uma conta</span></button>}
      {accounts.length>0&&<div className="mailbox-tree">
        <AccountFolderSection id="__all__" title="Todas as contas" active={!activeAccount} expanded={expandedMailboxes.includes("__all__")} onToggle={()=>toggleMailbox("__all__")} folderIcon={folderIcon} folders={FALLBACK_FOLDERS} counts={!activeAccount?activeUnreadCounts:undefined} onSelect={next=>onAccountFolderChange("__all__",next)}>
          {!activeAccount&&activeFolderNavigation}
        </AccountFolderSection>
        {accounts.map(account=>{
          const current=account.id===activeAccount?.id;
          return <AccountFolderSection key={account.id} id={account.id} account={account} title={account.email} active={current} expanded={expandedMailboxes.includes(account.id)} onToggle={()=>toggleMailbox(account.id)} folderIcon={folderIcon} folders={current?visibleFolders:undefined} counts={current?activeUnreadCounts:undefined} onSelect={next=>onAccountFolderChange(account.id,next)}
            onCreate={current?onCreateFolder:undefined}
            onDropMessage={!current&&onMoveToAccount?(messageId)=>{const message=findSelectedMessage(messages,messageId);if(message&&message.accountId!==account.id)onMoveToAccount(message,account.id);}:undefined}>
            {current&&activeFolderNavigation}
          </AccountFolderSection>;
        })}
      </div>}
      <div className="group-title"><span>FAVORITOS</span></div>
      <button className="folder" onClick={()=>setQuickFilter("flagged")}><Icon name="star" size={17}/><span>Importantes</span></button>
      {favoriteFolders.map((item)=><button className={folder.path===item.path?"folder active":"folder"} key={`fav-${item.path}`} onClick={()=>onFolderChange(item)}><Icon name={folderIcon(item.role)} size={16}/><span>{item.name}</span></button>)}
      {favoriteCategories.map((category)=><button className="folder" key={`catfav-${category.id}`} onClick={()=>onUseSavedSearch({id:category.id,name:category.name,query:`category:"${category.name}"`})}><i className="category-dot" style={{background:category.color}}/><span>{category.name}</span></button>)}
      {savedSearches.length>0&&<>
        <div className="group-title"><span>PASTAS DE PESQUISA</span></div>
        <div className="organizer-list">{savedSearches.map(item=><div className="organizer-row" key={item.id}><button className="folder" onClick={()=>onUseSavedSearch(item)}><Icon name="search" size={15}/><span>{item.name}</span></button><button className="organizer-delete" aria-label={`Excluir pesquisa ${item.name}`} onClick={()=>onDeleteSavedSearch(item)}><Icon name="x" size={12}/></button></div>)}</div>
      </>}
      <div className="group-title"><span>CATEGORIAS</span><button className="group-add" aria-label="Nova categoria" onClick={onCreateCategory}><Icon name="plus" size={13}/></button></div>
      <div className="organizer-list">{categories.map(category=><div className="organizer-row category-organizer-row" key={category.id}><button className="folder" onClick={()=>onUseSavedSearch({id:category.id,name:category.name,query:`category:"${category.name}"`})}><i className="category-dot" style={{background:category.color}}/><span>{category.name}</span></button><div className="folder-actions"><button className={category.favorite?"organizer-delete active":"organizer-delete"} aria-label={`Favoritar categoria ${category.name}`} onClick={()=>onToggleCategoryFavorite(category)}><Icon name="star" size={12}/></button><button className="organizer-delete folder-edit" aria-label={`Editar categoria ${category.name}`} onClick={()=>onEditCategory(category)}><Icon name="settings" size={12}/></button><button className="organizer-delete" aria-label={`Excluir categoria ${category.name}`} onClick={()=>onDeleteCategory(category)}><Icon name="x" size={12}/></button></div></div>)}</div>
      <div className="local-card"><div><Icon name="cloud" size={18}/></div><span><b>Local-first</b><small>Fila offline protegida</small></span></div>
    </aside>

    <section className="message-pane">
      <header className="pane-header">
        <div><span className="eyebrow">{folder.name.toUpperCase()}</span><h2>{folder.name}</h2></div>
        <div className="pane-tools">{onImportEml&&activeAccount&&<button className="icon-button" title="Importar EML ou MSG" aria-label="Importar EML ou MSG" onClick={onImportEml}><Icon name="upload" size={16}/></button>}<button className={conversationView?"icon-button active":"icon-button"} title="Visualização por conversa" aria-label="Alternar visualização por conversa" onClick={()=>setConversationView(value=>!value)}><Icon name="people" size={16}/></button><select className="mail-sort" value={sort} onChange={e=>setSort(e.target.value as typeof sort)} aria-label="Ordenar mensagens"><option value="newest">Mais recentes</option><option value="oldest">Mais antigas</option><option value="sender">Remetente</option><option value="subject">Assunto</option><option value="size">Tamanho</option><option value="status">Status</option><option value="unread">Não lidas primeiro</option></select><div className="icon-group"><button className={syncing?"icon-button spinning":"icon-button"} onClick={onRefresh} disabled={accounts.length===0||syncing} aria-label="Sincronizar caixa"><Icon name="refresh"/></button></div></div>
      </header>
      {folder.role==="inbox"&&settings.focusInboxEnabled&&<div className="segmented focus-tabs" role="group" aria-label="Tipo de caixa de entrada">{([["all","Todas"],["focused","Prioritária"],["other","Outros"]] as const).map(([tab,label])=><button key={tab} className={focusTab===tab?"active":""} aria-pressed={focusTab===tab} onClick={()=>{setFocusTab(tab);setQuickFilter("all");}}>{label}</button>)}</div>}
      <div className="segmented mail-filters">
        <button className={quickFilter==="all"?"active":""} aria-pressed={quickFilter==="all"} onClick={()=>chooseQuickFilter("all")}>Todas</button>
        <button className={quickFilter==="unread"?"active":""} aria-pressed={quickFilter==="unread"} onClick={()=>chooseQuickFilter("unread")}>Não lidas <span className="unread-filter-count">{visibleUnreadCount}</span></button>
        <button className={quickFilter==="flagged"?"active":""} aria-pressed={quickFilter==="flagged"} onClick={()=>chooseQuickFilter("flagged")}>Sinalizadas</button>
        <button className={quickFilter==="pinned"?"active":""} aria-pressed={quickFilter==="pinned"} onClick={()=>chooseQuickFilter("pinned")}>Fixadas</button>
        <button className={quickFilter==="attachments"?"active":""} aria-pressed={quickFilter==="attachments"} onClick={()=>chooseQuickFilter("attachments")}>Anexos</button>
      </div>
      {accounts.length===0 ? <EmptyInbox onAdd={onAdd}/> : folderMessages.length===0 && (folder.role!=="drafts" || localDrafts.length===0) ? <div className="empty-state small"><div className="empty-symbol"><Icon name={folder.role==="drafts"?"draft":"inbox"} size={30}/></div><h3>{syncing&&cachedFolderCount===0?"Sincronizando mensagens…":cachedFolderCount>0?"Nenhuma mensagem neste filtro":folder.role==="drafts"?"Nenhum rascunho":"Tudo limpo"}</h3><p>{cachedFolderCount>0?`${cachedFolderCount} mensagem(ns) nesta pasta. Altere os filtros para exibi-las.`:syncing?"Os e-mails serão exibidos assim que forem recebidos.":folder.role==="drafts"?"Mensagens em edição aparecerão aqui automaticamente.":"As mensagens sincronizadas aparecerão aqui."}</p>{cachedFolderCount>0&&<button className="secondary" onClick={()=>{setFocusTab("all");setQuickFilter("all");}}>Mostrar todas</button>}</div> :
        <>
          {folder.role==="drafts"&&<div className="draft-list" role="list" aria-label="Rascunhos locais">{localDrafts.map(draft=><button key={draft.id} className="message local-draft-message" onClick={()=>onOpenDraft(draft)}>
            <span className="avatar draft-avatar" aria-hidden="true"><Icon name="draft" size={15}/></span>
            <span className="message-copy"><span className="message-meta"><b>Rascunho local</b><time>autosave</time></span><strong>{draft.subject||"(sem assunto)"}</strong><small>{draft.to?`Para: ${draft.to}`:(draft.bodyText||"Comece a escrever...")}</small></span>
            {draft.attachments.length>0&&<span className="draft-attachment-count"><Icon name="paperclip" size={13}/>{draft.attachments.length}</span>}
          </button>)}</div>}
          <VirtualList
            items={folderMessages}
            estimateSize={settings.compact?62:78}
            getKey={messageKey}
            className="message-list virtual-message-list"
            ariaLabel={`Mensagens em ${folder.name}`}
            renderItem={renderMessageRow}
          />
          {displayMessages.length>folderMessages.length&&<button className="load-more-mail" onClick={()=>setVisibleCount(value=>value+(settings.mailPageSize??50))}>Carregar mais · {displayMessages.length-folderMessages.length} restantes</button>}
        </>
      }
    </section>

    <section className="reading-pane" key={selected?messageKey(selected):"empty"}>
      {selected ? <>
        <header className="reading-header reading-compact-header"><h1>{selected.subject||"(sem assunto)"}</h1></header>
        <div className="reading-sender-row">
          <div className="sender">{settings.showSenderPhotos!==false&&<span className="avatar big">{Array.from(selected.from.name||selected.from.email)[0]?.toUpperCase()||"?"}</span>}<div><b>{selected.from.name||selected.from.email} <span className="sender-address">&lt;{selected.from.email}&gt;</span></b><small>Para: {selected.to.map(item=>item.name||item.email).join(", ")||"—"}{isTrusted(selected)?" · confiável":isBlocked(selected)?" · bloqueado":""}</small><time>{new Date(selected.receivedAt).toLocaleString("pt-BR")}</time></div></div>
          <div className="reading-command-strip" role="group" aria-label="Responder e outras ações">
            <button type="button" onClick={()=>onComposeFromMessage(selected,"reply")}><Icon name="reply" size={17}/><span>Responder</span></button>
            <button type="button" onClick={()=>onComposeFromMessage(selected,"replyAll")}><Icon name="people" size={17}/><span>Responder a todos</span></button>
            <button type="button" disabled={!canForward} onClick={()=>onComposeFromMessage(selected,"forward")}><Icon name="forward" size={17}/><span>Encaminhar</span></button>
            <ReadingAssist key={messageKey(selected)} message={selected} immersiveOpen={immersiveOpen} onImmersiveClose={()=>setImmersiveOpen(false)}/>
            <CommandMenu label="Mais opções da mensagem" className="reading-more">
          <button className="secondary seven-desk-meeting" onClick={()=>onCreateEventFromMessage(selected)}><img src="/integrations/seven-desk.svg" alt="" width={18} height={18}/> Reunião</button>
          <button className="secondary" disabled={!canCopy} title={providerPolicy?.canCopy===false?"Bloqueado pela política de sensibilidade":undefined} onClick={()=>onForwardAsAttachment(selected)}><Icon name="paperclip" size={15}/> Encaminhar como anexo</button>{selected.hasAttachments&&<button className="secondary" disabled={!canCopy} onClick={()=>onComposeWithAttachments(selected)}><Icon name="copy" size={15}/> Usar anexos</button>}
          <button className="secondary" onClick={()=>onResendMessage(selected)}><Icon name="send" size={15}/> Reenviar</button>
          <button className="secondary" disabled={!canForward} onClick={()=>onRedirectMessage(selected)}><Icon name="forward" size={15}/> Redirecionar</button>
          {folder.role==="sent"&&<button className="secondary danger-lite" onClick={()=>onRecallMessage(selected)}><Icon name="refresh" size={15}/> Recolher envio</button>}
          {folder.role==="trash"&&<button className="secondary" onClick={()=>void act(selected,selected.remoteFolder==="POP3"||!selected.remoteId?"restore":"inbox")}><Icon name="inbox" size={15}/> {selected.remoteFolder==="POP3"||!selected.remoteId?"Restaurar para a pasta original":"Restaurar para a caixa de entrada"}</button>}
          {folder.role==="trash"&&onMoveToFolder&&selected.remoteId&&selected.remoteFolder!=="POP3"&&<label className="ribbon-move"><span>Restaurar para</span><select aria-label="Restaurar mensagem para outra pasta" value="" onChange={event=>{const target=folders.find(item=>item.path===event.target.value);if(target)onMoveToFolder(selected,target);}}><option value="">Selecionar pasta</option>{folders.filter(item=>!["trash","spam","flagged"].includes(item.role)).map(item=><option key={item.path} value={item.path}>{item.name}</option>)}</select></label>}
          {folder.role==="spam"?<button type="button" onClick={()=>void act(selected,"inbox")}><Icon name="inbox" size={15}/> Não é spam</button>:<button type="button" onClick={()=>void act(selected,"spam")}><Icon name="spam" size={15}/> Marcar como spam</button>}
          <button className="secondary" onClick={()=>snooze(selected)}><Icon name="clock" size={15}/> Adiar</button>
          <button className={selected.isImportant?"secondary active":"secondary"} onClick={()=>onUpdateMetadata(selected,{isImportant:!selected.isImportant})}><Icon name="star" size={15}/> Importante</button>
          <button className={selected.isMuted?"secondary active":"secondary"} onClick={()=>onUpdateMetadata(selected,{isMuted:!selected.isMuted})}><Icon name="moon" size={15}/> {selected.isMuted?"Liberar conversa":"Silenciar"}</button>
          <button className="secondary danger-lite" onClick={()=>onIgnoreConversation(selected)}><Icon name="trash" size={15}/> Ignorar conversa</button>
          <button className="secondary" onClick={()=>onSetSenderCleanup(selected)}><Icon name="archive" size={15}/> Limpeza automática</button>
          <select aria-label="Prioridade da mensagem" className="priority-select" value={selected.importance??"normal"} onChange={e=>onUpdateMetadata(selected,{importance:e.target.value as "low"|"normal"|"high"})}><option value="low">Prioridade baixa</option><option value="normal">Prioridade normal</option><option value="high">Prioridade alta</option></select>
          <button className="secondary" onClick={()=>setDetails({message:selected,tab:"attachments"})}><Icon name="paperclip" size={15}/> Anexos</button>
          <button className="secondary" onClick={()=>setDetails({message:selected,tab:"headers"})}><Icon name="mail" size={15}/> Cabeçalhos</button>
          <button className="secondary" onClick={()=>setDetails({message:selected,tab:"source"})}><Icon name="note" size={15}/> Fonte</button>
          <button className="secondary" onClick={()=>window.print()}><Icon name="note" size={15}/> Imprimir</button>
          <button className="secondary" onClick={()=>openMessageWindow(selected)}><Icon name="plus" size={15}/> Nova janela</button>
          <button className="secondary" onClick={()=>onCreateTaskFromMessage(selected)}><Icon name="check" size={15}/> Criar tarefa</button>
          <button className="secondary" onClick={()=>onExportEml(selected)}><Icon name="download" size={15}/> Salvar EML</button>
          <button className="secondary danger-lite" onClick={()=>{onUpdateMetadata(selected,{isPhishing:true});void act(selected,"spam");}}><Icon name="shield" size={15}/> Phishing</button>
          {isBlocked(selected)?<button className="secondary" onClick={()=>onReleaseSender(selected.from.email)}>Liberar remetente</button>:<button className="secondary" onClick={()=>onBlockSender(selected.from.email)}>Bloquear remetente</button>}
          {!isTrusted(selected)&&<button className="secondary" onClick={()=>onTrustSender(selected.from.email)}>Confiar remetente</button>}
              <button type="button" onClick={()=>messageCommand(selected.isPinned?"unpin":"pin")}><Icon name="pin" size={16}/> {selected.isPinned?"Desafixar":"Fixar"}</button>
              <button type="button" onClick={()=>setImmersiveOpen(true)}><Icon name="expand" size={16}/> Leitura imersiva</button>
              <button type="button" onClick={()=>setReadingToolsOpen(value=>!value)}><Icon name="more" size={16}/> Ferramentas de leitura</button>
              <button type="button" onClick={()=>messageCommand("delete")}><Icon name="trash" size={16}/> Excluir</button>
              {(folder.role==="trash"||folder.role==="spam")&&<button type="button" className="danger-lite" onClick={()=>void onPermanentlyDelete([selected])}><Icon name="trash" size={16}/> Excluir definitivamente</button>}
              <button type="button" onClick={()=>messageCommand("archive")}><Icon name="archive" size={16}/> Arquivar</button>
            </CommandMenu>
          </div>
        </div>
        {categories.length>0&&<div className="message-categories">{categories.map(category=>{const active=selected.categories.includes(category.name);return <button key={category.id} className={active?"category-chip active":"category-chip"} onClick={()=>onToggleCategory(selected,category)}><i style={{background:category.color}}/>{category.name}</button>;})}</div>}
        {readingToolsOpen&&activeAccount&&folders.length>1&&<div className="move-folder-row"><span>Organizar</span>{onMoveToFolder&&<select defaultValue="" onChange={e=>{const target=folders.find(item=>item.path===e.target.value);if(target){onMoveToFolder(selected,target);e.currentTarget.value="";}}}><option value="" disabled>Mover para...</option>{folders.filter(item=>item.path!==selected.remoteFolder).map(item=><option key={item.path} value={item.path}>{item.name}</option>)}</select>}{onCopyToFolder&&<select defaultValue="" onChange={e=>{const target=folders.find(item=>item.path===e.target.value);if(target){onCopyToFolder(selected,target);e.currentTarget.value="";}}}><option value="" disabled>Copiar para...</option>{folders.filter(item=>item.path!==selected.remoteFolder).map(item=><option key={item.path} value={item.path}>{item.name}</option>)}</select>}</div>}
        {folder.role==="drafts"&&<button type="button" className="secondary" onClick={()=>void onEditRemoteDraft(selected)}><Icon name="draft" size={16}/> Editar cópia local do rascunho</button>}
        <SafeMessageBody key={messageKey(selected)} message={selected} settings={settings} onAllowRemote={onAllowRemoteContent} beforeBody={selected.hasAttachments ? <ReceivedAttachments key={JSON.stringify([selected.accountId,selected.id])} message={selected} canCopy={canCopy}/> : undefined}/>
        {providerPolicy&&(providerPolicy.sensitivityLabelId||!providerPolicy.reactionsAllowed||!providerPolicy.canForward||!providerPolicy.canCopy)&&<div className="provider-policy-banner"><Icon name="shield" size={14}/><div><b>Política do provedor aplicada</b><span>{providerPolicy.sensitivityLabelId?`Rótulo ${providerPolicy.sensitivityLabelId}. `:""}{!providerPolicy.canForward?"Encaminhamento bloqueado. ":""}{!providerPolicy.canCopy?"Cópia bloqueada. ":""}{!providerPolicy.reactionsAllowed?"Reações desativadas pelo remetente/servidor.":""}</span></div></div>}
        {readingToolsOpen&&providerPolicy?.reactionsAllowed!==false&&folder.role!=="sent"&&<div className="message-reactions" aria-label="Reagir à mensagem">
          {["👍","❤️","😂","🎉","😮","🙏"].map((emoji)=><button key={emoji} disabled={reactionBusy} title={`Reagir com ${emoji}`} onClick={()=>{setReactionBusy(true);void bridge.sendMessageReaction(selected.accountId,selected.id,emoji).then(()=>window.alert(`Reação ${emoji} enviada.`)).catch((reason)=>window.alert(reason instanceof Error?reason.message:String(reason))).finally(()=>setReactionBusy(false));}}>{emoji}</button>)}
        </div>}
        {(settings.quickSteps??[]).length>0&&<div className="message-quick-steps">{(settings.quickSteps??[]).map((step)=><button className="secondary" key={step.id} onClick={()=>void runQuickStep(selected,step)}><Icon name="rule" size={13}/>{step.name}{step.shortcut&&<kbd>{step.shortcut}</kbd>}</button>)}</div>}

      </> : <div className="reading-empty"><BrandLogo variant="hero"/><span className="eyebrow">SEVEN MAIL</span><h2>Selecione uma mensagem</h2><p>Leia, responda e organize sem sair da mesma tela.</p></div>}
    </section>
  </div></div>{details&&selected&&messageKey(details.message)===selectedKey&&<MessageDetailsModal key={selectedKey} message={selected} initialTab={details.tab} onClose={()=>setDetails(null)}/>}</>;
}

function CalendarView() {
  const today = new Date();
  const days = Array.from({length:35},(_,i)=>i-2);
  return <Workspace title={today.toLocaleDateString("pt-BR",{month:"long",year:"numeric"})} eyebrow="CALENDÁRIO" action="Novo evento">
    <div className="calendar">
      <div className="week">{["DOM","SEG","TER","QUA","QUI","SEX","SÁB"].map(d=><span key={d}>{d}</span>)}</div>
      <div className="days">{days.map((d,i)=><div className={d===today.getDate()?"day today":"day"} key={i}><span>{d>0&&d<=30?d:""}</span>{d===today.getDate()&&<b>Hoje · Agenda</b>}</div>)}</div>
    </div>
  </Workspace>;
}

function PeopleView() {
  return <Workspace title="Contatos" eyebrow="PESSOAS" action="Novo contato"><div className="feature-grid">
    <Feature icon="people" title="Seus contatos em um só lugar">CardDAV, diretórios corporativos, grupos, favoritos e contatos compartilhados.</Feature>
    <Feature icon="search" title="Busca instantânea">Pesquise nome, empresa, e-mail, telefone, categoria ou diretório.</Feature>
    <Feature icon="cloud" title="Sincronização por conta">Origens locais e remotas continuam identificadas e independentes.</Feature>
  </div></Workspace>;
}

function TasksView() {
  const [tasks,setTasks] = useState(["Revisar mensagens sinalizadas"]);
  const [draft,setDraft] = useState("");
  return <Workspace title="Tarefas" eyebrow="MINHA AGENDA"><div className="task-board">
    <section className="task-column"><header><span>HOJE</span><b>{tasks.length}</b></header>
      {tasks.map((task,i)=><button className="task-card" key={i}><i><Icon name="check" size={13}/></i><span>{task}</span><Icon name="more" size={15}/></button>)}
      <div className="quick-add"><Icon name="plus" size={15}/><input value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Adicionar tarefa" onKeyDown={e=>{if(e.key==="Enter"&&draft.trim()){setTasks(v=>[...v,draft.trim()]);setDraft("");}}}/></div>
    </section>
    <section className="task-column muted"><header><span>PRÓXIMAS</span><b>0</b></header><p className="mini-empty">Sem tarefas futuras.</p></section>
  </div></Workspace>;
}

function NotesView() {
  const [notes,setNotes] = useState([{title:"Bem-vindo ao Seven Mail",body:"Notas rápidas ficam junto do seu fluxo de comunicação."}]);
  return <Workspace title="Notas rápidas" eyebrow="NOTAS" action="Nova nota" onAction={()=>setNotes(v=>[{title:"Nova nota",body:"Clique para editar."},...v])}><div className="notes">
    {notes.map((note,i)=><article className="note" key={i}><i>●</i><h3>{note.title}</h3><p>{note.body}</p><small>agora</small></article>)}
  </div></Workspace>;
}

function RulesView() {
  return <Workspace title="Regras" eyebrow="AUTOMAÇÕES" action="Nova regra"><div className="rule-card">
    <div className="empty-symbol"><Icon name="rule" size={28}/></div><h2>Automatize a caixa de entrada</h2><p>Combine remetente, domínio, assunto, palavras, tamanho, anexos e prioridade com ações encadeadas.</p>
    <div className="rule-flow"><span>SE <b>remetente contém</b></span><Icon name="chevron" size={14}/><span>ENTÃO <b>mover para pasta</b></span><Icon name="chevron" size={14}/><span><b>marcar categoria</b></span></div>
  </div></Workspace>;
}

function SettingsView({initialCategory,settings,onChange,runtime,accounts,activeAccountId,onAccountsChange,signatures,onSaveSignature,onDeleteSignature,profiles,activeProfileId,onActivateProfile,onSaveProfile,onDeleteProfile,onUpdateInfo}:{initialCategory?:SettingsCategory;settings:AppSettings;onChange:(s:AppSettings)=>void;runtime?:RuntimeInfo;accounts:AccountProfile[];activeAccountId?:string;onAccountsChange:(accounts:AccountProfile[])=>void;signatures:SignatureItem[];onSaveSignature:(signature:SignatureItem)=>Promise<void>;onDeleteSignature:(signature:SignatureItem)=>Promise<void>;profiles:ProfileItem[];activeProfileId?:string;onActivateProfile:(profile:ProfileItem|null)=>void;onSaveProfile:(profile:ProfileItem)=>Promise<void>;onDeleteProfile:(profile:ProfileItem)=>Promise<void>;onUpdateInfo:(info:UpdateInfo)=>void}) {
  const set = <K extends keyof AppSettings>(key:K,value:AppSettings[K])=>onChange({...settings,[key]:value});

  function toggleWorkDay(day:number){
    const current=settings.workDays??[1,2,3,4,5];
    const next=current.includes(day)?current.filter((item)=>item!==day):[...current,day].sort();
    set("workDays",next);
  }

  function setWorkHour(day:number,field:"start"|"end",value:string){
    const current=settings.workHours??{};
    const existing=current[String(day)]??{start:"08:00",end:"18:00"};
    set("workHours",{...current,[String(day)]:{...existing,[field]:value}});
  }

  function moveNavItem(id:AppSection,direction:-1|1){
    const order=[...(settings.navOrder??NAV.map((item)=>item.id))];
    const index=order.indexOf(id);
    if(index<0) return;
    const target=index+direction;
    if(target<0||target>=order.length) return;
    [order[index],order[target]]=[order[target],order[index]];
    set("navOrder",order);
  }

  function toggleNavItem(id:AppSection){
    if(id==="settings") return;
    const hidden=settings.hiddenNavItems??[];
    set("hiddenNavItems",hidden.includes(id)?hidden.filter((item)=>item!==id):[...hidden,id]);
  }

  async function exportBackup(encrypted=false) {
    const password=encrypted?window.prompt("Senha para criptografar o backup")?.trim():"";
    if(encrypted&&(!password||password.length<6)){
      if(password!==undefined) window.alert("Use uma senha com pelo menos 6 caracteres.");
      return;
    }
    if(encrypted){
      const confirmation=window.prompt("Confirme a senha do backup")?.trim();
      if(confirmation!==password){
        window.alert("As senhas não coincidem.");
        return;
      }
    }

    const destination = await saveDialog({
      defaultPath:encrypted?"seven-mail-backup.encrypted.json":"seven-mail-backup.json",
      filters:[{name:encrypted?"Backup criptografado Seven Mail":"Backup Seven Mail",extensions:["json"]}],
    });
    if (!destination) return;
    const workspace = await bridge.exportWorkspace();
    const backup = {
      format:"seven-mail-backup",
      version:1,
      exportedAt:new Date().toISOString(),
      settings,
      accounts,
      workspace,
    };
    const plain=JSON.stringify(backup,null,2);
    await bridge.writeTextFile(destination,encrypted?await encryptBackupJson(plain,password!):plain);
  }

  function chooseMigrationAccount(): AccountProfile | undefined {
    if(accounts.length===0){
      window.alert("Adicione uma conta antes de importar arquivos de migração.");
      return undefined;
    }
    if(accounts.length===1) return accounts[0];
    const email=window.prompt(
      "Conta que receberá os dados importados",
      accounts.find((account)=>account.isDefault)?.email??accounts[0].email,
    )?.trim();
    if(!email) return undefined;
    const account=accounts.find((item)=>item.email.toLocaleLowerCase("pt-BR")===email.toLocaleLowerCase("pt-BR"));
    if(!account) window.alert("Conta não encontrada.");
    return account;
  }

  async function importPstArchive() {
    const account=chooseMigrationAccount();
    if(!account) return;
    const selected=await open({
      multiple:false,
      directory:false,
      filters:[{name:"Arquivos Outlook (PST e OST)",extensions:["pst","ost"]}],
    });
    if(!selected||Array.isArray(selected)) return;
    if(!window.confirm("Importar uma cópia local deste arquivo Outlook? O arquivo original não será alterado. Importar novamente pode duplicar itens.")) return;
    try {
      const report=await bridge.importPst(account.id,selected);
      const notes=[
        `${report.imported} item(ns) recuperado(s) do ${report.format.toUpperCase()}.`,
        report.skippedItems>0?`${report.skippedItems} item(ns) não recuperado(s).`:null,
        report.skippedFolders>0?`${report.skippedFolders} pasta(s) não acessível(is).`:null,
        report.unavailableAttachments>0?`${report.unavailableAttachments} anexo(s) indisponível(is) ou não suportado(s).`:null,
        report.namedPropertiesUnavailable?"Algumas propriedades de calendário, categorias e contatos não puderam ser lidas.":null,
        "As mensagens importadas aparecem nas pastas Importado PST/OST. O arquivo original foi preservado."
      ].filter(Boolean);
      window.alert(notes.join("\n"));
      window.location.reload();
    } catch(error) {
      window.alert(`Não foi possível concluir a importação: ${String(error)}`);
    }
  }

  async function exportPstArchive() {
    const destination=await saveDialog({
      defaultPath:"seven-mail-mailbox.pst",
      filters:[{name:"Arquivo PST",extensions:["pst"]}],
    });
    if(!destination) return;
    const count=await bridge.exportPst(undefined,destination);
    window.alert(count===1?"1 item exportado para PST.":`${count} itens exportados para PST (mensagens, contatos, calendários ou tarefas).`);
  }

  async function importBackup() {
    const selected = await open({
      multiple:false,
      directory:false,
      filters:[{name:"Backup Seven Mail",extensions:["json"]}],
    });
    if (!selected || Array.isArray(selected)) return;
    let raw = await bridge.readTextFile(selected);
    const envelope=JSON.parse(raw) as {format?:string};
    if(envelope.format==="seven-mail-backup-encrypted"){
      const password=window.prompt("Senha do backup criptografado")??"";
      if(!password) return;
      raw=await decryptBackupJson(raw,password);
    }
    const backup = JSON.parse(raw) as {
      format?:string;
      settings?:Partial<AppSettings>;
      accounts?:AccountProfile[];
      workspace?:WorkspaceDocument[];
    };
    if (backup.format!=="seven-mail-backup") {
      throw new Error("Este arquivo não é um backup válido do Seven Mail.");
    }
    if (Array.isArray(backup.workspace)) {
      await bridge.importWorkspace(backup.workspace);
    }
    if (Array.isArray(backup.accounts)) {
      for (const account of backup.accounts) await bridge.saveAccount(account);
      onAccountsChange(backup.accounts);
    }
    if (backup.settings) {
      onChange({...DEFAULT_SETTINGS,...backup.settings});
    }
    window.alert("Backup restaurado. Credenciais de e-mail não fazem parte do backup e continuam protegidas pelo Keyring do sistema.");
    window.location.reload();
  }

  async function configureAppLock() {
    const configured=await bridge.hasAppLock();
    const currentPin=configured?window.prompt("Digite o PIN atual"):undefined;
    if(configured && !currentPin) return;
    const pin=window.prompt("Crie um PIN para bloquear o Seven Mail")?.trim();
    if(!pin) return;
    const confirmation=window.prompt("Confirme o PIN")?.trim();
    if(confirmation!==pin){
      window.alert("Os PINs não coincidem.");
      return;
    }
    await bridge.setAppLock(pin,currentPin??undefined);
    set("appLockEnabled",true);
    window.dispatchEvent(new CustomEvent("seven-mail:app-lock-changed",{detail:true}));
    window.alert("Bloqueio do aplicativo ativado.");
  }

  async function disableAppLock() {
    const pin=window.prompt("Digite o PIN atual para desativar o bloqueio")??"";
    if(!pin) return;
    await bridge.clearAppLock(pin);
    set("appLockEnabled",false);
    window.dispatchEvent(new CustomEvent("seven-mail:app-lock-changed",{detail:false}));
  }

  async function secureWipeLocalData() {
    if(!window.confirm("Isso apagará de forma segura cache, fila offline e workspace local. Contas e credenciais do Keyring serão preservadas. Continuar?")) return;
    if(!window.confirm("Confirma a limpeza segura dos dados locais?")) return;
    await bridge.secureClearLocalData();
    localStorage.removeItem("seven-mail:search-history");
    window.alert("Dados locais removidos com sobrescrita. O Seven Mail será reiniciado.");
    window.location.reload();
  }

  function toggleQuickAction(action:NonNullable<AppSettings["quickActions"]>[number]){
    const current=settings.quickActions??[];
    set("quickActions",current.includes(action)?current.filter((item)=>item!==action):[...current,action].slice(-4));
  }

  function addConditionalMailRule(){
    const field=window.prompt("Campo: from, subject, category ou priority","from")?.trim() as "from"|"subject"|"category"|"priority"|undefined;
    if(!field||!["from","subject","category","priority"].includes(field)) return;
    const value=window.prompt("Valor a destacar")?.trim();
    if(!value) return;
    const accent=window.prompt("Cor (hex ou CSS)","#6f60f4")?.trim()||"#6f60f4";
    set("conditionalMailRules",[...(settings.conditionalMailRules??[]),{id:crypto.randomUUID(),field,value,accent}]);
  }

  function createQuickStep(){
    const name=window.prompt("Nome da ação rápida composta")?.trim();
    if(!name) return;
    const raw=window.prompt(
      "Ações separadas por vírgula: archive, delete, read, flag, pin, category, move",
      "read,archive",
    )?.trim();
    if(!raw) return;
    const allowed=new Set(["archive","delete","read","flag","pin","category","move"]);
    const kinds=raw.split(",").map((value)=>value.trim().toLowerCase()).filter((value)=>allowed.has(value));
    if(kinds.length===0){
      window.alert("Nenhuma ação válida informada.");
      return;
    }
    const actions=kinds.map((kind)=>{
      let target:string|undefined;
      if(kind==="category") target=window.prompt("Nome da categoria para o Quick Step")?.trim()||undefined;
      if(kind==="move") target=window.prompt("Pasta IMAP de destino para o Quick Step")?.trim()||undefined;
      return {kind:kind as NonNullable<AppSettings["quickSteps"]>[number]["actions"][number]["kind"],target};
    });
    const shortcut=window.prompt("Atalho opcional (ex.: ctrl+shift+1)")?.trim().toLowerCase()||undefined;
    set("quickSteps",[...(settings.quickSteps??[]),{id:crypto.randomUUID(),name,shortcut,actions}]);
  }

  function removeQuickStep(id:string){
    set("quickSteps",(settings.quickSteps??[]).filter((step)=>step.id!==id));
  }

    return <SettingsNavigation initialCategory={initialCategory} sections={{
      general:<>
    <div className="settings-row"><div><h3>Menu lateral</h3><p>Escolha a ordem e quais áreas ficam visíveis no menu principal.</p></div><div className="nav-customizer">{(settings.navOrder??NAV.map((item)=>item.id)).map((id,index,order)=>{const item=NAV.find((nav)=>nav.id===id);if(!item)return null;const hidden=(settings.hiddenNavItems??[]).includes(id);return <article key={id}><Icon name={item.icon} size={14}/><span>{item.label}</span><label><input type="checkbox" aria-label={`Mostrar ${item.label}`} checked={!hidden} disabled={id==="settings"} onChange={()=>toggleNavItem(id)}/> Visível</label><button type="button" className="icon-button" aria-label={`Mover ${item.label} para cima`} title="Mover para cima" disabled={index===0} onClick={()=>moveNavItem(id,-1)}>↑</button><button type="button" className="icon-button" aria-label={`Mover ${item.label} para baixo`} title="Mover para baixo" disabled={index===order.length-1} onClick={()=>moveNavItem(id,1)}>↓</button></article>;})}</div></div>
    <div className="settings-row"><div><h3>Atalhos de teclado</h3><p>Personalize os atalhos principais. Use formatos como <code>ctrl+n</code>, <code>shift+r</code> ou <code>delete</code>.</p></div><div className="shortcut-grid">{([
      ["newMessage","Novo e-mail"],
      ["search","Pesquisa"],
      ["reply","Responder"],
      ["replyAll","Responder a todos"],
      ["forward","Encaminhar"],
      ["archive","Arquivar"],
      ["delete","Excluir"],
      ["toggleRead","Lida / não lida"],
    ] as const).map(([key,label])=><label key={key}><span>{label}</span><input value={(settings.shortcuts??DEFAULT_SETTINGS.shortcuts!)[key]} onChange={(event)=>set("shortcuts",{...(settings.shortcuts??DEFAULT_SETTINGS.shortcuts!),[key]:event.target.value.toLowerCase()})}/></label>)}</div></div>
    <div className="settings-row"><div><h3>Desktop</h3><p>Integração real com Windows, Linux e macOS.</p></div><div className="toggles"><button className="secondary" onClick={()=>void bridge.openDefaultMailSettings().then((message)=>window.alert(message)).catch((reason)=>window.alert(String(reason)))}><Icon name="mail" size={14}/> Definir como cliente padrão</button><label><span>Ao fechar a janela</span><select value={settings.closeBehavior??(settings.minimizeToTray?"tray":"exit")} onChange={e=>{const value=e.target.value as AppSettings["closeBehavior"];set("closeBehavior",value);set("minimizeToTray",value==="tray");}}><option value="tray">Minimizar para bandeja</option><option value="exit">Encerrar o aplicativo</option></select></label><label><input type="checkbox" checked={settings.startWithSystem} onChange={e=>set("startWithSystem",e.target.checked)}/> Iniciar com o sistema</label><label><input type="checkbox" checked={settings.autoUpdateEnabled!==false} onChange={e=>set("autoUpdateEnabled",e.target.checked)}/> Verificar atualizações automaticamente</label><small>Para consultar manualmente, use o botão em Sobre o Seven Mail.</small><label><input type="checkbox" checked={settings.confirmBeforeDelete} onChange={e=>set("confirmBeforeDelete",e.target.checked)}/> Confirmar exclusão</label></div></div>
      </>,
      appearance:<>
<AppearanceSettings settings={settings} onChange={onChange}/>
      </>,
      accounts:<>
    <ProfilesPanel accounts={accounts} profiles={profiles} activeProfileId={activeProfileId} onActivate={onActivateProfile} onSave={onSaveProfile} onDelete={onDeleteProfile}/>
    <AccountsPanel accounts={accounts} onChange={onAccountsChange}/>
      </>,
      mail:<>
    <div className="settings-row"><div><h3>Quick Steps</h3><p>Combine múltiplas ações em um único botão e, opcionalmente, associe um atalho.</p></div><div className="quick-step-settings"><button className="secondary" onClick={createQuickStep}><Icon name="plus" size={13}/> Novo Quick Step</button>{(settings.quickSteps??[]).length===0?<small>Nenhuma ação composta configurada.</small>:(settings.quickSteps??[]).map((step)=><article key={step.id}><span><b>{step.name}</b><small>{step.actions.map((action)=>action.target?`${action.kind} → ${action.target}`:action.kind).join(" · ")}</small></span>{step.shortcut&&<kbd>{step.shortcut}</kbd>}<button className="icon-button" aria-label={`Excluir ${step.name}`} onClick={()=>removeQuickStep(step.id)}><Icon name="trash" size={13}/></button></article>)}</div></div>
    <div className="settings-row"><div><h3>Lista de mensagens</h3><p>Escolha ações rápidas e destaques condicionais.</p></div><div className="inbox-preferences"><div><b>Ações rápidas</b>{(["archive","delete","flag","read","pin"] as const).map((action)=><label key={action}><input type="checkbox" checked={(settings.quickActions??[]).includes(action)} onChange={()=>toggleQuickAction(action)}/>{action==="archive"?"Arquivar":action==="delete"?"Excluir":action==="flag"?"Sinalizar":action==="read"?"Lida/não lida":"Fixar"}</label>)}</div><div className="conditional-rules"><header><b>Formatação condicional</b><button className="secondary" onClick={addConditionalMailRule}><Icon name="plus" size={12}/> Regra</button></header>{(settings.conditionalMailRules??[]).map((rule)=><span key={rule.id}><i style={{background:rule.accent}}/>{rule.field}: {rule.value}<button aria-label="Excluir regra" onClick={()=>set("conditionalMailRules",(settings.conditionalMailRules??[]).filter((item)=>item.id!==rule.id))}><Icon name="x" size={10}/></button></span>)}</div></div></div>
    <div className="settings-row"><div><h3>Lista de mensagens</h3><p>Caixa prioritária, paginação e comportamento após ações.</p></div><div className="toggles"><label><input type="checkbox" checked={settings.focusInboxEnabled!==false} onChange={e=>set("focusInboxEnabled",e.target.checked)}/> Usar Prioritária e Outros</label><label><input type="checkbox" checked={settings.showSenderPhotos!==false} onChange={e=>set("showSenderPhotos",e.target.checked)}/> Mostrar fotos/iniciais dos remetentes</label><label><input type="checkbox" checked={settings.openNextAfterDelete!==false} onChange={e=>set("openNextAfterDelete",e.target.checked)}/> Abrir próxima mensagem após mover/excluir</label><label><span>Mensagens por página</span><select value={settings.mailPageSize??50} onChange={e=>set("mailPageSize",Number(e.target.value) as AppSettings["mailPageSize"])}><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></label><label><span>Limite por anexo</span><select value={settings.maxAttachmentMb??25} onChange={e=>set("maxAttachmentMb",Number(e.target.value) as AppSettings["maxAttachmentMb"])}><option value={10}>10 MB</option><option value={25}>25 MB</option><option value={50}>50 MB</option><option value={100}>100 MB</option></select></label></div></div>
    <div className="settings-row"><div><h3>Envio</h3><p>Defina o atraso usado para desfazer um envio e a confirmação antes de colocar a mensagem na fila.</p></div><div className="send-settings"><select value={settings.sendDelaySeconds} onChange={e=>set("sendDelaySeconds",Number(e.target.value) as AppSettings["sendDelaySeconds"])}><option value={0}>Imediato</option><option value={5}>Desfazer por 5 s</option><option value={10}>Desfazer por 10 s</option><option value={20}>Desfazer por 20 s</option><option value={30}>Desfazer por 30 s</option></select><label><input type="checkbox" checked={settings.confirmBeforeSend} onChange={e=>set("confirmBeforeSend",e.target.checked)}/> Confirmar antes de enviar</label></div></div>
    <div className="settings-row"><div><h3>Escrita e idioma</h3><p>Assistência local de composição e dicionário personalizado.</p></div><div className="send-settings"><label><span>Idioma de composição</span><select value={settings.composeLanguage??"pt-BR"} onChange={e=>set("composeLanguage",e.target.value)}><option value="pt-BR">Português (Brasil)</option><option value="pt-PT">Português (Portugal)</option><option value="en-US">English (US)</option><option value="es-ES">Español</option></select></label><label><input type="checkbox" checked={settings.autoCorrectEnabled!==false} onChange={e=>set("autoCorrectEnabled",e.target.checked)}/> Autocorreção conservadora</label><label><input type="checkbox" checked={settings.autoCapitalizeEnabled!==false} onChange={e=>set("autoCapitalizeEnabled",e.target.checked)}/> Capitalização automática</label><div className="dictionary-editor"><b>Dicionário personalizado</b><div>{(settings.customDictionary??[]).map((word)=><span key={word}>{word}<button onClick={()=>set("customDictionary",(settings.customDictionary??[]).filter((item)=>item!==word))}><Icon name="x" size={10}/></button></span>)}</div><button className="secondary" onClick={()=>{const word=window.prompt("Palavra para adicionar ao dicionário")?.trim();if(word)set("customDictionary",[...new Set([...(settings.customDictionary??[]),word])]);}}><Icon name="plus" size={12}/> Palavra</button></div></div></div>
    <div className="settings-row"><div><h3>Ausência e encaminhamento</h3><p>Automação local executada durante sincronizações enquanto o Seven Mail estiver em execução.</p></div><div className="send-settings"><label><input type="checkbox" checked={Boolean(settings.autoReplyEnabled)} onChange={e=>set("autoReplyEnabled",e.target.checked)}/> Resposta automática</label>{settings.autoReplyEnabled&&<><input value={settings.autoReplySubject??""} onChange={e=>set("autoReplySubject",e.target.value)} placeholder="Assunto"/><textarea value={settings.autoReplyBody??""} onChange={e=>set("autoReplyBody",e.target.value)} placeholder="Mensagem de ausência"/><div className="quiet-hours"><label><span>Início</span><input type="datetime-local" value={settings.autoReplyStart?.slice(0,16)??""} onChange={e=>set("autoReplyStart",e.target.value||undefined)}/></label><label><span>Fim</span><input type="datetime-local" value={settings.autoReplyEnd?.slice(0,16)??""} onChange={e=>set("autoReplyEnd",e.target.value||undefined)}/></label></div></>}<label><input type="checkbox" checked={Boolean(settings.autoForwardEnabled)} onChange={e=>set("autoForwardEnabled",e.target.checked)}/> Encaminhamento automático</label>{settings.autoForwardEnabled&&<input type="email" value={settings.autoForwardAddress??""} onChange={e=>set("autoForwardAddress",e.target.value)} placeholder="destino@dominio.com"/>}</div></div>
      </>,
      signatures:<>
    <SignaturesPanel accounts={accounts} activeAccountId={activeAccountId} signatures={signatures} onSave={onSaveSignature} onDelete={onDeleteSignature}/>
    <ComposerAssetsPanel/>
      </>,
      calendar:<>
    <div className="settings-row"><div><h3>Idioma, data e hora</h3><p>Preferências regionais usadas no calendário e nas áreas principais.</p></div><div className="regional-settings">
      <label><span>Idioma</span><select value={settings.locale??"pt-BR"} onChange={e=>set("locale",e.target.value as AppSettings["locale"])}><option value="pt-BR">Português (Brasil)</option><option value="en-US">English (US)</option><option value="es-ES">Español</option></select></label>
      <label><span>Formato de data</span><select value={settings.dateFormat??"short"} onChange={e=>set("dateFormat",e.target.value as AppSettings["dateFormat"])}><option value="short">Curta</option><option value="medium">Média</option><option value="long">Longa</option></select></label>
      <label><span>Formato de hora</span><select value={settings.timeFormat??"24"} onChange={e=>set("timeFormat",e.target.value as AppSettings["timeFormat"])}><option value="24">24 horas</option><option value="12">12 horas</option></select></label>
      <label><span>Primeiro dia</span><select value={settings.firstDayOfWeek??0} onChange={e=>set("firstDayOfWeek",Number(e.target.value) as AppSettings["firstDayOfWeek"])}><option value={0}>Domingo</option><option value={1}>Segunda-feira</option><option value={6}>Sábado</option></select></label>
      <label><span>Fuso principal</span><input value={settings.timezone??Intl.DateTimeFormat().resolvedOptions().timeZone} onChange={e=>set("timezone",e.target.value)}/></label>
      <label><span>Fusos secundários</span><input value={(settings.secondaryTimezones??[]).join(", ")} onChange={e=>set("secondaryTimezones",e.target.value.split(",").map((item)=>item.trim()).filter(Boolean))} placeholder="America/New_York, Europe/London"/></label>
    </div></div>
    <div className="settings-row"><div><h3>Horário de trabalho</h3><p>Define semana útil, expediente por dia e local de trabalho.</p></div><div className="work-settings"><label><span>Local de trabalho</span><input value={settings.workplace??""} onChange={e=>set("workplace",e.target.value)} placeholder="Escritório, Casa, Híbrido"/></label><div className="work-day-grid">{[0,1,2,3,4,5,6].map((day)=>{const labels=["Domingo","Segunda","Terça","Quarta","Quinta","Sexta","Sábado"];const enabled=(settings.workDays??[1,2,3,4,5]).includes(day);const hours=settings.workHours?.[String(day)]??{start:"08:00",end:"18:00"};return <article className={enabled?"active":""} key={day}><label><input type="checkbox" checked={enabled} onChange={()=>toggleWorkDay(day)}/>{labels[day]}</label><input type="time" aria-label={`Início do expediente: ${labels[day]}`} disabled={!enabled} value={hours.start} onChange={e=>setWorkHour(day,"start",e.target.value)}/><input type="time" aria-label={`Fim do expediente: ${labels[day]}`} disabled={!enabled} value={hours.end} onChange={e=>setWorkHour(day,"end",e.target.value)}/></article>;})}</div></div></div>
      </>,
      sync:<>
    <div className="settings-row"><div><h3>Sincronização e notificações</h3><p>Atualização automática, retenção local e uso de recursos.</p></div><div className="send-settings"><label><span>Intervalo</span><select value={settings.syncIntervalMinutes} onChange={e=>set("syncIntervalMinutes",Number(e.target.value) as AppSettings["syncIntervalMinutes"])}><option value={1}>A cada 1 minuto</option><option value={5}>A cada 5 minutos</option><option value={10}>A cada 10 minutos</option><option value={15}>A cada 15 minutos</option><option value={30}>A cada 30 minutos</option></select></label><label><span>Retenção local</span><select value={settings.localRetentionDays??90} onChange={e=>set("localRetentionDays",Number(e.target.value) as AppSettings["localRetentionDays"])}><option value={0}>Sem limite</option><option value={7}>7 dias</option><option value={14}>14 dias</option><option value={30}>30 dias</option><option value={90}>90 dias</option><option value={180}>180 dias</option><option value={365}>1 ano</option></select></label><label><span>Sincronizações simultâneas</span><select value={settings.maxConcurrentSyncs??2} onChange={e=>set("maxConcurrentSyncs",Number(e.target.value) as AppSettings["maxConcurrentSyncs"])}><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option><option value={4}>4</option></select></label><label><input type="checkbox" checked={Boolean(settings.batterySaverEnabled)} onChange={e=>set("batterySaverEnabled",e.target.checked)}/> Economia de bateria (reduz a frequência em segundo plano)</label><label><input type="checkbox" checked={Boolean(settings.memorySaverEnabled)} onChange={e=>set("memorySaverEnabled",e.target.checked)}/> Economia de memória (menos mensagens por lote)</label><label><input type="checkbox" checked={settings.notificationsEnabled} onChange={e=>set("notificationsEnabled",e.target.checked)}/> Notificações nativas de e-mails e lembretes</label><label><input type="checkbox" checked={Boolean(settings.autoDeclineConflicts)} onChange={e=>set("autoDeclineConflicts",e.target.checked)}/> Recusar automaticamente convites que conflitam com a agenda</label><label><input type="checkbox" checked={Boolean(settings.quietHoursEnabled)} onChange={e=>set("quietHoursEnabled",e.target.checked)}/> Horário silencioso</label>{settings.quietHoursEnabled&&<div className="quiet-hours"><label><span>De</span><input type="time" value={settings.quietHoursStart??"22:00"} onChange={e=>set("quietHoursStart",e.target.value)}/></label><label><span>Até</span><input type="time" value={settings.quietHoursEnd??"07:00"} onChange={e=>set("quietHoursEnd",e.target.value)}/></label></div>}</div></div>
      </>,
      privacy:<>
    <div className="settings-row"><div><h3>Privacidade de mensagens</h3><p>Reduz rastreamento e alerta sobre conteúdo potencialmente perigoso.</p></div><div className="toggles"><label><input type="checkbox" checked={settings.blockRemoteContent!==false} onChange={e=>set("blockRemoteContent",e.target.checked)}/> Bloquear imagens e conteúdo remoto</label><label><input type="checkbox" checked={settings.warnSuspiciousLinks!==false} onChange={e=>set("warnSuspiciousLinks",e.target.checked)}/> Avisar antes de abrir links suspeitos</label></div></div>
    <div className="settings-row"><div><h3>Bloqueio do aplicativo</h3><p>PIN protegido pelo Keyring. Pode bloquear automaticamente após inatividade.</p></div><div className="send-settings">{settings.appLockEnabled?<><button className="secondary" onClick={()=>void configureAppLock()}><Icon name="lock" size={14}/> Alterar PIN</button><button className="danger-link" onClick={()=>void disableAppLock()}>Desativar bloqueio</button></>:<button className="secondary" onClick={()=>void configureAppLock()}><Icon name="lock" size={14}/> Ativar bloqueio</button>}<label><span>Bloquear após</span><select disabled={!settings.appLockEnabled} value={settings.appLockMinutes??5} onChange={e=>set("appLockMinutes",Number(e.target.value) as AppSettings["appLockMinutes"])}><option value={0}>Somente manual</option><option value={1}>1 minuto</option><option value={5}>5 minutos</option><option value={15}>15 minutos</option><option value={30}>30 minutos</option></select></label></div></div>
        <SenderPoliciesPanel settings={settings} onChange={onChange}/>
      </>,
      certificates:<>
    <SmimePanel accounts={accounts}/>
    <CorporatePoliciesPanel accounts={accounts}/>
      </>,
      data:<>
    <div className="settings-row"><div><h3>Dados locais</h3><p>Cache pode ser limpo sem tocar na fila de saída. Backup inclui workspace, preferências e metadados das contas; senhas ficam somente no Keyring.</p></div><div className="paths"><span><b>Dados</b>{runtime?.dataDir||"Carregando..."}</span><span><b>Cache</b>{runtime?.cacheDir||"Carregando..."}</span><span><b>Fila</b>{runtime?.queueDir||"Carregando..."}</span><div className="data-actions"><button className="secondary" onClick={()=>void exportBackup(false)}><Icon name="download" size={14}/> Exportar backup</button><button className="secondary" onClick={()=>void exportBackup(true)}><Icon name="lock" size={14}/> Backup criptografado</button><button className="secondary" onClick={()=>void importBackup()}><Icon name="upload" size={14}/> Restaurar backup</button><button className="secondary" onClick={()=>void importPstArchive()}><Icon name="upload" size={14}/> Importar PST/OST</button><button className="secondary" onClick={()=>void exportPstArchive()}><Icon name="download" size={14}/> Exportar PST</button><button className="secondary" onClick={()=>bridge.clearCache()}>Limpar apenas cache</button><button className="danger-link" onClick={()=>void secureWipeLocalData()}>Limpeza segura</button></div></div></div>
      </>,
      cloud:<>
    <CloudPanel/>
      </>,
      extensions:<>
    <ExtensionsPanel/>
      </>,
      about:<>
    <div className="settings-row brand-settings-row"><div><h3>Sobre o Seven Mail</h3><p>Identidade e informações do aplicativo.</p></div><SettingsAbout runtime={runtime} onUpdateInfo={onUpdateInfo}/></div>
      </>,
    }}/>;
}

function Workspace({title,eyebrow,action,onAction,children,className}:{title:string;eyebrow:string;action?:string;onAction?:()=>void;children:ReactNode;className?:string}) {
  return <div className={className?`workspace ${className}`:"workspace"} tabIndex={0} role="region" aria-label={title}><header className="workspace-header"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1></div>{action&&<button className="primary" onClick={onAction}><Icon name="plus" size={15}/>{action}</button>}</header>{children}</div>;
}
function Feature({icon,title,children}:{icon:IconName;title:string;children:ReactNode}) { return <article className="feature"><div className="empty-symbol small-symbol"><Icon name={icon}/></div><h3>{title}</h3><p>{children}</p></article>; }

export default function App() {
  const [locked, setLocked] = useState<boolean | null>(null);
  const [lockError, setLockError] = useState("");
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const compactLaunch = new URLSearchParams(window.location.search).has("message");
  useEffect(() => {
    if (locked !== false) setWorkspaceReady(false);
  }, [locked]);
  useEffect(() => {
    if (locked === true || (locked === false && workspaceReady)) revealNativeStartup();
  }, [locked, workspaceReady]);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) {
      setLocked(false);
      return;
    }
    let disposed = false;
    let refreshing = false;
    let generation = 0;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      const requestGeneration = generation;
      try {
        const value = await bridge.isAppLocked();
        if (!disposed && requestGeneration === generation) {
          setLocked(value);
          setLockError("");
        }
      } catch (error) {
        if (!disposed && requestGeneration === generation) {
          setLocked(true);
          setLockError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        refreshing = false;
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    const onLock = () => { generation += 1; setLocked(true); };
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("seven-mail:native-locked", onLock);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("seven-mail:native-locked", onLock);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);
  if (locked) return <>
    <AppLockScreen onUnlock={async (pin) => {
      const accepted = await bridge.verifyAppLock(pin);
      if (accepted) { setWorkspaceReady(false); setLocked(false); setLockError(""); }
      return accepted;
    }}/>
    {lockError && <div role="alert" className="form-error">{lockError}</div>}
  </>;
  return <>
    <LaunchScreen ready={locked === false && workspaceReady} compact={compactLaunch}/>
    {locked === false && <UnlockedApp onBootReady={setWorkspaceReady}/>}
  </>;
}

async function lockNativeApp() {
  await bridge.lockApp();
  window.dispatchEvent(new Event("seven-mail:native-locked"));
}

function UnlockedApp({ onBootReady }: { onBootReady: (ready: boolean) => void }) {
  const launchParams = new URLSearchParams(window.location.search);
  const launchMessageId = launchParams.get("message") ?? undefined;
  const launchAccountId = launchParams.get("account") ?? undefined;
  const [section,setSection] = useState<AppSection>("mail");
  const [ribbonCollapsed,setRibbonCollapsed]=useState(false);
  const [settingsTarget,setSettingsTarget]=useState<{category:SettingsCategory;revision:number}>({category:"appearance",revision:0});
  function openSettings(category:SettingsCategory){
    setSettingsTarget(current=>({category,revision:current.revision+1}));
    setSection("settings");
    setGlobalSearchOpen(false);
  }
  const [meetingDraft,setMeetingDraft]=useState<CalendarEvent|null>(null);
  const [geminiOpen,setGeminiOpen]=useState(false);
  const [geminiSelectedMail,setGeminiSelectedMail]=useState<MailMessage>();
  const [geminiConnectionMode,setGeminiConnectionMode]=useState<"connect"|"replace"|null>(null);
  const [geminiCredentialEpoch,setGeminiCredentialEpoch]=useState(0);
  const [geminiPreferencesRequest,setGeminiPreferencesRequest]=useState(0);
  const requireGeminiConnection=useCallback(()=>{setGeminiOpen(false);setGeminiConnectionMode("connect");},[]);
  const openConnectedGemini=useCallback((changed:boolean)=>{if(changed)setGeminiCredentialEpoch(value=>value+1);setGeminiConnectionMode(null);setGeminiOpen(true);},[]);
  const [accounts,setAccounts] = useState<AccountProfile[]>([]);
  const [activeId,setActiveId] = useState<string|undefined>(launchAccountId);
  const [messages,setMessages] = useState<MailMessage[]>([]);
  const [quickNotifications,setQuickNotifications] = useState<MailMessage[]>([]);
  const notifiedMessageKeys=useRef(new Set<string>());
  const notificationBatch=useRef<MailMessage[]>([]);
  const notificationTimer=useRef<number|undefined>(undefined);
  const notificationClearTimer=useRef<number|undefined>(undefined);
  const nextNotificationAt=useRef(0);
  const [updateInfo,setUpdateInfo] = useState<UpdateInfo>();
  const dismissedUpdate = useRef<{version:string;at:number}|null>(null);
  const [remoteMailFolders,setMailFolders] = useState<MailFolder[]>(FALLBACK_FOLDERS);
  // Archive folders are local snapshots, never IMAP paths.
  const mailFolders=useMemo(()=>{
    const archiveFolders=new Map<string,MailFolder>();
    for(const message of messages){
      if(message.remoteId||!(message.sourceFormat==="ost"||message.sourceFormat==="pst")||!/^Importado (PST|OST)\//.test(message.folder))continue;
      const path=`local:outlook:${message.folder}`;
      archiveFolders.set(path,{name:message.folder,path,role:"custom"});
    }
    return [...remoteMailFolders,...Array.from(archiveFolders.values()).sort((a,b)=>a.name.localeCompare(b.name,"pt-BR"))];
  },[messages,remoteMailFolders]);
  const [selectedFolder,setSelectedFolder] = useState<MailFolder>(FALLBACK_FOLDERS[0]);
  const mailboxNavigation=useRef<{accountId:string;folder:MailFolder}|null>(null);
  const [runtime,setRuntime] = useState<RuntimeInfo>();
  const [composeOpen,setComposeOpen] = useState(false);
  const [draftToOpen,setDraftToOpen] = useState<ComposeDraft>();
  const [localDrafts,setLocalDrafts] = useState<ComposeDraft[]>([]);
  const [accountOpen,setAccountOpen] = useState(false);
  const [undoSend,setUndoSend] = useState<{id:string;expiresAt:number}|null>(null);
  const [search,setSearch] = useState("");
  const [indexedMessageIds,setIndexedMessageIds] = useState<string[]|null>(null);
  const [searchHistory,setSearchHistory] = useState<string[]>(()=>{
    try{return JSON.parse(localStorage.getItem("seven-mail:search-history")||"[]");}catch{return [];}
  });
  const [workspaceSearchResults,setWorkspaceSearchResults] = useState<WorkspaceDocument[]>([]);
  const [globalSearchOpen,setGlobalSearchOpen] = useState(false);
  const [focusMessageId,setFocusMessageId] = useState<MessageFocus|undefined>(()=>launchMessageId?{id:launchMessageId,accountId:launchAccountId}:undefined);
  const consumeMessageFocus=useCallback((request:MessageFocus)=>setFocusMessageId(current=>current===request?undefined:current),[]);
  const [categories,setCategories] = useState<CategoryItem[]>([]);
  const [savedSearches,setSavedSearches] = useState<SavedSearchItem[]>([]);
  const [signatures,setSignatures] = useState<SignatureItem[]>([]);
  const [profiles,setProfiles] = useState<ProfileItem[]>([]);
  const [activeProfileId,setActiveProfileId] = useState<string|undefined>(()=>localStorage.getItem("seven-mail:active-profile")||undefined);
  const [syncState,setSyncState] = useState<"unknown"|"syncing"|"synced"|"error"|"offline">("unknown");
  const [lastSyncAt,setLastSyncAt] = useState<number>();
  const [syncError,setSyncError] = useState<string>();
  const [sendFeedback,setSendFeedback] = useState<TransferFeedback|null>(null);
  const [outboxBusy,setOutboxBusy]=useState(false);
  const [outboxSummary,setOutboxSummary]=useState({pending:0,retry:0,failed:0,uncertain:0});
  const [outboxWakeAt,setOutboxWakeAt]=useState<number>();
  const manualSyncRunning=useRef(false);

  const mailboxFailures=useRef(new Map<string,{accountId:string;detail:string}>());
  const confirmedReceives=useRef(new Set<string>());
  const folderRotation=useRef(new Map<string,{folders:MailFolder[];loadedAt:number;index:number}>());
  const activeReceives=useRef(0);
  const [receiveCount,setReceiveCount]=useState(0);
  const auxiliarySync=useRef(new Map<string,number>());
  const auxiliaryRunning=useRef(new Set<string>());
  const externalOpenInitialized = useRef(false);
  const [bootState,setBootState] = useState({
    runtime: false,
    accounts: false,
    workspace: false,
    messages: false,
  });
  const [lockConfigured,setLockConfigured]=useState(false);
  const [settings,setSettings] = useState<AppSettings>(()=>{
    try { return {...DEFAULT_SETTINGS,...JSON.parse(localStorage.getItem("seven-mail:settings")||"{}")}; } catch { return DEFAULT_SETTINGS; }
  });
  const [systemDark,setSystemDark]=useState(()=>window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(()=>{
    const media=window.matchMedia("(prefers-color-scheme: dark)");
    const update=()=>setSystemDark(media.matches);
    update();media.addEventListener("change",update);
    return()=>media.removeEventListener("change",update);
  },[]);
  const latestSettings=useRef(settings);
  latestSettings.current=settings;
  const [scheduleMailbox]=useState(()=>createMailboxScheduler<number>(()=>latestSettings.current.maxConcurrentSyncs??2));
  const effectiveTheme=resolveTheme(settings.theme,systemDark);
  useEffect(()=>{applyTheme(effectiveTheme,systemDark);},[effectiveTheme,systemDark]);
  const toggleTheme=()=>setSettings(current=>({...current,theme:nextTheme(current.theme,systemDark)}));


  const navItems=useMemo(()=>{
    const order=settings.navOrder??NAV.map((item)=>item.id);
    const hidden=new Set(settings.hiddenNavItems??[]);
    return order
      .map((id)=>NAV.find((item)=>item.id===id))
      .filter((item):item is (typeof NAV)[number]=>Boolean(item)&&(!hidden.has(item!.id)||item!.id==="settings"));
  },[settings.navOrder,settings.hiddenNavItems]);

  const activeProfile = profiles.find((profile)=>profile.id===activeProfileId);
  const profileAccounts = useMemo(()=>activeProfile
    ? accounts.filter((account)=>activeProfile.accountIds.includes(account.id))
    : accounts,[activeProfile,accounts]);
  const latestAccounts=useRef(profileAccounts);
  latestAccounts.current=profileAccounts;
  const unified = activeId==="__all__";
  const activeAccount = unified ? undefined : (profileAccounts.find(a=>a.id===activeId)||profileAccounts[0]);
  const currentMailbox=useRef({unified,accountId:activeAccount?.id});
  currentMailbox.current={unified,accountId:activeAccount?.id};
  const latestFolder=useRef(selectedFolder);
  latestFolder.current=selectedFolder;
  const composeAccount = activeAccount ?? profileAccounts.find((account)=>account.isDefault) ?? profileAccounts[0];
  const bootReady = bootState.runtime && bootState.accounts && bootState.workspace && bootState.messages;
  useEffect(() => { onBootReady(bootReady); }, [bootReady, onBootReady]);
  const unreadBadgeCount=useMemo(
    ()=>messages.filter((message)=>!message.isRead&&message.folder==="Caixa de entrada").length,
    [messages],
  );

  useEffect(()=>{
    if(!bootReady) return;
    document.title=unreadBadgeCount>0?`(${unreadBadgeCount}) Seven Mail`:"Seven Mail";
    if("__TAURI_INTERNALS__" in window)void getCurrentWindow().setBadgeCount(unreadBadgeCount>0?unreadBadgeCount:undefined).catch(()=>undefined);
  },[bootReady,unreadBadgeCount]);

  async function loadWorkspaceCollection<T>(kind: WorkspaceKind): Promise<T[]> {
    const documents = await syncWorkspaceCollection<T>(kind).catch(() => []);
    return documents.map((document) => document.payload);
  }

  async function refreshMailOrganization() {
    const [nextCategories,nextSavedSearches,nextSignatures,nextProfiles] = await Promise.all([
      loadWorkspaceCollection<CategoryItem>("category"),
      loadWorkspaceCollection<SavedSearchItem>("saved-search"),
      loadWorkspaceCollection<SignatureItem>("signature"),
      loadWorkspaceCollection<ProfileItem>("profile"),
    ]);
    setCategories(nextCategories);
    setSavedSearches(nextSavedSearches);
    setSignatures(nextSignatures);
    setProfiles(nextProfiles);
    setActiveProfileId((current)=>current||nextProfiles.find((profile)=>profile.isDefault)?.id);
  }

  async function refreshActiveFolders(account = activeAccount) {
    if (!account) return;
    const folders = await bridge.listFolders(account.id);
    setMailFolders(folders.length ? folders : FALLBACK_FOLDERS);
    return folders;
  }

  async function createCustomFolder(parent?:MailFolder) {
    if (!activeAccount || parent?.path.startsWith("local:outlook:")) return;
    const name = window.prompt(parent?`Nome da subpasta de "${parent.name}"`:"Nome da nova pasta")?.trim();
    if (!name) return;

    let path=name;
    if(parent){
      const nested=mailFolders.find((item)=>item.path.startsWith(parent.path)&&item.path.length>parent.path.length);
      const delimiter=nested?.path.slice(parent.path.length,parent.path.length+1) || "/";
      path=`${parent.path}${delimiter}${name}`;
    }

    await bridge.createFolder(activeAccount.id,path);
    const folders = await refreshActiveFolders(activeAccount);
    if (folders) {
      const created = folders.find((item)=>item.path===path||item.name===name);
      if (created) setSelectedFolder(created);
    }
  }

  async function renameCustomFolder(folder: MailFolder) {
    if (!activeAccount || folder.role!=="custom" || folder.path.startsWith("local:outlook:")) return;
    const name = window.prompt("Novo nome da pasta",folder.path)?.trim();
    if (!name || name===folder.path) return;
    await bridge.renameFolder(activeAccount.id,folder.path,folder.name,name);
    const folders = await refreshActiveFolders(activeAccount);
    if (selectedFolder.path===folder.path) {
      const renamed = folders?.find((item)=>item.path===name||item.name===name);
      if (renamed) setSelectedFolder(renamed);
    }
    setMessages(await bridge.listCachedMessages(activeAccount.id));
  }

  async function deleteCustomFolder(folder: MailFolder) {
    if (!activeAccount || folder.role!=="custom" || folder.path.startsWith("local:outlook:")) return;
    if (!window.confirm(`Excluir a pasta "${folder.name}" e as mensagens nela?`)) return;
    await bridge.deleteFolder(activeAccount.id,folder.path,folder.name);
    const folders = await refreshActiveFolders(activeAccount);
    if (selectedFolder.path===folder.path) {
      setSelectedFolder(folders?.find((item)=>item.role==="inbox")??FALLBACK_FOLDERS[0]);
    }
    setMessages(await bridge.listCachedMessages(activeAccount.id));
  }

  async function moveToFolder(message: MailMessage, target: MailFolder) {
    if(target.path.startsWith("local:outlook:")){window.alert("Pastas importadas são cópias locais, sem operações IMAP.");return;}
    try{
      const updated = await bridge.moveMessageToFolder(message.accountId,message.id,target.path,target.name);
      setMessages(current=>current.map(item=>messageKey(item)===messageKey(updated)?updated:item));
      void pushCloudMessage(updated).catch(() => undefined);
      await bridge.flushMailActions(message.accountId);
      void requestMailboxRef.current(message.accountId,target.path,target.name,2).catch(()=>undefined);
    }catch(reason){window.alert(reason instanceof Error?reason.message:String(reason));}
  }

  async function copyToFolder(message: MailMessage, target: MailFolder) {
    if(target.path.startsWith("local:outlook:")){window.alert("Pastas importadas são cópias locais, sem operações IMAP.");return;}
    await bridge.copyMessageToFolder(message.accountId,message.id,target.path);
    void bridge.flushMailActions(message.accountId).catch(() => undefined);
  }

  async function updateMessageMetadata(message: MailMessage, metadata: {importance?:"low"|"normal"|"high";snoozedUntil?:string;isMuted?:boolean;isPhishing?:boolean;isImportant?:boolean}) {
    const updated=await bridge.updateMessageMetadata(message.accountId,message.id,metadata);
    setMessages((current)=>current.map((item)=>messageKey(item)===messageKey(updated)?updated:item));
    void pushCloudMessage(updated).catch(() => undefined);
  }

  function addPolicy(key:"blockedSenders"|"trustedSenders", email:string) {
    const normalized=email.trim().toLocaleLowerCase("pt-BR");
    if(!normalized) return;
    setSettings((current)=>{
      const blocked=(current.blockedSenders??[]).filter((value)=>value!==normalized);
      const trusted=(current.trustedSenders??[]).filter((value)=>value!==normalized);
      return {
        ...current,
        blockedSenders:key==="blockedSenders"?[...new Set([...blocked,normalized])]:blocked,
        trustedSenders:key==="trustedSenders"?[...new Set([...trusted,normalized])]:trusted,
      };
    });
  }

  function releaseSender(email:string) {
    const normalized=email.trim().toLocaleLowerCase("pt-BR");
    setSettings((current)=>({...current,blockedSenders:(current.blockedSenders??[]).filter((value)=>value!==normalized)}));
  }

  async function applySenderPolicies(candidates: MailMessage[]): Promise<void> {
    const blockedSenders=new Set((settings.blockedSenders??[]).map((value)=>value.toLocaleLowerCase("pt-BR")));
    const blockedDomains=new Set((settings.blockedDomains??[]).map((value)=>value.toLocaleLowerCase("pt-BR")));
    const ignored=new Set(settings.ignoredConversationKeys??[]);
    const cleanup=settings.cleanupSenders??{};
    const touched=new Set<string>();

    for(const message of candidates){
      if(message.folder!=="Caixa de entrada") continue;
      const email=message.from.email.toLocaleLowerCase("pt-BR");
      const domain=email.split("@")[1]??"";

      if(blockedSenders.has(email)||blockedDomains.has(domain)){
        await bridge.messageAction(message.accountId,message.id,"spam").catch(()=>undefined);
        touched.add(message.accountId);
        continue;
      }

      if(ignored.has(conversationKey(message.subject))){
        await bridge.updateMessageMetadata(message.accountId,message.id,{isMuted:true}).catch(()=>undefined);
        await bridge.messageAction(message.accountId,message.id,"delete").catch(()=>undefined);
        touched.add(message.accountId);
        continue;
      }

      const days=cleanup[email];
      if(days&&days>0){
        const received=new Date(message.receivedAt).getTime();
        if(Number.isFinite(received)&&Date.now()-received>=days*86_400_000){
          await bridge.messageAction(message.accountId,message.id,"delete").catch(()=>undefined);
          touched.add(message.accountId);
        }
      }
    }

    for(const accountId of touched) void bridge.flushMailActions(accountId).catch(()=>undefined);
  }

  function setSenderCleanup(message: MailMessage) {
    const email=message.from.email.toLocaleLowerCase("pt-BR");
    const current=settings.cleanupSenders?.[email];
    const raw=window.prompt(
      `Excluir automaticamente mensagens de ${email} após quantos dias? Digite 0 para desativar.`,
      String(current??30),
    );
    if(raw===null) return;
    const days=Math.max(0,Math.min(3650,Math.round(Number(raw))));
    if(!Number.isFinite(days)) return;
    setSettings((value)=>{
      const next={...(value.cleanupSenders??{})};
      if(days===0) delete next[email];
      else next[email]=days;
      return {...value,cleanupSenders:next};
    });
  }

  function automaticWindowActive(account?:AccountProfile): boolean {
    const now=Date.now();
    const startValue=account?.autoReplyStart??settings.autoReplyStart;
    const endValue=account?.autoReplyEnd??settings.autoReplyEnd;
    const start=startValue?new Date(startValue).getTime():NaN;
    const end=endValue?new Date(endValue).getTime():NaN;
    if(Number.isFinite(start)&&now<start) return false;
    if(Number.isFinite(end)&&now>end) return false;
    return true;
  }

  async function applyFreshAutomations(fresh: MailMessage[], account: AccountProfile) {
    if(fresh.length===0) return;
    const own=new Set([account.email,...(account.aliases??[])].map((value)=>value.toLocaleLowerCase("pt-BR")));
    const forwardAddress=(settings.autoForwardAddress??"").trim();

    for(const message of fresh){
      const sender=message.from.email.toLocaleLowerCase("pt-BR");
      if(own.has(sender)) continue;

      const markers=new Set(message.appliedRuleIds??[]);
      let updated=message;

      const accountAutoReply=account.isSharedMailbox&&account.autoReplyEnabled&&account.autoReplyBody?.trim();
      const globalAutoReply=settings.autoReplyEnabled&&settings.autoReplyBody?.trim();
      const autoReplyBody=(accountAutoReply?account.autoReplyBody:settings.autoReplyBody)?.trim();
      const autoReplySubject=(accountAutoReply?account.autoReplySubject:settings.autoReplySubject)?.trim();

      if((accountAutoReply||globalAutoReply)&&autoReplyBody&&automaticWindowActive(accountAutoReply?account:undefined)&&!markers.has("__auto-reply__")&&!/^(no-?reply|mailer-daemon)@/i.test(sender)){
        const id=crypto.randomUUID();
        await bridge.queueOperation({
          id,
          kind:"send",
          accountId:account.id,
          createdAt:new Date().toISOString(),
          attempts:0,
          payload:{
            fromAddress:account.email,
            to:message.from.email,
            cc:"",
            bcc:"",
            subject:/^re:/i.test(message.subject)?message.subject:`Re: ${autoReplySubject||message.subject||"Resposta automática"}`,
            bodyText:autoReplyBody,
            bodyHtml:"",
            attachments:[],
            priority:"normal",
            requestReadReceipt:false,
            requestDeliveryReceipt:false,
            sendAt:new Date().toISOString(),
          },
        });
        markers.add("__auto-reply__");
      }

      if(settings.autoForwardEnabled&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(forwardAddress)&&!markers.has("__auto-forward__")){
        const id=crypto.randomUUID();
        const attachment=await bridge.stageMessageAsEml(id,message.accountId,message.id,safeExportName(message.subject,"mensagem")).catch(()=>null);
        await bridge.queueOperation({
          id,
          kind:"send",
          accountId:account.id,
          createdAt:new Date().toISOString(),
          attempts:0,
          payload:{
            fromAddress:account.email,
            to:forwardAddress,
            cc:"",
            bcc:"",
            subject:/^(enc|fw|fwd):/i.test(message.subject)?message.subject:`Enc: ${message.subject||"(sem assunto)"}`,
            bodyText:`Encaminhado automaticamente pelo Seven Mail.\n\nDe: ${message.from.email}\nAssunto: ${message.subject}`,
            bodyHtml:"",
            attachments:attachment?[attachment]:[],
            priority:message.importance??"normal",
            requestReadReceipt:false,
            requestDeliveryReceipt:false,
            sendAt:new Date().toISOString(),
          },
        });
        markers.add("__auto-forward__");
      }

      if(markers.size!==(message.appliedRuleIds??[]).length){
        updated={...message,appliedRuleIds:[...markers]};
        await bridge.cacheMessage(updated);
        void pushCloudMessage(updated).catch(()=>undefined);
      }
    }

    void bridge.flushOutbox().catch(()=>undefined);
  }

  async function createCategory() {
    const name = window.prompt("Nome da categoria")?.trim();
    if (!name || categories.some((category)=>category.name.toLocaleLowerCase("pt-BR")===name.toLocaleLowerCase("pt-BR"))) return;

    const category: CategoryItem = {
      id: crypto.randomUUID(),
      name,
      color: COLORS[categories.length % COLORS.length],
    };
    const document: WorkspaceDocument<CategoryItem> = {
      id: category.id,
      kind: "category",
      updatedAt: new Date().toISOString(),
      payload: category,
    };
    await bridge.upsertWorkspace(document);
    setCategories((current)=>[...current,category]);
    void pushCloudDocument(document).catch(() => undefined);
  }

  async function editCategory(category: CategoryItem) {
    const name = window.prompt("Nome da categoria",category.name)?.trim();
    if (!name) return;
    const color = window.prompt("Cor da categoria (hex)",category.color)?.trim() || category.color;
    const updated: CategoryItem = {...category,name,color};
    const document: WorkspaceDocument<CategoryItem> = {
      id:updated.id,
      kind:"category",
      updatedAt:new Date().toISOString(),
      payload:updated,
    };
    await bridge.upsertWorkspace(document);
    setCategories((current)=>current.map((item)=>item.id===updated.id?updated:item));
    void pushCloudDocument(document).catch(() => undefined);

    if (name !== category.name) {
      const cached = await bridge.listCachedMessages();
      for (const message of cached) {
        if (!message.categories.includes(category.name)) continue;
        const next = {
          ...message,
          categories:message.categories.map((value)=>value===category.name?name:value),
        };
        await bridge.cacheMessage(next);
        void pushCloudMessage(next).catch(() => undefined);
      }
      setMessages(await bridge.listCachedMessages(unified ? undefined : activeAccount?.id));
    }
  }

  async function toggleCategoryFavorite(category: CategoryItem) {
    const updated={...category,favorite:!category.favorite};
    const document:WorkspaceDocument<CategoryItem>={
      id:updated.id,
      kind:"category",
      updatedAt:new Date().toISOString(),
      payload:updated,
    };
    await bridge.upsertWorkspace(document);
    setCategories((current)=>current.map((item)=>item.id===updated.id?updated:item));
    void pushCloudDocument(document).catch(()=>undefined);
  }

  async function toggleFolderFavorite(folder:MailFolder){
    if(!activeAccount) return;
    const key=activeAccount.id;
    setSettings((current)=>{
      const existing=current.favoriteFolders?.[key]??[];
      const next=existing.includes(folder.path)?existing.filter((value)=>value!==folder.path):[...existing,folder.path];
      return {...current,favoriteFolders:{...(current.favoriteFolders??{}),[key]:next}};
    });
  }

  function reorderFolder(folder:MailFolder,direction:-1|1){
    if(!activeAccount) return;
    const key=activeAccount.id;
    setSettings((current)=>{
      const all=current.folderOrder?.[key]?.length?current.folderOrder[key]:mailFolders.map((item)=>item.path);
      const list=[...all];
      const index=list.indexOf(folder.path);
      if(index<0) return current;
      const nextIndex=index+direction;
      if(nextIndex<0||nextIndex>=list.length) return current;
      [list[index],list[nextIndex]]=[list[nextIndex],list[index]];
      return {...current,folderOrder:{...(current.folderOrder??{}),[key]:list}};
    });
  }

  async function deleteCategory(category: CategoryItem) {
    if (!window.confirm(`Excluir a categoria "${category.name}"?`)) return;
    const tombstone = await bridge.deleteWorkspace("category",category.id);
    setCategories((current)=>current.filter((item)=>item.id!==category.id));
    void pushCloudDocument(tombstone).catch(() => undefined);

    const cached = await bridge.listCachedMessages();
    for (const message of cached) {
      if (!message.categories.includes(category.name)) continue;
      const updated = {...message,categories:message.categories.filter((name)=>name!==category.name)};
      await bridge.cacheMessage(updated);
      void pushCloudMessage(updated).catch(() => undefined);
    }
    setMessages(await bridge.listCachedMessages(unified ? undefined : activeAccount?.id));
  }

  async function toggleMessageCategory(message: MailMessage, category: CategoryItem) {
    const hasCategory = message.categories.includes(category.name);
    const updated: MailMessage = {
      ...message,
      categories: hasCategory
        ? message.categories.filter((name)=>name!==category.name)
        : [...message.categories,category.name],
    };
    await bridge.cacheMessage(updated);
    setMessages((current)=>current.map((item)=>messageKey(item)===messageKey(updated)?updated:item));
    void pushCloudMessage(updated).catch(() => undefined);
  }

  async function saveProfile(profile: ProfileItem) {
    const now=new Date().toISOString();
    const documents:WorkspaceDocument<ProfileItem>[]=[];
    if(profile.isDefault){
      for(const item of profiles){
        if(item.id===profile.id||!item.isDefault) continue;
        const demoted={...item,isDefault:false};
        const document:WorkspaceDocument<ProfileItem>={id:demoted.id,kind:"profile",updatedAt:now,payload:demoted};
        await bridge.upsertWorkspace(document);
        documents.push(document);
      }
    }
    const document:WorkspaceDocument<ProfileItem>={id:profile.id,kind:"profile",updatedAt:now,payload:profile};
    await bridge.upsertWorkspace(document);
    documents.push(document);
    setProfiles((current)=>[profile,...current.map((item)=>profile.isDefault&&item.id!==profile.id?{...item,isDefault:false}:item).filter((item)=>item.id!==profile.id)]);
    for(const item of documents) void pushCloudDocument(item).catch(()=>undefined);
  }

  async function deleteProfile(profile: ProfileItem) {
    if(!window.confirm(`Excluir o perfil "${profile.name}"? As contas não serão removidas.`)) return;
    const tombstone=await bridge.deleteWorkspace("profile",profile.id);
    void pushCloudDocument(tombstone).catch(()=>undefined);
    setProfiles((current)=>current.filter((item)=>item.id!==profile.id));
    if(activeProfileId===profile.id){
      setActiveProfileId(undefined);
      localStorage.removeItem("seven-mail:active-profile");
    }
  }

  function activateProfile(profile: ProfileItem | null) {
    const id=profile?.id;
    setActiveProfileId(id);
    if(id) localStorage.setItem("seven-mail:active-profile",id);
    else localStorage.removeItem("seven-mail:active-profile");
    if(profile?.settings){
      setSettings((current)=>({...current,...profile.settings}));
    }
    const allowed=profile?accounts.filter((account)=>profile.accountIds.includes(account.id)):accounts;
    setActiveId((current)=>current==="__all__"||allowed.some((account)=>account.id===current)?current:(allowed.find((account)=>account.isDefault)?.id??allowed[0]?.id));
    setMessages([]);
  }

  async function saveSignature(signature: SignatureItem) {
    const now = new Date().toISOString();
    const cloudDocuments: Array<WorkspaceDocument<SignatureItem>> = [];

    if (signature.isDefault||signature.isReplyDefault) {
      for (const item of signatures) {
        if(item.accountId!==signature.accountId||item.id===signature.id)continue;
        const demoted={...item,isDefault:signature.isDefault?false:item.isDefault,isReplyDefault:signature.isReplyDefault?false:(item.isReplyDefault??item.isDefault)};
        if(demoted.isDefault===item.isDefault&&demoted.isReplyDefault===(item.isReplyDefault??item.isDefault))continue;
        const document: WorkspaceDocument<SignatureItem> = {
          id: demoted.id,
          kind: "signature",
          updatedAt: now,
          payload: demoted,
        };
        await bridge.upsertWorkspace(document);
        cloudDocuments.push(document);
      }
    }

    const document: WorkspaceDocument<SignatureItem> = {
      id: signature.id,
      kind: "signature",
      updatedAt: now,
      payload: signature,
    };
    await bridge.upsertWorkspace(document);
    cloudDocuments.push(document);

    setSignatures((current)=>{
      const normalized = current.map((item)=>{
        if ((signature.isDefault||signature.isReplyDefault) && item.accountId===signature.accountId && item.id!==signature.id) {
          return {...item,isDefault:signature.isDefault?false:item.isDefault,isReplyDefault:signature.isReplyDefault?false:(item.isReplyDefault??item.isDefault)};
        }
        return item;
      });
      return [signature,...normalized.filter((item)=>item.id!==signature.id)];
    });

    for (const item of cloudDocuments) {
      void pushCloudDocument(item).catch(() => undefined);
    }
  }

  async function deleteSignature(signature: SignatureItem) {
    if (!window.confirm(`Excluir a assinatura "${signature.name}"?`)) return;
    const tombstone = await bridge.deleteWorkspace("signature",signature.id);
    setSignatures((current)=>current.filter((item)=>item.id!==signature.id));
    void pushCloudDocument(tombstone).catch(() => undefined);
  }

  async function saveCurrentSearch() {
    const query = search.trim();
    if (!query) return;
    const name = window.prompt("Nome da pesquisa salva",query)?.trim();
    if (!name) return;

    const existing = savedSearches.find((item)=>item.query===query);
    const item: SavedSearchItem = existing
      ? {...existing,name}
      : {id:crypto.randomUUID(),name,query};
    const document: WorkspaceDocument<SavedSearchItem> = {
      id:item.id,
      kind:"saved-search",
      updatedAt:new Date().toISOString(),
      payload:item,
    };
    await bridge.upsertWorkspace(document);
    setSavedSearches((current)=>[item,...current.filter((value)=>value.id!==item.id)]);
    void pushCloudDocument(document).catch(() => undefined);
  }

  async function deleteSavedSearch(item: SavedSearchItem) {
    const tombstone = await bridge.deleteWorkspace("saved-search",item.id);
    setSavedSearches((current)=>current.filter((value)=>value.id!==item.id));
    void pushCloudDocument(tombstone).catch(() => undefined);
  }

  async function refreshDrafts() {
    const documents = await bridge.listWorkspace<ComposeDraft>("draft").catch(() => []);
    setLocalDrafts(documents.map((document)=>document.payload));
  }

  function startNewMessage() {
    setDraftToOpen(undefined);
    setComposeOpen(true);
  }

  function openDraft(draft: ComposeDraft) {
    setDraftToOpen(draft);
    setComposeOpen(true);
  }

  const importingDraft=useRef(false);
  async function editRemoteDraft(message:MailMessage) {
    if(importingDraft.current||composeOpen||message.folder!=="Rascunhos")return;
    const account=profileAccounts.find(item=>item.id===message.accountId);
    if(!account)return;
    importingDraft.current=true;
    try{
      const docs=await bridge.listWorkspace<ComposeDraft>("draft");
      const existing=docs.find(doc=>doc.payload.accountId===message.accountId&&doc.payload.sourceDraftId===message.id);
      if(existing){openDraft(existing.payload);return;}
      const id=crypto.randomUUID();
      const attachments=message.hasAttachments?await bridge.stageMessageAttachments(id,message.accountId,message.id):[];
      const bodyHtml=sanitizeImportedDraftHtml(message.bodyHtml??"");
      const draft:ComposeDraft={
        id,accountId:account.id,fromAddress:account.email,
        sourceDraftId:message.id,
        to:message.to.map(item=>item.email).join(", "),
        cc:(message.cc??[]).map(item=>item.email).join(", "),
        bcc:(message.bcc??[]).map(item=>item.email).join(", "),
        subject:message.subject,bodyText:message.bodyText??message.preview,
        bodyHtml,mode:bodyHtml?"rich":"plain",attachments,
      };
      const saved=await bridge.upsertWorkspace({id,kind:"draft",updatedAt:new Date().toISOString(),payload:draft});
      openDraft(saved.payload);
      void refreshDrafts();
    }catch(reason){window.alert(reason instanceof Error?reason.message:String(reason));}
    finally{importingDraft.current=false;}
  }

  function composeFromMessage(message: MailMessage, mode: "reply" | "replyAll" | "forward") {
    const originalText = message.bodyText?.trim() || message.preview.trim();
    const quoted = originalText
      ? originalText.split("\n").map((line)=>`> ${line}`).join("\n")
      : ">";
    const signature = defaultSignature(signatures,message.accountId,true);
    const signatureText = signature?.bodyText.trim() ?? "";

    const draft: ComposeDraft = {
      id: crypto.randomUUID(),
      accountId: message.accountId,
      to: mode==="forward" ? "" : message.from.email,
      cc: mode==="replyAll"
        ? message.to
            .map((recipient)=>recipient.email)
            .filter((email)=>email.toLocaleLowerCase("pt-BR")!==message.from.email.toLocaleLowerCase("pt-BR")&&email.toLocaleLowerCase("pt-BR")!==(accounts.find((account)=>account.id===message.accountId)?.email??"").toLocaleLowerCase("pt-BR"))
            .join(", ")
        : "",
      bcc: "",
      subject: mode!=="forward"
        ? (/^re:/i.test(message.subject) ? message.subject : `Re: ${message.subject || "(sem assunto)"}`)
        : (/^(enc|fw|fwd):/i.test(message.subject) ? message.subject : `Enc: ${message.subject || "(sem assunto)"}`),
      bodyText: `${signatureText ? `\n\n${signatureText}` : ""}\n\nEm ${new Date(message.receivedAt).toLocaleString()}, ${message.from.name || message.from.email} escreveu:\n${quoted}`,
      bodyHtml: `<div><br></div>${managedSignatureHtml(signature)}<div data-seven-quote="true"><br>${signatureTextHtml(`Em ${new Date(message.receivedAt).toLocaleString()}, ${message.from.name||message.from.email} escreveu:\n${quoted}`)}</div>`,
      mode: "rich",
      attachments: [],
    };

    setDraftToOpen(draft);
    setComposeOpen(true);
  }

  async function forwardAsAttachment(message: MailMessage) {
    const id=crypto.randomUUID();
    try{
      const attachment=await bridge.stageMessageAsEml(id,message.accountId,message.id,safeExportName(message.subject,"mensagem"));
      const signature=defaultSignature(signatures,message.accountId,true);
      const draft:ComposeDraft={
        id,
        accountId:message.accountId,
        to:"",
        cc:"",
        bcc:"",
        subject:/^(enc|fw|fwd):/i.test(message.subject)?message.subject:`Enc: ${message.subject||"(sem assunto)"}`,
        bodyText:signature?.bodyText.trim()??"",
        bodyHtml:`<div><br></div>${managedSignatureHtml(signature)}`,
        mode:"rich",
        attachments:[attachment],
      };
      setDraftToOpen(draft);
      setComposeOpen(true);
    }catch(reason){
      window.alert(reason instanceof Error?reason.message:String(reason));
    }
  }

  async function composeWithAttachments(message: MailMessage) {
    const id=crypto.randomUUID();
    const attachments=await bridge.stageMessageAttachments(id,message.accountId,message.id);
    const account=accounts.find((item)=>item.id===message.accountId)
      ?? profileAccounts.find((item)=>item.isDefault)
      ?? profileAccounts[0];
    const signature=account
      ? defaultSignature(signatures,account.id)
      : undefined;
    const draft:ComposeDraft={
      id,
      accountId:account?.id??message.accountId,
      fromAddress:account?.email,
      to:"",
      cc:"",
      bcc:"",
      subject:"",
      bodyText:signature?.bodyText.trim()??"",
      bodyHtml:`<div><br></div>${managedSignatureHtml(signature)}`,
      mode:"rich",
      attachments,
    };
    setDraftToOpen(draft);
    setComposeOpen(true);
  }

  async function moveMessageAcrossAccounts(message: MailMessage, targetAccountId: string) {
    if(message.accountId===targetAccountId) return;
    const target=accounts.find((item)=>item.id===targetAccountId);
    if(!target) return;
    if(target.incomingProtocol==="pop3"){
      window.alert("A conta de destino usa POP3 e não aceita mensagens por APPEND.");
      return;
    }
    try{
      await bridge.moveMessageToAccount(message.accountId,message.id,target.id,"INBOX");
      setMessages(await bridge.listCachedMessages(unified?undefined:activeAccount?.id));
      void bridge.syncFolder(target.id,"INBOX","Caixa de entrada",50).catch(()=>undefined);
    }catch(reason){
      window.alert(reason instanceof Error?reason.message:String(reason));
    }
  }

  async function recallMessage(message: MailMessage) {
    if(!window.confirm("Solicitar ao provedor o recolhimento desta mensagem enviada? O sucesso depende do servidor, destinatários e políticas da organização.")) return;
    try{
      const result=await bridge.providerRecallMessage(message.accountId,message.id);
      window.alert(result);
    }catch(reason){
      window.alert(reason instanceof Error?reason.message:String(reason));
    }
  }

  async function resendMessage(message: MailMessage) {
    const id=crypto.randomUUID();
    let attachments:ComposeDraft["attachments"]=[];
    if(message.hasAttachments){
      attachments=await bridge.stageMessageAttachments(id,message.accountId,message.id).catch(()=>[]);
    }
    const account=accounts.find((item)=>item.id===message.accountId);
    const own=(account?.email??"").toLocaleLowerCase("pt-BR");
    const recipients=message.to.map((item)=>item.email).filter((email)=>email.toLocaleLowerCase("pt-BR")!==own);
    const draft:ComposeDraft={
      id,
      accountId:message.accountId,
      fromAddress:account?.email,
      to:recipients.join(", "),
      cc:"",
      bcc:"",
      subject:message.subject,
      bodyText:message.bodyText??message.preview,
      bodyHtml:message.bodyHtml??"",
      mode:message.bodyHtml?.trim()?"rich":"plain",
      attachments,
      priority:message.importance??"normal",
    };
    setDraftToOpen(draft);
    setComposeOpen(true);
  }

  async function openRelatedMessage(messageId: string) {
    const cached = await bridge.listCachedMessages();
    const message = cached.find((item)=>item.id===messageId);
    if (!message) return;

    setActiveId(message.accountId);
    setSearch("");
    setFocusMessageId({id:message.id,accountId:message.accountId});
    setSection("mail");
  }

  async function importMessagePath(path:string) {
    const account = activeAccount ?? profileAccounts.find((item)=>item.isDefault) ?? profileAccounts[0];
    if (!account) {
      setAccountOpen(true);
      window.alert("Adicione uma conta antes de abrir uma mensagem.");
      return;
    }
    const imported = /\.msg$/i.test(path)
      ? await bridge.importMsg(account.id,path)
      : await bridge.importEml(account.id,path);
    setMessages((current)=>[imported,...current.filter((item)=>messageKey(item)!==messageKey(imported))]);
    setSelectedFolder(FALLBACK_FOLDERS[0]);
    setFocusMessageId({id:imported.id,accountId:imported.accountId});
    setSection("mail");
  }

  async function importEml() {
    const selected = await open({
      multiple:false,
      directory:false,
      filters:[{name:"Mensagem",extensions:["eml","msg"]}],
    });
    if (!selected || Array.isArray(selected)) return;
    await importMessagePath(selected);
  }

  async function syncLdapForAccount(account:AccountProfile) {
    if(!account.ldapUrl?.trim()) return;
    const entries=await bridge.syncLdap(account.id);
    const now=new Date().toISOString();
    for(const entry of entries){
      const payload:ContactItem={
        id:entry.id,
        displayName:entry.displayName,
        email:entry.email,
        phone:entry.phone,
        company:entry.company,
        jobTitle:entry.jobTitle,
        notes:`LDAP: ${entry.dn}`,
        favorite:false,
        categories:["LDAP"],
      };
      const document:WorkspaceDocument<ContactItem>={id:payload.id,kind:"contact",updatedAt:now,payload};
      await bridge.upsertWorkspace(document);
      void pushCloudDocument(document).catch(()=>undefined);
    }
  }

  async function davLocalId(accountId:string,href:string,identity:string):Promise<string>{
    const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([accountId,href,identity]))));
    hash[6]=(hash[6]&15)|128;
    hash[8]=(hash[8]&63)|128;
    const hex=Array.from(hash.slice(0,16),(value)=>value.toString(16).padStart(2,"0")).join("");
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }

  async function syncDavForAccount(account:AccountProfile) {
    if(!account.caldavUrl?.trim()&&!account.carddavUrl?.trim()) return;
    const result=await bridge.syncDav(account.id);
    const now=new Date().toISOString();

    if(result.calendarObjects.length){
      const calendarId=`dav-${account.id}`;
      const calendar:CalendarListItem={
        id:calendarId,
        name:`${account.displayName} · DAV`,
        color:account.color,
        accountId:account.id,
        visible:true,
        shared:Boolean(account.isSharedMailbox),
        ownerEmail:account.sharedOwnerEmail??account.email,
        permissions:account.isSharedMailbox
          ? [
              ...(account.sharedPermissions?.includes("calendar")?["read" as const]:[]),
              ...(account.sharedPermissions?.includes("manage-calendar")?["edit" as const,"share" as const,"delegate" as const]:[]),
            ]
          : ["read","edit","share","delegate"],
        delegates:account.isSharedMailbox&&account.sharedOwnerEmail?[account.sharedOwnerEmail]:[],
      };
      await bridge.upsertWorkspace({id:calendar.id,kind:"calendar-list",updatedAt:now,payload:calendar});

      const existingDocuments=await bridge.listWorkspace<CalendarEvent>("calendar").catch(()=>[]);
      const existingById=new Map(existingDocuments.map((document)=>[document.id,document.payload]));
      for(const object of result.calendarObjects){
        const events=eventsFromIcs(object.data);
        for(const event of events){
          const identity=JSON.stringify([event.davUid??event.id,event.occurrenceOriginalStart??""]);
          const previousByHref=existingDocuments.map((document)=>document.payload).find((item)=>
            item.accountId===account.id && item.davResource?.href===object.resource.href &&
            (events.length===1 || (item.davUid===event.davUid && item.occurrenceOriginalStart===event.occurrenceOriginalStart)));
          const legacy=existingById.get(event.id);
          const previous=previousByHref??(legacy?.accountId===account.id&&!legacy.davResource?legacy:undefined);
          const id=previous?.id??await davLocalId(account.id,object.resource.href,identity);
          let payload:CalendarEvent={
            ...(previous??{} as CalendarEvent),
            ...event,
            id,
            davResource:{...object.resource,readOnly:events.length!==1||!event.davUid},
            participantResponses:{
              ...(previous?.participantResponses??{}),
              ...(event.participantResponses??{}),
            },
            lastSentParticipants:event.lastSentParticipants?.length
              ? event.lastSentParticipants
              : previous?.lastSentParticipants,
            calendarId,
            accountId:account.id,
            color:event.color||account.color,
          };

          const own=account.email.toLocaleLowerCase("pt-BR");
          const organizer=payload.organizer?.toLocaleLowerCase("pt-BR");
          const hasConflict=(await bridge.listWorkspace<CalendarEvent>("calendar").catch(()=>[]))
            .map((document)=>document.payload)
            .some((other)=>{
              if(other.id===payload.id||other.status==="cancelled"||other.freeBusyStatus==="free") return false;
              const aStart=new Date(payload.startAt).getTime();
              const aEnd=new Date(payload.endAt).getTime();
              const bStart=new Date(other.startAt).getTime();
              const bEnd=new Date(other.endAt).getTime();
              return aStart < bEnd && aEnd > bStart;
            });
          const currentResponse=payload.participantResponses?.[own]??payload.attendeeResponse;
          if(settings.autoDeclineConflicts&&organizer&&organizer!==own&&hasConflict&&currentResponse!=="declined"){
            payload={
              ...payload,
              attendeeResponse:"declined",
              freeBusyStatus:"free",
              participantResponses:{...(payload.participantResponses??{}),[own]:"declined"},
            };
            const reply=eventInvitationToIcs(payload,payload.organizer!,"REPLY","declined",account.email);
            await bridge.queueOperation({
              id:crypto.randomUUID(),
              kind:"send",
              accountId:account.id,
              createdAt:new Date().toISOString(),
              attempts:0,
              payload:{
                fromAddress:account.email,
                to:payload.organizer,
                cc:"",
                bcc:"",
                subject:`Re: ${payload.title}`,
                bodyText:"Recusado automaticamente devido a conflito de agenda.",
                bodyHtml:"",
                attachments:[],
                calendarIcs:reply,
                calendarMethod:"REPLY",
                priority:"normal",
                requestReadReceipt:false,
                requestDeliveryReceipt:false,
                sendAt:new Date().toISOString(),
              },
            });
          }

          const document:WorkspaceDocument<CalendarEvent>={id:payload.id,kind:"calendar",updatedAt:now,payload};
          await bridge.upsertWorkspace(document);
          void pushCloudDocument(document).catch(()=>undefined);
        }
      }
      void bridge.flushOutbox().catch(()=>undefined);
    }

    const existingContacts=await bridge.listWorkspace<ContactItem>("contact");
    for(const object of result.contactObjects){
      const contacts=contactsFromVcard(object.data);
      for(const contact of contacts){
        const previous=existingContacts.map((document)=>document.payload).find((item)=>
          item.accountId===account.id &&
          (item.davResource?.href===object.resource.href && (contacts.length===1||item.davUid===contact.davUid)
            || (!item.davResource && item.id===contact.id)));
        const id=previous?.id??await davLocalId(account.id,object.resource.href,contact.davUid??contact.id);
        const payload:ContactItem={...previous,...contact,id,davResource:{...object.resource,readOnly:contacts.length!==1||!contact.davUid},accountId:account.id,shared:Boolean(account.isSharedMailbox)};
        const document:WorkspaceDocument<ContactItem>={id:payload.id,kind:"contact",updatedAt:now,payload};
        await bridge.upsertWorkspace(document);
        void pushCloudDocument(document).catch(()=>undefined);
      }
    }
  }

  async function importIcsPath(path:string) {
    const raw=await bridge.readTextFile(path);
    const events=eventsFromIcs(raw);
    if(events.length===0){
      window.alert("Nenhum evento válido foi encontrado no arquivo ICS.");
      return;
    }
    const existingDocuments=await bridge.listWorkspace<CalendarEvent>("calendar").catch(()=>[]);
    const existingById=new Map(existingDocuments.map((document)=>[document.id,document.payload]));
    for(const event of events){
      const existing=existingById.get(event.id);
      const merged:CalendarEvent=existing
        ? {
            ...existing,
            ...event,
            participantResponses:{
              ...(existing.participantResponses??{}),
              ...(event.participantResponses??{}),
            },
            lastSentParticipants:event.lastSentParticipants?.length
              ? event.lastSentParticipants
              : existing.lastSentParticipants,
          }
        : event;
      const document:WorkspaceDocument<CalendarEvent>={
        id:merged.id,
        kind:"calendar",
        updatedAt:new Date().toISOString(),
        payload:merged,
      };
      await bridge.upsertWorkspace(document);
      void pushCloudDocument(document).catch(()=>undefined);
    }
    setSection("calendar");
  }

  function mailtoDraft(value:string):ComposeDraft {
    const url=new URL(value);
    const to=decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    return {
      id:crypto.randomUUID(),
      accountId:(activeAccount ?? profileAccounts.find((item)=>item.isDefault) ?? profileAccounts[0])?.id,
      to,
      cc:url.searchParams.get("cc")??"",
      bcc:url.searchParams.get("bcc")??"",
      subject:url.searchParams.get("subject")??"",
      bodyText:url.searchParams.get("body")??"",
      bodyHtml:"",
      mode:"plain",
      attachments:[],
    };
  }

  function normalizeExternalPath(value:string):string {
    const trimmed=value.trim().replace(/^["']|["']$/g,"");
    if(!/^file:/i.test(trimmed)) return trimmed;
    try{
      const url=new URL(trimmed);
      let path=decodeURIComponent(url.pathname);
      if(/^\/[A-Za-z]:\//.test(path)) path=path.slice(1);
      return path;
    }catch{
      return trimmed;
    }
  }

  async function importOftPath(path:string) {
    const parsed=await bridge.readOftTemplate(path);
    const template:MailTemplateItem={
      id:crypto.randomUUID(),
      name:parsed.name?.trim()||"Modelo OFT",
      subject:parsed.subject??"",
      bodyText:parsed.bodyText??"",
      bodyHtml:parsed.bodyHtml??"",
    };
    const document:WorkspaceDocument<MailTemplateItem>={
      id:template.id,
      kind:"template",
      updatedAt:new Date().toISOString(),
      payload:template,
    };
    await bridge.upsertWorkspace(document);
    void pushCloudDocument(document).catch(()=>undefined);
    setSection("settings");
    window.alert(`Modelo "${template.name}" importado do OFT.`);
  }

  async function handleExternalOpen(value:string) {
    const request=value.trim();
    if(!request) return;

    if(/^seven-mail:\/\/notification\//i.test(request)){
      const target=parseMailToastLink(request);
      if(!target)return;
      if(target.kind==="inbox"){
        selectAccountFolder("__all__",FALLBACK_FOLDERS[0]);
        return;
      }
      if(!latestAccounts.current.some(account=>account.id===target.accountId))return;
      const cached=await bridge.listCachedMessages(target.accountId);
      const matches=cached.filter(message=>message.accountId===target.accountId&&message.id===target.messageId);
      if(matches.length!==1)return;
      const message=matches[0];
      const folders=await bridge.listFolders(message.accountId).catch(()=>[] as MailFolder[]);
      if(!latestAccounts.current.some(account=>account.id===target.accountId))return;
      const folder=folders.find(item=>item.path===message.remoteFolder||item.name===message.folder)??FALLBACK_FOLDERS[0];
      selectAccountFolder(message.accountId,folder);
      setFocusMessageId({id:message.id,accountId:message.accountId});
      return;
    }

    if(/^seven-mail:\/\/oauth\/callback/i.test(request)){
      const url=new URL(request);
      const error=url.searchParams.get("error");
      if(error){
        window.alert(`OAuth recusado pelo provedor: ${error}`);
        return;
      }
      const code=url.searchParams.get("code");
      const state=url.searchParams.get("state");
      if(!code||!state){
        window.alert("Callback OAuth inválido: código ou estado ausente.");
        return;
      }
      const pending=takePendingOAuth(state);
      if(!pending){
        window.alert("A sessão OAuth expirou ou não corresponde à autorização iniciada.");
        return;
      }
      if(pending.purpose==="provider"){
        await bridge.providerOAuthExchangeCode(pending.accountId,code,pending.verifier,pending.redirectUri);
        window.dispatchEvent(new Event("seven-mail:provider-oauth-authorized"));
        window.alert("Recursos nativos do provedor autorizados com sucesso.");
      }else{
        await bridge.oauthExchangeCode(pending.accountId,code,pending.verifier,pending.redirectUri);
        window.dispatchEvent(new Event("seven-mail:oauth-authorized"));
        window.alert("Conta autorizada por OAuth com sucesso.");
      }
      return;
    }

    if(/^mailto:/i.test(request)){
      if(profileAccounts.length===0){
        setAccountOpen(true);
        return;
      }
      setDraftToOpen(mailtoDraft(request));
      setComposeOpen(true);
      return;
    }

    const path=normalizeExternalPath(request);
    if(/\.(eml|msg)$/i.test(path)){
      await importMessagePath(path);
    }else if(/\.oft$/i.test(path)){
      await importOftPath(path);
    }else if(/\.ics$/i.test(path)){
      await importIcsPath(path);
    }
  }

  async function exportEml(message: MailMessage) {
    if(message.sourceFormat==="msg"){
      const destination=await saveDialog({
        defaultPath:`${safeExportName(message.subject,"mensagem")}.msg`,
        filters:[{name:"Mensagem MSG",extensions:["msg"]}],
      });
      if(!destination) return;
      await bridge.saveOriginalMessage(message.accountId,message.id,destination);
      return;
    }
    const destination = await saveDialog({
      defaultPath:`${safeExportName(message.subject,"mensagem")}.eml`,
      filters:[{name:"Mensagem EML",extensions:["eml"]}],
    });
    if (!destination) return;
    await bridge.writeTextFile(destination,messageToEml(message));
  }

  async function redirectMessage(message: MailMessage) {
    const target=window.prompt("Redirecionar para qual e-mail?")?.trim();
    if(!target) return;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)){
      window.alert("Informe um e-mail válido.");
      return;
    }
    const operationId=crypto.randomUUID();
    const staged=await bridge.stageMessageAsEml(
      operationId,
      message.accountId,
      message.id,
      safeExportName(message.subject,"mensagem"),
    );
    await bridge.queueOperation({
      id:operationId,
      kind:"redirect",
      accountId:message.accountId,
      createdAt:new Date().toISOString(),
      attempts:0,
      payload:{
        to:target,
        sourcePath:staged.path,
        sendAt:new Date().toISOString(),
      },
    });
    void bridge.flushOutbox().catch(()=>undefined);
    window.alert("Redirecionamento adicionado à caixa de saída.");
  }

  function startMeeting(message?:MailMessage) {
    const localInput=(minutes:number)=>{
      const date=new Date(Date.now()+minutes*60_000);
      return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16);
    };
    const participants=message?.from.email?[message.from.email]:[];
    setMeetingDraft({
      id:crypto.randomUUID(),
      title:message?.subject||"",
      description:message?`Criado a partir de e-mail de ${message.from.name||message.from.email}.\n\n${message.preview}`:"",
      location:"",
      startAt:localInput(60),
      endAt:localInput(120),
      allDay:false,
      color:"#7868ff",
      participants,
      requiredParticipants:participants,
      optionalParticipants:[],
      calendarId:"local",
      recurrence:"none",
      status:"confirmed",
      timezone:settings.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    setSection("calendar");
  }

  function createEventFromMessage(message:MailMessage) {
    startMeeting(message);
  }

  async function createTaskFromMessage(message: MailMessage, navigate = true) {
    const existing = await bridge.listWorkspace<TaskItem>("task").catch(() => []);
    const duplicate = existing.find((document)=>document.payload.relatedMessageId===message.id);
    if (duplicate) {
      if(navigate) setSection("tasks");
      return;
    }

    const task: TaskItem = {
      id: crypto.randomUUID(),
      title: message.subject.trim() || `Responder ${message.from.name || message.from.email}`,
      notes: `E-mail de ${message.from.name || message.from.email} <${message.from.email}>\n\n${message.preview}`,
      priority: message.isFlagged ? "high" : "normal",
      listName: "E-mails",
      relatedMessageId: message.id,
    };
    const document: WorkspaceDocument<TaskItem> = {
      id: task.id,
      kind: "task",
      updatedAt: new Date().toISOString(),
      payload: task,
    };

    await bridge.upsertWorkspace(document);
    void pushCloudDocument(document).catch(() => undefined);
    if(navigate) setSection("tasks");
  }

  function closeComposer() {
    setComposeOpen(false);
    setDraftToOpen(undefined);
    void refreshDrafts();
  }


  const externalOpenRef=useRef(handleExternalOpen);
  externalOpenRef.current=handleExternalOpen;
  const recentOpenRequests=useRef(new Map<string,number>());
  useEffect(()=>{
    if(!bootReady||launchMessageId)return;
    let disposed=false;
    let unlistenDesktop:(()=>void)|undefined;
    let unlistenDeep:(()=>void)|undefined;
    const dispatch=async(request:string)=>{
      if(disposed)return;
      const now=Date.now();
      for(const [value,at] of recentOpenRequests.current)if(now-at>2000)recentOpenRequests.current.delete(value);
      if(recentOpenRequests.current.has(request))return;
      recentOpenRequests.current.set(request,now);
      await externalOpenRef.current(request).catch(console.error);
    };
    const register=async()=>{
      const desktop=await listen<string[]>("seven-mail:desktop-open",event=>{
        for(const request of event.payload)void dispatch(request);
      });
      if(disposed){desktop();return;}
      unlistenDesktop=desktop;
      const deep=await onOpenUrl(urls=>{
        for(const request of urls)void dispatch(request);
      }).catch(()=>undefined);
      if(disposed){deep?.();return;}
      unlistenDeep=deep;
      if(!externalOpenInitialized.current){
        const initial=await bridge.initialOpenRequests().catch(()=>[]);
        const current=await getCurrent().catch(()=>null);
        if(disposed)return;
        externalOpenInitialized.current=true;
        for(const request of new Set([...initial,...(current??[])]))await dispatch(request);
      }
    };
    void register().catch(console.error);
    return()=>{disposed=true;unlistenDesktop?.();unlistenDeep?.();};
  },[bootReady,launchMessageId]);

  useEffect(()=>{
    let disposed = false;

    void bridge.runtimeInfo()
      .then((info)=>{ if (!disposed) setRuntime(info); })
      .catch(console.error)
      .finally(()=>{
        if (!disposed) setBootState((current)=>({...current,runtime:true}));
      });

    const loadAccounts = async (initial = false) => {
      const local = await bridge.listAccounts().catch(() => [] as AccountProfile[]);

      if (!disposed) {
        setAccounts(local);
        setActiveId((current) => current || local.find((account) => account.isDefault)?.id || local[0]?.id);
        if (initial) setBootState((current)=>({...current,accounts:true}));
      }

      const merged = new Map(local.map((account) => [account.id, account]));
      try {
        const cloud = await pullCloudAccounts(local);
        for (const account of cloud) {
          if (!merged.has(account.id)) {
            await bridge.saveAccount(account);
            merged.set(account.id, account);
          }
        }
        void pushCloudAccounts(local).catch(() => undefined);
      } catch {
        // Offline or signed out: local account metadata remains available.
      }

      if (!disposed) {
        const list = [...merged.values()];
        setAccounts(list);
        setActiveId((current) => current || list.find((account) => account.isDefault)?.id || list[0]?.id);
      }
    };

    void loadAccounts(true);
    const onCloudSession = () => void loadAccounts(false);
    window.addEventListener("seven-mail:cloud-session", onCloudSession);
    return () => {
      disposed = true;
      window.removeEventListener("seven-mail:cloud-session", onCloudSession);
    };
  },[]);

  useEffect(()=>{
    let disposed = false;

    const loadInitialWorkspace = async () => {
      const [categoryDocs,searchDocs,signatureDocs,profileDocs] = await Promise.all([
        bridge.listWorkspace<CategoryItem>("category").catch(() => []),
        bridge.listWorkspace<SavedSearchItem>("saved-search").catch(() => []),
        bridge.listWorkspace<SignatureItem>("signature").catch(() => []),
        bridge.listWorkspace<ProfileItem>("profile").catch(() => []),
      ]);

      if (!disposed) {
        const nextProfiles=profileDocs.map((document)=>document.payload);
        setCategories(categoryDocs.map((document)=>document.payload));
        setSavedSearches(searchDocs.map((document)=>document.payload));
        setSignatures(signatureDocs.map((document)=>document.payload));
        setProfiles(nextProfiles);
        setActiveProfileId((current)=>current||nextProfiles.find((profile)=>profile.isDefault)?.id);
        setBootState((current)=>({...current,workspace:true}));
      }

      void refreshMailOrganization();
    };

    void loadInitialWorkspace();
    const onCloudSession = () => void refreshMailOrganization();
    window.addEventListener("seven-mail:cloud-session",onCloudSession);
    return ()=>{
      disposed = true;
      window.removeEventListener("seven-mail:cloud-session",onCloudSession);
    };
  },[]);

  useEffect(()=>{
    if (!bootState.accounts) return;

    if (accounts.length===0) {
      setMessages([]);
      setBootState((current)=>({...current,messages:true}));
      return;
    }

    let cancelled = false;
    const loadMessages = async () => {
      const local = await bridge.listCachedMessages(unified ? undefined : activeAccount?.id).catch(() => [] as MailMessage[]);
      const sortedLocal = [...local].sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt));

      if (!cancelled) {
        setMessages(sortedLocal);
        setBootState((current)=>({...current,messages:true}));
      }

      const merged = new Map(local.map((message) => [message.id, message]));
      try {
        const targets = unified ? profileAccounts : (activeAccount ? [activeAccount] : []);
        for (const account of targets) {
          const cloud = await pullCloudMessages(account.id, 500, local);
          for (const message of cloud) {
            if (!merged.has(message.id)) {
              await bridge.cacheMessage(message);
              merged.set(message.id, message);
            }
          }
        }
        void pushCloudMessages(local).catch(() => undefined);
      } catch {
        // Offline or signed out: keep using the APPDATA cache.
      }

      if (!cancelled) {
        // Cloud reconciliation may finish after a newer IMAP sync. Re-read
        // the persisted cache instead of replacing it with the earlier snapshot.
        const latest=await bridge.listCachedMessages(unified?undefined:activeAccount?.id).catch(()=>null);
        if(!cancelled&&latest) setMessages([...latest].sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt)));
      }
    };

    void loadMessages();
    const onCloudSession = () => void loadMessages();
    window.addEventListener("seven-mail:cloud-session", onCloudSession);
    return () => {
      cancelled = true;
      window.removeEventListener("seven-mail:cloud-session", onCloudSession);
    };
  },[activeAccount?.id,unified,accounts.length,bootState.accounts]);

  useEffect(()=>{
    const accountId=unified?"__all__":activeAccount?.id;
    if(mailboxNavigation.current?.accountId!==accountId) mailboxNavigation.current=null;
    const requested=mailboxNavigation.current?.folder;
    if (unified || !activeAccount) {
      setMailFolders(FALLBACK_FOLDERS);
      setSelectedFolder(requested??FALLBACK_FOLDERS[0]);
      return;
    }

    let cancelled = false;
    setMailFolders(activeAccount.incomingProtocol==="pop3"?POP3_FOLDERS:FALLBACK_FOLDERS);
    setSelectedFolder(requested??FALLBACK_FOLDERS[0]);
    bridge.listFolders(activeAccount.id)
      .then((folders)=>{
        if (cancelled || folders.length===0) return;
        setMailFolders(folders);
        const target=mailboxNavigation.current?.accountId===activeAccount.id?mailboxNavigation.current.folder:undefined;
        setSelectedFolder(target?.path.startsWith("local:outlook:")?target:(folders.find(item=>item.path===target?.path)??folders.find((item)=>item.role==="inbox")??folders[0]));
      })
      .catch(()=>undefined);

    return ()=>{cancelled=true;};
  },[activeAccount?.id,unified]);

  useEffect(()=>{
    if (selectedFolder.role==="drafts") {
      void refreshDrafts();
    }
  },[selectedFolder.role]);

  useEffect(()=>{
    let disposed=false;
    void bridge.hasAppLock().then((enabled)=>{
      if(disposed) return;
      setLockConfigured(enabled);
      setSettings((current)=>({...current,appLockEnabled:enabled}));
    }).catch(()=>undefined);
    const changed=(event:Event)=>{
      const enabled=Boolean((event as CustomEvent<boolean>).detail);
      setLockConfigured(enabled);
    };
    window.addEventListener("seven-mail:app-lock-changed",changed);
    return ()=>{
      disposed=true;
      window.removeEventListener("seven-mail:app-lock-changed",changed);
    };
  },[]);

  useEffect(()=>{
    if(!lockConfigured) return;
    let disposed=false;
    let lastActivity=0;
    const minutes=settings.appLockMinutes??5;
    function updateActivity(configure=false) {
      const now=Date.now();
      if(!configure && now-lastActivity<1000) return;
      lastActivity=now;
      void bridge.appLockActivity(configure?minutes:undefined).then((active)=>{
        if(!active&&!disposed) window.dispatchEvent(new Event("seven-mail:native-locked"));
      }).catch(()=>{
        if(!disposed) window.dispatchEvent(new Event("seven-mail:native-locked"));
      });
    }
    const onActivity=(event:Event)=>{ if(event.isTrusted) updateActivity(); };
    const events=["pointerdown","keydown","wheel","touchstart"] as const;
    // Observe activity before editors isolate keyboard shortcuts in the bubble phase.
    for(const event of events) window.addEventListener(event,onActivity,{passive:true,capture:true});
    updateActivity(true);
    return ()=>{
      disposed=true;
      for(const event of events) window.removeEventListener(event,onActivity,true);
    };
  },[lockConfigured,settings.appLockMinutes]);

  useEffect(()=>{
    const days=settings.localRetentionDays??90;
    if(days===0) return;
    const timer=window.setTimeout(()=>{
      void bridge.pruneMessageCache(days).then(async(removed)=>{
        if(removed>0){
          setMessages(await bridge.listCachedMessages(unified?undefined:activeAccount?.id));
        }
      }).catch(()=>undefined);
    },700);
    return ()=>window.clearTimeout(timer);
  },[settings.localRetentionDays,activeAccount?.id,unified]);

  useEffect(()=>{
    localStorage.setItem("seven-mail:settings",JSON.stringify(settings));
    const root=document.documentElement;
    root.dataset.density=settings.compact?"compact":"comfortable";
    root.dataset.contrast=settings.highContrast?"high":"normal";
    root.dataset.motion=settings.reduceMotion?"reduce":"full";
    root.dataset.fontSize=settings.fontSize??"medium";
    root.lang=settings.locale??"pt-BR";
    setApplicationLocale(settings.locale??"pt-BR");
    const fontScale=settings.fontSize==="small"?0.94:settings.fontSize==="large"?1.08:1;
    root.style.setProperty("--ui-scale",String((settings.uiScale??1)*fontScale));
    window.dispatchEvent(new Event("seven-mail:ui-scale-changed"));
    applyAccent(settings.accentColor);
  },[settings]);

  useEffect(()=>{
    localStorage.setItem("seven-mail:search-history",JSON.stringify(searchHistory.slice(0,20)));
  },[searchHistory]);

  useEffect(()=>{
    const query=search.trim();
    if(!query){
      setWorkspaceSearchResults([]);
      return;
    }
    const timer=window.setTimeout(()=>{
      void bridge.searchWorkspace(query)
        .then((documents)=>setWorkspaceSearchResults(documents.slice(0,12)))
        .catch(()=>setWorkspaceSearchResults([]));
    },180);
    return ()=>window.clearTimeout(timer);
  },[search]);

  useEffect(()=>{
    const closeToTray=(settings.closeBehavior??(settings.minimizeToTray?"tray":"exit"))==="tray";
    void bridge.setCloseToTray(closeToTray).catch(() => undefined);
  },[settings.minimizeToTray,settings.closeBehavior]);

  useEffect(()=>{
    const update = settings.startWithSystem ? enableAutostart : disableAutostart;
    void update().catch(() => undefined);
  },[settings.startWithSystem]);



  useEffect(()=>{
    if (!settings.notificationsEnabled) return;

    let disposed = false;
    const checkReminders = async () => {
      const now = Date.now();
      const [taskDocuments,eventDocuments] = await Promise.all([
        bridge.listWorkspace<TaskItem>("task").catch(() => []),
        bridge.listWorkspace<CalendarEvent>("calendar").catch(() => []),
      ]);

      for (const document of taskDocuments) {
        if (disposed) return;
        const task = document.payload;
        if (task.completedAt || !task.reminderAt || task.reminderNotifiedAt) continue;

        const reminderAt = new Date(task.reminderAt).getTime();
        if (!Number.isFinite(reminderAt) || reminderAt > now) continue;

        if (notificationsMutedNow(settings)) continue;
        if(!(await notifyTaskReminder(task)))continue;
        const updated: TaskItem = { ...task, reminderNotifiedAt: new Date().toISOString() };
        const nextDocument: WorkspaceDocument<TaskItem> = {
          ...document,
          updatedAt: new Date().toISOString(),
          payload: updated,
        };
        await bridge.upsertWorkspace(nextDocument);
        void pushCloudDocument(nextDocument).catch(() => undefined);
      }

      for (const document of eventDocuments) {
        if (disposed) return;
        const event = document.payload;
        if (!event.reminderAt || event.reminderNotifiedAt) continue;

        const reminderAt = new Date(event.reminderAt).getTime();
        if (!Number.isFinite(reminderAt) || reminderAt > now) continue;

        if (notificationsMutedNow(settings)) continue;
        if(!(await notifyCalendarReminder(event)))continue;
        const updated: CalendarEvent = { ...event, reminderNotifiedAt: new Date().toISOString() };
        const nextDocument: WorkspaceDocument<CalendarEvent> = {
          ...document,
          updatedAt: new Date().toISOString(),
          payload: updated,
        };
        await bridge.upsertWorkspace(nextDocument);
        void pushCloudDocument(nextDocument).catch(() => undefined);
      }
    };

    void checkReminders();
    const timer = window.setInterval(()=>void checkReminders(),30_000);
    return ()=>{
      disposed=true;
      window.clearInterval(timer);
    };
  },[settings.notificationsEnabled,settings.quietHoursEnabled,settings.quietHoursStart,settings.quietHoursEnd]);

  useEffect(()=>{
    if(launchMessageId)return;
    let disposed=false;
    let flushing=false;
    let queueRead=0;
    const feedback=(next:TransferFeedback)=>setSendFeedback(current=>sameFeedback(current,next)?current:next);
    const refreshQueue=async()=>{
      const request=++queueRead;
      try {
        const queue=await bridge.listQueue();
        if(disposed||request!==queueRead)return;
        const summary=summarizeQueue(queue);
        setOutboxSummary(current=>current.pending===summary.pending&&current.retry===summary.retry&&current.failed===summary.failed&&current.uncertain===summary.uncertain?current:summary);
      } catch(reason) {
        if(!disposed&&request===queueRead)feedback({state:"error",title:"Falha ao consultar a caixa de saída",detail:reason instanceof Error?reason.message:String(reason)});
      }
    };
    const unsubscribe=subscribeOutbox(event=>{
      if(disposed)return;
      if(event.type==="start"){setOutboxBusy(true);return;}
      setOutboxBusy(false);
      if(event.type==="error")feedback({state:"error",title:"Falha na caixa de saída",detail:event.error instanceof Error?event.error.message:String(event.error)});
      else{
        const next=feedbackFromResult(event.result);
        if(next)feedback(next);
        if(event.result.sent>0){
          const scope=currentMailbox.current;
          void bridge.listCachedMessages(scope.unified?undefined:scope.accountId).then(refreshed=>{
            if(!disposed&&currentMailbox.current.unified===scope.unified&&currentMailbox.current.accountId===scope.accountId)setMessages(refreshed);
          }).catch(()=>undefined);
        }
      }
      void refreshQueue();
    });
    const flush=async()=>{
      if(disposed||flushing||!navigator.onLine)return;
      flushing=true;
      try{
        await bridge.flushOutbox().catch(()=>undefined);
        if(disposed)return;
        await refreshQueue();
        await Promise.all(profileAccounts.filter(account=>!account.muted).map(async account=>{
          await bridge.flushMailActions(account.id).catch(reason=>{
            if(!disposed){setSyncError(reason instanceof Error?reason.message:String(reason));setSyncState("error");}
          });
        }));
      }finally{flushing=false;}
    };
    void refreshQueue();
    void flush();
    const timer=window.setInterval(()=>void flush(),15_000);
    const online=()=>void flush();
    window.addEventListener("online",online);
    return()=>{disposed=true;unsubscribe();window.clearInterval(timer);window.removeEventListener("online",online);};
  },[profileAccounts,launchMessageId]);

  useEffect(()=>{
    if(outboxWakeAt===undefined)return;
    const timer=window.setTimeout(()=>{
      setOutboxWakeAt(current=>current===outboxWakeAt?undefined:current);
      if(navigator.onLine)void bridge.flushOutbox().catch(()=>undefined);
    },Math.min(2_147_000_000,Math.max(0,outboxWakeAt-Date.now())));
    return()=>window.clearTimeout(timer);
  },[outboxWakeAt]);

  useEffect(()=>{
    if(!undoSend)return;
    const timer=window.setTimeout(()=>setUndoSend(current=>current?.id===undoSend.id?null:current),Math.max(0,undoSend.expiresAt-Date.now()));
    return()=>window.clearTimeout(timer);
  },[undoSend]);

  function publishReceiveHealth() {
    const allowed=new Set(latestAccounts.current.filter(account=>!account.muted).map(account=>account.id));
    const errors=[...mailboxFailures.current.values()].filter(item=>allowed.has(item.accountId));
    setSyncError(!navigator.onLine?"Sem conexão com a internet.":errors.length?errors.map(item=>item.detail).join(" · "):undefined);
    setSyncState(!navigator.onLine?"offline":errors.length?"error":activeReceives.current?"syncing":[...allowed].some(id=>confirmedReceives.current.has(id))?"synced":"unknown");
  }

  function syncAuxiliary(account:AccountProfile) {
    if(auxiliaryRunning.current.has(account.id)||(auxiliarySync.current.get(account.id)??0)>Date.now()-15*60_000)return;
    auxiliaryRunning.current.add(account.id);
    void Promise.allSettled([syncDavForAccount(account),syncLdapForAccount(account)]).then(results=>{
      if(results.every(result=>result.status==="fulfilled"))auxiliarySync.current.set(account.id,Date.now());
    }).finally(()=>auxiliaryRunning.current.delete(account.id));
  }

  function requestMailbox(accountId:string,path:string,label:string,priority:SyncPriority=1):Promise<number> {
    if(path.startsWith("local:outlook:"))return Promise.resolve(0);
    return scheduleMailbox(accountId,path,priority,async()=>{
      const account=latestAccounts.current.find(item=>item.id===accountId&&!item.muted);
      if(!account||!navigator.onLine)return 0;
      if(account.incomingProtocol==="pop3"&&path.toUpperCase()!=="INBOX")return 0;
      const inbox=path.toUpperCase()==="INBOX";
      const key=JSON.stringify([accountId,inbox?"INBOX":path]);
      activeReceives.current++;
      setReceiveCount(activeReceives.current);
      publishReceiveHealth();
      try{
        const before=await bridge.listCachedMessages(accountId);
        const known=new Set(before.map(message=>message.id));
        const prefs=latestSettings.current;
        const limit=prefs.memorySaverEnabled?25:(prefs.mailPageSize??50);
        // Apply pending read/move actions before importing server flags.
        await bridge.flushMailActions(accountId);
        const initial=inbox&&!before.some(message=>message.folder==="Caixa de entrada");
        const batchLimit=initial?Math.min(10,limit):limit;
        const imported=await bridge.syncFolder(accountId,path,label,batchLimit);
        let after=await bridge.listCachedMessages(accountId);
        // Display downloaded mail before running automation and ancillary work.
        const showSnapshot=(snapshot:MailMessage[])=>{
          if(!latestAccounts.current.some(item=>item.id===accountId&&!item.muted))return;
          const scope=currentMailbox.current;
          if(scope.unified)setMessages(current=>replaceAccountSnapshot(current,accountId,snapshot));
          else if(scope.accountId===accountId)setMessages(snapshot);
        };
        if(imported>0)showSnapshot(after);
        if(inbox){
          await applySenderPolicies(after);
          const policyApplied=await bridge.listCachedMessages(accountId);
          await executeRules(policyApplied.filter(message=>message.folder==="Caixa de entrada"));
          after=await bridge.listCachedMessages(accountId);
          const fresh=initial?[]:after.filter(message=>message.folder==="Caixa de entrada"&&!known.has(message.id));
          // Historical imports are not live arrivals and must not trigger automatic replies.
          const recent=recentNotificationMessages(fresh,Date.now());
          await applyFreshAutomations(recent,account);
          if(recent.length)after=await bridge.listCachedMessages(accountId);
          if(recent.length&&latestSettings.current.notificationsEnabled&&!notificationsMutedNow(latestSettings.current))surfaceNewMessages(recent);
          syncAuxiliary(account);
        }
        if(!latestAccounts.current.some(item=>item.id===accountId&&!item.muted))return imported;
        await syncCloudMessageTombstones(accountId).catch(()=>undefined);
        after=await bridge.listCachedMessages(accountId);
        showSnapshot(after);
        void pushCloudMessages(after).catch(()=>undefined);
        mailboxFailures.current.delete(key);
        confirmedReceives.current.add(accountId);
        setLastSyncAt(Date.now());
        return initial&&imported===batchLimit?limit:imported;
      }catch(reason){
        mailboxFailures.current.set(key,{accountId,detail:`${account.email} · ${label}: ${reason instanceof Error?reason.message:String(reason)}`});
        throw reason;
      }finally{
        activeReceives.current--;
        setReceiveCount(activeReceives.current);
        publishReceiveHealth();
      }
    });
  }
  const requestMailboxRef=useRef(requestMailbox);
  requestMailboxRef.current=requestMailbox;

  async function nextBackgroundFolder(account:AccountProfile):Promise<MailFolder|undefined>{
    if(account.incomingProtocol==="pop3")return undefined;
    let state=folderRotation.current.get(account.id);
    if(!state||Date.now()-state.loadedAt>15*60_000){
      const folders=await bridge.listFolders(account.id);
      state={folders:folders.filter(item=>item.path.toUpperCase()!=="INBOX"),loadedAt:Date.now(),index:state?.index??0};
      folderRotation.current.set(account.id,state);
    }
    if(!state.folders.length)return undefined;
    const folder=state.folders[state.index%state.folders.length];
    state.index=(state.index+1)%state.folders.length;
    return folder;
  }

  useEffect(()=>{
    if(!bootReady||launchMessageId)return;
    let disposed=false;
    const timers=new Map<string,number>();
    const active=new Set<string>();
    const failures=new Map<string,number>();
    const passes=new Map<string,number>();
    function clear(accountId:string){const timer=timers.get(accountId);if(timer!==undefined)window.clearTimeout(timer);timers.delete(accountId);}
    const poll=async(accountId:string)=>{
      clear(accountId);
      if(disposed||active.has(accountId))return;
      const account=latestAccounts.current.find(item=>item.id===accountId&&!item.muted);
      if(!account)return;
      active.add(accountId);
      let count=0;
      try{
        if(navigator.onLine){
          count=await requestMailboxRef.current(accountId,"INBOX","Caixa de entrada",currentMailbox.current.accountId===accountId?1:0);
          failures.set(accountId,0);
          const prefs=latestSettings.current;
          const limit=prefs.memorySaverEnabled?25:(prefs.mailPageSize??50);
          // Rotate other folders only after inbox catch-up; never fan out every folder at once.
          if(!disposed&&count<limit&&!prefs.batterySaverEnabled){
            const folder=await nextBackgroundFolder(account).catch(()=>undefined);
            if(!disposed&&folder)await requestMailboxRef.current(accountId,folder.path,folder.name,0).catch(()=>undefined);
          }
        }
      }catch{failures.set(accountId,(failures.get(accountId)??0)+1);}
      finally{
        active.delete(accountId);
        if(disposed)return;
        const prefs=latestSettings.current;
        const limit=prefs.memorySaverEnabled?25:(prefs.mailPageSize??50);
        const full=count>=limit;
        const streak=full?(passes.get(accountId)??0)+1:0;
        const delay=nextMailboxDelay(prefs.syncIntervalMinutes*60_000*(prefs.batterySaverEnabled?2:1),failures.get(accountId)??0,full,streak,navigator.onLine);
        passes.set(accountId,streak>=4?0:streak);
        timers.set(accountId,window.setTimeout(()=>void poll(accountId),delay));
      }
    };
    const online=()=>{
      for(const account of latestAccounts.current.filter(item=>!item.muted))void poll(account.id);
    };
    const offline=()=>publishReceiveHealth();
    // The active account enters the scheduler first; remaining accounts follow.
    const targets=profileAccounts.filter(account=>!account.muted).sort((a,b)=>Number(b.id===currentMailbox.current.accountId)-Number(a.id===currentMailbox.current.accountId));
    for(const account of targets)void poll(account.id);
    if(!targets.length)publishReceiveHealth();
    window.addEventListener("online",online);
    window.addEventListener("offline",offline);
    return()=>{disposed=true;for(const timer of timers.values())window.clearTimeout(timer);window.removeEventListener("online",online);window.removeEventListener("offline",offline);};
  },[bootReady,profileAccounts,launchMessageId,settings.syncIntervalMinutes,settings.batterySaverEnabled]);

  useEffect(()=>{
    if(!bootReady||settings.autoUpdateEnabled===false||!runtime||runtime.platform==="browser") return;
    let cancelled=false;
    let checking=false;
    let lastAttempt=0;
    const intervalMs=30*60_000;
    async function check(force=false) {
      if(cancelled||checking||!navigator.onLine||(!force&&Date.now()-lastAttempt<intervalMs)) return;
      checking=true;
      lastAttempt=Date.now();
      try {
        const info=await bridge.checkForUpdate();
        if(cancelled||!info.available||!info.assetUrl) return;
        const dismissed=dismissedUpdate.current;
        if(dismissed?.version===info.version&&Date.now()-dismissed.at<24*60*60_000) return;
        setUpdateInfo(current=>current?.version===info.version?current:info);
      } catch {
        // A transient network failure never stops mail or future checks.
      } finally {
        checking=false;
      }
    }
    const online=()=>void check(true);
    const focus=()=>void check();
    const timer=window.setTimeout(()=>void check(true),2200);
    const interval=window.setInterval(()=>void check(),intervalMs);
    window.addEventListener("online",online);
    window.addEventListener("focus",focus);
    return ()=>{
      cancelled=true;
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("online",online);
      window.removeEventListener("focus",focus);
    };
  },[bootReady,runtime?.platform,settings.autoUpdateEnabled]);

  useEffect(()=>{
    if(!bootReady||launchMessageId)return;
    let disposed=false;
    const sleep=(ms:number)=>new Promise<void>(resolve=>window.setTimeout(resolve,ms));
    for(const account of profileAccounts){
      if(account.incomingProtocol==="pop3"||account.muted)continue;
      void (async()=>{
        let failures=0;
        while(!disposed){
          if(!navigator.onLine){await sleep(5000);continue;}
          try{
            const changed=await bridge.waitForMailPush(account.id,"INBOX",55);
            if(disposed)return;
            if(changed)await requestMailboxRef.current(account.id,"INBOX","Caixa de entrada",2);
            else await sleep(500);
            failures=0;
          }catch{
            failures++;
            // A failed IDLE connection is not a failed receive: periodic polling remains authoritative.
            await sleep(Math.min(60_000,2500*2**Math.min(failures-1,5)));
          }
        }
      })();
    }
    return()=>{disposed=true;};
  },[bootReady,profileAccounts,launchMessageId]);

  useEffect(()=>{
    if(!bootReady||launchMessageId||!activeAccount||unified||activeAccount.incomingProtocol==="pop3"||activeAccount.muted||selectedFolder.path.toUpperCase()==="INBOX"||selectedFolder.path.startsWith("local:outlook:"))return;
    let disposed=false;
    const accountId=activeAccount.id,path=selectedFolder.path,label=selectedFolder.name;
    let timer:number|undefined;
    const poll=async()=>{
      if(disposed)return;
      if(navigator.onLine)await requestMailboxRef.current(accountId,path,label,2).catch(()=>undefined);
      if(!disposed)timer=window.setTimeout(()=>void poll(),Math.max(60_000,latestSettings.current.syncIntervalMinutes*60_000));
    };
    void poll();
    const sleep=(ms:number)=>new Promise<void>(resolve=>window.setTimeout(resolve,ms));
    void (async()=>{
      let failures=0;
      while(!disposed){
        if(!navigator.onLine){await sleep(5000);continue;}
        try{
          const changed=await bridge.waitForMailPush(accountId,path,55);
          if(disposed)return;
          if(changed)await requestMailboxRef.current(accountId,path,label,2);
          else await sleep(500);
          failures=0;
        }catch{failures++;await sleep(Math.min(60_000,2500*2**Math.min(failures-1,5)));}
      }
    })();
    return()=>{disposed=true;if(timer!==undefined)window.clearTimeout(timer);};
  },[bootReady,launchMessageId,activeAccount?.id,activeAccount?.incomingProtocol,activeAccount?.muted,unified,selectedFolder.path,selectedFolder.name]);

  useEffect(()=>{
    const onKeyDown = (event: KeyboardEvent) => {
      const bindings=settings.shortcuts??DEFAULT_SETTINGS.shortcuts!;

      if (shortcutMatches(event,bindings.search)) {
        event.preventDefault();
        const input = document.querySelector<HTMLInputElement>(".search input");
        input?.focus();
        input?.select();
        return;
      }

      if (shortcutMatches(event,bindings.newMessage) && profileAccounts.length>0) {
        event.preventDefault();
        startNewMessage();
        return;
      }

      if (event.altKey && event.key==="1") {
        event.preventDefault();
        setSection("mail");
      } else if (event.altKey && event.key==="2") {
        event.preventDefault();
        setSection("calendar");
      } else if (event.altKey && event.key==="3") {
        event.preventDefault();
        setSection("people");
      } else if (event.altKey && event.key==="4") {
        event.preventDefault();
        setSection("tasks");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return ()=>window.removeEventListener("keydown", onKeyDown);
  },[profileAccounts.length,settings.shortcuts]);

  async function applyIgnoredConversations(candidates: MailMessage[]): Promise<number> {
    const ignored=new Set(settings.ignoredConversationKeys??[]);
    if(ignored.size===0) return 0;
    let moved=0;
    for(const message of candidates){
      if(message.folder!=="Caixa de entrada"||!ignored.has(conversationKey(message.subject))) continue;
      await bridge.updateMessageMetadata(message.accountId,message.id,{isMuted:true}).catch(()=>undefined);
      await bridge.messageAction(message.accountId,message.id,"delete");
      moved+=1;
    }
    return moved;
  }

  async function ignoreConversation(message: MailMessage) {
    const key=conversationKey(message.subject);
    if(!key) return;
    setSettings((current)=>({
      ...current,
      ignoredConversationKeys:[...new Set([...(current.ignoredConversationKeys??[]),key])],
    }));
    const related=messages.filter((item)=>conversationKey(item.subject)===key&&item.folder!=="Lixeira");
    for(const item of related){
      await bridge.updateMessageMetadata(item.accountId,item.id,{isMuted:true}).catch(()=>undefined);
      await bridge.messageAction(item.accountId,item.id,"delete").catch(()=>undefined);
    }
    setMessages(await bridge.listCachedMessages(unified?undefined:activeAccount?.id));
    for(const accountId of new Set(related.map((item)=>item.accountId))){
      void bridge.flushMailActions(accountId).catch(()=>undefined);
    }
  }

  async function executeRules(candidates: MailMessage[]): Promise<number> {
    const documents = await bridge.listWorkspace<RuleItem>("rule").catch(() => []);
    const rules = documents.map((document) => document.payload);
    if (rules.length===0 || candidates.length===0) return 0;

    let actions = 0;
    const touchedAccounts = new Set<string>();

    for (const candidate of candidates) {
      let current = candidate;
      const matching = pendingRulesForMessage(rules,current);

      for (const rule of matching) {
        if (["archive","delete","spam","flag","read"].includes(rule.action)) {
          current = await bridge.messageAction(
            current.accountId,
            current.id,
            rule.action as "archive"|"delete"|"spam"|"flag"|"read",
          );
        } else if (rule.action==="move" && rule.target?.trim()) {
          current = await bridge.moveMessageToFolder(current.accountId,current.id,rule.target.trim(),rule.target.trim());
        } else if (rule.action==="copy" && rule.target?.trim()) {
          await bridge.copyMessageToFolder(current.accountId,current.id,rule.target.trim());
        } else if (rule.action==="category" && rule.target?.trim()) {
          current = {
            ...current,
            categories:[...new Set([...current.categories,rule.target.trim()])],
          };
        } else if (rule.action==="forward" && rule.target?.trim()) {
          const account=accounts.find((item)=>item.id===current.accountId);
          if(account){
            const operationId=crypto.randomUUID();
            await bridge.queueOperation({
              id:operationId,
              kind:"send",
              accountId:current.accountId,
              createdAt:new Date().toISOString(),
              attempts:0,
              payload:{
                fromAddress:account.email,
                to:rule.target.trim(),
                cc:"",
                bcc:"",
                subject:/^(enc|fw|fwd):/i.test(current.subject)?current.subject:`Enc: ${current.subject||"(sem assunto)"}`,
                bodyText:`Mensagem encaminhada automaticamente por regra.\n\nDe: ${current.from.name||current.from.email} <${current.from.email}>\nData: ${new Date(current.receivedAt).toLocaleString("pt-BR")}\nAssunto: ${current.subject}\n\n${current.bodyText||current.preview}`,
                bodyHtml:"",
                attachments:[],
                priority:"normal",
                requestReadReceipt:false,
                requestDeliveryReceipt:false,
                sendAt:new Date().toISOString(),
              },
            });
          }
        }

        current = {
          ...current,
          appliedRuleIds: [...new Set([...(current.appliedRuleIds ?? []),rule.id])],
        };
        await bridge.cacheMessage(current);
        void pushCloudMessage(current).catch(() => undefined);
        touchedAccounts.add(current.accountId);
        actions += 1;
        if (rule.stopProcessing) break;
      }
    }

    for (const accountId of touchedAccounts) {
      void bridge.flushMailActions(accountId).catch(() => undefined);
    }

    return actions;
  }

  async function runRulesNow(): Promise<number> {
    const cached = await bridge.listCachedMessages();
    const actions = await executeRules(cached);
    const refreshed = await bridge.listCachedMessages(unified ? undefined : activeAccount?.id);
    setMessages(refreshed);
    return actions;
  }

  function dismissQuickNotification(messageId:string) {
    setQuickNotifications((current)=>current.filter((item)=>item.id!==messageId));
  }

  useEffect(()=>{
    return()=>{
      if(notificationTimer.current!==undefined)window.clearTimeout(notificationTimer.current);
      if(notificationClearTimer.current!==undefined)window.clearTimeout(notificationClearTimer.current);
      notificationTimer.current=undefined;
      notificationClearTimer.current=undefined;
      notificationBatch.current=[];
    };
  },[]);

  function surfaceNewMessages(fresh:MailMessage[]) {
    const visible=recentNotificationMessages(freshNotificationMessages(fresh,notifiedMessageKeys.current),Date.now());
    if(!visible.length)return;
    notificationBatch.current.push(...visible);
    if(notificationTimer.current!==undefined)return;
    notificationTimer.current=window.setTimeout(async()=>{
      notificationTimer.current=undefined;
      const visible=notificationBatch.current.splice(0);
      if(!visible.length||!latestSettings.current.notificationsEnabled||notificationsMutedNow(latestSettings.current))return;
      nextNotificationAt.current=Date.now()+30_000;
      if(await notifyNewMessages(visible))return;
      if(runtime?.platform==="windows")return;
      // Only one in-app summary when the OS notification cannot be submitted.
      setQuickNotifications(visible);
      if(notificationClearTimer.current!==undefined)window.clearTimeout(notificationClearTimer.current);
      notificationClearTimer.current=window.setTimeout(()=>setQuickNotifications([]),12_000);
    },Math.max(3000,nextNotificationAt.current-Date.now()));
  }

  async function quickNotificationAction(message:MailMessage,action:"read"|"archive") {
    try{
      const updated=await bridge.messageAction(message.accountId,message.id,action);
      setMessages((current)=>current.map((item)=>messageKey(item)===messageKey(updated)?updated:item));
      void bridge.flushMailActions(message.accountId).catch(()=>undefined);
    }finally{
      dismissQuickNotification(message.id);
    }
  }

  function openQuickNotification(message:MailMessage) {
    setActiveId(message.accountId);
    setSearch("");
    setFocusMessageId({id:message.id,accountId:message.accountId});
    setSection("mail");
    dismissQuickNotification(message.id);
  }

  function selectAccountFolder(accountId:string,next:MailFolder) {
    if(accountId!=="__all__"&&!profileAccounts.some(account=>account.id===accountId)) return;
    const request={accountId,folder:next};
    mailboxNavigation.current=request;
    setActiveId(accountId);
    setSelectedFolder(next);
    setSection("mail");
    setSearch("");
    setFocusMessageId(undefined);
    if(accountId==="__all__"||!navigator.onLine) return;
    void requestMailboxRef.current(accountId,next.path,next.name,2).catch(()=>undefined);
  }

  async function syncNow(allAccounts=false) {
    if(manualSyncRunning.current)return;
    if(!navigator.onLine){publishReceiveHealth();return;}
    const scope=currentMailbox.current;
    const targets=latestAccounts.current.filter(account=>!account.muted&&(allAccounts||scope.unified||account.id===scope.accountId));
    if(!targets.length)return;
    manualSyncRunning.current=true;
    try{
      const folder=latestFolder.current;
      const jobs=targets.map(account=>{const inbox=allAccounts||scope.unified||account.incomingProtocol==="pop3";return requestMailboxRef.current(account.id,inbox?"INBOX":folder.path,inbox?"Caixa de entrada":folder.name,2);});
      if(allAccounts)await Promise.allSettled([bridge.flushOutbox(),...jobs]);
      else await Promise.allSettled(jobs);
    }finally{manualSyncRunning.current=false;publishReceiveHealth();}
  }

  const permanentDeletionRunning=useRef(false);
  async function emptyRemoteFolder(folder:MailFolder) {
    const account=activeAccount;
    if(permanentDeletionRunning.current||!account||account.incomingProtocol==="pop3"||!["spam","trash"].includes(folder.role))return;
    permanentDeletionRunning.current=true;
    try{
      const plan=await bridge.prepareFolderDeletion(account.id,folder.path);
      if(plan.accountId!==account.id||plan.mailbox!==folder.path)throw new Error("Identidade do plano divergente.");
      if(!plan.uids.length){window.alert("A pasta remota já está vazia.");return;}
      if(!window.confirm(`Excluir definitivamente ${plan.uids.length} mensagem(ns) de ${folder.name} no servidor de ${account.email}, inclusive as ainda não baixadas? Esta ação não pode ser desfeita.`))return;
      try{
        const count=await bridge.executeFolderDeletion(plan);
        window.alert(`${count} mensagem(ns) confirmada(s) como excluída(s) no servidor.`);
      }finally{
        const snapshot=await bridge.listCachedMessages(account.id);
        const scope=currentMailbox.current;
        if(scope.unified)setMessages(current=>replaceAccountSnapshot(current,account.id,snapshot));
        else if(scope.accountId===account.id)setMessages(snapshot);
        void syncCloudMessageTombstones(account.id).catch(()=>undefined);
        void requestMailboxRef.current(account.id,folder.path,folder.name,2).catch(()=>undefined);
      }
    }catch(reason){window.alert(reason instanceof Error?reason.message:String(reason));}
    finally{permanentDeletionRunning.current=false;}
  }

  async function permanentlyDeleteMessages(targets:MailMessage[]) {
    if(permanentDeletionRunning.current)return;
    const allowed=new Set(profileAccounts.map(account=>account.id));
    const unique=[...new Map(targets.filter(message=>allowed.has(message.accountId)&&(!activeAccount||message.accountId===activeAccount.id)&&["Spam","Lixeira"].includes(message.folder)).map(message=>[messageKey(message),message])).values()];
    if(!unique.length||!window.confirm(`Excluir definitivamente ${unique.length} mensagem(ns) sincronizada(s)? Esta ação não pode ser desfeita. Em POP3, a exclusão é somente local.`))return;
    permanentDeletionRunning.current=true;
    const affected=new Set<string>();
    const errors:string[]=[];
    try{
      for(const message of unique){
        try{
          await bridge.permanentlyDeleteMessage(message.accountId,message.id);
          affected.add(message.accountId);
          setMessages(current=>current.filter(item=>messageKey(item)!==messageKey(message)));
        }catch(reason){errors.push(reason instanceof Error?reason.message:String(reason));}
      }
      for(const accountId of affected){
        try{await syncCloudMessageTombstones(accountId);}catch{errors.push("Exclusão local confirmada; a nuvem será sincronizada novamente.");}
      }
      if(errors.length)window.alert(`${errors.length} aviso(s). ${errors[0]}`);
    }finally{permanentDeletionRunning.current=false;}
  }

  async function applyMessageAction(identity:MessageIdentity, action:"read"|"unread"|"flag"|"unflag"|"pin"|"unpin"|"archive"|"delete"|"spam"|"inbox"|"restore") {
    if (action==="delete" && settings.confirmBeforeDelete && !window.confirm("Excluir esta mensagem?")) return false;
    const message = findSelectedMessage(messages,messageKey(identity));
    if(!message || (activeAccount&&activeAccount.id!==identity.accountId))return false;
    const {accountId,id:messageId}=identity;
    const updated = await bridge.messageAction(accountId, messageId, action);
    if(messageKey(updated)!==messageKey(identity))throw new Error("A identidade da mensagem retornada diverge da solicitação.");
    if(action==="flag"){
      void createTaskFromMessage(updated,false).catch(()=>undefined);
    }
    // Apply the native-confirmed status immediately; avoid replacing the current mailbox with a stale async snapshot.
    setMessages(current=>current.map(item=>item.id===updated.id&&item.accountId===updated.accountId?updated:item));
    void pushCloudMessage(updated).catch(() => undefined);
    void bridge.flushMailActions(accountId).catch(() => undefined);
    return true;
  }

  function handleQueuedSend(info: QueuedSendInfo) {
    const dueAt=Date.parse(info.sendAt);
    setSendFeedback({state:"queued",title:"Mensagem na fila",detail:Number.isFinite(dueAt)&&dueAt>Date.now()+1500?`Agendada para ${new Date(dueAt).toLocaleString()}`:"Aguardando envio pelo SMTP.",id:info.id});
    if(info.canUndo&&Number.isFinite(dueAt))setUndoSend({id:info.id,expiresAt:dueAt});
    // One wake-up timer for the earliest due item. The periodic worker handles
    // later schedules and retry backoff; no per-message popups or flush loops.
    const wake=Number.isFinite(dueAt)?dueAt+150:Date.now();
    setOutboxWakeAt(current=>current===undefined? wake:Math.min(current,wake));
    void bridge.listQueue().then(queue=>setOutboxSummary(summarizeQueue(queue))).catch(()=>undefined);
  }

  async function undoQueuedSend() {
    if (!undoSend) return;
    const current = undoSend;
    setUndoSend(null);
    const cancelled=await bridge.cancelOperation(current.id).catch(() => false);
    if(cancelled){
      setSendFeedback({state:"queued",title:"Envio cancelado",detail:"A mensagem foi removida da fila local.",id:current.id});
      void bridge.listQueue().then(queue=>setOutboxSummary(summarizeQueue(queue))).catch(()=>undefined);
    }else{
      setSendFeedback({state:"error",title:"Cancelamento não confirmado",detail:"O envio pode já ter começado. Confira a caixa de saída e Enviados antes de repetir.",id:current.id});
    }
  }

  useEffect(()=>{
    const query=search.trim();
    const hasOperators=/\b(?:from|to|subject|body|folder|category|is|has|after|before):/i.test(query);
    if(!query||hasOperators){
      setIndexedMessageIds(null);
      return;
    }
    let disposed=false;
    const timer=window.setTimeout(()=>{
      void bridge.searchCachedMessageIds(query,unified?undefined:activeAccount?.id)
        .then((ids)=>{if(!disposed)setIndexedMessageIds(ids);})
        .catch(()=>{if(!disposed)setIndexedMessageIds(null);});
    },120);
    return ()=>{disposed=true;window.clearTimeout(timer);};
  },[search,unified,activeAccount?.id,messages.length]);

  const scoped=useMemo(()=>mailboxMessages(messages,profileAccounts.map(account=>account.id),activeAccount?.id),[messages,profileAccounts,activeAccount?.id]);
  const filtered = useMemo(()=>{
    const query=search.trim();
    if(!query) return scoped;
    const hasOperators=/\b(?:from|to|subject|body|folder|category|is|has|after|before):/i.test(query);
    if(!hasOperators&&indexedMessageIds){
      const indexed=new Set(indexedMessageIds);
      return scoped.filter((message)=>indexed.has(message.id));
    }
    return scoped.filter((message)=>matchesMailQuery(message,search));
  },[scoped,search,indexedMessageIds]);

  const searchSuggestions=useMemo(()=>{
    const values=[
      ...searchHistory,
      ...messages.slice(0,80).flatMap((message)=>[message.from.email,message.from.name??"",message.subject]),
    ].map((value)=>value.trim()).filter(Boolean);
    return [...new Set(values)].slice(0,40);
  },[searchHistory,messages]);

  const workspaceSection=(kind:WorkspaceKind):AppSection=>{
    if(kind==="calendar") return "calendar";
    if(kind==="contact") return "people";
    if(kind==="task") return "tasks";
    if(kind==="note") return "notes";
    if(kind==="rule") return "rules";
    return "settings";
  };

  function commitSearchHistory(){
    const query=search.trim();
    if(!query) return;
    setSearchHistory((current)=>[query,...current.filter((value)=>value!==query)].slice(0,20));
  }

  function clearSearchHistory(){
    setSearchHistory([]);
  }

  return <><a className="skip-link" href="#seven-mail-main">Pular para o conteúdo</a><div className={ribbonCollapsed?"app-shell ribbon-collapsed":"app-shell"}>
    <header className="topbar desktop-header" aria-label="Barra de ferramentas" onPointerDown={event=>{if(event.target instanceof Element&&!event.target.closest(".desktop-header-search"))setGlobalSearchOpen(false);}} onFocusCapture={event=>{if(event.target instanceof Element&&!event.target.closest(".desktop-header-search"))setGlobalSearchOpen(false);}}>
      <DesktopMenu section={section} canSync={profileAccounts.length>0&&receiveCount===0} ribbonCollapsed={ribbonCollapsed} readingPane={settings.readingPane} onHome={()=>{setSection("mail");setGlobalSearchOpen(false);}} onAddAccount={()=>setAccountOpen(true)} onOpenSettings={openSettings} onSync={all=>void syncNow(all)} onToggleRibbon={()=>setRibbonCollapsed(value=>!value)} onReadingPane={pane=>setSettings(current=>({...current,readingPane:pane}))}/>
      <div className="desktop-header-search">
        <label className="search"><Icon name="search" size={17}/><input aria-label="Pesquisar em todo o Seven Mail" list="seven-mail-search-suggestions" value={search} onFocus={()=>setGlobalSearchOpen(true)} onChange={e=>{setSearch(e.target.value);setGlobalSearchOpen(true);}} onKeyDown={e=>{if(e.key==="Enter"){commitSearchHistory();setGlobalSearchOpen(true);}else if(e.key==="Escape"){setGlobalSearchOpen(false);}}} placeholder="Pesquisar em todo o Seven Mail..."/><kbd>Ctrl K</kbd></label><datalist id="seven-mail-search-suggestions">{searchSuggestions.map((value)=><option value={value} key={value}/>)}</datalist>{section==="mail"&&search.trim()&&<button className="icon-button save-search-button" title="Salvar pesquisa" aria-label="Salvar pesquisa" onClick={()=>void saveCurrentSearch()}><Icon name="star" size={17}/></button>}
        {globalSearchOpen&&search.trim()&&<div className="global-search-popover">
          <header><span><Icon name="search" size={15}/><b>Pesquisa global</b></span><button type="button" aria-label="Fechar pesquisa" onClick={()=>setGlobalSearchOpen(false)}><Icon name="x" size={13}/></button></header>
          <div className="global-search-group"><small>E-MAILS</small>{filtered.slice(0,6).map((message)=><button key={messageKey(message)} onClick={()=>{setActiveId(message.accountId);setFocusMessageId({id:message.id,accountId:message.accountId});setSection("mail");setGlobalSearchOpen(false);commitSearchHistory();}}><Icon name="mail" size={14}/><span><b>{message.subject||"(sem assunto)"}</b><small>{message.from.name||message.from.email}</small></span></button>)}{filtered.length===0&&<em>Nenhum e-mail encontrado.</em>}</div>
          <div className="global-search-group"><small>WORKSPACE</small>{workspaceSearchResults.slice(0,8).map((document)=><button key={`${document.kind}-${document.id}`} onClick={()=>{setSection(workspaceSection(document.kind));setGlobalSearchOpen(false);commitSearchHistory();}}><Icon name={document.kind==="calendar"?"calendar":document.kind==="contact"?"people":document.kind==="task"?"check":document.kind==="note"?"note":"settings"} size={14}/><span><b>{String((document.payload as Record<string,unknown>).title??(document.payload as Record<string,unknown>).displayName??(document.payload as Record<string,unknown>).name??document.kind)}</b><small>{document.kind}</small></span></button>)}{workspaceSearchResults.length===0&&<em>Nenhum item encontrado.</em>}</div>
          {searchHistory.length>0&&<footer><span>Histórico: {searchHistory.slice(0,4).join(" · ")}</span><button onClick={clearSearchHistory}>Limpar histórico</button></footer>}
        </div>}
      </div>
      <div className="desktop-header-actions">
        {lockConfigured&&<button type="button" className="icon-button" title="Bloquear agora" aria-label="Bloquear agora" onClick={()=>void lockNativeApp().catch((error)=>window.alert(String(error)))}><Icon name="lock" size={17}/></button>}
        {undoSend&&<button type="button" className="secondary transfer-undo" onClick={()=>void undoQueuedSend()} title="Cancelar envio pendente">Desfazer envio</button>}
        <button type="button" className="icon-button theme-toggle" title={effectiveTheme==="dark"?"Ativar tema claro":"Ativar tema escuro"} aria-label="Alternar tema escuro" aria-pressed={effectiveTheme==="dark"} onClick={toggleTheme}><Icon name={effectiveTheme==="dark"?"sun":"moon"} size={19}/></button>
        <button type="button" className="gemini-trigger" aria-label="Google Gemini" title="Google Gemini" aria-expanded={geminiOpen} aria-haspopup="dialog" disabled={geminiConnectionMode!==null} onClick={()=>{if(geminiOpen)setGeminiOpen(false);else setGeminiConnectionMode("connect");}}><GeminiMark/><span>Gemini</span></button>
        <AccountSwitcher accounts={profileAccounts} activeId={unified?"__all__":activeAccount?.id} onSelect={id=>{mailboxNavigation.current=null;setActiveId(id);setSection("mail");setSearch("");setGlobalSearchOpen(false);setFocusMessageId(undefined);}} onAdd={()=>setAccountOpen(true)} onManage={()=>openSettings("accounts")}/>
      </div>
    </header>
    <aside className="nav-rail" aria-label="Navegação principal">
      <nav aria-label="Áreas do Seven Mail">{navItems.map(item=><button key={item.id} className={section===item.id?"nav-item active":"nav-item"} title={item.label} aria-label={item.label} aria-current={section===item.id?"page":undefined} onClick={()=>setSection(item.id)}><Icon name={item.icon}/><span>{item.label}</span></button>)}</nav>
    </aside>
    <main className={geminiOpen?"main gemini-open":"main"} id="seven-mail-main" tabIndex={-1}>
      <div className="content" role="region" aria-label={NAV.find((item)=>item.id===section)?.label??"Conteúdo"}>
        {section==="mail"&&<MailView transferDetails={<details className="mail-transfer-status">
          <summary>Detalhes de envio e recebimento</summary>
          <div className="mail-transfer-details">
            <b>Envio e recebimento</b>
            <small>{receiveCount>0?`Atualizando ${receiveCount} caixa(s) em segundo plano`:syncState==="error"?"Falha na sincronização":syncState==="offline"?"Sem conexão":lastSyncAt?`Última sincronização: ${new Date(lastSyncAt).toLocaleString()}`:"Sincronização ainda não confirmada"}</small>
            {syncError&&<p className="transfer-error">{syncError}</p>}
            <small>{outboxBusy?"Enviando pela caixa de saída · ":""}{outboxSummary.pending} na fila · {outboxSummary.retry} em nova tentativa · {outboxSummary.failed} com falha</small>
            {outboxSummary.uncertain>0&&<p className="transfer-error">{outboxSummary.uncertain} envio(s) sem confirmação. Confira Enviados antes de reenviar.</p>}
            {sendFeedback&&<div className="transfer-feedback-detail"><b>{sendFeedback.title}</b><small>{sendFeedback.detail}</small><button type="button" className="secondary" onClick={()=>setSendFeedback(null)}>Dispensar aviso</button></div>}
            <button type="button" className="secondary" disabled={!profileAccounts.length||manualSyncRunning.current} onClick={()=>void syncNow(true)}><Icon name="refresh" size={14}/> Enviar/receber agora</button>
          </div>
        </details>} onEditRemoteDraft={editRemoteDraft} onEmptyRemoteFolder={emptyRemoteFolder} onPermanentlyDelete={permanentlyDeleteMessages} onSelectedMessage={setGeminiSelectedMail} accounts={profileAccounts} messages={filtered} unfilteredMessages={scoped} activeAccount={activeAccount} folders={mailFolders} folder={selectedFolder} localDrafts={localDrafts.filter(draft=>profileAccounts.some(account=>account.id===draft.accountId)&&(!activeAccount||activeAccount.id===draft.accountId))} categories={categories} savedSearches={savedSearches} onOpenDraft={openDraft} onComposeFromMessage={composeFromMessage} onForwardAsAttachment={(message)=>void forwardAsAttachment(message)} onComposeWithAttachments={(message)=>void composeWithAttachments(message)} onResendMessage={(message)=>void resendMessage(message)} onRedirectMessage={(message)=>void redirectMessage(message)} onRecallMessage={(message)=>void recallMessage(message)} onCreateTaskFromMessage={(message)=>void createTaskFromMessage(message)} onCreateEventFromMessage={(message)=>void createEventFromMessage(message)} onImportEml={activeAccount?()=>void importEml():undefined} onExportEml={(message)=>void exportEml(message)} onCreateCategory={()=>void createCategory()} onEditCategory={(category)=>void editCategory(category)} onDeleteCategory={(category)=>void deleteCategory(category)} onToggleCategory={(message,category)=>void toggleMessageCategory(message,category)} onToggleCategoryFavorite={(category)=>void toggleCategoryFavorite(category)} onUseSavedSearch={(item)=>setSearch(item.query)} onDeleteSavedSearch={(item)=>void deleteSavedSearch(item)} onCreateFolder={activeAccount&&activeAccount.incomingProtocol!=="pop3"?()=>void createCustomFolder():undefined} onCreateSubfolder={activeAccount&&activeAccount.incomingProtocol!=="pop3"?(folder)=>void createCustomFolder(folder):undefined} onRenameFolder={activeAccount?(folder)=>void renameCustomFolder(folder):undefined} onDeleteFolder={activeAccount?(folder)=>void deleteCustomFolder(folder):undefined} onMoveToFolder={activeAccount&&activeAccount.incomingProtocol!=="pop3"?(message,folder)=>void moveToFolder(message,folder):undefined} onCopyToFolder={activeAccount&&activeAccount.incomingProtocol!=="pop3"?(message,folder)=>void copyToFolder(message,folder):undefined} onMoveToAccount={(message,targetAccountId)=>void moveMessageAcrossAccounts(message,targetAccountId)} onToggleFolderFavorite={activeAccount?(folder)=>void toggleFolderFavorite(folder):undefined} onReorderFolder={activeAccount?(folder,direction)=>reorderFolder(folder,direction):undefined} onUpdateMetadata={(message,metadata)=>void updateMessageMetadata(message,metadata)} onIgnoreConversation={(message)=>void ignoreConversation(message)} onSetSenderCleanup={setSenderCleanup} onAllowRemoteContent={(sender)=>setSettings((current)=>({...current,remoteContentAllowedSenders:[...new Set([...(current.remoteContentAllowedSenders??[]),sender.toLocaleLowerCase("pt-BR")])]}))} onBlockSender={(email)=>addPolicy("blockedSenders",email)} onTrustSender={(email)=>addPolicy("trustedSenders",email)} onReleaseSender={releaseSender} focusMessageId={focusMessageId} onConsumeMessageFocus={consumeMessageFocus} onFolderChange={next=>selectAccountFolder(activeAccount?.id??"__all__",next)} onAccountFolderChange={selectAccountFolder} onCompose={startNewMessage} onNewMeeting={()=>startMeeting()} onOpenPeople={()=>{setSearch("");setSection("people");}} onAdd={()=>setAccountOpen(true)} onRefresh={()=>void syncNow()} onRefreshAll={()=>void syncNow(true)} onMessageAction={applyMessageAction} syncing={receiveCount>0} settings={{...settings,mailPageSize:settings.memorySaverEnabled?25:(settings.mailPageSize??50)}}/>} 
        {section==="calendar"&&<PersistentCalendarView accounts={profileAccounts} settings={settings} initialMeeting={meetingDraft} onMeetingOpened={()=>setMeetingDraft(null)}/>} 
        {section==="people"&&<PersistentPeopleView query={search} accounts={profileAccounts}/>}
        {section==="tasks"&&<PersistentTasksView onOpenRelatedMessage={(messageId)=>void openRelatedMessage(messageId)}/>} 
        {section==="notes"&&<PersistentNotesView query={search}/>}
        {section==="rules"&&<PersistentRulesView onRunRules={runRulesNow}/>} 
        {section==="settings"&&<SettingsView key={settingsTarget.revision} initialCategory={settingsTarget.category} settings={settings} onChange={setSettings} runtime={runtime} accounts={accounts} activeAccountId={activeAccount?.id} onAccountsChange={(next)=>{setAccounts(next);if(!next.some((account)=>account.id===activeId)){setActiveId(next.find((account)=>account.isDefault)?.id??next[0]?.id);}}} signatures={signatures} onSaveSignature={saveSignature} onDeleteSignature={deleteSignature} profiles={profiles} activeProfileId={activeProfileId} onActivateProfile={activateProfile} onSaveProfile={saveProfile} onDeleteProfile={deleteProfile} onUpdateInfo={setUpdateInfo}/>}
      </div>
      {geminiOpen&&<GeminiPanel signatures={signatures} key={(activeProfileId??"default")+":"+geminiCredentialEpoch+":"+(activeAccount?.id??geminiSelectedMail?.accountId??"")} accounts={profileAccounts} initialAccountId={activeAccount?.id??geminiSelectedMail?.accountId} selectedMessage={section==="mail"&&geminiSelectedMail?.accountId===(activeAccount?.id??geminiSelectedMail?.accountId)?geminiSelectedMail:undefined} composeOpen={composeOpen} onSaveSignature={saveSignature} onConnectionRequired={requireGeminiConnection} onChangeKey={()=>setGeminiConnectionMode("replace")} preferencesRequest={geminiPreferencesRequest} onClose={()=>setGeminiOpen(false)} onDraft={draft=>{setGeminiOpen(false);openDraft(draft);}}/>}
    </main>
    {geminiConnectionMode&&<GeminiConnectionDialog mode={geminiConnectionMode} onConnected={openConnectedGemini} onClose={()=>setGeminiConnectionMode(null)} onPreferences={()=>{setGeminiConnectionMode(null);setGeminiPreferencesRequest(value=>value+1);}}/>}
    {composeOpen&&<Composer accounts={profileAccounts} signatures={signatures} initialAccountId={composeAccount?.id} initialDraft={draftToOpen} settings={settings} onClose={closeComposer} onQueued={(info)=>{handleQueuedSend(info);void refreshDrafts();}}/>}
    {accountOpen&&<AddAccountModal onClose={()=>setAccountOpen(false)} onAdded={account=>{setAccounts(v=>[...v,account]);setActiveId(account.id);void pushCloudAccount(account).catch(()=>undefined);}}/>}
    <QuickNotificationStack
      messages={quickNotifications}
      onDismiss={dismissQuickNotification}
      onOpen={openQuickNotification}
      onRead={(message)=>void quickNotificationAction(message,"read")}
      onArchive={(message)=>void quickNotificationAction(message,"archive")}
    />
    {updateInfo&&<UpdateBanner key={updateInfo.version} info={updateInfo} platform={runtime?.platform} onDismiss={()=>{dismissedUpdate.current={version:updateInfo.version,at:Date.now()};setUpdateInfo(undefined);}}/>}
  </div></>;
}
