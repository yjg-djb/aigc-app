import * as SecureStore from "expo-secure-store";

import {
  decodeProtectedLinkContinuation,
  encodeProtectedLinkContinuation,
  protectedLinkMatchesSession,
} from "../navigation/protectedLinkContinuationCodec.ts";
import type { PendingConsumerProtectedLink } from "../navigation/protectedLinkRecovery.ts";

const PENDING_PROTECTED_LINK_KEY = "ido.auth-navigation.pending-protected-link.v1";
const secureOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export type StoredProtectedLinkReadResult =
  | { readonly status: "none" | "expired" | "invalid" }
  | { readonly status: "ready"; readonly pending: PendingConsumerProtectedLink };

export type StoredProtectedLinkConsumeResult =
  | { readonly status: "none" | "expired" | "invalid" | "session-mismatch" | "stale" }
  | { readonly status: "ready"; readonly pending: PendingConsumerProtectedLink };

export class ProtectedLinkContinuationStoreError extends Error {
  readonly code = "PROTECTED_LINK_CONTINUATION_STORAGE_FAILED";

  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "ProtectedLinkContinuationStoreError";
  }
}

async function requireStorage(): Promise<void> {
  if (!(await SecureStore.isAvailableAsync())) {
    throw new ProtectedLinkContinuationStoreError("当前构建无法安全保存登录后的页面续接目标。 ");
  }
}

async function removeStoredContinuation(): Promise<void> {
  await SecureStore.deleteItemAsync(PENDING_PROTECTED_LINK_KEY, secureOptions);
}

export async function storeProtectedLinkContinuation(
  pending: PendingConsumerProtectedLink,
  expectedSessionBinding: string | null,
): Promise<void> {
  await requireStorage();
  try {
    await SecureStore.setItemAsync(
      PENDING_PROTECTED_LINK_KEY,
      encodeProtectedLinkContinuation(pending, expectedSessionBinding),
      secureOptions,
    );
  } catch (cause) {
    throw new ProtectedLinkContinuationStoreError("无法保存登录后的页面续接目标，请稍后重试。", cause);
  }
}

export async function readProtectedLinkContinuation(): Promise<StoredProtectedLinkReadResult> {
  await requireStorage();
  try {
    const serialized = await SecureStore.getItemAsync(PENDING_PROTECTED_LINK_KEY, secureOptions);
    if (!serialized) return { status: "none" };
    const decoded = decodeProtectedLinkContinuation(serialized);
    if (decoded.status !== "ready") {
      await removeStoredContinuation();
      return decoded;
    }
    return { status: "ready", pending: decoded.pending };
  } catch (cause) {
    if (cause instanceof ProtectedLinkContinuationStoreError) throw cause;
    throw new ProtectedLinkContinuationStoreError("无法读取登录后的页面续接目标。", cause);
  }
}

export async function consumeProtectedLinkContinuation(
  expectedRawUrl: string,
  currentSessionBinding: string | null,
): Promise<StoredProtectedLinkConsumeResult> {
  await requireStorage();
  try {
    const serialized = await SecureStore.getItemAsync(PENDING_PROTECTED_LINK_KEY, secureOptions);
    if (!serialized) return { status: "none" };
    const decoded = decodeProtectedLinkContinuation(serialized);
    if (decoded.status !== "ready") {
      await removeStoredContinuation();
      return decoded;
    }
    if (decoded.pending.rawUrl !== expectedRawUrl) {
      await removeStoredContinuation();
      return { status: "stale" };
    }
    if (!protectedLinkMatchesSession(decoded.expectedSessionBinding, currentSessionBinding)) {
      await removeStoredContinuation();
      return { status: "session-mismatch" };
    }
    await removeStoredContinuation();
    return { status: "ready", pending: decoded.pending };
  } catch (cause) {
    if (cause instanceof ProtectedLinkContinuationStoreError) throw cause;
    throw new ProtectedLinkContinuationStoreError("无法安全消费登录后的页面续接目标。", cause);
  }
}

export async function clearProtectedLinkContinuation(): Promise<void> {
  await requireStorage();
  try {
    await removeStoredContinuation();
  } catch (cause) {
    throw new ProtectedLinkContinuationStoreError("无法清除登录后的页面续接目标。", cause);
  }
}
