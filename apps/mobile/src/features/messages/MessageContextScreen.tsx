import { MessageCommentReply } from "./MessageCommentReply.tsx";
import { useCallback, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { colors, spacing } from "../../shared/theme/tokens.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import type { MessageContext, MessageTarget } from "../../shared/messages/messageCenterTypes.ts";
import { MessageButton, MessageContextCard, MessageFeedback, messageStyles } from "./MessageComponents.tsx";
import { useMessageAccess } from "./MessageCenterProvider.tsx";
import { messageFailure, useMessageQuery } from "./useMessageQuery.ts";

export function MessageContextScreen({ target, noticeId, onBack, onOpen, onConversation }: {
  readonly target: MessageTarget; readonly noticeId?: string; readonly onBack: () => void;
  readonly onOpen: (context: MessageContext) => void; readonly onConversation: (id: string) => void;
}) {
  const { center, repository, active, revision } = useMessageAccess();
  const read = useCallback(() => repository.context(target, noticeId), [repository, target, noticeId]), query = useMessageQuery(read, active, revision);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), lastRecipient = useRef<string | null>(null), flight = useRef(false);
  const openChat = async (recipient: string) => {
    if (!active || flight.current) return;
    flight.current = true; setBusy(true); setError(null); lastRecipient.current = recipient;
    try {
      const key = createSessionBoundFingerprintIdempotencyKey(center.binding, "message-open", JSON.stringify({ target, recipient, noticeId }));
      const result = await repository.open(target, recipient, key, noticeId);
      await repository.conversation(result.id);
      if (query.isCurrent()) { await center.refresh(); if (query.isCurrent()) onConversation(result.id); }
    } catch (cause) { if (query.isCurrent()) setError(messageFailure(cause, copy.contextFailure)); }
    finally { flight.current = false; if (query.isCurrent()) setBusy(false); }
  };
  return <View style={messageStyles.screen}><DetailHeader title={copy.openTarget} backLabel={copy.back} onBack={onBack} />
    <MessageFeedback loading={query.loading} error={query.error} onRetry={() => { void query.refresh(); }} />
    <MessageFeedback error={error} onRetry={() => { if (lastRecipient.current) void openChat(lastRecipient.current); }} />
    {query.value ? <ScrollView contentContainerStyle={styles.content}><MessageContextCard context={query.value} onOpen={() => onOpen(query.value!)} />
      {query.value.comment ? <MessageCommentReply context={query.value} /> : null}
      <MessageButton primary label={copy.noticeAction[target.kind]} onPress={() => onOpen(query.value!)} />
      {query.value.contacts.map(contact => <MessageButton key={contact.id} label={busy ? copy.openingChat : copy.contact(contact.name)} disabled={busy} onPress={() => { void openChat(contact.id); }} />)}
    </ScrollView> : null}
  </View>;
}
const styles = StyleSheet.create({ content: { flexGrow: 1, backgroundColor: colors.raisedSurface, padding: spacing.md, gap: spacing.sm } });
