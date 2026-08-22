import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, "..");

export function readRouteContract() {
  return JSON.parse(fs.readFileSync(path.join(rootDirectory, "src/platform/navigation/route-contract.json"), "utf8"));
}

export function evaluateUrl(rawUrl, contract = readRouteContract()) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: "invalid-url" };
  }
  if (!contract.deepLinks.schemes.includes(url.protocol)) return { allowed: false, reason: "scheme" };
  if (!contract.deepLinks.hosts.includes(url.hostname)) return { allowed: false, reason: "host" };
  const routePath = url.pathname.replace(/\/{2,}/g, "/");
  const isPublic = contract.publicPathPatterns.some((pattern) => new RegExp(pattern).test(routePath));
  const isProtected = contract.protectedPathPatterns.some((pattern) => new RegExp(pattern).test(routePath));
  const isStateBearing = contract.stateBearingPathPatterns.some((pattern) => new RegExp(pattern).test(routePath));
  if (!isPublic && !isProtected) return { allowed: false, reason: "path" };
  return {
    allowed: true,
    path: routePath,
    requiresAuthentication: isProtected,
    requiresAuthoritativeRefresh: isStateBearing,
  };
}

export class LinkReplayGuard {
  #lastAccepted = new Map();

  constructor(windowMs = 1500) {
    this.windowMs = windowMs;
  }

  accept(rawUrl, now = Date.now()) {
    const previous = this.#lastAccepted.get(rawUrl);
    if (typeof previous === "number" && now - previous < this.windowMs) return false;
    this.#lastAccepted.set(rawUrl, now);
    return true;
  }
}

export { rootDirectory };
