import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { PanResponder, StyleSheet, View } from "react-native";
import { canvasExperienceCopy as copy } from "../../shared/messages/canvasExperience";

const HOLD_COMPARE_MS = 280;

export function isCanvasViewSwipe(dx: number, dy: number, x0: number, width: number, touches: number) {
  return touches === 1 && x0 >= 24 && x0 <= width - 24 && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4;
}

function createHoldCompareController() {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let comparing = false;
  let onStep: ((direction: number) => void) | undefined;
  return {
    bindStep(handler?: (direction: number) => void) { onStep = handler; },
    step(direction: number) { onStep?.(direction); },
    cancelPending() {
      if (timer) { clearTimeout(timer); timer = null; }
    },
    stop(notify?: (value: boolean) => void) {
      if (timer) { clearTimeout(timer); timer = null; }
      if (comparing) {
        comparing = false;
        notify?.(false);
      }
    },
    start(notify?: (value: boolean) => void) {
      this.stop(notify);
      timer = setTimeout(() => {
        timer = null;
        comparing = true;
        notify?.(true);
      }, HOLD_COMPARE_MS);
    },
  };
}

/** Only the image captures horizontal multi-angle intent or hold-to-compare; controls and system edge gestures stay independent. */
export function CreateViewSwipe({ width, disabled, count, index, onStep, onDragOffset, compareEnabled = false, onCompareChange }: {
  width: number; disabled: boolean; count: number; index: number; onStep: (direction: number) => void;
  onDragOffset?: (dx: number) => void;
  compareEnabled?: boolean;
  onCompareChange?: (comparing: boolean) => void;
}) {
  const [hold] = useState(createHoldCompareController);

  useEffect(() => () => hold.stop(onCompareChange), [hold, onCompareChange]);
  useEffect(() => {
    if (disabled || !compareEnabled) hold.stop(onCompareChange);
  }, [compareEnabled, disabled, hold, onCompareChange]);

  // Drag offsets render the parent on every move. Preserve the native gesture
  // accumulator until release while calling the latest committed view selector.
  useLayoutEffect(() => {
    hold.bindStep(onStep);
    return () => hold.bindStep();
  }, [hold, onStep]);
  const pan = useMemo(() => {
    const shouldClaim = (_: unknown, gesture: { dx: number; dy: number; x0: number; numberActiveTouches: number }) =>
      !disabled && count > 1 && isCanvasViewSwipe(gesture.dx, gesture.dy, gesture.x0, width, gesture.numberActiveTouches);
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: shouldClaim,
      onMoveShouldSetPanResponderCapture: shouldClaim,
      onPanResponderGrant: () => {
        hold.stop(onCompareChange);
      },
      onPanResponderMove: (_, gesture) => {
        if (disabled || count <= 1) return;
        hold.stop(onCompareChange);
        const clamped = Math.max(-width * 0.45, Math.min(width * 0.45, gesture.dx));
        onDragOffset?.(clamped);
      },
      onPanResponderRelease: (_, gesture) => {
        hold.stop(onCompareChange);
        onDragOffset?.(0);
        if (disabled || count <= 1 || gesture.dx === 0) return;
        const horizontalEnough = Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.25;
        if (horizontalEnough && (Math.abs(gesture.dx) >= 24 || Math.abs(gesture.vx) >= 0.35)) {
          hold.step(gesture.dx < 0 ? 1 : -1);
        }
      },
      onPanResponderTerminate: () => {
        hold.stop(onCompareChange);
        onDragOffset?.(0);
      },
      onPanResponderTerminationRequest: () => false,
    });
  }, [count, disabled, hold, onCompareChange, onDragOffset, width]);

  return <View testID="create-view-swipe" collapsable={false} {...pan.panHandlers}
    onTouchStart={() => { if (!disabled && compareEnabled) hold.start(onCompareChange); }}
    onTouchMove={() => hold.cancelPending()}
    onTouchEnd={() => hold.stop(onCompareChange)}
    onTouchCancel={() => hold.stop(onCompareChange)}
    style={[StyleSheet.absoluteFill, styles.surface]}
    accessible={count > 1} accessibilityRole="adjustable" accessibilityLabel={copy.viewPosition(index, count)}
    accessibilityHint={copy.viewHint} accessibilityState={{ disabled }}
    accessibilityActions={disabled ? [] : [{ name: "increment", label: copy.nextView }, { name: "decrement", label: copy.previousView }]}
    onAccessibilityAction={event => { if (!disabled && ["increment", "decrement"].includes(event.nativeEvent.actionName)) onStep(event.nativeEvent.actionName === "increment" ? 1 : -1); }} />;
}

const styles = StyleSheet.create({
  // Non-zero alpha keeps iOS Fabric from collapsing or skipping hit-testing on the gesture layer.
  surface: { backgroundColor: "rgba(0,0,0,0.001)" },
});
