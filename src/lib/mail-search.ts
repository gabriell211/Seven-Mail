import type { MailMessage } from "../types";
import { isUnreadMessage } from "./mailbox-navigation.ts";

export type MailQuickFilter = "all" | "unread" | "flagged" | "pinned" | "attachments";

type SearchToken =
  | { kind: "text"; value: string }
  | { kind: "field"; field: "from" | "to" | "subject" | "body" | "folder" | "category" | "filename" | "priority"; value: string }
  | { kind: "state"; value: "read" | "unread" | "flagged" | "unflagged" | "important" | "muted" | "phishing" }
  | { kind: "has"; value: "attachment" | "attachments" }
  | { kind: "size"; operator: "gt" | "lt" | "eq"; bytes: number }
  | { kind: "after" | "before"; value: string };

function normalize(value: string | undefined): string {
  return (value ?? "").trim().toLocaleLowerCase("pt-BR");
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function splitQuery(query: string): string[] {
  return query.match(/(?:[^\s"]+:"[^"]*"|"[^"]*"|\S+)/g) ?? [];
}

function parseToken(raw: string): SearchToken {
  const token = unquote(raw);
  const separator = token.indexOf(":");
  if (separator <= 0) return { kind: "text", value: token };

  const key = normalize(token.slice(0, separator));
  const value = unquote(token.slice(separator + 1));

  if (["from", "to", "subject", "body", "folder", "category", "filename", "priority"].includes(key) && value) {
    return {
      kind: "field",
      field: key as "from" | "to" | "subject" | "body" | "folder" | "category" | "filename" | "priority",
      value,
    };
  }

  if (key === "is" && ["read", "unread", "flagged", "unflagged", "important", "muted", "phishing"].includes(normalize(value))) {
    return { kind: "state", value: normalize(value) as "read" | "unread" | "flagged" | "unflagged" | "important" | "muted" | "phishing" };
  }

  if (key === "has" && ["attachment", "attachments"].includes(normalize(value))) {
    return { kind: "has", value: normalize(value) as "attachment" | "attachments" };
  }

  if (key === "size" && value) {
    const match = value.trim().toLowerCase().match(/^(>|<|=)?\s*(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/);
    if (match) {
      const amount = Number(match[2]);
      const multiplier = match[3] === "gb" ? 1024 ** 3 : match[3] === "mb" ? 1024 ** 2 : match[3] === "kb" ? 1024 : 1;
      return { kind: "size", operator: match[1] === ">" ? "gt" : match[1] === "<" ? "lt" : "eq", bytes: Math.round(amount * multiplier) };
    }
  }

  if ((key === "after" || key === "before") && value) {
    return { kind: key, value };
  }

  return { kind: "text", value: token };
}

function includes(value: string | undefined, needle: string): boolean {
  return normalize(value).includes(normalize(needle));
}

function recipients(message: MailMessage): string {
  return message.to.map((recipient) => `${recipient.name ?? ""} ${recipient.email}`).join(" ");
}

function dateBoundary(value: string, endOfDay: boolean): number | null {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const parsed = new Date(isoDate ? `${value}T00:00:00` : value);
  if (!Number.isFinite(parsed.getTime())) return null;
  if (endOfDay && isoDate) {
    parsed.setHours(23, 59, 59, 999);
  }
  return parsed.getTime();
}

function matchesToken(message: MailMessage, token: SearchToken): boolean {
  switch (token.kind) {
    case "text": {
      const haystack = [
        message.subject,
        message.preview,
        message.bodyText,
        message.from.name,
        message.from.email,
        recipients(message),
        message.folder,
        message.remoteFolder,
        ...message.categories,
      ].filter(Boolean).join(" ");
      return includes(haystack, token.value);
    }
    case "field": {
      const value = token.value;
      if (token.field === "from") {
        return includes(`${message.from.name ?? ""} ${message.from.email}`, value);
      }
      if (token.field === "to") return includes(recipients(message), value);
      if (token.field === "subject") return includes(message.subject, value);
      if (token.field === "body") return includes(`${message.bodyText ?? ""} ${message.preview}`, value);
      if (token.field === "category") return message.categories.some((category) => includes(category, value));
      if (token.field === "filename") return (message.attachmentNames ?? []).some((name) => includes(name, value));
      if (token.field === "priority") return normalize(message.importance ?? "normal") === normalize(value);
      return includes(`${message.folder} ${message.remoteFolder ?? ""}`, value);
    }
    case "state":
      if (token.value === "read") return message.isRead;
      if (token.value === "unread") return isUnreadMessage(message);
      if (token.value === "flagged") return message.isFlagged;
      if (token.value === "unflagged") return !message.isFlagged;
      if (token.value === "important") return Boolean(message.isImportant);
      if (token.value === "muted") return Boolean(message.isMuted);
      return Boolean(message.isPhishing);
    case "has":
      return message.hasAttachments;
    case "size": {
      const size = message.sizeBytes ?? 0;
      if (token.operator === "gt") return size > token.bytes;
      if (token.operator === "lt") return size < token.bytes;
      return size === token.bytes;
    }
    case "after": {
      const boundary = dateBoundary(token.value, false);
      if (boundary === null) return false;
      return new Date(message.receivedAt).getTime() >= boundary;
    }
    case "before": {
      const boundary = dateBoundary(token.value, true);
      if (boundary === null) return false;
      return new Date(message.receivedAt).getTime() <= boundary;
    }
  }
}

export function matchesMailQuery(message: MailMessage, query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  return splitQuery(trimmed).map(parseToken).every((token) => matchesToken(message, token));
}

type QuickFilterMessage = Pick<MailMessage,"folder"|"isRead"|"isFlagged"|"isPinned"|"hasAttachments"|"snoozedUntil"|"from"|"isImportant">;
export function matchesQuickFilter(message: QuickFilterMessage, filter: MailQuickFilter): boolean {
  if (filter === "unread") return isUnreadMessage(message);
  if (filter === "flagged") return message.isFlagged===true;
  if (filter === "pinned") return message.isPinned===true;
  if (filter === "attachments") return message.hasAttachments===true;
  return true;
}

/** Explicit status tabs search the entire current folder; only the normal
 * inbox view applies focus and snooze presentation rules. Input is already
 * scoped to the current profile/account and optional search query. */
export function quickFilterFolder<T extends QuickFilterMessage>(
  messages: readonly T[], folder: Pick<import("../types").MailFolder,"name"|"role">,
  filter: MailQuickFilter, focus: InboxTab, focusEnabled: boolean,
  trustedSenders: readonly string[] = [], now = Date.now(),
): T[] {
  return messages.filter(message=>{
    if(message.folder!==folder.name || !matchesQuickFilter(message,filter)) return false;
    if(filter!=="all") return true;
    const until=message.snoozedUntil ? Date.parse(message.snoozedUntil) : NaN;
    if(Number.isFinite(until)&&until>now) return false;
    return folder.role!=="inbox"||!focusEnabled||matchesInboxTab(message,focus,trustedSenders);
  });
}

export type InboxTab = "all" | "focused" | "other";

export function matchesInboxTab(message: Pick<MailMessage, "from" | "isImportant" | "isFlagged" | "isPinned">, tab: InboxTab, trustedSenders: readonly string[] = []): boolean {
  if (tab === "all") return true;
  const focused = Boolean(message.isImportant || message.isFlagged || message.isPinned || trustedSenders.includes(message.from.email.toLocaleLowerCase("pt-BR")));
  return tab === "focused" ? focused : !focused;
}
