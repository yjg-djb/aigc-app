// @vitest-environment node
import type { IncomingMessage } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { createRequestIdentityResolver } from "../../server/api/request-identity.ts";

const from = (authorization?: string) => ({ method: "GET", url: "/private", headers: authorization ? { authorization } : {} }) as IncomingMessage;
const principal = { issuer: "test-issuer", subject: "test-user" };

describe("request-scoped verified identity", () => {
  it("shares verification in one request, but checks new requests again", async () => {
    const load = vi.fn(async () => principal), resolver = createRequestIdentityResolver(load), request = from("Bearer signed");
    await expect(Promise.all([resolver.resolveRateLimitIdentity(request), resolver.authenticate(request), resolver.authenticate(request)]))
      .resolves.toEqual([principal, principal, principal]);
    expect(load).toHaveBeenCalledTimes(1);
    await resolver.authenticate(from("Bearer signed"));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 503, 500])("keeps a %s identity failure for protected routes after optional rate lookup", async statusCode => {
    const failure = Object.assign(new Error("original authentication/access failure"), { statusCode });
    const load = vi.fn(async () => { throw failure; }), resolver = createRequestIdentityResolver(load), request = from("Bearer rejected");
    await expect(resolver.resolveRateLimitIdentity(request)).resolves.toBeNull();
    await expect(resolver.authenticate(request)).rejects.toBe(failure);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps missing credentials anonymous without suppressing required route authentication", async () => {
    const load = vi.fn(async () => { throw new Error("missing bearer"); }), resolver = createRequestIdentityResolver(load), request = from();
    await expect(resolver.resolveRateLimitIdentity(request)).resolves.toBeNull();
    expect(load).not.toHaveBeenCalled();
    await expect(resolver.authenticate(request)).rejects.toThrow("missing bearer");
  });

  it("invalidates the per-request outcome on credential, realm, method or route rewrites", async () => {
    const load = vi.fn(async () => principal), resolver = createRequestIdentityResolver(load), request = from("Bearer first");
    await resolver.authenticate(request);
    request.headers.authorization = "Bearer second"; await resolver.authenticate(request);
    request.headers["x-ido-identity-scope"] = "platform"; await resolver.authenticate(request);
    request.method = "POST"; await resolver.authenticate(request);
    request.url = "/another-route"; await resolver.authenticate(request);
    expect(load).toHaveBeenCalledTimes(5);
  });
});
