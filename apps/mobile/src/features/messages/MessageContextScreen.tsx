import { MessageCommentReply } from "./MessageCommentReply.tsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { useDelayedFlag } from "../../shared/ui/useDelayedFlag.ts";
import { colors, spacing, typography } from "../../shared/theme/tokens.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import type { MessageContext, MessageTarget } from "../../shared/messages/messageCenterTypes.ts";
import { MessageButton, MessageContextCard, MessageFeedback, messageStyles } from "./MessageComponents.tsx";
import { useMessageAccess } from "./MessageCenterProvider.tsx";
import { messageFailure, useMessageQuery } from "./useMessageQuery.ts";

export function MessageContextScreen({ target, noticeId, autoStartChat = false, onBack, onOpen, onConversation }: {
  readonly target: MessageTarget; readonly noticeId?: string; readonly autoStartChat?: boolean; readonly onBack: () => void;
  readonly onOpen: (context: MessageContext) => void; readonly onConversation: (id: string) => void;
}) {
  const { center, repository, active, revision } = useMessageAccess();
  const read = useCallback(() => repository.context(target, noticeId), [repository, target, noticeId]), query = useMessageQuery(read, active, revision);
  const { isCurrent } = query;
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), lastRecipient = useRef<string | null>(null), flight = useRef(false);
  const autoAttemptedRef = useRef<string | null>(null);
  const onConversationRef = useRef(onConversation);
  useEffect(() => { onConversationRef.current = onConversation; }, [onConversation]);

  const openChat = useCallback(async (recipient: string) => {
    if (!active || flight.current) return;
    flight.current = true; setBusy(true); setError(null); lastRecipient.current = recipient;
    try {
      const key = createSessionBoundFingerprintIdempotencyKey(center.binding, "message-open", JSON.stringify({ target, recipient, noticeId }));
      const result = await repository.open(target, recipient, key, noticeId);
      await repository.conversation(result.id);
      if (isCurrent()) { await center.refresh(); if (isCurrent()) onConversationRef.current(result.id); }
    } catch (cause) { if (isCurrent()) setError(messageFailure(cause, copy.contextFailure)); }
    finally { flight.current = false; if (isCurrent()) setBusy(false); }
  }, [active, center, isCurrent, noticeId, repository, target]);

  const singleContact = query.value?.contacts.length === 1 ? query.value.contacts[0] ?? null : null;
  const hasFailure = Boolean(query.error || error);
  const autoStartPending = Boolean(
    autoStartChat
    && active
    && !hasFailure
    && (query.loading || busy || Boolean(singleContact)),
  );
  const showAutoLoading = useDelayedFlag(autoStartPending, 250);

  useEffect(() => {
    if (!autoStartChat || !active || query.loading || query.error || error || !singleContact) return;
    const attemptKey = `${revision}:${target.kind}:${target.id}:${target.commentId ?? ""}:${noticeId ?? ""}:${singleContact.id}`;
    if (autoAttemptedRef.current === attemptKey) return;
    autoAttemptedRef.current = attemptKey;
    void openChat(singleContact.id);
  }, [active, autoStartChat, error, noticeId, openChat, query.error, query.loading, revision, singleContact, target.commentId, target.id, target.kind]);

  return (
    <View style={messageStyles.screen}>
      <DetailHeader title={autoStartChat ? "联系客服" : copy.openTarget} backLabel={copy.back} onBack={onBack} />
      {autoStartPending ? (
        <View style={styles.autoCanvas}>
          {showAutoLoading ? (
            <View style={styles.autoLoading} accessibilityLiveRegion="polite">
              <ActivityIndicator color={colors.muted} />
              <Text style={styles.autoLoadingText}>正在接入客服…</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <>
          <MessageFeedback loading={query.loading} error={query.error} onRetry={() => { void query.refresh(); }} />
          <MessageFeedback error={error} onRetry={() => { if (lastRecipient.current) void openChat(lastRecipient.current); }} />
          {query.value ? <ScrollView contentContainerStyle={styles.content}><MessageContextCard context={query.value} onOpen={() => onOpen(query.value!)} />
            {query.value.comment ? <MessageCommentReply context={query.value} /> : null}
            <MessageButton primary label={copy.noticeAction[target.kind]} onPress={() => onOpen(query.value!)} />
            {query.value.contacts.length > 0
              ? query.value.contacts.map(contact => <MessageButton key={contact.id} label={busy ? copy.openingChat : copy.contact(contact.name)} disabled={busy} onPress={() => { void openChat(contact.id); }} />)
              : <Text style={styles.emptyContacts}>暂无可在线沟通的联系人，可点击上方按钮查看详情或通过售后单联系。</Text>}
          </ScrollView> : null}
        </>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  autoCanvas: { flex: 1, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  autoLoading: { alignItems: "center", gap: spacing.sm },
  autoLoadingText: { ...typography.small, color: colors.muted },
  content: { flexGrow: 1, backgroundColor: colors.raisedSurface, padding: spacing.md, gap: spacing.sm },
  emptyContacts: { ...typography.small, color: colors.muted, textAlign: "center", paddingVertical: spacing.sm },
});
