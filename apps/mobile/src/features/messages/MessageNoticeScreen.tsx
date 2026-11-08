import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import type { MessageTarget } from "../../shared/messages/messageCenterTypes.ts";
import { MessageButton, MessageFeedback, messageStyles, messageTime } from "./MessageComponents.tsx";
import { useMessageAccess } from "./MessageCenterProvider.tsx";
import { messageFailure, useMessageQuery } from "./useMessageQuery.ts";

export function MessageNoticeScreen({ id, onBack, onOpenTarget }: { readonly id: string; readonly onBack: () => void; readonly onOpenTarget: (target: MessageTarget, noticeId: string) => void }) {
  const { center, repository, active, revision } = useMessageAccess();
  const read = useCallback(() => repository.notice(id), [repository, id]), query = useMessageQuery(read, active, revision);
  const [readError, setReadError] = useState<string | null>(null), readFlight = useRef(false);
  const confirmRead = useCallback(async () => {
    if (!active || !query.value || query.value.isRead || readFlight.current) return;
    readFlight.current = true;
    try {
      await repository.readNotice(id, createSessionBoundFingerprintIdempotencyKey(center.binding, "message-read", `notice:${id}`));
      const authority = await repository.notice(id);
      if (query.isCurrent()) {
        if (!authority.isRead) { setReadError(copy.readStateFailure); return; }
        query.accept(() => authority); setReadError(null); await center.refresh();
      }
    } catch (error) { if (query.isCurrent()) setReadError(messageFailure(error, copy.readStateFailure)); }
    finally { readFlight.current = false; }
  }, [active, query, repository, id, center]);
  useEffect(() => { if (!readError) void confirmRead(); }, [confirmRead, readError]);
  const notice = query.value;
  return <View style={messageStyles.screen}><DetailHeader title={notice?.category === "interaction" ? copy.interaction : copy.notification} backLabel={copy.back} onBack={onBack} />
    <MessageFeedback loading={query.loading} error={query.error} onRetry={() => { void query.refresh(); }} />
    <MessageFeedback error={readError} onRetry={() => { void confirmRead(); }} />
    {notice ? <ScrollView contentContainerStyle={styles.content}><View style={styles.card}>
      <Text style={styles.category}>{notice.category === "interaction" ? copy.filters.interaction : copy.filters.notification}</Text><Text accessibilityRole="header" style={styles.title}>{notice.title}</Text>
      <Text style={styles.date}>{messageTime(notice.createdAt)}</Text><Text selectable style={styles.body}>{notice.body}</Text>
      {notice.target ? <MessageButton primary label={notice.target.commentId ? "查看并回复评论" : copy.noticeAction[notice.target.kind]} onPress={() => onOpenTarget(notice.target!, id)} /> : null}
    </View></ScrollView> : null}
  </View>;
}
const styles = StyleSheet.create({ content: { flexGrow: 1, backgroundColor: colors.raisedSurface, padding: spacing.md }, card: { backgroundColor: colors.surface, borderRadius: radii.sm, padding: spacing.lg, gap: spacing.sm }, category: { ...typography.caption, color: colors.muted }, title: { ...typography.title, color: colors.ink }, date: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm }, body: { ...typography.body, color: colors.secondaryInk, lineHeight: 27, marginBottom: spacing.md } });
