import { createHash, randomFillSync } from "node:crypto";

// Test-only replacements for OS browser, native crypto and Keychain/Keystore.
export const boundary = { browser: null, available: true, failWrite: false, failReadKey: null, values: new Map() };
export const Platform = { OS: "ios", select: choices => choices.ios ?? choices.native ?? choices.default };
export class CodedError extends Error { constructor(code, message) { super(message); this.code = code; } }
export const CryptoDigestAlgorithm = { SHA256: "SHA-256" };
export const CryptoEncoding = { BASE64: "base64", HEX: "hex" };
export const getRandomValues = values => randomFillSync(values);
export async function digestStringAsync(algorithm, text, options) {
  if (algorithm !== "SHA-256") throw Error("Unsupported synthetic digest");
  return createHash("sha256").update(text).digest(options.encoding);
}
export function maybeCompleteAuthSession() {}
export async function openAuthSessionAsync(url, redirect) {
  if (!boundary.browser) throw Error("Synthetic browser was not configured");
  return boundary.browser(url, redirect);
}
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = "synthetic-device-only";
export async function isAvailableAsync() { return boundary.available; }
export async function getItemAsync(key) {
  if (boundary.failReadKey === key) throw Error("Synthetic storage read failure");
  return boundary.values.get(key) ?? null;
}
export async function setItemAsync(key, value) { if (boundary.failWrite) throw Error("Synthetic storage failure"); boundary.values.set(key, value); }
export async function deleteItemAsync(key) { boundary.values.delete(key); }
