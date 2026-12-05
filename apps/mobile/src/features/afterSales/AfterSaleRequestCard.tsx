import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { AfterSaleActionInput, AfterSaleMessage, AfterSaleRequest, AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import type { createMobileAfterSaleApplication } from "../../shared/afterSales/afterSalesRepository.ts";
import { afterSalesLifecycle as copy } from "../../shared/messages/afterSales.ts";
import { consumerPages } from "../../shared/messages/consumerPages.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { pickAlbumFile, readAlbumImageBytes } from "../../platform/media/materials/albumPicker.ts";
import { formatMoney } from "../../shared/commerce/money.ts";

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
};

const withdrawalStatuses: readonly AfterSaleRequest["status"][] = ["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform"];
const terminalStatuses: readonly AfterSaleRequest["status"][] = ["refund_confirmed", "resolved", "rejected", "withdrawn"];

const typeLabels: Readonly<Record<AfterSaleType, string>> = {
  cancel_refund: "取消退款",
  refund_only: consumerPages.afterSales.refund,
  return_refund: consumerPages.afterSales.returnRefund,
  exchange: consumerPages.afterSales.exchange,
  reship: consumerPages.afterSales.replace,
};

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

export function AfterSaleRequestCard({ item, currency, controller, onUpdated, onRefresh, onOpenDetail, initiallyExpanded = false, standalone = false }: Props) {
  const [expanded, setExpanded] = useState(initiallyExpanded || standalone);
  const [note, setNote] = useState("");
  const [actionNote, setActionNote] = useState("");
  const [carrier, setCarrier] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceNames, setEvidenceNames] = useState<readonly string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [messages, setMessages] = useState<readonly AfterSaleMessage[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const alive = useRef(true);
  const flight = useRef(false);
  const readFlight = useRef(false);
  const readVersion = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; readVersion.current++; readFlight.current = false; };
  }, []);

  async function load(older = false) {
    if (readFlight.current) return;
    readFlight.current = true;
    const version = ++readVersion.current;
    setReading(true);
    setReadError(null);
    try {
      const page = await controller.messages(item.id, older ? cursor : null);
      if (!alive.current || version !== readVersion.current) return;
      if (older && page.next_cursor && page.next_cursor === cursor) throw new Error(copy.messageFailure);
      setMessages(current => older ? [...current, ...page.items.filter(value => !current.some(existing => existing.id === value.id))] : page.items);
      setCursor(page.next_cursor);
    } catch (error) {
      if (alive.current && version === readVersion.current) setReadError(error instanceof Error ? error.message : copy.messageFailure);
    } finally {
      readFlight.current = false;
      if (alive.current && version === readVersion.current) setReading(false);
    }
  }

  useEffect(() => {
    if (initiallyExpanded || standalone) void load();
  }, [controller, item.id, initiallyExpanded, standalone]);

  async function run(input?: AfterSaleActionInput) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      if (input) {
        const value = await controller.act(item.id, input);
        if (!alive.current) return;
        onUpdated(value);
        setFeedback(copy.actionSuccess);
        setConfirmWithdraw(false);
        setActionNote("");
      } else {
        const value = await controller.sendMessage(item.id, note);
        if (!alive.current) return;
        // An older history read must not erase the just-confirmed message.
        readVersion.current++;
        setReading(false);
        setMessages(current => [value, ...current.filter(message => message.id !== value.id)]);
        setFeedback(copy.sent);
        setNote("");
      }
    } catch (error) {
      if (!alive.current) return;
      setFeedback(error instanceof Error ? error.message : copy.actionFailure);
      await onRefresh();
    } finally {
      flight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function uploadEvidence() {
    if (evidenceBusy || busy) return;
    setEvidenceBusy(true);
    setFeedback(null);
    try {
      const file = await pickAlbumFile(true);
      if (!file) return;
      const bytes = await readAlbumImageBytes(file);
      await controller.uploadEvidence(item.id, bytes, file.contentType as "image/jpeg" | "image/png" | "image/webp", file.name);
      bytes.fill(0);
      if (alive.current) setEvidenceNames(current => [...current, file.name]);
    } catch (error) {
      if (alive.current) setFeedback(error instanceof Error ? error.message : copy.evidenceUploadFailed);
    } finally {
      if (alive.current) setEvidenceBusy(false);
    }
  }

  const due = deadline(item);
  const money = (value: number) => formatMoney(value, currency ?? "CNY");
  const progress = progressMeta(item);
  const isTerminal = terminalStatuses.includes(item.status);
  const canWithdraw = withdrawalStatuses.includes(item.status);
  const typeLabel = typeLabels[item.request_type] ?? consumerPages.afterSales.title;

  if (!expanded && !standalone) {
    return (
      <View style={styles.summaryCard}>
        <View style={styles.summaryTop}>
          <Text selectable style={styles.summaryNo}>{item.request_no}</Text>
          <Text style={[styles.summaryStatus, progress.tone === "success" && styles.statusSuccess, progress.tone === "warn" && styles.statusWarn]}>{copy.status[item.status]}</Text>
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
            else { setExpanded(true); void load(); }
          }}
          style={({ pressed }) => [styles.summaryButton, pressed && styles.pressed]}
        >
          <Text style={styles.summaryButtonText}>{copy.history}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.detailRoot}>
      <View style={[styles.hero, progress.tone === "success" && styles.heroSuccess, progress.tone === "warn" && styles.heroWarn]}>
        <View style={styles.heroTop}>
          <Text accessibilityRole="header" style={styles.heroTitle}>{copy.status[item.status]}</Text>
          <View style={styles.heroBadge}><Text style={styles.heroBadgeText}>{typeLabel}</Text></View>
        </View>
        {due ? <Text style={styles.heroSub}>{due}</Text> : null}
        <View style={styles.stepper}>
          {progress.steps.map((label, index) => {
            const stepNo = index + 1;
            const active = stepNo <= progress.current;
            return (
              <View key={label} style={styles.step}>
                <View style={[styles.stepDot, active && styles.stepDotActive]} />
                <Text style={[styles.stepLabel, active && styles.stepLabelActive]}>{label}</Text>
              </View>
            );
          })}
        </View>
      </View>

      {item.status === "awaiting_consumer_return" ? (
        <View style={styles.actionCard}>
          <Text style={styles.sectionTitle}>填写退货物流信息</Text>
          <Text style={styles.caption}>{copy.returnReminder}</Text>
          <TextInput accessibilityLabel={copy.carrier} placeholder={copy.carrier} placeholderTextColor={colors.muted} value={carrier} onChangeText={setCarrier} editable={!busy} maxLength={80} style={styles.field} />
          <TextInput accessibilityLabel={copy.tracking} placeholder={copy.tracking} placeholderTextColor={colors.muted} value={trackingNo} onChangeText={setTrackingNo} editable={!busy} maxLength={100} style={styles.field} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !carrier.trim() || trackingNo.trim().length < 5 }} disabled={busy || !carrier.trim() || trackingNo.trim().length < 5} onPress={() => void run({ action: "submit_return", note: copy.submitReturn, logistics: { carrier, trackingNo } })} style={[styles.primaryButton, (busy || !carrier.trim() || trackingNo.trim().length < 5) && styles.disabled]}>
            <Text style={styles.primaryButtonText}>{copy.submitReturn}</Text>
          </Pressable>
        </View>
      ) : null}

      {item.status === "merchant_rejected" ? (
        <View style={styles.actionCard}>
          <Text style={styles.sectionTitle}>{copy.escalate}</Text>
          <TextInput accessibilityLabel={copy.escalate} placeholder={copy.notePlaceholder} placeholderTextColor={colors.muted} value={actionNote} onChangeText={setActionNote} editable={!busy} multiline maxLength={1000} style={styles.multilineField} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || actionNote.trim().length < 4 }} disabled={busy || actionNote.trim().length < 4} onPress={() => void run({ action: "escalate", note: actionNote })} style={[styles.primaryButton, (busy || actionNote.trim().length < 4) && styles.disabled]}>
            <Text style={styles.primaryButtonText}>{copy.escalate}</Text>
          </Pressable>
        </View>
      ) : null}

      {item.status === "awaiting_consumer" ? (
        <View style={styles.actionCard}>
          <Text style={styles.sectionTitle}>{copy.supplement}</Text>
          <TextInput accessibilityLabel={copy.supplement} placeholder={copy.notePlaceholder} placeholderTextColor={colors.muted} value={actionNote} onChangeText={setActionNote} editable={!busy} multiline maxLength={1000} style={styles.multilineField} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || actionNote.trim().length < 4 }} disabled={busy || actionNote.trim().length < 4} onPress={() => void run({ action: "supplement", note: actionNote })} style={[styles.primaryButton, (busy || actionNote.trim().length < 4) && styles.disabled]}>
            <Text style={styles.primaryButtonText}>{copy.supplement}</Text>
          </Pressable>
        </View>
      ) : null}

      {item.status === "replacement_shipped" ? (
        <View style={styles.actionCard}>
          <Text style={styles.sectionTitle}>{copy.confirmResolution}</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void run({ action: "confirm_resolution", note: copy.confirmResolution })} style={[styles.primaryButton, busy && styles.disabled]}>
            <Text style={styles.primaryButtonText}>{copy.confirmResolution}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.sectionCard}>
        <View style={styles.metaRow}><Text style={styles.metaKey}>售后单号</Text><Text selectable style={styles.metaValue}>{item.request_no}</Text></View>
        <View style={styles.metaRow}><Text style={styles.metaKey}>{copy.requestedAmount}</Text><Text style={styles.metaValue}>{money(item.requested_amount)}</Text></View>
        {item.approved_amount !== null ? <View style={styles.metaRow}><Text style={styles.metaKey}>{copy.approvedAmount}</Text><Text style={[styles.metaValue, styles.statusSuccess]}>{money(item.approved_amount)}</Text></View> : null}
        <View style={[styles.metaRow, styles.metaRowLast]}><Text style={styles.metaKey}>{copy.requestedReason}</Text><Text style={[styles.metaValue, styles.metaReason]}>{item.reason}</Text></View>
      </View>

      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{copy.history}</Text>
          <View style={styles.headerLinks}>
            <Pressable accessibilityRole="button" disabled={evidenceBusy || busy} onPress={() => void uploadEvidence()} hitSlop={touchTargets.compactHeaderHitSlop} style={({ pressed }) => pressed && styles.pressed}>
              <Text style={styles.linkAction}>{evidenceBusy ? copy.uploadingEvidence : `+ ${copy.chooseEvidence}`}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={reading} onPress={() => { void load(); void onRefresh(); }} hitSlop={touchTargets.compactHeaderHitSlop} style={({ pressed }) => pressed && styles.pressed}>
              <Text style={styles.linkMuted}>{copy.refresh}</Text>
            </Pressable>
          </View>
        </View>

        {evidenceNames.length ? (
          <View style={styles.evidenceList}>
            {evidenceNames.map(name => <View key={name} style={styles.evidenceTag}><Text numberOfLines={1} style={styles.evidenceTagText}>{name}</Text></View>)}
          </View>
        ) : null}

        {reading ? <Text style={styles.caption}>{copy.working}</Text> : null}
        {readError ? <Text accessibilityRole="alert" style={styles.errorText}>{readError}</Text> : null}
        {!reading && !readError && !messages.length ? <Text style={styles.caption}>{copy.messageEmpty}</Text> : null}

        {messages.map(message => (
          <View key={message.id} style={[styles.bubble, message.sender_role === "consumer" && styles.bubbleMine]}>
            <View style={styles.bubbleHead}>
              <Text style={styles.bubbleRole}>{copy.roles[message.sender_role]}</Text>
              <Text style={styles.bubbleTime}>{date(message.created_at)}</Text>
            </View>
            <Text selectable style={styles.body}>{message.body}</Text>
          </View>
        ))}

        {cursor ? (
          <Pressable accessibilityRole="button" disabled={reading} onPress={() => void load(true)} style={styles.secondaryButton}>
            <Text style={styles.secondaryButtonText}>{copy.more}</Text>
          </Pressable>
        ) : null}

        {!isTerminal ? (
          <View style={styles.replyRow}>
            <TextInput accessibilityLabel={copy.note} value={note} onChangeText={setNote} editable={!busy} maxLength={1000} placeholder={copy.notePlaceholder} placeholderTextColor={colors.muted} style={styles.replyInput} />
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || note.trim().length < 4 }} disabled={busy || note.trim().length < 4} onPress={() => void run()} style={[styles.replySend, (busy || note.trim().length < 4) && styles.disabled]}>
              <Text style={styles.replySendText}>{copy.send}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {busy ? <Text style={styles.caption}>{copy.working}</Text> : null}
      {feedback ? <View accessibilityRole="alert" style={styles.feedback}><Text style={styles.body}>{feedback}</Text></View> : null}

      {canWithdraw || !standalone ? (
        <View style={styles.bottomActions}>
          {canWithdraw ? (
            confirmWithdraw ? (
              <>
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirmWithdraw(false)} style={styles.secondaryButton}>
                  <Text style={styles.secondaryButtonText}>{copy.cancel}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => void run({ action: "withdraw", note: copy.confirmWithdrawal })} style={[styles.primaryButton, styles.flexButton, busy && styles.disabled]}>
                  <Text style={styles.primaryButtonText}>{copy.confirmWithdrawal}</Text>
                </Pressable>
              </>
            ) : (
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => setConfirmWithdraw(true)} style={[styles.secondaryButton, styles.flexButton]}>
                <Text style={styles.secondaryButtonText}>{copy.withdraw}</Text>
              </Pressable>
            )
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

  actionCard: { borderRadius: radii.md, backgroundColor: colors.surface, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, gap: spacing.sm },
  sectionCard: { borderRadius: radii.md, backgroundColor: colors.surface, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: spacing.xs },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, marginBottom: spacing.xxs },
  sectionTitle: { ...typography.body, color: colors.ink, fontWeight: "800" },
  headerLinks: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  linkAction: { ...typography.caption, color: colors.info, fontWeight: "700" },
  linkMuted: { ...typography.caption, color: colors.muted, fontWeight: "600" },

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

  replyRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.xs },
  replyInput: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.xs, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, ...typography.small, color: colors.ink },
  replySend: { minHeight: touchTargets.minimum, borderRadius: radii.xs, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  replySendText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },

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
