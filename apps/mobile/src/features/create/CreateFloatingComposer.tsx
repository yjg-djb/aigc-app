import type { ComponentProps } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { KeyboardSyncView } from "../../shared/layout/KeyboardSyncView.tsx";
import { colors } from "../../shared/theme/tokens";
import { CreatePromptComposer } from "./CreatePromptComposer";

type Props = ComponentProps<typeof CreatePromptComposer> & {
  readonly composerAnim: Animated.Value;
  readonly hidden: boolean;
  readonly composing: boolean;
  readonly iosKeyboardLift?: Animated.Value;
  readonly iosKeyboardSyncId?: string | null;
};

/** Docked floating composer with an outer native-sync/native-driver layer for iOS keyboard tracking
 * and an inner layer for scroll-to-hide reveal so neither animation interferes with the other. */
export function CreateFloatingComposer({
  composerAnim,
  hidden,
  composing,
  iosKeyboardLift,
  iosKeyboardSyncId = null,
  ...composerProps
}: Props) {
  const inner = (
    <Animated.View
      testID="create-composer-container"
      style={[
        styles.surface,
        composing && styles.composing,
        {
          opacity: composerAnim,
          transform: [{ translateY: composerAnim.interpolate({ inputRange: [0, 1], outputRange: [68, 0] }) }],
        },
      ]}
    >
      {iosKeyboardLift || iosKeyboardSyncId ? <View pointerEvents="none" style={styles.backdrop} /> : null}
      <CreatePromptComposer {...composerProps} />
    </Animated.View>
  );

  if (iosKeyboardLift) {
    return (
      <KeyboardSyncView
        testID="create-composer-lift"
        nativeSyncId={iosKeyboardSyncId}
        lift={iosKeyboardLift}
        pointerEvents={hidden ? "none" : "auto"}
        style={styles.anchor}
      >
        {inner}
      </KeyboardSyncView>
    );
  }

  return (
    <View testID="create-composer-lift" pointerEvents={hidden ? "none" : "auto"} style={styles.anchor}>
      {inner}
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 25,
  },
  surface: {
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  backdrop: {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    height: 600,
    backgroundColor: colors.surface,
  },
  composing: {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 8,
  },
});
