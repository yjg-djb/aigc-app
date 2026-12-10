import { MobileApiError } from "./apiError.ts";

let mutationSequence = 0;

export type MobileMutationOperation =
  | "personal-photo-upload"
  | "ai-agent-draft"
  | "ai-agent-project"
  | "ai-generation-create"
  | "ai-generation-cancel"
  | "ai-design-session-create"
  | "ai-design-intent"
  | "account-export"
  | "account-deletion-request"
  | "account-deletion-cancel"
  | "account-profile"
  | "account-preferences"
  | "commerce-address-create"
  | "commerce-address-update"
  | "commerce-address-delete"
  | "commerce-cart-add"
  | "commerce-cart-update"
  | "commerce-cart-delete"
  | "commerce-order-create"
  | "commerce-order-cancel"
  | "commerce-receipt-confirm"
  | "commerce-order-review"
  | "after-sale-create"
  | "after-sale-action"
  | "after-sale-message"
  | "payment-intent-create"
  | "content-follow"
  | "content-block-author"
  | "content-hide-creation"
  | "content-like"
  | "content-save"
  | "product-favorite"
  | "content-comment-create"
  | "content-comment-delete"
  | "content-report"
  | "content-share"
  | "content-draft-create"
  | "content-draft-update"
  | "content-publication-publish"
  | "content-publication-withdraw"
  | "message-read"
  | "message-send"
  | "message-open"
  | "notification-read"
  | "notification-preferences"
  | "trust-id-upload";

function hash32(value: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function hex32(value: number): string {
  return value.toString(16).padStart(8, "0");
}

/**
 * Creates a UUID-shaped, per-session operation identifier from the OIDC session binding.
 * It is an idempotency identifier, not a credential or a cryptographic proof.
 */
export function createSessionBoundIdempotencyKey(
  sessionBinding: string | null,
  operation: MobileMutationOperation,
  now = Date.now(),
): string {
  if (!sessionBinding || sessionBinding.length < 16) {
    throw new MobileApiError({
      kind: "authentication",
      code: "ACCOUNT_SESSION_BINDING_MISSING",
      message: "安全会话尚未完成绑定，请重新验证账号后再保存。",
    });
  }
  if (!Number.isFinite(now) || now < 0) {
    throw new MobileApiError({
      kind: "configuration",
      code: "ACCOUNT_IDEMPOTENCY_CLOCK_INVALID",
      message: "设备时间无效，无法创建安全的写入请求。",
    });
  }

  mutationSequence = (mutationSequence + 1) % Number.MAX_SAFE_INTEGER;
  return uuidFromSeed(`${sessionBinding}\u0000${operation}\u0000${Math.trunc(now)}\u0000${mutationSequence}`);
}

export function createSessionBoundFingerprintIdempotencyKey(
  sessionBinding: string | null,
  operation: MobileMutationOperation,
  fingerprint: string,
): string {
  if (!sessionBinding || sessionBinding.length < 16) {
    throw new MobileApiError({
      kind: "authentication",
      code: "ACCOUNT_SESSION_BINDING_MISSING",
      message: "安全会话尚未完成绑定，请重新验证账号后再保存。",
    });
  }
  if (!fingerprint || fingerprint.length > 24_000) {
    throw new MobileApiError({
      kind: "configuration",
      code: "IDEMPOTENCY_FINGERPRINT_INVALID",
      message: "写入内容指纹无效，已停止提交。",
    });
  }
  return uuidFromSeed(`${sessionBinding}\u0000${operation}\u0000${fingerprint}`);
}

function uuidFromSeed(seed: string): string {
  const reverse = [...seed].reverse().join("");
  const raw = [
    hex32(hash32(seed, 0x811c9dc5)),
    hex32(hash32(reverse, 0x9e3779b9)),
    hex32(hash32(`${seed}:${reverse}`, 0x85ebca6b)),
    hex32(hash32(`${reverse}:${seed}`, 0xc2b2ae35)),
  ].join("");
  const versioned = `${raw.slice(0, 12)}5${raw.slice(13, 16)}8${raw.slice(17)}`;
  return `${versioned.slice(0, 8)}-${versioned.slice(8, 12)}-${versioned.slice(12, 16)}-${versioned.slice(16, 20)}-${versioned.slice(20)}`;
}
