import type { ReactNode } from "react";
import { Animated, View, type StyleProp, type ViewStyle } from "react-native";

/** Container that binds to the first-party iOS UIKit keyboard sync module when available
 * (zero JS transform props so Fabric never conflicts with native Curve 7 transform animations),
 * and seamlessly falls back to native-driver Animated.View on Android and non-native test runtimes. */
export function KeyboardSyncView({
  nativeSyncId,
  lift,
  style,
  pointerEvents,
  testID,
  children,
}: {
  readonly nativeSyncId: string | null;
  readonly lift: Animated.Value;
  readonly style?: StyleProp<ViewStyle>;
  readonly pointerEvents?: "box-none" | "none" | "box-only" | "auto";
  readonly testID?: string;
  readonly children?: ReactNode;
}) {
  if (nativeSyncId) {
    return (
      <View nativeID={nativeSyncId} testID={testID} collapsable={false} pointerEvents={pointerEvents} style={style}>
        {children}
      </View>
    );
  }
  return (
    <Animated.View testID={testID} pointerEvents={pointerEvents} style={[style, { transform: [{ translateY: lift }] }]}>
      {children}
    </Animated.View>
  );
}
