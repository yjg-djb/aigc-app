import { generateKeyPairSync } from "node:crypto";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MOBILE_RUNTIME_COMPATIBILITY } from "../../apps/mobile/src/shared/api/runtimeCompatibility.ts";
import { parsePreflightTarget, publicPreflightError, readPublicHttps, runMobileCandidatePreflight, type PublicReader } from "../../scripts/mobile-candidate-preflight.ts";

const socketMock = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("node:https", () => ({ request: socketMock.request, default: { request: socketMock.request } }));
const target = { role: "engineering-candidate", apiBaseUrl: "https://candidate.example.test/app-api", issuer: "https://identity.example.test/realms/candidate", expectedReleaseSha: "a".repeat(40) };
const schema: string = MOBILE_RUNTIME_COMPATIBILITY.databaseSchemaVersion;
const publicKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "jwk" });
function fixture() {
  const health = { ok: true, runtimeMode: "staging", configured: { postgres: true, identity: true, image: false },
    apiContractVersion: MOBILE_RUNTIME_COMPATIBILITY.apiContractVersion, releaseSha: target.expectedReleaseSha, expectedSchemaVersion: schema,
    aiRealUserTrafficAllowed: false, paymentConfigured: false, refundConfigured: false, objectStorage: { configured: false } };
  const readiness = { ok: true, status: "ready", inFlightRequests: 0, releaseSha: target.expectedReleaseSha,
    expectedSchemaVersion: schema, databaseSchemaVersion: schema, schemaCompatible: true };
  const discovery: Record<string, unknown> = { issuer: target.issuer, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"],
    ...Object.fromEntries(["authorization_endpoint", "token_endpoint", "revocation_endpoint", "end_session_endpoint", "jwks_uri"].map(key => [key, `${target.issuer}/${key}`])) };
  const jwks = { keys: [{ ...publicKey, kid: "public-candidate-key", alg: "RS256", use: "sig" }] };
  const calls: string[] = [];
  const read: PublicReader = async url => {
    calls.push(url);
    return { status: url.endsWith("/api/account") ? 401 : 200, requestId: "public-request-123",
      body: url.endsWith("/api/health") ? health : url.endsWith("/ready") ? readiness : url.endsWith("/openid-configuration") ? discovery : jwks };
  };
  return { health, readiness, discovery, jwks, read, calls };
}
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe("explicit public candidate preflight", () => {
  it("runs the actual Node CLI in offline preview mode without inheriting EAS or environment targets", () => {
    const directory = mkdtempSync(join(tmpdir(), "ido-public-preflight-"));
    try {
      const file = join(directory, "target.json"); writeFileSync(file, JSON.stringify(target));
      const result = spawnSync(process.execPath, ["scripts/verify-mobile-candidate-https.mjs", file], { encoding: "utf8", timeout: 5000 });
      expect(result.status).toBe(0); expect(result.stderr).toBe("");
      expect(JSON.parse(result.stdout)).toMatchObject({ status: "preview", target, networkRequests: 0, deploymentReady: false });
      const absent = spawnSync(process.execPath, ["scripts/verify-mobile-candidate-https.mjs"], { encoding: "utf8", timeout: 5000 });
      expect(absent.status).toBe(1); expect(absent.stdout).toBe("");
      expect(JSON.parse(absent.stderr)).toEqual({ status: "blocked", code: "PUBLIC_PREFLIGHT_FAILED" });
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
  it("checks exactly five read-only targets and leaves real acceptance pending even when all pass", async () => {
    const f = fixture(); const report = await runMobileCandidatePreflight(target, f.read);
    expect(report.status).toBe("passed"); expect(report.probes).toHaveLength(5); expect(report.pending).toHaveLength(4);
    expect(report.deploymentReady).toBe(false); expect(report.requiredClient).toMatchObject({ clientId: "ido-mobile", audience: "ido-app-api", publicClient: true });
    expect(f.calls).toEqual([`${target.apiBaseUrl}/api/health`, `${target.apiBaseUrl}/api/health/ready`, `${target.apiBaseUrl}/api/account`, `${target.issuer}/.well-known/openid-configuration`, `${target.issuer}/jwks_uri`]);
    expect(JSON.stringify(report)).not.toContain(publicKey.n);
  });
  it("preserves historical-reference provenance when the reference passes", async () => {
    expect((await runMobileCandidatePreflight({ ...target, role: "historical-reference" }, fixture().read)).target.role).toBe("historical-reference");
  });
  it.each([undefined, {}, { ...target, token: "secret" }, { ...target, role: "production" }, { ...target, expectedReleaseSha: "HEAD" }])("rejects absent or ambiguous configuration before any request: %j", async input => {
    const read = vi.fn(); await expect(runMobileCandidatePreflight(input, read)).rejects.toThrow(); expect(read).not.toHaveBeenCalled();
  });
  it.each(["http://candidate.test", "https://user:secret@candidate.test", "https://candidate.test?token=secret", "https://candidate.test#fragment", "https://candidate.test/a%2fb", "https://candidate.test\\other"])('rejects unsafe URL %s', url => {
    expect(() => parsePreflightTarget({ ...target, issuer: url })).toThrow();
  });
  it("blocks a ready but different source release", async () => {
    const f = fixture(); f.health.releaseSha = "b".repeat(40);
    const report = await runMobileCandidatePreflight(target, f.read);
    expect(report.probes[0].code).toBe("RELEASE_SHA_MISMATCH"); expect(report.status).toBe("blocked");
    expect(report.observedRuntime.health.releaseSha).toBe("b".repeat(40));
  });
  it("records only well-formed public version fields on a mismatch", async () => {
    const f = fixture(); f.health.releaseSha = "secret-invalid-release";
    const report = await runMobileCandidatePreflight(target, f.read);
    expect(report.observedRuntime.health.releaseSha).toBeNull(); expect(JSON.stringify(report)).not.toContain("secret-invalid-release");
  });
  it.each(["databaseSchemaVersion", "expectedSchemaVersion"] as const)("requires exact schema at %s", async field => {
    const f = fixture(); f.readiness[field] = "0094_candidate_only";
    expect((await runMobileCandidatePreflight(target, f.read)).probes[1].code).toBe("SCHEMA_NOT_VERIFIED");
  });
  it("does not accept configured AI or unclosed transaction capabilities", async () => {
    const f = fixture(); f.health.refundConfigured = true;
    expect((await runMobileCandidatePreflight(target, f.read)).probes[0].code).toBe("CANDIDATE_CAPABILITIES_NOT_CLOSED");
  });
  it("requires identity configuration separately from public health", async () => {
    const f = fixture(); f.health.configured.identity = false;
    expect((await runMobileCandidatePreflight(target, f.read)).probes[1].code).toBe("IDENTITY_NOT_CONFIGURED");
  });
  it("requires request IDs and anonymous 401 instead of treating unavailable identity as denial", async () => {
    const f = fixture();
    const report = await runMobileCandidatePreflight(target, async url => ({ ...await f.read(url), status: url.endsWith("/account") ? 503 : 200, requestId: null }));
    expect(report.probes[0].code).toBe("REQUEST_ID_MISSING"); expect(report.probes[2]).toMatchObject({ code: "UNEXPECTED_HTTP_STATUS", httpStatus: 503 });
  });
  it.each(["https://evil.test/jwks", `${target.issuer}-other/jwks`, `${target.issuer}/keys?secret=value`])("never follows unapproved discovery JWKS %s", async url => {
    const f = fixture(); f.discovery.jwks_uri = url;
    const report = await runMobileCandidatePreflight(target, f.read);
    expect(report.probes[3].status).toBe("blocked"); expect(report.probes[4].code).toBe("DISCOVERY_PREREQUISITE_BLOCKED"); expect(f.calls).toHaveLength(4);
  });
  it.each(["issuer", "response_types_supported", "code_challenge_methods_supported"])("blocks incompatible discovery %s", async field => {
    const f = fixture(); Object.assign(f.discovery, { [field]: field === "issuer" ? "https://other.test" : [] });
    expect((await runMobileCandidatePreflight(target, f.read)).probes[3].status).toBe("blocked"); expect(f.calls).toHaveLength(4);
  });
  it("rejects duplicate key IDs", async () => {
    const f = fixture(); f.jwks.keys.push(f.jwks.keys[0]);
    expect((await runMobileCandidatePreflight(target, f.read)).probes[4].code).toBe("INVALID_JWKS_KEY_ID");
  });
  it("rejects malformed keys even if kid and kty are present", async () => {
    const f = fixture(); f.jwks.keys[0].n = "broken";
    expect((await runMobileCandidatePreflight(target, f.read)).probes[4].code).toBe("NO_API_COMPATIBLE_SIGNING_KEY");
  });
  it("rejects private material without logging it", async () => {
    const f = fixture(); Object.assign(f.jwks.keys[0], { d: "private-sensitive-value" });
    const report = await runMobileCandidatePreflight(target, f.read);
    expect(report.probes[4].code).toBe("PRIVATE_JWK_REJECTED"); expect(JSON.stringify(report)).not.toContain("private-sensitive-value");
  });
  it("continues independent discovery probes and strips arbitrary failure details", async () => {
    const f = fixture(); const report = await runMobileCandidatePreflight(target, async url => {
      if (url.startsWith(target.apiBaseUrl)) throw Error("Authorization: sensitive-token"); return f.read(url);
    });
    expect(report.status).toBe("blocked"); expect(report.probes[4].status).toBe("passed"); expect(JSON.stringify(report)).not.toContain("sensitive-token");
    expect(publicPreflightError(Error("secret"))).toEqual({ status: "blocked", code: "PUBLIC_PREFLIGHT_FAILED" });
  });
});

function transport(status = 200, headers: Record<string, string> = { "content-type": "application/json" }, authorized = true) {
  const response = Object.assign(new EventEmitter(), { statusCode: status, headers, socket: { authorized }, destroy: vi.fn() });
  const req = Object.assign(new EventEmitter(), { destroy: vi.fn(), end: vi.fn() });
  socketMock.request.mockImplementation((_url, _options, callback) => { req.end.mockImplementation(() => callback(response)); return req; });
  return { response, req };
}
describe("bounded native HTTPS reader", () => {
  it("forces TLS verification and sends only a GET with public headers", async () => {
    const f = transport(); const result = readPublicHttps(target.apiBaseUrl);
    expect(socketMock.request.mock.calls[0][1]).toEqual({ method: "GET", agent: false, rejectUnauthorized: true, headers: { Accept: "application/json", "Accept-Encoding": "identity" } });
    f.response.emit("data", Buffer.from('{"ok":true}')); f.response.emit("end");
    expect(await result).toEqual({ status: 200, requestId: null, body: { ok: true } });
  });
  it("does not follow redirects or read unauthorized error bodies", async () => {
    const f = transport(302, { location: "https://evil.test?secret=value" });
    expect(await readPublicHttps(target.apiBaseUrl)).toMatchObject({ status: 302, body: null }); expect(f.response.destroy).toHaveBeenCalled(); expect(socketMock.request).toHaveBeenCalledTimes(1);
  });
  it("rejects unverified TLS", async () => {
    transport(200, {}, false); await expect(readPublicHttps(target.apiBaseUrl)).rejects.toThrow("TLS_NOT_VERIFIED");
  });
  it.each([
    [{ "content-type": "text/html" }, "JSON_CONTENT_TYPE_REQUIRED"],
    [{ "content-type": "application/json", "content-encoding": "gzip" }, "UNSUPPORTED_CONTENT_ENCODING"],
    [{ "content-type": "application/json", "content-length": "262145" }, "PUBLIC_DOCUMENT_TOO_LARGE"],
  ])("rejects unsupported public response headers %j", async (headers, code) => {
    const f = transport(200, headers as Record<string, string>); await expect(readPublicHttps(target.apiBaseUrl)).rejects.toThrow(code as string); expect(f.response.destroy).toHaveBeenCalled();
  });
  it("bounds streamed bytes when Content-Length is absent", async () => {
    const f = transport(); const result = readPublicHttps(target.apiBaseUrl); f.response.emit("data", Buffer.alloc(262145));
    await expect(result).rejects.toThrow("PUBLIC_DOCUMENT_TOO_LARGE"); expect(f.response.destroy).toHaveBeenCalled();
  });
  it("retains the deadline during a stalled response body", async () => {
    vi.useFakeTimers(); const f = transport(); const result = readPublicHttps(target.apiBaseUrl);
    const assertion = expect(result).rejects.toThrow("PUBLIC_REQUEST_TIMEOUT"); await vi.advanceTimersByTimeAsync(8000); await assertion; expect(f.req.destroy).toHaveBeenCalled();
  });
  it("bounds DNS and connection time before headers arrive", async () => {
    vi.useFakeTimers(); const f = transport();
    socketMock.request.mockImplementation(() => f.req);
    const result = readPublicHttps(target.apiBaseUrl); const assertion = expect(result).rejects.toThrow("PUBLIC_REQUEST_TIMEOUT");
    await vi.advanceTimersByTimeAsync(8000); await assertion; expect(f.req.destroy).toHaveBeenCalled();
  });
  it("maps connection and certificate errors without logging raw errors", async () => {
    const f = transport(); socketMock.request.mockImplementation(() => f.req);
    const result = readPublicHttps(target.apiBaseUrl); f.req.emit("error", Error("certificate-sensitive-internal-host"));
    await expect(result).rejects.toThrow("HTTPS_CONNECTION_FAILED");
  });
  it("maps interrupted JSON streams without exposing payloads", async () => {
    const f = transport(); const result = readPublicHttps(target.apiBaseUrl); f.response.emit("aborted");
    await expect(result).rejects.toThrow("PUBLIC_RESPONSE_INTERRUPTED");
  });
  it("rejects malformed JSON", async () => {
    const f = transport(); const result = readPublicHttps(target.apiBaseUrl); f.response.emit("data", Buffer.from("secret-invalid-json")); f.response.emit("end");
    await expect(result).rejects.toThrow("INVALID_PUBLIC_JSON");
  });
});
