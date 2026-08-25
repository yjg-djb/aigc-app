import { Pressable, StyleSheet, Text, View } from "react-native";

import { PRODUCT_ENTRIES, type ProductEntryKey } from "../../platform/navigation/contract";
import { colors, radii, shadows, spacing, typography } from "../theme/tokens";
import { EntryIcon } from "./EntryIcon";

type Props = {
  active: ProductEntryKey;
  onSelect: (entry: ProductEntryKey) => void;
  badges?: Partial<Record<ProductEntryKey, number>>;
};

export function BottomEntryBar({ active, onSelect, badges = {} }: Props) {
  return (
    <View accessibilityRole="tablist" style={styles.bar}>
      {PRODUCT_ENTRIES.map((entry) => {
        const selected = entry.key === active;
        const badgeCount = badges[entry.key] ?? 0;
        return (
          <Pressable
            key={entry.key}
            accessibilityRole="tab"
            accessibilityLabel={badgeCount ? `${entry.accessibilityLabel}，${badgeCount} 项` : entry.accessibilityLabel}
            accessibilityState={{ selected }}
            onPress={() => onSelect(entry.key)}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            <View style={[styles.iconBox, selected && styles.iconBoxSelected]}>
              <EntryIcon name={entry.key} color={selected ? colors.inverse : colors.muted} />
              {badgeCount ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{badgeCount > 99 ? "99+" : badgeCount}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.label, selected && styles.labelSelected]}>{entry.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    ...shadows.navigation,
    minHeight: 64,
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingHorizontal: spacing.xxs,
    paddingTop: 5,
    paddingBottom: 3,
    flexDirection: "row",
  },
  item: { flex: 1, minHeight: 54, alignItems: "center", justifyContent: "center", gap: 2 },
  pressed: { opacity: 0.58 },
  iconBox: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  iconBoxSelected: { backgroundColor: colors.ink },
  badge: {
    position: "absolute",
    top: -5,
    right: -6,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.ink,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: colors.inverse, fontSize: 8, lineHeight: 10, fontWeight: "800" },
  label: { ...typography.label, color: colors.muted },
  labelSelected: { color: colors.ink, fontWeight: "700" },
});
