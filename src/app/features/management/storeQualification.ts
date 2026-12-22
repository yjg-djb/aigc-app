/** Mirrors server `qualificationState`: the APP hides a store's products once its qualification is missing or expired. */
export const QUALIFICATION_WARNING_DAYS = 30;
const DAY_MS = 86_400_000;

export type StoreQualificationState = "missing" | "expired" | "expiring" | "current";
export interface StoreQualification { readonly state: StoreQualificationState; readonly expiresOn: string | null; readonly daysLeft: number | null; }

const dateFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
function beijingDate(time: number): string {
  const parts: Record<string, string> = Object.fromEntries(dateFormat.formatToParts(time).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// The deployed API requires an ISO instant. Reserve the final millisecond of
// year 9999 in Shanghai for an explicitly selected open-ended term.
// Ordinary dates end on a whole second. A missing date stays unverified.
export const OPEN_ENDED_TERM = "permanent";
const OPEN_ENDED_EXPIRY = "9999-12-31T15:59:59.999Z";
export function isOpenEndedExpiry(value?: string | null): boolean {
  return !!value && Date.parse(value) === Date.parse(OPEN_ENDED_EXPIRY);
}

/** True for both the canonical permanent sentinel and any legacy 9999-12-31* open-ended timestamp. */
export function isLongTermExpiryDisplay(value?: string | null): boolean {
  if (!value) return false;
  if (isOpenEndedExpiry(value)) return true;
  const trimmed = value.trim();
  if (/^9999-12-31(?:$|[T\s])/u.test(trimmed)) return true;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return false;
  return beijingDate(parsed) >= "9999-12-31";
}

/** Formats a qualification or authorization expiry for platform display; any 9999-12-31* date shows as "长期有效". */
export function formatQualificationExpiryDisplay(value?: string | null, fallback = "未登记"): string {
  if (!value) return fallback;
  if (isLongTermExpiryDisplay(value)) return "长期有效";
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? beijingDate(parsed) : fallback;
}

export function qualificationTerm(value?: string | null): string {
  if (isOpenEndedExpiry(value)) return OPEN_ENDED_TERM;
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? beijingDate(time) : "";
}

export function qualificationExpiry(term: string): string | null {
  if (term === OPEN_ENDED_TERM) return OPEN_ENDED_EXPIRY;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(term)) return null;
  const time = Date.parse(term + "T23:59:59+08:00");
  if (!Number.isFinite(time) || beijingDate(time) !== term) return null;
  return new Date(time).toISOString();
}

export function storeQualification(store: { readonly qualification_expires_at?: string | null }, now = Date.now()): StoreQualification {
  const expiry = store.qualification_expires_at ? Date.parse(store.qualification_expires_at) : Number.NaN;
  if (!store.qualification_expires_at) return { state: "missing", expiresOn: null, daysLeft: null };
  if (!Number.isFinite(expiry)) return { state: "expired", expiresOn: null, daysLeft: null };
  if (isOpenEndedExpiry(store.qualification_expires_at)) return { state: "current", expiresOn: null, daysLeft: null };
  const expiresOn = beijingDate(expiry);
  if (expiry <= now) return { state: "expired", expiresOn, daysLeft: 0 };
  const daysLeft = Math.ceil((expiry - now) / DAY_MS);
  return { state: expiry - now <= QUALIFICATION_WARNING_DAYS * DAY_MS ? "expiring" : "current", expiresOn, daysLeft };
}

export const qualificationStateLabel: Record<StoreQualificationState, string> = {
  current: "有效", expiring: "即将到期", expired: "已过期", missing: "未登记",
};

/** Console-wide warning text, or null while the qualification is comfortably current. */
export function qualificationWarning(qualification: StoreQualification): string | null {
  if (qualification.state === "expiring") return `店铺资质将于 ${qualification.expiresOn} 到期（还剩 ${qualification.daysLeft} 天）。到期后店铺商品会暂停在 APP 展示和销售，请前往「店铺资料」自助上传最新营业执照并提交续期申请。`;
  if (qualification.state === "expired") return `店铺资质${qualification.expiresOn ? `已于 ${qualification.expiresOn} ` : "已"}过期，店铺商品已暂停在 APP 展示和销售。请前往「店铺资料」自助提交资质续期申请，审核通过后自动恢复展示。`;
  if (qualification.state === "missing") return "平台尚未登记店铺资质，店铺商品暂时不能在 APP 展示和销售。请前往「店铺资料」补充资质或联系平台审核。";
  return null;
}
