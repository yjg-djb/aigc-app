import { Pressable, StyleSheet, Text, View } from "react-native";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { colors, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { useMessageUnread } from "./MessageCenterProvider.tsx";

/** Approved option B: reuse the Profile message glyph at its existing 24 px size. */
export function HomeMessageEntry({ onPress }: { readonly onPress: () => void }) {
  const unread = useMessageUnread();
  return <Pressable accessibilityRole="button" accessibilityLabel={unread.label} onPress={onPress} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
    <View><OutlineIcon name="messageSquare" size={24} color={colors.inverse} />
      {unread.count !== null && unread.count > 0 ? <View style={styles.badge}><Text style={styles.count}>{unread.count > 99 ? "99+" : unread.count}</Text></View> : null}
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  button: { width: 48, minHeight: Math.max(58, touchTargets.minimum), alignItems: "center", justifyContent: "center" }, pressed: { opacity: 0.68 },
  badge: { position: "absolute", right: -9, top: -7, minWidth: 17, minHeight: 17, paddingHorizontal: 4, borderRadius: 12, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center" },
  count: { ...typography.caption, fontSize: 10, lineHeight: 15, color: colors.inverse, fontWeight: "600" },
});
