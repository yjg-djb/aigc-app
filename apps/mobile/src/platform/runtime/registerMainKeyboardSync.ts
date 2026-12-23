import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { registerNativeKeyboardSync, type NativeKeyboardSyncBridge } from "../../shared/layout/keyboardSyncBridge.ts";

let initialized = false;

/** Loads the owned first-party IdoKeyboardSync module on iOS and registers it with the layout layer. */
export function registerMainKeyboardSync(): void {
  if (initialized) return;
  initialized = true;
  if (Platform.OS !== "ios") return;
  const bridge = requireOptionalNativeModule<NativeKeyboardSyncBridge>("IdoKeyboardSync");
  registerNativeKeyboardSync(bridge);
}
