import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";
import { candidateTlsOrigin } from "./mobile-candidate-tls-policy.ts";

export type CandidateHttpResponse = { status: number; headers: IncomingHttpHeaders; body: Buffer; protocol: string | null };
type Options = { method?: string; headers?: OutgoingHttpHeaders; body?: Buffer; signal?: AbortSignal; ca?: string; servername?: string };
/** Bounded, no-redirect local transport. HTTPS retains chain, hostname and minimum-version verification. */
export function readCandidateHttp(input: string, options: Options = {}): Promise<CandidateHttpResponse> {
  const url = new URL(input);
  if (!["https:", "http:"].includes(url.protocol) || url.hostname !== "127.0.0.1" || !url.port || url.username || url.password || url.hash)
    throw Error("CANDIDATE_TRANSPORT_URL_INVALID");
  if (options.body && options.body.length > 1_048_576) throw Error("CANDIDATE_TRANSPORT_BODY_LIMIT");
  return new Promise((resolve, reject) => {
    const controller = new AbortController(), abort = () => controller.abort();
    const timer = setTimeout(abort, 8000);
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    const finish = () => { clearTimeout(timer); options.signal?.removeEventListener("abort", abort); };
    const run = url.protocol === "https:" ? httpsRequest : httpRequest;
    const request = run(url, { method: options.method ?? "GET", headers: options.headers, agent: false, signal: controller.signal,
      maxHeaderSize: 32768, ...(url.protocol === "https:" ? { ca: options.ca, minVersion: "TLSv1.2" as const,
        // This transport connects to an IP SAN. Do not let a forged HTTP Host become the TLS identity.
        rejectUnauthorized: true, servername: options.servername ?? "" } : {}) }, response => {
      const chunks: Buffer[] = []; let bytes = 0;
      response.on("data", (part: Buffer) => {
        bytes += part.length;
        if (bytes > 1_048_576) { response.destroy(Error("CANDIDATE_TRANSPORT_BODY_LIMIT")); return; }
        chunks.push(part);
      });
      response.once("error", error => { finish(); reject(error); });
      response.once("end", () => {
        finish();
        const socket = response.socket as typeof response.socket & { getProtocol?: () => string | null };
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks), protocol: socket.getProtocol?.() ?? null });
      });
    });
    request.once("error", error => { finish(); reject(error); });
    request.end(options.body);
  });
}
export function candidateTlsFetch(origin: string, certificate: string): typeof fetch {
  candidateTlsOrigin(origin);
  return async (input, init = {}) => {
    if (input instanceof Request) throw Error("CANDIDATE_TLS_REQUEST_INVALID");
    const url = new URL(String(input));
    if (url.origin !== origin || url.username || url.password || url.hash || init.redirect === "follow") throw Error("CANDIDATE_TLS_REQUEST_INVALID");
    if (init.body != null && typeof init.body !== "string" && !(init.body instanceof URLSearchParams)) throw Error("CANDIDATE_TLS_REQUEST_INVALID");
    const headers = Object.fromEntries(new Headers(init.headers));
    const body = init.body == null ? undefined : Buffer.from(String(init.body));
    if (body) headers["content-length"] = String(body.length);
    const response = await readCandidateHttp(url.href, { method: init.method, headers, body, signal: init.signal ?? undefined, ca: certificate });
    const resultHeaders = new Headers();
    for (const [name, value] of Object.entries(response.headers)) {
      if (value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) resultHeaders.append(name, item);
    }
    if (init.redirect === "error" && response.status >= 300 && response.status < 400) throw Error("CANDIDATE_TLS_REDIRECT_REJECTED");
    return new Response([204, 205, 304].includes(response.status) || init.method === "HEAD" ? null : new Uint8Array(response.body),
      { status: response.status, headers: resultHeaders });
  };
}
