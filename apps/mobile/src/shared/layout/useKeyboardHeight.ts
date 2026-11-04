import { useEffect, useState } from "react";
import { Keyboard, LayoutAnimation, Platform, type KeyboardEvent } from "react-native";

/** iOS keyboard height, animated with the keyboard itself. A sheet inside a transformed, animated Modal layer cannot
 * rely on KeyboardAvoidingView (it measures its untransformed parent frame, so it computed no inset and left the
 * comment composer behind the keyboard on iOS 29, 2026-11-04). Android keeps its existing resize-based avoidance: 0. */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const apply = (event: KeyboardEvent | undefined, next: number | undefined) => {
      const duration = event?.duration ?? 0;
      if (duration > 0) LayoutAnimation.configureNext({ duration, update: { duration, type: LayoutAnimation.Types.keyboard } });
      setHeight(typeof next === "number" && Number.isFinite(next) && next > 0 ? next : 0);
    };
    const show = Keyboard.addListener("keyboardWillShow", event => apply(event, event?.endCoordinates?.height));
    const change = Keyboard.addListener("keyboardWillChangeFrame", event => { if (Keyboard.isVisible()) apply(event, event?.endCoordinates?.height); });
    const hide = Keyboard.addListener("keyboardWillHide", event => apply(event, 0));
    return () => { show.remove(); change.remove(); hide.remove(); };
  }, []);
  return height;
}
