// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createTryOnSourceGrantService } from "../../server/orchestration/try-on-source-grant-service.ts";
import { captureTryOnSourceGrant, tryOnSourceGrantHash, type TryOnSourceGrant, type TryOnSourceGrantRepository } from "../../server/context/try-on-source-grant.ts";
import { tryOnError, type TryOnResolvedSource } from "../../server/context/display-try-on.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";

function setup() {
  const owner = randomUUID(), id = randomUUID(), rows = new Map<string, TryOnSourceGrant>(); let time = Date.now(), allowed = true;
  const snapshot = { source: "favorite", id, garmentKey: randomUUID(), productId: id, variantId: null, title: "合成服装", slot: "top",
    asset: { kind: "catalog", url: "https://catalog.synthetic.invalid/private-original.png" }, version: 1 };
  let source: TryOnResolvedSource = { ...snapshot, source: "favorite", slot: "top", asset: { kind: "catalog", url: snapshot.asset.url },
    snapshotJson: JSON.stringify(snapshot), contentPath: null, unavailableReason: null };
  const reference = { sha256: tryOnSourceGrantHash(safetyPng), contentType: "image/png" as const, expiresAt: new Date(time + 60000).toISOString() };
  const repository: TryOnSourceGrantRepository = {
    create: vi.fn(async input => { const captured = captureTryOnSourceGrant(input); rows.set(captured.tokenSha256, captured); }),
    authorize: vi.fn(async token => { const row = rows.get(token); if (!row || Date.parse(row.expiresAt) <= time) throw tryOnError(); return row; }),
    pruneExpired: vi.fn(async () => { const expired = [...rows.values()].filter(row => Date.parse(row.expiresAt) <= time).slice(0, 1000);
      for (const row of expired) rows.delete(row.tokenSha256); return expired.length; }),
  };
  const inspect = vi.fn(async (user: string) => { if (user !== owner || !allowed) throw tryOnError(); return source; });
  const read = vi.fn(async () => ({ ...reference, bytes: Buffer.from(safetyPng), source }));
  const service = createTryOnSourceGrantService({ repository, inspect, readSource: read, ttlMs: 10000, now: () => time });
  return { owner, source, reference, repository, inspect, read, service, rows,
    deny() { allowed = false; }, advance(ms: number) { time += ms; }, change() { source = { ...source, snapshotJson: JSON.stringify({ ...snapshot, version: 2 }) }; } };
}
describe("short owner-bound garment source grants", () => {
  it("issues random hash-only authority, caps TTL, omits original URL and rechecks both reads", async () => {
    const h = setup(), a = await h.service.issue(h.owner, h.source, h.reference), b = await h.service.issue(h.owner, h.source, h.reference);
    expect(a.token).toHaveLength(43); expect(a.token).not.toBe(b.token); expect(JSON.stringify(a)).not.toContain("https:");
    expect([...h.rows.keys()]).toEqual([tryOnSourceGrantHash(a.token), tryOnSourceGrantHash(b.token)]);
    expect(JSON.stringify([...h.rows.values()])).not.toContain(a.token);
    expect(Date.parse(a.expiresAt)).toBe(Date.parse(h.reference.expiresAt) - 50000);
    const data = await h.service.readGrant(a.token, new AbortController().signal);
    expect(data.bytes).toEqual(safetyPng); expect(data.expiresAt).toBe(a.expiresAt);
    expect(h.repository.authorize).toHaveBeenCalledTimes(2); expect(h.read).toHaveBeenCalledOnce();
  });
  it("uses the shorter material expiry and cannot refresh an expired grant", async () => {
    const h = setup(), short = { ...h.reference, expiresAt: new Date(Date.parse(h.reference.expiresAt) - 59900).toISOString() };
    const grant = await h.service.issue(h.owner, h.source, short); expect(grant.expiresAt).toBe(short.expiresAt);
    h.advance(101); await expect(h.service.readGrant(grant.token, new AbortController().signal)).rejects.toThrow();
    expect(h.read).not.toHaveBeenCalled(); await expect(h.service.issue(h.owner, h.source, short)).rejects.toThrow();
    expect(await h.service.pruneExpired()).toBe(1); expect(await h.service.pruneExpired()).toBe(0);
  });
  it("rejects foreign owner, changed source or lost authorization before byte IO", async () => {
    const h = setup(); await expect(h.service.issue(randomUUID(), h.source, h.reference)).rejects.toThrow();
    expect(h.repository.create).not.toHaveBeenCalled(); const grant = await h.service.issue(h.owner, h.source, h.reference);
    h.change(); await expect(h.service.readGrant(grant.token, new AbortController().signal)).rejects.toThrow();
    expect(h.read).not.toHaveBeenCalled(); h.deny(); await expect(h.service.readGrant(grant.token, new AbortController().signal)).rejects.toThrow();
  });
  it("freezes the issuing authority before async checks and refuses a changed final snapshot", async () => {
    const h = setup(), input = { ...h.source }, reference = { ...h.reference };
    let release!: () => void; h.inspect.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(h.source); }));
    const pending = h.service.issue(h.owner, input, reference); input.snapshotJson = "{}"; reference.sha256 = "f".repeat(64); release();
    const grant = await pending; expect(h.rows.get(tryOnSourceGrantHash(grant.token))!.sha256).toBe(h.reference.sha256);
    const another = setup(); another.inspect.mockImplementationOnce(async () => another.source).mockImplementationOnce(async () => ({ ...another.source, snapshotJson: "{}" }));
    await expect(another.service.issue(another.owner, another.source, another.reference)).rejects.toThrow();
  });
  it.each(["bytes", "type", "hash", "snapshot"] as const)("rejects replacement %s even when the endpoint read succeeds", async change => {
    const h = setup(), grant = await h.service.issue(h.owner, h.source, h.reference);
    h.read.mockImplementation(async () => ({ ...h.reference,
      ...(change === "type" ? { contentType: "image/jpeg" as "image/png" } : {}), ...(change === "hash" ? { sha256: "f".repeat(64) } : {}),
      bytes: change === "bytes" ? Buffer.alloc(safetyPng.length) : Buffer.from(safetyPng),
      source: change === "snapshot" ? { ...h.source, snapshotJson: "{}" } : h.source }));
    await expect(h.service.readGrant(grant.token, new AbortController().signal)).rejects.toThrow();
  });
  it("rechecks revocation and immutable grant after byte IO", async () => {
    const h = setup(), grant = await h.service.issue(h.owner, h.source, h.reference);
    h.read.mockImplementationOnce(async () => { h.deny(); return { ...h.reference, bytes: Buffer.from(safetyPng), source: h.source }; });
    await expect(h.service.readGrant(grant.token, new AbortController().signal)).rejects.toThrow();
    const other = setup(), second = await other.service.issue(other.owner, other.source, other.reference);
    other.read.mockImplementationOnce(async () => { const hash = tryOnSourceGrantHash(second.token), row = other.rows.get(hash)!;
      other.rows.set(hash, { ...row, sha256: "e".repeat(64) }); return { ...other.reference, bytes: Buffer.from(safetyPng), source: other.source }; });
    await expect(other.service.readGrant(second.token, new AbortController().signal)).rejects.toThrow();
  });
  it.each(["grant", "material"] as const)("fails if %s expires during the final asynchronous inspect", async kind => {
    const h = setup(), grant = await h.service.issue(h.owner, h.source, h.reference); h.inspect.mockClear();
    if (kind === "material") h.read.mockResolvedValueOnce({ ...h.reference, expiresAt: new Date(Date.parse(grant.expiresAt) - 9990).toISOString(), bytes: Buffer.from(safetyPng), source: h.source });
    h.inspect.mockImplementationOnce(async () => h.source).mockImplementationOnce(async () => { h.advance(kind === "grant" ? 10001 : 11); return h.source; });
    await expect(h.service.readGrant(grant.token, new AbortController().signal)).rejects.toThrow();
  });
  it("aborts before all IO and also withholds bytes if cancelled during the final inspect", async () => {
    const h = setup(), grant = await h.service.issue(h.owner, h.source, h.reference); h.inspect.mockClear();
    await expect(h.service.readGrant(grant.token, AbortSignal.abort())).rejects.toThrow();
    expect(h.repository.authorize).not.toHaveBeenCalled(); expect(h.read).not.toHaveBeenCalled();
    const controller = new AbortController(); h.inspect.mockImplementationOnce(async () => h.source).mockImplementationOnce(async () => { controller.abort(); return h.source; });
    await expect(h.service.readGrant(grant.token, controller.signal)).rejects.toThrow();
  });
  it.each(["invalid", "a".repeat(42), "a".repeat(44), "=".repeat(43)])("rejects malformed token before repository access", async token => {
    const h = setup(); await expect(h.service.readGrant(token, new AbortController().signal)).rejects.toThrow(); expect(h.repository.authorize).not.toHaveBeenCalled();
  });
});
