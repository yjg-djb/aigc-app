/** Platform-set community rules (user-approved 2026-11-04): who counts as a creator, and the crowdfunding rule ranges.
 * One versioned row; every change records a reason. A live campaign keeps the rules it went live with. */
export interface CreatorRules {
  /** Approved public works needed for the automatic "创作者" level. */
  readonly minPublicWorks: number;
  readonly minAccountDays: number;
  /** No content taken down for a violation within this many days. */
  readonly violationLookbackDays: number;
  /** Checked against the identity service when a proposal is submitted (phase 2); tokens do not carry it. */
  readonly requireVerifiedPhone: boolean;
  /** Phase 2, shown but not yet in force. */
  readonly maxOpenProposals: number;
  readonly proposalClaimWants: number;
}
export interface CrowdfundingRules {
  readonly reviewRequired: boolean;
  readonly minDurationDays: number; readonly maxDurationDays: number;
  readonly minTargetQuantity: number; readonly maxTargetQuantity: number;
  /** price_max may not exceed price_min times this. */
  readonly maxPriceSpread: number;
  readonly maxPerUser: number;
  readonly maxLivePerStore: number;
  readonly priorityHours: number;
  /** A succeeded campaign the store has not priced within this many days ends as failed. */
  readonly pricingDays: number;
}
export interface CommunitySettings { readonly creator: CreatorRules; readonly crowdfunding: CrowdfundingRules }
export interface CommunitySettingsRecord { readonly settings: CommunitySettings; readonly version: number; readonly updated_at: string | null }

export const DEFAULT_COMMUNITY_SETTINGS: CommunitySettings = Object.freeze({
  creator: Object.freeze({ minPublicWorks: 3, minAccountDays: 7, violationLookbackDays: 30, requireVerifiedPhone: true, maxOpenProposals: 2, proposalClaimWants: 50 }),
  crowdfunding: Object.freeze({ reviewRequired: true, minDurationDays: 7, maxDurationDays: 30, minTargetQuantity: 10, maxTargetQuantity: 5000,
    maxPriceSpread: 1.5, maxPerUser: 5, maxLivePerStore: 3, priorityHours: 48, pricingDays: 7 }),
});

export function communityError(message: string, statusCode = 400, code = "COMMUNITY_SETTINGS_INVALID"): Error {
  return Object.assign(new Error(message), { statusCode, code, expose: true });
}

/** [minimum, maximum] each integer setting may be set to. */
const RANGES = {
  creator: { minPublicWorks: [0, 100], minAccountDays: [0, 365], violationLookbackDays: [0, 365], maxOpenProposals: [1, 20], proposalClaimWants: [1, 10000] },
  crowdfunding: { minDurationDays: [1, 90], maxDurationDays: [1, 90], minTargetQuantity: [1, 100000], maxTargetQuantity: [1, 100000],
    maxPerUser: [1, 100], maxLivePerStore: [1, 50], priorityHours: [0, 168], pricingDays: [1, 30] },
} as const;

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw communityError(`${label}格式无效`);
  return value as Record<string, unknown>;
}
function integer(source: Record<string, unknown>, key: string, [low, high]: readonly [number, number]): number {
  const value = source[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) throw communityError(`${key} 需为 ${low} 至 ${high} 的整数`);
  return value;
}
function flag(source: Record<string, unknown>, key: string): boolean {
  if (typeof source[key] !== "boolean") throw communityError(`${key} 需为开关`);
  return source[key] as boolean;
}

/** Strict: every field present, in range and consistent; unknown fields refused. */
export function normalizeCommunitySettings(input: unknown): CommunitySettings {
  const root = record(input, "设置"), creator = record(root.creator, "创作者设置"), crowdfunding = record(root.crowdfunding, "众筹设置");
  const known = (source: Record<string, unknown>, keys: readonly string[], label: string) => {
    const extra = Object.keys(source).filter(key => !keys.includes(key));
    if (extra.length) throw communityError(`${label}包含未知字段：${extra.join("、")}`);
  };
  known(root, ["creator", "crowdfunding"], "设置");
  known(creator, [...Object.keys(RANGES.creator), "requireVerifiedPhone"], "创作者设置");
  known(crowdfunding, [...Object.keys(RANGES.crowdfunding), "reviewRequired", "maxPriceSpread"], "众筹设置");
  const spread = crowdfunding.maxPriceSpread;
  if (typeof spread !== "number" || !Number.isFinite(spread) || spread < 1 || spread > 5 || Math.round(spread * 100) !== spread * 100) throw communityError("价格上限倍数需为 1 至 5，最多两位小数");
  const value: CommunitySettings = {
    creator: {
      minPublicWorks: integer(creator, "minPublicWorks", RANGES.creator.minPublicWorks), minAccountDays: integer(creator, "minAccountDays", RANGES.creator.minAccountDays),
      violationLookbackDays: integer(creator, "violationLookbackDays", RANGES.creator.violationLookbackDays), requireVerifiedPhone: flag(creator, "requireVerifiedPhone"),
      maxOpenProposals: integer(creator, "maxOpenProposals", RANGES.creator.maxOpenProposals), proposalClaimWants: integer(creator, "proposalClaimWants", RANGES.creator.proposalClaimWants),
    },
    crowdfunding: {
      reviewRequired: flag(crowdfunding, "reviewRequired"),
      minDurationDays: integer(crowdfunding, "minDurationDays", RANGES.crowdfunding.minDurationDays), maxDurationDays: integer(crowdfunding, "maxDurationDays", RANGES.crowdfunding.maxDurationDays),
      minTargetQuantity: integer(crowdfunding, "minTargetQuantity", RANGES.crowdfunding.minTargetQuantity), maxTargetQuantity: integer(crowdfunding, "maxTargetQuantity", RANGES.crowdfunding.maxTargetQuantity),
      maxPriceSpread: spread, maxPerUser: integer(crowdfunding, "maxPerUser", RANGES.crowdfunding.maxPerUser),
      maxLivePerStore: integer(crowdfunding, "maxLivePerStore", RANGES.crowdfunding.maxLivePerStore), priorityHours: integer(crowdfunding, "priorityHours", RANGES.crowdfunding.priorityHours),
      pricingDays: integer(crowdfunding, "pricingDays", RANGES.crowdfunding.pricingDays),
    },
  };
  if (value.crowdfunding.minDurationDays > value.crowdfunding.maxDurationDays) throw communityError("最短众筹时长不能超过最长时长");
  if (value.crowdfunding.minTargetQuantity > value.crowdfunding.maxTargetQuantity) throw communityError("最小目标件数不能超过最大目标件数");
  return value;
}

export function normalizeSettingsChange(body: unknown): { readonly settings: CommunitySettings; readonly expectedVersion: number; readonly reason: string } {
  const source = record(body, "请求");
  const expectedVersion = source.expected_version;
  if (typeof expectedVersion !== "number" || !Number.isInteger(expectedVersion) || expectedVersion < 0) throw communityError("缺少当前设置版本", 400, "COMMUNITY_SETTINGS_VERSION_REQUIRED");
  const reason = typeof source.reason === "string" ? source.reason.trim() : "";
  if (reason.length < 2 || reason.length > 200) throw communityError("请填写 2 至 200 字的修改原因", 400, "COMMUNITY_SETTINGS_REASON_REQUIRED");
  return { settings: normalizeCommunitySettings(source.settings), expectedVersion, reason };
}
