import { useCallback, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { createSessionBoundFingerprintIdempotencyKey, createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { colors, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import type { MessageFilter, MessageInboxItem, MessageTarget } from "../../shared/messages/messageCenterTypes.ts";
import { useMessageAccess } from "./MessageCenterProvider.tsx";
import { messageFailure, useMessageQuery } from "./useMessageQuery.ts";
import { MessageAvatar, MessageButton, MessageFeedback, messageStyles, messageTime } from "./MessageComponents.tsx";
import { partitionMessageInbox, type TradeChannelSummary } from "./tradeNotificationModel.ts";

type InboxRow =
  | { readonly rowKind: "trade-channel"; readonly key: string; readonly summary: TradeChannelSummary; readonly fallbackItem: MessageInboxItem }
  | { readonly rowKind: "item"; readonly key: string; readonly item: MessageInboxItem };

export function MessageCenterScreen({
  onBack,
  onOpen,
  onOpenTarget,
  onOpenTradeChannel,
}: {
  readonly onBack: () => void;
  readonly onOpen: (item: MessageInboxItem) => void;
  readonly onOpenTarget?: (target: MessageTarget, noticeId: string) => void;
  readonly onOpenTradeChannel?: () => void;
}) {
  const { center, repository, active, revision } = useMessageAccess();
  const [filter, setFilter] = useState<MessageFilter>(center.inboxMemory.filter);
  const loadedPages = useRef(center.inboxMemory.pages);
  const list = useRef<FlatList<InboxRow>>(null), restored = useRef(false);
  const read = useCallback(async () => {
    let result = await repository.inbox(filter);
    for (let index = 1; index < loadedPages.current && result.nextCursor; index++) {
      const page = await repository.inbox(filter, result.nextCursor), known = new Set(result.items.map(item => item.kind + item.id));
      result = { ...page, items: [...result.items, ...page.items.filter(item => !known.has(item.kind + item.id))] };
    }
    return result;
  }, [repository, filter]);
  const query = useMessageQuery(read, active, revision, 15000);
  const [retained, setRetained] = useState<{ readonly key: string; readonly value: NonNullable<typeof query.value> } | null>(null);
  const retainKey = center.binding ? `${center.binding}:${filter}` : null;
  if (retainKey && query.value && (retained?.key !== retainKey || retained.value !== query.value)) {
    setRetained({ key: retainKey, value: query.value });
  }
  const activeValue = active ? (query.value ?? (retainKey && retained?.key === retainKey ? retained.value : null)) : null;
  const hasData = activeValue !== null;
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const flight = useRef(false), readKey = useRef<string | null>(null);
  const [hasReadIntent, setHasReadIntent] = useState(false);
  const clearUnread = async () => {
    if (!active || flight.current) return;
    flight.current = true; setBusy(true); setError(null);
    const owner = query.lease.current;
    try {
      readKey.current ??= createSessionBoundIdempotencyKey(center.binding, "message-read");
      setHasReadIntent(true);
      await repository.readAll(readKey.current);
      if (!query.isCurrent() || owner !== query.lease.current) return;
      const listReady = await query.refresh(), summaryReady = await center.refresh();
      if (listReady && summaryReady) { readKey.current = null; setHasReadIntent(false); }
      else setError(copy.readStateFailure);
    } catch (cause) { if (query.isCurrent() && owner === query.lease.current) setError(messageFailure(cause)); }
    finally { flight.current = false; if (query.isCurrent()) setBusy(false); }
  };
  const loadMore = async () => {
    if (!active || flight.current || !query.value?.nextCursor) return;
    const cursor = query.value.nextCursor, owner = query.lease.current;
    flight.current = true; setBusy(true); setError(null);
    try {
      const page = await repository.inbox(filter, cursor);
      if (query.isCurrent() && owner === query.lease.current) { loadedPages.current++; center.rememberInbox({ filter, pages: loadedPages.current }); query.accept(previous => {
        const known = new Set(previous.items.map(item => `${item.kind}:${item.id}`));
        return { ...page, items: [...previous.items, ...page.items.filter(item => !known.has(`${item.kind}:${item.id}`))] };
      }); }
    } catch (cause) { if (query.isCurrent() && owner === query.lease.current) setError(messageFailure(cause)); }
    finally { flight.current = false; if (query.isCurrent()) setBusy(false); }
  };
  const summary = center.summary ?? activeValue?.summary;
  const rows = useMemo<readonly InboxRow[]>(() => {
    const rawItems = activeValue?.items ?? [];
    if (filter === "conversation" || filter === "interaction") {
      return rawItems.map(item => ({ rowKind: "item", key: `${item.kind}:${item.id}`, item }));
    }
    const { tradeChannel, tradeGroups, nonTradeItems } = partitionMessageInbox(rawItems);
    return [
      ...(tradeChannel && tradeGroups[0]
        ? [{ rowKind: "trade-channel" as const, key: "channel:trade", summary: tradeChannel, fallbackItem: tradeGroups[0].latest.item }]
        : []),
      ...nonTradeItems.map(item => ({ rowKind: "item" as const, key: `${item.kind}:${item.id}`, item })),
    ];
  }, [filter, activeValue?.items]);
  return <View style={messageStyles.screen}>
    <DetailHeader backLabel={copy.back} title={copy.title} onBack={onBack} right={<MessageButton label={busy ? copy.allReadBusy : copy.allRead} disabled={!active || busy || !summary?.total && !hasReadIntent} onPress={() => { void clearUnread(); }} />} />
    <View style={styles.filters} accessibilityRole="tablist">{(Object.keys(copy.filters) as MessageFilter[]).map(value => {
      const count = summary ? value === "all" ? summary.total : summary[value] : null;
      return <Pressable key={value} accessibilityRole="tab" accessibilityLabel={`${copy.filters[value]}${count ? `，${copy.unread(count)}` : ""}`} accessibilityState={{ selected: filter === value, disabled: busy }} disabled={busy} onPress={() => { if (filter !== value) { center.rememberInbox({ filter: value, pages: 1 }); center.rememberInboxOffset(0); loadedPages.current = 1; restored.current = false; setFilter(value); } }} style={styles.filter}>
        {value === "all" ? (
          <View style={styles.filterAnchorInline}>
            <Text style={[styles.filterText, filter === value && styles.selectedText]}>{copy.filters[value]}</Text>
            {count ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.filterCountPill}><Text style={styles.filterBadgeText}>{count > 99 ? "99+" : count}</Text></View> : null}
          </View>
        ) : (
          <View style={styles.filterAnchorDot}>
            <Text style={[styles.filterText, filter === value && styles.selectedText]}>{copy.filters[value]}</Text>
            {count ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.filterUnreadDot} /> : null}
          </View>
        )}
        {filter === value ? <View style={styles.underline} /> : null}
      </Pressable>;
    })}</View>
    <MessageFeedback loading={active && query.loading && !hasData} error={center.disabledReason ?? query.error} onRetry={active ? () => { void query.refresh(); void center.refresh(); } : undefined} />
    <MessageFeedback error={error} onRetry={() => { if (readKey.current) void clearUnread(); else void loadMore(); }} />
    <FlatList ref={list} data={rows} keyExtractor={row => row.key} refreshing={false} onRefresh={() => { void query.refresh(); void center.refresh(); }}
      onScroll={event => { if (restored.current) center.rememberInboxOffset(event.nativeEvent.contentOffset.y); }} scrollEventThrottle={100}
      onContentSizeChange={() => { if (activeValue && !restored.current) { list.current?.scrollToOffset({ offset: center.readInboxOffset(), animated: false }); restored.current = true; } }}
      ListEmptyComponent={active && !query.loading && !query.error ? <View style={styles.empty}><Text style={messageStyles.label}>{copy.empty}</Text>{copy.emptyBody ? <Text style={messageStyles.muted}>{copy.emptyBody}</Text> : null}</View> : null}
      ListFooterComponent={activeValue?.nextCursor ? <MessageButton label={copy.more} disabled={busy} onPress={() => { void loadMore(); }} /> : null}
      renderItem={({ item: row }) => {
        if (row.rowKind === "trade-channel") {
          return <Pressable testID="message-trade-channel-row" accessibilityRole="button" accessibilityLabel={`${row.summary.title}，${row.summary.unread ? copy.unread(row.summary.unread) : "已读"}`} onPress={() => { if (onOpenTradeChannel) onOpenTradeChannel(); else onOpen(row.fallbackItem); }} style={({ pressed }) => [styles.row, pressed && messageStyles.pressed]}>
            <MessageAvatar name={row.summary.title} icon="package" />
            <View style={messageStyles.grow}><View style={styles.rowHeading}><Text style={styles.rowTitle}>{row.summary.title}</Text><Text style={styles.role}>订单</Text></View><Text style={messageStyles.muted} numberOfLines={1}>{row.summary.preview}</Text></View>
            <View style={styles.aside}><Text style={styles.time}>{messageTime(row.summary.updatedAt).split(" ")[1]}</Text>{row.summary.unread ? <View style={styles.badge}><Text style={styles.badgeText}>{row.summary.unread > 99 ? "99+" : row.summary.unread}</Text></View> : null}</View>
          </Pressable>;
        }
        const item = row.item;
        const openItem = () => {
          if (item.kind === "notification" && item.target && onOpenTarget) {
            if (item.unread > 0 && active) {
              const key = createSessionBoundFingerprintIdempotencyKey(center.binding, "message-read", `notice:${item.id}`);
              void repository.readNotice(item.id, key).then(() => center.refresh()).catch(() => undefined);
            }
            onOpenTarget(item.target, item.id);
            return;
          }
          onOpen(item);
        };
        return <Pressable accessibilityRole="button" accessibilityLabel={`${item.title}，${item.unread ? copy.unread(item.unread) : "已读"}`} onPress={openItem} style={({ pressed }) => [styles.row, pressed && messageStyles.pressed]}>
          <MessageAvatar name={item.title} icon={item.kind === "conversation" ? undefined : item.category === "interaction" ? "messageSquare" : item.role === "订单" ? "package" : item.role === "创作" ? "wand" : "shield"} />
          <View style={messageStyles.grow}><View style={styles.rowHeading}><Text style={styles.rowTitle}>{item.title}</Text>{item.role ? <Text style={styles.role}>{item.role}</Text> : null}</View><Text style={messageStyles.muted} numberOfLines={1}>{item.preview}</Text></View>
          <View style={styles.aside}><Text style={styles.time}>{messageTime(item.updatedAt).split(" ")[1]}</Text>{item.unread ? <View style={styles.badge}><Text style={styles.badgeText}>{item.unread > 99 ? "99+" : item.unread}</Text></View> : null}</View>
        </Pressable>;
      }} />
  </View>;
}
const styles = StyleSheet.create({
  filters: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: spacing.sm },
  filter: { flex: 1, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", paddingVertical: spacing.sm, position: "relative" },
  filterAnchorInline: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 },
  filterAnchorDot: { position: "relative", alignSelf: "center", alignItems: "center", justifyContent: "center" },
  filterText: { ...typography.body, color: colors.muted }, selectedText: { fontWeight: "800", color: colors.ink },
  filterCountPill: { minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center" },
  filterUnreadDot: { position: "absolute", top: 0, right: -9, width: 7, height: 7, borderRadius: 3.5, backgroundColor: colors.rose },
  filterBadgeText: { fontSize: 10, lineHeight: 12, fontWeight: "800", color: colors.inverse },
  underline: { position: "absolute", bottom: 0, width: 20, height: 2.5, borderRadius: 2, backgroundColor: colors.ink },
  row: { minHeight: 78, flexDirection: "row", padding: spacing.md, gap: spacing.sm, alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  rowHeading: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, alignItems: "center", marginBottom: spacing.xxs }, rowTitle: { ...typography.body, fontWeight: "600", color: colors.ink, flexShrink: 1 },
  role: { ...typography.caption, fontSize: 10, lineHeight: 15, color: colors.muted, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingHorizontal: 3 },
  aside: { alignItems: "flex-end", gap: spacing.sm, alignSelf: "stretch" }, time: { ...typography.caption, fontSize: 10, color: colors.muted },
  badge: { minWidth: 17, minHeight: 17, borderRadius: 20, backgroundColor: colors.rose, paddingHorizontal: 5, alignItems: "center", justifyContent: "center" }, badgeText: { ...typography.caption, fontSize: 10, lineHeight: 15, color: colors.inverse },
  empty: { padding: spacing.xl, gap: spacing.sm, alignItems: "center" },
});
