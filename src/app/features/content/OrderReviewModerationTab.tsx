import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router";
import { CheckCircle2, ExternalLink, Loader2, MessageSquareText, RefreshCw, Star, XCircle } from "lucide-react";

import { apiRequest } from "../../services/httpClient";
import { ManagementSplitView } from "../management/ManagementSplitView";

export type OrderReviewQueueStatus = "pending_review" | "active" | "rejected" | "all";
export type OrderReviewModerationAction = "approve" | "reject";

export interface OrderReviewModerationItem {
  id: string;
  order_id: string;
  order_no: string;
  order_item_id: string;
  product_id: string;
  product_name: string;
  product_image: string | null;
  variant_name: string | null;
  reviewer_name: string;
  rating: number;
  body: string;
  status: "active" | "pending_review" | "rejected" | "hidden";
  moderation_note?: string | null;
  merchant_reply?: string | null;
  merchant_replied_at?: string | null;
  published_at: string;
  user_id: string;
  created_at: string;
  moderated_at: string | null;
}

interface OrderReviewModerationPage {
  items: OrderReviewModerationItem[];
  has_more: boolean;
  next_cursor: string | null;
}

const STATUS_TABS: readonly (readonly [OrderReviewQueueStatus, string])[] = [
  ["pending_review", "待审核"],
  ["active", "已发布"],
  ["rejected", "已驳回"],
  ["all", "全部评价"],
];

const STATUS_META: Record<string, { label: string; tone: string }> = {
  pending_review: { label: "待审核", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  active: { label: "已发布", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  rejected: { label: "已驳回", tone: "bg-rose-50 text-rose-700 border-rose-200" },
  hidden: { label: "已隐藏", tone: "bg-slate-100 text-slate-600 border-slate-200" },
};

const DEFAULT_APPROVE_REASON = "评价内容符合社区规范";

function formatTime(value?: string | null): string {
  if (!value) return "--";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "--";
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(parsed);
}

function dedupeReviews(current: OrderReviewModerationItem[], incoming: OrderReviewModerationItem[]): OrderReviewModerationItem[] {
  const map = new Map(current.map(item => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}

export function OrderReviewModerationTab({ canModerate }: { canModerate: boolean }) {
  const inRouter = useInRouterContext();
  const [status, setStatus] = useState<OrderReviewQueueStatus>("pending_review");
  const [items, setItems] = useState<OrderReviewModerationItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "status" | "error"; message: string } | null>(null);
  const revisionRef = useRef(0);
  const intentRef = useRef<{ signature: string; key: string } | null>(null);

  const loadQueue = useCallback(async (nextCursor: string | null = null, append = false) => {
    const rev = ++revisionRef.current;
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ status, limit: "20" });
      if (nextCursor) params.set("cursor", nextCursor);
      const page = await apiRequest<OrderReviewModerationPage>(`/api/admin/order-reviews?${params.toString()}`);
      if (rev !== revisionRef.current) return;
      setItems(current => (append ? dedupeReviews(current, page.items) : page.items));
      setCursor(page.next_cursor ?? null);
      setHasMore(Boolean(page.has_more && page.next_cursor));
      if (!append) {
        setSelectedId(current => (current && page.items.some(row => row.id === current) ? current : page.items[0]?.id ?? null));
      }
    } catch (e) {
      if (rev !== revisionRef.current) return;
      setError(e instanceof Error ? e.message : "买家评价审核队列读取失败");
      if (!append) {
        setItems([]);
        setCursor(null);
        setHasMore(false);
        setSelectedId(null);
      }
    } finally {
      if (rev === revisionRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    setNotice(null);
    setReason("");
    intentRef.current = null;
    void loadQueue(null, false);
  }, [loadQueue]);

  const selected = items.find(item => item.id === selectedId) ?? null;

  const submitModeration = async (action: OrderReviewModerationAction) => {
    if (!selected || !canModerate || busy) return;
    const normalizedReason = action === "approve"
      ? (reason.trim().length >= 4 ? reason.trim() : DEFAULT_APPROVE_REASON)
      : reason.trim();
    if (normalizedReason.length < 4) {
      setNotice({ kind: "error", message: "驳回评价请填写至少 4 个字符的审核说明" });
      return;
    }
    const signature = JSON.stringify({ id: selected.id, action, reason: normalizedReason });
    if (intentRef.current?.signature !== signature) {
      intentRef.current = { signature, key: crypto.randomUUID() };
    }
    const key = intentRef.current.key;
    const isTakedown = action === "reject" && selected.status === "active";
    setBusy(true);
    setNotice({ kind: "status", message: action === "approve" ? "正在提交通过发布决定…" : isTakedown ? "正在下架并隐藏该已发布评价…" : "正在提交驳回评价决定…" });
    try {
      await apiRequest(`/api/admin/order-reviews/${encodeURIComponent(selected.id)}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ action, reason: normalizedReason, idempotency_key: key }),
      });
      intentRef.current = null;
      setReason("");
      await loadQueue(null, false);
      setNotice({ kind: "status", message: action === "approve" ? "已通过并公开发布该评价，队列已刷新" : isTakedown ? "已下架隐藏该买家评价，队列已刷新" : "已驳回该买家评价，队列已刷新" });
    } catch (e) {
      setNotice({ kind: "error", message: e instanceof Error ? e.message : "评价审核提交失败，请重试" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" aria-busy={loading || loadingMore || busy}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div role="group" aria-label="买家评价审核状态" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {STATUS_TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={status === key}
              onClick={() => setStatus(key)}
              className={`h-8 rounded-md px-3.5 text-[13px] transition ${status === key ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:text-slate-900"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void loadQueue(null, false)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw size={13} aria-hidden="true" />
          刷新评价
        </button>
      </div>

      <ManagementSplitView
        detailKey={selected?.id ?? null}
        detailTitle="买家评价审核"
        onCloseDetail={() => setSelectedId(null)}
        notice={notice}
        list={
          <section aria-label="买家评价审核队列" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {loading ? (
              <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
                <Loader2 size={16} aria-hidden="true" className="animate-spin" />
                正在读取买家商品评价…
              </div>
            ) : error ? (
              <div role="alert" className="px-6 py-12 text-center">
                <p className="text-sm font-semibold text-rose-700">{error}</p>
                <button
                  type="button"
                  onClick={() => void loadQueue(null, false)}
                  className="mt-4 h-9 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white"
                >
                  重试读取评价
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="py-16 text-center text-slate-400">
                <MessageSquareText size={28} aria-hidden="true" className="mx-auto mb-2 text-slate-300" />
                <p className="text-sm font-semibold text-slate-600">当前筛选下没有买家评价</p>
                <p className="mt-1 text-xs text-slate-400">触发敏感复核策略的订单评价会进入此队列等待人工审核</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                      <th className="px-4 py-2.5">商品与订单</th>
                      <th className="px-3 py-2.5">买家 / 评分</th>
                      <th className="px-3 py-2.5">评价内容</th>
                      <th className="px-3 py-2.5">状态</th>
                      <th className="px-4 py-2.5 text-right">提交时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map(item => {
                      const active = item.id === selectedId;
                      const badge = STATUS_META[item.status] ?? { label: item.status, tone: "bg-slate-100 text-slate-600 border-slate-200" };
                      return (
                        <tr
                          key={item.id}
                          onClick={() => {
                            setSelectedId(item.id);
                            setReason("");
                            intentRef.current = null;
                          }}
                          className={`cursor-pointer transition ${active ? "bg-slate-900/[0.04]" : "hover:bg-slate-50"}`}
                        >
                          <td className="px-4 py-3 align-top">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedId(item.id);
                                setReason("");
                                intentRef.current = null;
                              }}
                              className="text-left font-semibold text-slate-900 hover:underline"
                            >
                              {item.product_name}
                            </button>
                            <p className="mt-0.5 text-xs text-slate-500">
                              {item.variant_name ? `${item.variant_name} · ` : ""}
                              <span className="font-mono">{item.order_no}</span>
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 align-top">
                            <p className="font-medium text-slate-800">{item.reviewer_name}</p>
                            <p className="mt-0.5 inline-flex items-center gap-0.5 text-xs font-semibold text-amber-600">
                              <Star size={12} aria-hidden="true" className="fill-amber-400 text-amber-400" />
                              {item.rating} 分
                            </p>
                          </td>
                          <td className="max-w-[260px] px-3 py-3 align-top">
                            <p className="line-clamp-2 text-xs leading-5 text-slate-700">{item.body || "（无文字评价）"}</p>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 align-top">
                            <span className={`inline-block rounded-md border px-2.5 py-0.5 text-xs font-semibold ${badge.tone}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right align-top text-xs tabular-nums text-slate-500">
                            {formatTime(item.created_at)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {hasMore && !loading && !error && (
              <div className="border-t border-slate-100 p-3 text-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadQueue(cursor, true)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {loadingMore ? "正在加载更多评价…" : "加载更多评价"}
                </button>
              </div>
            )}
          </section>
        }
        detail={
          selected ? (
            <section aria-label="买家评价审核详情" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-start gap-3">
                  {selected.product_image && (
                    <img
                      src={selected.product_image}
                      alt={selected.product_name}
                      className="h-12 w-12 flex-shrink-0 rounded-lg border border-slate-200 object-cover"
                    />
                  )}
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900">{selected.product_name}</h3>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-slate-500">
                      {selected.variant_name ? `${selected.variant_name} · ` : ""}
                      <span>订单</span>
                      {inRouter ? (
                        <Link
                          to={`/manage/platform/orders?q=${encodeURIComponent(selected.order_no)}`}
                          className="inline-flex items-center gap-1 font-mono font-semibold text-slate-700 hover:text-slate-900 hover:underline"
                        >
                          {selected.order_no}
                          <ExternalLink size={11} aria-hidden="true" />
                        </Link>
                      ) : (
                        <a
                          href={`/manage/platform/orders?q=${encodeURIComponent(selected.order_no)}`}
                          className="inline-flex items-center gap-1 font-mono font-semibold text-slate-700 hover:text-slate-900 hover:underline"
                        >
                          {selected.order_no}
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      )}
                    </p>
                  </div>
                </div>
                <span className={`flex-shrink-0 rounded-md border px-2.5 py-0.5 text-xs font-semibold ${(STATUS_META[selected.status] ?? STATUS_META.pending_review).tone}`}>
                  {(STATUS_META[selected.status] ?? { label: selected.status }).label}
                </span>
              </div>

              <div className="space-y-2 rounded-lg bg-slate-50 p-3.5 text-sm">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span>买家：<strong className="text-slate-800">{selected.reviewer_name}</strong></span>
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-600">
                    <Star size={13} aria-hidden="true" className="fill-amber-400 text-amber-400" />
                    {selected.rating} / 5 星
                  </span>
                </div>
                <p className="whitespace-pre-wrap break-words leading-6 text-slate-800">{selected.body || "（买家未填写文字评价）"}</p>
                <p className="text-xs text-slate-400">提交时间：{formatTime(selected.created_at)}</p>
              </div>

              {selected.moderation_note && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs text-slate-600">
                  <strong className="text-slate-800">历史审核说明：</strong>{selected.moderation_note}
                  {selected.moderated_at && <span className="ml-2 text-slate-400">（{formatTime(selected.moderated_at)}）</span>}
                </div>
              )}

              {selected.merchant_reply && (
                <div className="rounded-lg border border-blue-100 bg-blue-50/50 px-3.5 py-2.5 text-xs text-slate-700">
                  <strong className="text-blue-900">商家回复：</strong>{selected.merchant_reply}
                </div>
              )}

              {selected.status === "pending_review" ? (
                canModerate ? (
                  <div className="space-y-3 border-t border-slate-100 pt-4">
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                      审核说明（驳回至少 4 字；通过留空将使用默认说明）
                      <textarea
                        value={reason}
                        maxLength={500}
                        onChange={event => {
                          setReason(event.target.value);
                          intentRef.current = null;
                        }}
                        placeholder="如：评价真实无违禁词，准予发布；或：含站外引流联系方式，予以驳回"
                        className="h-24 w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void submitModeration("approve")}
                        className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                      >
                        <CheckCircle2 size={15} aria-hidden="true" />
                        通过发布
                      </button>
                      <button
                        type="button"
                        disabled={busy || reason.trim().length < 4}
                        onClick={() => void submitModeration("reject")}
                        className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                      >
                        <XCircle size={15} aria-hidden="true" />
                        驳回评价
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-600">
                    当前账号仅可查看买家评价队列，无审核操作权限。
                  </p>
                )
              ) : selected.status === "active" && canModerate ? (
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                    事后下架原因（必填，至少 4 字；下架后该评价将对公开用户隐藏）
                    <textarea
                      value={reason}
                      maxLength={500}
                      onChange={event => {
                        setReason(event.target.value);
                        intentRef.current = null;
                      }}
                      placeholder="如：经核实含刷单引流、辱骂或隐私泄露内容，予以隐藏下架"
                      className="h-20 w-full resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || reason.trim().length < 4}
                    onClick={() => void submitModeration("reject")}
                    className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                  >
                    <XCircle size={15} aria-hidden="true" />
                    下架隐藏该评价
                  </button>
                </div>
              ) : (
                <p className="rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">
                  {selected.status === "active" ? "当前账号仅可查看已发布评价，无下架权限。" : "该评价已驳回隐藏，当前无需重复操作。"}
                </p>
              )}
            </section>
          ) : null
        }
      />
    </div>
  );
}
