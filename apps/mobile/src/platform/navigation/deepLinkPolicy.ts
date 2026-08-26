import { MOBILE_OIDC_REDIRECT_URI } from "../auth/oidcContract.ts";
import type { ProductEntryKey } from "./contract";

const appScheme = MOBILE_OIDC_REDIRECT_URI.slice(0, MOBILE_OIDC_REDIRECT_URI.indexOf(":") + 1);
const allowedHosts = new Set(["", "app"]);
const safeResourceId = /^[A-Za-z0-9_-]{1,128}$/u;
const safeOrderId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type ConsumerDeepLinkTarget =
  | { readonly kind: "entry"; readonly entry: ProductEntryKey }
  | { readonly kind: "public-content"; readonly id: string }
  | { readonly kind: "public-product"; readonly id: string };

export type ConsumerProtectedDeepLinkTarget =
  | { readonly kind: "orders" }
  | { readonly kind: "order"; readonly id: string };

export type ConsumerDeepLinkDecision =
  | {
      readonly allowed: true;
      readonly target: ConsumerDeepLinkTarget;
      readonly requiresAuthoritativeRefresh: boolean;
    }
  | {
      readonly allowed: false;
      readonly reason: "authentication-required";
      readonly target: ConsumerProtectedDeepLinkTarget;
      readonly requiresAuthoritativeRefresh: true;
    }
  | {
      readonly allowed: false;
      readonly reason: "host" | "invalid-url" | "path" | "reserved-auth-callback" | "scheme";
    };

const entryPaths: Readonly<Record<string, ProductEntryKey>> = {
  "/discover": "discover",
  "/create": "create",
  "/studio": "studio",
  "/market": "market",
  "/profile": "profile",
};

function resourceTarget(path: string): ConsumerDeepLinkTarget | null {
  const match = /^\/(product|content)\/([^/]+)$/u.exec(path);
  if (!match) return null;
  const [, resourceKind, encodedId] = match;
  if (!resourceKind || !encodedId) return null;

  try {
    const id = decodeURIComponent(encodedId);
    if (!safeResourceId.test(id)) return null;
    return resourceKind === "product"
      ? { kind: "public-product", id }
      : { kind: "public-content", id };
  } catch {
    return null;
  }
}

function protectedTarget(path: string): ConsumerProtectedDeepLinkTarget | null {
  if (path === "/orders") return { kind: "orders" };
  const match = /^\/order\/([^/]+)$/u.exec(path);
  if (!match?.[1]) return null;
  try {
    const id = decodeURIComponent(match[1]).toLowerCase();
    return safeOrderId.test(id) ? { kind: "order", id } : null;
  } catch {
    return null;
  }
}

export function evaluateConsumerDeepLink(rawUrl: string): ConsumerDeepLinkDecision {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: "invalid-url" };
  }

  if (url.protocol !== appScheme) return { allowed: false, reason: "scheme" };
  if (url.hostname === "oauth" && url.pathname === "/callback" && !url.username && !url.password && !url.port) {
    return { allowed: false, reason: "reserved-auth-callback" };
  }
  if (!allowedHosts.has(url.hostname)) return { allowed: false, reason: "host" };
  if (url.username || url.password || url.port || url.search || url.hash) {
    return { allowed: false, reason: "invalid-url" };
  }

  const path = url.pathname.replace(/\/{2,}/gu, "/").replace(/\/$/u, "") || "/discover";
  const entry = entryPaths[path];
  if (entry) {
    return {
      allowed: true,
      target: { kind: "entry", entry },
      requiresAuthoritativeRefresh: false,
    };
  }

  const protectedLinkTarget = protectedTarget(path);
  if (protectedLinkTarget) {
    return {
      allowed: false,
      reason: "authentication-required",
      target: protectedLinkTarget,
      requiresAuthoritativeRefresh: true,
    };
  }

  const target = resourceTarget(path);
  if (!target) return { allowed: false, reason: "path" };
  return { allowed: true, target, requiresAuthoritativeRefresh: true };
}

export class ConsumerLinkReplayGuard {
  private lastAccepted?: { readonly rawUrl: string; readonly acceptedAt: number };
  private readonly windowMs: number;

  constructor(windowMs = 1500) {
    this.windowMs = windowMs;
  }

  accept(rawUrl: string, now = Date.now()): boolean {
    if (this.lastAccepted?.rawUrl === rawUrl && now - this.lastAccepted.acceptedAt < this.windowMs) {
      return false;
    }
    this.lastAccepted = { rawUrl, acceptedAt: now };
    return true;
  }
}
