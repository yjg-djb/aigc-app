import { useCallback, useEffect, useRef, useState } from "react";
import { MessageSquareReply, RefreshCw, Star } from "lucide-react";
import { listStoreReviews, replyStoreReview, type StoreReviewFilter, type StoreReviewItem, type StoreReviewsPage } from "./api";

const FILTER_TABS: readonly { id: StoreReviewFilter; label: string }[] = [
  { id: "all", label: "全部评价" },
  { id: "unreplied", label: "待回复" },
  { id: "low", label: "中差评（≤3 星）" },
];

const QUICK_REPLIES = [
  "感谢您的认可与支持，我们会持续把控面料与定制品质，期待再次为您服务！",
  "非常抱歉给您带来不佳体验，本店已安排客服跟进处理，您可随时在消息页联系我们。",
] as const;

export function StoreReviewsTab() {
  const [filter, setFilter] = useState<StoreReviewFilter>("all");
  const [page, setPage] = useState<StoreReviewsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeReplyId, setActiveReplyId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const replyIntentRef = useRef<{ signature: string; key: string } | null>(null);

  const load = useCallback(async (nextFilter: StoreReviewFilter) => {
    setLoading(true);
    setError("");
    try {
      const data = await listStoreReviews({ filter: nextFilter, limit: 40 });
      setPage(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "店铺评价读取失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  const submitReply = async (item: StoreReviewItem) => {
    const trimmed = replyDraft.trim();
    if (trimmed.length < 2) {
      setError("回复内容至少需要 2 个字符");
      return;
    }
    const signature = `${item.id}:${trimmed}`;
    if (replyIntentRef.current?.signature !== signature) {
      replyIntentRef.current = { signature, key: crypto.randomUUID() };
    }
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const updated = await replyStoreReview(item.id, trimmed, replyIntentRef.current.key);
      replyIntentRef.current = null;
      setPage(cur =>
        cur
          ? {
              ...cur,
              items: filter === "unreplied"
                ? cur.items.filter(row => row.id !== item.id)
                : cur.items.map(row => (row.id === item.id ? updated : row)),
              summary: {
                ...cur.summary,
                unreplied_count: Math.max(0, cur.summary.unreplied_count - 1),
              },
            }
          : cur,
      );
      setActiveReplyId(null);
      setReplyDraft("");
      setNotice("商家回复已发布，买家将在 APP 商品评价页看到您的回复。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "评价回复发送失败");
    } finally {
      setSubmitting(false);
    }
  };

  const summary = page?.summary;

  return (
    <div className="space-y-4">
      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">店铺综合评分</p>
            <p className="mt-1.5 flex items-baseline gap-1.5">
              <strong className="text-2xl font-bold tabular-nums text-slate-900">
                {summary.total > 0 ? summary.avg_rating.toFixed(1) : "—"}
              </strong>
              <span className="text-xs text-slate-400">/ 5.0</span>
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">好评率（4–5 星）</p>
            <p className="mt-1.5 text-2xl font-bold tabular-nums text-emerald-600">{summary.positive_rate}%</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">待回复评价</p>
            <p className={`mt-1.5 text-2xl font-bold tabular-nums ${summary.unreplied_count > 0 ? "text-amber-600" : "text-slate-900"}`}>
              {summary.unreplied_count}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">累计有效评价</p>
            <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{summary.total}</p>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="评价筛选">
            {FILTER_TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`h-8 rounded-full px-3.5 text-[12px] font-semibold transition ${
                  filter === tab.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {tab.label}
                {tab.id === "unreplied" && summary && summary.unreplied_count > 0 ? ` (${summary.unreplied_count})` : ""}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void load(filter)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw size={13} aria-hidden="true" />
            刷新
          </button>
        </div>

        {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
        {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-[13px] text-emerald-700">{notice}</p>}

        {loading ? (
          <p role="status" className="py-10 text-center text-sm text-slate-500">正在读取店铺评价…</p>
        ) : !page || page.items.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">当前筛选下暂无买家评价。</p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {page.items.map(item => (
              <article key={item.id} className="py-4 first:pt-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    {item.product_image ? (
                      <img src={item.product_image} alt="" className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover" />
                    ) : (
                      <div className="h-12 w-12 shrink-0 rounded-lg bg-slate-100" />
                    )}
                    <div>
                      <p className="text-[14px] font-semibold text-slate-900">
                        {item.product_name}
                        {item.variant_name && <span className="ml-2 text-xs font-normal text-slate-500">· {item.variant_name}</span>}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-0.5 text-amber-500" aria-label={`${item.rating} 星`}>
                          {Array.from({ length: 5 }).map((_, idx) => (
                            <Star key={idx} size={12} className={idx < item.rating ? "fill-amber-400 text-amber-400" : "text-slate-200"} />
                          ))}
                        </span>
                        <span>{item.reviewer_name}</span>
                        <span>· 订单 {item.order_no}</span>
                        <span>· {new Date(item.published_at).toLocaleString("zh-CN")}</span>
                      </p>
                    </div>
                  </div>
                  {!item.merchant_reply && activeReplyId !== item.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveReplyId(item.id);
                        setReplyDraft("");
                        setError("");
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-[12px] font-semibold text-white hover:bg-slate-800"
                    >
                      <MessageSquareReply size={13} aria-hidden="true" />
                      回复评价
                    </button>
                  )}
                </div>

                <p className="mt-2.5 text-[14px] leading-6 text-slate-700">{item.body || "（买家未填写文字评价）"}</p>

                {item.merchant_reply && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-700">
                    <span className="font-semibold text-slate-900">商家回复：</span>
                    {item.merchant_reply}
                    {item.merchant_replied_at && (
                      <span className="ml-2 text-[11px] text-slate-400">
                        {new Date(item.merchant_replied_at).toLocaleString("zh-CN")}
                      </span>
                    )}
                  </div>
                )}

                {activeReplyId === item.id && (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_REPLIES.map((tpl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setReplyDraft(tpl)}
                          className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                        >
                          快捷回复 {idx + 1}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={replyDraft}
                      onChange={e => setReplyDraft(e.target.value)}
                      placeholder="请输入面向买家的公开回复（2–500 字）…"
                      className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-[13px] text-slate-900 outline-none focus:border-slate-400"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] text-amber-700">提示：回复发布后将公开展示且不可修改，请核对内容后再发布。</p>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => { setActiveReplyId(null); setReplyDraft(""); }}
                          className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={submitting || replyDraft.trim().length < 2}
                          onClick={() => void submitReply(item)}
                          className="h-8 rounded-lg bg-slate-900 px-3.5 text-[12px] font-semibold text-white disabled:opacity-50"
                        >
                          {submitting ? "正在发布…" : "发布回复"}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
