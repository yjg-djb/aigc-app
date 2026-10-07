import { Alert, Linking } from "react-native";
import { mediaCopy } from "../../shared/messages/media.zh-CN.ts";
export async function openApplicationSettings(): Promise<void> {
  try { await Linking.openSettings(); }
  catch { Alert.alert(mediaCopy.voice.settingsErrorTitle, mediaCopy.voice.settingsErrorBody); }
}
