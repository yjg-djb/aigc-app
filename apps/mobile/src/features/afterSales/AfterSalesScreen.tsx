import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useCommerceOrder, useCommerceOrders } from "../commerce/useCommerceReads.ts";
import { afterSaleAvailable, commerceOrderStatusLabel, formatCommerceDate } from "../../shared/commerce/commercePresentation.ts";
import type { CommerceOrderFulfillment, CommerceOrderSummary } from "../../shared/commerce/commerceTypes.ts";
import { createMobileAfterSaleApplication, listAccountAfterSales } from "../../shared/afterSales/afterSalesRepository.ts";
import { AfterSaleClientError, type AfterSaleRequest, type AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { consumerPages } from "../../shared/messages/consumerPages";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { CompactChip } from "../../shared/ui/CompactChip";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { AfterSaleRequestCard } from "./AfterSaleRequestCard.tsx";
import { afterSalesLifecycle } from "../../shared/messages/afterSales.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { pickAlbumFile, readAlbumImageBytes, type AlbumFile } from "../../platform/media/materials/albumPicker.ts";
import { formatMoney } from "../../shared/commerce/money.ts";

const copy = consumerPages.afterSales;
const emptyOrderId = "00000000-0000-4000-8000-000000000000";
const emptyFulfillments: readonly CommerceOrderFulfillment[] = [];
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
// Each label is at least four characters: the server requires a reason of that length.
const reasonOptions: readonly { readonly value: string; readonly label: string }[] = [
  { value: "no_longer_needed", label: "不想要了" }, { value: "size_mismatch", label: "尺码不合适" },
  { value: "quality_issue", label: "质量问题" }, { value: "not_as_described", label: "与描述不符" },
  { value: "wrong_item", label: "商家发错货" }, { value: "not_received", label: "未收到货" }, { value: "other", label: "其他原因" },
];
const typeLabels: Readonly<Record<AfterSaleType, string>> = {
  cancel_refund: "取消退款",
  refund_only: copy.refund,
  return_refund: copy.returnRefund,
  exchange: copy.exchange,
  reship: copy.replace,
};

type Props = { readonly orderId: string; readonly requestId?: string; readonly onBack: () => void };

export function AfterSalesScreen({ orderId, requestId, onBack }: Props) {
  const session = useMobileSession();
  return <AfterSalesSessionScreen key={(session.sessionBinding ?? "signed-out") + ":" + orderId + ":" + (requestId ?? "")} orderId={orderId} requestId={requestId} onBack={onBack} />;
}

function AfterSalesSessionScreen({ orderId, requestId, onBack }: Props) {
  const [selected, setSelected] = useState<{ orderId: string; requestId?: string }>({ orderId, requestId });
  return (
    <AfterSalesOrderScreen
      key={`${selected.orderId}:${selected.requestId ?? ""}`}
      orderId={selected.orderId}
      requestId={selected.requestId}
      onBack={() => {
        if (!orderId && selected.orderId) setSelected({ orderId: "", requestId: undefined });
        else if (!requestId && selected.requestId) setSelected({ orderId: selected.orderId, requestId: undefined });
        else onBack();
      }}
      onSelectOrder={(nextOrderId, nextRequestId) => setSelected({ orderId: nextOrderId, requestId: nextRequestId })}
    />
  );
}

function AfterSalesOrderScreen({ orderId, requestId, onBack, onSelectOrder }: Props & { readonly onSelectOrder: (id: string, reqId?: string) => void }) {
  const session = useMobileSession();
  const gate = useScreenRequestGate();
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [selectedOrderId, setSelectedOrderId] = useState(orderId);
  const [focusedRequestId, setFocusedRequestId] = useState<string | undefined>(requestId);
  const activeOrderId = selectedOrderId || emptyOrderId;
  const [selectedFulfillmentId, setSelectedFulfillmentId] = useState<string | null>(null);
  const [typeChoice, setTypeChoice] = useState<{ readonly fulfillmentId: string | null; readonly value: AfterSaleType } | null>(null);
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

  // Entry screen ("可申请订单" | "售后记录") state
  const [entryTab, setEntryTab] = useState<"eligible" | "records">("eligible");
  const [allRecords, setAllRecords] = useState<readonly AfterSaleRequest[]>([]);
  const [recordsCursor, setRecordsCursor] = useState<string | null>(null);
  const [recordsBusy, setRecordsBusy] = useState(false);
  const [recordsError, setRecordsError] = useState<string | null>(null);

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
  const isUnshipped = selectedFulfillment?.status === "paid" || selectedFulfillment?.status === "processing";
  const availableTypeOptions = isUnshipped ? unshippedTypeOptions : typeOptions;
  const defaultType: AfterSaleType = isUnshipped ? "cancel_refund" : "refund_only";
  const currentFulfillmentKey = selectedFulfillment?.id ?? null;
  const type: AfterSaleType = typeChoice && typeChoice.fulfillmentId === currentFulfillmentKey && availableTypeOptions.some(opt => opt.value === typeChoice.value)
    ? typeChoice.value
    : defaultType;
  const setType = (value: AfterSaleType) => setTypeChoice({ fulfillmentId: currentFulfillmentKey, value });

  useEffect(() => { setSelectedOrderId(orderId); setFocusedRequestId(requestId); }, [orderId, requestId]);
  useEffect(() => { setSelectedFulfillmentId(fulfillments[0]?.id ?? null); }, [activeOrderId, order?.fulfillments]);

  useEffect(() => {
    if (selectedOrderId || entryTab !== "records" || !session.sessionBinding) return;
    let active = true;
    const binding = session.sessionBinding;
    setRecordsBusy(true);
    setRecordsError(null);
    void listAccountAfterSales(gate.client, binding, () => mounted.current && gate.isActive() ? binding : null)
      .then(page => { if (active) { setAllRecords(page.items); setRecordsCursor(page.next_cursor); } })
      .catch(error => { if (active) setRecordsError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure); })
      .finally(() => { if (active) setRecordsBusy(false); });
    return () => { active = false; };
  }, [selectedOrderId, entryTab, session.sessionBinding, gate.client, gate.isActive, gate.revision]);

  async function loadMoreRecords() {
    if (!recordsCursor || recordsBusy || !session.sessionBinding) return;
    const binding = session.sessionBinding;
    setRecordsBusy(true);
    setRecordsError(null);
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
    if (!controller) {
      setExisting([]);
      setEligibility(null);
      return;
    }
    let active = true;
    setReading(true);
    setListError(null);
    void (focusedRequestId ? controller.get(focusedRequestId).then(item => ({ items: [item], next_cursor: null })) : controller.list()).then(page => {
      if (active) { setExisting(page.items); setListCursor(page.next_cursor); }
    }).catch(error => {
      if (active) setListError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure);
    }).finally(() => {
      if (active) setReading(false);
    });
    return () => { active = false; };
  }, [controller, focusedRequestId, gate.revision]);

  useEffect(() => {
    if (!controller || !selectedFulfillment || focusedRequestId) {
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
  }, [controller, selectedFulfillment?.id, order?.currency, gate.revision, focusedRequestId]);

  async function refresh(older = false) {
    if (!controller) return;
    setReading(true);
    setListError(null);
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
    if (focusedRequestId && !requestId) {
      setFocusedRequestId(undefined);
      setFeedback(null);
      return;
    }
    if (!orderId && selectedOrderId) {
      setSelectedOrderId("");
      setFocusedRequestId(undefined);
      setFeedback(null);
      return;
    }
    onBack();
  };

  const submit = async () => {
    if (!controller || !selectedFulfillment || !reasonCode || busy) return;
    if (!eligibility?.eligible && (type === "cancel_refund" || type === "refund_only" || type === "return_refund")) {
      setFeedback({ kind: "error", message: eligibility?.message ?? copy.eligibilityUnavailable });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const value = await controller.submit({
        fulfillmentId: selectedFulfillment.id,
        requestType: type,
        reason: reason + (description.trim() ? "：" + description.trim() : ""),
        reasonCode: reasonCode ?? "other",
      });
      if (!mounted.current) return;
      setExisting(current => [value, ...current.filter(item => item.id !== value.id)]);
      if (evidenceFile) {
        setEvidenceBusy(true);
        try {
          const bytes = await readAlbumImageBytes(evidenceFile);
          await controller.uploadEvidence(value.id, bytes, evidenceFile.contentType as "image/jpeg" | "image/png" | "image/webp", evidenceFile.name);
          bytes.fill(0);
          setEvidenceFile(null);
          setFeedback({ kind: "success", message: copy.submitSuccess });
        } catch {
          setFeedback({ kind: "error", message: afterSalesLifecycle.evidenceUploadFailed });
        } finally {
          if (mounted.current) setEvidenceBusy(false);
        }
      } else {
        setFeedback({ kind: "success", message: copy.submitSuccess });
      }
      setReasonCode(null);
      setDescription("");
      setFocusedRequestId(value.id);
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

  const focusedItem = focusedRequestId ? existing.find(item => item.id === focusedRequestId) ?? null : null;
  const isDetailMode = Boolean(selectedOrderId && focusedRequestId);
  const eligibleOrders = useMemo(
    () => (orders.state.status === "content" ? orders.state.data.items.filter(afterSaleAvailable) : []),
    [orders.state],
  );
  const nextOrdersCursor = orders.state.status === "content" ? orders.state.data.nextCursor : null;
  const hasMoreOrders = Boolean(nextOrdersCursor);
  const ordersError = orders.state.status === "offline" || orders.state.status === "error"
    ? orders.state.message
    : orders.loadMoreFailure?.message ?? null;
  const lastAutoLoadCursorRef = useRef<string | null>(null);

  // Automatically continue paging when earlier order pages contain no after-sale-eligible orders yet (e.g. 21st order is eligible).
  useEffect(() => {
    if (selectedOrderId || entryTab !== "eligible") return;
    if (!nextOrdersCursor || eligibleOrders.length > 0 || orders.loadingMore || orders.loadMoreFailure) return;
    if (lastAutoLoadCursorRef.current === nextOrdersCursor) return;
    lastAutoLoadCursorRef.current = nextOrdersCursor;
    orders.loadMore();
  }, [eligibleOrders.length, entryTab, nextOrdersCursor, orders.loadMore, orders.loadMoreFailure, orders.loadingMore, selectedOrderId]);

  const headerTitle = !selectedOrderId ? copy.title : isDetailMode ? "售后详情" : "申请售后";

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <DetailHeader
        backLabel={copy.returnOrder}
        title={headerTitle}
        onBack={handleBack}
        right={isDetailMode && controller ? (
          <Pressable accessibilityRole="button" disabled={reading} onPress={() => void refresh()} hitSlop={touchTargets.compactHeaderHitSlop} style={({ pressed }) => pressed && styles.pressed}>
            <Text style={styles.headerAction}>{reading ? copy.refreshing : "刷新"}</Text>
          </Pressable>
        ) : undefined}
      />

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
              hasMore={hasMoreOrders}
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
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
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
              onUpdated={value => setExisting(current => current.map(row => row.id === value.id ? value : row))}
              onRefresh={() => refresh()}
            />
          ) : null}
        </ScrollView>
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.orderSummaryCard}>
              {order?.items[0]?.productImage
                ? <RemoteImage uri={order.items[0].productImage} label={order.items[0].productName} usage="thumbnail" resizeMode="cover" style={styles.summaryThumb} />
                : <View style={styles.summaryThumb} />}
              <View style={styles.orderSummaryCopy}>
                <Text numberOfLines={2} style={styles.orderTitle}>
                  {order?.items[0] ? `${order.items[0].productName}${order.items.length > 1 ? ` 等 ${order.items.length} 件` : ""}` : (order?.number ?? selectedOrderId)}
                </Text>
                <Text selectable numberOfLines={1} style={styles.caption}>
                  {order ? `单号 ${order.number.slice(-8)} · 实付 ${formatMoney(order.total, order.currency)}` : `${copy.order} ${selectedOrderId}`}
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
              <View style={styles.card}>
                <View style={styles.row}>
                  <Text accessibilityRole="header" style={styles.sectionHeading}>{copy.existing}</Text>
                  <Pressable accessibilityRole="button" disabled={reading} onPress={() => void refresh()} hitSlop={touchTargets.compactHeaderHitSlop}>
                    <Text style={styles.refreshLink}>{reading ? copy.refreshing : afterSalesLifecycle.refresh}</Text>
                  </Pressable>
                </View>
                {listError ? <Text accessibilityRole="alert" style={styles.errorCopy}>{listError}</Text> : null}
                {existing.map(item => (
                  <AfterSaleRequestCard
                    key={item.id}
                    item={item}
                    currency={order?.currency ?? null}
                    controller={controller}
                    onOpenDetail={target => setFocusedRequestId(target.id)}
                    onUpdated={value => setExisting(current => current.map(row => row.id === value.id ? value : row))}
                    onRefresh={() => refresh()}
                  />
                ))}
                {listCursor ? <Pressable accessibilityRole="button" disabled={reading} onPress={() => void refresh(true)} style={styles.moreButton}><Text style={styles.buttonText}>{afterSalesLifecycle.more}</Text></Pressable> : null}
              </View>
            ) : null}

            <View style={styles.card}>
              <Text accessibilityRole="header" style={styles.sectionHeading}>{copy.type}</Text>
              <View accessibilityRole="radiogroup" style={styles.types}>
                {availableTypeOptions.map(option => <CompactChip key={option.value} role="radio" label={option.label} selected={type === option.value} onPress={() => setType(option.value)} />)}
              </View>
              <View style={styles.divider} />
              <Text accessibilityRole="header" style={styles.sectionHeading}>{copy.reason}</Text>
              <View accessibilityRole="radiogroup" style={styles.types}>
                {reasonOptions.map(option => <CompactChip key={option.value} role="radio" label={option.label} selected={reasonCode === option.value} onPress={() => setReasonCode(option.value)} />)}
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionHeading}>{copy.description}</Text>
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
              <View style={styles.divider} />
              <Pressable
                accessibilityRole="button"
                disabled={busy || evidenceBusy}
                onPress={() => void pickAlbumFile(true).then(value => { if (mounted.current && value) setEvidenceFile(value); }).catch(error => { if (mounted.current) setFeedback({ kind: "error", message: error instanceof Error ? error.message : afterSalesLifecycle.evidenceUploadFailed }); })}
                style={({ pressed }) => [styles.evidenceRow, pressed && styles.pressed]}
              >
                <OutlineIcon name="image" size={20} color={colors.muted} />
                <Text numberOfLines={1} style={styles.evidenceLabel}>{evidenceFile?.name ?? afterSalesLifecycle.chooseEvidence}</Text>
                <Text style={styles.chevron}>{evidenceBusy ? afterSalesLifecycle.uploadingEvidence : "选择 ›"}</Text>
              </Pressable>
            </View>

            <View style={styles.card}>
              <View style={styles.row}>
                <Text style={styles.sectionHeading}>{copy.refundable}</Text>
                <Text style={styles.amountValue}>{eligibility?.available == null ? (controller ? copy.amountUnavailable : "—") : formatMoney(eligibility.available, eligibility.currency)}</Text>
              </View>
              {controller && eligibility && !eligibility.eligible ? <Text style={styles.caption}>{copy.eligibilityUnavailable}</Text> : null}
            </View>

            {feedback ? <View accessibilityRole="alert" style={[styles.feedback, feedback.kind === "error" ? styles.error : styles.success]}><Text style={styles.feedbackText}>{feedback.message}</Text></View> : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || evidenceBusy || !controller || !selectedFulfillment || !reasonCode }}
              disabled={busy || evidenceBusy || !controller || !selectedFulfillment || !reasonCode}
              onPress={() => void submit()}
              style={[styles.submit, (busy || evidenceBusy || !controller || !selectedFulfillment || !reasonCode) && styles.disabled]}
            >
              <Text style={styles.submitText}>{busy ? copy.submitting : evidenceBusy ? afterSalesLifecycle.uploadingEvidence : controller ? copy.submitUnavailable : "暂不可提交"}</Text>
            </Pressable>
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  );
}

function orderStatusTone(status: CommerceOrderSummary["status"]): string {
  if (status === "paid" || status === "processing") return colors.teal;
  if (status === "shipped") return colors.info;
  if (status === "completed") return colors.ink;
  return colors.muted;
}

function OrderSelector({ orders, loading, error, hasMore, onLoadMore, onRetry, onSelect }: {
  readonly orders: readonly CommerceOrderSummary[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
  readonly onRetry: () => void;
  readonly onSelect: (id: string) => void;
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
            {order.firstItem?.productImage
              ? <RemoteImage uri={order.firstItem.productImage} label={order.firstItem.productName} usage="thumbnail" resizeMode="cover" style={styles.optionThumb} />
              : <View style={styles.optionThumb} />}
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
      {error ? (
        <View accessibilityRole="alert" style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.retryPill, pressed && styles.pressed]}>
            <Text style={styles.applyPillText}>重新读取</Text>
          </Pressable>
        </View>
      ) : null}
      {!loading && !error && hasMore ? (
        <Pressable accessibilityRole="button" onPress={onLoadMore} style={({ pressed }) => [styles.loadMore, pressed && styles.pressed]}>
          <Text style={styles.info}>加载更多订单</Text>
        </Pressable>
      ) : null}
      {!loading && !error && !hasMore && orders.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>{copy.noEligibleOrder}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

function RecordsList({ records, loading, error, hasMore, onLoadMore, onOpen }: {
  readonly records: readonly AfterSaleRequest[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly hasMore: boolean;
  readonly onLoadMore: () => void;
  readonly onOpen: (item: AfterSaleRequest) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.selector} showsVerticalScrollIndicator={false}>
      {error ? <View accessibilityRole="alert" style={[styles.feedback, styles.error]}><Text style={styles.feedbackText}>{error}</Text></View> : null}
      {loading && !records.length ? <Text style={styles.info}>{copy.loadingOrder}</Text> : records.length ? records.map(item => (
        <Pressable key={item.id} accessibilityRole="button" onPress={() => onOpen(item)} style={({ pressed }) => [styles.orderOptionCard, pressed && styles.pressed]}>
          <View style={styles.optionTop}>
            <Text style={styles.caption}>售后单 {item.request_no}</Text>
            <Text style={[styles.optionStatus, { color: item.status === "refund_confirmed" || item.status === "resolved" ? colors.teal : item.status === "merchant_rejected" || item.status === "rejected" ? colors.rose : colors.ink }]}>
              {afterSalesLifecycle.status[item.status]}
            </Text>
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
      )) : !loading && !error ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>{afterSalesLifecycle.noRequests}</Text>
        </View>
      ) : null}
      {hasMore ? (
        <Pressable accessibilityRole="button" disabled={loading} onPress={onLoadMore} style={styles.moreButton}>
          <Text style={styles.buttonText}>{loading ? copy.refreshing : afterSalesLifecycle.more}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  headerAction: { ...typography.small, color: colors.ink, fontWeight: "700" },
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
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: spacing.xs },
  types: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  description: { minHeight: 76, ...typography.body, color: colors.ink, paddingVertical: spacing.xs },
  count: { ...typography.caption, textAlign: "right", color: colors.muted },
  evidenceRow: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  evidenceLabel: { flex: 1, ...typography.small, color: colors.secondaryInk, fontWeight: "600" },
  amountValue: { ...typography.heading, color: colors.ink },
  refreshLink: { ...typography.caption, color: colors.muted, fontWeight: "600" },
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
