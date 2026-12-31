import type { IdentityPrincipal } from "../context/account.ts";
import { normalizeSettingsChange } from "../context/community-settings.ts";
import {
  campaignImageAddress, checkAgainstRules, crowdfundingError, decodeCampaignCursor, encodeCampaignCursor, normalizeAdminQueueFilter, normalizeCampaignDraft, normalizeCampaignLimit, normalizeFinalPrice,
  normalizePlatformCancel, normalizePublicFilter, normalizeReservation, normalizeReview, requireCampaignId, requireExpectedVersion,
  type CampaignDraft, type CampaignOption, type CrowdfundingRepository,
} from "../context/crowdfunding.ts";
import type { PlatformAuthorizer } from "./platform-authorizer.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
type Row = Readonly<Record<string, unknown>>;
function draftOf(row: Row, publicPhotoBaseUrl?: string): CampaignDraft {
  return normalizeCampaignDraft({ title: row.title, description: row.description, category: row.category, cover_url: row.cover_url, image_urls: row.image_urls,
    target_quantity: row.target_quantity, price_min: Number(row.price_min), price_max: Number(row.price_max), duration_days: row.duration_days,
    ship_days: row.ship_days, per_user_limit: row.per_user_limit, options: row.options }, publicPhotoBaseUrl);
}

/** Phase 1 crowdfunding and the platform community settings. Store actions need the store owner (merchant role);
 * review and settings need platform market permissions with AAL2; reading is public, reserving needs sign-in. */
export function createCrowdfundingService(repository: CrowdfundingRepository, ensurePrincipal: (principal: IdentityPrincipal) => Promise<void>, platformAuthorizer: PlatformAuthorizer | null,
  options: { readonly publicPhotoBaseUrl?: string } = {}) {
  async function store(principal: IdentityPrincipal) {
    if (principal.role !== "merchant" && principal.role !== "admin") throw crowdfundingError("当前账号没有店铺权限", 403, "MERCHANT_ROLE_REQUIRED");
    await ensurePrincipal(principal);
    const owned = await repository.findOwnedStore(principal.accountId);
    if (!owned) throw crowdfundingError("当前账号没有可管理的营业店铺", 403, "ACTIVE_STORE_REQUIRED");
    return owned;
  }
  async function platform(principal: IdentityPrincipal, permission: "platform.market.read" | "platform.market.manage") {
    if (!platformAuthorizer) throw crowdfundingError("平台授权服务不可用", 503, "CROWDFUNDING_PLATFORM_AUTHORIZER_UNAVAILABLE");
    await platformAuthorizer.authorize(principal, permission);
  }
  /** Campaign images must be the store's own uploads (served from the platform at /api/store-product-photos/<store>/). */
  function ownImages(storeId: string, draft: CampaignDraft): CampaignDraft {
    if ([draft.cover_url, ...draft.image_urls].some(url => url !== null && campaignImageAddress(url, options.publicPhotoBaseUrl)?.storeId !== storeId)) {
      throw crowdfundingError("请通过“＋ 图片”上传本店图片，不能使用其他店铺的图片", 422, "CROWDFUNDING_IMAGE_NOT_OWNED");
    }
    return draft;
  }
  async function owned(storeId: string, id: string) {
    const row = await repository.storeCampaign(storeId, id);
    if (!row) throw crowdfundingError("众筹不存在", 404, "CROWDFUNDING_NOT_FOUND");
    return row;
  }
  return {
    async readSettings(principal: IdentityPrincipal) { await platform(principal, "platform.market.read"); return repository.readSettings(); },
    async saveSettings(principal: IdentityPrincipal, body: unknown) {
      await platform(principal, "platform.market.manage");
      const change = normalizeSettingsChange(body);
      return repository.saveSettings(principal.accountId, change.settings, change.expectedVersion, change.reason);
    },
    /** The creator level for a public profile; anyone can read it. */
    async creatorQualified(userId: string) {
      if (repository.publicCreatorQualified) return repository.publicCreatorQualified(userId);
      return repository.creatorQualified(userId, (await repository.readSettings()).settings.creator);
    },

    async listStore(principal: IdentityPrincipal) {
      const owner = await store(principal);
      return { store: owner, rules: (await repository.readSettings()).settings.crowdfunding, items: await repository.listStoreCampaigns(owner.id) };
    },
    async getStore(principal: IdentityPrincipal, rawId: string) { return owned((await store(principal)).id, requireCampaignId(rawId)); },
    async createDraft(principal: IdentityPrincipal, body: unknown, rawKey: unknown) {
      const owner = await store(principal), key = String(rawKey ?? "").trim().toLowerCase();
      if (!UUID.test(key)) throw crowdfundingError("缺少有效的请求标识", 400, "IDEMPOTENCY_KEY_REQUIRED");
      return repository.createDraft(owner.id, ownImages(owner.id, normalizeCampaignDraft(body, options.publicPhotoBaseUrl)), key);
    },
    async updateDraft(principal: IdentityPrincipal, rawId: string, body: unknown) {
      const owner = await store(principal), source = (body ?? {}) as Row;
      return repository.updateDraft(owner.id, requireCampaignId(rawId), ownImages(owner.id, normalizeCampaignDraft(source.campaign, options.publicPhotoBaseUrl)), requireExpectedVersion(body));
    },
    /** The platform's current ranges are checked here, before review; approval snapshots the rules in force then. */
    async submit(principal: IdentityPrincipal, rawId: string, body: unknown) {
      const owner = await store(principal), id = requireCampaignId(rawId), version = requireExpectedVersion(body);
      const settings = (await repository.readSettings()).settings;
      checkAgainstRules(ownImages(owner.id, draftOf(await owned(owner.id, id), options.publicPhotoBaseUrl)), settings.crowdfunding);
      return repository.submit(owner.id, id, version, settings, principal.accountId);
    },
    async withdraw(principal: IdentityPrincipal, rawId: string, body: unknown) {
      const owner = await store(principal);
      return repository.withdraw(owner.id, requireCampaignId(rawId), requireExpectedVersion(body), principal.accountId);
    },
    async endEarly(principal: IdentityPrincipal, rawId: string, body: unknown) {
      const owner = await store(principal);
      return repository.endEarly(owner.id, requireCampaignId(rawId), requireExpectedVersion(body), principal.accountId);
    },
    async price(principal: IdentityPrincipal, rawId: string, body: unknown) {
      const owner = await store(principal), id = requireCampaignId(rawId), row = await owned(owner.id, id);
      const input = normalizeFinalPrice(body, Number(row.price_max));
      return repository.price(owner.id, id, input.productId, input.expectedVersion, principal.accountId);
    },

    async reviewQueue(principal: IdentityPrincipal, rawStatus?: unknown) {
      await platform(principal, "platform.market.read");
      const filter = normalizeAdminQueueFilter(rawStatus);
      const settings = (await repository.readSettings()).settings;
      return { items: (await repository.listReviewQueue(filter)).map(item => {
        let rulesMet = true, rulesMessage = "";
        try { checkAgainstRules(draftOf(item, options.publicPhotoBaseUrl), settings.crowdfunding); } catch (error) { rulesMet = false; rulesMessage = (error as Error).message; }
        const checks = (item.checks ?? {}) as Row;
        return { ...item, checks: { ...checks, rules_met: rulesMet, rules_message: rulesMessage,
          live_below_limit: Number(checks.store_live ?? 0) < settings.crowdfunding.maxLivePerStore, live_limit: settings.crowdfunding.maxLivePerStore } };
      }) };
    },
    async review(principal: IdentityPrincipal, rawId: string, body: unknown) {
      await platform(principal, "platform.market.manage");
      const input = normalizeReview(body), settings = (await repository.readSettings()).settings;
      return repository.review(principal.accountId, requireCampaignId(rawId), input.action, input.note, input.expectedVersion, settings);
    },
    async cancel(principal: IdentityPrincipal, rawId: string, body: unknown) {
      await platform(principal, "platform.market.manage");
      const input = normalizePlatformCancel(body);
      return repository.platformCancel(principal.accountId, requireCampaignId(rawId), input.reason, input.expectedVersion);
    },

    async listPublic(principal: IdentityPrincipal | null, query: { readonly filter: unknown; readonly cursor: unknown; readonly limit: unknown }) {
      const filter = normalizePublicFilter(query.filter), viewer = principal?.accountId ?? null, limit = normalizeCampaignLimit(query.limit);
      const page = await repository.listPublic(viewer, filter, decodeCampaignCursor(query.cursor, filter, viewer), limit);
      return { filter, items: page.items, next_cursor: page.next ? encodeCampaignCursor(page.next.at, page.next.id, filter, viewer) : null };
    },
    async getPublic(principal: IdentityPrincipal | null, rawId: string) {
      const item = await repository.publicCampaign(principal?.accountId ?? null, requireCampaignId(rawId));
      if (!item) throw crowdfundingError("众筹不存在或暂不可见", 404, "CROWDFUNDING_NOT_FOUND");
      return item;
    },
    /** Reserve, change or cancel. Idempotent by nature: the body states the wanted reservation, not a delta. */
    async reserve(principal: IdentityPrincipal, rawId: string, body: unknown) {
      const id = requireCampaignId(rawId);
      await ensurePrincipal(principal);
      const item = await repository.publicCampaign(principal.accountId, id);
      if (!item) throw crowdfundingError("众筹不存在或暂不可见", 404, "CROWDFUNDING_NOT_FOUND");
      return repository.reserve(principal.accountId, id, normalizeReservation(body, item.options as readonly CampaignOption[], Number(item.per_user_limit)), principal);
    },
    async myReservations(principal: IdentityPrincipal) { await ensurePrincipal(principal); return { items: await repository.listReservations(principal.accountId) }; },
    settle: (now?: Date) => repository.settle(now),
  };
}
export type CrowdfundingService = ReturnType<typeof createCrowdfundingService>;
