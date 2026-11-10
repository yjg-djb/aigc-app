import type { IncomingMessage } from "node:http";
import { AI_PRIVATE_RESULT_MAX_BYTES } from "../../server/context/ai-private-result.ts";

/** The same exact private-image routes own both the byte budget and cache policy. A model card is authorized as its
 * model content and may fall back to the original bytes, so it shares that budget and the 30 s first-render time.
 * Wearable/vehicle source lists are JSON; only their exact byte routes share this policy. */
function isPrivateImage(route: { service: string; path: string }, method: string | undefined) {
  const path = route.path.split("?", 1)[0]!;
  return method === "GET" && route.service === "api"
    && /^\/api\/ai\/(?:private-results\/[a-f0-9-]{36}\/content|display-results\/[a-f0-9-]{36}\/assets\/[a-f0-9-]{36}\/content|system-models\/[a-f0-9-]{36}\/(?:content|card)|agent-media\/content|designer-reference\/content|(?:try-on|wearable|vehicle-product)\/(?:sources\/(?:work|favorite|cart)\/[a-f0-9-]{36}\/content|source-media\/content)|try-on\/(?:person-photos\/[a-f0-9-]{36}\/content|person-media\/content))$/u.test(path);
}
export function candidateEdgeCacheControl(route: { service: string; path: string }, method: string | undefined) {
  return isPrivateImage(route, method) ? "private, no-store" : "no-store";
}
/** Account- or capability-authorized image routes share the backend's image budgets. */
export function candidateEdgeResponsePolicy(route: { service: string; path: string }, method: string | undefined) {
  const image = isPrivateImage(route, method);
  return { maxBytes: image ? AI_PRIVATE_RESULT_MAX_BYTES : 1_048_576, timeoutMs: image ? 30_000 : 8_000 };
}

/** Shares a byte budget across concurrent responses in the existing 128 MiB edge container. */
export function createEdgeResponseCollector(maxBufferedBytes = 24 * 1024 * 1024) {
  let buffered = 0;
  return async (incoming: IncomingMessage, maxBytes: number) => {
    const parts: Buffer[] = []; let size = 0, released = false;
    const release = () => { if (!released) { released = true; buffered -= size; } };
    try {
      const length = incoming.headers["content-length"];
      if (length !== undefined && (!/^\d+$/u.test(length) || Number(length) > maxBytes)) throw Error("CANDIDATE_EDGE_RESPONSE_LIMIT");
      for await (const value of incoming) {
        const part = Buffer.isBuffer(value) ? value : Buffer.from(value);
        if (size + part.length > maxBytes || buffered + part.length > maxBufferedBytes) throw Error("CANDIDATE_EDGE_RESPONSE_LIMIT");
        size += part.length; buffered += part.length; parts.push(part);
      }
      return { bytes: Buffer.concat(parts, size), release };
    } catch (cause) { release(); incoming.destroy(); throw cause; }
  };
}
