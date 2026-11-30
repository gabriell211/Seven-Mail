import type { QueueOperation, OutboxFlushResult } from "../types";

export function createSingleFlight<T>() {
  const active = new Map<string, Promise<T>>();
  return (key: string, task: () => Promise<T>): Promise<T> => {
    const existing = active.get(key);
    if (existing) return existing;
    const promise = Promise.resolve().then(task).finally(() => {
      if (active.get(key) === promise) active.delete(key);
    });
    active.set(key, promise);
    return promise;
  };
}

export const mailboxTransferKey = (accountId: string, path: string) =>
  JSON.stringify([accountId, path.toUpperCase() === "INBOX" ? "INBOX" : path]);

export type TransferFeedback = {state:"queued"|"sending"|"accepted"|"error";title:string;detail:string;id?:string};

export function summarizeQueue(queue: readonly QueueOperation[]) {
  const mail = queue.filter(item => item.kind === "send" || item.kind === "redirect");
  const failed = mail.filter(item => ["delivery_unknown","account_missing","retry_exhausted"].includes(String(item.payload._deliveryState)));
  const retry = mail.filter(item => item.payload._deliveryState === "retry_pending");
  const pending = mail.length - failed.length - retry.length;
  return { pending, retry: retry.length, failed: failed.length, uncertain: failed.filter(item => item.payload._deliveryState === "delivery_unknown").length };
}

export function feedbackFromResult(result: OutboxFlushResult): TransferFeedback | null {
  const warnings = result.deliveryWarnings ?? [];
  if (warnings.length) return {state:"error",title:"Caixa de saída requer atenção",detail:`${warnings.length} ocorrência(s). ${warnings.slice(0,3).join(" · ")}${warnings.length>3?" · Consulte a fila para as demais.":""}`};
  if (result.sentCopyWarnings.length) return {state:"accepted",title:"Aceito pelo SMTP · cópia pendente",detail:`${result.sentCopyWarnings.length} cópia(s) em Enviados não confirmada(s). ${result.sentCopyWarnings.slice(0,3).join(" · ")}`};
  if (result.sent) return {state:"accepted",title:result.sent===1?"Mensagem aceita pelo SMTP":`${result.sent} mensagens aceitas pelo SMTP`,detail:"Aceitação pelo servidor de envio; não comprova entrega final ou leitura."};
  return null;
}

export function sameFeedback(a: TransferFeedback | null, b: TransferFeedback): boolean {
  return a?.state===b.state && a.title===b.title && a.detail===b.detail && a.id===b.id;
}
