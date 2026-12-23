import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, BackHandler, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, motion, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { AppIcon } from "../../shared/ui/AppIcon";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { mediaCopy } from "../../shared/messages/media.zh-CN.ts";
import { useHoldGesture, type HoldToTalk } from "./useHoldToTalk.ts";
import { useAndroidPromptCaret } from "./useAndroidPromptCaret";

type Props = {
  toolsExpanded?: boolean; onToolsExpanded?: (value: boolean) => void;
  inputLocked?: boolean; prompt: string; quotedText?: string; referenceName: string; generating: boolean;
  /** Images attached to the next message, shown directly above the input. */
  attachments?: ReactNode;
  onLayout?: (height: number) => void; onFocus?: () => void; onRequestLogin?: () => void;
  onChange: (value: string) => void; onSubmit: () => void;
  onClearQuote?: () => void; onClearReference: () => void; onReference: () => void; onIP: () => void;
  /** Hold to talk on the field itself (ADR-0014); there is no separate microphone button. */
  voiceHold?: Pick<HoldToTalk, "begin" | "move" | "release">;
};
const copy = zhCN.createComposer;

/** Local input tools reuse the existing callbacks; opening them never submits a generation. */
export function CreatePromptComposer({ toolsExpanded, onToolsExpanded, inputLocked = false, prompt, quotedText, referenceName, generating, attachments, onLayout, onFocus,
  onRequestLogin, onChange, onSubmit, onClearQuote, onClearReference, onReference, onIP, voiceHold }: Props) {
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = toolsExpanded ?? localExpanded;
  const setExpanded = useCallback((value: boolean) => { setLocalExpanded(value); onToolsExpanded?.(value); }, [onToolsExpanded]);
  const [toolsMounted, setToolsMounted] = useState(expanded);
  const [toolsHeight, setToolsHeight] = useState(touchTargets.minimum + spacing.md * 2 + typography.utility.lineHeight + spacing.xs * 2);
  if (expanded && !toolsMounted) setToolsMounted(true);
  const inputRef = useRef<TextInput>(null);
  const pendingFocus = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPendingFocus = useCallback(() => {
    if (pendingFocus.current !== null) clearTimeout(pendingFocus.current);
    pendingFocus.current = null;
  }, []);
  useEffect(() => cancelPendingFocus, [cancelPendingFocus]);
  const fieldTouch = useRef<{ x: number; y: number } | null>(null);
  const [focused, setFocused] = useState(false);
  // While a hold is talking the text input is not editable, so the platform's own long press cannot focus it,
  // raise the keyboard or open the paste menu under the voice panel.
  const [holding, setHolding] = useState(false);
  const caret = useAndroidPromptCaret(inputRef, prompt, !inputLocked && !onRequestLogin && !holding);
  // Only the unfocused field turns a long press into voice; once typing, a long press selects and pastes as usual.
  const gesture = useHoldGesture(voiceHold, !onRequestLogin && !inputLocked && !focused, () => {
    cancelPendingFocus(); caret.blur(); fieldTouch.current = null; setHolding(true); setExpanded(false); inputRef.current?.blur(); Keyboard.dismiss();
  });
  useEffect(() => { if (inputLocked || onRequestLogin || holding) cancelPendingFocus(); }, [inputLocked, onRequestLogin, holding, cancelPendingFocus]);
  // iOS: the field owns the unfocused touch and focuses the input itself. Its container must stay interactive
  // ("box-only", not "none"): "none" turns off UIKit user interaction for the whole subtree and the input could then
  // not become first responder, so a tap never raised the keyboard (iOS 29-31).
  // Android: a programmatic focus from the field did not hold (no keyboard, or it flashed and closed; build 22-23),
  // so the tap goes to the native input as in every other text field; raw touches still bubble to the field for the hold.
  const ownsTouch = Platform.OS === "ios" && !!voiceHold && !focused;
  const finishTouch = () => {
    const tap = fieldTouch.current; fieldTouch.current = null;
    if (gesture.end()) { setHolding(false); return; }
    if (!tap || onRequestLogin || inputLocked) return;
    if (Platform.OS === "ios") { caret.focusFromField(); return; }
    // Android: the native input focuses itself; a tap on the field's padding or counter still reaches the input.
    cancelPendingFocus();
    pendingFocus.current = setTimeout(() => {
      pendingFocus.current = null;
      caret.focusFromField();
    }, 50);
  };
  const [contentHeight, setContentHeight] = useState(0);
  const [reveal] = useState(() => new Animated.Value(0));
  const reducedMotion = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const lineHeight = typography.input.lineHeight * fontScale;
  const minimumHeight = Math.max(touchTargets.minimum, lineHeight + spacing.md);
  const maximumHeight = lineHeight * 4 + spacing.md;
  const inputHeight = Math.min(maximumHeight, Math.max(minimumHeight, prompt ? contentHeight + spacing.md : 0));
  const disabled = generating || !prompt.trim();

  useEffect(() => {
    let current = true;
    const animation = Animated.timing(reveal, { toValue: expanded ? 1 : 0,
      duration: reducedMotion ? 0 : motion.standardNavigation, useNativeDriver: false });
    animation.start(({ finished }) => { if (current && finished && !expanded) setToolsMounted(false); });
    return () => { current = false; animation.stop(); };
  }, [expanded, reducedMotion, reveal]);
  useEffect(() => {
    if (!expanded) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => { setExpanded(false); return true; });
    return () => back.remove();
  }, [expanded, setExpanded]);
  const openTool = (action: () => void) => { cancelPendingFocus(); caret.cancel(); setExpanded(false); Keyboard.dismiss(); action(); };

  return <View testID="create-composer" onLayout={event => onLayout?.(event.nativeEvent.layout.height)}
    onAccessibilityEscape={() => setExpanded(false)} style={styles.area}>
    {quotedText ? <View style={styles.attachment}><Text numberOfLines={1} style={styles.attachmentText}>{copy.quoting}{quotedText}</Text>
      <Pressable accessibilityLabel={copy.clearQuote} accessibilityRole="button" onPress={onClearQuote} style={styles.iconButton}><OutlineIcon name="close" size={16} /></Pressable></View> : null}
    {referenceName ? <View style={styles.attachment}><Text style={styles.attachmentText}>{copy.reference}</Text><Text numberOfLines={1} style={[styles.attachmentText, styles.referenceName]}>{referenceName}</Text>
      <Pressable accessibilityLabel={copy.clearReference} accessibilityRole="button" onPress={onClearReference} style={styles.iconButton}><OutlineIcon name="close" size={16} /></Pressable></View> : null}
    {attachments}
    <View style={styles.row}>
      <View style={styles.unifiedBox}>
        {/* collapsable={false}: a layout-only view is flattened away natively, so its touch handlers never ran and a tap
            did not focus the field on iOS 29 (2026-11-04). Owning the touch also keeps ancestors from taking the tap. */}
        <View style={styles.field} collapsable={false}
          onStartShouldSetResponder={() => ownsTouch && !onRequestLogin}
          onResponderTerminationRequest={() => false}
          onTouchStart={event => { cancelPendingFocus(); caret.cancel(); fieldTouch.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }; gesture.start(event.nativeEvent.pageY); }}
          onTouchMove={event => { const start = fieldTouch.current; if (gesture.move(event.nativeEvent.pageY, start?.y ?? null)) return; if (start && Math.hypot(event.nativeEvent.pageX - start.x, event.nativeEvent.pageY - start.y) > 8) fieldTouch.current = null; }}
          onTouchCancel={() => { cancelPendingFocus(); fieldTouch.current = null; if (gesture.end()) setHolding(false); }}
          onTouchEnd={finishTouch}>
          {onRequestLogin ? <Pressable accessibilityLabel={zhCN.createCanvas.signInToDescribe} accessibilityRole="button" onPress={onRequestLogin}
            style={[styles.lockedInput, { minHeight: minimumHeight }]}><Text numberOfLines={1} style={styles.placeholder}>{zhCN.createCanvas.signInToDescribe}</Text></Pressable>
            : /* collapsable={false} (root cause of "a tap never raises the keyboard", iOS 29-32): Fabric keeps a
                 "box-only"/"none" view but flattens a plain "auto" one. Focusing switched this container to "auto", so
                 it was flattened in the same commit, its text view removed and re-inserted, and it lost first
                 responder: the keyboard started to rise and dropped at once. A fixed native view keeps the input. */
              <View collapsable={false} pointerEvents={ownsTouch ? "box-only" : "auto"} style={styles.inputContainer}>
              <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.measureLayer}>
                <Text accessible={false}
                  onTextLayout={event => { const lines = event.nativeEvent.lines; setContentHeight(lines.reduce((height, line) => Math.max(height, line.y + line.height), 0)); }}
                  style={styles.measure}>{prompt + "\u200b"}</Text>
              </View>
              <TextInput editable={!inputLocked && !holding} ref={inputRef} showSoftInputOnFocus accessibilityLabel={copy.description} accessibilityHint={voiceHold ? `${copy.sendHint}；${mediaCopy.voice.holdHint}` : copy.sendHint} multiline maxLength={240} value={prompt}
              cursorColor={Platform.OS === "android" ? colors.ink : undefined}
              caretHidden={Platform.OS === "android" ? false : undefined}
              onSelectionChange={caret.selectionChange}
              accessibilityActions={voiceHold && !inputLocked ? [{ name: "voice", label: mediaCopy.voice.holdAction }] : undefined}
              onAccessibilityAction={event => { if (event.nativeEvent.actionName === "voice" && voiceHold) { cancelPendingFocus(); caret.blur(); Keyboard.dismiss(); voiceHold.begin(true); } }}
              returnKeyType="send" submitBehavior="submit" onSubmitEditing={() => { if (!disabled) { cancelPendingFocus(); caret.cancel(); fieldTouch.current = null; Keyboard.dismiss(); onSubmit(); } }}
              onFocus={() => { cancelPendingFocus(); caret.focus(); setFocused(true); setExpanded(false); onFocus?.(); }} onBlur={() => { cancelPendingFocus(); caret.blur(); setFocused(false); }} onChangeText={value => { caret.changeText(value); onChange(value); }}
              placeholder={fontScale >= 1.5 ? copy.description : quotedText ? copy.quotePlaceholder : copy.placeholder} placeholderTextColor={colors.quiet}
              scrollEnabled={contentHeight + spacing.md > maximumHeight} style={[styles.input, { height: inputHeight }]} /></View>}
          {prompt.length >= 180 ? <Text accessibilityLabel={copy.count(prompt.length)} style={[styles.counter, prompt.length >= 230 && styles.counterNearLimit]}>{prompt.length}/240</Text> : null}
        </View>
        <View style={styles.inlineActions}>
          <Pressable accessibilityLabel={expanded ? copy.collapse : copy.expand} accessibilityRole="button" accessibilityState={{ expanded }}
            onPress={() => { cancelPendingFocus(); caret.cancel(); if (!expanded) Keyboard.dismiss(); setExpanded(!expanded); }} style={({ pressed }) => [styles.inlinePlusButton, pressed && styles.pressed]}>
            <AppIcon name={expanded ? "close" : "plus"} color={colors.secondaryInk} size={20} />
          </Pressable>
          {!disabled && !onRequestLogin && !inputLocked ? (
            <Pressable accessibilityLabel="发送" accessibilityRole="button"
              onPress={() => { cancelPendingFocus(); caret.cancel(); fieldTouch.current = null; Keyboard.dismiss(); onSubmit(); }}
              style={({ pressed }) => [styles.sendButton, pressed && styles.pressed]}>
              <OutlineIcon name="chevronUp" color={colors.inverse} size={18} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
    {toolsMounted ? <Animated.View testID="create-input-tools" pointerEvents={expanded ? "auto" : "none"}
      accessibilityElementsHidden={!expanded} importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
      style={{ overflow: "hidden", height: reveal.interpolate({ inputRange: [0, 1], outputRange: [0, toolsHeight] }), opacity: reveal,
      transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [spacing.lg, 0] }) }] }}>
      <View onLayout={event => setToolsHeight(event.nativeEvent.layout.height)} style={[styles.tools, styles.toolContents]}>

      <Pressable accessibilityLabel={copy.addReference} accessibilityRole="button" onPress={() => openTool(onReference)} style={({ pressed }) => [styles.tool, pressed && styles.pressed]}>
        <View style={styles.toolIcon}><OutlineIcon name="image" color={colors.secondaryInk} size={26} /></View><Text style={styles.toolText}>{copy.image}</Text>
      </Pressable>
      <Pressable accessibilityLabel={copy.ip} accessibilityRole="button" onPress={() => openTool(onIP)} style={({ pressed }) => [styles.tool, pressed && styles.pressed]}>
        <View style={styles.toolIcon}><OutlineIcon name="puzzle" color={colors.secondaryInk} size={26} /></View><Text style={styles.toolText}>{copy.ip}</Text>
      </Pressable>
      </View>
    </Animated.View> : null}
  </View>;
}

const styles = StyleSheet.create({
  area: { flexShrink: 0, paddingHorizontal: 14, paddingTop: spacing.xs, paddingBottom: spacing.xs },
  row: { flexDirection: "row", alignItems: "flex-end" },
  unifiedBox: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-end", borderRadius: radii.sm, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingLeft: 14, paddingRight: 6 },
  field: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" },
  inputContainer: { flex: 1, minWidth: 0 },
  // Independent native text measurement avoids the fixed-height iOS TextInput
  // reporting its old viewport instead of the wrapped text's natural height.
  measureLayer: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 },
  measure: { ...typography.input, includeFontPadding: false },
  input: { minWidth: 0, ...typography.input, color: colors.ink, paddingHorizontal: 0, paddingVertical: spacing.md / 2, includeFontPadding: false, textAlignVertical: "center" },
  lockedInput: { flex: 1, minWidth: 0, justifyContent: "center" },
  placeholder: { ...typography.input, color: colors.quiet },
  counter: { ...typography.caption, color: colors.muted, marginLeft: spacing.xs },
  counterNearLimit: { color: colors.rose, fontWeight: "700" },
  inlineActions: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: touchTargets.minimum, paddingVertical: 4 },
  inlinePlusButton: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  sendButton: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  iconButton: { width: touchTargets.minimum, height: touchTargets.minimum, alignItems: "center", justifyContent: "center" },
  toolContents: { position: "absolute", top: 0, left: 0, right: 0 },
  tools: { flexDirection: "row", flexWrap: "wrap", gap: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs },
  tool: { minWidth: touchTargets.minimum, alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.sm },
  toolIcon: { width: touchTargets.minimum + spacing.md, height: touchTargets.minimum + spacing.md, borderRadius: radii.md, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center" },
  toolText: { ...typography.utility, color: colors.secondaryInk },
  attachment: { minHeight: touchTargets.minimum, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  attachmentText: { ...typography.utility, color: colors.muted, flexShrink: 1 },
  referenceName: { flex: 1 },
  pressed: { opacity: 0.68 },
});
