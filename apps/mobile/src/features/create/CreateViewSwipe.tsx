import { useMemo } from "react";
import { PanResponder, StyleSheet, View } from "react-native";
import { canvasExperienceCopy as copy } from "../../shared/messages/canvasExperience";

export function isCanvasViewSwipe(dx: number, dy: number, x0: number, width: number, touches: number) {
  return touches === 1 && x0 >= 24 && x0 <= width - 24 && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.8;
}
/** Only the image captures horizontal intent; controls and system edge gestures stay independent. */
export function CreateViewSwipe({ width, disabled, count, index, onStep }: {
  width: number; disabled: boolean; count: number; index: number; onStep: (direction: number) => void;
}) {
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => !disabled && isCanvasViewSwipe(gesture.dx, gesture.dy, gesture.x0, width, gesture.numberActiveTouches),
    onPanResponderRelease: (_, gesture) => { if (!disabled && Math.abs(gesture.dx) >= 36 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.8) onStep(gesture.dx < 0 ? 1 : -1); },
    onPanResponderTerminationRequest: () => true,
  }), [disabled, onStep, width]);
  return <View testID="create-view-swipe" {...pan.panHandlers} style={StyleSheet.absoluteFill}
    accessible={count > 1} accessibilityRole="adjustable" accessibilityLabel={copy.viewPosition(index, count)}
    accessibilityHint={copy.viewHint} accessibilityState={{ disabled }}
    accessibilityActions={disabled ? [] : [{ name: "increment", label: copy.nextView }, { name: "decrement", label: copy.previousView }]}
    onAccessibilityAction={event => { if (!disabled && ["increment", "decrement"].includes(event.nativeEvent.actionName)) onStep(event.nativeEvent.actionName === "increment" ? 1 : -1); }} />;
}
