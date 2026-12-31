import { AlertTriangle, Clock3, FileWarning, Loader2, MessageSquare, RefreshCw, ShieldAlert } from "lucide-react";

import { InfoTip } from "../../components/InfoTip";
import { PublicationMedia } from "../management/PublicationMedia";
import type { ContentCaseItem, ContentCaseQueue, ContentCaseResourceFilter, ContentModerationAction, ContentModerationEvent } from "./types";

const QUEUE_LABELS: Record<ContentCaseQueue, string> = { reported: "待处理", reviewing: "复核中", appealed: "申诉中", hidden: "已隐藏", resolved: "已结案", all: "全部" };
const TYPE_LABELS: Record<ContentCaseResourceFilter, string> = { all: "全部内容", creation: "作品", comment: "评论" };
const ACTION_LABELS: Record<ContentModerationAction, string> = { start_review: "开始复核", hide: "隐藏内容", dismiss: "驳回举报", restore: "恢复内容", appeal_reject: "驳回申诉" };
const EVENT_ACTION_LABELS: Record<string, string> = {
  report_submit: "用户提交举报",
  appeal_submit: "作者提交申诉",
  start_review: "开始复核",
  hide: "隐藏内容",
  dismiss: "驳回举报",
  restore: "恢复内容",
  appeal_reject: "驳回申诉",
};
const ACTOR_ROLE_LABELS: Record<string, string> = {
  consumer: "用户",
  platform: "平台审核",
  system: "系统",
  merchant: "商家",
};
const CATEGORY_LABELS: Record<string, string> = {
  illegal: "违法违规",
  nudity: "色情低俗",
  harassment: "骚扰辱骂",
  hate: "仇恨歧视",
  violence: "暴力血腥",
  fraud: "虚假欺诈",
  abuse: "辱骂攻击",
  infringement: "侵权投诉",
  spam: "垃圾广告",
  privacy: "隐私泄露",
  misleading: "虚假误导",
  other: "其他原因",
};
const CASE_STATUS_LABELS: Record<string, string> = { pending: "待处理", under_review: "复核中", resolved: "已结案", dismissed: "已驳回举报" };
const MOD_STATUS_LABELS: Record<string, string> = { active: "正常展示", reviewing: "复核中", hidden: "已隐藏" };

function formatDate(value?: string | null): string {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(value));
}

function mergeActions(item: ContentCaseItem): ContentModerationAction[] {
  if (item.pending_appeal_id && item.moderation_status === "hidden") return ["restore", "appeal_reject"];
  if (item.moderation_status === "hidden") return ["restore"];
  if (item.status === "pending") return ["start_review", "hide", "dismiss"];
  if (item.status === "under_review") return ["hide", "dismiss"];
  return [];
}

function caseBadge(item: ContentCaseItem): { label: string; tone: string } {
  if (item.pending_appeal_id) return { label: "待审申诉", tone: "bg-indigo-50 text-indigo-700 border-indigo-200" };
  if (item.moderation_status === "hidden") return { label: "已隐藏", tone: "bg-rose-50 text-rose-700 border-rose-200" };
  if (item.status === "resolved" || item.status === "dismissed") return { label: "已结案", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" };
  if (item.status === "under_review") return { label: "复核中", tone: "bg-blue-50 text-blue-700 border-blue-200" };
  return { label: "待处理", tone: "bg-amber-50 text-amber-800 border-amber-200" };
}

export function ContentSafetyFilters({
  queue,
  resourceType,
  onQueueChange,
  onTypeChange,
  onRefresh,
}: {
  queue: ContentCaseQueue;
  resourceType: ContentCaseResourceFilter;
  onQueueChange: (value: ContentCaseQueue) => void;
  onTypeChange: (value: ContentCaseResourceFilter) => void;
  onRefresh?: () => void;
}) {
  const seg = (active: boolean) =>
    `h-8 rounded-md px-3 text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 ${
      active ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"
    }`;
  return (
    <section aria-label="内容安全筛选" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="案件状态" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {(["reported", "reviewing", "appealed", "hidden", "resolved", "all"] as const).map(value => (
            <button type="button" key={value} aria-pressed={queue === value} onClick={() => onQueueChange(value)} className={seg(queue === value)}>
              {QUEUE_LABELS[value]}
            </button>
          ))}
        </div>
        <div role="group" aria-label="内容类型" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {(["all", "creation", "comment"] as const).map(value => (
            <button type="button" key={value} aria-pressed={resourceType === value} onClick={() => onTypeChange(value)} className={seg(resourceType === value)}>
              {TYPE_LABELS[value]}
            </button>
          ))}
        </div>
      </div>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw size={13} aria-hidden="true" />
          刷新队列
        </button>
      )}
    </section>
  );
}

export function ContentSafetyCaseList({
  queue,
  items,
  selectedId,
  loading,
  loadingMore,
  error,
  continuationError,
  hasMore,
  onSelect,
  onRetry,
  onLoadMore,
}: {
  queue: ContentCaseQueue;
  items: ContentCaseItem[];
  selectedId?: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: string;
  continuationError: string;
  hasMore: boolean;
  onSelect: (item: ContentCaseItem) => void;
  onRetry: () => void;
  onLoadMore: () => void;
}) {
  return (
    <section aria-label="内容安全案件队列" aria-busy={loading || loadingMore} className="space-y-3">
      {loading ? (
        <div role="status" className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-16 text-sm font-medium text-slate-400">
          <Loader2 aria-hidden="true" size={16} className="animate-spin" />
          正在读取内容安全案件
        </div>
      ) : error ? (
        <div role="alert" className="rounded-xl border border-rose-200 bg-white px-5 py-10 text-center">
          <p className="text-sm font-semibold text-rose-700">{error}</p>
          <button type="button" onClick={onRetry} className="mt-4 h-9 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white">
            重试读取案件队列
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-16 text-center">
          <ShieldAlert aria-hidden="true" size={28} className="mx-auto mb-3 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">当前没有{QUEUE_LABELS[queue]}案件</p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {items.map(item => {
            const badge = caseBadge(item);
            const active = selectedId === item.id;
            return (
              <button
                type="button"
                key={item.id}
                onClick={() => onSelect(item)}
                className={`block w-full px-4 py-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-500 ${
                  active ? "bg-slate-900/[0.04]" : "hover:bg-slate-50"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                      {item.resource_type === "creation" ? <FileWarning aria-hidden="true" size={13} /> : <MessageSquare aria-hidden="true" size={13} />}
                      {TYPE_LABELS[item.resource_type]} · {CATEGORY_LABELS[item.category] || item.category}
                    </p>
                    <h3 className="mt-1 line-clamp-2 text-sm font-bold leading-5 text-slate-900">{item.content_title || "未命名内容"}</h3>
                  </div>
                  <span className={`flex-shrink-0 rounded-md border px-2.5 py-0.5 text-xs font-semibold ${badge.tone}`}>{badge.label}</span>
                </div>
                <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-slate-600">{item.details || "举报人未补充说明"}</p>
                <p className="mt-1.5 text-xs text-slate-400">
                  案件 <span className="font-mono">{item.id.slice(0, 8)}</span> · {formatDate(item.created_at)}
                </p>
              </button>
            );
          })}
        </div>
      )}
      {!loading && !error && items.length > 0 && (
        <div className="space-y-2 text-center">
          {continuationError ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
              <p>{continuationError}</p>
              <button type="button" onClick={onLoadMore} className="mt-2 h-9 rounded-lg border border-rose-200 bg-white px-4 text-xs font-semibold text-rose-700">
                重试加载下一页案件
              </button>
            </div>
          ) : hasMore && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="h-9 w-full rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {loadingMore ? "正在加载更多案件..." : "加载更多案件"}
            </button>
          )}
          <p role="status" aria-live="polite" aria-atomic="true" className="text-xs text-slate-500">
            {loadingMore ? "正在加载下一页案件" : hasMore ? `已加载 ${items.length} 个案件，可继续加载` : `已加载全部 ${items.length} 个案件`}
          </p>
        </div>
      )}
    </section>
  );
}

export function ContentSafetyCaseDetail({
  item,
  events,
  eventsLoading,
  eventsLoadingMore,
  eventError,
  eventContinuationError,
  eventsHasMore,
  reason,
  busy,
  canModerate,
  onReasonChange,
  onAction,
  onRetryEvents,
  onLoadMoreEvents,
}: {
  item: ContentCaseItem;
  events: ContentModerationEvent[];
  eventsLoading: boolean;
  eventsLoadingMore: boolean;
  eventError: string;
  eventContinuationError: string;
  eventsHasMore: boolean;
  reason: string;
  busy: boolean;
  canModerate: boolean;
  onReasonChange: (value: string) => void;
  onAction: (action: ContentModerationAction) => void;
  onRetryEvents: () => void;
  onLoadMoreEvents: () => void;
}) {
  const actions = mergeActions(item);
  const badge = caseBadge(item);
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {TYPE_LABELS[item.resource_type]} · {CATEGORY_LABELS[item.category] || item.category}
            </p>
            <h2 className="mt-1 text-base font-bold leading-6 text-slate-900">{item.content_title || "未命名内容"}</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className={`rounded-md border px-2.5 py-0.5 text-xs font-semibold ${badge.tone}`}>{badge.label}</span>
            <AlertTriangle aria-hidden="true" size={18} className="flex-shrink-0 text-amber-500" />
          </div>
        </div>
        <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3.5 text-sm leading-6 text-slate-700">{item.content_body || "内容正文为空"}</p>
        {item.resource_type === "creation" && (item.cover_asset_ref || item.video_asset_ref) && (
          <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p className="text-xs font-semibold text-slate-700">被举报作品媒体预览</p>
            {item.cover_asset_ref && <PublicationMedia key={`cover:${item.id}:${item.cover_asset_ref}`} reference={item.cover_asset_ref} kind="image" />}
            {item.video_asset_ref && <PublicationMedia key={`video:${item.id}:${item.video_asset_ref}`} reference={item.video_asset_ref} kind="video" poster={item.cover_asset_ref} />}
          </div>
        )}
        <div className="mt-3 space-y-1.5 text-xs leading-5 text-slate-600">
          <p><strong className="text-slate-800">举报说明：</strong>{item.details || "未补充"}</p>
          <p>
            <strong className="text-slate-800">当前状态：</strong>
            {CASE_STATUS_LABELS[item.status] || item.status} / {MOD_STATUS_LABELS[item.moderation_status] || item.moderation_status}
          </p>
          <p><strong className="text-slate-800">案件编号：</strong><span className="break-all font-mono text-slate-500">{item.id}</span></p>
          <p><strong className="text-slate-800">内容编号：</strong><span className="break-all font-mono text-slate-500">{item.resource_id}</span></p>
        </div>
        {item.pending_appeal_id && (
          <div className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs leading-5 text-indigo-900">
            <strong>待处理申诉：</strong>{item.pending_appeal_reason || "未填写"}
            <p className="mt-1 text-indigo-700">提交于 {formatDate(item.pending_appeal_created_at)}</p>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5" aria-busy={busy}>
        <h3 className="text-sm font-bold text-slate-900">治理决定</h3>
        {!canModerate ? (
          <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">当前角色仅可查看内容安全证据。</p>
        ) : actions.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">当前案件已处理完成，可在下方查看处理记录。</p>
        ) : (
          <>
            <label className="mt-3 flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
              治理原因
              <textarea
                value={reason}
                onChange={event => onReasonChange(event.target.value)}
                placeholder="请填写至少 4 个字符的事实依据"
                aria-describedby="content-safety-reason-hint"
                className="h-24 w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm leading-5 text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
              />
            </label>
            <p id="content-safety-reason-hint" className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-500">
              <span>请简明填写处理依据，记录将永久存档备查。</span>
              <InfoTip label="处理留档说明" text="处理原因会随案件决定存档留痕；如遇网络波动，直接重试不会导致重复处理。" />
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              {actions.map(action => (
                <button
                  type="button"
                  key={action}
                  disabled={busy || reason.trim().length < 4}
                  onClick={() => onAction(action)}
                  className={`h-10 rounded-lg px-3 text-sm font-semibold transition disabled:opacity-40 ${
                    action === "hide" || action === "appeal_reject"
                      ? "border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                      : "bg-slate-900 text-white hover:bg-slate-800"
                  }`}
                >
                  {ACTION_LABELS[action]}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      <section aria-label="内容治理事件" aria-busy={eventsLoading || eventsLoadingMore} className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Clock3 aria-hidden="true" size={15} />
          处理记录
        </h3>
        {eventsLoading ? (
          <div role="status" className="flex items-center justify-center gap-2 py-10 text-xs font-medium text-slate-400">
            <Loader2 aria-hidden="true" size={15} className="animate-spin" />
            正在读取处理记录
          </div>
        ) : eventError ? (
          <div role="alert" className="py-6 text-center text-xs font-semibold text-rose-700">
            <p>{eventError}</p>
            <button type="button" onClick={onRetryEvents} className="mt-3 h-9 rounded-lg bg-slate-900 px-4 text-white">
              重试读取事件
            </button>
          </div>
        ) : events.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-400">暂无处理记录</p>
        ) : (
          <ol className="mt-3 space-y-2.5">
            {events.map(event => {
              const fromLabel = event.from_status ? (MOD_STATUS_LABELS[event.from_status] || event.from_status) : "--";
              const toLabel = MOD_STATUS_LABELS[event.to_status] || event.to_status;
              const roleLabel = ACTOR_ROLE_LABELS[event.actor_role] || event.actor_role;
              const reasonText = event.reason ? (CATEGORY_LABELS[event.reason] || event.reason) : null;
              return (
                <li key={event.id} className="rounded-lg border border-slate-100 bg-slate-50/80 p-3 text-xs leading-5 text-slate-600">
                  <div className="flex justify-between gap-2">
                    <strong className="text-slate-900" title={event.action}>{EVENT_ACTION_LABELS[event.action] || event.action}</strong>
                    <time className="text-slate-400">{formatDate(event.created_at)}</time>
                  </div>
                  <p className="mt-0.5">{fromLabel} → {toLabel} · {roleLabel}</p>
                  {reasonText && <p className="mt-1 text-slate-700">{reasonText}</p>}
                </li>
              );
            })}
          </ol>
        )}
        {!eventsLoading && !eventError && events.length > 0 && (
          <div className="mt-3 space-y-2">
            {eventContinuationError ? (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-center text-xs font-semibold text-rose-700">
                <p>{eventContinuationError}</p>
                <button type="button" onClick={onLoadMoreEvents} className="mt-2 h-8 rounded-lg border border-rose-200 bg-white px-4">
                  重试加载下一页事件
                </button>
              </div>
            ) : eventsHasMore && (
              <button
                type="button"
                disabled={eventsLoadingMore}
                onClick={onLoadMoreEvents}
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                {eventsLoadingMore ? "正在加载更多事件..." : "加载更多事件"}
              </button>
            )}
            <p role="status" aria-live="polite" aria-atomic="true" className="text-center text-xs text-slate-500">
              {eventsLoadingMore ? "正在加载下一页事件" : eventsHasMore ? `已加载 ${events.length} 条事件，可继续加载` : `已加载全部 ${events.length} 条事件`}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

