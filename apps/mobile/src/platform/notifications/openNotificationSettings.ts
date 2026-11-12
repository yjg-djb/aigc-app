import { Linking } from "react-native";

/** Let the OS own permissions, sound and vibration; opening settings never means permission was granted. */
export async function openNotificationSettings(): Promise<"opened" | "unavailable"> {
  try {
    await Linking.openSettings();
    return "opened";
  } catch {
    return "unavailable";
  }
}
