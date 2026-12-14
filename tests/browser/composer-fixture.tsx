import React from "react";
import { createRoot } from "react-dom/client";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { Composer } from "../../src/components/Composer";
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
const state = { drafts: [] as WorkspaceDocument[], queued: [] as QueueOperation[], closed: false };
Object.assign(window, { composerTest: state });

// Only native IPC is simulated. The actual editor, CSS, React state and queue payload run unchanged.
mockWindows("main");
mockIPC((command, args) => {
  const payload = args as Record<string, unknown> | undefined;
  switch (command) {
    case "list_workspace": return [];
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
function ComposerHost() {
  const [, setTick] = React.useState(0);
  React.useEffect(() => {
    if (!params.has("parent-refresh")) return;
    const timer = window.setInterval(() => setTick(value => value + 1), 120);
    return () => window.clearInterval(timer);
  }, []);
  return <Composer accounts={[account]} signatures={signatures} initialAccountId={account.id}
    settings={{...settings}} onQueued={() => undefined} onClose={() => { state.closed = true; }}/>;
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode><ComposerHost /></React.StrictMode>
);
