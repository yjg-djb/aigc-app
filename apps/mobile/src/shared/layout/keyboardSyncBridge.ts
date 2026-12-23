export type NativeKeyboardSyncBridge = {
  register(id: string, extraGap: number): void;
  unregister(id: string): void;
};

let registeredBridge: NativeKeyboardSyncBridge | null = null;

/** Registers the first-party iOS UIKit keyboard sync module at app boot. */
export function registerNativeKeyboardSync(bridge: NativeKeyboardSyncBridge | null): void {
  registeredBridge = bridge;
}

/** Returns the active native keyboard sync module when running in an iOS build that links IdoKeyboardSync. */
export function getNativeKeyboardSync(): NativeKeyboardSyncBridge | null {
  if (registeredBridge) return registeredBridge;
  const expoGlobal = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo;
  const candidate = expoGlobal?.modules?.IdoKeyboardSync as Partial<NativeKeyboardSyncBridge> | undefined;
  if (candidate && typeof candidate.register === "function" && typeof candidate.unregister === "function") {
    return candidate as NativeKeyboardSyncBridge;
  }
  return null;
}
