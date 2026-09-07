import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { startLocalCandidateIdentity } from "../../scripts/local-candidate-identity.ts";
import { createLocalCandidateSeed, seedLocalCandidateCatalog } from "../../scripts/local-candidate-seed.ts";
import type { Database } from "../../server/core/database.ts";

describe("synthetic local identity and catalog boundaries", () => {
  it("exposes public verification keys only and no HTTP token issuance endpoint", async () => {
    const identity = await startLocalCandidateIdentity();
    try {
      const response = await fetch(`${identity.configuration.issuer}/.well-known/jwks.json`);
      expect(response.status).toBe(200);
      const body = await response.json(); expect(body.keys).toHaveLength(1);
      expect(Object.keys(body.keys[0]).sort()).toEqual(["alg", "e", "key_ops", "kid", "kty", "n", "use"]);
      for (const path of ["/token", "/authorize"]) {
        const result = await fetch(identity.configuration.issuer + path, { method: "POST" }); expect(result.status).toBe(404); await result.body?.cancel();
      }
    } finally { await identity.stop(); }
    expect(identity.isStopped()).toBe(true); await identity.stop();
    expect(() => identity.issue(randomUUID())).toThrow("LOCAL_IDENTITY_ISSUANCE_INVALID");
  });
  it("uses new issuer/audience/key ownership for each invocation and bounds subjects", async () => {
    const a = await startLocalCandidateIdentity(), b = await startLocalCandidateIdentity();
    try {
      expect(a.configuration).not.toEqual(b.configuration);
      expect(() => a.issue("real-user-name")).toThrow("LOCAL_IDENTITY_ISSUANCE_INVALID");
    } finally { await a.stop(); await b.stop(); }
  });
  it("rejects duplicate seed identifiers before database access", async () => {
    const seed = createLocalCandidateSeed(), run = vi.fn();
    await expect(seedLocalCandidateCatalog({ run } as unknown as Database, { ...seed, buyerB: seed.buyerA })).rejects.toThrow("LOCAL_SEED_IDS_INVALID");
    expect(run).not.toHaveBeenCalled();
  });
  it("rejects a noncandidate database before any mutation", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ name: "existing_staging" }] });
    const database = { run: (operation: (tx: { query: typeof query }) => Promise<void>) => operation({ query }) };
    await expect(seedLocalCandidateCatalog(database as unknown as Database, createLocalCandidateSeed())).rejects.toThrow("LOCAL_SEED_DATABASE_INVALID");
    expect(query.mock.calls).toEqual([["select current_database() name"]]);
  });
});
