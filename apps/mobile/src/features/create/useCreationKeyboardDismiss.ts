import { useMemo } from "react";
import { Keyboard, PanResponder } from "react-native";

/** Claim only a deliberate downward drag; taps and horizontal text selection stay with the composer. */
export function useCreationKeyboardDismiss(enabled: boolean) {
  return useMemo(() => {
    const dismiss = () => { if (enabled) Keyboard.dismiss(); };
    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponderCapture: (_, gesture) => enabled && gesture.numberActiveTouches === 1
        && gesture.dy > 20 && gesture.dy > Math.abs(gesture.dx) * 1.4,
      onPanResponderGrant: dismiss,
      onPanResponderTerminationRequest: () => true,
    });
    return { dismiss, panHandlers: responder.panHandlers };
  }, [enabled]);
}
