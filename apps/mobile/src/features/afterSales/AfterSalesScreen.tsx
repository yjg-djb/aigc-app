import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useCommerceOrder, useCommerceOrders } from "../commerce/useCommerceReads.ts";
import type { CommerceOrderSummary } from "../../shared/commerce/commerceTypes.ts";
import { createMobileAfterSaleApplication } from "../../shared/afterSales/afterSalesRepository.ts";
import { AfterSaleClientError, type AfterSaleRequest, type AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { consumerPages } from "../../shared/messages/consumerPages";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { FigmaIcon } from "../../shared/ui/FigmaIcon";
import { CompactChip } from "../../shared/ui/CompactChip";
import { AfterSaleRequestCard } from "./AfterSaleRequestCard.tsx";
import { afterSalesLifecycle } from "../../shared/messages/afterSales.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { pickAlbumFile, readAlbumImageBytes, type AlbumFile } from "../../platform/media/materials/albumPicker.ts";
import { formatMoney } from "../../shared/commerce/money.ts";

const copy = consumerPages.afterSales;
const emptyOrderId = "00000000-0000-4000-8000-000000000000";
const emptyFulfillments: readonly { readonly id: string; readonly storeName: string }[] = [];
const typeOptions: readonly { readonly value: AfterSaleType; readonly label: string }[] = [
  { value: "refund_only", label: copy.refund },
  { value: "return_refund", label: copy.returnRefund },
  { value: "exchange", label: copy.exchange },
  { value: "reship", label: copy.replace },
];
// Each label is at least four characters: the server requires a reason of that length.
const reasonOptions: readonly { readonly value: string; readonly label: string }[] = [
  { value: "no_longer_needed", label: "不想要了" }, { value: "size_mismatch", label: "尺码不合适" },
  { value: "quality_issue", label: "质量问题" }, { value: "not_as_described", label: "与描述不符" },
  { value: "wrong_item", label: "商家发错货" }, { value: "not_received", label: "未收到货" }, { value: "other", label: "其他原因" },
];
type Props = { readonly orderId: string; readonly requestId?: string; readonly onBack: () => void };

export function AfterSalesScreen({ orderId, requestId, onBack }: Props) {
  const session = useMobileSession();
  return <AfterSalesSessionScreen key={(session.sessionBinding ?? "signed-out") + ":" + orderId + ":" + (requestId ?? "")} orderId={orderId} requestId={requestId} onBack={onBack} />;
}

function AfterSalesSessionScreen({ orderId, requestId, onBack }: Props) {
  const [selected, setSelected] = useState(orderId);
  return <AfterSalesOrderScreen key={selected} orderId={selected} requestId={requestId} onBack={() => { if (!orderId && selected) setSelected(""); else onBack(); }} onSelectOrder={setSelected} />;
}

function AfterSalesOrderScreen({ orderId, requestId, onBack, onSelectOrder }: Props & { readonly onSelectOrder: (id: string) => void }) {
  const session = useMobileSession();
  const gate = useScreenRequestGate();
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [selectedOrderId, setSelectedOrderId] = useState(orderId);
  const activeOrderId = selectedOrderId || emptyOrderId;
  const [selectedFulfillmentId, setSelectedFulfillmentId] = useState<string | null>(null);
  const [type, setType] = useState<AfterSaleType>("refund_only");
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const reason = reasonOptions.find(option => option.value === reasonCode)?.label ?? "";
  const [description, setDescription] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<AlbumFile | null>(null);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [eligibility, setEligibility] = useState<{ eligible: boolean; available: number | null; currency: string; message: string | null } | null>(null);
  const [existing, setExisting] = useState<readonly AfterSaleRequest[]>([]);
  const [listCursor, setListCursor] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const orders = useCommerceOrders();
  const orderRead = useCommerceOrder(activeOrderId);
  const controller = useMemo(() => {
    if (!selectedOrderId || !session.sessionBinding) return null;
    try {
      const binding = session.sessionBinding;
      return createMobileAfterSaleApplication(gate.client, selectedOrderId, binding, () => mounted.current && gate.isActive() ? binding : null);
    } catch {
      return null;
    }
  }, [selectedOrderId, session.sessionBinding, gate.client, gate.isActive]);

  const order = orderRead.state.status === "content" ? orderRead.state.data : null;
  const fulfillments = order?.fulfillments ?? emptyFulfillments;
  const selectedFulfillment = fulfillments.find(item => item.id === selectedFulfillmentId) ?? fulfillments[0] ?? null;

  useEffect(() => {
    setSelectedOrderId(orderId);
  }, [orderId]);
  useEffect(() => {
    setSelectedFulfillmentId(fulfillments[0]?.id ?? null);
  }, [activeOrderId, order?.fulfillments]);
  useEffect(() => {
    if (!controller) {
      setExisting([]);
      setEligibility(null);
      return;
    }
    let active = true;
    setReading(true); setListError(null);
    void (requestId ? controller.get(requestId).then(item => ({ items: [item], next_cursor: null })) : controller.list()).then(page => {
      if (active) { setExisting(page.items); setListCursor(page.next_cursor); }
    }).catch(error => {
      if (active) setListError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure);
    }).finally(() => {
      if (active) setReading(false);
    });
    return () => { active = false; };
  }, [controller, requestId, gate.revision]);
  useEffect(() => {
    if (!controller || !selectedFulfillment) {
      setEligibility(null);
      return;
    }
    let active = true;
    setEligibility(null);
    void controller.readEligibility(selectedFulfillment.id).then(value => {
      if (active) setEligibility({ eligible: value.eligible, available: value.available_amount, currency: value.currency, message: value.reason });
    }).catch(error => {
      if (active) setEligibility({ eligible: false, available: null, currency: order?.currency ?? "CNY", message: isMobileApiError(error) ? error.message : copy.eligibilityUnavailable });
    });
    return () => { active = false; };
  }, [controller, selectedFulfillment?.id, order?.currency, gate.revision]);

  async function refresh(older = false) {
    if (!controller) return;
    setReading(true); setListError(null);
    try {
      const page = requestId ? { items: [await controller.get(requestId)], next_cursor: null } : await controller.list(older ? listCursor : null);
      if (!mounted.current) return;
      if (older && page.next_cursor && page.next_cursor === listCursor) throw new Error(afterSalesLifecycle.readFailure);
      setExisting(current => older ? [...current, ...page.items.filter(item => !current.some(value => value.id === item.id))] : page.items);
      setListCursor(page.next_cursor);
    } catch (error) { if (mounted.current) setListError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure); }
    finally { if (mounted.current) setReading(false); }
  }

  const handleBack = () => {
    if (!orderId && selectedOrderId) {
      setSelectedOrderId("");
      setFeedback(null);
      return;
    }
    onBack();
  };
  const submit = async () => {
    if (!controller || !selectedFulfillment || !reasonCode || busy) return;
    if (!eligibility?.eligible && (type === "refund_only" || type === "return_refund")) {
      setFeedback({ kind: "error", message: eligibility?.message ?? copy.eligibilityUnavailable });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const value = await controller.submit({ fulfillmentId: selectedFulfillment.id, requestType: type, reason: reason + (description.trim() ? "：" + description.trim() : ""), reasonCode: reasonCode ?? "other" });
      if (!mounted.current) return;
      setExisting(current => [value, ...current.filter(item => item.id !== value.id)]);
      if (evidenceFile) {
        setEvidenceBusy(true);
        try { const bytes = await readAlbumImageBytes(evidenceFile); await controller.uploadEvidence(value.id, bytes, evidenceFile.contentType as "image/jpeg" | "image/png" | "image/webp", evidenceFile.name); bytes.fill(0); setEvidenceFile(null); setFeedback({ kind: "success", message: copy.submitSuccess }); }
        catch { setFeedback({ kind: "error", message: afterSalesLifecycle.evidenceUploadFailed }); }
        finally { if (mounted.current) setEvidenceBusy(false); }
      } else setFeedback({ kind: "success", message: copy.submitSuccess });
      setReasonCode(null);
      setDescription("");
    } catch (error) {
      if (!mounted.current) return;
      let message = isMobileApiError(error) || error instanceof Error ? error.message : copy.submitFailure;
      if (controller) {
        setReading(true);
        try {
          const page = await controller.list();
          if (!mounted.current) return;
          setExisting(page.items);
          if (error instanceof AfterSaleClientError && error.pending) message = copy.submitPending;
        } catch {
          // Keep the original submit error when the recovery read is unavailable.
        } finally {
          if (mounted.current) setReading(false);
        }
      }
      if (mounted.current) setFeedback({ kind: "error", message });
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const existingCard = controller ? <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.heading}>{copy.existing}</Text>
          <Pressable accessibilityRole="button" disabled={reading} onPress={() => void refresh()} style={styles.back}><Text style={styles.buttonText}>{reading ? copy.refreshing : afterSalesLifecycle.refresh}</Text></Pressable>
          {listError ? <Text accessibilityRole="alert" style={styles.caption}>{listError}</Text> : null}
          {!existing.length && !reading && !listError ? <Text style={styles.caption}>{afterSalesLifecycle.noRequests}</Text> : null}
          {existing.map(item => <AfterSaleRequestCard key={item.id} initiallyExpanded={item.id === requestId} item={item} currency={order?.currency ?? null} controller={controller} onUpdated={value => setExisting(current => current.map(row => row.id === value.id ? value : row))} onRefresh={() => refresh()} />)}
          {listCursor ? <Pressable accessibilityRole="button" disabled={reading} onPress={() => void refresh(true)} style={styles.back}><Text style={styles.buttonText}>{afterSalesLifecycle.more}</Text></Pressable> : null}
        </View> : null;
  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : "height"}>
    <DetailHeader backLabel={copy.returnOrder} title={copy.title} onBack={handleBack} />
    {!selectedOrderId ? <OrderSelector orders={orders.state.status === "content" ? orders.state.data.items : []} loading={orders.state.status === "loading"} onSelect={onSelectOrder} /> :
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.label}>{copy.order}</Text>
          <Text selectable numberOfLines={2} style={styles.order}>{order?.number ?? selectedOrderId}</Text>
          {order?.items[0] ? <Text numberOfLines={2} style={styles.caption}>{order.items[0].productName}{order.items.length > 1 ? " 等 " + order.items.length + " 件" : ""}</Text> : null}
        </View>
        {fulfillments.length > 1 ? <View style={styles.card}><Text style={styles.label}>{copy.chooseFulfillment}</Text><View style={styles.types}>{fulfillments.map(item => <CompactChip key={item.id} label={item.storeName} selected={selectedFulfillment?.id === item.id} onPress={() => setSelectedFulfillmentId(item.id)} />)}</View></View> : null}
        {orderRead.state.status === "loading" ? <Text style={styles.info}>{copy.loadingOrder}</Text> : null}
        {existing.length ? existingCard : null}
        <Text accessibilityRole="header" style={styles.heading}>{copy.type}</Text>
        <View accessibilityRole="radiogroup" style={styles.types}>{typeOptions.map(option => <CompactChip key={option.value} role="radio" label={option.label} selected={type === option.value} onPress={() => setType(option.value)} />)}</View>
        <Text accessibilityRole="header" style={styles.heading}>{copy.reason}</Text>
        <View accessibilityRole="radiogroup" style={styles.types}>{reasonOptions.map(option => <CompactChip key={option.value} role="radio" label={option.label} selected={reasonCode === option.value} onPress={() => setReasonCode(option.value)} />)}</View>
        <View style={styles.card}><Text style={styles.label}>{copy.description}</Text><TextInput accessibilityLabel={copy.description} multiline textAlignVertical="top" placeholder={copy.descriptionPlaceholder} placeholderTextColor={colors.muted} maxLength={300} value={description} onChangeText={setDescription} style={styles.description} /><Text style={styles.count}>{description.length}/300</Text></View>
        <Pressable accessibilityRole="button" disabled={busy || evidenceBusy} onPress={() => void pickAlbumFile(true).then(value => { if (mounted.current && value) setEvidenceFile(value); }).catch(error => { if (mounted.current) setFeedback({ kind: "error", message: error instanceof Error ? error.message : afterSalesLifecycle.evidenceUploadFailed }); })} style={styles.evidence}><FigmaIcon name="image" size={24} color={colors.muted} /><View style={styles.evidenceCopy}><Text style={styles.heading}>{evidenceFile?.name ?? afterSalesLifecycle.chooseEvidence}</Text><Text style={styles.caption}>{evidenceBusy ? afterSalesLifecycle.uploadingEvidence : afterSalesLifecycle.evidenceUnavailable}</Text></View><Text style={styles.chevron}>›</Text></Pressable>
        <View style={styles.card}><View style={styles.row}><Text style={styles.label}>{copy.refundable}</Text><Text style={styles.heading}>{eligibility?.available == null ? (controller ? copy.amountUnavailable : "—") : formatMoney(eligibility.available, eligibility.currency)}</Text></View><Text style={styles.caption}>{reading || !eligibility ? copy.loadingEligibility : eligibility.eligible ? "可以申请，实际退款金额以商家确认为准。" : copy.eligibilityUnavailable}</Text></View>
        {feedback ? <View accessibilityRole="alert" style={[styles.feedback, feedback.kind === "error" ? styles.error : styles.success]}><Text style={styles.feedbackText}>{feedback.message}</Text></View> : null}
        {!existing.length ? existingCard : null}
      </ScrollView>}
    <View style={styles.footer}><Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || evidenceBusy || !controller || !selectedFulfillment || !reasonCode }} disabled={busy || evidenceBusy || !controller || !selectedFulfillment || !reasonCode} onPress={() => void submit()} style={[styles.submit, (busy || evidenceBusy || !controller || !selectedFulfillment || !reasonCode) && styles.disabled]}><Text style={styles.submitText}>{busy ? copy.submitting : evidenceBusy ? afterSalesLifecycle.uploadingEvidence : controller ? copy.submitUnavailable : "暂不可提交"}</Text></Pressable></View>
  </KeyboardAvoidingView>;
}

function OrderSelector({ orders, loading, onSelect }: { readonly orders: readonly CommerceOrderSummary[]; readonly loading: boolean; readonly onSelect: (id: string) => void }) {
  return <ScrollView contentContainerStyle={styles.selector}><Text accessibilityRole="header" style={styles.heading}>{copy.selectOrder}</Text><Text style={styles.info}>{copy.chooseOrder}</Text>{loading ? <Text style={styles.info}>{copy.loadingOrder}</Text> : orders.length ? orders.map(order => <Pressable key={order.id} accessibilityRole="button" onPress={() => onSelect(order.id)} style={({ pressed }) => [styles.orderOption, pressed && styles.pressed]}><View style={styles.orderCopy}><Text style={styles.orderTitle}>{order.firstItem?.productName ?? order.number}</Text><Text style={styles.caption}>{order.number} · {formatMoney(order.total, order.currency)}</Text></View><Text style={styles.chevron}>›</Text></Pressable>) : <Text style={styles.info}>{copy.noEligibleOrder}</Text>}</ScrollView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  selector: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  heading: { ...typography.heading, color: colors.ink },
  label: { ...typography.small, color: colors.muted },
  card: { padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, gap: spacing.xs },
  order: { ...typography.body, color: colors.ink },
  types: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  description: { minHeight: 82, ...typography.body, color: colors.ink, paddingVertical: spacing.sm },
  count: { ...typography.small, textAlign: "right", color: colors.muted },
  evidence: { minHeight: 88, borderRadius: radii.lg, backgroundColor: colors.raisedSurface, padding: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  evidenceCopy: { flex: 1, gap: spacing.xs },
  caption: { ...typography.small, color: colors.muted },
  info: { ...typography.body, color: colors.muted, padding: spacing.md },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  feedback: { borderRadius: radii.md, padding: spacing.md },
  success: { backgroundColor: colors.softFill },
  error: { backgroundColor: colors.roseSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.rose },
  feedbackText: { ...typography.body, color: colors.ink },
  orderOption: { minHeight: 72, padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  orderCopy: { flex: 1, gap: spacing.xxs },
  orderTitle: { ...typography.body, color: colors.ink, fontWeight: "800" },
  footer: { padding: spacing.md, gap: spacing.md, flexDirection: "row", backgroundColor: colors.surface },
  back: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" },
  submit: { flex: 1.4, minHeight: touchTargets.minimum, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  disabled: { backgroundColor: colors.subduedFill },
  buttonText: { ...typography.label, color: colors.ink },
  submitText: { ...typography.label, color: colors.inverse },
  chevron: { ...typography.heading, color: colors.muted },
  pressed: { opacity: 0.62 },
});
