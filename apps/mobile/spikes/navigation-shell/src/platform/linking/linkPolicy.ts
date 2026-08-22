import routeContract from "../navigation/route-contract.json";

export type LinkDecision =
  | {
      allowed: true;
      path: string;
      requiresAuthentication: boolean;
      requiresAuthoritativeRefresh: boolean;
    }
  | { allowed: false; reason: "invalid-url" | "scheme" | "host" | "path" };

function matchesAny(path: string, patterns: readonly string[]) {
  return patterns.some((pattern) => new RegExp(pattern).test(path));
}

export function evaluateIncomingUrl(rawUrl: string): LinkDecision {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: "invalid-url" };
  }

  if (!routeContract.deepLinks.schemes.includes(url.protocol)) {
    return { allowed: false, reason: "scheme" };
  }
  if (!routeContract.deepLinks.hosts.includes(url.hostname)) {
    return { allowed: false, reason: "host" };
  }

  const path = url.pathname.replace(/\/{2,}/g, "/");
  const isPublic = matchesAny(path, routeContract.publicPathPatterns);
  const isProtected = matchesAny(path, routeContract.protectedPathPatterns);
  const isStateBearing = matchesAny(path, routeContract.stateBearingPathPatterns);
  if (!isPublic && !isProtected) {
    return { allowed: false, reason: "path" };
  }

  return {
    allowed: true,
    path,
    requiresAuthentication: isProtected,
    requiresAuthoritativeRefresh: isStateBearing,
  };
}

export class LinkReplayGuard {
  private readonly lastAccepted = new Map<string, number>();

  constructor(private readonly windowMs = 1500) {}

  accept(rawUrl: string, now = Date.now()) {
    const previous = this.lastAccepted.get(rawUrl);
    if (previous !== undefined && now - previous < this.windowMs) return false;
    this.lastAccepted.set(rawUrl, now);
    return true;
  }
}
