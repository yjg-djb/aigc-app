import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import type { AfterSaleActionInput, AfterSaleEvidence, AfterSaleMessage, AfterSaleRequest, AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import type { createMobileAfterSaleApplication } from "../../shared/afterSales/afterSalesRepository.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { afterSalesLifecycle as copy } from "../../shared/messages/afterSales.ts";
import { consumerPages } from "../../shared/messages/consumerPages.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";

type Controller = ReturnType<typeof createMobileAfterSaleApplication>;
type Props = {
  readonly initiallyExpanded?: boolean;
  readonly standalone?: boolean;
  readonly item: AfterSaleRequest;
  readonly currency: string | null;
  readonly controller: Controller;
  readonly onUpdated: (item: AfterSaleRequest) => void;
  readonly onRefresh: () => Promise<void>;
  readonly onOpenDetail?: (item: AfterSaleRequest) => void;
  readonly onOpenChat?: (item: AfterSaleRequest) => void;
};

const withdrawalStatuses: readonly AfterSaleRequest["status"][] = ["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform"];
const terminalStatuses: readonly AfterSaleRequest["status"][] = ["refund_confirmed", "resolved", "rejected", "withdrawn"];
const chatClosedStatuses: readonly AfterSaleRequest["status"][] = ["refund_processing", "refund_confirmed", "resolved", "rejected", "withdrawn"];

const typeLabels: Readonly<Record<AfterSaleType, string>> = {
  cancel_refund: "取消退款",
  refund_only: consumerPages.afterSales.refund,
  return_refund: consumerPages.afterSales.returnRefund,
  exchange: consumerPages.afterSales.exchange,
  reship: consumerPages.afterSales.replace,
};

function statusLabel(item: AfterSaleRequest): string {
  if (item.request_type === "reship") {
    if (item.status === "replacement_pending") return "等待补发";
    if (item.status === "replacement_shipped") return "补发已发出";
  }
  return copy.status[item.status];
}

function formatReturnAddress(addr?: Readonly<Record<string, unknown>> | null): { readonly contact: string; readonly fullAddress: string } | null {
  if (!addr || typeof addr !== "object") return null;
  const recipient = String(addr.recipient ?? addr.name ?? "").trim();
  const phone = String(addr.phone ?? "").trim();
  const region = [addr.province, addr.city, addr.district].map(v => String(v ?? "").trim()).filter(Boolean).join("");
  const detail = String(addr.detail ?? addr.address ?? "").trim();
  const fullAddress = `${region}${detail}`.trim();
  const contact = [recipient, phone].filter(Boolean).join(" · ");
  if (!contact && !fullAddress) return null;
  return { contact, fullAddress };
}

function date(value: string) {
  return new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function deadline(item: AfterSaleRequest) {
  if (item.status === "refund_confirmed" && item.refund_confirmed_at) return `${copy.refundConfirmed} · ${date(item.refund_confirmed_at)}`;
  if (item.resolved_at) return `${copy.completed} · ${date(item.resolved_at)}`;
  if (item.status === "awaiting_consumer_return" && item.return_due_at) return `${copy.returnDue} · ${date(item.return_due_at)}`;
  if (["refund_processing", "refund_failed"].includes(item.status) && item.refund_due_at) return `${copy.refundDue} · ${date(item.refund_due_at)}`;
  if (["pending_merchant", "awaiting_consumer", "pending_platform"].includes(item.status) && item.response_due_at) return `${copy.responseDue} · ${date(item.response_due_at)}`;
  return null;
}

function progressMeta(item: AfterSaleRequest): { readonly steps: readonly [string, string, string]; readonly current: 1 | 2 | 3; readonly tone: "dark" | "success" | "warn" } {
  const isReturn = item.request_type === "return_refund";
  const isExchange = item.request_type === "exchange" || item.request_type === "reship";
  const steps: readonly [string, string, string] = isReturn
    ? ["提交申请", "寄回验货", "退款完成"]
    : isExchange
      ? ["提交申请", "商家处理", "确认完成"]
      : ["提交申请", "商家处理", "退款完成"];
  if (item.status === "refund_confirmed" || item.status === "resolved") return { steps, current: 3, tone: "success" };
  if (item.status === "merchant_rejected" || item.status === "rejected" || item.status === "refund_failed") return { steps, current: 2, tone: "warn" };
  if (item.status === "withdrawn") return { steps: ["提交申请", "已撤回", "已关闭"], current: 3, tone: "dark" };
  if (item.status === "pending_merchant" || item.status === "awaiting_consumer") return { steps, current: 1, tone: "dark" };
  return { steps, current: 2, tone: "dark" };
}

export function AfterSaleRequestCard({
  item,
  currency,
  controller,
  onUpdated,
  onRefresh,
  onOpenDetail,
  onOpenChat,
  initiallyExpanded = false,
  standalone = false,
}: Props) {
  const [expanded, setExpanded] = useState(initiallyExpanded || standalone);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [actionNote, setActionNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [messages, setMessages] = useState<readonly AfterSaleMessage[]>([]);
  const [evidence, setEvidence] = useState<readonly AfterSaleEvidence[]>([]);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const alive = useRef(true);
  const flight = useRef(false);
  const readVersion = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; readVersion.current++; };
  }, []);

  async function loadSummary() {
    const version = ++readVersion.current;
    setReading(true);
    setReadError(null);
    try {
      const [page, proofList] = await Promise.all([
        controller.messages(item.id, null),
        typeof controller.evidence === "function"
          ? controller.evidence(item.id).catch(() => [] as readonly AfterSaleEvidence[])
          : Promise.resolve([] as readonly AfterSaleEvidence[]),
      ]);
      if (!alive.current || version !== readVersion.current) return;
      setMessages(page.items);
      setEvidence(proofList);
    } catch (error) {
      if (alive.current && version === readVersion.current) setReadError(error instanceof Error ? error.message : copy.messageFailure);
    } finally {
      if (alive.current && version === readVersion.current) setReading(false);
    }
  }

  useEffect(() => {
    if (initiallyExpanded || standalone) void loadSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load when entering detail view.
  }, [controller, item.id, item.updated_at, initiallyExpanded, standalone]);

  async function runAction(input: AfterSaleActionInput) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const value = await controller.act(item.id, input);
      if (!alive.current) return;
      onUpdated(value);
      setFeedback(copy.actionSuccess);
      setConfirmWithdraw(false);
      setActionNote("");
    } catch (error) {
      if (!alive.current) return;
      setFeedback(error instanceof Error ? error.message : copy.actionFailure);
      await onRefresh();
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const due = deadline(item);
  const money = (value: number) => formatMoney(value, currency ?? "CNY");
  const progress = progressMeta(item);
  const isTerminal = terminalStatuses.includes(item.status);
  const isChatClosed = chatClosedStatuses.includes(item.status);
  const canWithdraw = withdrawalStatuses.includes(item.status);
  const typeLabel = typeLabels[item.request_type] ?? consumerPages.afterSales.title;
  const currentStatusLabel = statusLabel(item);
  const returnAddressInfo = formatReturnAddress(item.return_address);
  const confirmResolutionLabel = item.request_type === "reship" ? copy.confirmReshipResolution : copy.confirmResolution;
  const primaryAmount = item.approved_amount ?? item.requested_amount;
  const previewMessages = messages.slice(0, 2);

  if (!expanded && !standalone) {
    return (
      <View style={styles.summaryCard}>
        <View style={styles.summaryTop}>
          <Text selectable style={styles.summaryNo}>{item.request_no}</Text>
          <Text style={[styles.summaryStatus, progress.tone === "success" && styles.statusSuccess, progress.tone === "warn" && styles.statusWarn]}>{currentStatusLabel}</Text>
        </View>
        <View style={styles.summaryMetaRow}>
          <Text style={styles.caption}>{typeLabel} · {copy.requestedAmount} {money(item.requested_amount)}</Text>
          {item.approved_amount !== null ? <Text style={styles.approvedMini}>{copy.approvedAmount} {money(item.approved_amount)}</Text> : null}
        </View>
        {due ? <Text style={styles.caption}>{due}</Text> : null}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (onOpenDetail) onOpenDetail(item);
            else { setExpanded(true); void loadSummary(); }
          }}
          style={({ pressed }) => [styles.summaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.summaryButtonText}>{isTerminal ? "查看详情" : copy.history}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.detailRoot}>
      <View style={[styles.hero, progress.tone === "success" && styles.heroSuccess, progress.tone === "warn" && styles.heroWarn]}>
        <View style={styles.heroTop}>
          <Text accessibilityRole="header" style={styles.heroTitle}>{currentStatusLabel}</Text>
          <View style={styles.heroBadge}><Text style={styles.heroBadgeText}>{typeLabel}</Text></View>
        </View>
        {due ? <Text style={styles.heroSub}>{due}</Text> : null}
        <View style={styles.stepper}>
          {progress.steps.map((label, index) => {
            const active = index + 1 <= progress.current;
            return (
              <View key={label} style={styles.step}>
                <View style={[styles.stepDot, active && styles.stepDotActive]} />
                <Text style={[styles.stepLabel, active && styles.stepLabelActive]}>{label}</Text>
              </View>
            );
          })}
        </View>
      </View>

      <View style={styles.sectionCard}>
        <View style={styles.amountHeader}>
          <View style={styles.amountPrimary}>
            <Text style={styles.caption}>{item.approved_amount !== null ? "退款金额" : copy.requestedAmount}</Text>
            <Text style={styles.heroAmount}>{money(primaryAmount)}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: detailsOpen }}
            onPress={() => setDetailsOpen(current => !current)}
            style={({ pressed }) => [styles.detailToggle, pressed && styles.pressed]}
          >
            <Text style={styles.detailToggleText}>{detailsOpen ? "收起明细 ▴" : "售后明细 ▾"}</Text>
          </Pressable>
        </View>

        {detailsOpen ? (
          <View style={styles.metaGroup}>
            <View style={styles.metaRow}><Text style={styles.metaKey}>售后单号</Text><Text selectable style={styles.metaValue}>{item.request_no}</Text></View>
            <View style={styles.metaRow}><Text style={styles.metaKey}>{copy.requestedAmount}</Text><Text style={styles.metaValue}>{money(item.requested_amount)}</Text></View>
            {item.approved_amount !== null ? <View style={styles.metaRow}><Text style={styles.metaKey}>{copy.approvedAmount}</Text><Text style={[styles.metaValue, styles.statusSuccess]}>{money(item.approved_amount)}</Text></View> : null}
            <View style={styles.metaRow}><Text style={styles.metaKey}>{copy.requestedReason}</Text><Text style={[styles.metaValue, styles.metaReason]}>{item.reason}</Text></View>
            {item.return_tracking_carrier || item.return_tracking_no ? (
              <View style={styles.metaRow}>
                <Text style={styles.metaKey}>退回物流</Text>
                <Text selectable style={[styles.metaValue, styles.metaReason]}>{[item.return_tracking_carrier, item.return_tracking_no].filter(Boolean).join(" · ")}</Text>
              </View>
            ) : null}
            {item.replacement_tracking_carrier || item.replacement_tracking_no ? (
              <View style={styles.metaRow}>
                <Text style={styles.metaKey}>{item.request_type === "reship" ? "补发物流" : "换货物流"}</Text>
                <Text selectable style={[styles.metaValue, styles.metaReason]}>{[item.replacement_tracking_carrier, item.replacement_tracking_no].filter(Boolean).join(" · ")}</Text>
              </View>
            ) : null}
            {item.inspection_note ? <View style={styles.metaRow}><Text style={styles.metaKey}>验货说明</Text><Text style={[styles.metaValue, styles.metaReason]}>{item.inspection_note}</Text></View> : null}
            {item.merchant_response ? <View style={[styles.metaRow, !item.platform_decision && styles.metaRowLast]}><Text style={styles.metaKey}>商家回复</Text><Text style={[styles.metaValue, styles.metaReason]}>{item.merchant_response}</Text></View> : null}
            {item.platform_decision ? <View style={[styles.metaRow, styles.metaRowLast]}><Text style={styles.metaKey}>平台说明</Text><Text style={[styles.metaValue, styles.metaReason]}>{item.platform_decision}</Text></View> : null}
          </View>
        ) : null}
      </View>

      {item.status === "awaiting_consumer_return" ? (
        <View style={styles.actionCard}>
          <Text style={styles.sectionTitle}>填写退货物流信息</Text>
          {returnAddressInfo ? (
            <View style={styles.addressBox}>
              <Text style={styles.addressHeading}>商家退货收件地址（长按可复制）</Text>
              {returnAddressInfo.contact ? <Text selectable style={styles.addressContact}>{returnAddressInfo.contact}</Text> : null}
              {returnAddressInfo.fullAddress ? <Text selectable style={styles.addressDetail}>{returnAddressInfo.fullAddress}</Text> : null}
            </View>
          ) : null}
          <Text style={styles.caption}>{returnAddressInfo ? copy.returnReminder : copy.returnReminderFallback}</Text>
          <TextInput accessibilityLabel={copy.carrier} placeholder={copy.carrier} placeholderTextColor={colors.muted} value={carrier} onChangeText={setCarrier} editable={!busy} maxLength={80} style={styles.field} />
          <TextInput accessibilityLabel={copy.tracking} placeholder={copy.tracking} placeholderTextColor={colors.muted} value={trackingNo} onChangeText={setTrackingNo} editable={!busy} maxLength={100} style={styles.field} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !carrier.trim() || trackingNo.trim().length < 5 }} disabled={busy || !carrier.trim() || trackingNo.trim().length < 5} onPress={() => void runAction({ action: "submit_return", note: copy.submitReturn, logistics: { carrier, trackingNo } })} style={[styles.primaryButton, (busy || !carrier.trim() || trackingNo.trim().length < 5) && styles.disabled]}>
            <Text style={styles.primaryButtonText}>{copy.submitReturn}</Text>
          </Pressable>
        </View>
      ) : null}

      {item.status === "merchant_rejected" ? (
        <View style={styles.actionCard}>
          <Text style={styles.sectionTitle}>{copy.escalate}</Text>
          <TextInput accessibilityLabel={copy.escalate} placeholder={copy.notePlaceholder} placeholderTextColor={colors.muted} value={actionNote} onChangeText={setActionNote} editable={!busy} multiline maxLength={1000} style={styles.multilineField} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || actionNote.trim().length < 4 }} disabled={busy || actionNote.trim().length < 4} onPress={() => void runAction({ action: "escalate", note: actionNote })} style={[styles.primaryButton, (busy || actionNote.trim().length < 4) && styles.disabled]}>
            <Text style={styles.primaryButtonText}>{copy.escalate}</Text>
          </Pressable>
        </View>
      ) : null}

      {item.status === "awaiting_consumer" ? (
        <View style={styles.actionCard}>
          <Text style={styles.sectionTitle}>{copy.supplement}</Text>
          <TextInput accessibilityLabel={copy.supplement} placeholder={copy.notePlaceholder} placeholderTextColor={colors.muted} value={actionNote} onChangeText={setActionNote} editable={!busy} multiline maxLength={1000} style={styles.multilineField} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || actionNote.trim().length < 4 }} disabled={busy || actionNote.trim().length < 4} onPress={() => void runAction({ action: "supplement", note: actionNote })} style={[styles.primaryButton, (busy || actionNote.trim().length < 4) && styles.disabled]}>
            <Text style={styles.primaryButtonText}>{copy.supplement}</Text>
          </Pressable>
        </View>
      ) : null}

      {item.status === "replacement_shipped" ? (
        <View style={styles.actionCard}>
          <Text style={styles.sectionTitle}>{confirmResolutionLabel}</Text>
          {item.replacement_tracking_carrier || item.replacement_tracking_no ? (
            <View style={styles.addressBox}>
              <Text style={styles.addressHeading}>{item.request_type === "reship" ? "补发物流信息（长按单号可复制）" : "换货物流信息（长按单号可复制）"}</Text>
              <Text selectable style={styles.addressContact}>{[item.replacement_tracking_carrier, item.replacement_tracking_no].filter(Boolean).join(" · ")}</Text>
            </View>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void runAction({ action: "confirm_resolution", note: confirmResolutionLabel })} style={[styles.primaryButton, busy && styles.disabled]}>
            <Text style={styles.primaryButtonText}>{confirmResolutionLabel}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>售后沟通记录</Text>
          {isTerminal ? <Text style={styles.closedBadge}>已办结</Text> : <Text style={styles.activeBadge}>{messages.length ? `${messages.length} 条记录` : "协商中"}</Text>}
        </View>

        {evidence.length > 0 ? (
          <View style={styles.evidenceList}>
            {evidence.map(entry => <View key={entry.id} style={styles.evidenceTag}><Text numberOfLines={1} style={styles.evidenceTagText}>{entry.file_name}</Text></View>)}
          </View>
        ) : null}

        {reading ? <Text style={styles.caption}>{copy.working}</Text> : null}
        {readError ? <Text accessibilityRole="alert" style={styles.errorText}>{readError}</Text> : null}
        {!reading && !readError && !previewMessages.length ? (
          <Text style={styles.caption}>{isTerminal ? "该售后已办结，无协商记录" : "暂无沟通记录，点击下方“沟通与处理”与商家联系"}</Text>
        ) : null}

        {previewMessages.map(message => (
          <View key={message.id} style={[styles.bubble, message.sender_role === "consumer" && styles.bubbleMine]}>
            <View style={styles.bubbleHead}>
              <Text style={styles.bubbleRole}>{copy.roles[message.sender_role]}</Text>
              <Text style={styles.bubbleTime}>{date(message.created_at)}</Text>
            </View>
            <Text selectable style={styles.body}>{message.body}</Text>
          </View>
        ))}

        {messages.length > 2 && onOpenChat ? (
          <Pressable accessibilityRole="button" onPress={() => onOpenChat(item)} style={styles.moreLinkRow}>
            <Text style={styles.moreLinkText}>查看全部 {messages.length} 条沟通记录 ›</Text>
          </Pressable>
        ) : null}
      </View>

      {busy ? <Text style={styles.caption}>{copy.working}</Text> : null}
      {feedback ? <View accessibilityRole="alert" style={styles.feedback}><Text style={styles.body}>{feedback}</Text></View> : null}

      {(canWithdraw || (!isChatClosed && Boolean(onOpenChat)) || !standalone) ? (
        <View style={styles.bottomActions}>
          {canWithdraw ? (
            confirmWithdraw ? (
              <>
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirmWithdraw(false)} style={styles.secondaryButton}>
                  <Text style={styles.secondaryButtonText}>{copy.cancel}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => void runAction({ action: "withdraw", note: copy.confirmWithdrawal })} style={[styles.primaryButton, styles.flexButton, busy && styles.disabled]}>
                  <Text style={styles.primaryButtonText}>{copy.confirmWithdrawal}</Text>
                </Pressable>
              </>
            ) : (
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirmWithdraw(true)} style={[styles.secondaryButton, styles.flexButton]}>
                <Text style={styles.secondaryButtonText}>{copy.withdraw}</Text>
              </Pressable>
            )
          ) : null}
          {!isChatClosed && onOpenChat ? (
            <Pressable accessibilityRole="button" onPress={() => onOpenChat(item)} style={({ pressed }) => [styles.primaryButton, styles.flexButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>{copy.history}</Text>
            </Pressable>
          ) : null}
          {!standalone ? (
            <Pressable accessibilityRole="button" onPress={() => setExpanded(false)} style={[styles.secondaryButton, styles.flexButton]}>
              <Text style={styles.secondaryButtonText}>{copy.close}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  summaryCard: { borderRadius: radii.md, backgroundColor: colors.surface, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: spacing.xs },
  summaryTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  summaryNo: { ...typography.body, color: colors.ink, fontWeight: "700", flexShrink: 1 },
  summaryStatus: { ...typography.small, color: colors.ink, fontWeight: "700" },
  summaryMetaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  approvedMini: { ...typography.small, color: colors.teal, fontWeight: "700" },
  summaryButton: { minHeight: touchTargets.minimum, marginTop: spacing.xxs, borderRadius: radii.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  summaryButtonText: { ...typography.label, color: colors.ink },

  detailRoot: { gap: spacing.sm },
  hero: { borderRadius: radii.md, backgroundColor: colors.ink, padding: spacing.md },
  heroSuccess: { backgroundColor: colors.success },
  heroWarn: { backgroundColor: "#991B1B" },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  heroTitle: { ...typography.heading, color: colors.inverse, flex: 1 },
  heroBadge: { borderRadius: radii.xs, backgroundColor: "rgba(255,255,255,0.16)", paddingHorizontal: spacing.xs, paddingVertical: 3 },
  heroBadgeText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  heroSub: { ...typography.caption, color: colors.inverseMuted, marginTop: spacing.xxs },
  stepper: { flexDirection: "row", justifyContent: "space-between", marginTop: spacing.md, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,0.18)" },
  step: { flex: 1, alignItems: "center", gap: spacing.xxs },
  stepDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.3)" },
  stepDotActive: { backgroundColor: colors.inverse },
  stepLabel: { ...typography.caption, color: colors.inverseQuiet },
  stepLabelActive: { color: colors.inverse, fontWeight: "700" },

  amountHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  amountPrimary: { gap: 2 },
  heroAmount: { fontSize: 22, lineHeight: 28, fontWeight: "900", color: colors.ink },
  detailToggle: { minHeight: 34, borderRadius: radii.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  detailToggleText: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  metaGroup: { marginTop: spacing.xs, paddingTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },

  actionCard: { borderRadius: radii.md, backgroundColor: colors.surface, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, gap: spacing.sm },
  addressBox: { borderRadius: radii.sm, backgroundColor: colors.softFill, padding: spacing.sm, gap: spacing.xxs },
  addressHeading: { ...typography.caption, color: colors.muted, fontWeight: "700" },
  addressContact: { ...typography.small, color: colors.ink, fontWeight: "700" },
  addressDetail: { ...typography.small, color: colors.secondaryInk },
  sectionCard: { borderRadius: radii.md, backgroundColor: colors.surface, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: spacing.xs },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, marginBottom: spacing.xxs },
  sectionTitle: { ...typography.body, color: colors.ink, fontWeight: "800" },
  closedBadge: { ...typography.caption, color: colors.muted, fontWeight: "600" },
  activeBadge: { ...typography.caption, color: colors.teal, fontWeight: "700" },

  metaRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.md, paddingVertical: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  metaRowLast: { borderBottomWidth: 0, paddingBottom: 0 },
  metaKey: { ...typography.small, color: colors.muted },
  metaValue: { ...typography.small, color: colors.ink, fontWeight: "700", textAlign: "right", flexShrink: 1 },
  metaReason: { flex: 1 },
  statusSuccess: { color: colors.teal },
  statusWarn: { color: colors.rose },

  evidenceList: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginBottom: spacing.xxs },
  evidenceTag: { borderRadius: radii.xs, backgroundColor: colors.softFill, paddingHorizontal: spacing.xs, paddingVertical: 4, maxWidth: "100%" },
  evidenceTagText: { ...typography.caption, color: colors.secondaryInk },

  bubble: { borderRadius: radii.sm, backgroundColor: colors.raisedSurface, padding: spacing.sm, gap: spacing.xxs },
  bubbleMine: { backgroundColor: colors.softFill },
  bubbleHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  bubbleRole: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  bubbleTime: { ...typography.caption, color: colors.muted },
  moreLinkRow: { alignItems: "center", paddingTop: spacing.xs },
  moreLinkText: { ...typography.caption, color: colors.info, fontWeight: "700" },

  field: { minHeight: touchTargets.minimum, borderRadius: radii.xs, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, ...typography.body, color: colors.ink },
  multilineField: { minHeight: 72, borderRadius: radii.xs, backgroundColor: colors.softFill, padding: spacing.sm, ...typography.body, color: colors.ink, textAlignVertical: "top" },

  body: { ...typography.small, color: colors.ink },
  caption: { ...typography.caption, color: colors.muted },
  errorText: { ...typography.small, color: colors.rose },
  feedback: { borderRadius: radii.sm, backgroundColor: colors.surface, padding: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },

  bottomActions: { flexDirection: "row", gap: spacing.sm },
  flexButton: { flex: 1 },
  primaryButton: { minHeight: touchTargets.minimum, borderRadius: radii.xs, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { ...typography.label, color: colors.inverse },
  secondaryButton: { minHeight: touchTargets.minimum, borderRadius: radii.xs, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  secondaryButtonText: { ...typography.label, color: colors.ink },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.65 },
});
