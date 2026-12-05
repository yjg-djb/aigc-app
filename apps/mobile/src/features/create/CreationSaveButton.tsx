import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, touchTargets } from "../../shared/theme/tokens";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

export type CreationSaveState = "idle" | "saving" | "saved";
/** State-aware corner action: quiet until ready, solid ink circle once actionable. */
export function CreationSaveButton({ state, onPress, onAnimationComplete, label = copy.confirmDesign, disabled = false,
  ready = false, icon = "check", savingLabel = copy.savingDesign, savedLabel = copy.designSaved, hint }: {
  state: CreationSaveState; onPress: () => void; onAnimationComplete: () => void; label?: string; disabled?: boolean;
  ready?: boolean; icon?: OutlineIconName; savingLabel?: string; savedLabel?: string; hint?: string;
}) {
  const complete = useRef(onAnimationComplete);
  useEffect(() => { complete.current = onAnimationComplete; }, [onAnimationComplete]);
  useEffect(() => {
    if (state !== "saved") return;
    complete.current();
  }, [state]);
  const highlighted = ready || state === "saving" || state === "saved";
  return <Pressable accessibilityRole="button" accessibilityLabel={state === "saving" ? savingLabel : state === "saved" ? savedLabel : label} accessibilityHint={hint}
    accessibilityState={{ disabled: disabled || state !== "idle", busy: state === "saving" }} disabled={disabled || state !== "idle"}
    onPress={onPress} style={({ pressed }) => [styles.target, (pressed || disabled || state === "saving") && styles.pressed]}>
    <View style={[styles.badge, highlighted ? styles.badgeReady : styles.badgeIdle]}>
      <OutlineIcon name={icon} size={highlighted ? 20 : 24} color={highlighted ? colors.inverse : colors.ink} />
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  target: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  badge: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  badgeIdle: { opacity: 0.3 },
  badgeReady: {
    backgroundColor: colors.ink,
    shadowColor: "#000000",
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  pressed: { opacity: 0.55 },
});
