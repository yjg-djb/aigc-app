import { presentCheckoutFailure } from "./checkoutFailure.ts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import type { CommerceReadFailure, CommerceReadState } from "../../shared/commerce/commerceReadState.ts";
import type { CommerceAddress, CommerceCartSnapshot, CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import { checkoutCopy } from "../../shared/messages/checkout.ts";
import type { DirectPurchaseSelection } from "../../shared/commerce/directPurchase.ts";
import { CheckoutCashier } from "./CheckoutCashier.tsx";
import { createCheckoutSnapshot, createDirectCheckoutSnapshot } from "./checkoutModel.ts";
import {
  CheckoutAddressSection,
  CheckoutProductsSection,
  CheckoutFailureSection,
  CheckoutPreflightSection,
} from "./CheckoutSections.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCheckoutController } from "./useCheckoutController.ts";
import { useCommerceAddresses, useCommerceCart } from "./useCommerceReads.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";

type Props = {
  readonly selectedItemIds?: readonly string[];
  readonly onBack: () => void;
  readonly onMarket: () => void;
  readonly onOpenAddresses: () => void;
  readonly onOpenOrder: (orderId: string) => void;
};

export function ConnectedCheckoutScreen({ selectedItemIds, onBack, onMarket, onOpenAddresses, onOpenOrder }: Props) {
  const session = useMobileSession();
  const addresses = useCommerceAddresses();
  const cart = useCommerceCart();
  const retryAddresses = addresses.retry;
  const retryCart = cart.retry;
  const [autoRefreshedVersion, setAutoRefreshedVersion] = useState<string | null>(null);
  const [committedOrder, setCommittedOrder] = useState<{ readonly binding: string | null; readonly order: CommerceOrder } | null>(null);
  const rememberCommittedOrder = useCallback((order: CommerceOrder) => {
    setCommittedOrder({ binding: session.sessionBinding, order });
  }, [session.sessionBinding]);
  const refreshAuthority = useCallback(() => { retryAddresses(); retryCart(); }, [retryAddresses, retryCart]);
  const requestLogin = useLoginRedirect();
  const authenticate = requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn);
  const selectedIdSet = useMemo(() => selectedItemIds && selectedItemIds.length > 0 ? new Set(selectedItemIds) : null, [selectedItemIds]);
  const boundary = resolveBoundary(addresses.state, cart.state);
  const addressData = addresses.state.status === "content" ? addresses.state.data : [];
  const rawCart = cart.state.status === "content" ? cart.state.data : null;
  const cartData: CommerceCartSnapshot | null = rawCart
    ? (selectedIdSet ? { ...rawCart, items: rawCart.items.filter((item) => selectedIdSet.has(item.id)) } : rawCart)
    : null;
  const authorityVersion = JSON.stringify({
    addresses: addressData.map((item) => [item.id, item.updatedAt]).sort(([left], [right]) => String(left).localeCompare(String(right))),
    cartVersion: cartData?.version ?? null,
    cart: (cartData?.items ?? []).map((item) => [item.id, item.updatedAt, item.product?.priceVersion ?? null]).sort(([left], [right]) => String(left).localeCompare(String(right))),
  });
  const handleRefreshAuthority = useCallback((reasonCode?: string) => {
    setAutoRefreshedVersion(reasonCode ? authorityVersion : null);
    refreshAuthority();
  }, [authorityVersion, refreshAuthority]);
  if (committedOrder && committedOrder.binding === session.sessionBinding) {
    return <CheckoutCashier order={committedOrder.order} onBack={() => onOpenOrder(committedOrder.order.id)} onOpenOrder={onOpenOrder} />;
  }
  if (boundary && boundary.kind !== "cart-empty") {
    const action = boundary.failure?.status === "authentication-required"
      ? { label: session.status === "unverified" ? "重新验号" : "安全登录", run: () => void authenticate() }
      : { label: "重新读取", run: refreshAuthority };
    return (
      <View style={styles.screen}>
        <DetailHeader backLabel="返回购物车" title="确认订单"  onBack={onBack} />
        <CommerceReadStateView busy={boundary.kind === "loading"} title={boundary.title} body={boundary.body} failure={boundary.failure} actionLabel={boundary.kind === "loading" ? undefined : action.label} onAction={boundary.kind === "loading" ? undefined : action.run} />
      </View>
    );
  }

  if ((addresses.state.status !== "content" && addresses.state.status !== "empty") || (cart.state.status !== "content" && cart.state.status !== "empty")) {
    return (
      <View style={styles.screen}>
        <DetailHeader backLabel="返回购物车" title="确认订单"  onBack={onBack} />
        <CommerceReadStateView title="暂时无法结算" body="请刷新收货地址和购物车后重试。" actionLabel="重新读取" onAction={refreshAuthority} />
      </View>
    );
  }
  const emptyCartState = !rawCart
    ? { title: "购物车为空", body: "先去市场挑选喜欢的商品。", actionLabel: "浏览市场", onAction: onMarket }
    : !cartData?.items.length
      ? { title: "已选商品已不在购物车", body: "请返回购物车重新选择需要结算的商品。", actionLabel: "返回购物车", onAction: onBack }
      : undefined;
  return (
    <CheckoutSessionContent
      key={`${session.sessionBinding ?? "missing-session"}:${authorityVersion}`}
      addresses={addressData}
      authenticate={authenticate}
      autoRefreshOnPreflightConflict={autoRefreshedVersion !== authorityVersion}
      cart={cartData && cartData.items.length > 0 ? cartData : null}
      emptyCartState={emptyCartState}
      onBack={onBack}
      onOpenOrder={onOpenOrder}
      onOrderCreated={rememberCommittedOrder}
      onOpenAddresses={onOpenAddresses}
      onRefreshAuthority={handleRefreshAuthority}
      sessionBinding={session.sessionBinding}
    />
  );
}

export function CheckoutSessionContent({ addresses, authenticate, autoRefreshOnPreflightConflict = true, cart, purchase, emptyCartState, onBack, onOpenOrder, onOrderCreated, onOpenAddresses, onRefreshAuthority, sessionBinding }: {
  readonly addresses: readonly CommerceAddress[];
  readonly authenticate: () => void | Promise<unknown>;
  readonly autoRefreshOnPreflightConflict?: boolean;
  readonly cart: CommerceCartSnapshot | null;
  readonly purchase?: DirectPurchaseSelection;
  readonly emptyCartState?: { readonly title: string; readonly body: string; readonly actionLabel: string; readonly onAction: () => void };
  readonly onBack: () => void;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onOrderCreated?: (order: CommerceOrder) => void;
  readonly onOpenAddresses: () => void;
  readonly onRefreshAuthority: (reasonCode?: string) => void;
  readonly sessionBinding: string | null;
}) {
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(() => addresses.find(item => item.isDefault)?.id ?? addresses[0]?.id ?? null);
  const recoveryScope = purchase ? `direct:${purchase.productId}:${purchase.variantId ?? "base"}` : "cart";
  const checkout = useCheckoutController(sessionBinding, onRefreshAuthority, recoveryScope, autoRefreshOnPreflightConflict);
  const backLabel = purchase ? checkoutCopy.backProduct : checkoutCopy.backCart;
  const selectedAddress = addresses.find(item => item.id === selectedAddressId) ?? null;
  const snapshot = useMemo(() => !selectedAddress ? null : purchase ? createDirectCheckoutSnapshot(purchase, selectedAddress)
    : cart && cart.items.length > 0 && cart.items.every(item => item.product?.priceVersion) ? createCheckoutSnapshot(cart, selectedAddress, new Set(cart.items.map(item => item.id))) : null, [cart, purchase, selectedAddress]);
  const { preflight, state } = checkout;
  // Read-only pricing starts after submission recovery; entering checkout never creates an order.
  useEffect(() => { if (state.status === "idle" && snapshot) void preflight(snapshot); }, [state.status, snapshot, preflight]);
  useEffect(() => { if (state.status === "success") onOrderCreated?.(state.order); }, [state, onOrderCreated]);

  if (checkout.state.status === "success") {
    const createdOrder = checkout.state.order;
    return <CheckoutCashier order={createdOrder} onBack={() => onOpenOrder(createdOrder.id)} onOpenOrder={onOpenOrder} />;
  }

  // Wait for submission recovery before claiming selected items are gone (handles lost-response partial/full checkout).
  if (!purchase && emptyCartState && checkout.state.status === "idle") {
    return (
      <View style={styles.screen}>
        <DetailHeader backLabel={backLabel} title="确认订单" onBack={onBack} />
        <CommerceReadStateView title={emptyCartState.title} body={emptyCartState.body} actionLabel={emptyCartState.actionLabel} onAction={emptyCartState.onAction} />
      </View>
    );
  }
  if (!purchase && emptyCartState && checkout.state.status === "recovering") {
    return (
      <View style={styles.screen}>
        <DetailHeader backLabel={backLabel} title="确认订单" onBack={onBack} />
        <CommerceReadStateView busy title={zhCN.checkoutRecovery.title} body="正在核对上次提交的订单结果。" />
      </View>
    );
  }

  const failureView = state.status === "failure" ? presentCheckoutFailure(state.failure, checkout.payloadLocked) : null;
  const controlsLocked = checkout.busy || checkout.payloadLocked;
  const preflightReady = checkout.state.status === "preflight-ready" && checkout.state.receipt.preflight.ready;
  const submitLabel = checkout.state.status === "recovering" ? checkoutCopy.recovering
    : checkout.state.status === "preflighting" ? checkoutCopy.checking
    : checkout.state.status === "creating" ? checkoutCopy.submitting : checkoutCopy.submit;
  const submitDisabled = controlsLocked || !preflightReady;
  const receipt = state.status === "preflight-ready" || state.status === "creating" ? state.receipt.preflight : undefined;
  const total = checkout.state.status === "preflight-ready" || checkout.state.status === "creating"
    ? formatCommerceMoney(checkout.state.receipt.preflight.total, checkout.state.receipt.preflight.currency) : "—";

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel={backLabel} title="确认订单"  onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.scroll}>

        {checkout.state.status === "recovering" ? <View accessible accessibilityLabel={zhCN.checkoutRecovery.accessibility} accessibilityLiveRegion="polite" style={styles.recoveryCard}><ActivityIndicator color={colors.ink} /><View style={styles.recoveryCopy}><Text style={styles.recoveryTitle}>{zhCN.checkoutRecovery.title}</Text></View></View> : null}
        <CheckoutAddressSection addresses={addresses} selectedId={selectedAddressId} disabled={controlsLocked} onManage={onOpenAddresses} onSelect={(id) => { checkout.reset(); setSelectedAddressId(id); }} />
        <CheckoutProductsSection items={purchase ? [purchase] : cart?.items ?? []} preflight={receipt} checking={state.status === "preflighting"} />
        {receipt ? (
          <CheckoutPreflightSection preflight={receipt} />
        ) : null}
        {checkout.state.status === "failure" ? (() => {
          const failure = checkout.state.failure;
          return (
            <CheckoutFailureSection
              title={failureView!.title}
              busy={checkout.busy}
              code={failure.code}
              message={failureView!.message}
              requestId={failure.requestId ?? failure.traceId}
              retryLabel={failure.retryPolicy === "sign-in" ? "安全登录" : failure.retryPolicy === "refresh" ? checkoutCopy.refresh : failure.retryPolicy === "none" ? backLabel : failure.phase === "create" ? checkoutCopy.retrySubmission : checkoutCopy.retryQuote}
              onRetry={failure.retryPolicy === "sign-in" ? () => void authenticate() : failure.retryPolicy === "refresh" ? () => onRefreshAuthority(failure.code) : failure.retryPolicy === "none" ? onBack : () => void checkout.retry()}
            />
          );
        })() : null}
        {!snapshot && addresses.length > 0 ? <Text accessibilityRole="alert" style={styles.recoveryBody}>{checkoutCopy.unavailable}</Text> : null}
        {(!snapshot && addresses.length > 0) || (receipt && !receipt.ready) ? <Pressable accessibilityRole="button" disabled={controlsLocked} onPress={() => onRefreshAuthority()} style={styles.refreshButton}><Text style={styles.refreshText}>{checkoutCopy.refresh}</Text></Pressable> : null}
      </ScrollView>
      <View style={styles.footer}>
        <View style={styles.total}><Text style={styles.recoveryBody}>{checkoutCopy.total}</Text><Text style={styles.totalValue}>{total}</Text></View>
        <Pressable
          accessibilityLabel={addresses.length === 0 ? "请先添加收货地址" : submitLabel}
          accessibilityHint={checkoutCopy.submitHint}
          accessibilityRole="button"
          accessibilityState={{ busy: checkout.busy, disabled: submitDisabled }}
          disabled={submitDisabled}
          onPress={() => void checkout.createOrder()}
          style={({ pressed }) => [styles.primaryButton, submitDisabled && styles.primaryDisabled, pressed && !submitDisabled && styles.pressed]}
        >
          {checkout.busy ? <ActivityIndicator accessibilityLabel={submitLabel} color={colors.inverse} /> : <Text style={[styles.primaryText, submitDisabled && styles.primaryTextDisabled]}>{addresses.length === 0 ? "请先添加地址" : submitLabel}</Text>}
        </Pressable>
      </View>
    </View>
  );
}

type Boundary = { readonly kind: "loading" | "cart-empty" | "failure"; readonly title: string; readonly body: string; readonly failure?: CommerceReadFailure };

function resolveBoundary(addresses: CommerceReadState<readonly CommerceAddress[]>, cart: CommerceReadState<CommerceCartSnapshot>): Boundary | null {
  if (addresses.status === "loading" || cart.status === "loading") return { kind: "loading", title: "正在读取结算依据", body: "正在加载地址与购物车。" };
  if (addresses.status === "authentication-required" || addresses.status === "offline" || addresses.status === "error") return { kind: "failure", title: addresses.status === "authentication-required" ? "需要安全登录" : addresses.status === "offline" ? "当前网络不可用" : "地址读取失败", body: addresses.message, failure: addresses };
  if (cart.status === "authentication-required" || cart.status === "offline" || cart.status === "error") return { kind: "failure", title: cart.status === "authentication-required" ? "需要安全登录" : cart.status === "offline" ? "当前网络不可用" : "购物车读取失败", body: cart.message, failure: cart };
  if (cart.status === "empty") return { kind: "cart-empty", title: "购物车为空", body: "先去市场挑选喜欢的商品。" };
  return null;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  scroll: { flex: 1 },
  successContent: { flexGrow: 1, justifyContent: "center" },
  content: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.md },
  boundaryCard: { borderRadius: radii.lg, backgroundColor: colors.softFill, padding: spacing.md },
  boundaryTitle: { ...typography.heading, color: colors.ink },
  boundaryBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  recoveryCard: { minHeight: touchTargets.minimum, borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, padding: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  recoveryCopy: { flex: 1, gap: spacing.xs },
  recoveryTitle: { ...typography.label, color: colors.ink },
  recoveryBody: { ...typography.body, color: colors.secondaryInk },
  refreshButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  refreshText: { ...typography.label, color: colors.ink, textAlign: "center" },
  footer: { flexShrink: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.xs },
  total: { flex: 1, minWidth: 80, gap: spacing.xxs },
  totalValue: { ...typography.heading, color: colors.ink },
  primaryButton: { minWidth: 130, minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  primaryDisabled: { backgroundColor: colors.subduedFill },
  primaryText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  primaryTextDisabled: { color: colors.muted },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.4 },
});
