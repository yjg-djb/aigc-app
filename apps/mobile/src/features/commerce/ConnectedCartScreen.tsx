import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { assertCartDeletionAuthority, assertCartMutationAuthority } from "../../shared/commerce/commerceMutationAuthority.ts";
import { commerceMutationFingerprint } from "../../shared/commerce/commerceMutationState.ts";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import type { CommerceCartItem, CommerceCartSnapshot } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { CartMutationFeedbackView } from "./CartMutationFeedback.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceCart } from "./useCommerceReads.ts";
import { useCommerceMutationController } from "./useCommerceMutationController.ts";
import { DesignerCartPanel } from "./DesignerCartPanel.tsx";
import type { DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";
import { confirmedProductCopy } from "../../shared/messages/confirmedProduct.ts";

export function ConnectedCartScreen({ onBack, onCheckout, onMarket, onOpenDesign, initialDesigner = false }: { readonly onBack: () => void; readonly onCheckout: () => void; readonly onMarket: () => void; readonly onOpenDesign?: (item: DesignerCartItem) => void; readonly initialDesigner?: boolean }) {
  const session = useMobileSession();
  const [designer, setDesigner] = useState(initialDesigner);
  const cart = useCommerceCart();
  const mutation = useCommerceMutationController(resolveCommerceReadSession(session).binding);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="返回市场" title="购物车"  onBack={onBack} />
      {onOpenDesign ? <View accessibilityRole="tablist" style={{ flexDirection: "row", paddingHorizontal: spacing.md, gap: spacing.md }}>
        {([false, true] as const).map(value => <Pressable key={String(value)} accessibilityRole="tab" accessibilityState={{ selected: designer === value }} onPress={() => setDesigner(value)} style={styles.refreshButton}><Text style={styles.refreshText}>{value ? confirmedProductCopy.cartTitle : confirmedProductCopy.ordinaryCart}</Text></Pressable>)}
      </View> : null}
      {designer && onOpenDesign && session.status === "authenticated" && session.sessionBinding ? <DesignerCartPanel key={session.sessionBinding} binding={session.sessionBinding} onOpen={onOpenDesign} /> : <>
      {mutation.feedback.status === "idle" || mutation.feedback.status === "submitting"
        ? null
        : <View style={styles.bannerSlot}><CartMutationFeedbackView feedback={mutation.feedback} onAuthenticate={() => void authenticate()} onRetry={() => void mutation.retry()} /></View>}
      {cart.state.status === "loading"
        ? <CommerceReadStateView busy title="正在读取购物车" body="请稍候。" />
        : cart.state.status === "authentication-required"
          ? <CommerceReadStateView title="需要重新登录" body={cart.state.message} failure={cart.state} actionLabel={session.status === "unverified" ? "重新验证" : "重新登录"} onAction={() => void authenticate()} />
          : cart.state.status === "offline"
            ? <CommerceReadStateView title="当前网络不可用" body={`${cart.state.message}`} failure={cart.state} actionLabel="重新读取" onAction={cart.retry} />
            : cart.state.status === "error"
              ? <CommerceReadStateView title="购物车读取失败" body={cart.state.message} failure={cart.state} actionLabel={cart.state.retryable ? "重新读取" : "返回市场"} onAction={cart.state.retryable ? cart.retry : onBack} />
              : cart.state.status === "empty"
                ? <CommerceReadStateView title="购物车为空" body="去市场挑选喜欢的商品吧。" actionLabel="浏览市场" onAction={onMarket} />
                : <CartContent items={cart.state.data.items} mutation={mutation} onAuthoritative={cart.acceptAuthoritative} onCheckout={onCheckout} onRefresh={cart.retry} />}
      </>}
    </View>
  );
}

function CartContent({ items, mutation, onAuthoritative, onCheckout, onRefresh }: {
  readonly items: readonly CommerceCartItem[];
  readonly mutation: ReturnType<typeof useCommerceMutationController>;
  readonly onAuthoritative: (snapshot: CommerceCartSnapshot) => void;
  readonly onCheckout: () => void;
  readonly onRefresh: () => void;
}) {
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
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
      acceptAuthority: onAuthoritative,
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
      acceptAuthority: onAuthoritative,
      verifyAuthority: (authoritative) => assertCartDeletionAuthority(item.id, authoritative),
    });
    if (outcome !== "failure") setConfirmDeleteId(null);
  };

  return (
    <>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {items.map((item) => <CartRow deleting={mutation.busy && mutation.feedback.status === "submitting" && mutation.feedback.operation === "commerce-cart-delete" && mutation.feedback.targetId === item.id} locked={controlsLocked} confirmDelete={confirmDeleteId === item.id} item={item} key={item.id} onCancelDelete={() => setConfirmDeleteId(null)} onConfirmDelete={() => void remove(item)} onDelete={() => setConfirmDeleteId(item.id)} onQuantity={(quantity) => void updateQuantity(item, quantity)} />)}
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={onRefresh} style={({ pressed }) => [styles.refreshButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}>
          <Text style={styles.refreshText}>刷新购物车</Text>
        </Pressable>
      </ScrollView>
      <View style={styles.footer}>
        <View style={styles.footerCopy}>
          <Text style={styles.footerMeta}>{totalQuantity} 件 · {items.length} 个条目</Text>
          <Text style={styles.footerPrice}>金额在结算时确认</Text>
        </View>
        <Pressable accessibilityHint="确认收货地址和订单金额" accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={onCheckout} style={({ pressed }) => [styles.checkoutAction, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}><Text style={styles.checkoutActionText}>去结算</Text></Pressable>
      </View>
    </>
  );
}

function CartRow({ item, deleting, locked, confirmDelete, onQuantity, onDelete, onConfirmDelete, onCancelDelete }: {
  readonly item: CommerceCartItem;
  readonly deleting: boolean;
  readonly locked: boolean;
  readonly confirmDelete: boolean;
  readonly onQuantity: (quantity: number) => void;
  readonly onDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly onCancelDelete: () => void;
}) {
  const product = item.product;
  return (
    <View style={styles.card}>
      {product?.coverUrl
        ? <Image accessible={false} accessibilityIgnoresInvertColors source={{ uri: product.coverUrl }} style={styles.image} />
        : <View style={styles.placeholder}><Text style={styles.placeholderText}>IDO</Text></View>}
      <View style={styles.cardCopy}>
        <Text numberOfLines={2} style={styles.name}>{product?.name ?? "商品信息暂不可用"}</Text>
        <Text style={styles.meta}>数量 {item.quantity}{item.variantId ? " · 已选规格" : " · 基础规格"}</Text>
        <Text style={styles.price}>{product ? `参考价 ${formatCommerceMoney(product.basePrice, product.currency)}` : "价格暂不可用"}</Text>
        <View style={styles.cartActions}>
          <View style={styles.quantityControl}>
            <Pressable accessibilityLabel="减少一件" accessibilityRole="button" accessibilityState={{ disabled: locked || item.quantity <= 1 }} disabled={locked || item.quantity <= 1} onPress={() => onQuantity(item.quantity - 1)} style={({ pressed }) => [styles.quantityButton, (locked || item.quantity <= 1) && styles.disabled, pressed && !locked && item.quantity > 1 && styles.pressed]}><Text style={styles.quantityGlyph}>−</Text></Pressable>
            <Text accessibilityLabel={`数量${item.quantity}`} style={styles.quantityValue}>{item.quantity}</Text>
            <Pressable accessibilityLabel="增加一件" accessibilityRole="button" accessibilityState={{ disabled: locked || item.quantity >= 99 }} disabled={locked || item.quantity >= 99} onPress={() => onQuantity(item.quantity + 1)} style={({ pressed }) => [styles.quantityButton, (locked || item.quantity >= 99) && styles.disabled, pressed && !locked && item.quantity < 99 && styles.pressed]}><Text style={styles.quantityGlyph}>＋</Text></Pressable>
          </View>
          {confirmDelete ? <View style={styles.deleteConfirm}><Pressable accessibilityLabel={`确认移除${product?.name ?? "该商品"}`} accessibilityRole="button" accessibilityState={{ busy: deleting, disabled: locked }} disabled={locked} onPress={onConfirmDelete} style={({ pressed }) => [styles.confirmDeleteButton, locked && styles.disabled, pressed && !locked && styles.pressed]}>{deleting ? <ActivityIndicator accessibilityLabel="正在移出购物车" color={colors.inverse} /> : <Text style={styles.confirmDeleteText}>确认移除</Text>}</Pressable><Pressable accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} onPress={onCancelDelete} style={[styles.cancelDeleteButton, locked && styles.disabled]}><Text style={styles.cancelDeleteText}>取消</Text></Pressable></View> : <Pressable accessibilityLabel={`从购物车移除${product?.name ?? "该商品"}`} accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} onPress={onDelete} style={({ pressed }) => [styles.deleteButton, locked && styles.disabled, pressed && !locked && styles.pressed]}><Text style={styles.deleteText}>移除</Text></Pressable>}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  authorityCard: { padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info },
  authorityTitle: { ...typography.heading, color: colors.info },
  authorityBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  card: { minHeight: 112, padding: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", ...shadows.card },
  image: { width: 88, height: 88, borderRadius: radii.md, backgroundColor: colors.softFill },
  placeholder: { width: 88, height: 88, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  placeholderText: { ...typography.label, color: colors.quiet },
  cardCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md },
  name: { ...typography.heading, color: colors.ink },
  meta: { ...typography.small, color: colors.muted, marginTop: spacing.xs },
  price: { ...typography.body, color: colors.ink, fontWeight: "900", marginTop: spacing.sm },
  cartActions: { marginTop: spacing.sm, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  quantityControl: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, overflow: "hidden" },
  quantityButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center", backgroundColor: colors.softFill }, quantityGlyph: { fontSize: 18, lineHeight: 22, color: colors.ink, fontWeight: "800" }, quantityValue: { minWidth: 34, ...typography.label, color: colors.ink, textAlign: "center" },
  deleteButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" }, deleteText: { ...typography.label, color: colors.rose }, deleteConfirm: { flexDirection: "row", gap: spacing.xs }, confirmDeleteButton: { minHeight: touchTargets.minimum, minWidth: 82, borderRadius: radii.md, backgroundColor: colors.rose, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" }, confirmDeleteText: { ...typography.label, color: colors.inverse }, cancelDeleteButton: { minHeight: touchTargets.minimum, minWidth: 58, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center" }, cancelDeleteText: { ...typography.label, color: colors.secondaryInk },
  refreshButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, flexDirection: "row", gap: spacing.xs, alignItems: "center", justifyContent: "center" },
  refreshText: { ...typography.label, color: colors.ink },
  footer: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.md },
  footerCopy: { flex: 1, minWidth: 0 },
  footerMeta: { ...typography.small, color: colors.muted },
  footerPrice: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  checkoutAction: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  checkoutActionText: { ...typography.label, color: colors.inverse },
  bannerSlot: { marginHorizontal: spacing.lg, marginTop: spacing.sm },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.4 },
});
