import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";

import { AfterSaleClientError, type AfterSaleRequest, type AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { pickAlbumFile, readAlbumImageBytes } from "../../platform/media/materials/albumPicker.ts";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createMobileAfterSaleApplication, listAccountAfterSales } from "../../shared/afterSales/afterSalesRepository.ts";
import { afterSaleApplyEligible } from "../../shared/commerce/commercePresentation.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import type { CommerceOrderFulfillment } from "../../shared/commerce/commerceTypes.ts";
import { afterSalesLifecycle } from "../../shared/messages/afterSales.ts";
import { consumerPages } from "../../shared/messages/consumerPages";
import { colors } from "../../shared/theme/tokens";
import { CompactChip } from "../../shared/ui/CompactChip";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet";
import { DetailHeader } from "../../shared/ui/DetailHeader";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { useCommerceOrder, useCommerceOrders } from "../commerce/useCommerceReads.ts";
import { AfterSaleChatScreen } from "./AfterSaleChatScreen.tsx";
import {
  buildPendingAfterSaleSubmit,
  clearAfterSaleDraft,
  getAfterSaleDraftSessionGeneration,
  loadAfterSaleDraft,
  persistPendingAfterSaleSubmit,
  reconcileRecoveredStagedEvidence,
  resolveAfterSaleDraftScope,
  writeAfterSaleDraft,
  type AfterSaleEvidenceDraftItem,
  type AfterSaleFormDraft,
  type AfterSalePendingSubmit,
} from "./afterSaleDraftStore.ts";
import { AfterSaleRequestCard } from "./AfterSaleRequestCard.tsx";
import { OrderSelector, RecordsList } from "./AfterSalesListViews.tsx";
import { afterSalesStyles as styles } from "./afterSalesStyles.ts";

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
  const { client: gateClient, isActive: gateIsActive, revision: gateRevision } = useScreenRequestGate();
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
  const [evidenceItems, setEvidenceItems] = useState<readonly AfterSaleEvidenceDraftItem[]>([]);
  const [dismissedStagedIds, setDismissedStagedIds] = useState<readonly string[]>([]);
  const [pendingSubmit, setPendingSubmit] = useState<AfterSalePendingSubmit | null>(null);
  const dismissedRef = useRef<readonly string[]>([]);
  useEffect(() => { dismissedRef.current = dismissedStagedIds; }, [dismissedStagedIds]);
  const [draftHydrated, setDraftHydrated] = useState<{ readonly key: string; readonly gen: number } | null>(null);
  const [draftReadError, setDraftReadError] = useState<string | null>(null);
  const [draftReloadTick, setDraftReloadTick] = useState(0);
  const draftScope = resolveAfterSaleDraftScope(session);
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
      return createMobileAfterSaleApplication(gateClient, selectedOrderId, binding, () => (gateIsActive() ? binding : null));
    } catch {
      return null;
    }
  }, [selectedOrderId, session.sessionBinding, gateClient, gateIsActive]);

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
  useEffect(() => {
    setSelectedFulfillmentId(current => (current && fulfillments.some(item => item.id === current) ? current : fulfillments[0]?.id ?? null));
  }, [activeOrderId, fulfillments]);

  useEffect(() => {
    if (selectedOrderId || entryTab !== "records" || !session.sessionBinding) return;
    let active = true;
    const binding = session.sessionBinding;
    setRecordsBusy(true); setRecordsError(null);
    void listAccountAfterSales(gateClient, binding, () => mounted.current && gateIsActive() ? binding : null)
      .then(page => { if (active) { setAllRecords(page.items); setRecordsCursor(page.next_cursor); } })
      .catch(error => { if (active) setRecordsError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure); })
      .finally(() => { if (active) setRecordsBusy(false); });
    return () => { active = false; };
  }, [selectedOrderId, entryTab, session.sessionBinding, gateClient, gateIsActive, gateRevision]);

  async function loadMoreRecords() {
    if (!recordsCursor || recordsBusy || !session.sessionBinding) return;
    const binding = session.sessionBinding;
    setRecordsBusy(true); setRecordsError(null);
    try {
      const page = await listAccountAfterSales(gateClient, binding, () => mounted.current && gateIsActive() ? binding : null, recordsCursor);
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
  }, [controller, focusedRequestId, gateRevision]);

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
  }, [controller, selectedFulfillment?.id, order?.currency, gateRevision, focusedRequestId]);

  useEffect(() => {
    const fulfillmentId = selectedFulfillment?.id ?? null;
    if (!draftScope || !fulfillmentId || focusedRequestId) return;
    let active = true;
    const scopeKey = `${draftScope}:${fulfillmentId}`;
    const startGen = getAfterSaleDraftSessionGeneration();
    setDraftHydrated(null);
    setDraftReadError(null);
    void (async () => {
      let saved: AfterSaleFormDraft | null;
      try {
        saved = await loadAfterSaleDraft(draftScope, fulfillmentId);
      } catch (readError) {
        if (!active || !mounted.current || getAfterSaleDraftSessionGeneration() !== startGen) return;
        // Preserve untouched disk state and block overwrites/new creates until recovery succeeds.
        setDraftReadError(readError instanceof Error ? readError.message : "读取本机暂存草稿失败，请重试恢复。");
        return;
      }
      if (!active || !mounted.current || getAfterSaleDraftSessionGeneration() !== startGen) return;
      const initialDismissed = saved?.dismissedStagedIds ?? [];
      const initialItems = saved?.evidenceItems ?? [];
      dismissedRef.current = initialDismissed;
      setTypeChoice(saved?.type ? { fulfillmentId, value: saved.type } : null);
      setReasonCode(saved?.reasonCode ?? null);
      setDescription(saved?.description ?? "");
      setEvidenceItems(initialItems);
      setDismissedStagedIds(initialDismissed);
      setPendingSubmit(saved?.pendingSubmit ?? null);
      setDraftReadError(null);
      setDraftHydrated({ key: scopeKey, gen: startGen });
    })();
    return () => { active = false; };
  }, [draftReloadTick, draftScope, focusedRequestId, selectedFulfillment?.id]);

  useEffect(() => {
    const fulfillmentId = selectedFulfillment?.id ?? null;
    if (!controller || typeof controller.listStagedEvidence !== "function" || !draftScope || !fulfillmentId || focusedRequestId) return;
    const scopeKey = `${draftScope}:${fulfillmentId}`;
    const readyForScope = draftHydrated?.key === scopeKey;
    if (!readyForScope && !draftReadError) return;
    let active = true;
    const expectedGen = draftHydrated?.gen ?? getAfterSaleDraftSessionGeneration();
    void controller.listStagedEvidence(fulfillmentId).then(remote => {
      if (!active || !mounted.current || getAfterSaleDraftSessionGeneration() !== expectedGen) return;
      setEvidenceItems(current => reconcileRecoveredStagedEvidence(current, remote, fulfillmentId, dismissedRef.current));
    }).catch(() => { /* best-effort read-only server recovery; keep local form & disk draft intact */ });
    return () => { active = false; };
  }, [controller, draftHydrated?.gen, draftHydrated?.key, draftReadError, draftScope, focusedRequestId, gateRevision, selectedFulfillment?.id]);

  useEffect(() => {
    const fulfillmentId = selectedFulfillment?.id ?? null;
    if (!draftScope || !fulfillmentId || focusedRequestId || draftReadError) return;
    if (!draftHydrated || draftHydrated.key !== `${draftScope}:${fulfillmentId}`) return;
    void writeAfterSaleDraft(draftScope, fulfillmentId, {
      type: typeChoice?.fulfillmentId === fulfillmentId ? typeChoice.value : null,
      reasonCode,
      description,
      evidenceItems,
      dismissedStagedIds,
      pendingSubmit,
    }, Date.now(), draftHydrated.gen);
  }, [description, dismissedStagedIds, draftHydrated, draftReadError, draftScope, evidenceItems, focusedRequestId, pendingSubmit, reasonCode, selectedFulfillment?.id, typeChoice]);

  async function refresh(older = false) {
    if (draftReadError) setDraftReloadTick(n => n + 1);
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
        setEvidenceItems(current => [...current, {
          key: `local:${value.uri}:${current.length}`,
          name: value.name,
          file: value,
          stagedId: null,
          stagedFulfillmentId: null,
        }].slice(0, MAX_EVIDENCE_PHOTOS));
      }
    } catch (error) {
      if (mounted.current) setFeedback({ kind: "error", message: error instanceof Error ? error.message : afterSalesLifecycle.evidenceUploadFailed });
    }
  }

  const submit = async () => {
    if (!controller || !selectedFulfillment || busy || evidenceBusy) return;
    const fulfillmentId = selectedFulfillment.id;
    const draftReady = !draftScope || (!draftReadError && draftHydrated?.key === `${draftScope}:${fulfillmentId}`);
    if (!draftReady) {
      setFeedback({ kind: "error", message: draftReadError ?? "正在恢复本机草稿，请稍后再试。" });
      return;
    }
    const startSessionGen = draftHydrated?.gen ?? getAfterSaleDraftSessionGeneration();
    const sessionCurrent = () => getAfterSaleDraftSessionGeneration() === startSessionGen;
    const pendingToReplay = pendingSubmit && pendingSubmit.input.fulfillmentId === fulfillmentId ? pendingSubmit : null;
    if (!pendingToReplay) {
      if (!reasonCode) return;
      if (photoRequired && evidenceItems.length === 0) {
        setFeedback({ kind: "error", message: "请先上传至少 1 张商品或包装图片凭证" });
        return;
      }
      if (!eligibility?.eligible && (type === "cancel_refund" || type === "refund_only" || type === "return_refund")) {
        setFeedback({ kind: "error", message: eligibility?.message ?? copy.eligibilityUnavailable });
        return;
      }
    }
    setBusy(true); setFeedback(null);
    const binding = session.sessionBinding;
    const workingItems = [...evidenceItems];
    const stagedIds: string[] = [];
    let currentPending = pendingToReplay;
    const persistWorkingDraft = (items: readonly AfterSaleEvidenceDraftItem[], nextPending: AfterSalePendingSubmit | null = currentPending) => {
      if (!draftScope || !sessionCurrent()) return Promise.resolve();
      return writeAfterSaleDraft(draftScope, fulfillmentId, {
        type,
        reasonCode,
        description,
        evidenceItems: items,
        dismissedStagedIds,
        pendingSubmit: nextPending,
      }, Date.now(), startSessionGen);
    };
    const adoptExistingRequest = async (items: readonly AfterSaleRequest[], found: AfterSaleRequest) => {
      if (draftScope && sessionCurrent()) await clearAfterSaleDraft(draftScope, fulfillmentId, startSessionGen);
      if (!mounted.current || !sessionCurrent()) return;
      setExisting(items);
      setPendingSubmit(null);
      setEvidenceItems([]);
      setDismissedStagedIds([]);
      setReasonCode(null);
      setDescription("");
      setFocusedRequestId(found.id);
      setFeedback({ kind: "success", message: copy.submitSuccess });
    };
    try {
      let value: AfterSaleRequest;
      if (pendingToReplay) {
        try {
          const preCheck = await controller.list();
          if (!mounted.current || !sessionCurrent()) return;
          const existingActive = preCheck.items.find(item => item.fulfillment_id === fulfillmentId && !terminalStatuses.includes(item.status));
          if (existingActive) {
            await adoptExistingRequest(preCheck.items, existingActive);
            return;
          }
        } catch { /* proceed directly to same-key replay without requiring photos or eligibility */ }
        if (!sessionCurrent()) return;
        value = await controller.submit(pendingToReplay.input, {
          idempotencyKey: pendingToReplay.idempotencyKey,
          replayPending: true,
        });
      } else {
        if (workingItems.length > 0) {
          setEvidenceBusy(true);
          try {
            for (let index = 0; index < workingItems.length; index += 1) {
              if (!sessionCurrent()) return;
              const entry = workingItems[index]!;
              if (entry.stagedId && entry.stagedFulfillmentId === fulfillmentId) {
                if (!stagedIds.includes(entry.stagedId)) stagedIds.push(entry.stagedId);
                continue;
              }
              if (!entry.file) continue;
              const bytes = await readAlbumImageBytes(entry.file);
              try {
                if (!sessionCurrent()) return;
                const staged = await controller.stageEvidence(
                  fulfillmentId,
                  bytes,
                  entry.file.contentType as "image/jpeg" | "image/png" | "image/webp",
                  entry.file.name,
                );
                if (!sessionCurrent()) return;
                workingItems[index] = {
                  key: `staged:${staged.id}`,
                  name: entry.file.name,
                  file: entry.file,
                  stagedId: staged.id,
                  stagedFulfillmentId: fulfillmentId,
                };
                if (!stagedIds.includes(staged.id)) stagedIds.push(staged.id);
                await persistWorkingDraft([...workingItems], null);
                if (mounted.current && sessionCurrent()) setEvidenceItems([...workingItems]);
              } finally {
                bytes.fill(0);
              }
            }
          } catch (stageError) {
            if (!sessionCurrent()) return;
            await persistWorkingDraft([...workingItems], null);
            if (!mounted.current || !sessionCurrent()) return;
            const stageMessage = isMobileApiError(stageError) || stageError instanceof Error
              ? stageError.message
              : afterSalesLifecycle.evidenceUploadFailed;
            setFeedback({ kind: "error", message: `${stageMessage}（已保留已选凭证，请点击重新提交）` });
            return;
          } finally {
            if (mounted.current) setEvidenceBusy(false);
          }
        }
        if (!sessionCurrent()) return;
        if (photoRequired && stagedIds.length === 0) {
          if (mounted.current) setFeedback({ kind: "error", message: "请先上传至少 1 张商品或包装图片凭证" });
          return;
        }
        const createInput = {
          fulfillmentId,
          requestType: type,
          reason: reason + (description.trim() ? "：" + description.trim() : ""),
          reasonCode: reasonCode ?? "other",
          ...(photoRequired || stagedIds.length > 0 ? { stagedEvidenceIds: stagedIds } : {}),
        };
        if (!draftScope || !binding || binding.length < 16) {
          if (mounted.current) setFeedback({ kind: "error", message: "登录状态未就绪，本次未提交，请重新进入页面后再试。" });
          return;
        }
        const idempotencyKey = createSessionBoundIdempotencyKey(binding, "after-sale-create");
        const nextPending = buildPendingAfterSaleSubmit(idempotencyKey, createInput);
        try {
          await persistPendingAfterSaleSubmit(draftScope, fulfillmentId, {
            type,
            reasonCode,
            description,
            evidenceItems: [...workingItems],
            dismissedStagedIds,
            pendingSubmit: nextPending,
          }, Date.now(), startSessionGen);
        } catch (persistError) {
          if (!mounted.current || !sessionCurrent()) return;
          const persistMsg = persistError instanceof Error ? persistError.message : "保存待确认申请记录失败，本次未提交，请稍后重试。";
          setFeedback({ kind: "error", message: persistMsg });
          return;
        }
        if (!sessionCurrent()) return;
        currentPending = nextPending;
        if (mounted.current) setPendingSubmit(nextPending);
        value = await controller.submit(nextPending.input, { idempotencyKey: nextPending.idempotencyKey });
      }
      if (draftScope && sessionCurrent()) await clearAfterSaleDraft(draftScope, fulfillmentId, startSessionGen);
      if (!mounted.current || !sessionCurrent()) return;
      setExisting(current => [value, ...current.filter(item => item.id !== value.id)]);
      setPendingSubmit(null);
      setEvidenceItems([]);
      setDismissedStagedIds([]);
      setFeedback({ kind: "success", message: copy.submitSuccess });
      setReasonCode(null); setDescription(""); setFocusedRequestId(value.id);
    } catch (error) {
      if (!mounted.current || !sessionCurrent()) return;
      const errCode = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
      const errStatus = error && typeof error === "object" && "status" in error ? Number((error as { status?: unknown }).status) : null;
      const isPendingError = error instanceof AfterSaleClientError && error.pending;
      let nextItems = workingItems;
      if (errCode === "AFTER_SALE_STAGED_EVIDENCE_EXPIRED" || errCode === "AFTER_SALE_STAGED_EVIDENCE_INVALID") {
        nextItems = workingItems
          .filter(entry => entry.file !== null)
          .map(entry => ({ ...entry, stagedId: null, stagedFulfillmentId: null }));
        setEvidenceItems(nextItems);
      }
      if (!isPendingError && errStatus !== null && [400, 401, 403, 404, 409, 410, 422].includes(errStatus)) {
        currentPending = null;
        setPendingSubmit(null);
        await persistWorkingDraft(nextItems, null);
      }
      let message = isMobileApiError(error) || error instanceof Error ? error.message : copy.submitFailure;
      if (controller) {
        setReading(true);
        try {
          const page = await controller.list();
          if (!mounted.current) return;
          const recoveredActive = page.items.find(item => item.fulfillment_id === fulfillmentId && !terminalStatuses.includes(item.status));
          if (recoveredActive) {
            await adoptExistingRequest(page.items, recoveredActive);
            return;
          }
          setExisting(page.items);
          if (isPendingError) message = copy.submitPending;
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
  const hasPendingSubmit = Boolean(pendingSubmit && selectedFulfillment && pendingSubmit.input.fulfillmentId === selectedFulfillment.id);
  const orderFullyClosed = Boolean(order?.status === "refunded" || (scopedExisting.length > 0 && eligibility?.available === 0));
  const hideNewApplyForm = Boolean(activeExisting || (orderFullyClosed && !hasPendingSubmit));
  const showNewApplyForm = !hideNewApplyForm;
  const eligibleOrders = useMemo(() => (orders.state.status === "content" ? orders.state.data.items.filter(afterSaleApplyEligible) : []), [orders.state]);
  const nextOrdersCursor = orders.state.status === "content" ? orders.state.data.nextCursor : null;
  const ordersError = orders.state.status === "offline" || orders.state.status === "error" ? orders.state.message : orders.loadMoreFailure?.message ?? null;
  const lastAutoLoadCursorRef = useRef<string | null>(null);

  useEffect(() => {
    if (!draftScope || !selectedFulfillment?.id || !activeExisting || draftReadError) return;
    if (!draftHydrated || draftHydrated.key !== `${draftScope}:${selectedFulfillment.id}`) return;
    setPendingSubmit(null);
    void clearAfterSaleDraft(draftScope, selectedFulfillment.id, draftHydrated.gen);
  }, [activeExisting, draftHydrated, draftReadError, draftScope, selectedFulfillment?.id]);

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

  const draftReadyForFulfillment = !draftScope || !selectedFulfillment
    || (!draftReadError && draftHydrated?.key === `${draftScope}:${selectedFulfillment.id}`);
  const submitDisabled = !draftReadyForFulfillment
    ? true
    : hasPendingSubmit
      ? (busy || evidenceBusy || !controller || !selectedFulfillment)
      : (busy || evidenceBusy || !controller || !selectedFulfillment || !reasonCode || (photoRequired && evidenceItems.length === 0) || (!hasLoadedList && reading));
  const submitLabel = busy ? copy.submitting
    : draftReadError ? "本地草稿待恢复，请先重试"
      : hasPendingSubmit ? "核对并继续原申请"
        : evidenceBusy ? afterSalesLifecycle.uploadingEvidence
          : !controller || !selectedFulfillment ? "暂不可提交"
            : !reasonCode ? "请先选择申请原因"
              : photoRequired && evidenceItems.length === 0 ? "请先上传图片凭证"
                : !draftReadyForFulfillment ? "正在恢复草稿…"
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
                {draftReadError ? (
                  <View accessibilityRole="alert" style={[styles.feedback, styles.error]}>
                    <Text style={styles.feedbackText}>{draftReadError}</Text>
                    <Pressable accessibilityRole="button" onPress={() => setDraftReloadTick(n => n + 1)} style={styles.retryPill}>
                      <Text style={styles.applyPillText}>重新读取本地草稿</Text>
                    </Pressable>
                  </View>
                ) : null}
                {hasPendingSubmit ? (
                  <View accessibilityRole="alert" style={[styles.feedback, styles.success]}>
                    <Text style={styles.feedbackText}>检测到上一笔待确认售后申请，无需重新上传图片，可直接点击下方按钮核对结果或继续原申请。</Text>
                  </View>
                ) : null}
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
                      <View key={`${entry.key}:${index}`} style={styles.photoTile}>
                        <OutlineIcon name="image" size={18} color={colors.ink} />
                        <Text numberOfLines={1} style={styles.photoName}>{entry.name}</Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`移除图片 ${entry.name}`}
                          onPress={() => {
                            if (entry.stagedId) {
                              setDismissedStagedIds(prev => prev.includes(entry.stagedId!) ? prev : [...prev, entry.stagedId!]);
                            }
                            setEvidenceItems(current => current.filter((_, i) => i !== index));
                          }}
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

          <ConsumerSheet fit title="选择申请原因" visible={reasonSheetOpen} onClose={() => setReasonSheetOpen(false)}>
            <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={styles.reasonList}>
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
            </ScrollView>
          </ConsumerSheet>
        </>
      )}
    </View>
  );
}
