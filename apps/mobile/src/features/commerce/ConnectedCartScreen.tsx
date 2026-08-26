import { useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { commerceRepository } from "../../shared/commerce/commerce.ts";
import { commerceMutationFingerprint } from "../../shared/commerce/commerceMutationState.ts";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import type { CommerceCartItem } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceCart } from "./useCommerceReads.ts";
import { useCommerceMutationController, type CommerceMutationFeedback } from "./useCommerceMutationController.ts";

export function ConnectedCartScreen({ onBack, onMarket }: { readonly onBack: () => void; readonly onMarket: () => void }) {
  const session = useMobileSession();
  const cart = useCommerceCart();
  const mutation = useCommerceMutationController(session.sessionBinding);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="返回市场" title="购物车" subtitle="真实数量与删除写入 · 结算仍未开放" onBack={onBack} />
      <CartMutationBanner feedback={mutation.feedback} onAuthenticate={() => void authenticate()} onRetry={() => void mutation.retry()} />
      {cart.state.status === "loading"
        ? <CommerceReadStateView busy title="正在读取购物车" body="正在从交易服务核对商品、数量和价格版本。" />
        : cart.state.status === "authentication-required"
          ? <CommerceReadStateView title="需要安全登录" body={cart.state.message} failure={cart.state} actionLabel={session.status === "unverified" ? "重新验号" : "安全登录"} onAction={() => void authenticate()} />
          : cart.state.status === "offline"
            ? <CommerceReadStateView title="当前网络不可用" body={`${cart.state.message} 购物车状态未被本地数据替代。`} failure={cart.state} actionLabel="重新读取" onAction={cart.retry} />
            : cart.state.status === "error"
              ? <CommerceReadStateView title="购物车读取失败" body={cart.state.message} failure={cart.state} actionLabel={cart.state.retryable ? "重新读取" : "返回市场"} onAction={cart.state.retryable ? cart.retry : onBack} />
              : cart.state.status === "empty"
                ? <CommerceReadStateView title="购物车为空" body="交易服务没有返回购物车条目。当前步骤已开放已有条目的安全修改与删除；从商品详情新增将在规格并发边界完成后开放。" actionLabel="浏览市场" onAction={onMarket} />
                : <CartContent items={cart.state.data} mutation={mutation} onAuthoritative={cart.acceptAuthoritative} onRefresh={cart.retry} />}
    </View>
  );
}

function CartContent({ items, mutation, onAuthoritative, onRefresh }: {
  readonly items: readonly CommerceCartItem[];
  readonly mutation: ReturnType<typeof useCommerceMutationController>;
  readonly onAuthoritative: (items: readonly CommerceCartItem[]) => void;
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
      successMessage: `数量已更新为 ${quantity}，并完成服务端权威重读。`,
      mutate: async (key) => { written = await commerceRepository.updateCartItem(item.id, { quantity, customization: item.customization }, item.updatedAt, key); },
      readAuthority: () => commerceRepository.listCart(),
      acceptAuthority: onAuthoritative,
      verifyAuthority: (authoritative) => {
        const expected = written;
        if (!expected || !authoritative.some((current) => current.id === expected.id && current.updatedAt === expected.updatedAt && current.quantity === quantity)) {
          throw new MobileApiError({ kind: "protocol", code: "COMMERCE_AUTHORITY_MISMATCH", message: "购物车数量回执与服务端重读结果不一致，当前结果尚未确认。" });
        }
      },
    });
  };

  const remove = async (item: CommerceCartItem) => {
    const outcome = await mutation.execute({
      fingerprint: commerceMutationFingerprint({ id: item.id, expectedUpdatedAt: item.updatedAt }),
      operation: "commerce-cart-delete",
      targetId: item.id,
      successMessage: "商品已移出购物车，并完成服务端权威重读。",
      mutate: (key) => commerceRepository.removeCartItem(item.id, item.updatedAt, key),
      readAuthority: () => commerceRepository.listCart(),
      acceptAuthority: onAuthoritative,
      verifyAuthority: (authoritative) => {
        if (authoritative.some((current) => current.id === item.id)) {
          throw new MobileApiError({ kind: "protocol", code: "COMMERCE_AUTHORITY_MISMATCH", message: "购物车删除回执与服务端重读结果不一致，当前结果尚未确认。" });
        }
      },
    });
    if (outcome !== "failure") setConfirmDeleteId(null);
  };

  return (
    <>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View accessibilityLiveRegion="polite" style={styles.authorityCard}>
          <Text style={styles.authorityTitle}>已连接真实购物车</Text>
          <Text style={styles.authorityBody}>数量修改和删除都会校验幂等回执、携带当前版本，并在成功后重新读取服务端；不会先在本地伪造成功。</Text>
        </View>
        {items.map((item) => <CartRow deleting={mutation.busy && mutation.feedback.status === "submitting" && mutation.feedback.operation === "commerce-cart-delete" && mutation.feedback.targetId === item.id} locked={controlsLocked} confirmDelete={confirmDeleteId === item.id} item={item} key={item.id} onCancelDelete={() => setConfirmDeleteId(null)} onConfirmDelete={() => void remove(item)} onDelete={() => setConfirmDeleteId(item.id)} onQuantity={(quantity) => void updateQuantity(item, quantity)} />)}
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: controlsLocked }} disabled={controlsLocked} onPress={onRefresh} style={({ pressed }) => [styles.refreshButton, controlsLocked && styles.disabled, pressed && !controlsLocked && styles.pressed]}>
          <Text style={styles.refreshText}>重新读取服务端</Text>
        </Pressable>
      </ScrollView>
      <View style={styles.footer}>
        <View style={styles.footerCopy}>
          <Text style={styles.footerMeta}>{totalQuantity} 件 · {items.length} 个条目</Text>
          <Text style={styles.footerPrice}>金额以结算预检为准</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: true }} disabled style={styles.disabledAction}><Text style={styles.disabledActionText}>结算写入待开放</Text></Pressable>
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
        <Text style={styles.price}>{product ? `商品基础价 ${formatCommerceMoney(product.basePrice, product.currency)}` : "价格待服务端恢复"}</Text>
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

function CartMutationBanner({ feedback, onAuthenticate, onRetry }: { readonly feedback: CommerceMutationFeedback; readonly onAuthenticate: () => void; readonly onRetry: () => void }) {
  if (feedback.status === "idle" || feedback.status === "submitting") return null;
  if (feedback.status === "success") return <View accessibilityLiveRegion="polite" style={[styles.banner, styles.bannerSuccess]}><Text style={styles.bannerTitle}>{feedback.message}</Text></View>;
  const recovery = feedback.retryPolicy === "same-key" ? "保持操作内容不变再次点击，将复用同一幂等键。" : feedback.retryPolicy === "refresh" ? (feedback.authorityRefreshed ? "已自动采用最新服务端购物车，请重新操作。" : "请先重新读取服务端购物车。") : feedback.retryPolicy === "sign-in" ? "请重新完成安全登录。" : "请修正问题后再试。";
  return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.banner, styles.bannerError]}><Text style={styles.bannerTitle}>{feedback.message}</Text><Text style={styles.bannerBody}>{recovery}</Text><Text selectable style={styles.bannerMeta}>错误代码：{feedback.code}{feedback.traceId ? ` · Trace ID：${feedback.traceId}` : ""}</Text>{feedback.retryPolicy === "same-key" ? <Pressable accessibilityHint="复用上次幂等键并重新核对服务端购物车" accessibilityRole="button" onPress={onRetry} style={styles.bannerAction}><Text style={styles.bannerActionText}>使用同一请求重试并核对</Text></Pressable> : feedback.retryPolicy === "sign-in" ? <Pressable accessibilityRole="button" onPress={onAuthenticate} style={styles.bannerAction}><Text style={styles.bannerActionText}>安全登录</Text></Pressable> : null}</View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.sm },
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
  disabledAction: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.subduedFill, alignItems: "center", justifyContent: "center" },
  disabledActionText: { ...typography.label, color: colors.quiet },
  banner: { marginHorizontal: spacing.lg, marginTop: spacing.sm, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.sm }, bannerSuccess: { borderColor: colors.teal, backgroundColor: colors.infoSoft }, bannerError: { borderColor: colors.rose, backgroundColor: colors.roseSoft }, bannerTitle: { ...typography.small, color: colors.ink, fontWeight: "800" }, bannerBody: { ...typography.utility, color: colors.secondaryInk, marginTop: spacing.xxs }, bannerMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs }, bannerAction: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" }, bannerActionText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.4 },
});
