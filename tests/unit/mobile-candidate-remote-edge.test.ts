// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { PassThrough, Readable } from "node:stream";
import { parseEdgeInput, readEdgeInput } from "../../ops/mobile-candidate/edge-input.ts";
import { remoteCandidateProxyHeaders, remoteCandidateTlsOrigin, REMOTE_CANDIDATE_ORIGIN } from "../../scripts/mobile-candidate-remote-tls-policy.ts";
import { candidateProxyHeaders, candidateTlsOrigin, createTlsCandidatePackage } from "../../scripts/mobile-candidate-tls-policy.ts";

const id = "a".repeat(32), origin = REMOTE_CANDIDATE_ORIGIN;
const frame = { id, origin, key: "synthetic-private-value", certificate: "synthetic-certificate" };
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

describe("explicit staging edge authority", () => {
  it("accepts only the fixed reviewed staging origin and leaves local entry points closed to it", () => {
    expect(remoteCandidateTlsOrigin(origin).host).toBe("staging.fcztcx.com");
    expect(() => candidateTlsOrigin(origin)).toThrow();
    expect(() => candidateProxyHeaders({}, origin)).toThrow();
    expect(() => createTlsCandidatePackage(id, origin)).toThrow();
    expect(candidateTlsOrigin("https://127.0.0.1:18443").port).toBe("18443");
  });
  it.each(["http://staging.fcztcx.com", "https://staging.fcztcx.com/", "https://staging.fcztcx.com:443",
    "https://staging.fcztcx.com:8443", "https://STAGING.fcztcx.com", "https://staging.fcztcx.com.",
    "https://user@staging.fcztcx.com", "https://staging.fcztcx.com?x=1", "https://staging.fcztcx.com#x",
    "https://staging.fcztcx.com.evil.invalid", "https://127.0.0.1:18443", "https://other.invalid"])("denies other origin forms: %s", value => {
    expect(() => remoteCandidateTlsOrigin(value)).toThrow("CANDIDATE_REMOTE_TLS_ORIGIN_INVALID");
    expect(() => remoteCandidateProxyHeaders({}, value)).toThrow("CANDIDATE_REMOTE_TLS_ORIGIN_INVALID");
  });
  it("sets port 443 and removes injected authority, client identity, tracing and connection-nominated headers", () => {
    expect(remoteCandidateProxyHeaders({ host: "other.invalid", forwarded: "proto=http", "x-forwarded-port": "80",
      "x-forwarded-for": "203.0.113.1", "x-forwarded-prefix": "/admin", "x-ssl-client-cert": "forged",
      traceparent: "forged", connection: "X-Remove", "x-remove": "forged", "transfer-encoding": "chunked",
      authorization: "Bearer synthetic", cookie: "synthetic=1" }, origin)).toEqual({
      host: "staging.fcztcx.com", "x-forwarded-proto": "https", "x-forwarded-port": "443",
      "x-forwarded-host": "staging.fcztcx.com", "x-forwarded-for": "127.0.0.1", connection: "close",
      authorization: "Bearer synthetic", cookie: "synthetic=1",
    });
  });
});

describe("bounded private edge input", () => {
  it("reads the Python producer's four-string frame, including PEM newlines", async () => {
    const value = { ...frame, key: "line1\nline2\n", certificate: "first\r\nsecond" };
    const raw = bytes(value);
    expect(await readEdgeInput(Readable.from([raw.subarray(0, 19), raw.subarray(19)]), remoteCandidateTlsOrigin)).toEqual(value);
    expect(parseEdgeInput(Buffer.from(JSON.stringify(value, null, 2)), remoteCandidateTlsOrigin)).toEqual(value);
  });
  it("rejects extra, missing, duplicate and encoded duplicate keys", () => {
    const extra = JSON.stringify({ ...frame, target: "http://other.invalid" });
    const duplicate = `{"id":"${id}","id":"${id}","origin":"${origin}","key":"x","certificate":"y"}`;
    const encoded = duplicate.replace('"id"', '"\\u0069d"');
    for (const value of [extra, duplicate, encoded, JSON.stringify({ ...frame, certificate: undefined })]) {
      expect(() => parseEdgeInput(Buffer.from(value), remoteCandidateTlsOrigin)).toThrow("CANDIDATE_EDGE_INPUT_INVALID");
    }
  });
  it("rejects non-string, invalid binding, trailing, malformed, non-UTF8 and oversized input without reflecting secrets", () => {
    const invalid = [bytes({ ...frame, id: "bad" }), bytes({ ...frame, key: null }), bytes({ ...frame, key: "" }),
      bytes({ ...frame, origin: "https://other.invalid" }), bytes({ ...frame, key: "a".repeat(8193) }),
      bytes({ ...frame, certificate: "a".repeat(20001) }), Buffer.from(JSON.stringify(frame) + "{}"),
      Buffer.from('{"key":"synthetic-private-value"'), Buffer.from([0xff]), Buffer.alloc(32769), bytes([])];
    for (const value of invalid) expect(() => parseEdgeInput(value, remoteCandidateTlsOrigin)).toThrow("CANDIDATE_EDGE_INPUT_INVALID");
  });
  it("rejects a streamed input before exceeding the byte bound", async () => {
    await expect(readEdgeInput(Readable.from([Buffer.alloc(32768), Buffer.from("x")]), remoteCandidateTlsOrigin))
      .rejects.toThrow("CANDIDATE_EDGE_INPUT_LIMIT");
  });
  it("does not launch from a complete JSON object until EOF and times out an unfinished pipe", async () => {
    vi.useFakeTimers();
    try {
      const input = new PassThrough(); input.write(bytes(frame));
      let settled = false;
      const result = readEdgeInput(input, remoteCandidateTlsOrigin).finally(() => { settled = true; });
      const rejection = expect(result).rejects.toThrow("CANDIDATE_EDGE_INPUT_TIMEOUT");
      await vi.advanceTimersByTimeAsync(29999); expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1); await rejection;
      expect(input.destroyed).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});
