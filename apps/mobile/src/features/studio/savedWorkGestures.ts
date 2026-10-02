import type { PressableProps } from "react-native";
import { savedWorkCopy as copy } from "../../shared/messages/savedWork.ts";

/** Native Pressable cancels long-press on scrolling and suppresses its following tap. */
export function savedWorkGestures(onManage?: () => void): Partial<PressableProps> {
  if (!onManage) return {};
  return {
    onLongPress: onManage,
    accessibilityHint: copy.hint,
    accessibilityActions: [{ name: "manageWork", label: copy.manage }],
    onAccessibilityAction: event => { if (event.nativeEvent.actionName === "manageWork") onManage(); },
  };
}
