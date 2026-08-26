import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import type { CommerceCartItem } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceCart } from "./useCommerceReads.ts";

export function ConnectedCartScreen({ onBack, onMarket }: { readonly onBack: () => void; readonly onMarket: () => void }) {
  const session = useMobileSession();
  const cart = useCommerceCart();
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="返回市场" title="购物车" subtitle="服务端权威状态 · 写操作尚未开放" onBack={onBack} />
      {cart.state.status === "loading"
        ? <CommerceReadStateView busy title="正在读取购物车" body="正在从交易服务核对商品、数量和价格版本。" />
        : cart.state.status === "authentication-required"
          ? <CommerceReadStateView title="需要安全登录" body={cart.state.message} failure={cart.state} actionLabel={session.status === "unverified" ? "重新验号" : "安全登录"} onAction={() => void authenticate()} />
          : cart.state.status === "offline"
            ? <CommerceReadStateView title="当前网络不可用" body={`${cart.state.message} 购物车状态未被本地数据替代。`} failure={cart.state} actionLabel="重新读取" onAction={cart.retry} />
            : cart.state.status === "error"
              ? <CommerceReadStateView title="购物车读取失败" body={cart.state.message} failure={cart.state} actionLabel={cart.state.retryable ? "重新读取" : "返回市场"} onAction={cart.state.retryable ? cart.retry : onBack} />
              : cart.state.status === "empty"
                ? <CommerceReadStateView title="购物车为空" body="交易服务没有返回购物车条目。可先浏览真实商品，写入能力将在幂等边界完成后开放。" actionLabel="浏览市场" onAction={onMarket} />
                : <CartContent items={cart.state.data} onRefresh={cart.retry} />}
    </View>
  );
}

function CartContent({ items, onRefresh }: { readonly items: readonly CommerceCartItem[]; readonly onRefresh: () => void }) {
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  return (
    <>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View accessibilityLiveRegion="polite" style={styles.authorityCard}>
          <Text style={styles.authorityTitle}>已连接真实购物车</Text>
          <Text style={styles.authorityBody}>当前内容来自服务端重读。数量修改、删除和结算暂不发送，避免在缺少服务端幂等回执时产生重复或不确定写入。</Text>
        </View>
        {items.map((item) => <CartRow item={item} key={item.id} />)}
        <Pressable accessibilityRole="button" onPress={onRefresh} style={({ pressed }) => [styles.refreshButton, pressed && styles.pressed]}>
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

function CartRow({ item }: { readonly item: CommerceCartItem }) {
  const product = item.product;
  return (
    <View accessible accessibilityLabel={`${product?.name ?? "商品信息待恢复"}，数量${item.quantity}`} accessibilityRole="summary" style={styles.card}>
      {product?.coverUrl
        ? <Image accessible={false} accessibilityIgnoresInvertColors source={{ uri: product.coverUrl }} style={styles.image} />
        : <View style={styles.placeholder}><Text style={styles.placeholderText}>IDO</Text></View>}
      <View style={styles.cardCopy}>
        <Text numberOfLines={2} style={styles.name}>{product?.name ?? "商品信息暂不可用"}</Text>
        <Text style={styles.meta}>数量 {item.quantity}{item.variantId ? " · 已选规格" : " · 基础规格"}</Text>
        <Text style={styles.price}>{product ? `商品基础价 ${formatCommerceMoney(product.basePrice, product.currency)}` : "价格待服务端恢复"}</Text>
      </View>
    </View>
  );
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
  refreshButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, flexDirection: "row", gap: spacing.xs, alignItems: "center", justifyContent: "center" },
  refreshText: { ...typography.label, color: colors.ink },
  footer: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.md },
  footerCopy: { flex: 1, minWidth: 0 },
  footerMeta: { ...typography.small, color: colors.muted },
  footerPrice: { ...typography.heading, color: colors.ink, marginTop: spacing.xxs },
  disabledAction: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.subduedFill, alignItems: "center", justifyContent: "center" },
  disabledActionText: { ...typography.label, color: colors.quiet },
  pressed: { opacity: 0.68 },
});
