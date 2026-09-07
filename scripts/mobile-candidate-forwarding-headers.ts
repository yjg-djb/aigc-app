import type { IncomingHttpHeaders } from "node:http";

// Callers must first validate their own local or fixed staging authority.
export function candidateForwardingHeaders(input: IncomingHttpHeaders, url: URL): Record<string, string | string[]> {
  const connection = new Set(String(input.connection ?? "").toLowerCase().split(",").map(value => value.trim()));
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined || connection.has(name) || /^(?:host|connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|forwarded|x-forwarded-.*|x-real-ip|x-ssl-.*|ssl-client-.*|x-client-cert|traceparent|tracestate|baggage|b3|x-b3-.*|x-ot-span-context)$/u.test(name)) continue;
    headers[name] = value;
  }
  return { ...headers, host: url.host, "x-forwarded-proto": "https", "x-forwarded-host": url.host,
    "x-forwarded-port": url.port || "443", "x-forwarded-for": "127.0.0.1", connection: "close" };
}
