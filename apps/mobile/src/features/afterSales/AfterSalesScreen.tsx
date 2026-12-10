import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { AfterSaleClientError, type AfterSaleRequest, type AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { pickAlbumFile, readAlbumImageBytes, type AlbumFile } from "../../platform/media/materials/albumPicker.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createMobileAfterSaleApplication, listAccountAfterSales } from "../../shared/afterSales/afterSalesRepository.ts";
import { afterSaleApplyEligible, commerceOrderStatusLabel, formatCommerceDate } from "../../shared/commerce/commercePresentation.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import type { CommerceOrderFulfillment, CommerceOrderSummary } from "../../shared/commerce/commerceTypes.ts";
import { afterSalesLifecycle } from "../../shared/messages/afterSales.ts";
import { consumerPages } from "../../shared/messages/consumerPages";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { CompactChip } from "../../shared/ui/CompactChip";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useCommerceOrder, useCommerceOrders } from "../commerce/useCommerceReads.ts";
import { AfterSaleChatScreen } from "./AfterSaleChatScreen.tsx";
import { AfterSaleRequestCard } from "./AfterSaleRequestCard.tsx";

const copy = consumerPages.afterSales;
const emptyOrderId = "00000000-0000-4000-8000-000000000000";
const emptyFulfillments: readonly CommerceOrderFulfillment[] = [];
const MAX_EVIDENCE_PHOTOS = 3;
const terminalStatuses: readonly AfterSaleRequest["status"][] = ["refund_confirmed", "resolved", "rejected", "withdrawn"];

const unshippedTypeOptions: readonly { readonly value: AfterSaleType; readonly label: string }[] = [
  { value: "cancel_refund", label: copy.cancelRefund },
  { value: "refund_only", label: copy.refund },
];
const typeOptions: readonly { readonly value: AfterSaleType; readonly label: string }[] = [
  { value: "refund_only", label: copy.refund },
  { value: "return_refund", label: copy.returnRefund },
  { value: "exchange", label: copy.exchange },
  { value: "reship", label: copy.replace },
];
const reasonOptions: readonly { readonly value: string; readonly label: string }[] = [
  { value: "no_longer_needed", label: "不想要了" }, { value: "size_mismatch", label: "尺码不合适" },
  { value: "quality_issue", label: "质量问题" }, { value: "not_as_described", label: "与描述不符" },
  { value: "wrong_item", label: "商家发错货" }, { value: "not_received", label: "未收到货" }, { value: "other", label: "其他原因" },
];
const typeLabels: Readonly<Record<AfterSaleType, string>> = {
  cancel_refund: "取消退款", refund_only: copy.refund, return_refund: copy.returnRefund, exchange: copy.exchange, reship: copy.replace,
};
const eligibilityReasonLabels: Readonly<Record<string, string>> = {
  AFTER_SALE_INELIGIBLE: "当前订单状态暂不可申请售后",
  AFTER_SALE_ALREADY_ACTIVE: "该商品已有处理中的售后，请先查看原申请",
  PAYMENT_SOURCE_NOT_FOUND: "未找到对应的支付记录，请刷新订单后重试",
  REFUND_PAYMENT_AMBIGUOUS: "订单支付记录需人工核对，请联系客服协助",
  REFUND_FULFILLMENT_BINDING_CONFLICT: "订单金额核对异常，请联系客服协助",
  AFTER_SALE_NO_REFUNDABLE_AMOUNT: "该订单已无剩余可退金额",
};
function formatEligibilityReason(reason: string | null): string | null {
  if (!reason) return null;
  return eligibilityReasonLabels[reason] ?? reason;
}

type Props = { readonly orderId: string; readonly requestId?: string; readonly initialChat?: boolean; readonly onBack: () => void };

export function AfterSalesScreen({ orderId, requestId, initialChat = false, onBack }: Props) {
  const session = useMobileSession();
  return (
    <AfterSalesSessionScreen
      key={`${session.sessionBinding ?? "signed-out"}:${orderId}:${requestId ?? ""}:${initialChat ? "chat" : "detail"}`}
      orderId={orderId}
      requestId={requestId}
      initialChat={initialChat}
      onBack={onBack}
    />
  );
}

function AfterSalesSessionScreen({ orderId, requestId, initialChat, onBack }: Props) {
  const [selected, setSelected] = useState<{ orderId: string; requestId?: string; chat?: boolean }>({
    orderId, requestId, chat: Boolean(requestId && initialChat),
  });
  return (
    <AfterSalesOrderScreen
      key={`${selected.orderId}:${selected.requestId ?? ""}`}
      orderId={selected.orderId}
      requestId={selected.requestId}
      initialChat={Boolean(selected.chat)}
      onBack={() => {
        if (!orderId && selected.orderId) setSelected({ orderId: "", requestId: undefined, chat: false });
        else if (!requestId && selected.requestId) setSelected({ orderId: selected.orderId, requestId: undefined, chat: false });
        else onBack();
      }}
      onSelectOrder={(nextOrderId, nextRequestId) => setSelected({ orderId: nextOrderId, requestId: nextRequestId, chat: false })}
    />
  );
}

function AfterSalesOrderScreen({
  orderId,
  requestId,
  initialChat,
  onBack,
  onSelectOrder,
}: Props & { readonly onSelectOrder: (id: string, reqId?: string) => void }) {
  const session = useMobileSession();
  const gate = useScreenRequestGate();
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const [selectedOrderId, setSelectedOrderId] = useState(orderId);
  const [focusedRequestId, setFocusedRequestId] = useState<string | undefined>(requestId);
  const [chatOpen, setChatOpen] = useState(Boolean(requestId && initialChat));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reasonSheetOpen, setReasonSheetOpen] = useState(false);
  const activeOrderId = selectedOrderId || emptyOrderId;
  const [selectedFulfillmentId, setSelectedFulfillmentId] = useState<string | null>(null);
  const [typeChoice, setTypeChoice] = useState<{ readonly fulfillmentId: string | null; readonly value: AfterSaleType } | null>(null);
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const reason = reasonOptions.find(option => option.value === reasonCode)?.label ?? "";
  const [description, setDescription] = useState("");
  const [evidenceItems, setEvidenceItems] = useState<readonly { readonly file: AlbumFile; readonly stagedId: string | null; readonly stagedFulfillmentId: string | null }[]>([]);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [eligibility, setEligibility] = useState<{ eligible: boolean; available: number | null; currency: string; message: string | null } | null>(null);
  const [existing, setExisting] = useState<readonly AfterSaleRequest[]>([]);
  const [listCursor, setListCursor] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(Boolean(orderId));
  const [hasLoadedList, setHasLoadedList] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const orders = useCommerceOrders();
  const orderRead = useCommerceOrder(activeOrderId);

  const [entryTab, setEntryTab] = useState<"eligible" | "records">("eligible");
  const [allRecords, setAllRecords] = useState<readonly AfterSaleRequest[]>([]);
  const [recordsCursor, setRecordsCursor] = useState<string | null>(null);
  const [recordsBusy, setRecordsBusy] = useState(false);
  const [recordsError, setRecordsError] = useState<string | null>(null);

  const controller = useMemo(() => {
    if (!selectedOrderId || !session.sessionBinding) return null;
    try {
      const binding = session.sessionBinding;
      return createMobileAfterSaleApplication(gate.client, selectedOrderId, binding, () => (gate.isActive() ? binding : null));
    } catch {
      return null;
    }
  }, [selectedOrderId, session.sessionBinding, gate]);

  const order = orderRead.state.status === "content" ? orderRead.state.data : null;
  const fulfillments = order?.fulfillments ?? emptyFulfillments;
  const selectedFulfillment = fulfillments.find(item => item.id === selectedFulfillmentId) ?? fulfillments[0] ?? null;
  const isUnshipped = selectedFulfillment?.status === "paid" || selectedFulfillment?.status === "processing";
  const availableTypeOptions = isUnshipped ? unshippedTypeOptions : typeOptions;
  const defaultType: AfterSaleType = isUnshipped ? "cancel_refund" : "refund_only";
  const currentFulfillmentKey = selectedFulfillment?.id ?? null;
  const type: AfterSaleType = typeChoice && typeChoice.fulfillmentId === currentFulfillmentKey && availableTypeOptions.some(opt => opt.value === typeChoice.value)
    ? typeChoice.value : defaultType;
  const setType = (value: AfterSaleType) => setTypeChoice({ fulfillmentId: currentFulfillmentKey, value });
  // Photo proof is required for shipped/delivered orders and optional for unshipped orders.
  const photoRequired = !isUnshipped;

  useEffect(() => { setSelectedOrderId(orderId); setFocusedRequestId(requestId); }, [orderId, requestId]);
  useEffect(() => { setSelectedFulfillmentId(fulfillments[0]?.id ?? null); }, [activeOrderId, order?.fulfillments]);

  useEffect(() => {
    if (selectedOrderId || entryTab !== "records" || !session.sessionBinding) return;
    let active = true;
    const binding = session.sessionBinding;
    setRecordsBusy(true); setRecordsError(null);
    void listAccountAfterSales(gate.client, binding, () => mounted.current && gate.isActive() ? binding : null)
      .then(page => { if (active) { setAllRecords(page.items); setRecordsCursor(page.next_cursor); } })
      .catch(error => { if (active) setRecordsError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure); })
      .finally(() => { if (active) setRecordsBusy(false); });
    return () => { active = false; };
  }, [selectedOrderId, entryTab, session.sessionBinding, gate.client, gate.isActive, gate.revision]);

  async function loadMoreRecords() {
    if (!recordsCursor || recordsBusy || !session.sessionBinding) return;
    const binding = session.sessionBinding;
    setRecordsBusy(true); setRecordsError(null);
    try {
      const page = await listAccountAfterSales(gate.client, binding, () => mounted.current && gate.isActive() ? binding : null, recordsCursor);
      if (!mounted.current) return;
      setAllRecords(current => [...current, ...page.items.filter(item => !current.some(prev => prev.id === item.id))]);
      setRecordsCursor(page.next_cursor);
    } catch (error) {
      if (mounted.current) setRecordsError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure);
    } finally {
      if (mounted.current) setRecordsBusy(false);
    }
  }

  useEffect(() => {
    if (!controller) { setExisting([]); setEligibility(null); setHasLoadedList(true); return; }
    let active = true;
    setReading(true); setListError(null);
    void (focusedRequestId ? controller.get(focusedRequestId).then(item => ({ items: [item], next_cursor: null })) : controller.list()).then(page => {
      if (active) { setExisting(page.items); setListCursor(page.next_cursor); }
    }).catch(error => {
      if (active) setListError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure);
    }).finally(() => { if (active) { setReading(false); setHasLoadedList(true); } });
    return () => { active = false; };
  }, [controller, focusedRequestId, gate.revision]);

  useEffect(() => {
    if (!chatOpen && !(focusedRequestId && !requestId) && !(!orderId && selectedOrderId)) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (chatOpen) { setChatOpen(false); return true; }
      if (focusedRequestId && !requestId) { setFocusedRequestId(undefined); setFeedback(null); return true; }
      if (!orderId && selectedOrderId) { setSelectedOrderId(""); setFocusedRequestId(undefined); setFeedback(null); return true; }
      return false;
    });
    return () => sub.remove();
  }, [chatOpen, focusedRequestId, orderId, requestId, selectedOrderId]);

  useEffect(() => {
    if (!controller || !selectedFulfillment || focusedRequestId) { setEligibility(null); return; }
    let active = true;
    setEligibility(null);
    void controller.readEligibility(selectedFulfillment.id).then(value => {
      if (active) setEligibility({ eligible: value.eligible, available: value.available_amount, currency: value.currency, message: formatEligibilityReason(value.reason) });
    }).catch(error => {
      if (active) setEligibility({ eligible: false, available: null, currency: order?.currency ?? "CNY", message: isMobileApiError(error) ? error.message : copy.eligibilityUnavailable });
    });
    return () => { active = false; };
  }, [controller, selectedFulfillment?.id, order?.currency, gate.revision, focusedRequestId]);

  async function refresh(older = false) {
    if (!controller) return;
    setReading(true); setListError(null);
    try {
      const page = focusedRequestId ? { items: [await controller.get(focusedRequestId)], next_cursor: null } : await controller.list(older ? listCursor : null);
      if (!mounted.current) return;
      if (older && page.next_cursor && page.next_cursor === listCursor) throw new Error(afterSalesLifecycle.readFailure);
      setExisting(current => older ? [...current, ...page.items.filter(item => !current.some(value => value.id === item.id))] : page.items);
      setListCursor(page.next_cursor);
    } catch (error) {
      if (mounted.current) setListError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure);
    } finally {
      if (mounted.current) setReading(false);
    }
  }

  const handleBack = () => {
    if (chatOpen) { setChatOpen(false); return; }
    if (focusedRequestId && !requestId) { setFocusedRequestId(undefined); setFeedback(null); return; }
    if (!orderId && selectedOrderId) { setSelectedOrderId(""); setFocusedRequestId(undefined); setFeedback(null); return; }
    onBack();
  };

  async function pickEvidencePhoto() {
    if (busy || evidenceBusy || evidenceItems.length >= MAX_EVIDENCE_PHOTOS) return;
    try {
      const value = await pickAlbumFile(true);
      if (mounted.current && value) {
        setEvidenceItems(current => [...current, { file: value, stagedId: null, stagedFulfillmentId: null }].slice(0, MAX_EVIDENCE_PHOTOS));
      }
    } catch (error) {
      if (mounted.current) setFeedback({ kind: "error", message: error instanceof Error ? error.message : afterSalesLifecycle.evidenceUploadFailed });
    }
  }

  const submit = async () => {
    if (!controller || !selectedFulfillment || !reasonCode || busy || evidenceBusy) return;
    if (photoRequired && evidenceItems.length === 0) {
      setFeedback({ kind: "error", message: "请先上传至少 1 张商品或包装图片凭证" });
      return;
    }
    if (!eligibility?.eligible && (type === "cancel_refund" || type === "refund_only" || type === "return_refund")) {
      setFeedback({ kind: "error", message: eligibility?.message ?? copy.eligibilityUnavailable });
      return;
    }
    setBusy(true); setFeedback(null);
    const fulfillmentId = selectedFulfillment.id;
    const workingItems = [...evidenceItems];
    const stagedIds: string[] = [];
    try {
      if (workingItems.length > 0) {
        setEvidenceBusy(true);
        try {
          for (let index = 0; index < workingItems.length; index += 1) {
            const entry = workingItems[index]!;
            if (entry.stagedId && entry.stagedFulfillmentId === fulfillmentId) {
              if (!stagedIds.includes(entry.stagedId)) stagedIds.push(entry.stagedId);
              continue;
            }
            const bytes = await readAlbumImageBytes(entry.file);
            try {
              const staged = await controller.stageEvidence(
                fulfillmentId,
                bytes,
                entry.file.contentType as "image/jpeg" | "image/png" | "image/webp",
                entry.file.name,
              );
              workingItems[index] = { file: entry.file, stagedId: staged.id, stagedFulfillmentId: fulfillmentId };
              if (!stagedIds.includes(staged.id)) stagedIds.push(staged.id);
              if (mounted.current) setEvidenceItems([...workingItems]);
            } finally {
              bytes.fill(0);
            }
          }
        } catch (stageError) {
          if (!mounted.current) return;
          const stageMessage = isMobileApiError(stageError) || stageError instanceof Error
            ? stageError.message
            : afterSalesLifecycle.evidenceUploadFailed;
          setFeedback({ kind: "error", message: `${stageMessage}（已保留已选凭证，请点击重新提交）` });
          return;
        } finally {
          if (mounted.current) setEvidenceBusy(false);
        }
      }
      if (photoRequired && stagedIds.length === 0) {
        setFeedback({ kind: "error", message: "请先上传至少 1 张商品或包装图片凭证" });
        return;
      }
      const value = await controller.submit({
        fulfillmentId,
        requestType: type,
        reason: reason + (description.trim() ? "：" + description.trim() : ""),
        reasonCode: reasonCode ?? "other",
        ...(stagedIds.length > 0 ? { stagedEvidenceIds: stagedIds } : {}),
      });
      if (!mounted.current) return;
      setExisting(current => [value, ...current.filter(item => item.id !== value.id)]);
      setEvidenceItems([]);
      setFeedback({ kind: "success", message: copy.submitSuccess });
      setReasonCode(null); setDescription(""); setFocusedRequestId(value.id);
    } catch (error) {
      if (!mounted.current) return;
      const errCode = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
      if (errCode === "AFTER_SALE_STAGED_EVIDENCE_EXPIRED" || errCode === "AFTER_SALE_STAGED_EVIDENCE_INVALID") {
        setEvidenceItems(current => current.map(entry => ({ file: entry.file, stagedId: null, stagedFulfillmentId: null })));
      }
      let message = isMobileApiError(error) || error instanceof Error ? error.message : copy.submitFailure;
      if (controller) {
        setReading(true);
        try {
          const page = await controller.list();
          if (!mounted.current) return;
          setExisting(page.items);
          if (error instanceof AfterSaleClientError && error.pending) message = copy.submitPending;
        } catch { /* retain submit error */ } finally {
          if (mounted.current) setReading(false);
        }
      }
      if (mounted.current) setFeedback({ kind: "error", message });
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const focusedItem = focusedRequestId ? existing.find(item => item.id === focusedRequestId) ?? null : null;
  const isDetailMode = Boolean(selectedOrderId && focusedRequestId);
  const scopedExisting = selectedFulfillment ? existing.filter(item => item.fulfillment_id === selectedFulfillment.id) : existing;
  const activeExisting = scopedExisting.find(item => !terminalStatuses.includes(item.status)) ?? null;
  const orderFullyClosed = Boolean(order?.status === "refunded" || (scopedExisting.length > 0 && eligibility?.available === 0));
  const hideNewApplyForm = Boolean(activeExisting || orderFullyClosed);
  const showNewApplyForm = !hideNewApplyForm;
  const eligibleOrders = useMemo(() => (orders.state.status === "content" ? orders.state.data.items.filter(afterSaleApplyEligible) : []), [orders.state]);
  const nextOrdersCursor = orders.state.status === "content" ? orders.state.data.nextCursor : null;
  const ordersError = orders.state.status === "offline" || orders.state.status === "error" ? orders.state.message : orders.loadMoreFailure?.message ?? null;
  const lastAutoLoadCursorRef = useRef<string | null>(null);

  useEffect(() => {
    if (selectedOrderId || entryTab !== "eligible") return;
    if (!nextOrdersCursor || eligibleOrders.length > 0 || orders.loadingMore || orders.loadMoreFailure) return;
    if (lastAutoLoadCursorRef.current === nextOrdersCursor) return;
    lastAutoLoadCursorRef.current = nextOrdersCursor;
    orders.loadMore();
  }, [eligibleOrders.length, entryTab, nextOrdersCursor, orders.loadMore, orders.loadMoreFailure, orders.loadingMore, selectedOrderId]);

  if (chatOpen && focusedItem && controller) {
    return (
      <AfterSaleChatScreen
        item={focusedItem}
        order={order}
        currency={order?.currency ?? null}
        controller={controller}
        onBack={() => setChatOpen(false)}
        onViewProgress={() => setChatOpen(false)}
      />
    );
  }

  const submitDisabled = busy || evidenceBusy || !controller || !selectedFulfillment || !reasonCode || (photoRequired && evidenceItems.length === 0) || (!hasLoadedList && reading);
  const submitLabel = busy ? copy.submitting
    : evidenceBusy ? afterSalesLifecycle.uploadingEvidence
      : !controller || !selectedFulfillment ? "暂不可提交"
        : !reasonCode ? "请先选择申请原因"
          : photoRequired && evidenceItems.length === 0 ? "请先上传图片凭证"
            : !hasLoadedList && reading ? "正在同步售后记录…"
              : copy.submitUnavailable;
  const capText = eligibility?.available != null
    ? `最多可退 ${formatMoney(eligibility.available, eligibility.currency)}`
    : order ? `实付 ${formatMoney(order.total, order.currency)}` : "—";
  const headerTitle = !selectedOrderId ? copy.title : isDetailMode ? "售后详情" : hideNewApplyForm ? "售后进度" : "申请售后";

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel={copy.returnOrder} title={headerTitle} onBack={handleBack} />

      {!selectedOrderId ? (
        <>
          <View accessibilityRole="tablist" style={styles.entryTabs}>
            {([{ id: "eligible", label: "可申请订单" }, { id: "records", label: "售后记录" }] as const).map(tab => (
              <Pressable key={tab.id} accessibilityRole="tab" accessibilityState={{ selected: entryTab === tab.id }} onPress={() => setEntryTab(tab.id)} style={styles.entryTab}>
                <Text style={[styles.entryTabText, entryTab === tab.id && styles.entryTabTextActive]}>{tab.label}</Text>
                {entryTab === tab.id ? <View style={styles.entryTabLine} /> : null}
              </Pressable>
            ))}
          </View>
          {entryTab === "eligible" ? (
            <OrderSelector
              orders={eligibleOrders}
              loading={orders.state.status === "loading" || orders.loadingMore}
              error={ordersError}
              hasMore={Boolean(nextOrdersCursor)}
              onLoadMore={orders.loadMore}
              onRetry={() => { lastAutoLoadCursorRef.current = null; if (orders.loadMoreFailure) orders.loadMore(); else orders.retry(); }}
              onSelect={id => onSelectOrder(id)}
            />
          ) : (
            <RecordsList
              records={allRecords}
              loading={recordsBusy}
              error={recordsError}
              hasMore={Boolean(recordsCursor)}
              onLoadMore={() => void loadMoreRecords()}
              onOpen={item => onSelectOrder(item.order_id, item.id)}
            />
          )}
        </>
      ) : isDetailMode ? (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={reading} onRefresh={() => void refresh()} accessibilityLabel="刷新售后进度" />}
          showsVerticalScrollIndicator={false}
        >
          {feedback ? <View accessibilityRole="alert" style={[styles.feedback, feedback.kind === "error" ? styles.error : styles.success]}><Text style={styles.feedbackText}>{feedback.message}</Text></View> : null}
          {listError ? <View accessibilityRole="alert" style={[styles.feedback, styles.error]}><Text style={styles.feedbackText}>{listError}</Text></View> : null}
          {reading && !focusedItem ? <Text style={styles.info}>{copy.loadingOrder}</Text> : null}
          {focusedItem && controller ? (
            <AfterSaleRequestCard
              key={focusedItem.id}
              standalone
              initiallyExpanded
              item={focusedItem}
              currency={order?.currency ?? null}
              controller={controller}
              onOpenChat={() => setChatOpen(true)}
              onUpdated={value => setExisting(current => current.map(row => row.id === value.id ? value : row))}
              onRefresh={() => refresh()}
            />
          ) : null}
        </ScrollView>
      ) : (
        <>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={reading} onRefresh={() => void refresh()} accessibilityLabel="刷新售后状态" />}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.orderSummaryCard}>
              {order?.items[0]?.productImage
                ? <RemoteImage uri={order.items[0].productImage} label={order.items[0].productName} usage="thumbnail" resizeMode="cover" style={styles.summaryThumb} />
                : <View style={styles.summaryThumb} />}
              <View style={styles.orderSummaryCopy}>
                <Text numberOfLines={2} style={styles.orderTitle}>
                  {order?.items[0] ? `${order.items[0].productName}${order.items.length > 1 ? ` 等 ${order.items.length} 件` : ""}` : (order?.number ?? selectedOrderId)}
                </Text>
                <Text selectable numberOfLines={1} style={styles.caption}>
                  {order ? `单号 ${order.number.slice(-8)}${capText ? ` · ${capText}` : ""}` : `${copy.order} ${selectedOrderId}`}
                </Text>
              </View>
            </View>

            {orderRead.state.status === "loading" ? <Text style={styles.info}>{copy.loadingOrder}</Text> : null}
            {fulfillments.length > 1 ? (
              <View style={styles.card}>
                <Text style={styles.sectionHeading}>{copy.chooseFulfillment}</Text>
                <View style={styles.types}>{fulfillments.map(item => <CompactChip key={item.id} label={item.storeName} selected={selectedFulfillment?.id === item.id} onPress={() => setSelectedFulfillmentId(item.id)} />)}</View>
              </View>
            ) : null}

            {controller && (existing.length > 0 || listError) ? (
              hideNewApplyForm ? (
                <View style={styles.card}>
                  <Text accessibilityRole="header" style={styles.sectionHeading}>{activeExisting ? "进行中的售后" : "历史售后记录"}</Text>
                  {listError ? <Text accessibilityRole="alert" style={styles.errorCopy}>{listError}</Text> : null}
                  {existing.map(item => (
                    <AfterSaleRequestCard
                      key={item.id}
                      item={item}
                      currency={order?.currency ?? null}
                      controller={controller}
                      onOpenDetail={target => setFocusedRequestId(target.id)}
                      onOpenChat={target => { setFocusedRequestId(target.id); setChatOpen(true); }}
                      onUpdated={value => setExisting(current => current.map(row => row.id === value.id ? value : row))}
                      onRefresh={() => refresh()}
                    />
                  ))}
                  {listCursor ? <Pressable accessibilityRole="button" disabled={reading} onPress={() => void refresh(true)} style={styles.moreButton}><Text style={styles.buttonText}>{afterSalesLifecycle.more}</Text></Pressable> : null}
                </View>
              ) : (
                <View style={styles.card}>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: historyOpen }} onPress={() => setHistoryOpen(open => !open)} style={styles.row}>
                    <Text style={styles.sectionHeading}>历史售后记录（{existing.length}）</Text>
                    <Text style={styles.chevron}>{historyOpen ? "收起 ▴" : "查看 ▾"}</Text>
                  </Pressable>
                  {historyOpen ? existing.map(item => (
                    <AfterSaleRequestCard
                      key={item.id}
                      item={item}
                      currency={order?.currency ?? null}
                      controller={controller}
                      onOpenDetail={target => setFocusedRequestId(target.id)}
                      onOpenChat={target => { setFocusedRequestId(target.id); setChatOpen(true); }}
                      onUpdated={value => setExisting(current => current.map(row => row.id === value.id ? value : row))}
                      onRefresh={() => refresh()}
                    />
                  )) : null}
                </View>
              )
            ) : null}

            {!hasLoadedList && reading && existing.length === 0 ? <Text style={styles.info}>{copy.loadingOrder}</Text> : null}

            {showNewApplyForm ? (
              <>
                <View style={styles.card}>
                  <Text accessibilityRole="header" style={styles.sectionHeading}>{copy.type}</Text>
                  <View accessibilityRole="radiogroup" style={styles.types}>
                    {availableTypeOptions.map(option => <CompactChip key={option.value} role="radio" label={option.label} selected={type === option.value} onPress={() => setType(option.value)} />)}
                  </View>
                  <View style={styles.divider} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="选择申请原因"
                    onPress={() => setReasonSheetOpen(true)}
                    style={({ pressed }) => [styles.reasonPickerRow, pressed && styles.pressed]}
                  >
                    <Text style={styles.sectionHeading}>申请原因 <Text style={styles.requiredMark}>*</Text></Text>
                    <Text style={[styles.reasonValue, !reason && styles.reasonPlaceholder]}>{reason || "请选择 ›"}</Text>
                  </Pressable>
                </View>

                <View testID="after-sale-evidence-card" style={styles.card}>
                  <View style={styles.row}>
                    <Text accessibilityRole="header" style={styles.sectionHeading}>
                      上传图片凭证 {photoRequired ? <Text style={styles.requiredMark}>*</Text> : null}
                    </Text>
                    <View style={[styles.photoBadge, photoRequired ? styles.photoBadgeRequired : styles.photoBadgeOptional]}>
                      <Text style={[styles.photoBadgeText, photoRequired ? styles.photoBadgeTextRequired : styles.photoBadgeTextOptional]}>
                        {photoRequired ? "必填" : "选填（未发货免传）"}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.caption}>
                    {photoRequired ? `清晰拍摄商品问题、吊牌或包装，最多 ${MAX_EVIDENCE_PHOTOS} 张` : "未发货前取消退款可免传图片凭证"}
                  </Text>
                  <View style={styles.photoGrid}>
                    {evidenceItems.map((entry, index) => (
                      <View key={`${entry.file.uri}:${index}`} style={styles.photoTile}>
                        <OutlineIcon name="image" size={18} color={colors.ink} />
                        <Text numberOfLines={1} style={styles.photoName}>{entry.file.name}</Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`移除图片 ${entry.file.name}`}
                          onPress={() => setEvidenceItems(current => current.filter((_, i) => i !== index))}
                          style={styles.removePhoto}
                        >
                          <Text style={styles.removePhotoText}>×</Text>
                        </Pressable>
                      </View>
                    ))}
                    {evidenceItems.length < MAX_EVIDENCE_PHOTOS ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="添加图片凭证"
                        disabled={busy || evidenceBusy}
                        onPress={() => void pickEvidencePhoto()}
                        style={({ pressed }) => [styles.addPhotoTile, pressed && styles.pressed]}
                      >
                        <OutlineIcon name="image" size={20} color={colors.muted} />
                        <Text style={styles.addPhotoLabel}>添加照片 ({evidenceItems.length}/{MAX_EVIDENCE_PHOTOS})</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                <View style={styles.card}>
                  <Text style={styles.sectionHeading}>补充说明 <Text style={styles.optionalTag}>选填</Text></Text>
                  <TextInput
                    accessibilityLabel={copy.description}
                    multiline
                    textAlignVertical="top"
                    placeholder={copy.descriptionPlaceholder}
                    placeholderTextColor={colors.muted}
                    maxLength={300}
                    value={description}
                    onChangeText={setDescription}
                    style={styles.description}
                  />
                  <Text style={styles.count}>{description.length}/300</Text>
                </View>
              </>
            ) : null}

            {feedback ? <View accessibilityRole="alert" style={[styles.feedback, feedback.kind === "error" ? styles.error : styles.success]}><Text style={styles.feedbackText}>{feedback.message}</Text></View> : null}
          </ScrollView>

          {showNewApplyForm ? (
            <View style={styles.footer}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: submitDisabled }}
                disabled={submitDisabled}
                onPress={() => void submit()}
                style={[styles.submit, submitDisabled && styles.disabled]}
              >
                <Text style={styles.submitText}>{submitLabel}</Text>
              </Pressable>
            </View>
          ) : null}

          <ConsumerSheet title="选择申请原因" visible={reasonSheetOpen} onClose={() => setReasonSheetOpen(false)}>
            <View style={styles.reasonList}>
              {reasonOptions.map(option => {
                const selected = reasonCode === option.value;
                return (
                  <Pressable
                    key={option.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => { setReasonCode(option.value); setReasonSheetOpen(false); }}
                    style={({ pressed }) => [styles.reasonSheetItem, selected && styles.reasonSheetItemSelected, pressed && styles.pressed]}
                  >
                    <Text style={[styles.reasonSheetText, selected && styles.reasonSheetTextSelected]}>{option.label}</Text>
                    {selected ? <Text style={styles.reasonCheck}>✓</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          </ConsumerSheet>
        </>
      )}
    </View>
  );
}

function orderStatusTone(status: CommerceOrderSummary["status"]): string {
  if (status === "paid" || status === "processing") return colors.teal;
  if (status === "shipped") return colors.info;
  if (status === "completed") return colors.ink;
  return colors.muted;
}

function OrderSelector({ orders, loading, error, hasMore, onLoadMore, onRetry, onSelect }: {
  readonly orders: readonly CommerceOrderSummary[]; readonly loading: boolean; readonly error: string | null;
  readonly hasMore: boolean; readonly onLoadMore: () => void; readonly onRetry: () => void; readonly onSelect: (id: string) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.selector} showsVerticalScrollIndicator={false}>
      {orders.map(order => (
        <Pressable key={order.id} accessibilityRole="button" onPress={() => onSelect(order.id)} style={({ pressed }) => [styles.orderOptionCard, pressed && styles.pressed]}>
          <View style={styles.optionTop}>
            <Text style={styles.caption}>{formatCommerceDate(order.createdAt)}</Text>
            <Text style={[styles.optionStatus, { color: orderStatusTone(order.status) }]}>{commerceOrderStatusLabel[order.status]}</Text>
          </View>
          <View style={styles.optionMid}>
            {order.firstItem?.productImage ? <RemoteImage uri={order.firstItem.productImage} label={order.firstItem.productName} usage="thumbnail" resizeMode="cover" style={styles.optionThumb} /> : <View style={styles.optionThumb} />}
            <View style={styles.orderCopy}>
              <Text numberOfLines={2} style={styles.orderTitle}>{order.firstItem?.productName ?? order.number}</Text>
              <Text style={styles.caption}>{order.itemCount > 1 ? `共 ${order.itemCount} 件商品` : "共 1 件"}</Text>
            </View>
            <View style={styles.optionPriceCol}>
              <Text style={styles.optionPrice}>{formatMoney(order.total, order.currency)}</Text>
              <Text style={styles.caption}>实付</Text>
            </View>
          </View>
          <View style={styles.optionFoot}>
            <Text style={styles.caption}>单号 {order.number.slice(-8)}</Text>
            <View style={styles.applyPill}><Text style={styles.applyPillText}>申请售后</Text></View>
          </View>
        </Pressable>
      ))}
      {loading ? <Text style={styles.info}>{copy.loadingOrder}</Text> : null}
      {error ? <View accessibilityRole="alert" style={styles.emptyBox}><Text style={styles.emptyTitle}>{error}</Text><Pressable accessibilityRole="button" onPress={onRetry} style={styles.retryPill}><Text style={styles.applyPillText}>重新读取</Text></Pressable></View> : null}
      {!loading && !error && hasMore ? <Pressable accessibilityRole="button" onPress={onLoadMore} style={styles.loadMore}><Text style={styles.info}>加载更多订单</Text></Pressable> : null}
      {!loading && !error && !hasMore && orders.length === 0 ? <View style={styles.emptyBox}><Text style={styles.emptyTitle}>{copy.noEligibleOrder}</Text></View> : null}
    </ScrollView>
  );
}

function RecordsList({ records, loading, error, hasMore, onLoadMore, onOpen }: {
  readonly records: readonly AfterSaleRequest[]; readonly loading: boolean; readonly error: string | null;
  readonly hasMore: boolean; readonly onLoadMore: () => void; readonly onOpen: (item: AfterSaleRequest) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.selector} showsVerticalScrollIndicator={false}>
      {error ? <View accessibilityRole="alert" style={[styles.feedback, styles.error]}><Text style={styles.feedbackText}>{error}</Text></View> : null}
      {loading && !records.length ? <Text style={styles.info}>{copy.loadingOrder}</Text> : records.length ? records.map(item => (
        <Pressable key={item.id} accessibilityRole="button" onPress={() => onOpen(item)} style={({ pressed }) => [styles.orderOptionCard, pressed && styles.pressed]}>
          <View style={styles.optionTop}>
            <Text style={styles.caption}>售后单 {item.request_no}</Text>
            <Text style={[styles.optionStatus, { color: item.status === "refund_confirmed" || item.status === "resolved" ? colors.teal : item.status === "merchant_rejected" || item.status === "rejected" ? colors.rose : colors.ink }]}>{afterSalesLifecycle.status[item.status]}</Text>
          </View>
          <View style={styles.recordMid}>
            <Text numberOfLines={2} style={styles.orderTitle}>{typeLabels[item.request_type] ?? copy.title} · {formatMoney(item.requested_amount, "CNY")}</Text>
            <Text numberOfLines={1} style={styles.caption}>{item.reason}</Text>
          </View>
          <View style={styles.optionFoot}>
            <Text style={styles.caption}>{formatCommerceDate(item.updated_at)}</Text>
            <View style={styles.applyPill}><Text style={styles.applyPillText}>查看进度</Text></View>
          </View>
        </Pressable>
      )) : !loading && !error ? <View style={styles.emptyBox}><Text style={styles.emptyTitle}>{afterSalesLifecycle.noRequests}</Text></View> : null}
      {hasMore ? <Pressable accessibilityRole="button" disabled={loading} onPress={onLoadMore} style={styles.moreButton}><Text style={styles.buttonText}>{loading ? copy.refreshing : afterSalesLifecycle.more}</Text></Pressable> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  entryTabs: { height: 46, flexDirection: "row", alignItems: "center", gap: 24, paddingHorizontal: spacing.md, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  entryTab: { minHeight: touchTargets.minimum, justifyContent: "center", alignItems: "center", position: "relative" },
  entryTabText: { ...typography.body, color: colors.muted, fontWeight: "600" },
  entryTabTextActive: { color: colors.ink, fontWeight: "800" },
  entryTabLine: { position: "absolute", bottom: 0, width: 22, height: 2.5, borderRadius: 2, backgroundColor: colors.ink },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  selector: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  orderSummaryCard: { padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  summaryThumb: { width: 52, height: 52, borderRadius: radii.xs, backgroundColor: colors.softFill },
  orderSummaryCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  card: { padding: spacing.md, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, gap: spacing.xs },
  sectionHeading: { ...typography.body, color: colors.ink, fontWeight: "800" },
  requiredMark: { color: colors.rose },
  optionalTag: { ...typography.caption, color: colors.muted, fontWeight: "500" },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: spacing.xs },
  types: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  reasonPickerRow: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  reasonValue: { ...typography.body, color: colors.ink, fontWeight: "700" },
  reasonPlaceholder: { color: colors.muted, fontWeight: "500" },
  reasonList: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, gap: spacing.xs },
  reasonSheetItem: { minHeight: touchTargets.minimum, borderRadius: radii.sm, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.raisedSurface },
  reasonSheetItemSelected: { backgroundColor: colors.softFill, borderWidth: 1, borderColor: colors.ink },
  reasonSheetText: { ...typography.body, color: colors.ink },
  reasonSheetTextSelected: { fontWeight: "800" },
  reasonCheck: { ...typography.body, color: colors.ink, fontWeight: "900" },
  photoBadge: { borderRadius: radii.xs, paddingHorizontal: spacing.xs, paddingVertical: 2 },
  photoBadgeRequired: { backgroundColor: colors.roseSoft },
  photoBadgeOptional: { backgroundColor: colors.softFill },
  photoBadgeText: { ...typography.caption, fontWeight: "700" },
  photoBadgeTextRequired: { color: colors.rose },
  photoBadgeTextOptional: { color: colors.muted },
  photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xxs },
  photoTile: { minHeight: 54, minWidth: 96, maxWidth: "48%", borderRadius: radii.sm, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  photoName: { flex: 1, ...typography.caption, color: colors.ink, fontWeight: "600" },
  removePhoto: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  removePhotoText: { fontSize: 14, lineHeight: 16, fontWeight: "800", color: colors.muted },
  addPhotoTile: { minHeight: 54, flexGrow: 1, minWidth: 132, borderRadius: radii.sm, borderWidth: 1, borderStyle: "dashed", borderColor: colors.strongLine, backgroundColor: colors.raisedSurface, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs },
  addPhotoLabel: { ...typography.caption, color: colors.secondaryInk, fontWeight: "700" },
  description: { minHeight: 72, ...typography.body, color: colors.ink, paddingVertical: spacing.xs },
  count: { ...typography.caption, textAlign: "right", color: colors.muted },
  errorCopy: { ...typography.small, color: colors.rose },
  orderOptionCard: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  optionTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: spacing.xs, marginBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  optionStatus: { ...typography.small, fontWeight: "700" },
  optionMid: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  optionThumb: { width: 64, height: 64, borderRadius: radii.xs, backgroundColor: colors.softFill },
  orderCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  orderTitle: { ...typography.body, color: colors.ink, fontWeight: "700" },
  optionPriceCol: { alignItems: "flex-end", flexShrink: 0 },
  optionPrice: { fontSize: 15, lineHeight: 20, fontWeight: "800", color: colors.ink },
  optionFoot: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  applyPill: { minHeight: 30, borderRadius: radii.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  retryPill: { marginTop: spacing.sm, minHeight: touchTargets.minimum, borderRadius: radii.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  loadMore: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  applyPillText: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  recordMid: { gap: spacing.xxs },
  emptyBox: { minHeight: 220, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  emptyTitle: { ...typography.body, color: colors.muted, fontWeight: "600" },
  caption: { ...typography.caption, color: colors.muted },
  info: { ...typography.body, color: colors.muted, textAlign: "center", padding: spacing.md },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  feedback: { borderRadius: radii.sm, padding: spacing.md },
  success: { backgroundColor: colors.softFill },
  error: { backgroundColor: colors.roseSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.rose },
  feedbackText: { ...typography.small, color: colors.ink },
  footer: { padding: spacing.md, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  submit: { minHeight: touchTargets.minimum, borderRadius: radii.xs, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  disabled: { backgroundColor: colors.subduedFill },
  moreButton: { minHeight: touchTargets.minimum, borderRadius: radii.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  buttonText: { ...typography.label, color: colors.ink },
  submitText: { ...typography.label, color: colors.inverse },
  chevron: { ...typography.caption, color: colors.muted, fontWeight: "600" },
  pressed: { opacity: 0.65 },
});
