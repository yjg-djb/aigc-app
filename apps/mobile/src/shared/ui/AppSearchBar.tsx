import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from "react-native";

import { colors, radii, touchTargets, typography } from "../theme/tokens";
import { OutlineIcon } from "./OutlineIcon";

export type AppSearchBarSurface = "muted" | "white";

type SharedProps = {
  readonly placeholder: string;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly surface?: AppSearchBarSurface;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
};

type EditableSearchBarProps = SharedProps & {
  readonly readOnlyTrigger?: false;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onSubmit?: () => void;
  readonly onClear?: () => void;
  readonly submitLabel?: string;
  readonly submitAccessibilityLabel?: string;
  readonly submitAccessibilityHint?: string;
  readonly clearAccessibilityLabel?: string;
  readonly autoFocus?: boolean;
  readonly maxLength?: number;
  readonly autoCapitalize?: TextInputProps["autoCapitalize"];
  readonly autoCorrect?: boolean;
};

type ReadOnlyTriggerSearchBarProps = SharedProps & {
  readonly readOnlyTrigger: true;
  readonly onPress: () => void;
};

export type AppSearchBarProps = EditableSearchBarProps | ReadOnlyTriggerSearchBarProps;

const ICON_AND_PLACEHOLDER_COLOR = "#8C8C93";
const BAR_HIT_SLOP = { top: 4, bottom: 4 } as const;
const SUBMIT_HIT_SLOP = { top: 4, bottom: 4, right: 4 } as const;

export function AppSearchBar(props: AppSearchBarProps) {
  const surfaceStyle = props.surface === "white" ? styles.whiteSurface : styles.mutedSurface;

  if (props.readOnlyTrigger) {
    return (
      <Pressable
        accessibilityHint={props.accessibilityHint}
        accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
        accessibilityRole="button"
        hitSlop={BAR_HIT_SLOP}
        onPress={props.onPress}
        style={({ pressed }) => [styles.container, surfaceStyle, props.style, pressed && styles.pressed]}
        testID={props.testID}
      >
        <OutlineIcon color={ICON_AND_PLACEHOLDER_COLOR} name="search" size={16} />
        <Text numberOfLines={1} style={styles.placeholderText}>
          {props.placeholder}
        </Text>
      </Pressable>
    );
  }

  const hasInlineSubmit = Boolean(props.submitLabel && props.onSubmit);

  return (
    <View
      style={[
        styles.container,
        surfaceStyle,
        hasInlineSubmit && styles.containerWithSubmit,
        props.style,
      ]}
      testID={props.testID}
    >
      <OutlineIcon color={ICON_AND_PLACEHOLDER_COLOR} name="search" size={16} />
      <TextInput
        accessibilityHint={props.accessibilityHint}
        accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={props.autoCorrect}
        autoFocus={props.autoFocus}
        maxLength={props.maxLength}
        onChangeText={props.onChangeText}
        onSubmitEditing={props.onSubmit ? () => props.onSubmit?.() : undefined}
        placeholder={props.placeholder}
        placeholderTextColor={ICON_AND_PLACEHOLDER_COLOR}
        returnKeyType="search"
        style={styles.input}
        value={props.value}
      />
      {props.value && props.onClear ? (
        <Pressable
          accessibilityLabel={props.clearAccessibilityLabel ?? "清空搜索"}
          accessibilityRole="button"
          hitSlop={touchTargets.compactIconHitSlop}
          onPress={props.onClear}
          style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}
        >
          <OutlineIcon color={colors.inverse} name="close" size={12} />
        </Pressable>
      ) : null}
      {hasInlineSubmit ? (
        <View style={styles.submitGroup}>
          <View style={styles.divider} />
          <Pressable
            accessibilityHint={props.submitAccessibilityHint}
            accessibilityLabel={props.submitAccessibilityLabel ?? props.submitLabel}
            accessibilityRole="button"
            hitSlop={SUBMIT_HIT_SLOP}
            onPress={() => props.onSubmit?.()}
            style={({ pressed }) => [styles.submitButton, pressed && styles.pressed]}
          >
            <Text style={styles.submitLabel}>{props.submitLabel}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 44,
    borderRadius: radii.sm,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 12,
    paddingRight: 12,
    gap: 7,
  },
  containerWithSubmit: {
    paddingRight: 0,
  },
  mutedSurface: {
    backgroundColor: "#F3F4F6",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.06)",
  },
  whiteSurface: {
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.08)",
  },
  input: {
    flex: 1,
    minWidth: 0,
    alignSelf: "stretch",
    fontFamily: typography.body.fontFamily,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "400",
    paddingVertical: 0,
    includeFontPadding: false,
    textAlignVertical: "center",
    color: colors.ink,
  },
  placeholderText: {
    flex: 1,
    minWidth: 0,
    fontFamily: typography.body.fontFamily,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "400",
    includeFontPadding: false,
    color: ICON_AND_PLACEHOLDER_COLOR,
  },
  clearButton: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#D4D4D8",
    alignItems: "center",
    justifyContent: "center",
  },
  submitGroup: {
    flexDirection: "row",
    alignItems: "center",
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 16,
    backgroundColor: "rgba(0,0,0,0.12)",
    marginLeft: 2,
  },
  submitButton: {
    height: 44,
    paddingLeft: 10,
    paddingRight: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  submitLabel: {
    fontFamily: typography.label.fontFamily,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "700",
    includeFontPadding: false,
    color: colors.ink,
  },
  pressed: {
    opacity: 0.62,
  },
});
