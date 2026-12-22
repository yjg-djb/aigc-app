import * as ReactNative from "react-native";

type ClipboardModule = {
  readonly setString?: (value: string) => void;
};

type ReactNativeClipboardSurface = {
  readonly TurboModuleRegistry?: {
    readonly get?: <T>(name: string) => T | null | undefined;
  };
  readonly NativeModules?: Readonly<Record<string, ClipboardModule | undefined>>;
};

type WebNavigatorClipboardSurface = {
  readonly clipboard?: {
    readonly writeText?: (value: string) => Promise<void> | void;
  };
};

/**
 * Crash-safely copies plain text via React Native Clipboard TurboModule / NativeModules,
 * falling back to the Web Clipboard API. Never throws; returns false when unavailable.
 */
export async function copyPlainText(text: string): Promise<boolean> {
  const rn = ReactNative as unknown as ReactNativeClipboardSurface;

  try {
    const turboClipboard = rn.TurboModuleRegistry?.get?.<ClipboardModule>("Clipboard");
    if (typeof turboClipboard?.setString === "function") {
      turboClipboard.setString(text);
      return true;
    }
  } catch {
    // Fall through to legacy NativeModules or Web Clipboard.
  }

  try {
    const nativeClipboard = rn.NativeModules?.Clipboard;
    if (typeof nativeClipboard?.setString === "function") {
      nativeClipboard.setString(text);
      return true;
    }
  } catch {
    // Fall through to Web Clipboard.
  }

  try {
    const webClipboard = (globalThis as { readonly navigator?: WebNavigatorClipboardSurface }).navigator?.clipboard;
    if (typeof webClipboard?.writeText === "function") {
      await webClipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard unavailable or denied.
  }

  return false;
}
