import React from "react";
import { createRoot } from "react-dom/client";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { Composer, type ComposeDraft } from "../../src/components/Composer";
import { GeminiPanel } from "../../src/components/GeminiPanel";
import type { AccountProfile, AppSettings, QueueOperation, SignatureItem, WorkspaceDocument } from "../../src/types";
import "../../src/styles.css";

const account: AccountProfile = {
  id: "ci-account", displayName: "Seven Mail CI", email: "sender@example.test",
  provider: "imap", color: "#7c3aed", isDefault: true,
};
const settings: AppSettings = {
  theme: "light", readingPane: "right", compact: false, previewLines: 2,
  markReadDelayMs: 1200, confirmBeforeDelete: true, confirmBeforeSend: false,
  startWithSystem: false, minimizeToTray: false, sendDelaySeconds: 0,
  notificationsEnabled: false, syncIntervalMinutes: 5,
  autoCorrectEnabled: true, autoCapitalizeEnabled: true, composeLanguage: "pt-BR",
};
const signature: SignatureItem = {
  id: "ci-signature", accountId: account.id, name: "Padrão",
  bodyText: "Atenciosamente,\nEquipe Seven", bodyHtml: "<div>Atenciosamente,</div><div>Equipe Seven</div>",
  isDefault: true,
};
const approvedAiDraft = {
  id: "ci-ai-draft", accountId: account.id, to: "recipient@example.test",
  subject: "Resposta gerada", bodyText: "Bom dia, o relatório foi revisado.\nAguardamos sua confirmação.",
};
const state = { drafts: [] as WorkspaceDocument[], queued: [] as QueueOperation[], closed: false };
Object.assign(window, { composerTest: state });

// Only native IPC is simulated. The actual editor, CSS, React state and queue payload run unchanged.
mockWindows("main");
mockIPC((command, args) => {
  const payload = args as Record<string, unknown> | undefined;
  switch (command) {
    case "list_workspace": return [];
    case "list_cached_messages": return [];
    case "gemini_status": return { configured: true, authMode: "api_key", selectedModel: "gemini-3.5-flash-lite" };
    case "gemini_open_read_session": return "ci-session";
    case "gemini_ask": return { answer: "Rascunho preparado.", proposalId: "ci-proposal", draft: approvedAiDraft, messageCount: 0 };
    case "gemini_approve_draft": return approvedAiDraft;
    case "gemini_revoke": return null;
    case "smime_identity_status": return { configured: false };
    case "upsert_workspace": {
      const document = payload?.document as WorkspaceDocument;
      state.drafts.push(structuredClone(document));
      return document;
    }
    case "queue_operation":
      state.queued.push(structuredClone(payload?.operation as QueueOperation));
      return undefined;
    case "delete_workspace": return null;
    default: throw new Error("Unexpected native command in composer fixture: " + command);
  }
}, { shouldMockEvents: true });

const params = new URLSearchParams(location.search);
const imageSignature: SignatureItem = {
  ...signature,
  bodyHtml: signature.bodyHtml + '<div><img width="580" height="220" alt="Assinatura de teste" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="></div>',
};
const signatures = params.has("signature-image") ? [imageSignature] : params.has("signature") ? [signature] : [];
const noop = () => undefined;
const noopSaveSignature = async () => undefined;
function ComposerHost() {
  const [aiDraft, setAiDraft] = React.useState<ComposeDraft>();
  const [, setTick] = React.useState(0);
  React.useEffect(() => {
    if (!params.has("parent-refresh")) return;
    const timer = window.setInterval(() => setTick(value => value + 1), 120);
    return () => window.clearInterval(timer);
  }, []);
  if (params.has("ai-draft") && !aiDraft) return <GeminiPanel signatures={signatures} accounts={[account]} initialAccountId={account.id}
    composeOpen={false} onDraft={setAiDraft} onClose={noop} onSaveSignature={noopSaveSignature}
    onConnectionRequired={noop} onChangeKey={noop} preferencesRequest={0}/>;
  return <Composer accounts={[account]} signatures={signatures} initialAccountId={account.id} initialDraft={aiDraft}
    settings={{...settings}} onQueued={() => undefined} onClose={() => { state.closed = true; }}/>;
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode><ComposerHost /></React.StrictMode>
);
