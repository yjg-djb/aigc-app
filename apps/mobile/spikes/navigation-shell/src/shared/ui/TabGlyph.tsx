import { StyleSheet, Text, View } from "react-native";

import { colors, radii } from "../theme/tokens";

const glyphs: Record<string, string> = {
  discover: "⌂",
  create: "✦",
  studio: "◇",
  market: "▣",
  profile: "♙",
};

export function TabGlyph({ name, focused }: { name: string; focused: boolean }) {
  return (
    <View style={[styles.frame, focused && styles.focusedFrame]}>
      <Text style={[styles.glyph, focused && styles.focusedGlyph]}>{glyphs[name] ?? "·"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: 32,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radii.sm,
  },
  focusedFrame: { backgroundColor: colors.ink },
  glyph: { color: colors.muted, fontSize: 20, lineHeight: 23, fontWeight: "700" },
  focusedGlyph: { color: colors.inverse },
});
