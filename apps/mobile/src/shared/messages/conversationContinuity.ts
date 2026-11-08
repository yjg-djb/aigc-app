import type { ConversationMessage, ConversationPage } from "./messageCenterTypes.ts";

/** Never render a silent gap when more than one polling page arrived while disconnected. */
export function mergeConversationPage(previous: ConversationPage | null, next: ConversationPage, older = false): ConversationPage {
  if (!previous?.items.length || !next.items.length) return next.items.length ? next : previous ?? next;
  const first = next.items[0]!, last = previous.items.at(-1)!;
  if (!older && first.sequence > last.sequence + 1) return next;
  const byId = new Map<string, ConversationMessage>(previous.items.map(item => [item.id, item]));
  next.items.forEach(item => byId.set(item.id, item));
  return { items: [...byId.values()].sort((a, b) => a.sequence - b.sequence), nextBefore: older ? next.nextBefore : previous.nextBefore,
    throughSequence: Math.max(previous.throughSequence, next.throughSequence) };
}
