import type { ConsumerDeepLinkDecision, ConsumerProtectedDeepLinkTarget } from "./deepLinkPolicy.ts";

export type PendingConsumerProtectedLink = {
  readonly rawUrl: string;
  readonly target: ConsumerProtectedDeepLinkTarget;
  readonly requiresAuthoritativeRefresh: true;
};

export type ConsumerAuthenticationStatus = "booting" | "signed-out" | "unverified" | "authenticated" | "error";

export type ConsumerProtectedLinkContinuation =
  | { readonly status: "idle" }
  | { readonly status: "waiting-for-authentication"; readonly pending: PendingConsumerProtectedLink }
  | { readonly status: "ready"; readonly pending: PendingConsumerProtectedLink };

export function createPendingConsumerProtectedLink(
  rawUrl: string,
  decision: ConsumerDeepLinkDecision,
): PendingConsumerProtectedLink | null {
  if (decision.allowed || decision.reason !== "authentication-required") return null;
  return {
    rawUrl,
    target: decision.target,
    requiresAuthoritativeRefresh: true,
  };
}

export function resolveConsumerProtectedLinkContinuation(
  pending: PendingConsumerProtectedLink | null,
  authenticationStatus: ConsumerAuthenticationStatus,
): ConsumerProtectedLinkContinuation {
  if (!pending) return { status: "idle" };
  return authenticationStatus === "authenticated"
    ? { status: "ready", pending }
    : { status: "waiting-for-authentication", pending };
}

export function consumerProtectedLinkLabel(target: ConsumerProtectedDeepLinkTarget): string {
  return target.kind === "orders" ? "我的订单" : `订单 ${target.id}`;
}
