import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { AppIcon } from "../../shared/ui/AppIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage";
import { productVariantCopy as copy } from "../../shared/messages/productVariants.zh-CN";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import type { VariantPreview } from "./productVariantOptions";

export function ProductVariantRail({ items, selectedKey, disabled, hasMore, onPreview, onAll }: {
  items: readonly VariantPreview[]; selectedKey: string | null; disabled: boolean; hasMore: boolean;
  onPreview: (item: VariantPreview) => void; onAll: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  if (!items.length && !hasMore) return null;
  return <View testID="product-variant-rail" style={styles.rail}>
    <FlatList horizontal data={items} keyExtractor={item => item.id} showsHorizontalScrollIndicator={false} style={styles.list}
      contentContainerStyle={styles.content} initialNumToRender={4} windowSize={3}
      renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={copy.preview(item.label)}
        accessibilityState={{ selected: item.id === selectedKey, disabled }} disabled={disabled} onPress={() => onPreview(item)}
        style={({ pressed }) => [styles.option, { width: fontScale >= 1.5 ? 220 : 156 }, item.id === selectedKey && styles.selected, pressed && styles.pressed]}>
        {item.imageUrl ? <RemoteImage uri={item.imageUrl} label={item.label} usage="thumbnail" resizeMode="cover" style={styles.image} />
          : <View accessibilityLabel={copy.noImage} style={[styles.image, styles.placeholder]}><OutlineIcon name="image" size={24} color={colors.muted} /></View>}
        <View style={styles.text}><Text numberOfLines={2} style={styles.label}>{item.label}</Text>{!item.available ? <Text style={styles.empty}>{copy.unavailable}</Text> : null}</View>
      </Pressable>} />
    <Pressable accessibilityRole="button" accessibilityLabel={copy.allVariants} onPress={onAll} style={({ pressed }) => [styles.all, pressed && styles.pressed]}>
      <Text style={styles.label}>{hasMore ? copy.more : copy.all}</Text><AppIcon name="chevron-right" size={16} color={colors.muted} />
    </Pressable>
  </View>;
}
const styles = StyleSheet.create({
  rail: { paddingVertical: spacing.sm, flexDirection: "row", alignItems: "stretch", backgroundColor: colors.softFill },
  list: { flex: 1, minWidth: 0 }, content: { paddingLeft: spacing.md, gap: spacing.xs },
  option: { borderWidth: 2, borderColor: colors.line, borderRadius: radii.sm, padding: spacing.xxs, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  selected: { borderColor: colors.ink, backgroundColor: colors.surface }, image: { width: 48, height: 48, borderRadius: radii.xs, overflow: "hidden", backgroundColor: colors.softFill },
  placeholder: { alignItems: "center", justifyContent: "center" }, text: { flex: 1, minWidth: 0 },
  label: { ...typography.small, color: colors.ink }, empty: { ...typography.utility, color: colors.muted, textAlign: "center" },
  all: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, paddingHorizontal: spacing.xs, flexDirection: "row", gap: spacing.xxs, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.68 },
});
