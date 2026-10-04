import { useLayoutEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createDesignerOrderClient, type DesignerIntent, type DesignerOrderInput, type DesignerRecent, type DesignerOrderReview } from "../../shared/commerce/designerOrderClient.ts";
import type { CommerceAddress } from "../../shared/commerce/commerceTypes.ts";
import type { PurchaseQuote } from "../../shared/ai/designerPurchaseClient.ts";
import { designerOrderCopy as copy } from "../../shared/messages/designerPurchase.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { createDesignerCartClient, type DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { confirmedProductCopy as productCopy } from "../../shared/messages/confirmedProduct.ts";

type Pending = { input: DesignerOrderInput; address: CommerceAddress; quote: PurchaseQuote };
function isSelectionRejected(error: unknown): boolean {
  if (!(error instanceof MobileApiError) || error.kind !== "server") return false;
  if (error.code === "ADDRESS_INPUT_INVALID") return error.status === 400;
  return error.status === 409 && ["AI_DESIGNER_PURCHASE_QUOTE_CHANGED", "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE",
    "AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE", "AI_DESIGNER_PURCHASE_VARIANT_UNAVAILABLE", "AI_DESIGNER_PURCHASE_VARIANT_REQUIRED",
    "AI_DESIGNER_ORDER_INTENT_ADDRESS_UNAVAILABLE"].includes(error.code);
}
function needsSelectionRevalidation(error: unknown): boolean {
  return isSelectionRejected(error) || error instanceof MobileApiError && error.kind === "server" && error.status === 409
    && ["AI_DESIGNER_ORDER_ADDRESS_UNAVAILABLE", "AI_DESIGNER_ORDER_STOCK_SHORTAGE"].includes(error.code);
}
/** Server history is read first; recovered orders need a fresh review before commit. */
export function DesignerOrderPanel({ binding, quote, onLock, onReset, onOpenOrder, cartItem, autoLoad = false }: { binding: string; quote: PurchaseQuote | null; onLock: () => void; onReset?: () => void; onOpenOrder?: (id: string) => void; cartItem?: DesignerCartItem; autoLoad?: boolean }) {
  const { active: focused, revision, client: apiClient, isActive } = useScreenRequestGate(), epoch = useRef(0), flight = useRef(false), pending = useRef<Pending | null>(null);
  const [addresses, setAddresses] = useState<readonly CommerceAddress[]>([]), [addressId, setAddressId] = useState<string | null>(null);
  const [history, setHistory] = useState<readonly DesignerRecent[]>([]), [cursor, setCursor] = useState<string | null>(null), [checked, setChecked] = useState(false);
  const [intent, setIntent] = useState<DesignerIntent | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [captured, setCaptured] = useState<Pending | null>(null), [uncertain, setUncertain] = useState(false);
  const [restoredKey, setRestoredKey] = useState<string | null>(null), [review, setReview] = useState<DesignerOrderReview | null>(null);
  const [cartCleanupFailed, setCartCleanupFailed] = useState(false);
  const cleanupIntent = useRef<{ orderId: string; key: string } | null>(null);
  const scope = `${binding}:${focused}:${revision}`, [observed, setObserved] = useState(scope);
  if (scope !== observed) { setObserved(scope); setBusy(false); setChecked(false); setIntent(null); setUncertain(true); setReview(null); }
  useLayoutEffect(() => { const counter = epoch; counter.current++; flight.current = false;
    return () => { counter.current++; }; }, [scope]);
  async function run(operation: "load" | "older" | "prepare" | "inspect" | "commit" | "review", key?: string) {
    if (!isActive() || flight.current) return;
    const ticket = ++epoch.current;
    const fence = () => { if (ticket !== epoch.current || !isActive()) throw Error("DESIGNER_ORDER_SCOPE_CHANGED"); };
    const client = createDesignerOrderClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    flight.current = true; setBusy(true); setError(false);
    let firstPrepare = false, invalidationKey: string | null = null;
    const resetSelection = () => {
      if (!onReset) return false;
      pending.current = null; setCaptured(null); setIntent(null); setReview(null); setRestoredKey(null); setUncertain(false);
      setChecked(false); setAddresses([]); setAddressId(null); setHistory([]); setCursor(null);
      onReset(); return true;
    };
    const accept = (result: DesignerIntent | null) => {
      // Only a server terminal receipt closes an admitted/unknown request. A
      // missing GET result or local deadline never grants a replacement key.
      if ((result?.state === "expired" || result?.state === "invalidated") && resetSelection()) return;
      setIntent(result); setUncertain(false);
    };
    try {
      if (operation === "load" || operation === "older") {
        setChecked(false);
        const page = await client.recent(operation === "older" ? cursor ?? undefined : undefined);
        const nextAddresses = await client.addresses(); fence();
        const rows = operation === "older" ? [...history, ...page.items] : page.items;
        setHistory(rows); setCursor(page.nextKey); setAddresses(nextAddresses); setAddressId(nextAddresses.find(row => row.isDefault)?.id ?? nextAddresses[0]?.id ?? null);
        setChecked(!page.hasMore && !rows.some(row => row.state === "prepared"));
      } else if (operation === "prepare") {
        if (!pending.current) {
          const address = addresses.find(row => row.id === addressId);
          if (!checked || !quote || !address) return;
          const line = { designVersionId: quote.designVersionId, variantId: quote.variantId, quantity: quote.quantity, expectedQuoteVersion: quote.quoteVersion };
          const body = { addressId: address.id, note: "", lines: [line] };
          const input = { ...body, idempotencyKey: createSessionBoundIdempotencyKey(binding, "commerce-order-create") };
          pending.current = { input, address, quote }; setCaptured(pending.current); onLock();
          firstPrepare = true;
        }
        setUncertain(true); const result = await client.prepare(pending.current.input); fence(); accept(result);
      } else if (operation === "review") {
        const target = restoredKey ?? key; if (!target) return;
        setRestoredKey(target); setReview(null); setIntent(null); onLock();
        invalidationKey = target;
        const result = await client.review(target); fence(); setReview(result.review); accept(result.intent);
      } else if (operation === "inspect") {
        const target = pending.current?.input.idempotencyKey ?? key; if (!target) return;
        const result = await client.inspect(target); fence(); accept(result);
      } else {
        if (restoredKey) {
          if (!review || uncertain || intent?.state !== "prepared" || review.idempotencyKey !== restoredKey) return;
          const version = review.reviewVersion; setUncertain(true); setReview(null);
          invalidationKey = restoredKey;
          const result = await client.commit(restoredKey, version); fence(); accept(result); return;
        }
        const current = pending.current;
        if (!current || uncertain || intent?.state !== "prepared" || intent.idempotencyKey !== current.input.idempotencyKey) return;
        invalidationKey = current.input.idempotencyKey;
        setUncertain(true); const result = await client.commit(current.input.idempotencyKey); fence(); accept(result);
      }
    } catch (failure) {
      if (ticket === epoch.current && isActive()) {
        // These exact first-attempt rejections occur before intent insertion.
        // A retry may follow a lost receipt, so it must keep its original key.
        if (firstPrepare && isSelectionRejected(failure) && resetSelection()) return;
        if (invalidationKey && needsSelectionRevalidation(failure)) {
          // An explicit commit/review may request server revalidation. The error
          // itself cannot close the original key; a lost receipt stays uncertain.
          setUncertain(true);
          try { const result = await client.invalidate(invalidationKey); fence(); accept(result); }
          catch { if (ticket === epoch.current && isActive()) setError(true); }
        } else setError(true);
      }
    }
    finally { if (ticket === epoch.current) { flight.current = false; setBusy(false); } }
  }
  const runLatest = useRef(run);
  useLayoutEffect(() => { runLatest.current = run; });
  useLayoutEffect(() => { if (autoLoad && focused) void runLatest.current("load"); }, [autoLoad, focused, scope]);
  useLayoutEffect(() => {
    const orderId = intent?.order?.orderId;
    if (!orderId || !cartItem || !captured || captured.quote.designVersionId !== cartItem.designVersionId || captured.quote.variantId !== cartItem.variantId || captured.quote.quantity !== cartItem.quantity || !focused) return;
    let active = true;
    if (cleanupIntent.current?.orderId !== orderId) cleanupIntent.current = { orderId, key: createSessionBoundIdempotencyKey(binding, "commerce-cart-delete") };
    const fence = () => { if (!active || !isActive()) throw Error("ORDER_CART_SCOPE_CHANGED"); };
    const client = createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    void client.remove(cartItem, cleanupIntent.current.key).catch(() => { if (active && isActive()) setCartCleanupFailed(true); });
    return () => { active = false; };
  }, [intent?.order?.orderId, cartItem, captured, binding, focused, apiClient, isActive]);
  const disabled = busy || !focused;
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.body}>{copy.title}</Text>
    {restoredKey ? <>
      <Text selectable style={styles.body}>{copy.reference} {restoredKey}</Text>
      <Action label={copy.review} disabled={disabled} onPress={() => void run("review")} />
      {review ? <>
        <Text style={styles.body}>{review.address.recipient} · {review.address.phone} · {review.address.province}{review.address.city}{review.address.district}{review.address.detail}</Text>
        {review.lines.map(line => <View key={`${line.designVersionId}:${line.variantId}`}>
          <Text style={styles.body}>{line.productName} · {line.variantName ?? copy.standard} · {line.quantity}{copy.units} · ¥{(line.totalMinor / 100).toFixed(2)}</Text>
          <Text selectable style={styles.body}>{copy.designVersion} {line.designVersionId}</Text>
        </View>)}
        {review.note ? <Text style={styles.body}>{review.note}</Text> : null}
        <Text style={styles.body}>{copy.total} ¥{(review.totalMinor / 100).toFixed(2)}</Text>
        <Action label={copy.commit} disabled={disabled || uncertain || intent?.state !== "prepared"} onPress={() => void run("commit")} />
      </> : null}
    </> : !captured ? <>
      <Action label={copy.load} disabled={disabled} onPress={() => void run("load")} />
      {cursor ? <Action label={copy.older} disabled={disabled} onPress={() => void run("older")} /> : null}
      {history.some(row => row.state === "prepared") ? <Text style={styles.body}>{copy.historicPending}</Text> : null}
      {history.map(row => <Action key={row.idempotencyKey} label={`${row.state === "prepared" ? copy.review : copy.inspect} ${row.idempotencyKey}`} disabled={disabled} onPress={() => void run(row.state === "prepared" ? "review" : "inspect", row.idempotencyKey)} />)}
      {checked && !addresses.length ? <Text style={styles.body}>{copy.noAddress}</Text> : null}
      {addresses.map(address => <Action key={address.id} label={`${address.recipient} · ${address.phone} · ${address.province}${address.city}${address.district}${address.detail}`}
        selected={addressId === address.id} disabled={disabled} onPress={() => setAddressId(address.id)} />)}
      <Action label={copy.prepare} disabled={disabled || !checked || !quote || !addressId} onPress={() => void run("prepare")} />
    </> : <>
      <Text style={styles.body}>{captured.address.recipient} · {captured.address.phone} · {captured.address.province}{captured.address.city}{captured.address.district}{captured.address.detail}</Text>
      <Text style={styles.body}>{copy.total} ¥{(captured.quote.totalMinor / 100).toFixed(2)} · {captured.quote.quantity}{copy.units}</Text>
      <Text selectable style={styles.body}>{copy.reference} {captured.input.idempotencyKey}</Text>
      <Action label={copy.inspect} disabled={disabled} onPress={() => void run("inspect")} />
      {!intent && !uncertain ? <Action label={copy.retryPrepare} disabled={disabled} onPress={() => void run("prepare")} /> : null}
      {intent?.state === "prepared" && !uncertain ? <Action label={copy.commit} disabled={disabled} onPress={() => void run("commit")} /> : null}
    </>}
    {busy ? <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.busy}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={styles.body}>{copy.error}</Text> : null}
    {(captured || restoredKey) && uncertain ? <Text style={styles.body}>{copy.uncertain}</Text> : null}
    {intent?.state === "expired" ? <Text style={styles.body}>{copy.expired}</Text> : null}
    {intent?.order ? <Text selectable accessibilityLiveRegion="polite" style={styles.body}>{copy.created} {intent.order.orderNo} · {intent.order.paymentStatus === "paid" ? copy.paid : copy.orderStatus}</Text> : null}
    {cartCleanupFailed ? <Text accessibilityRole="alert" style={styles.body}>{copy.cartCleanupFailed}</Text> : null}
    {intent?.order && onOpenOrder ? <Action label={productCopy.order} disabled={disabled} onPress={() => onOpenOrder(intent.order!.orderId)} /> : null}
    <Text style={styles.body}>{copy.paymentBoundary}</Text>
  </View>;
}
function Action({ label, onPress, disabled, selected = false }: { label: string; onPress: () => void; disabled: boolean; selected?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.action, (pressed || disabled) && styles.dim]}><Text style={styles.body}>{selected ? `✓ ${label}` : label}</Text></Pressable>;
}
const styles = StyleSheet.create({ card: { padding: spacing.md, gap: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface },
  body: { ...typography.body, color: colors.ink }, action: { minHeight: touchTargets.minimum, padding: spacing.md, justifyContent: "center", borderWidth: 1, borderColor: colors.strongLine, borderRadius: radii.sm }, dim: { opacity: 0.5 } });
