export type MessageIdentity = { accountId: string; id: string };
export type MessageFocus = { accountId?: string; id: string };

/** A local ID is never interpreted outside its owning account. */
export function messageKey(message: MessageIdentity): string {
  return JSON.stringify([message.accountId, message.id]);
}

/** Ambiguous cache records must not display a different message by array order. */
export function findSelectedMessage<T extends MessageIdentity>(messages: readonly T[], key?: string): T | undefined {
  if (!key) return undefined;
  const matches = messages.filter(message => messageKey(message) === key);
  return matches.length === 1 ? matches[0] : undefined;
}

export function resolveMessageFocus<T extends MessageIdentity>(messages: readonly T[], request: MessageFocus): T | undefined {
  const matches = messages.filter(message => message.id === request.id && (!request.accountId || message.accountId === request.accountId));
  return matches.length === 1 ? matches[0] : undefined;
}

export function selectionAfterAction(current: string | undefined, actedKey: string, next?: MessageIdentity): string | undefined {
  return current !== actedKey ? current : next ? messageKey(next) : undefined;
}
