import { useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { assertCartDeletionAuthority, assertCartMutationAuthority } from "../../shared/commerce/commerceMutationAuthority.ts";
import { commerceMutationFingerprint } from "../../shared/commerce/commerceMutationState.ts";
import type { CommerceCartItem } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { cartReferenceTotal, formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { CartMutationFeedbackView } from "./CartMutationFeedback.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceCart } from "./useCommerceReads.ts";
import { useCommerceMutationController, type CommerceMutationController } from "./useCommerceMutationController.ts";
import { DesignerCartPanel } from "./DesignerCartPanel.tsx";
import type { DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { CartProductRow } from "./CartProductRow";
import { cartCopy as copy } from "../../shared/messages/cart";

export function ConnectedCartScreen({ onBack, onCheckout, onMarket, onOpenDesign, initialDesigner = false }: {
  readonly onBack: () => void; readonly onCheckout: () => void; readonly onMarket: () => void;
  readonly onOpenDesign?: (item: DesignerCartItem) => void; readonly initialDesigner?: boolean;
}) {
  const session = useMobileSession(), { fontScale } = useWindowDimensions();
  const cart = useCommerceCart();
  const mutation = useCommerceMutationController(session.sessionBinding, cart.authorityReceiver);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;
  const controlsLocked = mutation.busy || mutation.canRetrySameKey;
  const items = cart.state.status === "content" ? cart.state.data.items : [];
  const hasDesigns = Boolean(onOpenDesign && session.status === "authenticated" && session.sessionBinding);
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  const total = cartReferenceTotal(items);
  const emptyCart = <CommerceReadStateView title="购物车为空" body="去市场挑选喜欢的商品吧。" actionLabel="浏览市场" onAction={onMarket} />;
  const designs = hasDesigns && onOpenDesign && session.sessionBinding
    ? <DesignerCartPanel key={`designer:${session.sessionBinding}`} binding={session.sessionBinding} onOpen={onOpenDesign} embedded emptyContent={cart.state.status === "empty" ? emptyCart : undefined} /> : null;
  return <View style={styles.screen}>
    <DetailHeader backLabel="返回市场" title="购物车" onBack={onBack} />
    {mutation.feedback.status === "idle" || mutation.feedback.status === "submitting" ? null
      : <View style={styles.bannerSlot}><CartMutationFeedbackView feedback={mutation.feedback} onAuthenticate={() => void authenticate()} onRetry={() => void mutation.retry()} /></View>}
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}
      refreshControl={items.length ? <RefreshControl refreshing={false} enabled={!controlsLocked} onRefresh={cart.retry} accessibilityLabel={copy.refresh} /> : undefined}>
      {initialDesigner ? designs : null}
      {cart.state.status === "loading" ? <CommerceReadStateView busy title="正在读取购物车" body="请稍候。" />
        : cart.state.status === "authentication-required" ? <CommerceReadStateView title="需要重新登录" body={cart.state.message} failure={cart.state} actionLabel={session.status === "unverified" ? "重新验证" : "重新登录"} onAction={() => void authenticate()} />
          : cart.state.status === "offline" ? <CommerceReadStateView title="当前网络不可用" body={cart.state.message} failure={cart.state} actionLabel="重新读取" onAction={cart.retry} />
            : cart.state.status === "error" ? <CommerceReadStateView title="购物车读取失败" body={cart.state.message} failure={cart.state} actionLabel={cart.state.retryable ? "重新读取" : "返回市场"} onAction={cart.state.retryable ? cart.retry : onBack} />
              : cart.state.status === "empty" ? hasDesigns ? null : emptyCart
                : <CartContent key={`ordinary:${session.sessionBinding}`} items={cart.state.data.items} mutation={mutation} />}
      {!initialDesigner ? designs : null}
    </ScrollView>
    {items.length ? <View style={[styles.footer, fontScale >= 1.5 && styles.footerStacked]}>
      <View style={[styles.footerCopy, fontScale >= 1.5 && styles.footerCopyStacked]}>
        {total ? <>
          <Text style={styles.footerPrice}>{copy.total(formatCommerceMoney(total.amount, total.currency))}</Text>
          <Text style={styles.footerMeta}>{copy.totalNote(count)}</Text>
        </> : <>
          <Text style={styles.footerMeta}>{copy.count(count)}</Text>
          <Text style={styles.footerPrice}>金额在结算时确认</Text>
        </>}
      </View>
      <Pressable accessibilityHint="确认收货地址和订单金额" accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={onCheckout}
        style={({ pressed }) => [styles.checkoutAction, (pressed || controlsLocked) && styles.disabled]}><Text style={styles.checkoutActionText}>去结算</Text></Pressable>
    </View> : null}
  </View>;
}

function CartContent({ items, mutation }: { items: readonly CommerceCartItem[]; mutation: CommerceMutationController<"cart"> }) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const controlsLocked = mutation.busy || mutation.canRetrySameKey;
  const updateQuantity = async (item: CommerceCartItem, quantity: number) => {
    let written: CommerceCartItem | null = null;
    await mutation.execute({
      fingerprint: commerceMutationFingerprint({ id: item.id, expectedUpdatedAt: item.updatedAt, quantity, customization: item.customization }),
      operation: "commerce-cart-update",
      targetId: item.id,
      successMessage: `数量已更新为 ${quantity}。`,
      mutate: async (key, commerceRepository) => { written = await commerceRepository.updateCartItem(item.id, { quantity, customization: item.customization }, item.updatedAt, key); },
      readAuthority: (commerceRepository) => commerceRepository.listCartSnapshot(),
      verifyAuthority: (authoritative) => assertCartMutationAuthority({
        productId: item.productId,
        variantId: item.variantId,
        quantity,
        customization: item.customization,
      }, written, authoritative),
    });
  };

  const remove = async (item: CommerceCartItem) => {
    const outcome = await mutation.execute({
      fingerprint: commerceMutationFingerprint({ id: item.id, expectedUpdatedAt: item.updatedAt }),
      operation: "commerce-cart-delete",
      targetId: item.id,
      successMessage: "商品已移出购物车。",
      mutate: (key, commerceRepository) => commerceRepository.removeCartItem(item.id, item.updatedAt, key),
      readAuthority: (commerceRepository) => commerceRepository.listCartSnapshot(),
      verifyAuthority: (authoritative) => assertCartDeletionAuthority(item.id, authoritative),
    });
    if (outcome !== "failure") setConfirmDeleteId(null);
  };

  return <>{items.map(item => <CartProductRow key={item.id} item={item} open={confirmDeleteId === item.id} locked={controlsLocked}
    deleting={mutation.busy && mutation.feedback.status === "submitting" && mutation.feedback.operation === "commerce-cart-delete" && mutation.feedback.targetId === item.id}
    onReveal={open => setConfirmDeleteId(open ? item.id : null)} onRemove={() => void remove(item)} onQuantity={quantity => void updateQuantity(item, quantity)} />)}</>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { flexGrow: 1, padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  footer: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.md },
  footerStacked: { flexDirection: "column", alignItems: "stretch", gap: spacing.sm },
  footerCopyStacked: { flexGrow: 0, flexBasis: "auto" },
  footerCopy: { flex: 1, minWidth: 0 }, footerMeta: { ...typography.small, color: colors.muted },
  footerPrice: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  checkoutAction: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  checkoutActionText: { ...typography.label, color: colors.inverse }, bannerSlot: { marginHorizontal: spacing.md, marginTop: spacing.sm }, disabled: { opacity: 0.4 },
});
