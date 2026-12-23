import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { createSessionBoundFingerprintIdempotencyKey, createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { useAndroidKeyboardGap, useKeyboardLift } from "../../shared/layout/useKeyboardHeight.ts";
import { KeyboardSyncView } from "../../shared/layout/KeyboardSyncView.tsx";
import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import type { ConversationMessage, ConversationPage, MessageTarget } from "../../shared/messages/messageCenterTypes.ts";
import { mergeConversationPage } from "../../shared/messages/conversationContinuity.ts";
import { MessageAvatar, MessageButton, MessageContextCard, MessageFeedback, messageStyles, messageTime } from "./MessageComponents.tsx";
import { useMessageAccess } from "./MessageCenterProvider.tsx";
import { messageFailure, useMessageQuery } from "./useMessageQuery.ts";

export function ConversationScreen({ id, onBack, onOpenTarget }: { readonly id: string; readonly onBack: () => void; readonly onOpenTarget: (target: MessageTarget) => void }) {
  const { center, repository, active, revision } = useMessageAccess();
  const pages = useRef<ConversationPage | null>(null);
  const read = useCallback(async () => {
    const [detail, page] = await Promise.all([repository.conversation(id), repository.messages(id)]);
    pages.current = mergeConversationPage(pages.current, page); return { detail, page: pages.current };
  }, [repository, id]);
  const query = useMessageQuery(read, active, revision, 8000);
  const [retained, setRetained] = useState<{ readonly key: string; readonly value: NonNullable<typeof query.value> } | null>(null);
  const retainKey = center.binding ? `${center.binding}:${id}` : null;
  if (retainKey && query.value && (retained?.key !== retainKey || retained.value !== query.value)) {
    setRetained({ key: retainKey, value: query.value });
  }
  const activeValue = active ? (query.value ?? (retainKey && retained?.key === retainKey ? retained.value : null)) : null;
  const hasContent = activeValue !== null;
  const pending = center.pending[id];
  const [draft, setDraft] = useState(pending?.body ?? ""), [failure, setFailure] = useState<string | null>(null), [readError, setReadError] = useState<string | null>(null), [loadingMore, setLoadingMore] = useState(false);
  const list = useRef<FlatList<ConversationMessage>>(null), atBottom = useRef(true), flight = useRef(false), readFlight = useRef(false), readThrough = useRef(0), mounted = useRef(true);
  const [scrollRevision, setScrollRevision] = useState(0);
  const [sending, setSending] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Android: lifts the reply bar clear of the keyboard where the root avoidance falls short (main window).
  const { ref: keyboardGapRef, onLayout: onKeyboardGapLayout, gap: keyboardGap } = useAndroidKeyboardGap();
  // iOS: drive the reply composer on the native main thread in lockstep with UIKit's keyboard animation.
  const useIosNativeLift = Platform.OS === "ios" && active;
  const { lift: iosKeyboardLift, inset: iosKeyboardInset, rootRef: iosLiftRootRef, onRootLayout: onIosLiftRootLayout, nativeSyncId: iosKeyboardSyncId } = useKeyboardLift(0, useIosNativeLift, 0);
  useEffect(() => {
    if (useIosNativeLift && iosKeyboardInset > 0 && atBottom.current) {
      list.current?.scrollToEnd({ animated: true });
    }
  }, [iosKeyboardInset, useIosNativeLift]);
  const markRead = useCallback(async () => {
    const through = pages.current?.throughSequence ?? 0;
    if (!active || !atBottom.current || readFlight.current || through <= readThrough.current) return;
    readFlight.current = true;
    try {
      await repository.readConversation(id, through, createSessionBoundFingerprintIdempotencyKey(center.binding, "message-read", `${id}:${through}`));
      if (!mounted.current || !query.isCurrent()) return;
      readThrough.current = through; setReadError(null); await center.refresh();
    } catch (error) { if (mounted.current && query.isCurrent()) setReadError(messageFailure(error, copy.readStateFailure)); }
    finally { readFlight.current = false; }
  // query leases are inspected at completion; only the page watermark triggers another read.
  }, [active, repository, id, center.binding, center.refresh, query.isCurrent]);
  useEffect(() => { void markRead(); }, [query.value?.page.throughSequence, markRead, scrollRevision]);
  const send = async () => {
    if (!active || flight.current || !query.value?.detail.canSend) return;
    const command = pending ?? { key: createSessionBoundIdempotencyKey(center.binding, "message-send"), body: draft.trim(), status: "sending" as const };
    if (!command.body) return;
    flight.current = true; setSending(true); setFailure(null); center.setPending(id, { ...command, status: "sending" });
    try {
      await repository.send(id, command.body, command.key);
      center.setPending(id, null);
      if (!mounted.current || !query.isCurrent()) return;
      // Reload the contiguous server page before advancing the read watermark. A send may race incoming messages.
      setDraft(""); atBottom.current = true;
      await query.refresh(); await center.refresh();
    } catch (error) {
      const rejected = isMobileApiError(error) && error.kind !== "protocol" && [400, 403, 404, 409, 413, 422, 429].includes(error.status ?? 0);
      center.setPending(id, rejected ? null : { ...command, status: "unconfirmed" });
      if (rejected && mounted.current && query.isCurrent()) setDraft(command.body);
      if (mounted.current && query.isCurrent()) setFailure(messageFailure(error, copy.sendFailure));
    } finally { flight.current = false; if (mounted.current) setSending(false); }
  };
  const older = async () => {
    const before = pages.current?.nextBefore;
    if (!active || before == null || loadingMore) return;
    setLoadingMore(true); atBottom.current = false;
    try {
      const page = await repository.messages(id, before);
      if (!mounted.current || !query.isCurrent()) return;
      pages.current = mergeConversationPage(pages.current, page, true); query.accept(previous => ({ ...previous, page: pages.current! }));
    } catch (error) { if (mounted.current && query.isCurrent()) setFailure(messageFailure(error)); }
    finally { if (mounted.current) setLoadingMore(false); }
  };
  const detail = activeValue?.detail, messages = activeValue?.page.items ?? [];
  if (!active) return <View style={messageStyles.screen}><DetailHeader title={copy.filters.conversation} backLabel={copy.back} onBack={onBack} /><MessageFeedback error={center.disabledReason} /></View>;
  return <View ref={Platform.OS === "ios" ? iosLiftRootRef : keyboardGapRef} collapsable={false} onLayout={Platform.OS === "ios" ? onIosLiftRootLayout : onKeyboardGapLayout} style={[messageStyles.screen, styles.screenOverflow, keyboardGap > 0 && { paddingBottom: keyboardGap }]}>
    <DetailHeader title={detail?.peer.name ?? copy.filters.conversation} subtitle={detail ? copy.roles[detail.peer.role] : undefined} backLabel={copy.back} onBack={onBack} />
    <MessageFeedback loading={query.loading && !hasContent} error={query.error} onRetry={() => { void query.refresh(); }} />
    <MessageFeedback error={readError} onRetry={() => { void markRead(); }} />
    <FlatList ref={list} style={styles.thread} contentContainerStyle={[styles.messages, iosKeyboardInset > 0 && { paddingBottom: spacing.lg + iosKeyboardInset }]} data={messages} keyExtractor={item => item.id}
      keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      onContentSizeChange={() => { if (atBottom.current) list.current?.scrollToEnd({ animated: false }); }}
      onScroll={event => { const { contentSize, contentOffset, layoutMeasurement } = event.nativeEvent; const next = contentSize.height - contentOffset.y - layoutMeasurement.height < 60; if (next !== atBottom.current) { atBottom.current = next; if (next) setScrollRevision(value => value + 1); } }} scrollEventThrottle={100}
      ListHeaderComponent={<View>{activeValue?.page.nextBefore != null ? <MessageButton label={copy.earlier} disabled={loadingMore} onPress={() => { void older(); }} /> : null}
        {detail?.context ? <MessageContextCard context={detail.context} onOpen={onOpenTarget} /> : detail?.contextUnavailable ? <Text style={styles.contextHint}>{copy.contextUnavailable}</Text> : null}</View>}
      renderItem={({ item, index }) => <View>{index === 0 || new Date(item.createdAt).getTime() - new Date(messages[index - 1]!.createdAt).getTime() > 5 * 60_000 ? <Text style={styles.date}>{messageTime(item.createdAt)}</Text> : null}
        <View style={[styles.line, item.mine && styles.mine]}><MessageAvatar name={item.mine ? "我" : detail?.peer.name} /><View style={[styles.bubble, item.mine && styles.myBubble]}><Text selectable style={[styles.body, item.mine && styles.myBody]}>{item.body}</Text></View></View>
      </View>} />
    {failure || pending?.status === "unconfirmed" ? <MessageFeedback error={failure ?? copy.sendFailure} onRetry={() => { if (pending) void send(); else void older(); }} /> : null}
    {detail && !detail.canSend ? <Text style={styles.contextHint}>{copy.unavailable}</Text> : useIosNativeLift ? <KeyboardSyncView nativeSyncId={iosKeyboardSyncId} lift={iosKeyboardLift} style={styles.composer}>
      <View pointerEvents="none" style={styles.composerBackdrop} />
      <TextInput accessibilityLabel={copy.replyLabel} placeholder={copy.reply} placeholderTextColor={colors.muted} value={pending?.body ?? draft} onChangeText={setDraft}
        editable={!pending} multiline maxLength={1000} style={styles.input} />
      <MessageButton primary label={sending ? copy.sending : pending ? copy.resend : copy.send} disabled={!active || sending || !(pending?.body ?? draft).trim() || !detail?.canSend} onPress={() => { void send(); }} />
    </KeyboardSyncView> : <View style={styles.composer}>
      <TextInput accessibilityLabel={copy.replyLabel} placeholder={copy.reply} placeholderTextColor={colors.muted} value={pending?.body ?? draft} onChangeText={setDraft}
        editable={!pending} multiline maxLength={1000} style={styles.input} />
      <MessageButton primary label={sending ? copy.sending : pending ? copy.resend : copy.send} disabled={!active || sending || !(pending?.body ?? draft).trim() || !detail?.canSend} onPress={() => { void send(); }} />
    </View>}
  </View>;
}
const styles = StyleSheet.create({
  screenOverflow: { overflow: "hidden" },
  thread: { flex: 1, backgroundColor: colors.raisedSurface }, messages: { padding: spacing.md, paddingBottom: spacing.lg },
  date: { ...typography.caption, color: colors.muted, textAlign: "center", marginBottom: spacing.md },
  line: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.md, alignItems: "flex-start" }, mine: { flexDirection: "row-reverse" },
  bubble: { maxWidth: "78%", borderRadius: radii.sm, borderTopLeftRadius: 3, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, backgroundColor: colors.surface },
  myBubble: { backgroundColor: colors.ink, borderTopLeftRadius: radii.sm, borderTopRightRadius: 3 }, body: { ...typography.body, color: colors.ink }, myBody: { color: colors.inverse },
  contextHint: { ...typography.small, color: colors.muted, padding: spacing.md },
  composer: { zIndex: 10, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, flexDirection: "row", alignItems: "flex-end", gap: spacing.xs, padding: spacing.sm },
  composerBackdrop: { position: "absolute", top: "100%", left: 0, right: 0, height: 600, backgroundColor: colors.surface },
  input: { ...typography.input, color: colors.ink, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: radii.xs, flex: 1, minHeight: 44, maxHeight: 120, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, includeFontPadding: false, textAlignVertical: "center" },
});
