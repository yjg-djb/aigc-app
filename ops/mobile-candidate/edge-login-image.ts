import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";

// The already deployed ido-consumer theme's single public image, unchanged.
export const LOGIN_IMAGE_BYTES = 1_447_803;
export const LOGIN_IMAGE_SHA256 = "0d6abd2dedba0fe2af86d1f502ab4fed8c063832fb22dec7e594484a552615d8";

export function isCandidateLoginImage(route: { service: string; path: string }, method: string | undefined) {
  return route.service === "identity" && (method === "GET" || method === "HEAD")
    && /^\/mobile-candidate\/auth\/resources\/[A-Za-z0-9_-]{1,128}\/login\/ido-consumer\/img\/login-reference\.png$/u.test(route.path);
}

export function verifyCandidateLoginImage(incoming: IncomingMessage, bytes: Buffer, method: string | undefined) {
  const png = String(incoming.headers["content-type"] ?? "").split(";", 1)[0]!.trim().toLowerCase() === "image/png";
  const plain = incoming.headers["content-encoding"] === undefined || incoming.headers["content-encoding"] === "identity";
  const exact = method === "HEAD" ? bytes.length === 0 && incoming.headers["content-length"] === String(LOGIN_IMAGE_BYTES)
    : bytes.length === LOGIN_IMAGE_BYTES && createHash("sha256").update(bytes).digest("hex") === LOGIN_IMAGE_SHA256;
  if (!png || !plain || !exact) throw Error("CANDIDATE_EDGE_PUBLIC_IMAGE_MISMATCH");
}
