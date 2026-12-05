import { AppModal as Modal } from "./AppModal";
import { SheetSurface } from "./AppModal";
import type { PropsWithChildren } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useReducedMotion } from "../accessibility/useReducedMotion";
import { resolveMobileLayoutPolicy } from "../layout/mobileLayoutPolicy";
import { colors, radii, spacing, touchTargets, typography } from "../theme/tokens";
import { AppIcon } from "./AppIcon";

/** `fit`: the sheet is as tall as its content, up to the expanded height (its content must not flex to fill). */
export function ConsumerSheet({ visible, onClose, title, children, expanded = false, fit = false }: PropsWithChildren<{
  visible: boolean; onClose: () => void; title: string; expanded?: boolean; fit?: boolean;
}>) {
  const layout = resolveMobileLayoutPolicy(useWindowDimensions());
  const reduced = useReducedMotion();
  return <Modal transparent visible={visible} animationType={reduced ? "none" : "slide"} onRequestClose={onClose}>
    <View style={styles.root}>
      <Pressable accessibilityRole="button" accessibilityLabel={`关闭${title}`} style={styles.scrim} onPress={onClose} />
      <SheetSurface accessibilityViewIsModal style={[styles.sheet, fit ? { maxHeight: layout.sheetMaxHeight } : { height: expanded ? layout.sheetMaxHeight : layout.compactSheetMaxHeight }]}>
        <View style={styles.handle} />
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`关闭${title}`} onPress={onClose} style={styles.close}><AppIcon name="close" color={colors.ink} size={20} /></Pressable>
        </View>
        <View testID="consumer-sheet-body" style={fit ? styles.fitBody : styles.body}>{children}</View>
      </SheetSurface>
    </View>
  </Modal>;
}
const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: { width: "100%", maxWidth: 600, alignSelf: "center", backgroundColor: colors.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, overflow: "hidden" },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.subduedFill, alignSelf: "center", marginTop: spacing.sm },
  header: { minHeight: 56, flexDirection: "row", alignItems: "center", paddingLeft: spacing.md, paddingRight: spacing.xs },
  title: { ...typography.heading, flex: 1, color: colors.ink },
  close: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  body: { flex: 1, minHeight: 0 },
  fitBody: { flexShrink: 1, minHeight: 0 },
});
