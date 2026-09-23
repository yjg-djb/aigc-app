import { useEffect, useMemo, useState } from "react";
import { Animated, BackHandler, PanResponder, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { colors, motion, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { ContentRelatedProducts } from "../content/ContentRelatedProducts";
import { discoverMessages as copy } from "./discoverMessages";

/** One persistent bar: increasing its height lifts the same header above its product rows. */
export function RelatedProductsSheet({ mode, productIds, onChangeMode, onClose, onOpenProduct, onBarHeight }: {
  mode: "half" | "full" | null; productIds: readonly string[];
  onChangeMode: (mode: "half" | "full") => void; onClose: () => void; onOpenProduct: (id: string) => void;
  onBarHeight?: (height: number) => void;
}) {
  const layout = resolveMobileLayoutPolicy(useWindowDimensions());
  const reduced = useReducedMotion();
  const open = mode !== null;
  const [rowsMounted, setRowsMounted] = useState(open);
  if (open && !rowsMounted) setRowsMounted(true);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState<number>(touchTargets.minimum);
  const [contentHeight, setContentHeight] = useState(0);
  const [height] = useState(() => new Animated.Value(touchTargets.minimum));
  const full = mode === "full";
  const ratio = full ? layout.sheetMaxHeight : layout.isLargeText || layout.isShortScreen ? layout.compactSheetMaxHeight : "55%";
  const maxHeight = Math.max(headerHeight, Math.round(availableHeight * parseFloat(ratio) / 100));
  const targetHeight = open ? contentHeight > 0 ? Math.min(maxHeight, headerHeight + contentHeight) : maxHeight : headerHeight;
  useEffect(() => {
    let current = true;
    const animation = Animated.timing(height, { toValue: targetHeight,
      duration: reduced ? 0 : open ? motion.standardNavigation : motion.quickFeedback, useNativeDriver: false });
    animation.start(({ finished }) => {
      if (current && finished && !open) { setRowsMounted(false); setContentHeight(0); }
    });
    return () => { current = false; animation.stop(); };
  }, [open, targetHeight, height, reduced]);
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (full) onChangeMode("half"); else onClose();
      return true;
    });
    return () => subscription.remove();
  }, [open, full, onChangeMode, onClose]);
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
      style={[styles.sheet, { height }]}>
      <View testID="related-products-header" {...gesture.panHandlers} style={styles.header}
        onLayout={event => { const measured = event.nativeEvent.layout.height; setHeaderHeight(measured); onBarHeight?.(measured); }}>
        <Pressable accessibilityRole="button" accessibilityLabel={!open ? "查看关联商品" : full ? "收起关联商品为半屏" : "展开关联商品为全屏"}
          accessibilityState={{ expanded: open }} onPress={() => onChangeMode(full ? "half" : open ? "full" : "half")} style={styles.bar}>
          <View style={styles.productMark}><AppIcon name="cart" color={colors.inverse} size={20} /></View>
          <Text style={styles.title}>{copy.related} · {productIds.length}</Text>
          <AppIcon name={full ? "chevron-down" : "chevron-up"} color={colors.inverse} size={18} />
        </Pressable>
        {open ? <Pressable accessibilityRole="button" accessibilityLabel="收起关联商品" onPress={onClose} style={styles.close}>
          <AppIcon name="close" color={colors.inverse} size={18} />
        </Pressable> : null}
      </View>
      {rowsMounted ? <ScrollView pointerEvents={open ? "auto" : "none"} accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        style={styles.scroll} contentContainerStyle={styles.content} onContentSizeChange={(_, measured) => setContentHeight(measured)}>
        <ContentRelatedProducts showHeading={false} productIds={productIds} onOpenProduct={id => { onClose(); onOpenProduct(id); }} />
      </ScrollView> : null}
    </Animated.View>
  </View>;
}
const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 3, overflow: "hidden", justifyContent: "flex-end" },
  sheet: { width: "100%", alignSelf: "center", overflow: "hidden" },
  header: { flexDirection: "row", alignItems: "center", backgroundColor: colors.relatedProductGlass,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.inverseMuted },
  bar: { flex: 1, minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.md },
  productMark: { padding: spacing.xs },
  title: { ...typography.label, color: colors.inverse, flex: 1 },
  close: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  scroll: { flex: 1, minHeight: 0, backgroundColor: colors.canvas }, content: { paddingBottom: spacing.lg },
});
