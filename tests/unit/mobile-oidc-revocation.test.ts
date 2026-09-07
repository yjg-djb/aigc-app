import { describe, expect, it, vi } from "vitest";
import { revokeMobileRefreshToken } from "../../apps/mobile/src/platform/network/oidcRevocation.ts";

const input = { endpoint: "https://identity.example.test/realms/ido/revoke", clientId: "ido-mobile", token: "synthetic-refresh-token-00001", tokenTypeHint: "refresh_token" as const };
describe("bounded public-client refresh revocation", () => {
  it.each(["", "{}"])("accepts HTTP 200 regardless of success body (%s)", async body => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 200 }));
    expect(await revokeMobileRefreshToken(input, { fetch: fetcher })).toBe(true);
    const [url, options] = fetcher.mock.calls[0]!; expect(url).toBe(input.endpoint);
    expect(options).toMatchObject({ method: "POST", redirect: "error", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    const form = new URLSearchParams(String(options?.body)); expect([...form.keys()].sort()).toEqual(["client_id", "token", "token_type_hint"]);
    expect(form.get("token_type_hint")).toBe("refresh_token"); expect(options?.signal).toBeInstanceOf(AbortSignal);
  });
  it.each([204, 302, 400, 503])("refuses HTTP %i even with a success-looking body", async status => {
    await expect(revokeMobileRefreshToken(input, { fetch: async () => new Response(null, { status }) })).rejects.toMatchObject({ code: "OIDC_REVOCATION_REJECTED", status });
  });
  it.each(['{"error":"invalid_request"}', "not-json", "[]", "x".repeat(4097)])("ignores response body under RFC 7009 after HTTP 200 %#", async body => {
    await expect(revokeMobileRefreshToken(input, { fetch: async () => new Response(body) })).resolves.toBe(true);
  });
  it.each(["http://identity.example.test/revoke", input.endpoint + "#fragment", "https://user:password@identity.example.test/revoke"])("rejects unsafe endpoint without sending the token: %s", async endpoint => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(revokeMobileRefreshToken({ ...input, endpoint }, { fetch: fetcher })).rejects.toMatchObject({ code: "OIDC_REVOCATION_CONFIGURATION_INVALID" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("bounds an unresponsive transport and aborts the owned request", async () => {
    let signal: AbortSignal | null | undefined;
    await expect(revokeMobileRefreshToken(input, { timeoutMs: 10, fetch: async (_url, options) => { signal = options?.signal; return new Promise<Response>(() => {}); } })).rejects.toMatchObject({ code: "OIDC_REVOCATION_UNAVAILABLE", retryable: true });
    expect(signal?.aborted).toBe(true);
  });
  it("does not wait for or buffer a response body after HTTP 200", async () => {
    let signal: AbortSignal | null | undefined;
    const body = new ReadableStream<Uint8Array>({ start() {} });
    await expect(revokeMobileRefreshToken(input, { timeoutMs: 10, fetch: async (_url, options) => { signal = options?.signal; return new Response(body); } })).resolves.toBe(true);
    expect(signal?.aborted).toBe(true); expect(body.locked).toBe(false);
  });
  it.each(["{}", '{"error":"temporarily_unavailable"}'])("accepts native responses without accessing text or ReadableStream %#", async body => {
    const response = new Response(null);
    response.text = async () => { throw Error("Response body must not be read: " + body.length); };
    const work = revokeMobileRefreshToken(input, { fetch: async () => response });
    await expect(work).resolves.toBe(true);
  });
  it("rejects a redirected success response when a native transport reports one", async () => {
    const response = new Response(null); Object.defineProperty(response, "redirected", { value: true });
    await expect(revokeMobileRefreshToken(input, { fetch: async () => response })).rejects.toMatchObject({ code: "OIDC_REVOCATION_REDIRECTED" });
  });
});
