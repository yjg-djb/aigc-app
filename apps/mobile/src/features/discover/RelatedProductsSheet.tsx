import { useEffect, useState } from "react";
import { Animated, BackHandler, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../../shared/layout/mobileLayoutPolicy";
import { colors, motion, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { ContentRelatedProducts } from "../content/ContentRelatedProducts";
import { discoverMessages as copy } from "./discoverMessages";

export function RelatedProductsSheet({ mode, productIds, onChangeMode, onClose, onOpenProduct }: {
  mode: "half" | "full" | null; productIds: readonly string[];
  onChangeMode: (mode: "half" | "full") => void; onClose: () => void; onOpenProduct: (id: string) => void;
}) {
  const viewport = useWindowDimensions();
  const layout = resolveMobileLayoutPolicy(viewport);
  const reduced = useReducedMotion();
  const open = mode !== null;
  const [rendered, setRendered] = useState(open);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const measured = availableHeight > 0 && headerHeight > 0 && contentHeight > 0;
  const [progress] = useState(() => new Animated.Value(0));
  const [lastMode, setLastMode] = useState<"half" | "full">(mode ?? "half");
  if (mode && mode !== lastMode) setLastMode(mode);
  useEffect(() => {
    if (open) setRendered(true);
    // Fit the measured rows before sliding from the feed's lower edge, above main navigation.
    if (!measured) { if (!open) setRendered(false); return; }
    const animation = Animated.timing(progress, { toValue: open ? 1 : 0,
      duration: reduced ? 0 : open ? motion.standardNavigation : motion.quickFeedback, useNativeDriver: true });
    animation.start(({ finished }) => { if (finished && !open) { setRendered(false); setAvailableHeight(0); setHeaderHeight(0); setContentHeight(0); } });
    return () => animation.stop();
  }, [open, measured, progress, reduced]);
  const full = (mode ?? lastMode) === "full";
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (full) onChangeMode("half"); else onClose();
      return true;
    });
    return () => subscription.remove();
  }, [open, full, onChangeMode, onClose]);
  const heightRatio = full ? layout.sheetMaxHeight : layout.isLargeText || layout.isShortScreen ? layout.compactSheetMaxHeight : "55%";
  const maxHeight = Math.round(availableHeight * parseFloat(heightRatio) / 100);
  const sheetHeight = measured ? Math.min(maxHeight, Math.ceil(headerHeight + contentHeight)) : maxHeight;
  if (!rendered) return null;
  return <View testID="related-products-bounds" style={styles.root} pointerEvents={open ? "auto" : "none"}
      onAccessibilityEscape={() => full ? onChangeMode("half") : onClose()}
      onLayout={event => setAvailableHeight(event.nativeEvent.layout.height)}>
      <Pressable testID="related-products-dismiss" accessibilityRole="button" accessibilityLabel="关闭关联商品"
        style={StyleSheet.absoluteFill} onPress={onClose} />
      <Animated.View testID={`related-products-${full ? "full" : "half"}`}
        pointerEvents={open ? "auto" : "none"} style={[styles.sheet, { height: sheetHeight, opacity: measured ? 1 : 0,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [sheetHeight, 0] }) }] }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={full ? "收起关联商品为半屏" : "展开关联商品为全屏"}
          accessibilityState={{ expanded: full }} onPress={() => onChangeMode(full ? "half" : "full")} style={styles.handleTarget}><View style={styles.handle} /></Pressable>
        <View testID="related-products-header" onLayout={event => setHeaderHeight(event.nativeEvent.layout.height)} style={styles.header}><Text accessibilityRole="header" style={styles.title}>{copy.related}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭关联商品" onPress={onClose} style={styles.close}><AppIcon name="close" color={colors.ink} size={18} /></Pressable>
        </View>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content} onContentSizeChange={(_, height) => setContentHeight(height)}>
          <ContentRelatedProducts showHeading={false} productIds={productIds} onOpenProduct={id => { onClose(); onOpenProduct(id); }} />
        </ScrollView>
      </Animated.View>
    </View>;
}
const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 3, overflow: "hidden", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.canvas, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl,
    width: "100%", maxWidth: 600, alignSelf: "center", overflow: "hidden" },
  handleTarget: { position: "absolute", top: 0, zIndex: 1, width: 72, height: touchTargets.minimum,
    alignSelf: "center", alignItems: "center", paddingTop: spacing.sm },
  handle: { width: 36, height: 4, backgroundColor: colors.subduedFill, borderRadius: 2 },
  header: { paddingTop: spacing.lg, paddingLeft: spacing.md, paddingRight: spacing.xs,
    flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { ...typography.heading, color: colors.ink, flex: 1 },
  close: { minHeight: touchTargets.minimum, minWidth: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  scroll: { flex: 1, minHeight: 0 }, content: { paddingBottom: spacing.lg },
});
