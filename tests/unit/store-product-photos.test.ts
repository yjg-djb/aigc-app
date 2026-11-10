import { createHash } from "node:crypto";
import { normalizeCampaignDraft } from "../../server/context/crowdfunding.ts";
import { describe, expect, it, vi } from "vitest";
import { imageDimensions, parseProductPhotoKey, parseProductPhotoPath, productPhotoKey, productPhotoPath, type ProductAssetStorage } from "../../server/context/product-assets.ts";
import { createProductPhotoOssStorage } from "../../server/engines/product-photo-oss-storage.ts";
import { createProductAssetService } from "../../server/orchestration/product-asset-service.ts";
import { createProductGovernanceRoutes } from "../../server/api/routes/product-governance-routes.ts";
import type { ProductGovernanceRepository } from "../../server/context/product-governance.ts";

const STORE = "2efaff24-4cd4-58a4-8401-06f2099347ff";
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function png(width: number, height: number) {
  const bytes = Buffer.alloc(40); Buffer.from("89504e470d0a1a0a", "hex").copy(bytes, 0);
  bytes.writeUInt32BE(13, 8); bytes.write("IHDR", 12, "ascii"); bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
}
const CONFIG = { provider: "aliyun-oss" as const, bucket: "ido-ai-private-staging-34bcd682", region: "cn-shenzhen", internal: true, expectedBucketOwner: "1",
  timeoutMs: 5000, credentials: { accessKeyId: "LTAIfixturekey01", secretAccessKey: "fixture-secret-0123456789" } };

/** An OSS bucket that honours forbid-overwrite and returns objects with the headers the real bucket sets. */
function bucket() {
  const objects = new Map<string, { bytes: Buffer; type: string; modified: Date }>();
  const calls: { method: string; key: string; headers: Record<string, string> }[] = [];
  const fetcher = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const key = new URL(String(url)).pathname.slice(1), headers = init!.headers as Record<string, string>;
    calls.push({ method: String(init!.method), key, headers });
    if (init!.method === "PUT") {
      if (objects.has(key)) return new Response("<Error><Code>FileAlreadyExists</Code></Error>", { status: 409 });
      objects.set(key, { bytes: Buffer.from(init!.body as Uint8Array), type: headers["content-type"]!, modified: new Date() }); return new Response(null, { status: 200 });
    }
    const object = objects.get(key);
    if (!object) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(object.bytes), { status: 200, headers: { "content-type": object.type, "content-length": String(object.bytes.length),
      "x-oss-server-side-encryption": "AES256", "last-modified": object.modified.toUTCString() } });
  });
  return { objects, calls, fetcher: fetcher as unknown as typeof fetch };
}

function repository(used = false): ProductGovernanceRepository {
  return { ensurePrincipal: async () => undefined, findActiveStore: async () => ({ id: STORE, owner_id: "o", name: "店" }),
    isProductPhotoInUse: vi.fn(async () => used) } as unknown as ProductGovernanceRepository;
}
const merchant = { accountId: "a", role: "merchant" } as never;

describe("store product photos on the platform's private OSS", () => {
  it("addresses photos by content under the prefix the existing key may write, and reads paths back strictly", () => {
    const hash = "a".repeat(64);
    expect(productPhotoKey(STORE, hash, "jpg")).toBe(`creation-materials/store-product-photos/${STORE}/${hash}.jpg`);
    expect(parseProductPhotoPath(productPhotoPath(STORE, hash, "png"))).toMatchObject({ storeId: STORE, sha256: hash, contentType: "image/png" });
    for (const bad of [`/api/store-product-photos/${STORE}/${hash}.gif`, `/api/store-product-photos/x/${hash}.png`, `/api/store-product-photos/${STORE}/${hash}.png/x`,
      `/api/store-product-photos/${STORE}/../${hash}.png`]) expect(parseProductPhotoPath(bad)).toBeNull();
    expect(parseProductPhotoKey(`ai-private-results/${STORE}/${hash}.png`)).toBeNull();
    expect(imageDimensions(png(1254, 2048), "image/png")).toEqual({ width: 1254, height: 2048 });
  });

  it("writes private, encrypted, never-overwritten objects after the bucket privacy check, and treats a repeat upload as the same photo", async () => {
    const oss = bucket(), privacy = vi.fn(async () => undefined);
    const storage = createProductPhotoOssStorage(CONFIG, "https://staging.fcztcx.com/mobile-candidate/app-api", privacy, oss.fetcher);
    const bytes = png(800, 600), key = productPhotoKey(STORE, sha(bytes), "png");
    const first = await storage.store({ key, contentType: "image/png", bytes });
    expect(first.url).toBe(`https://staging.fcztcx.com/mobile-candidate/app-api/api/store-product-photos/${STORE}/${sha(bytes)}.png`);
    // Feed the real upload adapter result into the campaign validator, including its reverse-proxy prefix.
    expect(storage.publicPhotoBaseUrl).toBe("https://staging.fcztcx.com/mobile-candidate/app-api");
    expect(normalizeCampaignDraft({ title: "店铺众筹", description: "店铺上传封面后创建众筹草稿。", category: "滑雪服",
      cover_url: first.url, image_urls: [first.url], target_quantity: 100, price_min: 600, price_max: 900,
      duration_days: 14, ship_days: 45, per_user_limit: 5, options: [] }, storage.publicPhotoBaseUrl))
      .toMatchObject({ cover_url: first.url, image_urls: [first.url] });
    const put = oss.calls.find(call => call.method === "PUT")!;
    expect(put.headers).toMatchObject({ "x-oss-object-acl": "private", "x-oss-server-side-encryption": "AES256", "x-oss-forbid-overwrite": "true", "cache-control": "private, no-store" });
    expect(privacy).toHaveBeenCalledOnce();
    await expect(storage.store({ key, contentType: "image/png", bytes })).resolves.toEqual(first);  // 409 → verified, not overwritten.
    await expect(storage.store({ key, contentType: "image/png", bytes: png(801, 600) })).rejects.toMatchObject({ code: "PRODUCT_PHOTO_KEY_INVALID" });
    await expect(storage.store({ key: `stores/${STORE}/products/x.png`, contentType: "image/png", bytes })).rejects.toMatchObject({ code: "PRODUCT_PHOTO_KEY_INVALID" });
    oss.objects.get(key)!.bytes = png(5, 5);  // A changed object is never served.
    await expect(storage.read!(key, AbortSignal.timeout(1000))).rejects.toMatchObject({ code: "PRODUCT_PHOTO_CORRUPT" });
  });

  it("returns the pinned digest and pixel size on upload; serves a photo only while fresh or in use", async () => {
    const oss = bucket();
    const storage: ProductAssetStorage = createProductPhotoOssStorage(CONFIG, "https://staging.fcztcx.com/mobile-candidate/app-api", async () => undefined, oss.fetcher);
    const unused = repository(false), service = createProductAssetService(unused, storage);
    const bytes = png(1254, 1254);
    const stored = await service.storeProductAsset(merchant, { contentType: "image/png", dataBase64: bytes.toString("base64") });
    expect(stored).toMatchObject({ sha256: sha(bytes), width: 1254, height: 1254, contentType: "image/png", bytes: bytes.length });
    const path = productPhotoPath(STORE, sha(bytes), "png");
    await expect(service.readPublicPhoto(path, AbortSignal.timeout(1000))).resolves.toMatchObject({ contentType: "image/png", sha256: sha(bytes) });
    oss.objects.get(productPhotoKey(STORE, sha(bytes), "png"))!.modified = new Date(Date.now() - 25 * 3600 * 1000);
    await expect(service.readPublicPhoto(path, AbortSignal.timeout(1000))).resolves.toBeNull();  // Old and unused: not public.
    const used = createProductAssetService(repository(true), storage);
    await expect(used.readPublicPhoto(path, AbortSignal.timeout(1000))).resolves.toMatchObject({ sha256: sha(bytes) });
    await expect(used.readPublicPhoto(productPhotoPath(STORE, "b".repeat(64), "png"), AbortSignal.timeout(1000))).resolves.toBeNull();
  });

  it("answers anonymously with immutable image headers, 404 otherwise, and never takes a query", async () => {
    const bytes = png(10, 10), sent: unknown[] = [];
    const assetService = { storeProductAsset: vi.fn(), readPublicPhoto: vi.fn(async (pathname: string) => pathname.endsWith(".png") ? { bytes, contentType: "image/png", sha256: sha(bytes) } : null) };
    const routes = createProductGovernanceRoutes({ service: {} as never, assetService, authenticate: vi.fn(async () => { throw new Error("no auth"); }),
      readJsonBody: vi.fn(), send: (_res, status, payload) => sent.push([status, payload]) });
    const response = () => { const headers: Record<string, string> = {}; let ended: unknown;
      return { headers, get ended() { return ended; }, writeHead(status: number, values: Record<string, string>) { headers.status = String(status); Object.assign(headers, values); }, end(body?: unknown) { ended = body; } }; };
    const ok = response();
    expect(await routes({ req: { method: "GET" } as never, res: ok as never, url: new URL(`http://x/api/store-product-photos/${STORE}/${sha(bytes)}.png`) })).toBe(true);
    expect(ok.headers).toMatchObject({ status: "200", "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
    expect(ok.ended).toEqual(bytes);
    await routes({ req: { method: "GET" } as never, res: response() as never, url: new URL(`http://x/api/store-product-photos/${STORE}/${sha(bytes)}.png?x=1`) });
    await routes({ req: { method: "GET" } as never, res: response() as never, url: new URL(`http://x/api/store-product-photos/${STORE}/${sha(bytes)}.jpg`) });
    expect(sent).toEqual([[404, expect.objectContaining({ code: "PRODUCT_PHOTO_NOT_FOUND" })], [404, expect.objectContaining({ code: "PRODUCT_PHOTO_NOT_FOUND" })]]);
    expect(assetService.readPublicPhoto).toHaveBeenCalledTimes(2);  // The query form is refused before any storage read.
  });
});
