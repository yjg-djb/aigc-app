import { useState } from "react";
import { Platform, SafeAreaView, StatusBar, StyleSheet, View, type ColorValue, type ViewProps } from "react-native";

/** Existing RN-core compatibility boundary shared by the main window and modals.
 * Android's core SafeAreaView does not inset content. Use its measured status
 * bar height; do not assume a device-specific notch or bottom gesture inset.
 */
export function AppSafeArea({ children, style, bottomBackgroundColor, onLayout, ...props }: ViewProps & { bottomBackgroundColor?: ColorValue }) {
  const [height, setHeight] = useState(0);
  const [contentBottom, setContentBottom] = useState(0);
  return <SafeAreaView {...props} onLayout={bottomBackgroundColor === undefined ? onLayout : event => { setHeight(event.nativeEvent.layout.height); onLayout?.(event); }} style={[styles.fill, style, {
    paddingTop: Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 0,
  }]}>
    {bottomBackgroundColor !== undefined ? <>
      <View testID="safe-area-content" style={styles.fill} onLayout={event => {
        const { y, height: contentHeight } = event.nativeEvent.layout;
        setContentBottom(y + contentHeight);
      }}>{children}</View>
      {/* Paint only the native bottom inset; top/status colors and content bounds stay independent. */}
      <View testID="safe-area-bottom" pointerEvents="none" accessible={false} style={[styles.bottom, {
        height: contentBottom ? Math.max(0, height - contentBottom) : 0, backgroundColor: bottomBackgroundColor,
      }]} />
    </> : children}
  </SafeAreaView>;
}

const styles = StyleSheet.create({ fill: { flex: 1 }, bottom: { position: "absolute", left: 0, right: 0, bottom: 0 } });
