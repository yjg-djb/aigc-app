import { useEffect, useMemo, useState } from "react";
import { Download, Eye, Image as ImageIcon, Loader2, RefreshCw, X } from "lucide-react";
import { getCurrentSession, onAuthStateChange } from "../../services/identity";
import { managementPathDomain } from "../../services/identityConfiguration";
import type { ApiRequestScope } from "../../services/httpClient";
import { requestPrivateImage } from "../../services/privateImageRequest";
import { readMerchantDesign, saveMerchantDesign } from "./merchantDesignDownloadApi";
import { MerchantDesignDownload } from "./MerchantDesignDownload";
import type { ApiOrderItem } from "./types";

export type OrderCustomizationRole = "merchant" | "platform";

export interface OrderItemRealtimeFeeItem {
  readonly label: string;
  readonly amount_minor?: number;
  readonly amountMinor?: number;
}

export interface OrderItemPricingBreakdown {
  readonly base_price_minor?: number;
  readonly customization_fee_minor?: number;
  readonly mode?: string;
  readonly realtime_breakdown?: readonly OrderItemRealtimeFeeItem[];
  readonly realtimeBreakdown?: readonly OrderItemRealtimeFeeItem[];
}

export interface OrderItemBriefSummary {
  readonly motif?: string | null;
  readonly lettering?: string | null;
  readonly font?: string | null;
  readonly position?: string | null;
  readonly style?: string | null;
  readonly colors?: string | null;
  readonly theme?: string | null;
}

export interface OrderItemCustomizationSummary {
  readonly resolved_process?: string | null;
  readonly brief_summary?: string | OrderItemBriefSummary | null;
  readonly pricing_breakdown?: OrderItemPricingBreakdown | null;
  readonly has_confirmed_design?: boolean;
}

export interface CustomizationEntry {
  readonly label: string;
  readonly value: string;
}

export interface ParsedPricingBreakdown {
  readonly basePriceMinor: number;
  readonly customizationFeeMinor: number;
  readonly modeLabel: string;
  readonly realtimeItems: readonly { readonly label: string; readonly amountMinor: number }[];
}

export interface ParsedOrderCustomization {
  readonly hasDesignerPurchase: boolean;
  readonly hasConfirmedDesign: boolean;
  readonly directPreviewUrl: string | null;
  readonly spec: string | null;
  readonly lockedCraft: string | null;
  readonly craft: string | null;
  readonly entries: readonly CustomizationEntry[];
  readonly pricing: ParsedPricingBreakdown | null;
}

const INTERNAL_KEYS = new Set([
  "designer_purchase", "designversionid", "quoteversion", "design_version_id", "quote_version",
  "version", "id", "sha256", "objectkey", "storageidentity", "generationid", "taskid",
  "source", "priceversion", "price_version", "variantid", "variant_id", "productid", "product_id",
  "pricingbreakdown", "pricing_breakdown", "briefsummary", "brief_summary", "resolvedprocess", "resolved_process",
  "hasconfirmeddesign", "has_confirmed_design",
]);

const PREVIEW_URL_KEYS = new Set([
  "preview_url", "design_image_url", "confirmed_image_url", "image_url", "designurl", "previewurl",
]);

const LABEL_MAP: Readonly<Record<string, string>> = {
  color: "颜色",
  colour: "颜色",
  tone: "颜色",
  颜色: "颜色",
  主色: "颜色",
  色系: "颜色",
  size: "尺码",
  尺寸: "尺码",
  尺码: "尺码",
  圈号: "圈号",
  戒围: "圈号",
  material: "材质",
  材质: "材质",
  面料: "材质",
  model: "型号",
  型号: "型号",
  适配型号: "型号",
  process: "工艺",
  craft: "工艺",
  工艺: "工艺",
  制造工艺: "工艺",
  manufacturing_process: "工艺",
  text: "刻字内容",
  engraving: "刻字内容",
  lettering: "刻字内容",
  刻字: "刻字内容",
  刻字内容: "刻字内容",
  文案: "刻字内容",
  font: "字体",
  字体: "字体",
  刻字字体: "字体",
  position: "定制位置",
  placement: "定制位置",
  印花位置: "定制位置",
  刺绣位置: "定制位置",
  刻字位置: "定制位置",
  图案位置: "定制位置",
  pattern: "图案",
  motif: "图案",
  theme: "图案主题",
  style: "风格",
  图案: "图案",
  图案风格: "图案风格",
  主题: "图案主题",
  风格: "风格",
  colors: "配色",
  配色: "配色",
  personalization: "个性定制",
  designelements: "设计元素",
  constraints: "定制要求",
  title: "定制方案",
  summary: "定制说明",
  note: "定制说明",
  remark: "定制说明",
  scope: "定制范围",
  定制说明: "定制说明",
  定制内容: "定制内容",
  备注: "定制说明",
};

const PRICING_MODE_LABELS: Readonly<Record<string, string>> = {
  included: "含在基础价",
  fixed: "固定定制费",
  realtime: "按工艺/规格实时计价",
};

const BRIEF_FIELD_LABELS: readonly (readonly [keyof OrderItemBriefSummary, string])[] = [
  ["motif", "图案"],
  ["lettering", "刻字内容"],
  ["font", "字体"],
  ["position", "定制位置"],
  ["style", "风格"],
  ["colors", "配色"],
  ["theme", "图案主题"],
];

const SPEC_LABELS = new Set(["颜色", "尺码", "材质", "型号", "圈号"]);
const SAFE_URL_PATTERN = /^(?:https:\/\/[^\s]{1,2039}|\/api\/[^\s]{1,2039})$/iu;
const HAS_CJK_PATTERN = /[\u4e00-\u9fff]/u;
const ITEM_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const RAW_HASH_PATTERN = /^[a-f0-9]{64}$/iu;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function cleanDisplayText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (ITEM_UUID_PATTERN.test(trimmed) || RAW_HASH_PATTERN.test(trimmed) || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return null;
  }
  return trimmed;
}

function formatYuanMinor(minor: number): string {
  return `¥${(minor / 100).toFixed(2)}`;
}

function parsePricingBreakdown(raw: unknown): ParsedPricingBreakdown | null {
  if (!isPlainRecord(raw)) return null;
  const baseRaw = raw.base_price_minor ?? raw.basePriceMinor;
  const feeRaw = raw.customization_fee_minor ?? raw.customizationFeeMinor;
  if (typeof baseRaw !== "number" || !Number.isFinite(baseRaw) || baseRaw < 0) return null;
  if (typeof feeRaw !== "number" || !Number.isFinite(feeRaw) || feeRaw < 0) return null;
  const modeKey = typeof raw.mode === "string" ? raw.mode.trim().toLowerCase() : "included";
  const modeLabel = PRICING_MODE_LABELS[modeKey] ?? (feeRaw > 0 ? "定制附加费" : "含在基础价");
  const rawList = Array.isArray(raw.realtime_breakdown)
    ? raw.realtime_breakdown
    : Array.isArray(raw.realtimeBreakdown)
      ? raw.realtimeBreakdown
      : [];
  const realtimeItems: { readonly label: string; readonly amountMinor: number }[] = [];
  for (const entry of rawList) {
    if (!isPlainRecord(entry)) continue;
    const label = cleanDisplayText(entry.label);
    const amountMinor = entry.amount_minor ?? entry.amountMinor;
    if (label && typeof amountMinor === "number" && Number.isFinite(amountMinor) && amountMinor >= 0) {
      realtimeItems.push({ label, amountMinor });
    }
  }
  return {
    basePriceMinor: baseRaw,
    customizationFeeMinor: feeRaw,
    modeLabel,
    realtimeItems,
  };
}

function normalizeLabel(rawKey: string): string | null {
  const cleaned = rawKey.trim().replace(/^定制[·•:\-_\s]*/u, "").trim();
  if (!cleaned) return null;
  const compact = cleaned.replace(/[\s_-]+/gu, "").toLowerCase();
  if (INTERNAL_KEYS.has(compact) || PREVIEW_URL_KEYS.has(compact)) return null;
  if (Object.hasOwn(LABEL_MAP, cleaned.toLowerCase())) return LABEL_MAP[cleaned.toLowerCase()]!;
  if (Object.hasOwn(LABEL_MAP, compact)) return LABEL_MAP[compact]!;
  if (HAS_CJK_PATTERN.test(cleaned)) return cleaned;
  return null;
}

function formatScalar(value: unknown): string {
  if (typeof value === "string") return cleanDisplayText(value) ?? "";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "是" : "否";
  return "";
}

function collectEntries(
  source: Record<string, unknown>,
  entries: CustomizationEntry[],
  seen: Set<string>,
  urlHolder: { url: string | null },
  depth = 0,
): void {
  if (depth > 3) return;
  for (const [rawKey, rawValue] of Object.entries(source)) {
    if (rawValue === null || rawValue === undefined) continue;
    const compactKey = rawKey.trim().replace(/[\s_-]+/gu, "").toLowerCase();
    if (PREVIEW_URL_KEYS.has(compactKey) && typeof rawValue === "string") {
      const candidate = rawValue.trim();
      if (!urlHolder.url && SAFE_URL_PATTERN.test(candidate)) urlHolder.url = candidate;
      continue;
    }
    if (rawKey === "designer_purchase") {
      if (isPlainRecord(rawValue)) collectEntries(rawValue, entries, seen, urlHolder, depth + 1);
      continue;
    }
    if (INTERNAL_KEYS.has(compactKey)) continue;

    if (isPlainRecord(rawValue)) {
      collectEntries(rawValue, entries, seen, urlHolder, depth + 1);
      continue;
    }

    const label = normalizeLabel(rawKey);
    if (!label) continue;

    if (Array.isArray(rawValue)) {
      const parts = rawValue.map(formatScalar).filter(Boolean);
      const joined = [...new Set(parts)].join("、");
      if (joined) {
        const dedup = `${label}:${joined}`;
        if (!seen.has(dedup)) {
          seen.add(dedup);
          entries.push({ label, value: joined });
        }
      }
      continue;
    }

    const text = formatScalar(rawValue);
    if (!text) continue;
    const dedup = `${label}:${text}`;
    if (!seen.has(dedup)) {
      seen.add(dedup);
      entries.push({ label, value: text });
    }
  }
}

export function extractOrderCustomization(
  customization?: Record<string, unknown> | null,
  variantName?: string | null,
  summary?: OrderItemCustomizationSummary | null,
): ParsedOrderCustomization {
  const hasDesignerPurchase = Boolean((customization && customization.designer_purchase) || summary?.has_confirmed_design);
  const hasConfirmedDesign = summary?.has_confirmed_design === true;
  const urlHolder = { url: null as string | null };
  const rawEntries: CustomizationEntry[] = [];
  const seen = new Set<string>();

  if (summary?.brief_summary) {
    if (typeof summary.brief_summary === "string") {
      const clean = cleanDisplayText(summary.brief_summary);
      if (clean) {
        const dedup = `定制摘要:${clean}`;
        seen.add(dedup);
        rawEntries.push({ label: "定制摘要", value: clean });
      }
    } else if (isPlainRecord(summary.brief_summary)) {
      for (const [key, label] of BRIEF_FIELD_LABELS) {
        const clean = cleanDisplayText(summary.brief_summary[key]);
        if (!clean) continue;
        const dedup = `${label}:${clean}`;
        if (!seen.has(dedup)) {
          seen.add(dedup);
          rawEntries.push({ label, value: clean });
        }
      }
    }
  }

  if (customization && isPlainRecord(customization)) {
    collectEntries(customization, rawEntries, seen, urlHolder);
  }

  const lockedCraft =
    cleanDisplayText(summary?.resolved_process)
    ?? cleanDisplayText(isPlainRecord(customization) ? customization.resolved_process : null);

  let craft: string | null = null;
  const specParts: string[] = [];
  const otherEntries: CustomizationEntry[] = [];

  for (const entry of rawEntries) {
    if (entry.label === "工艺") {
      if (lockedCraft && entry.value === lockedCraft) continue;
      craft = craft ? (craft.includes(entry.value) ? craft : `${craft}、${entry.value}`) : entry.value;
    } else if (SPEC_LABELS.has(entry.label)) {
      specParts.push(`${entry.label} ${entry.value}`);
    } else {
      otherEntries.push(entry);
    }
  }

  const pricing =
    parsePricingBreakdown(summary?.pricing_breakdown)
    ?? parsePricingBreakdown(isPlainRecord(customization) ? customization.pricing_breakdown : null);

  const trimmedVariant = variantName?.trim() || "";
  const spec = specParts.length > 0 ? specParts.join(" · ") : (hasDesignerPurchase && trimmedVariant ? trimmedVariant : null);

  return {
    hasDesignerPurchase,
    hasConfirmedDesign,
    directPreviewUrl: urlHolder.url,
    spec,
    lockedCraft,
    craft,
    entries: otherEntries,
    pricing,
  };
}

export async function readPlatformDesign(itemId: string, scope: ApiRequestScope, signal: AbortSignal) {
  if (!ITEM_UUID_PATTERN.test(itemId)) throw Error("订单商品编号无效，请重新读取订单。");
  const result = await requestPrivateImage(`/api/admin/order-items/${itemId}/design-content`, scope, signal);
  return { ...result, filename: `order-design-${itemId}.${result.extension}` };
}

type PreviewState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly url: string; readonly downloadResult: Awaited<ReturnType<typeof readMerchantDesign>> | null }
  | { readonly status: "error"; readonly message: string };

function usePrivateDesignPreview(itemId: string, enabled: boolean, directUrl: string | null, role: OrderCustomizationRole) {
  const [reloadSeed, setReloadSeed] = useState(0);
  const requestKey = `${role}:${itemId}:${reloadSeed}`;
  const [fetched, setFetched] = useState<{ readonly key: string; readonly state: PreviewState } | null>(null);

  useEffect(() => {
    if (directUrl || !enabled) return;

    const stop = new AbortController();
    let active = true;
    let objectUrl: string | null = null;
    const unsubscribe = onAuthStateChange(() => stop.abort());

    const expectedDomain = role === "platform" ? "platform" : "store";
    const expectedRole = role === "platform" ? "admin" : "merchant";

    const run = async () => {
      try {
        if (managementPathDomain(window.location.pathname) !== expectedDomain) {
          setFetched({ key: requestKey, state: { status: "idle" } });
          return;
        }
        const session = await getCurrentSession();
        if (!active || stop.signal.aborted) return;
        if (!session || session.user.app_metadata.role !== expectedRole) {
          setFetched({
            key: requestKey,
            state: {
              status: "error",
              message: role === "platform" ? "请使用平台管理员账号登录后查看定制图" : "请使用店铺账号登录后查看定制图",
            },
          });
          return;
        }
        const scope: ApiRequestScope = {
          accessToken: session.access_token,
          isCurrent: () => active && !stop.signal.aborted && managementPathDomain(window.location.pathname) === expectedDomain,
        };
        const result = role === "platform"
          ? await readPlatformDesign(itemId, scope, stop.signal)
          : await readMerchantDesign(itemId, scope, stop.signal);
        if (!active || stop.signal.aborted) return;
        objectUrl = URL.createObjectURL(result.blob);
        setFetched({ key: requestKey, state: { status: "ready", url: objectUrl, downloadResult: result } });
      } catch (error) {
        if (!active || stop.signal.aborted) return;
        setFetched({
          key: requestKey,
          state: {
            status: "error",
            message: error instanceof Error ? error.message : "定制图预览加载失败",
          },
        });
      }
    };

    void run();

    return () => {
      active = false;
      stop.abort();
      unsubscribe?.();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [itemId, enabled, directUrl, requestKey, role]);

  const state: PreviewState = directUrl
    ? { status: "ready", url: directUrl, downloadResult: null }
    : !enabled
      ? { status: "idle" }
      : fetched?.key === requestKey
        ? fetched.state
        : { status: "loading" };

  return { state, retry: () => setReloadSeed(n => n + 1) };
}

export function OrderCustomizationSummary({
  item,
  eligible,
  role = "merchant",
}: {
  item: Pick<ApiOrderItem, "id" | "product_name" | "variant_name" | "customization"> & {
    readonly customization_summary?: OrderItemCustomizationSummary | null;
  };
  eligible: boolean;
  role?: OrderCustomizationRole;
}) {
  const parsed = useMemo(
    () => extractOrderCustomization(item.customization, item.variant_name, item.customization_summary),
    [item.customization, item.variant_name, item.customization_summary],
  );
  const [modalOpen, setModalOpen] = useState(false);
  const canFetchPrivateDesign =
    (parsed.hasDesignerPurchase || parsed.hasConfirmedDesign)
    && eligible
    && item.customization_summary?.has_confirmed_design !== false;
  const preview = usePrivateDesignPreview(item.id, canFetchPrivateDesign, parsed.directPreviewUrl, role);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  const hasStructuredContent = Boolean(
    parsed.spec || parsed.lockedCraft || parsed.craft || parsed.entries.length > 0 || parsed.pricing,
  );
  if (!parsed.hasDesignerPurchase && !parsed.hasConfirmedDesign && !parsed.directPreviewUrl && !hasStructuredContent) return null;

  const hasPreviewArea = parsed.hasDesignerPurchase || parsed.hasConfirmedDesign || Boolean(parsed.directPreviewUrl);

  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 text-[12px] text-slate-700">
      <div className="flex items-start gap-2.5">
        {hasPreviewArea && (
          <div className="shrink-0">
            {preview.state.status === "ready" ? (
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                aria-label={`放大预览${item.product_name}定制确认图`}
                className="group relative block h-14 w-14 overflow-hidden rounded-lg border border-slate-200 bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
              >
                <img src={preview.state.url} alt={`${item.product_name}定制确认图`} className="h-full w-full object-cover" />
                <span className="absolute inset-0 flex items-center justify-center bg-slate-900/0 text-white opacity-0 transition group-hover:bg-slate-900/45 group-hover:opacity-100">
                  <Eye size={14} aria-hidden="true" />
                </span>
              </button>
            ) : preview.state.status === "loading" ? (
              <div className="flex h-14 w-14 flex-col items-center justify-center rounded-lg border border-slate-200 bg-white text-[10px] text-slate-400">
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                <span className="mt-0.5">加载中</span>
              </div>
            ) : preview.state.status === "error" ? (
              <button
                type="button"
                onClick={preview.retry}
                aria-label="重试加载定制确认图"
                title={preview.state.message}
                className="flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-lg border border-slate-200 bg-white px-1 text-[10px] text-slate-500 hover:bg-slate-100"
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>重试预览</span>
              </button>
            ) : (
              <div className="flex h-14 w-14 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white text-[10px] text-slate-400">
                <ImageIcon size={14} aria-hidden="true" />
                <span className="mt-0.5">{role === "platform" ? "暂无预览" : "待履约"}</span>
              </div>
            )}
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-[11px] font-semibold text-slate-900">
              {parsed.hasDesignerPurchase || parsed.hasConfirmedDesign ? "买家确认定制信息" : "定制信息"}
            </p>
            {parsed.lockedCraft && (
              <span className="inline-flex items-center rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200/70">
                锁定工艺：{parsed.lockedCraft}
              </span>
            )}
          </div>
          <dl className="space-y-0.5 text-[11px] leading-4">
            {parsed.spec && (
              <div className="flex gap-1.5">
                <dt className="shrink-0 text-slate-500">规格</dt>
                <dd className="min-w-0 break-words font-medium text-slate-800">{parsed.spec}</dd>
              </div>
            )}
            {parsed.lockedCraft && (
              <div className="flex gap-1.5">
                <dt className="shrink-0 text-slate-500">锁定工艺</dt>
                <dd className="min-w-0 break-words font-semibold text-slate-900">{parsed.lockedCraft}</dd>
              </div>
            )}
            {parsed.craft && (
              <div className="flex gap-1.5">
                <dt className="shrink-0 text-slate-500">工艺</dt>
                <dd className="min-w-0 break-words font-medium text-slate-800">{parsed.craft}</dd>
              </div>
            )}
            {parsed.entries.map(entry => (
              <div key={`${entry.label}:${entry.value}`} className="flex gap-1.5">
                <dt className="shrink-0 text-slate-500">{entry.label}</dt>
                <dd className="min-w-0 break-words font-medium text-slate-800">{entry.value}</dd>
              </div>
            ))}
            {parsed.pricing && (
              <div className="flex gap-1.5 pt-0.5">
                <dt className="shrink-0 text-slate-500">价格构成</dt>
                <dd className="min-w-0 space-y-0.5 font-medium text-slate-800">
                  <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                    <span>基础价 {formatYuanMinor(parsed.pricing.basePriceMinor)}</span>
                    <span className="text-slate-400">+</span>
                    <span>定制费 {formatYuanMinor(parsed.pricing.customizationFeeMinor)}</span>
                    <span className="rounded-md bg-slate-200/70 px-1.5 py-0.25 text-[10px] font-medium text-slate-600">
                      {parsed.pricing.modeLabel}
                    </span>
                  </div>
                  {parsed.pricing.realtimeItems.length > 0 && (
                    <p className="text-[10px] text-slate-500 tabular-nums">
                      明细：{parsed.pricing.realtimeItems.map(part => `${part.label} +${formatYuanMinor(part.amountMinor)}`).join(" · ")}
                    </p>
                  )}
                </dd>
              </div>
            )}
          </dl>
          {role === "merchant" && parsed.hasDesignerPurchase && (
            <div className="pt-0.5">
              <MerchantDesignDownload itemId={item.id} productName={item.product_name} eligible={eligible} />
            </div>
          )}
          {role === "platform" && preview.state.status === "ready" && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Eye size={12} aria-hidden="true" />
                查看高清确认图
              </button>
              {preview.state.downloadResult && (
                <button
                  type="button"
                  onClick={() => {
                    if (preview.state.status === "ready" && preview.state.downloadResult) {
                      saveMerchantDesign(preview.state.downloadResult);
                    }
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download size={12} aria-hidden="true" />
                  下载确认图
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {modalOpen && preview.state.status === "ready" && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="定制生产图预览"
          onClick={() => setModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div
            onClick={event => event.stopPropagation()}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-[15px] font-semibold text-slate-900">定制生产图预览</h4>
                <p className="mt-0.5 text-[12px] text-slate-500">{item.product_name}</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="关闭预览弹窗"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              <img
                src={preview.state.url}
                alt={`${item.product_name}高清定制确认图`}
                className="max-h-[60vh] w-full object-contain"
              />
            </div>
            {(parsed.spec || parsed.lockedCraft || parsed.craft || parsed.entries.length > 0 || parsed.pricing) && (
              <dl className="mt-3 grid grid-cols-[68px_minmax(0,1fr)] gap-x-2 gap-y-1 rounded-lg bg-slate-50 p-3 text-[12px]">
                {parsed.spec && <><dt className="text-slate-500">规格</dt><dd className="text-slate-900">{parsed.spec}</dd></>}
                {parsed.lockedCraft && <><dt className="text-slate-500">锁定工艺</dt><dd className="font-semibold text-slate-900">{parsed.lockedCraft}</dd></>}
                {parsed.craft && <><dt className="text-slate-500">工艺</dt><dd className="text-slate-900">{parsed.craft}</dd></>}
                {parsed.entries.map(entry => (
                  <div key={`modal:${entry.label}:${entry.value}`} className="contents">
                    <dt className="text-slate-500">{entry.label}</dt>
                    <dd className="text-slate-900">{entry.value}</dd>
                  </div>
                ))}
                {parsed.pricing && (
                  <div className="contents">
                    <dt className="text-slate-500">价格构成</dt>
                    <dd className="text-slate-900 tabular-nums">
                      基础价 {formatYuanMinor(parsed.pricing.basePriceMinor)} + 定制费 {formatYuanMinor(parsed.pricing.customizationFeeMinor)}（{parsed.pricing.modeLabel}）
                      {parsed.pricing.realtimeItems.length > 0 && (
                        <span className="mt-0.5 block text-[11px] text-slate-500">
                          {parsed.pricing.realtimeItems.map(part => `${part.label} +${formatYuanMinor(part.amountMinor)}`).join(" · ")}
                        </span>
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-[13px] font-medium text-slate-700 hover:bg-slate-50"
              >
                关闭
              </button>
              {preview.state.downloadResult && (
                <button
                  type="button"
                  onClick={() => {
                    if (preview.state.status === "ready" && preview.state.downloadResult) {
                      saveMerchantDesign(preview.state.downloadResult);
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-[13px] font-semibold text-white hover:bg-slate-800"
                >
                  <Download size={14} aria-hidden="true" />
                  下载定制生产图
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
