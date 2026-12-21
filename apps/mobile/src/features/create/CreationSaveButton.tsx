import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

export type CreationSaveState = "idle" | "saving" | "saved";
/** State-aware corner action: can stay hidden until ready (Create confirm pill) or remain quiet until actionable (Studio generate). */
export function CreationSaveButton({ state, onPress, onAnimationComplete, label = copy.confirmDesign, disabled = false,
  ready = false, hideWhenIdle = false, pillLabel, icon = "check", savingLabel = copy.savingDesign, savedLabel = copy.designSaved, hint }: {
  state: CreationSaveState; onPress: () => void; onAnimationComplete: () => void; label?: string; disabled?: boolean;
  ready?: boolean; hideWhenIdle?: boolean; pillLabel?: string; icon?: OutlineIconName; savingLabel?: string; savedLabel?: string; hint?: string;
}) {
  const complete = useRef(onAnimationComplete);
  useEffect(() => { complete.current = onAnimationComplete; }, [onAnimationComplete]);
  useEffect(() => {
    if (state !== "saved") return;
    complete.current();
  }, [state]);
  const highlighted = ready || state === "saving" || state === "saved";
  if (hideWhenIdle && !highlighted) return null;
  return <Pressable accessibilityRole="button" accessibilityLabel={state === "saving" ? savingLabel : state === "saved" ? savedLabel : label} accessibilityHint={hint}
    accessibilityState={{ disabled: disabled || state !== "idle", busy: state === "saving" }} disabled={disabled || state !== "idle"}
    onPress={onPress} style={({ pressed }) => [pillLabel ? styles.pillTarget : styles.target, (pressed || disabled || state === "saving") && styles.pressed]}>
    {pillLabel ? (
      <View style={[styles.pill, !highlighted && styles.badgeIdle]}>
        <OutlineIcon name={icon} size={15} color={highlighted ? colors.inverse : colors.ink} />
        <Text style={[styles.pillText, !highlighted && styles.pillTextIdle]}>{pillLabel}</Text>
      </View>
    ) : (
      <View style={[styles.badge, highlighted ? styles.badgeReady : styles.badgeIdle]}>
        <OutlineIcon name={icon} size={highlighted ? 20 : 24} color={highlighted ? colors.inverse : colors.ink} />
      </View>
    )}
  </Pressable>;
}
const styles = StyleSheet.create({
  target: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  pillTarget: { minWidth: touchTargets.minimum, minHeight: touchTargets.minimum, alignItems: "flex-end", justifyContent: "center" },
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
  pill: {
    height: 34,
    paddingHorizontal: 13,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    shadowColor: "#000000",
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  pillText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  pillTextIdle: { color: colors.ink },
  pressed: { opacity: 0.55 },
});
