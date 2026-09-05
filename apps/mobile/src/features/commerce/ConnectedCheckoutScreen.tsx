import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import type { CommerceReadFailure, CommerceReadState } from "../../shared/commerce/commerceReadState.ts";
import type { CommerceAddress, CommerceCartSnapshot } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { createCheckoutSnapshot } from "./checkoutModel.ts";
import {
  CheckoutAddressSection,
  CheckoutCartVersionSection,
  CheckoutFailureSection,
  CheckoutPreflightSection,
  CheckoutSuccessSection,
} from "./CheckoutSections.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCheckoutController } from "./useCheckoutController.ts";
import { useCommerceAddresses, useCommerceCart } from "./useCommerceReads.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";

type Props = {
  readonly onBack: () => void;
  readonly onMarket: () => void;
  readonly onOpenAddresses: () => void;
  readonly onOpenOrder: (orderId: string) => void;
};

export function ConnectedCheckoutScreen({ onBack, onMarket, onOpenAddresses, onOpenOrder }: Props) {
  const session = useMobileSession();
  const addresses = useCommerceAddresses();
  const cart = useCommerceCart();
  const retryAddresses = addresses.retry;
  const retryCart = cart.retry;
  const refreshAuthority = useCallback(() => { retryAddresses(); retryCart(); }, [retryAddresses, retryCart]);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;
  const boundary = resolveBoundary(addresses.state, cart.state);
  if (boundary) {
    const action = boundary.kind === "addresses-empty"
      ? { label: "管理收货地址", run: onOpenAddresses }
      : boundary.kind === "cart-empty"
        ? { label: "浏览市场", run: onMarket }
        : boundary.failure?.status === "authentication-required"
          ? { label: session.status === "unverified" ? "重新验号" : "安全登录", run: () => void authenticate() }
          : { label: "重新读取", run: refreshAuthority };
    return (
      <View style={styles.screen}>
        <DetailHeader backLabel="返回购物车" title="结算预检" subtitle="真实地址、购物车与价格版本" onBack={onBack} />
        <CommerceReadStateView busy={boundary.kind === "loading"} title={boundary.title} body={boundary.body} failure={boundary.failure} actionLabel={boundary.kind === "loading" ? undefined : action.label} onAction={boundary.kind === "loading" ? undefined : action.run} />
      </View>
    );
  }

  if (addresses.state.status !== "content" || cart.state.status !== "content") {
    return (
      <View style={styles.screen}>
        <DetailHeader backLabel="返回购物车" title="结算预检" subtitle="真实地址、购物车与价格版本" onBack={onBack} />
        <CommerceReadStateView title="结算依据状态异常" body="地址或购物车没有进入可确认状态，已停止结算。" actionLabel="重新读取" onAction={refreshAuthority} />
      </View>
    );
  }
  const addressData = addresses.state.data;
  const cartData = cart.state.data;
  const authorityVersion = JSON.stringify({
    addresses: addressData.map((item) => [item.id, item.updatedAt]).sort(([left], [right]) => String(left).localeCompare(String(right))),
    cartVersion: cartData.version,
    cart: cartData.items.map((item) => [item.id, item.updatedAt, item.product?.priceVersion ?? null]).sort(([left], [right]) => String(left).localeCompare(String(right))),
  });
  return (
    <CheckoutSessionContent
      key={`${session.sessionBinding ?? "missing-session"}:${authorityVersion}`}
      addresses={addressData}
      authenticate={authenticate}
      cart={cartData}
      onBack={onBack}
      onOpenOrder={onOpenOrder}
      onRefreshAuthority={refreshAuthority}
      sessionBinding={session.sessionBinding}
    />
  );
}

function CheckoutSessionContent({ addresses, authenticate, cart, onBack, onOpenOrder, onRefreshAuthority, sessionBinding }: {
  readonly addresses: readonly CommerceAddress[];
  readonly authenticate: () => void | Promise<unknown>;
  readonly cart: CommerceCartSnapshot;
  readonly onBack: () => void;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onRefreshAuthority: () => void;
  readonly sessionBinding: string | null;
}) {
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [selectedPriceVersionIds, setSelectedPriceVersionIds] = useState<ReadonlySet<string>>(() => new Set());
  const [cartVersionSelected, setCartVersionSelected] = useState(false);
  const [pendingPaymentAcknowledged, setPendingPaymentAcknowledged] = useState(false);
  const checkout = useCheckoutController(sessionBinding, onRefreshAuthority);
  const cartItems = cart.items;

  if (checkout.state.status === "success") {
    const success = checkout.state;
    const requestId = success.orderReceipt.requestId ?? success.orderReceipt.clientRequestId;
    return (
      <View style={styles.screen}>
        <DetailHeader backLabel="返回购物车" title={zhCN.checkoutConfirmation.title} subtitle={zhCN.checkoutConfirmation.subtitle} onBack={onBack} />
        <ScrollView contentContainerStyle={styles.successContent} showsVerticalScrollIndicator={false} style={styles.scroll}>
          <CheckoutSuccessSection order={success.order} requestId={requestId} replayed={success.orderReceipt.replayed} onOpenOrder={() => onOpenOrder(success.order.id)} />
        </ScrollView>
      </View>
    );
  }

  const selectedAddress = addresses.find((item) => item.id === selectedAddressId) ?? null;
  const controlsLocked = checkout.busy || checkout.payloadLocked;
  const readyToPreflight = Boolean(selectedAddress)
    && cartVersionSelected
    && selectedPriceVersionIds.size === cartItems.length
    && cartItems.every((item) => item.product?.priceVersion && selectedPriceVersionIds.has(item.id));
  const preflightReady = checkout.state.status === "preflight-ready" && checkout.state.receipt.preflight.ready;
  const submitLabel = checkout.state.status === "recovering"
    ? "正在恢复未确认提交"
    : checkout.state.status === "preflighting"
    ? "正在预检"
    : checkout.state.status === "creating"
      ? "正在创建并权威重读"
      : preflightReady
        ? "创建待支付订单"
        : "运行服务端预检";
  const submitDisabled = checkout.busy
    || checkout.payloadLocked
    || checkout.state.status === "failure"
    || (preflightReady ? !pendingPaymentAcknowledged : !readyToPreflight);

  const invalidatePreflight = () => checkout.reset();
  const togglePriceVersion = (itemId: string) => {
    invalidatePreflight();
    setSelectedPriceVersionIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId); else next.add(itemId);
      return next;
    });
  };
  const runPrimaryAction = async () => {
    if (preflightReady) {
      await checkout.createOrder();
      return;
    }
    if (!selectedAddress) return;
    await checkout.preflight(createCheckoutSnapshot(cart, selectedAddress, selectedPriceVersionIds));
  };

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="返回购物车" title="结算预检" subtitle="选择真实版本后，仅创建 pending_payment / unpaid 订单" onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.scroll}>
        <View accessibilityRole="summary" style={styles.boundaryCard}>
          <Text style={styles.boundaryTitle}>支付边界保持关闭</Text>
          <Text style={styles.boundaryBody}>本流程只核对地址、库存、价格和购物车版本；成功后订单仍为待支付/未支付，不调用任何支付 SDK。</Text>
        </View>
        {checkout.state.status === "recovering" ? <View accessible accessibilityLabel={zhCN.checkoutRecovery.accessibility} accessibilityLiveRegion="polite" style={styles.recoveryCard}><ActivityIndicator color={colors.ink} /><View style={styles.recoveryCopy}><Text style={styles.recoveryTitle}>{zhCN.checkoutRecovery.title}</Text><Text style={styles.recoveryBody}>{zhCN.checkoutRecovery.body}</Text></View></View> : null}
        <CheckoutAddressSection addresses={addresses} selectedId={selectedAddressId} disabled={controlsLocked} onSelect={(id) => { invalidatePreflight(); setSelectedAddressId(id); }} />
        <CheckoutCartVersionSection items={cartItems} selectedIds={selectedPriceVersionIds} cartVersionSelected={cartVersionSelected} disabled={controlsLocked} onToggleCartVersion={() => { invalidatePreflight(); setCartVersionSelected((current) => !current); }} onToggleItem={togglePriceVersion} />
        {checkout.state.status === "preflight-ready" ? (
          <CheckoutPreflightSection preflight={checkout.state.receipt.preflight} requestId={checkout.state.receipt.requestId ?? checkout.state.receipt.clientRequestId} />
        ) : null}
        {checkout.state.status === "failure" ? (
          <CheckoutFailureSection
            busy={checkout.busy}
            code={checkout.state.failure.code}
            message={checkout.state.failure.message}
            requestId={checkout.state.failure.requestId ?? checkout.state.failure.traceId}
            retryLabel={checkout.state.failure.retryPolicy === "sign-in" ? "安全登录" : checkout.state.failure.retryPolicy === "refresh" ? "重读后重新选择" : checkout.state.failure.retryPolicy === "none" ? "返回购物车" : checkout.state.failure.phase === "create" ? "使用同一幂等键重试" : "重新运行预检"}
            onRetry={checkout.state.failure.retryPolicy === "sign-in" ? () => void authenticate() : checkout.state.failure.retryPolicy === "refresh" ? onRefreshAuthority : checkout.state.failure.retryPolicy === "none" ? onBack : () => void checkout.retry()}
          />
        ) : null}
        {preflightReady ? (
          <Pressable
            accessibilityHint="确认后仍不会发起支付，只会创建待支付订单"
            accessibilityLabel="确认仅创建待支付订单"
            accessibilityRole="checkbox"
            accessibilityState={{ checked: pendingPaymentAcknowledged, disabled: controlsLocked }}
            disabled={controlsLocked}
            onPress={() => setPendingPaymentAcknowledged((current) => !current)}
            style={({ pressed }) => [styles.acknowledgement, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}
          >
            <View style={[styles.checkbox, pendingPaymentAcknowledged && styles.checkboxChecked]}><Text style={[styles.checkboxText, pendingPaymentAcknowledged && styles.checkboxTextChecked]}>{pendingPaymentAcknowledged ? "已确认" : "未确认"}</Text></View>
            <Text style={styles.acknowledgementText}>我确认当前步骤只创建待支付/未支付订单，不代表支付成功。</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={onRefreshAuthority} style={({ pressed }) => [styles.refreshButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}><Text style={styles.refreshText}>重新读取地址与购物车</Text></Pressable>
      </ScrollView>
      <View style={styles.footer}>
        <Text style={styles.footerHint}>{preflightReady ? "提交后将校验幂等回执并重读订单" : "先完成地址、购物车和全部价格版本选择"}</Text>
        <Pressable
          accessibilityHint={preflightReady ? "创建后重新读取服务端订单，确认状态仍为待支付和未支付" : "向服务端核对库存、价格和版本，不创建订单"}
          accessibilityRole="button"
          accessibilityState={{ busy: checkout.busy, disabled: submitDisabled }}
          disabled={submitDisabled}
          onPress={() => void runPrimaryAction()}
          style={({ pressed }) => [styles.primaryButton, submitDisabled && styles.primaryDisabled, pressed && !submitDisabled && styles.pressed]}
        >
          {checkout.busy ? <ActivityIndicator accessibilityLabel={submitLabel} color={colors.inverse} /> : <Text style={[styles.primaryText, submitDisabled && styles.primaryTextDisabled]}>{submitLabel}</Text>}
        </Pressable>
      </View>
    </View>
  );
}

type Boundary = { readonly kind: "loading" | "addresses-empty" | "cart-empty" | "failure"; readonly title: string; readonly body: string; readonly failure?: CommerceReadFailure };

function resolveBoundary(addresses: CommerceReadState<readonly CommerceAddress[]>, cart: CommerceReadState<CommerceCartSnapshot>): Boundary | null {
  if (addresses.status === "loading" || cart.status === "loading") return { kind: "loading", title: "正在读取结算依据", body: "正在从服务端读取真实地址、购物车和价格版本。" };
  if (addresses.status === "authentication-required" || addresses.status === "offline" || addresses.status === "error") return { kind: "failure", title: addresses.status === "authentication-required" ? "需要安全登录" : addresses.status === "offline" ? "当前网络不可用" : "地址读取失败", body: addresses.message, failure: addresses };
  if (cart.status === "authentication-required" || cart.status === "offline" || cart.status === "error") return { kind: "failure", title: cart.status === "authentication-required" ? "需要安全登录" : cart.status === "offline" ? "当前网络不可用" : "购物车读取失败", body: cart.message, failure: cart };
  if (addresses.status === "empty") return { kind: "addresses-empty", title: "还没有可用地址", body: "请先在地址管理中保存真实收货地址，再返回结算预检。" };
  if (cart.status === "empty") return { kind: "cart-empty", title: "购物车为空", body: "请先从真实商品详情选择规格并加入购物车。" };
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
  acknowledgement: { minHeight: touchTargets.minimum, borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  checkbox: { minWidth: 58, minHeight: 32, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xs },
  checkboxChecked: { backgroundColor: colors.ink },
  checkboxText: { ...typography.utility, color: colors.muted, fontWeight: "700" },
  checkboxTextChecked: { color: colors.inverse },
  acknowledgementText: { ...typography.body, color: colors.ink, flex: 1 },
  refreshButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  refreshText: { ...typography.label, color: colors.ink, textAlign: "center" },
  footer: { flexShrink: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.xs },
  footerHint: { ...typography.utility, color: colors.muted, textAlign: "center" },
  primaryButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  primaryDisabled: { backgroundColor: colors.subduedFill },
  primaryText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  primaryTextDisabled: { color: colors.muted },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.4 },
});
