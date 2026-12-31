import type { ReactNode } from "react";
import { Link, useInRouterContext } from "react-router";
import { AlertTriangle, CheckCircle2, Clock3, Image as ImageIcon, Info, Loader2, PackageCheck, ShieldCheck, Sparkles, Store, XCircle, Zap } from "lucide-react";
import { CatalogImage } from "../../components/CatalogImage";
import { InfoTip } from "../../components/InfoTip";
import { formatQualificationExpiryDisplay, isLongTermExpiryDisplay, qualificationStateLabel, storeQualification } from "../management/storeQualification";
import { managementLabel } from "../management/managementLabels";
import { displayVariantKeyLabel } from "../merchant/appInputLimits";
import { ProductReviewCommerceSection } from "./ProductReviewCommerceSection";
import {
  applyQuickRejectionTag,
  describeAppDisplayMode,
  detectProductReviewWarnings,
  extractReviewProcesses,
  REJECTION_QUICK_TAGS,
  REVIEW_REASON_MAX_LENGTH,
} from "./productReviewInspection";
import type { ProductReviewQueueItem, ProductReviewQueuePage, ProductReviewStatus } from "./types";

function SafeNavLink({ to, className, children }: { to: string; className: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className}>{children}</Link> : <a href={to} className={className}>{children}</a>;
}

const STATUS_LABELS: Record<ProductReviewStatus, string> = {
  pending_review: "待审核",
  active: "已通过",
  rejected: "已驳回",
  suspended: "平台下架",
};

const TEMPLATE_STATUS_LABELS: Record<string, string> = {
  active: "已启用",
  draft: "草稿",
  archived: "已归档",
};

const POLICY_STATUS_LABELS: Record<string, string> = {
  active: "生效中",
  pending: "待审核",
  rejected: "已驳回",
  suspended: "已停用",
  revoked: "已撤销",
  expired: "已过期",
};

const ZONE_KIND_LABELS: Record<string, string> = {
  area: "表面图案区域",
  band: "环形刻字",
  plate: "平面刻字",
};

const ZONE_VIEW_LABELS: Record<string, string> = {
  front: "正面",
  back: "背面",
  left: "左侧",
  right: "右侧",
  top: "顶面",
  bottom: "底面",
  inner: "内侧",
  outer: "外侧",
};

function formatDate(value?: string | null) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function statusClass(status: ProductReviewStatus) {
  if (status === "active") return "bg-emerald-50 text-emerald-700";
  if (status === "rejected" || status === "suspended") return "bg-rose-50 text-rose-700";
  return "bg-amber-50 text-amber-700";
}

function formatDesignZoneSummary(zone: Record<string, unknown>, idx: number): {
  title: string;
  kindLabel: string;
  viewLabel: string | null;
  detail: string;
  photoUrl: string | null;
} {
  const option = typeof zone.option === "string" && zone.option.trim()
    ? zone.option.trim()
    : typeof zone.name === "string" && zone.name.trim()
      ? zone.name.trim()
      : `可编辑区域 ${idx + 1}`;
  const kindRaw = typeof zone.kind === "string" ? zone.kind.trim().toLowerCase() : "";
  const kindLabel = ZONE_KIND_LABELS[kindRaw] || "可编辑区域";
  const geometry = zone.geometry && typeof zone.geometry === "object" && !Array.isArray(zone.geometry)
    ? zone.geometry as Record<string, unknown>
    : zone;
  const viewRaw = typeof zone.view === "string" ? zone.view.trim().toLowerCase() : typeof geometry.view === "string" ? geometry.view.trim().toLowerCase() : "";
  const sideRaw = typeof zone.side === "string" ? zone.side.trim().toLowerCase() : typeof geometry.side === "string" ? geometry.side.trim().toLowerCase() : "";
  const viewParts = [
    viewRaw ? (ZONE_VIEW_LABELS[viewRaw] || viewRaw) : "",
    sideRaw ? (ZONE_VIEW_LABELS[sideRaw] || sideRaw) : "",
  ].filter(Boolean);
  const viewLabel = viewParts.length > 0 ? [...new Set(viewParts)].join(" · ") : null;

  const parts: string[] = [];
  if (typeof geometry.max_width_cm === "number" && typeof geometry.max_height_cm === "number") {
    parts.push(`尺寸上限 ${geometry.max_width_cm}×${geometry.max_height_cm} 厘米`);
  } else if (typeof geometry.width_mm === "number" && typeof geometry.height_mm === "number") {
    parts.push(`尺寸 ${geometry.width_mm}×${geometry.height_mm} 毫米`);
  }
  if (typeof geometry.max_characters === "number") {
    parts.push(`最多 ${geometry.max_characters} 字`);
  }
  if (typeof geometry.letter_height_mm === "number") {
    parts.push(`字高 ${geometry.letter_height_mm} 毫米`);
  }
  if (Array.isArray(zone.processes)) {
    const procs = zone.processes.map(p => String(p ?? "").trim()).filter(Boolean);
    if (procs.length > 0) parts.push(`工艺：${procs.join("、")}`);
  }
  const photo = zone.photo && typeof zone.photo === "object" && !Array.isArray(zone.photo)
    ? zone.photo as Record<string, unknown>
    : null;
  const photoUrl = photo && typeof photo.url === "string" && photo.url.trim() ? photo.url.trim() : null;
  return { title: option, kindLabel, viewLabel, detail: parts.join(" · ") || "已配置区域限制", photoUrl };
}

export function ProductReviewStatusTabs({ status, counts, onChange }: { status: ProductReviewStatus; counts?: ProductReviewQueuePage["counts"]; onChange: (status: ProductReviewStatus) => void }) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
      {(["pending_review", "active", "rejected", "suspended"] as const).map(value => {
        const count = counts?.[value];
        return (
          <button
            key={value}
            type="button"
            aria-pressed={status === value}
            onClick={() => onChange(value)}
            className={`h-8 rounded-lg px-3.5 text-[12px] font-semibold transition ${status === value ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {STATUS_LABELS[value]}
            {count !== undefined && (
              <span aria-hidden="true" className={`ml-1.5 tabular-nums ${status === value ? "text-slate-300" : "text-slate-400"}`}>
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ProductReviewBatchPanel({
  items,
  selectedIds,
  reason,
  busy,
  onReasonChange,
  onSelectedIdsChange,
  onReview,
}: {
  items: ProductReviewQueueItem[];
  selectedIds: Set<string>;
  reason: string;
  busy: boolean;
  onReasonChange: (value: string) => void;
  onSelectedIdsChange: (value: Set<string>) => void;
  onReview: (decision: "approve" | "reject") => void;
}) {
  const selectable = items.filter(item => item.current_review_version_id).slice(0, 50);
  const allSelected = selectable.length > 0 && selectable.every(item => selectedIds.has(item.id));
  const toggleLoaded = () => {
    if (allSelected) {
      onSelectedIdsChange(new Set());
      return;
    }
    onSelectedIdsChange(new Set(selectable.map(item => item.id)));
  };
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4" aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-bold text-slate-900">批量审核</h2>
          <p className="mt-0.5 text-xs text-slate-500">已选择 {selectedIds.size}/50 件；可跨已加载页面选择</p>
        </div>
        <button
          type="button"
          disabled={busy || selectable.length === 0}
          onClick={toggleLoaded}
          className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
        >
          {allSelected ? "取消全部" : "选择已加载"}
        </button>
      </div>
      <label className="mt-3 flex flex-col gap-1 text-xs font-semibold text-slate-700">
        统一审核说明
        <textarea
          value={reason}
          maxLength={REVIEW_REASON_MAX_LENGTH}
          onChange={event => onReasonChange(event.target.value)}
          placeholder="批量退回时必填修改说明（4 至 50 字）"
          className="h-16 w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs leading-5 outline-none focus:border-slate-400 focus:bg-white"
        />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || selectedIds.size === 0 || reason.trim().length < 4}
          onClick={() => onReview("reject")}
          className="h-9 flex-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-35"
        >
          批量驳回 {selectedIds.size || ""}
        </button>
        <button
          type="button"
          disabled={busy || selectedIds.size === 0}
          onClick={() => onReview("approve")}
          className="h-9 flex-1 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-35"
        >
          批量通过 {selectedIds.size || ""}
        </button>
      </div>
    </section>
  );
}

export function ProductReviewQueueList({
  status,
  selectedId,
  items,
  selectedIds,
  canReview = true,
  loading,
  loadingMore,
  listError,
  continuationError,
  hasMore,
  onSelect,
  onSelectedIdsChange,
  onRetry,
  onLoadMore,
}: {
  status: ProductReviewStatus;
  selectedId?: string | null;
  items: ProductReviewQueueItem[];
  selectedIds: Set<string>;
  canReview?: boolean;
  loading: boolean;
  loadingMore: boolean;
  listError: string;
  continuationError: string;
  hasMore: boolean;
  onSelect: (item: ProductReviewQueueItem) => void;
  onSelectedIdsChange: (value: Set<string>) => void;
  onRetry: () => void;
  onLoadMore: () => void;
}) {
  const toggle = (item: ProductReviewQueueItem) => {
    const next = new Set(selectedIds);
    if (next.has(item.id)) next.delete(item.id);
    else if (next.size < 50) next.add(item.id);
    onSelectedIdsChange(next);
  };
  return (
    <section aria-label="商品审核队列" aria-busy={loading || loadingMore}>
      {loading ? (
        <div role="status" className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-16 text-xs font-semibold text-slate-500">
          <Loader2 aria-hidden="true" size={17} className="animate-spin" />
          正在读取商品审核队列
        </div>
      ) : listError ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-white px-4 py-10 text-center">
          <p className="text-xs font-semibold text-rose-700">{listError}</p>
          <button type="button" onClick={onRetry} className="mt-4 h-9 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white">
            重试读取审核队列
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-14 text-center">
          <PackageCheck aria-hidden="true" size={28} className="mx-auto mb-3 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">当前没有{STATUS_LABELS[status]}商品</p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {items.map(item => (
            <article key={item.id} className={`flex w-full items-center gap-2.5 px-4 py-3 text-left transition hover:bg-slate-50 ${selectedId === item.id ? "bg-slate-100/80" : ""}`}>
              {canReview && status === "pending_review" && (
                <label className="flex h-9 w-8 flex-shrink-0 cursor-pointer items-center justify-center" aria-label={`选择${item.name}`}>
                  <input
                    type="checkbox"
                    checked={selectedIds.has(item.id)}
                    disabled={!item.current_review_version_id || (!selectedIds.has(item.id) && selectedIds.size >= 50)}
                    onChange={() => toggle(item)}
                    className="h-4 w-4 accent-slate-900 disabled:opacity-35"
                  />
                </label>
              )}
              <button
                type="button"
                onClick={() => onSelect(item)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
              >
                <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-lg bg-slate-100">
                  {item.cover_url ? (
                    <CatalogImage src={item.cover_url} alt={item.name} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center">
                      <ImageIcon aria-hidden="true" size={18} className="text-slate-300" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-[14px] font-bold text-slate-900">{item.name}</h2>
                    <span className={`flex-shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${statusClass(item.status)}`}>
                      {STATUS_LABELS[item.status]}
                    </span>
                    {item.change_request && (
                      <span className="flex-shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        上架商品修改
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xs text-slate-500">
                    {item.store_name} · {item.category}
                    {item.sku ? ` · ${item.sku}` : ""} · {formatDate(item.submitted_at || item.updated_at)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[14px] font-bold tabular-nums text-slate-900">¥{Number(item.base_price).toLocaleString("zh-CN")}</p>
                  {item.change_diff && item.change_diff.length > 0 && (
                    <p className="mt-0.5 text-[11px] font-semibold text-amber-700">{item.change_diff.length} 项变更</p>
                  )}
                </div>
              </button>
            </article>
          ))}
        </div>
      )}
      {!loading && !listError && items.length > 0 && (
        <div className="mt-4 space-y-2 text-center">
          {continuationError ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-xs font-semibold text-rose-700">
              <p>{continuationError}</p>
              <button type="button" onClick={onLoadMore} className="mt-2 h-9 rounded-lg bg-white px-4 ring-1 ring-rose-200">
                重试加载下一页
              </button>
            </div>
          ) : (
            hasMore && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={onLoadMore}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingMore ? "正在加载更多审核商品..." : "加载更多审核商品"}
              </button>
            )
          )}
          <p role="status" aria-live="polite" aria-atomic="true" className="text-xs text-slate-500">
            {loadingMore ? "正在加载下一页" : hasMore ? `已加载 ${items.length} 件，可继续加载` : `已加载全部 ${items.length} 件`}
          </p>
        </div>
      )}
    </section>
  );
}

export function ProductReviewDetail({
  item,
  reason,
  busy,
  canReview: canReviewProp = true,
  onReasonChange,
  onReview,
}: {
  item: ProductReviewQueueItem;
  reason: string;
  busy: boolean;
  canReview?: boolean;
  onReasonChange: (value: string) => void;
  onReview: (decision: "approve" | "reject") => void;
}) {
  const canReview = canReviewProp && item.status === "pending_review" && Boolean(item.current_review_version_id);
  const gallery = (item.gallery || []).filter(Boolean).slice(0, 6);
  const coverChanged = Boolean(item.change_request && item.live_cover_url && item.live_cover_url !== item.cover_url);
  const displayMode = describeAppDisplayMode(item);
  const allWarnings = detectProductReviewWarnings(item);
  const warnings = allWarnings.filter(w => w.severity !== "info");
  const infoNotices = allWarnings.filter(w => w.severity === "info");
  const processes = extractReviewProcesses(item);
  const template = item.product_template ?? null;
  const requiredMaterials = template?.manufacturing_rules?.required_materials ?? [];
  const forbiddenChanges = template?.manufacturing_rules?.forbidden_changes ?? [];
  const fixedAttributes = template?.fixed_attributes ?? [];
  const editableAttributes = template?.editable_attributes ?? [];
  const designZones = template?.design_zones ?? template?.manufacturing_rules?.design_zones ?? [];

  const qualInfo = item.store_qualification
    ? storeQualification({ qualification_expires_at: item.store_qualification.qualification_expires_at })
    : null;
  const storeExpiryText = item.store_qualification
    ? formatQualificationExpiryDisplay(item.store_qualification.qualification_expires_at)
    : null;
  const storeIsLongTerm = isLongTermExpiryDisplay(item.store_qualification?.qualification_expires_at);

  const selectedTagParts = reason
    .split(/[；;]/u)
    .map(part => part.trim())
    .filter(Boolean);

  return (
    <>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="h-48 bg-slate-100">
          {item.cover_url ? (
            <CatalogImage src={item.cover_url} size="display" alt={item.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full items-center justify-center">
              <ImageIcon aria-hidden="true" size={26} className="text-slate-300" />
            </div>
          )}
        </div>
        {coverChanged && (
          <div className="grid grid-cols-2 gap-2 border-t border-slate-100 bg-amber-50/50 p-3 text-[11px]">
            <div className="space-y-1">
              <p className="font-semibold text-slate-500">原在售主图</p>
              <div className="h-20 overflow-hidden rounded-lg border border-slate-200 bg-white">
                <CatalogImage src={item.live_cover_url!} alt={`${item.name} 原主图`} className="h-full w-full object-cover" />
              </div>
            </div>
            <div className="space-y-1">
              <p className="font-semibold text-amber-800">本次提交主图</p>
              <div className="h-20 overflow-hidden rounded-lg border border-amber-300 bg-white">
                {item.cover_url ? (
                  <CatalogImage src={item.cover_url} alt={`${item.name} 新主图`} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-slate-400">未设置</div>
                )}
              </div>
            </div>
          </div>
        )}
        {gallery.length > 0 && (
          <div className="border-t border-slate-100 px-4 py-3">
            <p className="mb-2 text-[11px] font-semibold text-slate-500">商品相册（{gallery.length} 张）</p>
            <div className="grid grid-cols-3 gap-2">
              {gallery.map((url, idx) => (
                <div key={`${url}:${idx}`} className="h-16 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                  <CatalogImage src={url} alt={`${item.name} 展示图 ${idx + 1}`} className="h-full w-full object-cover" />
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 className="text-base font-bold leading-6 text-slate-950">{item.name}</h2>
            <div className="flex items-center gap-1.5">
              <span className={`flex-shrink-0 rounded-md px-2.5 py-0.5 text-[11px] font-semibold ${statusClass(item.status)}`}>
                {STATUS_LABELS[item.status]}
              </span>
              {item.change_request && (
                <span className="flex-shrink-0 rounded-md bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                  上架商品修改
                </span>
              )}
            </div>
          </div>
          <p className="mt-2 text-xs leading-5 text-slate-600">{item.description || "店主未填写商品描述"}</p>
        </div>
      </section>

      {warnings.length > 0 && (
        <section aria-label="审核配置提醒" role="note" className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-center gap-1.5 font-bold text-amber-900">
            <AlertTriangle size={14} aria-hidden="true" className="shrink-0 text-amber-700" />
            <span>发现 {warnings.length} 项配置提醒，建议核对后再决定</span>
          </div>
          <ul className="space-y-2">
            {warnings.map(warning => (
              <li key={warning.code} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-amber-200/80 bg-white/90 px-3 py-2.5">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-semibold text-slate-900">{warning.title}</p>
                  <p className="leading-5 text-slate-600">{warning.detail}</p>
                </div>
                {canReview && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onReasonChange(warning.suggestedReason.slice(0, REVIEW_REASON_MAX_LENGTH))}
                    className="h-7 shrink-0 rounded-md border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                  >
                    带入退回原因
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {infoNotices.length > 0 && (
        <section aria-label="审核提示" role="note" className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
          {infoNotices.map(notice => (
            <p key={notice.code} className="flex items-start gap-2 leading-5">
              <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-slate-500" />
              <span>{notice.detail}</span>
            </p>
          ))}
        </section>
      )}

      {item.change_request && (
        <div role="note" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <p className="flex items-center gap-1.5 font-bold">
            <Zap size={14} aria-hidden="true" className="text-amber-600" />
            在售商品变更复审（原版本继续在售）
          </p>
          <p className="leading-5 text-amber-900">审核期间 APP 继续销售原审核通过版本；通过后立即替换为本次内容，驳回则保持原版本继续在售。</p>
          {item.change_diff && item.change_diff.length > 0 && (
            <div className="mt-2 divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white/90 px-3 py-1">
              {item.change_diff.map(diff => (
                <div key={diff.field} className="grid grid-cols-[76px_minmax(0,1fr)_minmax(0,1fr)] items-start gap-2 py-2 text-[11px]">
                  <span className="font-semibold text-slate-600">{diff.label}</span>
                  <span className="break-words text-slate-400 line-through" title={diff.before}>
                    {diff.before}
                  </span>
                  <span className="break-words font-bold text-amber-900" title={diff.after}>
                    {diff.after}
                    {diff.price_delta_pct !== undefined && (
                      <span className="ml-1 inline-block rounded bg-amber-100 px-1 py-0.5 text-[10px]">
                        {diff.price_delta_pct > 0 ? `+${diff.price_delta_pct}%` : `${diff.price_delta_pct}%`}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Physical specs & pricing */}
      <section aria-label="物理规格与报价" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-6 text-slate-600">
        <h3 className="text-sm font-bold text-slate-900">物理规格与报价</h3>
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <p className="flex items-center gap-1.5">
            <Store aria-hidden="true" size={13} className="text-slate-400" />
            <strong className="text-slate-800">来源店铺：</strong>
            <SafeNavLink
              to={`/manage/platform/stores?q=${encodeURIComponent(item.store_name)}`}
              className="font-semibold text-slate-900 underline decoration-slate-300 underline-offset-2 hover:text-slate-700 hover:decoration-slate-600"
            >
              {item.store_name}
            </SafeNavLink>
          </p>
          <p>
            <strong className="text-slate-800">商品分类：</strong>
            {item.category}
          </p>
          <p>
            <strong className="text-slate-800">销售方式：</strong>
            {item.customizable ? "支持个性定制" : "仅直接购买"}
          </p>
          <p>
            <strong className="text-slate-800">基础价格：</strong>
            <span className="font-semibold tabular-nums text-slate-900">¥{Number(item.base_price).toLocaleString("zh-CN")}</span>
          </p>
          <p>
            <strong className="text-slate-800">商品货号：</strong>
            <span className="font-mono text-slate-700">{item.sku || "--"}</span>
          </p>
          <p>
            <strong className="text-slate-800">提交时间：</strong>
            {formatDate(item.submitted_at)}
          </p>
          {(item.delivery_min_days !== undefined || item.delivery_max_days !== undefined) && (
            <p>
              <strong className="text-slate-800">预计交付：</strong>
              {item.delivery_min_days ?? "--"}–{item.delivery_max_days ?? "--"} 天
            </p>
          )}
          {item.shipping_fee !== undefined && (
            <p>
              <strong className="text-slate-800">运费：</strong>
              {Number(item.shipping_fee) <= 0 ? "免运费" : `¥${Number(item.shipping_fee).toFixed(2)}`}
              {item.shipping_method ? `（${item.shipping_method}）` : ""}
            </p>
          )}
        </div>
        {item.variants && item.variants.length > 0 && (
          <div className="border-t border-slate-100 pt-3">
            <p className="mb-2 text-xs font-bold text-slate-900">规格与报价明细（{item.variants.length} 项）</p>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 pr-2 font-semibold">规格</th>
                    <th className="py-1.5 pr-2 font-semibold">货号</th>
                    <th className="py-1.5 pr-2 text-right font-semibold">售价</th>
                    <th className="py-1.5 pr-2 text-right font-semibold">库存</th>
                    <th className="py-1.5 text-right font-semibold">状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {item.variants.map((v, idx) => {
                    const attrText = v.attributes
                      ? Object.entries(v.attributes)
                          .map(([k, val]) => `${displayVariantKeyLabel(k)}：${val}`)
                          .join(" / ")
                      : "";
                    return (
                      <tr key={v.id || `${v.name}:${idx}`}>
                        <td className="py-2 pr-2">
                          <div className="flex items-center gap-2">
                            {v.image_url && (
                              <div className="h-9 w-9 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-50">
                                <CatalogImage src={v.image_url} alt={v.name || "规格图"} className="h-full w-full object-cover" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-800">{v.name || "默认规格"}</p>
                              {attrText && <p className="text-[10px] text-slate-500">{attrText}</p>}
                            </div>
                          </div>
                        </td>
                        <td className="py-2 pr-2 font-mono text-slate-500">{v.sku || "--"}</td>
                        <td className="py-2 pr-2 text-right font-semibold tabular-nums text-slate-900">¥{Number(v.price).toLocaleString("zh-CN")}</td>
                        <td className="py-2 pr-2 text-right tabular-nums text-slate-600">{v.stock !== undefined ? v.stock : "--"}</td>
                        <td className="py-2 text-right">
                          {v.sale_paused ? (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">已停售</span>
                          ) : (
                            <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">在售</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* APP Display Mode */}
      <section aria-label="APP 展示方式" className="rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">APP 展示方式</h3>
          <span
            className={`rounded-md px-2.5 py-0.5 text-[11px] font-semibold ${
              displayMode.configured
                ? displayMode.mode === "none"
                  ? "bg-slate-100 text-slate-700"
                  : "bg-slate-900 text-white"
                : "border border-amber-200 bg-amber-50 text-amber-800"
            }`}
          >
            {displayMode.label}
          </span>
        </div>
        <p className="mt-2 text-xs text-slate-600">{displayMode.detail}</p>
      </section>

      {/* Customization crafts & editable scope */}
      {(item.customizable || template || processes.length > 0) && (
        <section aria-label="定制工艺与可编辑范围" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Sparkles size={14} aria-hidden="true" className="text-slate-500" />
              定制工艺与可编辑范围
            </h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {item.manufacturing_binding && (
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                    item.manufacturing_binding.status === "ready"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-rose-50 text-rose-700"
                  }`}
                >
                  {item.manufacturing_binding.status === "ready" ? "AI 绑定正常" : "AI 绑定受阻"}
                </span>
              )}
              <span className={`rounded-md px-2.5 py-0.5 text-[11px] font-semibold ${template?.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                {template ? `模板：${TEMPLATE_STATUS_LABELS[template.status] || template.status}` : "未配置定制模板"}
              </span>
            </div>
          </div>

          {item.manufacturing_binding && item.manufacturing_binding.status === "blocked" && item.manufacturing_binding.issues.length > 0 && (
            <div role="note" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-900">
              <p className="font-semibold">AI 制造约束绑定存在阻断项：</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {item.manufacturing_binding.issues.map(issue => (
                  <li key={issue.code}>{issue.message}</li>
                ))}
              </ul>
            </div>
          )}

          {item.manufacturing_profile !== undefined && (
            <p className="text-[11px] text-slate-500">
              <strong className="text-slate-700">店铺制造档案：</strong>
              {item.manufacturing_profile
                ? `${item.manufacturing_profile.status === "active" ? "已启用" : "草稿"}${item.manufacturing_profile.process.length ? ` · 工艺：${item.manufacturing_profile.process.join("、")}` : ""}`
                : "未配置（将回退至品类默认能力）"}
            </p>
          )}

          <div>
            <p className="font-semibold text-slate-800">支持工艺</p>
            {processes.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {processes.map((proc, idx) => (
                  <span key={`${proc}:${idx}`} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-800">
                    {proc}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-slate-400">暂未配置具体工艺</p>
            )}
          </div>

          {requiredMaterials.length > 0 && (
            <p>
              <strong className="text-slate-800">固定材料：</strong>
              {requiredMaterials.join("、")}
            </p>
          )}

          {editableAttributes.length > 0 && (
            <div>
              <p className="font-semibold text-slate-800">可定制范围</p>
              <ul className="mt-1.5 space-y-1">
                {editableAttributes.map((attr, idx) => (
                  <li key={`${attr.label}:${idx}`} className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-slate-700">
                    <strong className="text-slate-900">{attr.label}：</strong>
                    {attr.options.length > 0 ? attr.options.join(" / ") : "不限选项"}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(fixedAttributes.length > 0 || forbiddenChanges.length > 0) && (
            <div>
              <p className="font-semibold text-slate-800">不可更改项</p>
              <p className="mt-1 text-slate-600">
                {[...fixedAttributes.map(attr => `${attr.label}：${attr.value}`), ...forbiddenChanges].join("；")}
              </p>
            </div>
          )}

          {(item.customizable || designZones.length > 0) && (
            <div>
              <div className="flex items-center gap-1.5">
                <p className="font-semibold text-slate-800">安全区与尺寸限制</p>
                <InfoTip
                  label="安全区说明"
                  text="已配置安全区时，AI 会在商家框定的实际区域与尺寸范围内精准合成；未配置时 AI 走整图生成。"
                />
              </div>
              {designZones.length > 0 ? (
                <ul className="mt-1.5 space-y-1.5">
                  {designZones.map((zone, idx) => {
                    const summary = formatDesignZoneSummary(zone, idx);
                    return (
                      <li key={`${summary.title}:${idx}`} className="flex items-center gap-2.5 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2">
                        {summary.photoUrl && (
                          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-white">
                            <CatalogImage src={summary.photoUrl} alt={`${summary.title} 区域底图`} className="h-full w-full object-cover" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-800">{summary.title}</span>
                            <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                              {summary.kindLabel}
                            </span>
                            {summary.viewLabel && (
                              <span className="rounded-md bg-white px-1.5 py-0.5 text-[10px] text-slate-600 ring-1 ring-slate-200">
                                {summary.viewLabel}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-500">{summary.detail}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-1.5 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600">
                  未设置安全区 · AI 走整图生成
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <ProductReviewCommerceSection value={item.commerce_review} versionId={item.current_review_version_id} />

      {/* Brand / IP authorization & store qualification */}
      <section aria-label="品牌授权与店铺资质" className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 text-xs leading-6 text-slate-600">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <ShieldCheck size={14} aria-hidden="true" className="text-slate-500" />
            品牌授权与店铺资质
          </h3>
          {(item.brand_id || item.ip_license_id) && (
            <SafeNavLink
              to="/manage/platform/rights"
              className="text-[11px] font-semibold text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-slate-900"
            >
              管理品牌与 IP 授权 →
            </SafeNavLink>
          )}
        </div>
        <div className="space-y-1.5">
          <p>
            <strong className="text-slate-800">店铺资质：</strong>
            {item.store_qualification ? (
              <>
                {item.store_qualification.qualification_type ? managementLabel(item.store_qualification.qualification_type) : "未登记类型"}
                {" · "}
                <span className={qualInfo?.state === "expired" || qualInfo?.state === "missing" ? "font-semibold text-rose-700" : "font-semibold text-slate-900"}>
                  {storeIsLongTerm ? "长期有效" : `有效期至 ${storeExpiryText}`}
                </span>
                {qualInfo && !storeIsLongTerm && (
                  <span className="ml-1.5 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                    {qualificationStateLabel[qualInfo.state]}
                  </span>
                )}
              </>
            ) : (
              "以店铺档案核验状态为准"
            )}
          </p>
          <p>
            <strong className="text-slate-800">品牌绑定：</strong>
            {item.brand_id ? (
              <>
                <SafeNavLink
                  to="/manage/platform/rights"
                  className="font-semibold text-slate-900 underline decoration-slate-300 underline-offset-2 hover:text-slate-700"
                >
                  {item.brand_info?.name || "已绑定品牌"}
                </SafeNavLink>
                {item.brand_info?.status && (
                  <span className="ml-1.5 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    {POLICY_STATUS_LABELS[item.brand_info.status] || item.brand_info.status}
                  </span>
                )}
                {item.brand_info?.owner_entity_name && <span className="ml-1.5 text-slate-500">（{item.brand_info.owner_entity_name}）</span>}
              </>
            ) : (
              "未绑定品牌（店铺自有商品）"
            )}
          </p>
          <p>
            <strong className="text-slate-800">IP 授权：</strong>
            {item.ip_license_id ? (
              <>
                <SafeNavLink
                  to="/manage/platform/rights"
                  className="font-semibold text-slate-900 underline decoration-slate-300 underline-offset-2 hover:text-slate-700"
                >
                  {item.ip_license_info?.ip_name || "已绑定 IP 授权"}
                </SafeNavLink>
                {item.ip_license_info?.status && (
                  <span className="ml-1.5 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    {POLICY_STATUS_LABELS[item.ip_license_info.status] || item.ip_license_info.status}
                  </span>
                )}
                {item.ip_license_info?.license_reference && <span className="ml-1.5 text-slate-500">证明 {item.ip_license_info.license_reference}</span>}
                {item.ip_license_info?.expires_at && (
                  <span className="ml-1.5 text-slate-500">· {formatQualificationExpiryDisplay(item.ip_license_info.expires_at)}</span>
                )}
              </>
            ) : (
              "未绑定 IP 授权"
            )}
          </p>
        </div>
      </section>

      {item.status === "pending_review" && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900">审核决定</h3>
          {!canReviewProp ? (
            <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">当前账号仅可查看商品审核队列，无审核操作权限。</p>
          ) : (
            <>
              {!canReview && (
                <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  缺少当前审核版本，请刷新队列后再操作。
                </p>
              )}
              <div className="mt-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-500">常用退回原因（点选自动填入）</p>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="快捷退回原因">
                  {REJECTION_QUICK_TAGS.map(tag => {
                    const active = selectedTagParts.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        disabled={busy || !canReview}
                        aria-pressed={active}
                        onClick={() => onReasonChange(applyQuickRejectionTag(reason, tag))}
                        className={`h-7 rounded-md px-2.5 text-[11px] font-medium transition disabled:opacity-40 ${
                          active ? "bg-slate-900 text-white" : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="mt-3 flex flex-col gap-1 text-xs font-semibold text-slate-700">
                <span className="flex items-center justify-between">
                  <span>退回说明 / 补充备注</span>
                  <span className="text-[11px] font-normal tabular-nums text-slate-400">
                    {reason.length}/{REVIEW_REASON_MAX_LENGTH}
                  </span>
                </span>
                <textarea
                  value={reason}
                  maxLength={REVIEW_REASON_MAX_LENGTH}
                  onChange={event => onReasonChange(event.target.value.slice(0, REVIEW_REASON_MAX_LENGTH))}
                  placeholder="退回修改时必填（4 至 50 字），可点上方快捷标签或补充说明"
                  className="h-20 w-full resize-y rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs leading-5 outline-none focus:border-slate-400 focus:bg-white"
                />
              </label>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy || !canReview || reason.trim().length < 4}
                  onClick={() => onReview("reject")}
                  className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-35"
                >
                  <XCircle aria-hidden="true" size={14} />
                  退回修改
                </button>
                <button
                  type="button"
                  disabled={busy || !canReview}
                  onClick={() => onReview("approve")}
                  className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  <CheckCircle2 aria-hidden="true" size={14} />
                  审核并上架
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {item.status !== "pending_review" && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <Clock3 aria-hidden="true" size={15} className="text-slate-400" />
            <span>审核完成时间：{formatDate(item.reviewed_at)}</span>
          </div>
          {item.review_reason && <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 leading-5">审核说明：{item.review_reason}</p>}
        </section>
      )}
    </>
  );
}
