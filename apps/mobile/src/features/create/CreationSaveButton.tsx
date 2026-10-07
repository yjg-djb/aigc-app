import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { colors, motion, touchTargets } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

export type CreationSaveState = "idle" | "saving" | "saved";
/** Only an authoritative confirmation can set saved; the circle never predicts success. */
export function CreationSaveButton({ state, onPress, onAnimationComplete, label = copy.confirmDesign, disabled = false,
  savingLabel = copy.savingDesign, savedLabel = copy.designSaved, hint }: {
  state: CreationSaveState; onPress: () => void; onAnimationComplete: () => void; label?: string; disabled?: boolean;
  savingLabel?: string; savedLabel?: string; hint?: string;
}) {
  const reducedMotion = useReducedMotion();
  const [rotation] = useState(() => new Animated.Value(0));
  const complete = useRef(onAnimationComplete);
  useEffect(() => { complete.current = onAnimationComplete; }, [onAnimationComplete]);
  useEffect(() => {
    rotation.setValue(0);
    if (state === "idle") return;
    if (reducedMotion) { if (state === "saved") complete.current(); return; }
    const turn = Animated.timing(rotation, { toValue: 1, duration: motion.confirmSave,
      easing: Easing.linear, useNativeDriver: true, isInteraction: false });
    const animation = state === "saving" ? Animated.loop(turn) : turn;
    animation.start(({ finished } = { finished: false }) => {
      if (finished && state === "saved") complete.current();
    });
    return () => animation.stop();
  }, [state, reducedMotion, rotation]);
  return <Pressable accessibilityRole="button" accessibilityLabel={state === "saving" ? savingLabel : state === "saved" ? savedLabel : label} accessibilityHint={hint}
    accessibilityState={{ disabled: disabled || state !== "idle", busy: state === "saving" }} disabled={disabled || state !== "idle"}
    onPress={onPress} style={({ pressed }) => [styles.target, (pressed || disabled) && styles.pressed]}>
    <OutlineIcon name="check" />
    {state !== "idle" ? <View pointerEvents="none" style={styles.ringSlot}>
      <Animated.View testID={state === "saved" ? "creation-saved-ring" : "creation-saving-ring"}
        style={[styles.ring, { transform: [{ rotate: rotation.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }] }]} />
    </View> : null}
  </Pressable>;
}
const styles = StyleSheet.create({
  target: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  ringSlot: { position: "absolute", width: 36, height: 36 },
  ring: { width: 36, height: 36, borderRadius: 18, borderWidth: 1.5, borderColor: colors.ink, borderTopColor: "transparent" },
  pressed: { opacity: 0.55 },
});
