import { Platform, SafeAreaView, StatusBar, StyleSheet, type ViewProps } from "react-native";

/** Existing RN-core compatibility boundary shared by the main window and modals.
 * Android's core SafeAreaView does not inset content. Use its measured status
 * bar height; do not assume a device-specific notch or bottom gesture inset.
 */
export function AppSafeArea({ children, style, ...props }: ViewProps) {
  return <SafeAreaView {...props} style={[styles.fill, style, {
    paddingTop: Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 0,
  }]}>{children}</SafeAreaView>;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
