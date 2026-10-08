import { useEffect, useRef } from "react";
import { Pressable, StyleSheet } from "react-native";
import { touchTargets } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";

export type CreationSaveState = "idle" | "saving" | "saved";
/** Stable checkmark. The canvas owns visual feedback; only the server can confirm a save. */
export function CreationSaveButton({ state, onPress, onAnimationComplete, label = copy.confirmDesign, disabled = false,
  savingLabel = copy.savingDesign, savedLabel = copy.designSaved, hint }: {
  state: CreationSaveState; onPress: () => void; onAnimationComplete: () => void; label?: string; disabled?: boolean;
  savingLabel?: string; savedLabel?: string; hint?: string;
}) {
  const complete = useRef(onAnimationComplete);
  useEffect(() => { complete.current = onAnimationComplete; }, [onAnimationComplete]);
  useEffect(() => {
    if (state !== "saved") return;
    complete.current();
  }, [state]);
  return <Pressable accessibilityRole="button" accessibilityLabel={state === "saving" ? savingLabel : state === "saved" ? savedLabel : label} accessibilityHint={hint}
    accessibilityState={{ disabled: disabled || state !== "idle", busy: state === "saving" }} disabled={disabled || state !== "idle"}
    onPress={onPress} style={({ pressed }) => [styles.target, (pressed || disabled || state === "saving") && styles.pressed]}>
    <OutlineIcon name="check" />
  </Pressable>;
}
const styles = StyleSheet.create({
  target: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.55 },
});
