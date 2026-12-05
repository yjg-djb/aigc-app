import { useMemo, useState } from "react";
import { Bone, Skeleton } from "../../shared/ui/Skeleton.tsx";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { useContentRelatedProducts, type ContentRelatedProductsResult } from "./useContentRelatedProducts.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import { prefetchProductDetail, touchProduct } from "../market/usePublicProductDetail.ts";

export function ContentRelatedProducts({ productIds, onOpenProduct, showHeading = true, prefetched }: {
  readonly productIds: readonly string[];
  readonly onOpenProduct: (id: string) => void;
  readonly showHeading?: boolean;
  /** Already-initiated reads (e.g. collapsed sheet thumbnails) reused without re-fetching on expand. */
  readonly prefetched?: {
    readonly ids: readonly string[];
    readonly result: ContentRelatedProductsResult;
  };
}) {
  const [visibleCount, setVisibleCount] = useState(6);
  const ids = useMemo(() => [...new Set(productIds)].slice(0, visibleCount), [productIds, visibleCount]);
  const prefetchedIdSet = useMemo(() => new Set(prefetched?.ids ?? []), [prefetched?.ids]);
  const remainingIds = useMemo(
    () => (prefetched ? ids.filter((id) => !prefetchedIdSet.has(id)) : ids),
    [ids, prefetched, prefetchedIdSet],
  );
  const extraProducts = useContentRelatedProducts(remainingIds);
  const mergedItems = useMemo(() => ({
    ...(prefetched?.result.items ?? {}),
    ...extraProducts.items,
  }), [extraProducts.items, prefetched?.result.items]);
  const retryAll = () => {
    prefetched?.result.retry();
    if (remainingIds.length) extraProducts.retry();
  };
  if (!ids.length) return null;
  return <View style={styles.section}>
    {showHeading ? <Text accessibilityRole="header" style={styles.heading}>关联商品</Text> : null}
    {ids.map((id, index) => {
      const result = mergedItems[id];
      const product = result?.status === "content" ? result.data : null;
      return <Pressable key={id} accessibilityRole="button" accessibilityLabel={product ? `查看商品${product.name}` : `查看关联商品${index + 1}`} onPress={() => onOpenProduct(id)}
        onPressIn={() => product ? touchProduct({ id, name: product.name, coverUrl: product.coverUrl }) : prefetchProductDetail(id)} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
        {product?.coverUrl ? <RemoteImage uri={product.coverUrl} label={`${product.name}图片`} usage="thumbnail" style={styles.image} />
          : <View style={styles.imagePlaceholder}>{!result ? null : <OutlineIcon name="package" size={22} color={colors.muted} />}</View>}
        <View style={styles.copy}>
          {product || result?.status === "error" ? <Text style={styles.name}>{product?.name ?? "商品暂时无法加载"}</Text>
            : <Skeleton label="正在加载商品…" style={{ gap: spacing.xs }}><Bone width="70%" height={14} /><Bone width="40%" height={10} /></Skeleton>}
          {product ? (
            <>
              <View style={styles.metaRow}>
                <Text style={styles.meta}>{product.category}</Text>
                {product.customizable ? <View style={styles.customTag}><Text style={styles.customTagText}>可定制</Text></View> : null}
              </View>
              <Text style={styles.price}>{formatMoney(product.basePrice, product.currency)}</Text>
            </>
          ) : <Text style={styles.meta}>查看详情</Text>}
        </View>
        <AppIcon name="chevron-right" color={colors.muted} size={16} />
      </Pressable>;
    })}
    {Object.values(mergedItems).some((item) => item.status === "error") ? <Pressable accessibilityRole="button" onPress={retryAll} style={styles.more}><Text style={styles.meta}>重新加载商品</Text></Pressable> : null}
    {visibleCount < new Set(productIds).size ? <Pressable accessibilityRole="button" onPress={() => setVisibleCount((value) => value + 6)} style={styles.more}><Text style={styles.meta}>查看更多商品</Text></Pressable> : null}
  </View>;
}

const styles = StyleSheet.create({
  section: { marginHorizontal: spacing.md, marginTop: spacing.md, gap: spacing.sm },
  heading: { ...typography.heading, color: colors.ink },
  row: { minHeight: 104, padding: spacing.sm, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  image: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.softFill },
  imagePlaceholder: { width: 84, height: 84, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  placeholderText: { ...typography.label, color: colors.muted },
  copy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  name: { ...typography.heading, color: colors.ink },
  metaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.xs },
  meta: { ...typography.small, color: colors.muted },
  customTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: colors.tealSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(15,118,110,0.18)" },
  customTagText: { ...typography.caption, color: colors.teal, fontWeight: "700" },
  price: { ...typography.heading, color: colors.ink },
  more: { minHeight: touchTargets.minimum, alignSelf: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  pressed: { opacity: 0.65 },
});
