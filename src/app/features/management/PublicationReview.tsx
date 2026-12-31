import { useEffect, useState } from "react";
import { Link, useInRouterContext } from "react-router";
import { Package, RefreshCw, Search, Settings2 } from "lucide-react";

import { apiRequest } from "../../services/httpClient";
import { PublicationMedia } from "./PublicationMedia";
import { PublicationSettings } from "./PublicationSettings";

interface Item {
  cover_asset_ref?: string | null;
  video_asset_ref?: string | null;
  appeal_id?: string;
  appeal_reason?: string;
  appeal_created_at?: string | null;
  author_name?: string | null;
  updated_at?: string | null;
  publication_review_note?: string | null;
  publication_reviewed_at?: string | null;
  content_kind?: string | null;
  related_product_ids?: string[] | null;
  id: string;
  user_id: string;
  public_title: string;
  public_body: string;
  publication_status: string;
  moderation_status: string;
  publication_version: number;
  publication_policy_decision: string;
}

interface Page {
  items: Item[];
  next_cursor: string | null;
  has_more: boolean;
}

const publicationFilters = [
  ["pending_review", "待审核"],
  ["appeals", "申诉待审"],
  ["published", "已发布"],
  ["rejected", "已驳回"],
  ["withdrawn", "已撤回"],
  ["all", "全部"],
] as const;

const publicationLabels: Record<string, string> = {
  pending_review: "待审核",
  published: "已发布",
  rejected: "已驳回",
  withdrawn: "已撤回",
  draft: "草稿",
  deleted: "已撤回",
};

const publicationTones: Record<string, string> = {
  pending_review: "border-amber-200 bg-amber-50 text-amber-800",
  published: "border-emerald-200 bg-emerald-50 text-emerald-700",
  rejected: "border-rose-200 bg-rose-50 text-rose-700",
  withdrawn: "border-slate-200 bg-slate-100 text-slate-600",
  deleted: "border-slate-200 bg-slate-100 text-slate-600",
};

const contentKindLabels: Record<string, string> = {
  design: "创意作品",
  product: "商品定制",
  scene: "场景展示",
  video: "视频作品",
};

const moderationLabels: Record<string, string> = {
  active: "正常",
  hidden: "已隐藏",
  removed: "已下架",
  under_review: "复核中",
  reviewing: "复核中",
};

// An approval needs a recorded reason too; this is the default when the moderator writes none.
const APPROVE_REASON = "内容符合发布规范";

function formatDate(value?: string | null): string {
  if (!value) return "--";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "--";
  return parsed.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function PublicationReview({ canModerate, canConfigure }: { canModerate: boolean; canConfigure: boolean }) {
  const [status, setStatus] = useState("pending_review");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [showRules, setShowRules] = useState(false);
  const [revision, setRevision] = useState(0);

  return (
    <section data-console-layout="flush" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div role="group" aria-label="发布状态" className="inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {publicationFilters.map(([key, label]) => (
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

        <div className="flex flex-wrap items-center gap-2">
          <form
            className="flex items-center gap-1.5"
            onSubmit={event => {
              event.preventDefault();
              setQuery(queryInput.trim());
            }}
          >
            <div className="relative">
              <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={queryInput}
                onChange={event => {
                  const next = event.target.value;
                  setQueryInput(next);
                  if (!next.trim()) setQuery("");
                }}
                placeholder="搜索标题或正文，回车搜索"
                aria-label="搜索作品"
                className="h-8 w-52 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
              />
            </div>
          </form>
          <button
            type="button"
            aria-expanded={showRules}
            onClick={() => setShowRules(current => !current)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition ${showRules ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}
          >
            <Settings2 size={13} aria-hidden="true" />
            发布规则
          </button>
          <button
            type="button"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"
            onClick={() => setRevision(v => v + 1)}
          >
            <RefreshCw size={13} aria-hidden="true" />
            刷新队列
          </button>
        </div>
      </div>

      {showRules && <PublicationSettings canConfigure={canConfigure} />}

      <Queue key={`${status}:${query}:${revision}`} status={status} query={query} canModerate={canModerate} />
    </section>
  );
}

function Queue({ status, query, canModerate }: { status: string; query: string; canModerate: boolean }) {
  const inRouter = useInRouterContext();
  const [page, setPage] = useState<Page | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);

  const buildListUrl = (cursor?: string | null) => {
    const params = new URLSearchParams({ status, limit: "30" });
    if (query) params.set("query", query);
    if (cursor) params.set("cursor", cursor);
    return `/api/admin/content-publications?${params.toString()}`;
  };

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ status, limit: "30" });
    if (query) params.set("query", query);
    void apiRequest<Page>(`/api/admin/content-publications?${params.toString()}`)
      .then(result => {
        if (active) setPage(result);
      })
      .catch(e => {
        if (active) setError(e instanceof Error ? e.message : "发布队列读取失败");
      });
    return () => {
      active = false;
    };
  }, [status, query]);

  const act = async (item: Item, action: string) => {
    const reason = action === "approve" ? (reasons[item.id]?.trim() || APPROVE_REASON) : (reasons[item.id] ?? "").trim();
    const signature = JSON.stringify([item.id, item.appeal_id, item.publication_version, action, reason]);
    const key = intent?.signature === signature ? intent.key : crypto.randomUUID();
    setIntent({ signature, key });
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiRequest(item.appeal_id ? `/api/admin/content-publication-appeals/${item.appeal_id}` : `/api/admin/content-publications/${item.id}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ action, reason, expected_version: item.publication_version, idempotency_key: key }),
      });
      setPage(await apiRequest<Page>(buildListUrl()));
      setIntent(null);
      setReasons(current => ({ ...current, [item.id]: "" }));
      setRejecting(null);
      setNotice(action === "approve" ? "已审核通过并更新作品列表" : "已驳回该作品并通知作者");
    } catch (e) {
      setError(e instanceof Error ? e.message : "审核失败");
    } finally {
      setBusy(false);
    }
  };

  const more = async () => {
    if (!page?.next_cursor || busy) return;
    setBusy(true);
    try {
      const next = await apiRequest<Page>(buildListUrl(page.next_cursor));
      setPage({ ...next, items: [...page.items, ...next.items] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "队列读取失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{notice}</p>}
      {!page && !error ? (
        <p role="status" className="rounded-xl border border-slate-200 bg-white px-5 py-12 text-center text-sm text-slate-500">正在读取作品…</p>
      ) : page?.items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-14 text-center">
          <p className="text-sm font-semibold text-slate-700">当前队列没有作品。</p>
          <p className="mt-1 text-xs text-slate-400">用户在 APP 提交公开的作品会进入这里等待审核或申诉复核</p>
        </div>
      ) : (
        <div className="space-y-4">
          {page?.items.map(item => {
            const idoCode = item.user_id.replaceAll("-", "").slice(0, 8).toUpperCase();
            const linkedProducts = Array.isArray(item.related_product_ids) ? item.related_product_ids.filter(Boolean) : [];
            const showReviewNote = Boolean(
              item.publication_review_note
                && (item.publication_status === "rejected" || Boolean(item.appeal_id)),
            );
            const authorHref = `/manage/platform/users?q=${encodeURIComponent(idoCode)}`;
            return (
              <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">{item.public_title || "未填写标题"}</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      作者：
                      {inRouter ? (
                        <Link to={authorHref} className="font-medium text-slate-700 hover:text-slate-900 hover:underline">
                          {item.author_name ? `${item.author_name}（IDO ${idoCode}）` : `IDO 号 ${idoCode}`}
                        </Link>
                      ) : (
                        <a href={authorHref} className="font-medium text-slate-700 hover:text-slate-900 hover:underline">
                          {item.author_name ? `${item.author_name}（IDO ${idoCode}）` : `IDO 号 ${idoCode}`}
                        </a>
                      )}
                      {item.content_kind && ` · 类型：${contentKindLabels[item.content_kind] || item.content_kind}`}
                      {" · "}内容安全：{moderationLabels[item.moderation_status] || item.moderation_status}
                      {item.updated_at && ` · 更新于 ${formatDate(item.updated_at)}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.appeal_id && <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">申诉复核</span>}
                    <span className={`rounded-md border px-2.5 py-0.5 text-xs font-semibold ${publicationTones[item.publication_status] || "border-slate-200 bg-slate-100 text-slate-700"}`}>
                      {publicationLabels[item.publication_status] || item.publication_status}
                    </span>
                  </div>
                </div>

                {item.public_body && <p className="my-3 whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700">{item.public_body}</p>}
                <div className="mt-3 flex flex-wrap gap-3">
                  {item.cover_asset_ref && <PublicationMedia key={item.cover_asset_ref} reference={item.cover_asset_ref} kind="image" />}
                  {item.video_asset_ref && <PublicationMedia key={item.video_asset_ref} reference={item.video_asset_ref} kind="video" poster={item.cover_asset_ref} />}
                </div>
                {linkedProducts.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-700">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                      <Package size={12} aria-hidden="true" />
                      关联商品（{linkedProducts.length} 件）：
                    </span>
                    {linkedProducts.map(productId => (
                      <span key={productId} className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-600" title={productId}>
                        {productId.slice(0, 8)}
                      </span>
                    ))}
                  </div>
                )}
                {showReviewNote && (
                  <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
                    <strong>{item.appeal_id ? "原驳回原因：" : "驳回原因："}</strong>
                    {item.publication_review_note}
                    {item.publication_reviewed_at && <span className="ml-2 text-rose-600">（{formatDate(item.publication_reviewed_at)}）</span>}
                  </div>
                )}
                {item.appeal_reason && (
                  <div className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
                    <strong>申诉原因：</strong>{item.appeal_reason}
                    {item.appeal_created_at && <span className="ml-2 text-indigo-600">（{formatDate(item.appeal_created_at)}）</span>}
                  </div>
                )}
                <p className="mt-2 break-all font-mono text-[11px] text-slate-400" title="作品编号">ID: {item.id}</p>

                {canModerate && (item.publication_status === "pending_review" || Boolean(item.appeal_id)) && (
                  <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
                    {rejecting === item.id && (
                      <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                        驳回原因（会通知作者，至少 4 个字）
                        <input
                          autoFocus
                          value={reasons[item.id] ?? ""}
                          maxLength={500}
                          onChange={event => setReasons(current => ({ ...current, [item.id]: event.target.value }))}
                          className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
                          placeholder="如：图片含有联系方式"
                        />
                      </label>
                    )}
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void act(item, "approve")}
                        className="h-9 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                      >
                        审核通过
                      </button>
                      {rejecting === item.id ? (
                        <>
                          <button
                            type="button"
                            disabled={busy || (reasons[item.id] ?? "").trim().length < 4}
                            onClick={() => void act(item, "reject")}
                            className="h-9 rounded-lg border border-rose-300 bg-rose-50 px-4 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
                          >
                            确认驳回
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setRejecting(null)}
                            className="h-9 rounded-lg px-3 text-sm text-slate-600 hover:bg-slate-100"
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setRejecting(item.id)}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          驳回
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      {page?.has_more && (
        <div className="text-center">
          <button
            type="button"
            disabled={busy}
            onClick={() => void more()}
            className="h-9 rounded-lg border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            加载更多作品
          </button>
        </div>
      )}
    </div>
  );
}

