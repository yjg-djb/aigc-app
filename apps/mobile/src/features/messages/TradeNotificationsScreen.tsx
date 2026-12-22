import { useCallback, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";

import { createSessionBoundFingerprintIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { messageCenterCopy as copy } from "../../shared/messages/messageCenterCopy.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { MessageButton, MessageFeedback, messageStyles, messageTime } from "./MessageComponents.tsx";
import { useMessageAccess } from "./MessageCenterProvider.tsx";
import { groupTradeNotifications, isTradeNotification, type TradeBadgeTone, type TradeOrderGroup } from "./tradeNotificationModel.ts";
import { messageFailure, useMessageQuery } from "./useMessageQuery.ts";

type Props = {
  readonly onBack: () => void;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onOpenAfterSales: (orderId: string, requestId?: string, initialChat?: boolean) => void;
  readonly onOpenNotice: (noticeId: string) => void;
};

const badgePalette: Readonly<Record<TradeBadgeTone, { readonly bg: string; readonly fg: string }>> = {
  action: { bg: "#FEF2F2", fg: colors.rose },
  info: { bg: colors.softFill, fg: colors.ink },
  success: { bg: "#ECFDF5", fg: "#047857" },
  muted: { bg: colors.raisedSurface, fg: colors.muted },
};

export function TradeNotificationsScreen({ onBack, onOpenOrder, onOpenAfterSales, onOpenNotice }: Props) {
  const { center, repository, active, revision } = useMessageAccess();
  const read = useCallback(async () => {
    let page = await repository.inbox("notification");
    if (page.nextCursor) {
      const second = await repository.inbox("notification", page.nextCursor);
      const known = new Set(page.items.map(item => `${item.kind}:${item.id}`));
      page = { ...second, items: [...page.items, ...second.items.filter(item => !known.has(`${item.kind}:${item.id}`))] };
    }
    return page;
  }, [repository]);
  const query = useMessageQuery(read, active, revision, 15000);
  const [retained, setRetained] = useState<{ readonly key: string; readonly value: NonNullable<typeof query.value> } | null>(null);
  const retainKey = center.binding;
  if (retainKey && query.value && (retained?.key !== retainKey || retained.value !== query.value)) {
    setRetained({ key: retainKey, value: query.value });
  }
  const activeValue = active ? (query.value ?? (retainKey && retained?.key === retainKey ? retained.value : null)) : null;
  const hasData = activeValue !== null;
  const [expanded, setExpanded] = useState<Readonly<Record<string, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flight = useRef(false);

  const items = activeValue?.items ?? [];
  const groups = useMemo(() => groupTradeNotifications(items), [items]);
  const unreadTradeIds = useMemo(
    () => items.filter(item => isTradeNotification(item) && item.unread > 0).map(item => item.id),
    [items],
  );

  const markNoticesRead = useCallback(async (ids: readonly string[]): Promise<{ readonly failedCount: number }> => {
    if (!active || !ids.length) return { failedCount: 0 };
    if (typeof center.markNoticesRead === "function") {
      const outcome = await center.markNoticesRead(ids);
      if (query.isCurrent()) {
        await Promise.allSettled([query.refresh()]);
      }
      return outcome;
    }
    const results = await Promise.allSettled(ids.map(id => (
      repository.readNotice(id, createSessionBoundFingerprintIdempotencyKey(center.binding, "message-read", `notice:${id}`))
    )));
    const failedCount = results.filter(entry => entry.status === "rejected").length;
    if (query.isCurrent()) {
      await Promise.allSettled([query.refresh(), center.refresh()]);
    }
    return { failedCount };
  }, [active, center, query, repository]);

  const handleClearUnread = async () => {
    if (!active || flight.current || !unreadTradeIds.length) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      const { failedCount } = await markNoticesRead(unreadTradeIds);
      if (failedCount > 0 && query.isCurrent()) {
        setError(copy.readStateFailure);
      }
    } catch (cause) {
      if (query.isCurrent()) setError(messageFailure(cause, copy.readStateFailure));
    } finally {
      flight.current = false;
      if (query.isCurrent()) setBusy(false);
    }
  };

  const handleLoadMore = async () => {
    if (!active || flight.current || !query.value?.nextCursor) return;
    const cursor = query.value.nextCursor;
    const owner = query.lease.current;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await repository.inbox("notification", cursor);
      if (query.isCurrent() && owner === query.lease.current) {
        query.accept(previous => {
          const known = new Set(previous.items.map(item => `${item.kind}:${item.id}`));
          return { ...next, items: [...previous.items, ...next.items.filter(item => !known.has(`${item.kind}:${item.id}`))] };
        });
      }
    } catch (cause) {
      if (query.isCurrent() && owner === query.lease.current) setError(messageFailure(cause));
    } finally {
      flight.current = false;
      if (query.isCurrent()) setBusy(false);
    }
  };

  const handleOpenGroup = async (group: TradeOrderGroup) => {
    if (!active || openingKey) return;
    setOpeningKey(group.key);
    setError(null);
    try {
      if (group.unreadIds.length) {
        void markNoticesRead(group.unreadIds);
      }
      const targetAfterSaleId = group.latestAfterSaleId;
      if (targetAfterSaleId) {
        if (group.orderId) {
          onOpenAfterSales(group.orderId, targetAfterSaleId, group.openChat);
          return;
        }
        try {
          const ctx = await repository.context({ kind: "after-sale", id: targetAfterSaleId }, group.latest.id);
          if (ctx.orderId) {
            onOpenAfterSales(ctx.orderId, targetAfterSaleId, group.openChat);
            return;
          }
        } catch {
          // Fall back to notice detail if the associated after-sale record is no longer resolvable.
        }
      }
      if (group.orderId) {
        onOpenOrder(group.orderId);
        return;
      }
      onOpenNotice(group.latest.id);
    } finally {
      if (query.isCurrent()) setOpeningKey(null);
    }
  };

  const handleRefresh = async () => {
    if (!active || refreshing) return;
    setRefreshing(true);
    try {
      await Promise.allSettled([query.refresh(), center.refresh()]);
    } finally {
      if (query.isCurrent()) setRefreshing(false);
    }
  };

  return (
    <View style={styles.screen}>
      <DetailHeader
        backLabel={copy.back}
        title="交易与订单通知"
        onBack={onBack}
        right={
          <MessageButton
            label={busy ? copy.allReadBusy : copy.allRead}
            disabled={!active || busy || unreadTradeIds.length === 0}
            onPress={() => { void handleClearUnread(); }}
          />
        }
      />
      <MessageFeedback
        loading={active && query.loading && !refreshing && !hasData}
        error={center.disabledReason ?? query.error}
        onRetry={active ? () => { void query.refresh(); void center.refresh(); } : undefined}
      />
      <MessageFeedback error={error} onRetry={() => { void query.refresh(); }} />
      <FlatList
        data={groups}
        keyExtractor={group => group.key}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void handleRefresh(); }} />}
        ListEmptyComponent={
          active && !query.loading && !query.error ? (
            <View style={styles.empty}>
              <OutlineIcon name="package" size={28} color={colors.muted} />
              <Text style={messageStyles.label}>暂无交易与订单通知</Text>
            </View>
          ) : null
        }
        ListFooterComponent={
          activeValue?.nextCursor ? (
            <MessageButton label={copy.more} disabled={busy} onPress={() => { void handleLoadMore(); }} />
          ) : null
        }
        renderItem={({ item: group }) => {
          const isOpen = Boolean(expanded[group.key]);
          const palette = badgePalette[group.latest.badgeTone];
          const opening = openingKey === group.key;
          return (
            <View style={styles.card} testID={`trade-group-${group.key}`}>
              <View style={styles.cardTop}>
                <View style={styles.cardHeaderLeft}>
                  <Text style={styles.orderLabel}>{group.headerLabel}</Text>
                  <View style={[styles.badgePill, { backgroundColor: palette.bg }]}>
                    <Text style={[styles.badgeText, { color: palette.fg }]}>{group.latest.badge}</Text>
                  </View>
                </View>
                <View style={styles.cardHeaderRight}>
                  <Text style={styles.timeText}>{messageTime(group.latest.updatedAt)}</Text>
                  {group.unreadCount > 0 ? (
                    <View style={styles.unreadPill}>
                      <Text style={styles.unreadText}>{group.unreadCount > 99 ? "99+" : group.unreadCount}</Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <Text style={styles.cardTitle}>{group.latest.title}</Text>
              <Text style={styles.cardPreview} numberOfLines={2}>{group.latest.preview}</Text>

              {isOpen && group.milestones.length > 1 ? (
                <View style={styles.timeline}>
                  {group.milestones.map((milestone, index) => (
                    <View key={milestone.id} style={styles.timelineRow}>
                      <View style={[styles.timelineDot, index === 0 && styles.timelineDotActive]} />
                      <View style={styles.timelineBody}>
                        <View style={styles.timelineHead}>
                          <Text style={styles.timelineTitle}>{milestone.title}</Text>
                          <Text style={styles.timeText}>{messageTime(milestone.updatedAt)}</Text>
                        </View>
                        <Text style={styles.timelineDesc}>{milestone.preview}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.cardFooter}>
                {group.milestones.length > 1 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setExpanded(current => ({ ...current, [group.key]: !current[group.key] }))}
                    style={styles.expandButton}
                  >
                    <Text style={styles.expandText}>
                      {isOpen ? "收起动态 ▴" : `展开 ${group.milestones.length} 条进展 ▾`}
                    </Text>
                  </Pressable>
                ) : <View />}
                <Pressable
                  accessibilityRole="button"
                  disabled={opening}
                  onPress={() => { void handleOpenGroup(group); }}
                  style={({ pressed }) => [styles.actionPill, opening && messageStyles.disabled, pressed && messageStyles.pressed]}
                >
                  <Text style={styles.actionPillText}>{opening ? "正在打开…" : group.actionLabel}</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.raisedSurface },
  listContent: { padding: spacing.md, gap: spacing.sm, flexGrow: 1 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    gap: spacing.xs,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  cardHeaderLeft: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 1 },
  cardHeaderRight: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  orderLabel: { ...typography.caption, color: colors.muted, fontWeight: "600" },
  badgePill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: radii.xs },
  badgeText: { fontSize: 11, lineHeight: 15, fontWeight: "700" },
  timeText: { ...typography.caption, fontSize: 11, color: colors.muted },
  unreadPill: {
    minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.rose,
    paddingHorizontal: 5, alignItems: "center", justifyContent: "center",
  },
  unreadText: { fontSize: 10, lineHeight: 14, fontWeight: "700", color: colors.inverse },
  cardTitle: { ...typography.body, fontWeight: "700", color: colors.ink, marginTop: 2 },
  cardPreview: { ...typography.small, color: colors.secondaryInk, lineHeight: 20 },
  timeline: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    gap: spacing.sm,
  },
  timelineRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  timelineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.line, marginTop: 6 },
  timelineDotActive: { backgroundColor: colors.ink },
  timelineBody: { flex: 1, gap: 2 },
  timelineHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  timelineTitle: { ...typography.small, fontWeight: "600", color: colors.ink },
  timelineDesc: { ...typography.caption, color: colors.muted, lineHeight: 18 },
  cardFooter: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  expandButton: { minHeight: touchTargets.minimum, justifyContent: "center", paddingRight: spacing.sm },
  expandText: { ...typography.caption, color: colors.muted, fontWeight: "600" },
  actionPill: {
    minHeight: 34,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  actionPillText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  empty: { flex: 1, paddingVertical: spacing.xl * 2, paddingHorizontal: spacing.lg, alignItems: "center", gap: spacing.sm },
  emptyBody: { textAlign: "center", lineHeight: 20 },
});
