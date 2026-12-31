import { describe, expect, it, vi } from "vitest";
import { DEFAULT_COMMUNITY_SETTINGS, normalizeCommunitySettings, normalizeSettingsChange } from "../../server/context/community-settings.ts";
import { checkAgainstRules, decodeCampaignCursor, encodeCampaignCursor, normalizeAdminQueueFilter, normalizeCampaignDraft, normalizePlatformCancel, normalizeReservation, normalizeReview } from "../../server/context/crowdfunding.ts";
import { createCrowdfundingRoutes } from "../../server/api/routes/crowdfunding-routes.ts";
import { managementOperation } from "../../server/candidates/management-store-operations.ts";

const base = { title: "珊瑚橙滑雪服", description: "小批量染色需要至少一百件才能开缸。", category: "滑雪服", cover_url: `/api/store-product-photos/81000000-0000-4000-8000-000000000001/${"a".repeat(64)}.webp`, image_urls: [],
  target_quantity: 100, price_min: 1099, price_max: 1299, duration_days: 14, ship_days: 45, per_user_limit: 5, options: [{ name: "尺码", values: ["M", "L"] }] };
const viewer = "81000000-0000-4000-8000-000000000001", other = "81000000-0000-4000-8000-000000000002";

describe("community settings", () => {
  it("accepts the defaults and refuses unknown, out-of-range or inconsistent values", () => {
    expect(normalizeCommunitySettings(DEFAULT_COMMUNITY_SETTINGS)).toEqual(DEFAULT_COMMUNITY_SETTINGS);
    const cf = DEFAULT_COMMUNITY_SETTINGS.crowdfunding;
    for (const crowdfunding of [{ ...cf, extra: 1 }, { ...cf, maxPerUser: 0 }, { ...cf, minDurationDays: 31, maxDurationDays: 30 }, { ...cf, maxPriceSpread: 1.234 }, { ...cf, reviewRequired: "yes" }]) {
      expect(() => normalizeCommunitySettings({ ...DEFAULT_COMMUNITY_SETTINGS, crowdfunding })).toThrow();
    }
    expect(() => normalizeSettingsChange({ settings: DEFAULT_COMMUNITY_SETTINGS, expected_version: 0, reason: "" })).toThrow(expect.objectContaining({ code: "COMMUNITY_SETTINGS_REASON_REQUIRED" }));
  });
});

describe("campaign input", () => {
  it("accepts the actual upload URL with its configured public prefix for both cover and gallery", () => {
    const publicBase = "https://staging.fcztcx.com/mobile-candidate/app-api";
    const uploaded = publicBase + base.cover_url;
    expect(normalizeCampaignDraft({ ...base, cover_url: uploaded, image_urls: [uploaded] }, publicBase))
      .toMatchObject({ cover_url: uploaded, image_urls: [uploaded] });
    expect(normalizeCampaignDraft(base, publicBase).cover_url).toBe(base.cover_url);
    expect(() => normalizeCampaignDraft({ ...base, cover_url: uploaded })).toThrow();
  });

  it("rejects external hosts, wrong prefixes and malformed photo addresses without turning them into local paths", () => {
    const publicBase = "https://staging.fcztcx.com/mobile-candidate/app-api";
    const path = base.cover_url;
    const invalid = [
      `https://evil.example${path}`, `https://staging.fcztcx.com.evil.example/mobile-candidate/app-api${path}`,
      `https://staging.fcztcx.com@evil.example/mobile-candidate/app-api${path}`,
      `https://staging.fcztcx.com/other${path}`, `http://staging.fcztcx.com/mobile-candidate/app-api${path}`,
      `//staging.fcztcx.com/mobile-candidate/app-api${path}`, `${publicBase}${path}?token=x`, `${publicBase}${path}#x`,
      `${publicBase}${path.replace('/api/', '/%61pi/')}`, `${publicBase}${path.replace('/api/', '/a/../api/')}`,
      path.replace('/api/', '/api/../'), path + '/extra', '/uploads/untracked.jpg', '/api/store-product-photos/other/fake.jpg',
    ];
    for (const url of invalid) {
      expect(() => normalizeCampaignDraft({ ...base, cover_url: url }, publicBase)).toThrow();
      expect(() => normalizeCampaignDraft({ ...base, image_urls: [url] }, publicBase)).toThrow();
    }
  });
  it("keeps only platform-hosted images and checks the current ranges at submission", () => {
    expect(normalizeCampaignDraft(base)).toMatchObject({ title: "珊瑚橙滑雪服", price_max: 1299 });
    for (const cover_url of ["https://evil.example/x.png", "//evil.example/x.png", "/a b.png"]) expect(() => normalizeCampaignDraft({ ...base, cover_url })).toThrow();
    expect(() => normalizeCampaignDraft({ ...base, price_max: 999 })).toThrow();
    expect(() => normalizeCampaignDraft({ ...base, price_min: 10.005 })).toThrow();
    const rules = DEFAULT_COMMUNITY_SETTINGS.crowdfunding;
    expect(() => checkAgainstRules(normalizeCampaignDraft(base), rules)).not.toThrow();
    for (const changed of [{ duration_days: 31 }, { target_quantity: 5 }, { price_max: 1700 }, { per_user_limit: 6 }, { cover_url: null }]) {
      expect(() => checkAgainstRules(normalizeCampaignDraft({ ...base, ...changed }), rules)).toThrow(expect.objectContaining({ code: "CROWDFUNDING_RULES_UNMET" }));
    }
  });
  it("requires every option for a reservation, allows a cancel, and binds cursors to their filter and viewer", () => {
    const options = [{ name: "尺码", values: ["M", "L"] }];
    expect(normalizeReservation({ active: true, quantity: 2, selection: { 尺码: "M" } }, options, 5)).toEqual({ active: true, quantity: 2, selection: { 尺码: "M" } });
    expect(normalizeReservation({ active: false }, options, 5)).toEqual({ active: false, quantity: 0, selection: {} });
    for (const body of [{ active: true, quantity: 1, selection: {} }, { active: true, quantity: 1, selection: { 尺码: "XL" } }, { active: true, quantity: 1, selection: { 尺码: "M", 颜色: "红" } }, { active: true, quantity: 6, selection: { 尺码: "M" } }]) {
      expect(() => normalizeReservation(body, options, 5)).toThrow();
    }
    expect(() => normalizeReview({ action: "reject", note: " ", expected_version: 2 })).toThrow(expect.objectContaining({ code: "CROWDFUNDING_REVIEW_NOTE_REQUIRED" }));
    expect(normalizeAdminQueueFilter(null)).toBe("reviewing");
    expect(normalizeAdminQueueFilter("live")).toBe("live");
    expect(normalizeAdminQueueFilter("ended")).toBe("ended");
    expect(normalizeAdminQueueFilter("all")).toBe("all");
    expect(() => normalizeAdminQueueFilter("draft")).toThrow(expect.objectContaining({ code: "CROWDFUNDING_FILTER_INVALID" }));
    expect(normalizePlatformCancel({ reason: "核实侵权违规下架", expected_version: 4 })).toEqual({ reason: "核实侵权违规下架", expectedVersion: 4 });
    expect(() => normalizePlatformCancel({ reason: "x", expected_version: 4 })).toThrow(expect.objectContaining({ code: "CROWDFUNDING_CANCEL_REASON_REQUIRED" }));
    const cursor = encodeCampaignCursor("2026-11-04T00:00:00Z", viewer, "live", viewer);
    expect(decodeCampaignCursor(cursor, "live", viewer)).toEqual({ at: "2026-11-04T00:00:00Z", id: viewer });
    for (const [kind, who] of [["ending", viewer], ["live", other], ["live", null]] as const) expect(() => decodeCampaignCursor(cursor, kind, who)).toThrow();
  });
});

describe("crowdfunding routes", () => {
  it("reads publicly with optional sign-in, and sends store, platform and reservation writes through authentication", async () => {
    const calls: string[] = [], principal = { accountId: viewer };
    const service = new Proxy({}, { get: (_target, name) => vi.fn(async () => { calls.push(String(name)); return name === "createDraft" ? { item: { id: viewer }, replayed: true } : {}; }) });
    const authenticate = vi.fn(async () => principal), optionalAuthenticate = vi.fn(async () => null), send = vi.fn(), readJsonBody = vi.fn(async () => ({}));
    const route = createCrowdfundingRoutes({ service: service as never, authenticate: authenticate as never, optionalAuthenticate, readJsonBody, send });
    const res = { setHeader: vi.fn() };
    const go = (method: string, path: string) => route({ req: { method, headers: { "idempotency-key": viewer } } as never, res: res as never, url: new URL(path, "https://api.example.test") });
    expect(await go("GET", "/api/crowdfunding?filter=live")).toBe(true);
    expect(await go("GET", `/api/crowdfunding/${viewer}`)).toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
    for (const [method, path] of [["PUT", `/api/crowdfunding/${viewer}/reservation`], ["GET", "/api/me/crowdfunding-reservations"], ["POST", "/api/merchant/crowdfunding"],
      ["POST", `/api/merchant/crowdfunding/${viewer}/submit`], ["POST", `/api/merchant/crowdfunding/${viewer}/price`], ["PATCH", `/api/merchant/crowdfunding/${viewer}`],
      ["GET", "/api/admin/crowdfunding/reviews"], ["GET", "/api/admin/crowdfunding/reviews?status=live"], ["POST", `/api/admin/crowdfunding/${viewer}/review`], ["POST", `/api/admin/crowdfunding/${viewer}/cancel`], ["PUT", "/api/admin/community-settings"]] as const) expect(await go(method, path)).toBe(true);
    expect(calls).toEqual(["listPublic", "getPublic", "reserve", "myReservations", "createDraft", "submit", "price", "updateDraft", "reviewQueue", "reviewQueue", "review", "cancel", "saveSettings"]);
    expect(authenticate).toHaveBeenCalledTimes(11);
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed", "true");
    expect(await go("DELETE", `/api/crowdfunding/${viewer}`)).toBe(false);
    expect(managementOperation("POST", `/api/admin/crowdfunding/${viewer}/cancel`)).toBe("platform.market.manage");
  });
});
