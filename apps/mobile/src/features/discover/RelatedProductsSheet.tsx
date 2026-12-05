import { useEffect, useMemo, useState } from "react";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { Animated, BackHandler, Image, PanResponder, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { colors, motion, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { productPreview } from "../../shared/catalog/productPreviews.ts";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { ContentRelatedProducts } from "../content/ContentRelatedProducts";
import { useContentRelatedProducts } from "../content/useContentRelatedProducts.ts";
import { discoverMessages as copy } from "./discoverMessages";

/** One persistent bar and list move together; native translation avoids per-frame layout. */
export function RelatedProductsSheet({ active = false, mode, productIds, onChangeMode, onClose, onOpenProduct, onBarHeight }: {
  active?: boolean; mode: "half" | "full" | null; productIds: readonly string[];
  onChangeMode: (mode: "half" | "full") => void; onClose: () => void; onOpenProduct: (id: string) => void;
  onBarHeight?: (height: number) => void;
}) {
  const layout = resolveMobileLayoutPolicy(useWindowDimensions());
  const reduced = useReducedMotion();
  const open = mode !== null;
  const previewIds = useMemo(() => (active ? [...new Set(productIds)].slice(0, 3) : []), [active, productIds]);
  const previewProducts = useContentRelatedProducts(previewIds);
  const previewUrls = useMemo(() => {
    const unique = [...new Set(productIds)].slice(0, 3);
    const urls: string[] = [];
    for (const id of unique) {
      const state = previewProducts.items[id];
      const url = state?.status === "content" ? state.data.coverUrl : productPreview(id)?.coverUrl ?? null;
      if (url) urls.push(url);
    }
    return urls;
  }, [productIds, previewProducts.items]);
  // Load lazily once, then retain the measured list until this story unmounts.
  // Closing must not shrink the ScrollView or tear down images on its final frame.
  const [rowsMounted, setRowsMounted] = useState(open);
  if (open && !rowsMounted) setRowsMounted(true);
  const [lastMode, setLastMode] = useState(mode ?? "half");
  if (mode && mode !== lastMode) setLastMode(mode);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState<number>(touchTargets.minimum);
  const [contentHeight, setContentHeight] = useState(0);
  const [progress] = useState(() => new Animated.Value(0));
  const full = mode === "full";
  const ratio = lastMode === "full" ? layout.sheetMaxHeight : layout.isLargeText || layout.isShortScreen ? layout.compactSheetMaxHeight : "55%";
  const maxHeight = Math.max(headerHeight, Math.round(availableHeight * parseFloat(ratio) / 100));
  const expandedHeight = contentHeight > 0 ? Math.min(maxHeight, headerHeight + contentHeight) : maxHeight;
  const travel = Math.max(0, availableHeight - headerHeight);
  const targetProgress = open && travel > 0 ? (expandedHeight - headerHeight) / travel : 0;
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: targetProgress,
      duration: reduced ? 0 : open ? motion.standardNavigation : motion.quickFeedback, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [open, targetProgress, progress, reduced]);
  // Tabs stay mounted while hidden (2026-11-09): only the visible one answers the Android back button.
  const backActive = useScreenActivity();
  useEffect(() => {
    if (!open || !backActive) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (full) onChangeMode("half"); else onClose();
      return true;
    });
    return () => subscription.remove();
  }, [open, full, onChangeMode, onClose, backActive]);
  const gesture = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, state) => Math.abs(state.dy) > 10 && Math.abs(state.dy) > Math.abs(state.dx),
    onPanResponderRelease: (_, state) => {
      if (state.dy < -24) onChangeMode(open ? "full" : "half");
      else if (state.dy > 24) { if (full) onChangeMode("half"); else onClose(); }
    },
  }), [open, full, onChangeMode, onClose]);
  return <View testID="related-products-bounds" style={styles.root} pointerEvents="box-none"
    onAccessibilityEscape={() => full ? onChangeMode("half") : onClose()}
    onLayout={event => setAvailableHeight(event.nativeEvent.layout.height)}>
    {open ? <Pressable testID="related-products-dismiss" accessibilityRole="button" accessibilityLabel="关闭关联商品"
      style={StyleSheet.absoluteFill} onPress={onClose} /> : null}
    <Animated.View testID={`related-products-${mode ?? "collapsed"}`} accessibilityViewIsModal={open}
      style={[styles.sheet, { height: Math.max(headerHeight, availableHeight),
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [travel, 0] }) }] }]}>
      <View testID="related-products-header" {...gesture.panHandlers} style={[styles.header, open && styles.headerOpen]}
        onLayout={event => { const measured = event.nativeEvent.layout.height; setHeaderHeight(measured); onBarHeight?.(measured); }}>
        <Pressable accessibilityRole="button" accessibilityLabel={open ? "收起关联商品" : "查看关联商品"}
          accessibilityState={{ expanded: open }} onPress={() => open ? onClose() : onChangeMode("half")} style={({ pressed }) => [styles.bar, pressed && styles.pressed]}>
          {previewUrls.length ? <RelatedThumbStack urls={previewUrls} /> : <View style={styles.productMark}><OutlineIcon name="package" color={colors.inverse} size={20} /></View>}
          <Text style={styles.title}>{copy.related} · {productIds.length}</Text>
          <AppIcon name={open ? "chevron-down" : "chevron-up"} color={colors.inverse} size={18} />
        </Pressable>
      </View>
      {rowsMounted ? <ScrollView pointerEvents={open ? "auto" : "none"} accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        style={[styles.scroll, { height: expandedHeight - headerHeight }]} contentContainerStyle={styles.content} onContentSizeChange={(_, measured) => setContentHeight(measured)}>
        <ContentRelatedProducts showHeading={false} productIds={productIds} prefetched={{ ids: previewIds, result: previewProducts }} onOpenProduct={id => { onClose(); onOpenProduct(id); }} />
      </ScrollView> : null}
    </Animated.View>
  </View>;
}
function RelatedThumbStack({ urls }: { readonly urls: readonly string[] }) {
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set());
  const markFailed = (uri: string) => {
    setFailedUrls((current) => current.has(uri) ? current : new Set([...current, uri]));
  };
  const count = urls.length;
  const width = count === 1 ? 26 : count === 2 ? 34 : 40;
  return (
    <View style={[styles.thumbDeck, { width }]} accessible={false} importantForAccessibility="no-hide-descendants">
      {urls.map((uri, index) => (
        <View
          key={`${uri}-${index}`}
          style={[
            styles.thumbCard,
            index === 0 ? styles.thumbFront : index === 1 ? styles.thumbSecond : styles.thumbThird,
          ]}
        >
          {failedUrls.has(uri) ? (
            <View testID="related-thumb-fallback" style={styles.thumbFallback}>
              <OutlineIcon name="package" color={colors.muted} size={13} />
            </View>
          ) : (
            <Image accessible={false} source={{ uri }} onError={() => markFailed(uri)} resizeMode="cover" style={styles.thumbImage} />
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.65 },
  root: { ...StyleSheet.absoluteFill, zIndex: 3, overflow: "hidden", justifyContent: "flex-end" },
  sheet: { width: "100%", alignSelf: "center", overflow: "hidden" },
  header: { flexDirection: "row", alignItems: "center", backgroundColor: colors.relatedProductGlass,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.inverseMuted },
  // Collapsed: translucent over the story. Expanded: opaque, so nothing behind shows through.
  headerOpen: { backgroundColor: colors.relatedProductSolid },
  bar: { flex: 1, minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.md },
  productMark: { padding: spacing.xs },
  thumbDeck: { height: 28, position: "relative", justifyContent: "center" },
  thumbCard: { position: "absolute", overflow: "hidden", backgroundColor: colors.softFill, borderColor: "rgba(255,255,255,0.92)" },
  thumbFront: { left: 0, top: 1, width: 26, height: 26, borderRadius: 6, borderWidth: 1.5, zIndex: 3 },
  thumbSecond: { left: 8, top: 2, width: 24, height: 24, borderRadius: 5.5, borderWidth: 1.5, opacity: 0.92, transform: [{ rotate: "6deg" }], zIndex: 2 },
  thumbThird: { left: 15, top: 3, width: 22, height: 22, borderRadius: 5, borderWidth: 1.2, opacity: 0.82, transform: [{ rotate: "12deg" }], zIndex: 1 },
  thumbImage: { width: "100%", height: "100%" },
  thumbFallback: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.softFill },
  title: { ...typography.label, color: colors.inverse, flex: 1 },
  scroll: { flexGrow: 0, flexShrink: 0, minHeight: 0, backgroundColor: colors.canvas }, content: { paddingBottom: spacing.lg },
});
