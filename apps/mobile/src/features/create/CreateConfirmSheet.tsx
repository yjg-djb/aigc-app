import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { SheetSurface } from "../../shared/ui/AppModal.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";

export function CreateConfirmSheet({
  title,
  specSummary,
  priceText,
  versionLabel,
  previewUri,
  saving = false,
  canDisplay = false,
  onDisplay,
  onOrder,
  onClose,
}: {
  title: string;
  specSummary?: string;
  priceText?: string;
  versionLabel?: string;
  previewUri?: string | null;
  saving?: boolean;
  canDisplay?: boolean;
  onDisplay: () => void;
  onOrder: () => void;
  onClose: () => void;
}) {
  return (
    <SheetSurface style={styles.sheet}>
      <View style={styles.handle} />
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>确认方案</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭确认方案" disabled={saving} onPress={onClose}
          style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}>
          <OutlineIcon name="close" size={20} />
        </Pressable>
      </View>

      <View style={styles.card}>
        <View style={styles.thumbWrap}>
          {previewUri ? (
            <Image source={{ uri: previewUri }} resizeMode="cover" style={styles.thumb} />
          ) : (
            <OutlineIcon name="image" size={22} color={colors.muted} />
          )}
        </View>
        <View style={styles.cardBody}>
          <View style={styles.titleRow}>
            <Text numberOfLines={1} style={styles.productTitle}>{title}</Text>
            {versionLabel ? (
              <View style={styles.verBadge}>
                <Text style={styles.verBadgeText}>{versionLabel}</Text>
              </View>
            ) : null}
          </View>
          {specSummary ? <Text numberOfLines={2} style={styles.spec}>{specSummary}</Text> : null}
          {priceText ? <Text style={styles.price}>{priceText}</Text> : null}
        </View>
      </View>

      <View style={styles.actions}>
        {canDisplay ? (
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving, busy: saving }} disabled={saving} onPress={onDisplay}
            style={({ pressed }) => [styles.secondaryBtn, (pressed || saving) && styles.pressed]}>
            <Text style={styles.secondaryText}>去展示效果</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving, busy: saving }} disabled={saving} onPress={onOrder}
          style={({ pressed }) => [styles.primaryBtn, (pressed || saving) && styles.pressed]}>
          <Text style={styles.primaryText}>{saving ? "正在确认…" : "确认并下单"}</Text>
        </Pressable>
      </View>
    </SheetSurface>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.strongLine,
    alignSelf: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: { ...typography.heading, color: colors.ink },
  closeBtn: {
    width: touchTargets.minimum,
    height: touchTargets.minimum,
    alignItems: "center",
    justifyContent: "center",
    marginRight: -10,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: 12,
    borderRadius: radii.lg,
    backgroundColor: colors.raisedSurface,
  },
  thumbWrap: {
    width: 68,
    height: 68,
    borderRadius: radii.md,
    backgroundColor: colors.softFill,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  thumb: { width: "100%", height: "100%" },
  cardBody: { flex: 1, minWidth: 0, gap: 4 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  productTitle: { ...typography.body, color: colors.ink, fontWeight: "700", flexShrink: 1 },
  verBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: colors.ink,
  },
  verBadgeText: { fontSize: 10, lineHeight: 14, color: colors.inverse, fontWeight: "700" },
  spec: { ...typography.caption, color: colors.muted },
  price: { ...typography.body, color: colors.ink, fontWeight: "800" },
  actions: { flexDirection: "row", gap: 10, paddingTop: 4 },
  secondaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.raisedSurface,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { ...typography.small, color: colors.inverse, fontWeight: "700" },
  pressed: { opacity: 0.7 },
});
