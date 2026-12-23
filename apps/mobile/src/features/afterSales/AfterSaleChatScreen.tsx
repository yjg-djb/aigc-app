import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import type { AfterSaleEvidence, AfterSaleMessage, AfterSaleRequest, AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import { pickAlbumFile, readAlbumImageBytes } from "../../platform/media/materials/albumPicker.ts";
import type { createMobileAfterSaleApplication } from "../../shared/afterSales/afterSalesRepository.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { afterSalesLifecycle as copy } from "../../shared/messages/afterSales.ts";
import { consumerPages } from "../../shared/messages/consumerPages.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { useAndroidKeyboardGap, useKeyboardLift } from "../../shared/layout/useKeyboardHeight.ts";
import { KeyboardSyncView } from "../../shared/layout/KeyboardSyncView.tsx";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

type Controller = ReturnType<typeof createMobileAfterSaleApplication>;

const CLOSED_CHAT_STATUSES: readonly AfterSaleRequest["status"][] = [
  "refund_processing",
  "refund_confirmed",
  "resolved",
  "rejected",
  "withdrawn",
];

const typeLabels: Readonly<Record<AfterSaleType, string>> = {
  cancel_refund: "取消退款",
  refund_only: consumerPages.afterSales.refund,
  return_refund: consumerPages.afterSales.returnRefund,
  exchange: consumerPages.afterSales.exchange,
  reship: consumerPages.afterSales.replace,
};

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function AfterSaleChatScreen({
  item,
  order,
  currency,
  controller,
  onBack,
  onViewProgress,
}: {
  readonly item: AfterSaleRequest;
  readonly order: CommerceOrder | null;
  readonly currency: string | null;
  readonly controller: Controller;
  readonly onBack: () => void;
  readonly onViewProgress: () => void;
}) {
  const [messages, setMessages] = useState<readonly AfterSaleMessage[]>([]);
  const [evidence, setEvidence] = useState<readonly AfterSaleEvidence[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const alive = useRef(true);
  const versionRef = useRef(0);
  const scrollRef = useRef<ScrollView | null>(null);
  const { ref: keyboardGapRef, onLayout: onKeyboardGapLayout, gap: keyboardGap } = useAndroidKeyboardGap();
  const useIosNativeLift = Platform.OS === "ios" && !CLOSED_CHAT_STATUSES.includes(item.status);
  const { lift: iosKeyboardLift, inset: iosKeyboardInset, rootRef: iosLiftRootRef, onRootLayout: onIosLiftRootLayout, nativeSyncId: iosKeyboardSyncId } = useKeyboardLift(0, useIosNativeLift, 0);
  useEffect(() => {
    if (useIosNativeLift && iosKeyboardInset > 0) {
      scrollRef.current?.scrollToEnd({ animated: true });
    }
  }, [iosKeyboardInset, useIosNativeLift]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      versionRef.current++;
    };
  }, []);

  const load = useCallback(async (older = false) => {
    const version = ++versionRef.current;
    setReading(true);
    setReadError(null);
    try {
      const [page, proofList] = await Promise.all([
        controller.messages(item.id, older ? cursor : null),
        !older && typeof controller.evidence === "function"
          ? controller.evidence(item.id).catch(() => [] as readonly AfterSaleEvidence[])
          : Promise.resolve(null),
      ]);
      if (!alive.current || version !== versionRef.current) return;
      if (older && page.next_cursor && page.next_cursor === cursor) throw new Error(copy.messageFailure);
      setMessages(current => older
        ? [...current, ...page.items.filter(entry => !current.some(prev => prev.id === entry.id))]
        : page.items);
      setCursor(page.next_cursor);
      if (proofList !== null) setEvidence(proofList);
    } catch (error) {
      if (alive.current && version === versionRef.current) {
        setReadError(error instanceof Error ? error.message : copy.messageFailure);
      }
    } finally {
      if (alive.current && version === versionRef.current) setReading(false);
    }
  }, [controller, cursor, item.id]);

  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load on open / case switch.
  }, [controller, item.id]);

  const isClosed = CLOSED_CHAT_STATUSES.includes(item.status);
  const moneyText = formatMoney(item.approved_amount ?? item.requested_amount, currency ?? order?.currency ?? "CNY");
  const typeLabel = typeLabels[item.request_type] ?? consumerPages.afterSales.title;
  const firstItem = order?.items[0] ?? null;
  const productTitle = firstItem
    ? `${firstItem.productName}${order && order.items.length > 1 ? ` 等 ${order.items.length} 件` : ""}`
    : (item.store_name ? `${item.store_name} 订单商品` : `售后单 ${item.request_no}`);
  const itemMeta = firstItem
    ? `${firstItem.variantName ? `${firstItem.variantName} · ` : ""}共 ${firstItem.quantity} 件`
    : (order ? `订单 ${order.number.slice(-8)}` : "");

  // Display oldest -> newest for natural chat reading.
  const orderedMessages = [...messages].reverse();

  async function send() {
    const trimmed = draft.trim();
    if (isClosed || sending || trimmed.length < 1) return;
    setSending(true);
    setFeedback(null);
    try {
      const sent = await controller.sendMessage(item.id, trimmed);
      if (!alive.current) return;
      versionRef.current++;
      setMessages(current => [sent, ...current.filter(entry => entry.id !== sent.id)]);
      setDraft("");
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (error) {
      if (alive.current) setFeedback(error instanceof Error ? error.message : copy.actionFailure);
    } finally {
      if (alive.current) setSending(false);
    }
  }

  async function uploadPhoto() {
    if (isClosed || uploading || sending) return;
    setUploading(true);
    setFeedback(null);
    try {
      const file = await pickAlbumFile(true);
      if (!file) return;
      const bytes = await readAlbumImageBytes(file);
      const uploaded = await controller.uploadEvidence(
        item.id,
        bytes,
        file.contentType as "image/jpeg" | "image/png" | "image/webp",
        file.name,
      );
      bytes.fill(0);
      if (!alive.current) return;
      setEvidence(current => [...current.filter(entry => entry.id !== uploaded.id), uploaded]);
      setFeedback(`已上传图片凭证：${uploaded.file_name}`);
    } catch (error) {
      if (alive.current) setFeedback(error instanceof Error ? error.message : copy.evidenceUploadFailed);
    } finally {
      if (alive.current) setUploading(false);
    }
  }

  const headerTitle = item.store_name ? `售后沟通 · ${item.store_name}` : "售后沟通";

  return (
    <View
      ref={Platform.OS === "ios" ? iosLiftRootRef : keyboardGapRef}
      collapsable={false}
      onLayout={Platform.OS === "ios" ? onIosLiftRootLayout : onKeyboardGapLayout}
      style={[styles.screen, keyboardGap > 0 && { paddingBottom: keyboardGap }]}
    >
      <DetailHeader backLabel="返回" title={headerTitle} onBack={onBack} />

      <View testID="after-sale-chat-summary" style={styles.contextCard}>
        <View style={styles.contextTop}>
          <View style={styles.badgeRow}>
            <View style={styles.typePill}><Text style={styles.typePillText}>{typeLabel}</Text></View>
            <View style={[styles.statusPill, (item.status === "refund_confirmed" || item.status === "resolved") && styles.statusPillSuccess]}>
              <Text style={[styles.statusPillText, (item.status === "refund_confirmed" || item.status === "resolved") && styles.statusPillTextSuccess]}>
                {copy.status[item.status]}
              </Text>
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={onViewProgress} hitSlop={touchTargets.compactHeaderHitSlop} style={({ pressed }) => pressed && styles.pressed}>
            <Text style={styles.progressLink}>查看进度 ›</Text>
          </Pressable>
        </View>

        <View style={styles.contextBody}>
          {firstItem?.productImage
            ? <RemoteImage uri={firstItem.productImage} label={productTitle} usage="thumbnail" resizeMode="contain" style={styles.thumb} />
            : <View style={styles.thumbPlaceholder}><OutlineIcon name="package" size={22} color={colors.muted} /></View>}
          <View style={styles.contextInfo}>
            <Text numberOfLines={2} style={styles.productTitle}>{productTitle}</Text>
            {itemMeta ? <Text numberOfLines={1} style={styles.metaText}>{itemMeta}</Text> : null}
            <Text numberOfLines={1} style={styles.reasonText}>原因：{item.reason}</Text>
          </View>
          <View style={styles.amountCol}>
            <Text style={styles.amountCaption}>{item.approved_amount !== null ? "核准金额" : "申请金额"}</Text>
            <Text style={styles.amountValue}>{moneyText}</Text>
          </View>
        </View>

        <View style={styles.contextFoot}>
          <Text selectable style={styles.requestNo}>售后单号 {item.request_no}</Text>
          <Text style={styles.isolatedHint}>独立售后协商记录</Text>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.chatContent, iosKeyboardInset > 0 && { paddingBottom: spacing.lg + iosKeyboardInset }]}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={reading} onRefresh={() => void load(false)} accessibilityLabel="刷新售后沟通" />}
        showsVerticalScrollIndicator={false}
      >
        {cursor ? (
          <Pressable accessibilityRole="button" disabled={reading} onPress={() => void load(true)} style={styles.loadEarlier}>
            <Text style={styles.loadEarlierText}>{reading ? "正在加载…" : "加载更早沟通记录"}</Text>
          </Pressable>
        ) : null}

        {evidence.length > 0 ? (
          <View style={styles.evidenceBox}>
            <Text style={styles.evidenceHeading}>已提交图片凭证（{evidence.length}）</Text>
            <View style={styles.evidenceTags}>
              {evidence.map(entry => (
                <View key={entry.id} style={styles.evidenceChip}>
                  <OutlineIcon name="image" size={14} color={colors.muted} />
                  <Text numberOfLines={1} style={styles.evidenceChipText}>{entry.file_name}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {readError ? <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorText}>{readError}</Text></View> : null}

        {!reading && !readError && orderedMessages.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              {isClosed ? "该售后已办结，无协商记录" : "暂无沟通记录，可直接在下方留言或补充图片凭证"}
            </Text>
          </View>
        ) : null}

        {orderedMessages.map(msg => {
          const mine = msg.sender_role === "consumer";
          return (
            <View key={msg.id} style={[styles.bubbleWrap, mine ? styles.bubbleWrapMine : styles.bubbleWrapPeer]}>
              <Text style={[styles.bubbleMeta, mine && styles.bubbleMetaMine]}>
                {copy.roles[msg.sender_role]} · {formatTime(msg.created_at)}
              </Text>
              <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubblePeer]}>
                <Text selectable style={[styles.bubbleText, mine && styles.bubbleTextMine]}>{msg.body}</Text>
              </View>
            </View>
          );
        })}

        {feedback ? (
          <View accessibilityRole="alert" style={styles.feedbackBox}>
            <Text style={styles.feedbackText}>{feedback}</Text>
          </View>
        ) : null}
      </ScrollView>

      {isClosed ? (
        <View testID="after-sale-chat-closed" style={styles.closedBar}>
          <Text style={styles.closedText}>该售后已进入退款处理或已结束，沟通窗口已关闭</Text>
        </View>
      ) : useIosNativeLift ? (
        <KeyboardSyncView nativeSyncId={iosKeyboardSyncId} lift={iosKeyboardLift} style={styles.composerBar}>
          <View pointerEvents="none" style={styles.composerBackdrop} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="上传图片凭证"
            disabled={uploading || sending}
            onPress={() => void uploadPhoto()}
            style={({ pressed }) => [styles.uploadButton, (uploading || sending) && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.uploadPlus}>{uploading ? "…" : "+"}</Text>
          </Pressable>
          <TextInput
            accessibilityLabel="售后沟通输入框"
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={() => { if (!sending && draft.trim().length >= 1) void send(); }}
            editable={!sending}
            maxLength={1000}
            placeholder="给商家留言或补充说明…"
            placeholderTextColor={colors.muted}
            returnKeyType="send"
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="发送消息"
            accessibilityState={{ disabled: sending || draft.trim().length < 1 }}
            disabled={sending || draft.trim().length < 1}
            onPress={() => void send()}
            style={({ pressed }) => [styles.sendButton, (sending || draft.trim().length < 1) && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.sendText}>{sending ? "发送中" : "发送"}</Text>
          </Pressable>
        </KeyboardSyncView>
      ) : (
        <View style={styles.composerBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="上传图片凭证"
            disabled={uploading || sending}
            onPress={() => void uploadPhoto()}
            style={({ pressed }) => [styles.uploadButton, (uploading || sending) && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.uploadPlus}>{uploading ? "…" : "+"}</Text>
          </Pressable>
          <TextInput
            accessibilityLabel="售后沟通输入框"
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={() => { if (!sending && draft.trim().length >= 1) void send(); }}
            editable={!sending}
            maxLength={1000}
            placeholder="给商家留言或补充说明…"
            placeholderTextColor={colors.muted}
            returnKeyType="send"
            style={styles.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="发送消息"
            accessibilityState={{ disabled: sending || draft.trim().length < 1 }}
            disabled={sending || draft.trim().length < 1}
            onPress={() => void send()}
            style={({ pressed }) => [styles.sendButton, (sending || draft.trim().length < 1) && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.sendText}>{sending ? "发送中" : "发送"}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas, overflow: "hidden" },
  contextCard: { margin: spacing.md, marginBottom: spacing.xs, padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: spacing.sm, ...shadows.card },
  contextTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap", flex: 1 },
  typePill: { borderRadius: radii.xs, backgroundColor: colors.ink, paddingHorizontal: spacing.xs, paddingVertical: 3 },
  typePillText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  statusPill: { borderRadius: radii.xs, backgroundColor: colors.softFill, paddingHorizontal: spacing.xs, paddingVertical: 3 },
  statusPillSuccess: { backgroundColor: "#E8F7F0" },
  statusPillText: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  statusPillTextSuccess: { color: colors.teal },
  progressLink: { ...typography.small, color: colors.info, fontWeight: "700" },
  contextBody: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  thumb: { width: 64, height: 64, borderRadius: radii.sm, backgroundColor: colors.softFill },
  thumbPlaceholder: { width: 64, height: 64, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  contextInfo: { flex: 1, minWidth: 0, gap: 3 },
  productTitle: { ...typography.body, color: colors.ink, fontWeight: "800" },
  metaText: { ...typography.caption, color: colors.muted },
  reasonText: { ...typography.caption, color: colors.secondaryInk },
  amountCol: { alignItems: "flex-end", flexShrink: 0, gap: 2 },
  amountCaption: { ...typography.caption, color: colors.muted },
  amountValue: { fontSize: 18, lineHeight: 24, fontWeight: "900", color: colors.ink },
  contextFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  requestNo: { ...typography.caption, color: colors.muted },
  isolatedHint: { ...typography.caption, color: colors.quiet },

  chatContent: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.lg, gap: spacing.sm, flexGrow: 1 },
  loadEarlier: { alignSelf: "center", paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.xs, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  loadEarlierText: { ...typography.caption, color: colors.secondaryInk, fontWeight: "600" },
  evidenceBox: { padding: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: spacing.xs },
  evidenceHeading: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  evidenceTags: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  evidenceChip: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: radii.xs, backgroundColor: colors.softFill, paddingHorizontal: spacing.xs, paddingVertical: 4, maxWidth: "100%" },
  evidenceChipText: { ...typography.caption, color: colors.secondaryInk, flexShrink: 1 },
  emptyBox: { flex: 1, minHeight: 160, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg },
  emptyText: { ...typography.small, color: colors.muted, textAlign: "center" },
  errorBox: { borderRadius: radii.sm, backgroundColor: colors.roseSoft, padding: spacing.sm },
  errorText: { ...typography.small, color: colors.rose },
  feedbackBox: { borderRadius: radii.sm, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: spacing.sm },
  feedbackText: { ...typography.small, color: colors.ink },

  bubbleWrap: { maxWidth: "84%", gap: 3 },
  bubbleWrapMine: { alignSelf: "flex-end", alignItems: "flex-end" },
  bubbleWrapPeer: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubbleMeta: { ...typography.caption, color: colors.muted },
  bubbleMetaMine: { textAlign: "right" },
  bubble: { borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  bubbleMine: { backgroundColor: colors.ink, borderTopRightRadius: 4 },
  bubblePeer: { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderTopLeftRadius: 4 },
  bubbleText: { ...typography.body, color: colors.ink },
  bubbleTextMine: { color: colors.inverse },

  composerBar: { zIndex: 10, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  composerBackdrop: { position: "absolute", top: "100%", left: 0, right: 0, height: 600, backgroundColor: colors.surface },
  uploadButton: { width: touchTargets.minimum, height: touchTargets.minimum, borderRadius: touchTargets.minimum / 2, backgroundColor: colors.softFill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  uploadPlus: { fontSize: 22, lineHeight: 24, fontWeight: "700", color: colors.ink },
  input: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.softFill, paddingHorizontal: spacing.md, ...typography.body, color: colors.ink },
  sendButton: { minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  sendText: { ...typography.label, color: colors.inverse },
  closedBar: { paddingHorizontal: spacing.md, paddingVertical: spacing.md, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, alignItems: "center" },
  closedText: { ...typography.caption, color: colors.muted },
  disabled: { opacity: 0.42 },
  pressed: { opacity: 0.65 },
});
