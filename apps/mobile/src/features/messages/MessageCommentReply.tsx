import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { createPublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import type { MessageContext } from "../../shared/messages/messageCenterTypes.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import { MessageButton, MessageFeedback, messageStyles } from "./MessageComponents.tsx";
import { useMessageAccess } from "./MessageCenterProvider.tsx";
import { messageFailure } from "./useMessageQuery.ts";

export function MessageCommentReply({ context }: { readonly context: MessageContext }) {
  const { center, repository, client, active, revision } = useMessageAccess();
  const content = useMemo(() => {
    const bound: MobileApiClient = {
      request: (path, options) => client.request(path, { ...options, expectedSessionBinding: center.binding ?? "" }),
      requestWithMetadata: (path, options) => client.requestWithMetadata(path, { ...options, expectedSessionBinding: center.binding ?? "" }),
    };
    return createPublicContentRepository(bound);
  }, [client, center.binding]);
  const commandId = `comment:${context.target.id}:${context.comment?.id}`, command = center.pending[commandId];
  const [draft, setDraft] = useState(command?.body ?? ""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState<MessageContext["comment"]>();
  const flight = useRef(false), owner = useRef(revision);
  useLayoutEffect(() => { owner.current = revision; return () => { owner.current = -1; }; }, [revision]);
  const submit = async () => {
    if (!active || flight.current || !context.comment) return;
    const intent = command ?? { body: draft.normalize("NFKC").replace(/\s+/gu, " ").trim(), key: createSessionBoundIdempotencyKey(center.binding, "content-comment-create") };
    if (!intent.body) return;
    const lease = revision;
    center.setPending(commandId, { ...intent, status: "sending" }); flight.current = true; setBusy(true); setError(null);
    try {
      const receipt = await content.createComment(context.target.id, intent.body, context.comment.id, intent.key);
      const result = await repository.context({ ...context.target, commentId: receipt.value.id });
      if (!result.comment || result.comment.id !== receipt.value.id || result.comment.body !== intent.body) throw Error(copy.replyUnconfirmed);
      if (owner.current !== lease) return;
      center.setPending(commandId, null); setReply(result.comment); setDraft("");
    } catch (cause) {
      const rejected = isMobileApiError(cause) && cause.kind !== "protocol" && [400, 403, 404, 409, 413, 422, 429].includes(cause.status ?? 0);
      center.setPending(commandId, rejected ? null : { ...intent, status: "unconfirmed" });
      if (owner.current !== lease) return;
      setError(messageFailure(cause, copy.replyUnconfirmed));
    } finally { flight.current = false; if (owner.current === lease) setBusy(false); }
  };
  if (!context.comment) return null;
  return <View style={styles.card}>
    <Text style={messageStyles.label}>{context.comment.authorName}</Text><Text selectable style={styles.body}>{context.comment.body}</Text>
    {reply ? <View style={styles.reply}><Text style={messageStyles.caption}>{reply.status === "reviewing" ? copy.replyReviewing : copy.replyConfirmed}</Text><Text selectable style={styles.body}>{reply.body}</Text></View> : null}
    <MessageFeedback error={error} onRetry={() => { void submit(); }} />
    <TextInput accessibilityLabel={copy.commentReply} placeholder={copy.commentReply} placeholderTextColor={colors.muted} value={command?.body ?? draft} onChangeText={setDraft} editable={!busy && !command} multiline maxLength={1000} style={styles.input} />
    <MessageButton primary label={busy ? copy.sending : command ? copy.resend : copy.send} disabled={!active || busy || !(command?.body ?? draft).trim()} onPress={() => { void submit(); }} />
  </View>;
}
const styles = StyleSheet.create({ card: { backgroundColor: colors.surface, borderRadius: radii.sm, padding: spacing.md, gap: spacing.sm }, body: { ...typography.body, color: colors.ink }, reply: { padding: spacing.sm, gap: spacing.xs, backgroundColor: colors.raisedSurface }, input: { ...typography.input, color: colors.ink, minHeight: 48, maxHeight: 120, backgroundColor: colors.raisedSurface, borderRadius: radii.xs, padding: spacing.sm, textAlignVertical: "center", includeFontPadding: false } });
