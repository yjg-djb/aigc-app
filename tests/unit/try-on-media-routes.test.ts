// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { createTryOnRoutes, type TryOnRouteServices } from "../../server/api/routes/try-on-routes.ts";
import { createTryOnMediaService, createWearableMediaService } from "../../server/orchestration/try-on-media-service.ts";
import { createTryOnSourceGrantService } from "../../server/orchestration/try-on-source-grant-service.ts";
import { createWearablePreparationMedia } from "../../server/orchestration/wearable-media-adapter.ts";
import { createWearableMediaRoutes } from "../../server/api/routes/wearable-media-routes.ts";
import { createWearableSourceRoutes } from "../../server/api/routes/wearable-source-routes.ts";
import type { TryOnSourceGrant } from "../../server/context/try-on-source-grant.ts";
import { createTryOnCatalogImageReader } from "../../server/integrations/try-on-catalog-image.ts";
import { loadTryOnConfiguration } from "../../server/candidates/try-on-configuration.ts";
import { tryOnError, type TryOnResolvedSource } from "../../server/context/display-try-on.ts";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import { PERSON_PHOTO_MAX_BYTES, type PersonPhotoStatus } from "../../server/context/try-on-person-media.ts";
import type { AgentSystemModel } from "../../server/context/agent-app-media.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";

const user = randomUUID(), id = randomUUID(), modelId = randomUUID(), root = "/api/ai/try-on";
const digest = createHash("sha256").update(safetyPng).digest("hex"), expiresAt = new Date(Date.now() + 3600_000).toISOString();
const signal = () => new AbortController().signal;
type MediaServices = Parameters<typeof createTryOnMediaService>[0];
const unexpectedCall = async (): Promise<never> => { throw new Error("Unexpected media service fixture call"); };
function fixture(kind: "private_result" | "catalog" = "private_result") {
  const record = { generationId: id, userId: user, sha256: digest, byteLength: safetyPng.length, contentType: "image/png" as const,
    expiresAt, storageIdentity: `oss-v1:${"c".repeat(64)}` };
  const source: TryOnResolvedSource = { source: kind === "catalog" ? "favorite" : "work", id, garmentKey: randomUUID(), productId: null,
    variantId: null, title: "Selected garment", slot: "top", contentPath: `${root}/sources/work/${id}/content`, unavailableReason: null,
    snapshotJson: JSON.stringify({ source: kind === "catalog" ? "favorite" : "work", id, version: 1 }), designBrief: { internal: "not a public field" },
    asset: kind === "catalog" ? { kind, url: "https://catalog.example.test/selected.png" } : { kind, record: { ...record, objectKey: privateResultKey(record) } } };
  const inspect = vi.fn(async () => source), storage = { read: vi.fn(async () => Buffer.from(safetyPng)) };
  const catalog = vi.fn<ReturnType<typeof createTryOnCatalogImageReader>>(async () => ({ bytes: safetyPng, contentType: "image/png" as const, sha256: digest }));
  const issuer = { issue: vi.fn(async () => ({ url: "https://gateway.example.test/authorized?token=synthetic", expiresAt })) };
  const privateMedia = { issuer, models: { resolve: vi.fn(async () => ({ url: "https://gateway.example.test/model?token=synthetic", expiresAt })) },
    readModel: vi.fn(async () => ({ bytes: safetyPng, contentType: "image/png" as const, expiresAt })),
    readModelCard: vi.fn<MediaServices["media"]["readModelCard"]>(unexpectedCall),
    listModels: vi.fn<MediaServices["media"]["listModels"]>(unexpectedCall),
    preflight: vi.fn<MediaServices["media"]["preflight"]>(unexpectedCall),
    read: vi.fn<MediaServices["media"]["read"]>(unexpectedCall) } satisfies MediaServices["media"];
  const photoStatus = (state: PersonPhotoStatus["state"]): PersonPhotoStatus => ({ id, state, contentType: "image/png",
    byteLength: safetyPng.length, expiresAt, uploadExpiresAt: expiresAt, consentVersion: "synthetic-consent-v1",
    purpose: "personal_try_on", deletionPending: state === "revoked" });
  const personal = { begin: vi.fn(async () => photoStatus("uploading")), status: vi.fn(async () => photoStatus("uploading")),
    upload: vi.fn(async () => photoStatus("uploading")), complete: vi.fn(async () => photoStatus("available")),
    revoke: vi.fn(async () => photoStatus("revoked")),
    readAuthorized: vi.fn(async () => ({ bytes: safetyPng, contentType: "image/png" as const, sha256: digest, expiresAt })),
    readGrant: vi.fn(async () => ({ bytes: safetyPng, contentType: "image/png" as const, sha256: digest, expiresAt })),
    issueReadGrant: vi.fn(async () => ({ token: "t".repeat(43), sha256: digest, contentType: "image/png" as const, expiresAt })),
    authorize: vi.fn<MediaServices["personal"]["authorize"]>(unexpectedCall),
    cleanupNext: vi.fn<MediaServices["personal"]["cleanupNext"]>(unexpectedCall) } satisfies MediaServices["personal"];
  const sourceGrants = { issue: vi.fn<ReturnType<typeof createTryOnSourceGrantService>["issue"]>(async () => ({ token: "s".repeat(43), sha256: digest, contentType: "image/png" as const, expiresAt })),
    readGrant: vi.fn(async () => ({ bytes: safetyPng, contentType: "image/png" as const, sha256: digest, expiresAt })) };
  const models = { model: vi.fn<(...args: [string, string]) => Promise<AgentSystemModel | null>>(async () => null) };
  const media = createTryOnMediaService({ inspect, storage, catalog, issueSourceGrant: sourceGrants.issue,
    media: privateMedia, models, personal,
    origin: "https://gateway.example.test", pathPrefix: "/mobile-candidate/app-api", ttlMs: 60000 });
  const sources = { inspect, list: vi.fn(async () => ({ items: [], nextAfter: null })), resolve: vi.fn(async () => source), admitted: vi.fn(async () => [source]) };
  const service: TryOnRouteServices = { sources, media, personal, sourceGrants };
  return { source, inspect, storage, catalog, privateMedia, personal, media, models, sources, sourceGrants, service };
}
function request(path: string, method = "GET", headers: Record<string, string> = {}, body?: Buffer) {
  const req = new IncomingMessage(new Socket());
  req.method = method; req.headers = headers; req.complete = body !== undefined || method === "GET";
  if (body !== undefined) req.push(body);
  if (req.complete) req.push(null);
  const res = new ServerResponse(req), end = vi.spyOn(res, "end");
  const recorded = {
    get headers() { return new Map(Object.entries(res.getHeaders()).map(([key, value]) => [key, String(value)])); },
    get statusCode() { return res.statusCode; },
    get writableEnded() { return res.writableEnded; },
    get body(): unknown { return end.mock.calls.at(-1)?.[0]; },
    emit: res.emit.bind(res), listenerCount: res.listenerCount.bind(res),
  };
  return { req, res, recorded, url: new URL(path, "https://gateway.example.test") };
}
describe("try-on source authorization and immutable bytes", () => {
  it("authenticates wearable source lists and projects only permitted fields", async () => {
    const item = { source: "favorite" as const, id, productKey: randomUUID(), productId: id, variantId: null,
      title: "戒指", slot: "hand" as const, contentPath: `/api/ai/wearable/sources/favorite/${id}/content`,
      unavailableReason: null, internal: "must not leak" };
    const authenticate = vi.fn(async () => ({ accountId: user }));
    const service = { list: vi.fn(async () => ({ items: [item], nextAfter: null })), inspectView: vi.fn(async () => item),
      readSource: vi.fn(async () => ({ bytes: safetyPng, contentType: "image/png" as const, expiresAt })) };
    const route = createWearableSourceRoutes({ authenticate, service }), listed = request("/api/ai/wearable/sources?source=favorite");
    expect(await route(listed)).toBe(true);
    expect(JSON.parse(String(listed.recorded.body)).items[0]).not.toHaveProperty("internal");
    expect(listed.recorded.headers.get("cache-control")).toContain("no-store");
    const picture = request(`/api/ai/wearable/sources/favorite/${id}/content`);
    expect(await route(picture)).toBe(true); expect(service.readSource).toHaveBeenCalledWith(user, "favorite", id, expect.any(AbortSignal));
    const denied = createWearableSourceRoutes({ authenticate: async () => { throw Object.assign(Error("unauthorized"), { statusCode: 401 }); }, service });
    await expect(denied(request("/api/ai/wearable/sources?source=favorite"))).rejects.toMatchObject({ statusCode: 401 });
    await expect(route(request("/api/ai/wearable/sources?source=favorite&source=cart"))).rejects.toThrow();
  });
  it("serves wearable bytes only through a valid capability with private cache headers", async () => {
    const readGrant = vi.fn(async () => ({ bytes: safetyPng, contentType: "image/png" as const, expiresAt }));
    const route = createWearableMediaRoutes({ readGrant });
    const token = "w".repeat(43), result = request(`/api/ai/wearable/source-media/content?access_token=${token}`);
    expect(await route(result)).toBe(true);
    expect(readGrant).toHaveBeenCalledWith(token, expect.any(AbortSignal));
    expect(result.recorded.statusCode).toBe(200);
    expect(result.recorded.headers.get("cache-control")).toContain("no-store");
    await expect(route(request(`/api/ai/wearable/source-media/content?access_token=${token}&extra=1`))).rejects.toThrow();
    await expect(route(request("/api/ai/wearable/source-media/content?access_token=bad"))).rejects.toThrow();
    await expect(createWearableMediaRoutes()(request(`/api/ai/wearable/source-media/content?access_token=${token}`))).rejects.toMatchObject({ statusCode: 503 });
    expect(readGrant).toHaveBeenCalledOnce();
  });
  it("issues a distinct wearable capability after verifying the actual jewelry bytes", async () => {
    const h = fixture("catalog"), source = { ...h.source, slot: "hand" as const };
    const inspect = vi.fn(async () => source);
    const issue = vi.fn(async () => ({ token: "w".repeat(43), sha256: digest, contentType: "image/png" as const, expiresAt }));
    const media = createWearableMediaService({ inspect, storage: h.storage, catalog: h.catalog,
      issueSourceGrant: issue, media: h.privateMedia, models: h.models, personal: h.personal,
      origin: "https://gateway.example.test", pathPrefix: "/mobile-candidate/app-api", ttlMs: 60000 });
    const ref = await media.materialize(user, source, signal());
    expect(ref.url).toBe(`https://gateway.example.test/mobile-candidate/app-api/api/ai/wearable/source-media/content?access_token=${"w".repeat(43)}`);
    expect(ref.sha256).toBe(digest);
    expect(inspect).toHaveBeenCalledTimes(3);
    inspect.mockRejectedValueOnce(tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404));
    await expect(media.materialize(user, source, signal())).rejects.toMatchObject({ statusCode: 404 });
  });
  it("grants the overall image only to its owner using the existing private media authority", async () => {
    const h = fixture(), source = { ...h.source, slot: "hand" as const };
    const media = createWearableMediaService({ inspect: async () => source, storage: h.storage, catalog: h.catalog,
      issueSourceGrant: async () => ({ token: "w".repeat(43), sha256: digest, contentType: "image/png" as const, expiresAt }),
      media: h.privateMedia, models: h.models, personal: h.personal,
      origin: "https://gateway.example.test", pathPrefix: "/mobile-candidate/app-api", ttlMs: 60000 });
    if (source.asset.kind !== "private_result") throw Error("private result required");
    const ports = createWearablePreparationMedia(media, h.privateMedia);
    expect(await ports.overall(user, source.asset.record, signal())).toMatchObject({ sha256: digest, contentType: "image/png" });
    expect(h.privateMedia.issuer.issue).toHaveBeenCalledWith(source.asset.record);
    await expect(ports.overall(randomUUID(), source.asset.record, signal())).rejects.toMatchObject({ code: "AI_WEARABLE_ANCHOR_CHANGED" });
  });
  it("requires authentication and a dedicated capability service before exposing a display profile", async () => {
    const h = fixture(), path = `${root}/display-profile/work/${id}`;
    const authenticate = vi.fn(async () => ({ accountId: user }));
    const q = request(path);
    await expect(createTryOnRoutes({ authenticate, service: h.service })(q)).rejects.toMatchObject({ code: "AI_DISPLAY_PROFILE_NOT_CONFIGURED" });
    expect(authenticate).toHaveBeenCalledOnce();
    const displayProfile = vi.fn(async () => ({ version: 1 as const, source: "work" as const, id, subject: "vehicle" as const, placement: "vehicle_body" as const, selectionRoute: "single_work" as const, garmentSlot: null }));
    const denied = createTryOnRoutes({ authenticate: async () => { throw Object.assign(Error("unauthorized"), { statusCode: 401 }); }, service: { ...h.service, sources: { ...h.sources, displayProfile } } });
    await expect(denied(request(path))).rejects.toMatchObject({ statusCode: 401 }); expect(displayProfile).not.toHaveBeenCalled();
    const route = createTryOnRoutes({ authenticate, service: { ...h.service, sources: { ...h.sources, displayProfile } } });
    const result = request(path); expect(await route(result)).toBe(true);
    expect(displayProfile).toHaveBeenCalledWith(user, "work", id);
    expect(result.recorded.statusCode).toBe(200);
    expect(result.recorded.headers.get("cache-control")).toBe("no-store");
    expect(JSON.parse(String(result.recorded.body))).toMatchObject({ subject: "vehicle", placement: "vehicle_body" });
    displayProfile.mockResolvedValueOnce({ version: 1, source: "work", id: "80000000-0000-4000-8000-000000000099", subject: "vehicle", placement: "vehicle_body", selectionRoute: "single_work", garmentSlot: null });
    await expect(route(request(path))).rejects.toMatchObject({ code: "AI_DISPLAY_PROFILE_MISMATCH" });
    expect(await route(request(`${path}?source=other`))).toBe(false);
  });
  it.each(["private_result", "catalog"] as const)("rechecks %s source after download and never returns revoked content", async kind => {
    const h = fixture(kind); h.inspect.mockRejectedValueOnce(tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404));
    await expect(h.media.readSource(user, h.source.source, id, signal())).rejects.toMatchObject({ statusCode: 404 });
    expect(h.storage.read).not.toHaveBeenCalled(); expect(h.catalog).not.toHaveBeenCalled();
    h.inspect.mockResolvedValueOnce(h.source).mockRejectedValueOnce(tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404));
    await expect(h.media.readSource(user, h.source.source, id, signal())).rejects.toMatchObject({ statusCode: 404 });
    expect(kind === "catalog" ? h.catalog : h.storage.read).toHaveBeenCalledOnce(); expect(h.sourceGrants.issue).not.toHaveBeenCalled();
  });
  it("rejects byte corruption and rebinding after read without issuing a model URL", async () => {
    const h = fixture(); h.storage.read.mockResolvedValueOnce(Buffer.alloc(safetyPng.length));
    await expect(h.media.materialize(user, h.source, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    h.inspect.mockResolvedValueOnce(h.source).mockResolvedValueOnce({ ...h.source, snapshotJson: "changed" });
    await expect(h.media.materialize(user, h.source, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
    expect(h.sourceGrants.issue).not.toHaveBeenCalled();
  });
  it("rechecks authority after granting and returns the actual private image hash", async () => {
    const h = fixture(); expect(await h.media.materialize(user, h.source, signal())).toMatchObject({ sha256: digest, contentType: "image/png" });
    expect(h.inspect).toHaveBeenCalledTimes(3); expect(h.inspect).toHaveBeenCalledWith(user, "work", id);
    h.inspect.mockResolvedValueOnce(h.source).mockResolvedValueOnce(h.source).mockRejectedValueOnce(tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404));
    await expect(h.media.materialize(user, h.source, signal())).rejects.toMatchObject({ statusCode: 404 });
  });
  it.each(["private_result", "catalog"] as const)("uses a same-origin capability for %s rather than an upstream URL", async kind => {
    const h = fixture(kind), reference = await h.media.materialize(user, h.source, signal());
    expect(reference).toEqual({ url: `https://gateway.example.test/mobile-candidate/app-api/api/ai/try-on/source-media/content?access_token=${"s".repeat(43)}`,
      expiresAt, sha256: digest, contentType: "image/png" });
    expect(h.sourceGrants.issue).toHaveBeenCalledWith(user, h.source, expect.objectContaining({ sha256: digest, contentType: "image/png" }));
    expect(h.privateMedia.issuer.issue).not.toHaveBeenCalled();
    h.sourceGrants.issue.mockResolvedValueOnce({ token: "s".repeat(43), sha256: "f".repeat(64), contentType: "image/png", expiresAt });
    await expect(h.media.materialize(user, h.source, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
  });
  it("does not return a grant if cancelled during final authorization", async () => {
    const h = fixture(), controller = new AbortController();
    h.inspect.mockResolvedValueOnce(h.source).mockResolvedValueOnce(h.source).mockImplementationOnce(async () => { controller.abort(Error("cancelled final check")); return h.source; });
    await expect(h.media.materialize(user, h.source, controller.signal)).rejects.toThrow("cancelled final check");
  });
  it("uses an authorized personal-photo capability with the actual reviewed bytes' digest", async () => {
    const h = fixture();
    expect(await h.media.resolveModel(user, modelId, signal())).toEqual({ url: `https://gateway.example.test/mobile-candidate/app-api/api/ai/try-on/person-media/content?access_token=${"t".repeat(43)}`,
      sha256: digest, contentType: "image/png", expiresAt });
    expect(h.personal.readAuthorized).toHaveBeenCalledWith(user, modelId, expect.any(AbortSignal));
    h.personal.issueReadGrant.mockResolvedValueOnce({ token: "t".repeat(43), sha256: "f".repeat(64), contentType: "image/png", expiresAt });
    await expect(h.media.resolveModel(user, modelId, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
  });
  it("preserves a selected system model's exact image and denies revocation while granting", async () => {
    const h = fixture(); if (h.source.asset.kind !== "private_result") throw Error("private fixture required");
    const model = { id: modelId, title: "Chosen system model", source: h.source.asset.record };
    h.models.model.mockResolvedValue(model);
    expect(await h.media.resolveModel(user, modelId, signal())).toEqual({ url: "https://gateway.example.test/model?token=synthetic", expiresAt, sha256: digest, contentType: "image/png" });
    expect(h.privateMedia.readModel).toHaveBeenCalledWith(user, modelId, expect.any(AbortSignal)); expect(h.personal.readAuthorized).not.toHaveBeenCalled();
    expect(h.privateMedia.readModelCard).not.toHaveBeenCalled();
    h.models.model.mockResolvedValueOnce(model).mockResolvedValueOnce(null);
    await expect(h.media.resolveModel(user, modelId, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_CHANGED" });
  });
  it("does no source or model lookup after cancellation", async () => {
    const h = fixture(), controller = new AbortController(); controller.abort();
    await expect(h.media.readSource(user, "work", id, controller.signal)).rejects.toThrow();
    await expect(h.media.resolveModel(user, modelId, controller.signal)).rejects.toThrow(); expect(h.inspect).not.toHaveBeenCalled(); expect(h.personal.readAuthorized).not.toHaveBeenCalled();
  });
});
describe("try-on media HTTP authorization and body boundaries", () => {
  it.each([`${root}/sources?source=work`, `${root}/sources/work/${id}`, `${root}/sources/work/${id}/content`, `${root}/person-photos/${id}/content`])("requires a session for %s", async path => {
    const h = fixture(), authenticate = vi.fn(async () => { throw tryOnError("AUTHENTICATION_REQUIRED", 401); });
    await expect(createTryOnRoutes({ authenticate, service: h.service })(request(path))).rejects.toMatchObject({ statusCode: 401 });
    expect(h.inspect).not.toHaveBeenCalled(); expect(h.storage.read).not.toHaveBeenCalled(); expect(h.personal.readAuthorized).not.toHaveBeenCalled();
  });
  it("restores the exact selected source using only the public view fields", async () => {
    const h = fixture(), q = request(`${root}/sources/work/${id}`);
    expect(await createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) })(q)).toBe(true);
    const { source, id: itemId, garmentKey, productId, variantId, title, slot, contentPath, unavailableReason } = h.source;
    expect(JSON.parse(String(q.recorded.body))).toEqual({ source, id: itemId, garmentKey, productId, variantId, title, slot, contentPath, unavailableReason });
    expect(h.inspect).toHaveBeenCalledExactlyOnceWith(user, "work", id); expect(h.storage.read).not.toHaveBeenCalled();
  });
  it.each([`${root}/sources/work/${id}?url=https://other.example.test`, `${root}/sources/work/${id}/content?userId=other`, `${root}/person-photos/${id}/content?userId=other`])("cannot inject source or ownership using query parameters", async path => {
    const h = fixture(); expect(await createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) })(request(path))).toBe(false);
    expect(h.inspect).not.toHaveBeenCalled(); expect(h.personal.readAuthorized).not.toHaveBeenCalled();
  });
  it("streams an authorized public-catalog preview with byte count, MIME and no-store", async () => {
    const h = fixture("catalog"), q = request(`${root}/sources/favorite/${id}/content`);
    expect(await createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) })(q)).toBe(true);
    expect(q.recorded.body).toEqual(safetyPng); expect(q.recorded.statusCode).toBe(200);
    expect(Object.fromEntries(q.recorded.headers)).toMatchObject({ "content-type": "image/png", "content-length": String(safetyPng.length), "cache-control": "no-store, private", "x-content-type-options": "nosniff" });
    expect(Number.isFinite(Date.parse(q.recorded.headers.get("x-ai-result-expires-at")!))).toBe(true);
  });
  it("fails a public preview's invalid media type without emitting image bytes", async () => {
    const h = fixture("catalog"), q = request(`${root}/sources/favorite/${id}/content`);
    const transport: typeof fetch = async () => new Response(safetyPng, { headers: { "content-type": "text/html" } });
    h.catalog.mockImplementation(createTryOnCatalogImageReader(["https://catalog.example.test"], transport));
    await expect(createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) })(q)).rejects.toMatchObject({ code: "AI_TRY_ON_IMAGE_UNAVAILABLE" });
    expect(q.recorded.writableEnded).toBe(false); expect(q.recorded.body).toBeUndefined();
  });
  it("allows only the exact read capability route without a session", async () => {
    const h = fixture(), authenticate = vi.fn(async () => { throw Error("not a session route"); });
    const route = createTryOnRoutes({ service: h.service, authenticate }), token = "a".repeat(43);
    expect(await route(request(`${root}/person-media/content?access_token=${token}`))).toBe(true);
    expect(h.personal.readGrant).toHaveBeenCalledWith(token, expect.any(AbortSignal)); expect(authenticate).not.toHaveBeenCalled();
    for (const query of ["", "?access_token=a&access_token=b", "?access_token=a&userId=other"])
      await expect(route(request(`${root}/person-media/content${query}`))).rejects.toThrow();
    expect(h.personal.readGrant).toHaveBeenCalledOnce();
  });
  it("dispatches source capabilities separately from person grants, and propagates revocation", async () => {
    const h = fixture(), authenticate = vi.fn(async () => { throw Error("no session for capabilities"); }), token = "s".repeat(43);
    const route = createTryOnRoutes({ service: h.service, authenticate }), q = request(`${root}/source-media/content?access_token=${token}`);
    expect(await route(q)).toBe(true); expect(q.recorded.body).toEqual(safetyPng);
    expect(h.sourceGrants.readGrant).toHaveBeenCalledExactlyOnceWith(token, expect.any(AbortSignal));
    expect(h.personal.readGrant).not.toHaveBeenCalled(); expect(authenticate).not.toHaveBeenCalled();
    h.sourceGrants.readGrant.mockRejectedValueOnce(tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404));
    const revoked = request(`${root}/source-media/content?access_token=${token}`);
    await expect(route(revoked)).rejects.toMatchObject({ statusCode: 404 }); expect(revoked.recorded.body).toBeUndefined();
    for (const query of ["", "?access_token=a&access_token=b", "?access_token=a&userId=other"])
      await expect(route(request(`${root}/source-media/content${query}`))).rejects.toThrow();
    expect(h.sourceGrants.readGrant).toHaveBeenCalledTimes(2);
  });
  it.each(["private_result", "catalog"] as const)("completes the actual %s source service -> grant -> HTTP bytes path and denies later source revocation", async kind => {
    const h = fixture(kind), rows = new Map<string, TryOnSourceGrant>();
    const grants = createTryOnSourceGrantService({ repository: {
      async create(grant) { rows.set(grant.tokenSha256, grant); },
      async authorize(hash) { const row = rows.get(hash); if (!row) throw tryOnError("AI_TRY_ON_SOURCE_MEDIA_UNAVAILABLE", 404); return row; },
      async pruneExpired() { return 0; },
    }, inspect: h.inspect, readSource: h.media.readSource, ttlMs: 60000 });
    h.sourceGrants.issue.mockImplementation(grants.issue);
    const reference = await h.media.materialize(user, h.source, signal()), url = new URL(reference.url);
    const route = createTryOnRoutes({ service: { ...h.service, sourceGrants: grants }, authenticate: async () => { throw Error("capability only"); } });
    const publicPath = url.pathname.replace("/mobile-candidate/app-api", "") + url.search;
    const q = request(publicPath); expect(await route(q)).toBe(true); expect(q.recorded.body).toEqual(safetyPng);
    expect(createHash("sha256").update(q.recorded.body as Uint8Array).digest("hex")).toBe(reference.sha256);
    expect(rows.size).toBe(1); expect([...rows.values()][0]!.tokenSha256).not.toBe(url.searchParams.get("access_token"));
    h.inspect.mockRejectedValue(tryOnError("AI_TRY_ON_SOURCE_UNAVAILABLE", 404)); const revoked = request(publicPath);
    await expect(route(revoked)).rejects.toMatchObject({ statusCode: 404 }); expect(revoked.recorded.body).toBeUndefined();
  });
  it("rejects changed public URL bytes through an already-issued source capability", async () => {
    const h = fixture("catalog"), rows = new Map<string, TryOnSourceGrant>();
    const grants = createTryOnSourceGrantService({ repository: { async create(grant) { rows.set(grant.tokenSha256, grant); },
      async authorize(hash) { return rows.get(hash)!; }, async pruneExpired() { return 0; } }, inspect: h.inspect, readSource: h.media.readSource, ttlMs: 60000 });
    h.sourceGrants.issue.mockImplementation(grants.issue);
    const reference = await h.media.materialize(user, h.source, signal()), changedBytes = Buffer.from(safetyPng); changedBytes[changedBytes.length - 1] ^= 1;
    h.catalog.mockResolvedValue({ bytes: changedBytes, sha256: createHash("sha256").update(changedBytes).digest("hex"), contentType: "image/png" });
    await expect(grants.readGrant(new URL(reference.url).searchParams.get("access_token")!, signal())).rejects.toMatchObject({ code: "AI_TRY_ON_SOURCE_MEDIA_UNAVAILABLE" });
  });
  it("does not send bytes if a capability expires at the final response boundary", async () => {
    const h = fixture(), q = request(`${root}/source-media/content?access_token=${"s".repeat(43)}`);
    h.sourceGrants.readGrant.mockResolvedValueOnce({ bytes: safetyPng, contentType: "image/png", sha256: digest, expiresAt: new Date(Date.now() - 1).toISOString() });
    await expect(createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) })(q)).rejects.toMatchObject({ code: "AI_TRY_ON_MEDIA_UNAVAILABLE", statusCode: 404 });
    expect(q.recorded.body).toBeUndefined();
  });
  it("validates upload ownership and exact content type before reading or storing bytes", async () => {
    const h = fixture(), route = createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) });
    const q = request(`${root}/person-photos/${id}/upload`, "POST", { "content-type": "text/html", "content-length": String(safetyPng.length) }, safetyPng);
    await expect(route(q)).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_CONTENT_INVALID" }); expect(h.personal.status).toHaveBeenCalledWith(user, id); expect(h.personal.upload).not.toHaveBeenCalled();
  });
  it.each([undefined, "15", String(PERSON_PHOTO_MAX_BYTES + 1), "-1", "1e6"])("refuses invalid upload length %s before storage", async declared => {
    const h = fixture(), headers: Record<string, string> = { "content-type": "image/png" }; if (declared !== undefined) headers["content-length"] = declared;
    await expect(createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) })(request(`${root}/person-photos/${id}/upload`, "POST", headers, safetyPng)))
      .rejects.toMatchObject({ code: "AI_PERSON_PHOTO_UPLOAD_SIZE_INVALID", statusCode: 413 }); expect(h.personal.upload).not.toHaveBeenCalled();
  });
  it("rejects streamed length mismatches and content encoding", async () => {
    const h = fixture(), route = createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) });
    const invalidHeaders: Record<string, string>[] = [{ "content-length": String(safetyPng.length - 1) }, { "content-length": String(safetyPng.length + 1) }, { "content-length": String(safetyPng.length), "content-encoding": "gzip" }];
    for (const headers of invalidHeaders)
      await expect(route(request(`${root}/person-photos/${id}/upload`, "POST", { "content-type": "image/png", ...headers }, safetyPng))).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_UPLOAD_SIZE_INVALID" });
    expect(h.personal.upload).not.toHaveBeenCalled();
  });
  it("delivers an exact owned upload and forbids fields on complete/revoke", async () => {
    const h = fixture(), route = createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) });
    expect(await route(request(`${root}/person-photos/${id}/upload`, "POST", { "content-type": "image/png", "content-length": String(safetyPng.length) }, safetyPng))).toBe(true);
    expect(h.personal.upload).toHaveBeenCalledWith(user, id, safetyPng, expect.any(AbortSignal));
    for (const operation of ["complete", "revoke"])
      await expect(route(request(`${root}/person-photos/${id}/${operation}`, "POST", {}, Buffer.from('{"userId":"other"}')))).rejects.toMatchObject({ code: "AI_TRY_ON_INPUT_INVALID" });
    expect(h.personal.complete).not.toHaveBeenCalled(); expect(h.personal.revoke).not.toHaveBeenCalled();
  });
  it("cancels and releases an unfinished upload when the response disconnects", async () => {
    const h = fixture(), q = request(`${root}/person-photos/${id}/upload`, "POST", { "content-type": "image/png", "content-length": String(safetyPng.length) });
    const pending = createTryOnRoutes({ service: h.service, authenticate: async () => ({ accountId: user }) })(q);
    await vi.waitFor(() => expect(h.personal.status).toHaveBeenCalledOnce());
    q.recorded.emit("close"); await expect(pending).rejects.toThrow(); expect(q.req.destroyed).toBe(true); expect(h.personal.upload).not.toHaveBeenCalled();
    expect(q.recorded.listenerCount("close")).toBe(0); expect(q.req.listenerCount("aborted")).toBe(0);
  });
  it("does not act if disconnected while session authentication is pending", async () => {
    const h = fixture(), q = request(`${root}/sources?source=work`); let resume!: (value: { accountId: string }) => void;
    const pending = createTryOnRoutes({ service: h.service, authenticate: () => new Promise(resolve => { resume = resolve; }) })(q);
    q.recorded.emit("close"); resume({ accountId: user }); await expect(pending).rejects.toThrow(); expect(h.sources.list).not.toHaveBeenCalled();
  });
  it("keeps disabled routes unavailable and requires the governed private feature configuration", async () => {
    await expect(createTryOnRoutes({ authenticate: async () => ({ accountId: user }) })(request(`${root}/sources?source=work`))).rejects.toMatchObject({ code: "AI_TRY_ON_NOT_CONFIGURED", statusCode: 503 });
    expect(loadTryOnConfiguration({})).toBeUndefined();
    const env = { AGENT_APP_TRY_ON_ENABLED: "true", AGENT_APP_DESIGNER_ENABLED: "true", AGENT_APP_MEDIA_MODE: "private-gateway", AGENT_APP_REVIEW_MODE: "aliyun-green", AGENT_APP_TRY_ON_CATALOG_ORIGINS: "[]" };
    expect(loadTryOnConfiguration(env)?.catalogOrigins).toEqual([]);
    for (const invalid of [{ AGENT_APP_DESIGNER_ENABLED: "false" }, { AGENT_APP_MEDIA_MODE: "public" }, { AGENT_APP_REVIEW_MODE: undefined }, { AGENT_APP_TRY_ON_CATALOG_ORIGINS: '["http://untrusted.example.test"]' }])
      expect(() => loadTryOnConfiguration({ ...env, ...invalid })).toThrow(expect.objectContaining({ code: "AI_TRY_ON_CONFIGURATION_INVALID" }));
  });
});
