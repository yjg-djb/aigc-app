import { createPendingConsumerProtectedLink, type PendingConsumerProtectedLink } from "./protectedLinkRecovery.ts";
import { evaluateConsumerDeepLink } from "./deepLinkPolicy.ts";

const FORMAT_VERSION = 1;
export const protectedLinkContinuationTtlMs = 10 * 60 * 1_000;

type StoredProtectedLinkContinuation = {
  readonly format: typeof FORMAT_VERSION;
  readonly rawUrl: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly expectedSessionBinding: string | null;
};

export type DecodedProtectedLinkContinuation =
  | {
      readonly status: "ready";
      readonly pending: PendingConsumerProtectedLink;
      readonly expectedSessionBinding: string | null;
    }
  | { readonly status: "expired" | "invalid" };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function validSessionBinding(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length >= 16 && value.length <= 512);
}

export function encodeProtectedLinkContinuation(
  pending: PendingConsumerProtectedLink,
  expectedSessionBinding: string | null,
  now = Date.now(),
): string {
  const stored: StoredProtectedLinkContinuation = {
    format: FORMAT_VERSION,
    rawUrl: pending.rawUrl,
    createdAt: now,
    expiresAt: now + protectedLinkContinuationTtlMs,
    expectedSessionBinding,
  };
  return JSON.stringify(stored);
}

export function decodeProtectedLinkContinuation(
  serialized: string,
  now = Date.now(),
): DecodedProtectedLinkContinuation {
  let value: unknown;
  try {
    value = JSON.parse(serialized) as unknown;
  } catch {
    return { status: "invalid" };
  }
  const candidate = record(value);
  if (!candidate
    || candidate.format !== FORMAT_VERSION
    || typeof candidate.rawUrl !== "string"
    || candidate.rawUrl.length < 1
    || candidate.rawUrl.length > 512
    || !Number.isInteger(candidate.createdAt)
    || !Number.isInteger(candidate.expiresAt)
    || Number(candidate.createdAt) <= 0
    || Number(candidate.expiresAt) <= Number(candidate.createdAt)
    || Number(candidate.expiresAt) - Number(candidate.createdAt) > protectedLinkContinuationTtlMs
    || !validSessionBinding(candidate.expectedSessionBinding)) {
    return { status: "invalid" };
  }
  if (now >= Number(candidate.expiresAt)) return { status: "expired" };
  const pending = createPendingConsumerProtectedLink(
    candidate.rawUrl,
    evaluateConsumerDeepLink(candidate.rawUrl),
  );
  if (!pending) return { status: "invalid" };
  return {
    status: "ready",
    pending,
    expectedSessionBinding: candidate.expectedSessionBinding,
  };
}

export function protectedLinkMatchesSession(
  expectedSessionBinding: string | null,
  currentSessionBinding: string | null,
): boolean {
  return expectedSessionBinding === null
    ? currentSessionBinding !== null
    : expectedSessionBinding === currentSessionBinding;
}
