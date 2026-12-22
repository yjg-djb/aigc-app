import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

/** Keep the creation canvas completely static at its resting size while composing so the keyboard + composer rise cleanly over it without shrinking or sidebars. */
export function resolveCreatePreviewSize(width: number, height: number, availableHeight: number, composerHeight: number, editing: boolean) {
  void availableHeight;
  void composerHeight;
  void editing;
  return { width, height };
}

export function CreateCanvasPreview({ children, width, height, availableHeight, composerHeight, editing, style, label, onTouchStart }: {
  children: ReactNode; width: number; height: number; availableHeight: number; composerHeight: number;
  editing: boolean; style: StyleProp<ViewStyle>; label: string; onTouchStart?: () => void;
}) {
  const target = resolveCreatePreviewSize(width, height, availableHeight, composerHeight, editing);
  return <View testID="create-hero" collapsable={false} accessibilityLabel={label} onTouchStart={onTouchStart}
    style={[style, styles.preview, { height: target.height, width: target.width }]}>
    {children}
  </View>;
}
const styles = StyleSheet.create({ preview: { alignSelf: "center", flexShrink: 0 } });
