import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { mediaCopy } from "../../shared/messages/media.zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { openApplicationSettings } from "../../platform/media/openApplicationSettings.ts";
import type { HoldToTalk } from "./useHoldToTalk.ts";

const copy = mediaCopy.voice;
const BARS = [0.45, 0.8, 1, 0.7, 0.5] as const;
const RELEASE_PANEL_HEIGHT = 140;

/** Hold-to-talk feedback over the create screen. While a finger is held it never takes touches,
 * so the gesture stays with the prompt field underneath; only a failure or a screen-reader start is interactive. */
export function VoiceHoldOverlay({ hold }: { readonly hold: HoldToTalk }) {
  const { phase, cancelling, tapMode, status, failure } = hold;
  if (phase === "idle") return null;
  if (phase === "short") return <View pointerEvents="none" style={styles.shortRoot}>
    <Text accessibilityLiveRegion="polite" style={styles.shortText}>{copy.holdTooShort}</Text>
  </View>;
  if (failure) return <View accessibilityViewIsModal style={styles.root}>
    <View style={styles.failureCard}>
      <Text accessibilityLiveRegion="assertive" style={styles.failureText}>{copy.errors[failure]}</Text>
      <View style={styles.failureActions}>
        {failure === "permission-denied" ? <Pressable accessibilityRole="button" onPress={() => { hold.dismiss(); void openApplicationSettings(); }}
          style={({ pressed }) => [styles.failureButton, pressed && styles.pressed]}><Text style={styles.failureLabel}>{copy.settings}</Text></Pressable> : null}
        <Pressable accessibilityRole="button" onPress={hold.dismiss} style={({ pressed }) => [styles.failureButton, pressed && styles.pressed]}>
          <Text style={styles.failureLabel}>{copy.dismiss}</Text></Pressable>
      </View>
    </View>
  </View>;
  const settling = phase === "settling";
  const label = settling ? copy.processing : cancelling ? copy.releaseToCancel : status === "listening" ? copy.listening : copy.preparing;
  return <View pointerEvents={tapMode ? "box-none" : "none"} style={styles.root}>
    <View style={styles.center}>
      <View style={[styles.bubble, cancelling && styles.bubbleCancelling]}><VoiceBars live={status === "listening" && !settling && !cancelling} /></View>
      <Text accessibilityLiveRegion="polite" style={styles.label}>{label}</Text>
    </View>
    {settling ? null : tapMode
      ? <View style={styles.tapActions}>
        <Pressable accessibilityRole="button" onPress={() => hold.release(true)} style={({ pressed }) => [styles.tapButton, pressed && styles.pressed]}>
          <Text style={styles.tapLabel}>{copy.cancelHold}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => hold.release(false)} style={({ pressed }) => [styles.tapButton, styles.tapPrimary, pressed && styles.pressed]}>
          <Text style={[styles.tapLabel, styles.tapPrimaryLabel]}>{copy.finishHold}</Text></Pressable>
      </View>
      // Keeping the finger inside the panel releases to text; leaving it (above its top edge) selects cancel.
      : <ReleasePanel cancelling={cancelling} onTop={hold.setCancelBoundary} />}
  </View>;
}

/** The release area. Its window top edge is the cancel boundary for the held finger. */
function ReleasePanel({ cancelling, onTop }: { readonly cancelling: boolean; readonly onTop: (y: number | null) => void }) {
  const panel = useRef<View>(null);
  useEffect(() => () => onTop(null), [onTop]);
  return <View ref={panel} collapsable={false} onLayout={() => panel.current?.measureInWindow?.((_x, y) => onTop(y))}
    style={[styles.releasePanel, cancelling && styles.releasePanelCancelling]}>
    {cancelling ? null : <Text style={styles.releaseHint}>{copy.slideToCancel}</Text>}
    <Text style={[styles.releaseText, cancelling && styles.releaseTextCancelling]}>{cancelling ? copy.releaseCancelShort : copy.releaseToText}</Text>
  </View>;
}

/** Listening indicator. The system recognizer reports no levels to JS, so this shows activity, not volume. */
function VoiceBars({ live }: { readonly live: boolean }) {
  const reducedMotion = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  const moving = live && !reducedMotion;
  useEffect(() => {
    if (!moving) { pulse.setValue(0); return; }
    const loop = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true, isInteraction: false }));
    loop.start();
    return () => loop.stop();
  }, [moving, pulse]);
  return <View accessible={false} style={styles.bars}>
    {BARS.map((height, index) => <Animated.View key={index} style={[styles.bar, { height: 34 * height,
      transform: [{ scaleY: moving ? pulse.interpolate({ inputRange: [0, 0.5, 1], outputRange: index % 2 ? [1, 0.45, 1] : [0.5, 1, 0.5] }) : 1 }] }]} />)}
  </View>;
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: colors.deepScrim, justifyContent: "center", alignItems: "center" },
  // Sits just above the release panel (approved 2026-11-04: lower bubble, no disclosure line, no cancel button).
  center: { position: "absolute", left: 0, right: 0, bottom: RELEASE_PANEL_HEIGHT + spacing.xl, alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.xl },
  bubble: { minWidth: 168, height: 84, borderRadius: radii.lg, backgroundColor: colors.brandBlue, alignItems: "center", justifyContent: "center" },
  bubbleCancelling: { backgroundColor: colors.rose },
  bars: { flexDirection: "row", alignItems: "center", gap: spacing.xs, height: 40 },
  bar: { width: 5, borderRadius: 3, backgroundColor: colors.inverse },
  label: { ...typography.heading, color: colors.inverse, textAlign: "center" },
  releasePanel: { position: "absolute", left: 0, right: 0, bottom: 0, height: RELEASE_PANEL_HEIGHT, borderTopLeftRadius: RELEASE_PANEL_HEIGHT, borderTopRightRadius: RELEASE_PANEL_HEIGHT,
    backgroundColor: colors.glass, alignItems: "center", justifyContent: "center", gap: spacing.xxs },
  releasePanelCancelling: { backgroundColor: colors.inverseControl },
  releaseHint: { ...typography.caption, color: colors.muted },
  releaseText: { ...typography.heading, color: colors.ink },
  releaseTextCancelling: { color: colors.inverse },
  tapActions: { position: "absolute", left: spacing.lg, right: spacing.lg, bottom: spacing.xl, flexDirection: "row", gap: spacing.sm },
  tapButton: { flex: 1, minHeight: touchTargets.minimum + spacing.xs, borderRadius: radii.pill, backgroundColor: colors.inverseControl, alignItems: "center", justifyContent: "center" },
  tapPrimary: { backgroundColor: colors.surface },
  tapLabel: { ...typography.label, color: colors.inverse },
  tapPrimaryLabel: { color: colors.ink },
  failureCard: { width: "84%", maxWidth: 340, borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, gap: spacing.md },
  failureText: { ...typography.body, color: colors.ink, textAlign: "center" },
  failureActions: { flexDirection: "row", gap: spacing.sm },
  failureButton: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  failureLabel: { ...typography.label, color: colors.ink },
  shortRoot: { ...StyleSheet.absoluteFill, justifyContent: "flex-end", alignItems: "center", paddingBottom: 120 },
  shortText: { ...typography.small, color: colors.inverse, backgroundColor: colors.darkGlass, borderRadius: radii.pill, overflow: "hidden", paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  pressed: { opacity: 0.68 },
});
