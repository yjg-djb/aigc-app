import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useInRouterContext, useLocation } from "react-router";
import { Image as ImageIcon, Loader2, MapPin, MessageCircle, MessageSquare, Package, RefreshCw, Send, ShieldCheck, X, Zap } from "lucide-react";
import type { AfterSaleEvidence, AfterSaleMessage } from "../../../../clients/after-sales/contract";
import { AfterSalesOperationForm } from "./AfterSalesOperationForm";
import { reauthenticate, requestMfa } from "../../services/identity";
import type { ApiRequestScope } from "../../services/httpClient";
import { operationLabels } from "./operationsLabels";
import { operationActions, type OperationRole } from "./operationsContract";
import {
  listAfterSaleCollabEvidence,
  listAfterSaleCollabMessagePage,
  loadAfterSaleEvidenceImage,
  loadAfterSalePrivateImage,
  postAfterSaleCollabMessage,
  type AfterSaleCollabAudience,
} from "./operationsCollabClient";
import type { useAfterSalesOperations } from "./useAfterSalesOperations";
import type { AfterSaleRequest, AfterSaleStatus, AfterSaleType } from "./types";

function SafeNavLink({ to, className, children }: { to: string; className: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  return inRouter ? <Link to={to} className={className}>{children}</Link> : <a href={to} className={className}>{children}</a>;
}

const statusLabels: Record<AfterSaleStatus, string> = {
  pending_merchant: "待商家处理",
  awaiting_consumer: "待补充证据",
  merchant_rejected: "商家已拒绝",
  pending_platform: "待平台审核",
  awaiting_consumer_return: "待买家退货",
  return_in_transit: "退货运输中",
  inspecting_return: "待验货",
  approved_pending_refund: "待提交退款",
  replacement_pending: "待换货发出",
  replacement_shipped: "换货已发出",
  refund_processing: "退款处理中",
  refund_failed: "退款失败",
  refund_confirmed: "退款已确认",
  resolved: "已解决",
  rejected: "已拒绝",
  withdrawn: "已撤回",
};

const statusTone: Partial<Record<AfterSaleStatus, string>> = {
  pending_merchant: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
  pending_platform: "bg-violet-50 text-violet-800 ring-1 ring-violet-200",
  approved_pending_refund: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200",
  refund_processing: "bg-blue-50 text-blue-800 ring-1 ring-blue-200",
  refund_confirmed: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  refund_failed: "bg-rose-50 text-rose-800 ring-1 ring-rose-200",
  rejected: "bg-slate-100 text-slate-600",
};

const typeLabels: Record<AfterSaleType, string> = {
  cancel_refund: "取消退款",
  refund_only: "仅退款",
  return_refund: "退货退款",
  exchange: "换货",
  reship: "补发",
};

const reasonLabels: Record<string, string> = {
  no_longer_needed: "不想要了",
  size_mismatch: "尺码不合适",
  quality_issue: "质量问题",
  not_as_described: "与描述不符",
  wrong_item: "商家发错货",
  not_received: "未收到货",
  other: "其他原因",
};

type StatusBucket = "all" | "pending" | "pending_action" | "returns" | "refunding" | "closed";
interface BucketDefinition {
  readonly id: StatusBucket;
  readonly label: string;
  readonly matches: (s: AfterSaleStatus) => boolean;
}

const PLATFORM_STATUS_BUCKETS: readonly BucketDefinition[] = [
  { id: "all", label: "全部状态", matches: () => true },
  { id: "pending", label: "待平台介入", matches: s => ["pending_platform", "approved_pending_refund", "refund_failed"].includes(s) },
  { id: "pending_action", label: "待处理", matches: s => ["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform", "inspecting_return", "replacement_pending"].includes(s) },
  { id: "returns", label: "退货物流", matches: s => ["awaiting_consumer_return", "return_in_transit", "replacement_shipped"].includes(s) },
  { id: "refunding", label: "退款中", matches: s => ["approved_pending_refund", "refund_processing", "refund_failed"].includes(s) },
  { id: "closed", label: "已完结", matches: s => ["refund_confirmed", "resolved", "rejected", "withdrawn"].includes(s) },
];

const MERCHANT_STATUS_BUCKETS: readonly BucketDefinition[] = [
  { id: "all", label: "全部状态", matches: () => true },
  { id: "pending_action", label: "待处理", matches: s => ["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform", "inspecting_return", "replacement_pending"].includes(s) },
  { id: "returns", label: "退货物流", matches: s => ["awaiting_consumer_return", "return_in_transit", "replacement_shipped"].includes(s) },
  { id: "refunding", label: "退款中", matches: s => ["approved_pending_refund", "refund_processing", "refund_failed"].includes(s) },
  { id: "closed", label: "已完结", matches: s => ["refund_confirmed", "resolved", "rejected", "withdrawn"].includes(s) },
];

function bucketsForRole(role: OperationRole): readonly BucketDefinition[] {
  return role === "platform" ? PLATFORM_STATUS_BUCKETS : MERCHANT_STATUS_BUCKETS;
}

function resolveBucketFromSearch(search: string, role: OperationRole): StatusBucket {
  const param = new URLSearchParams(search).get("bucket")?.trim() ?? "";
  if (!param || param === "all") return "all";
  if (param === "pending") return role === "platform" ? "pending" : "pending_action";
  const buckets = bucketsForRole(role);
  return buckets.some(item => item.id === param) ? (param as StatusBucket) : "all";
}

function resolveOrderFilterFromSearch(search: string): string {
  return (new URLSearchParams(search).get("order") || "").trim();
}

const button = "min-h-10 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2";

const CLOSED_STATUSES: readonly AfterSaleStatus[] = ["refund_confirmed", "resolved", "rejected", "withdrawn"];

function RouteBadge({ item, role }: { item: AfterSaleRequest; role: OperationRole }) {
  if (CLOSED_STATUSES.includes(item.status)) return null;
  if (role === "platform") {
    if (item.status === "refund_failed") {
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
          退款失败待重试
        </span>
      );
    }
    if (item.status === "pending_platform") {
      const limit = item.direct_refund_limit ?? 2000;
      const reason = item.is_settled
        ? "已结算·平台复核"
        : ["cancel_refund", "refund_only", "return_refund"].includes(item.request_type) && limit <= 0
          ? "直退关闭·平台复核"
          : ["cancel_refund", "refund_only", "return_refund"].includes(item.request_type) && item.requested_amount > limit
            ? `超 ¥${limit.toLocaleString("zh-CN")}·平台复核`
            : "待平台裁决";
      return (
        <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
          <ShieldCheck size={11} aria-hidden="true" />
          {reason}
        </span>
      );
    }
    return null;
  }
  if (item.request_type === "exchange" || item.request_type === "reship") return null;
  if (item.request_type === "return_refund" && item.status === "pending_merchant") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
        <MapPin size={11} aria-hidden="true" />
        受理后直发退货地址
      </span>
    );
  }
  if (item.direct_refund_eligible === true) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
        <Zap size={11} aria-hidden="true" />
        商家直退 ≤¥{item.direct_refund_limit ?? 2000}
      </span>
    );
  }
  if (item.direct_refund_eligible === false) {
    const limit = item.direct_refund_limit ?? 2000;
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
        <ShieldCheck size={11} aria-hidden="true" />
        {item.is_settled ? "已结算·转平台复核" : limit <= 0 ? "直退关闭·转平台复核" : "超直退限额·转平台复核"}
      </span>
    );
  }
  return null;
}

const PLATFORM_AUDIENCE_OPTIONS: readonly { readonly value: AfterSaleCollabAudience; readonly label: string }[] = [
  { value: "participants", label: "三方可见（含买家）" },
  { value: "merchant_platform", label: "仅商平协同（买家不可见）" },
  { value: "platform_internal", label: "平台内部备注" },
];

const MERCHANT_AUDIENCE_OPTIONS: readonly { readonly value: AfterSaleCollabAudience; readonly label: string }[] = [
  { value: "merchant_platform", label: "仅商平协同（买家不可见）" },
  { value: "participants", label: "发送给买家与平台" },
];

function messageAudienceBadge(audience?: AfterSaleCollabAudience): { readonly label: string; readonly className: string } {
  if (audience === "platform_internal") {
    return {
      label: "平台内部",
      className: "rounded-md bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 ring-1 ring-violet-200",
    };
  }
  if (audience === "merchant_platform") {
    return {
      label: "仅商平可见",
      className: "rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200",
    };
  }
  return {
    label: "买家可见",
    className: "rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200",
  };
}

function composerAudienceNotice(audience: AfterSaleCollabAudience): { readonly badge: string; readonly hint: string; readonly className: string; readonly placeholder: string } {
  if (audience === "merchant_platform") {
    return {
      badge: "仅商平可见",
      hint: "仅商家与平台可见，买家不可见",
      className: "bg-amber-50 text-amber-900 ring-1 ring-amber-200",
      placeholder: "输入仅商平协同留言（买家不可见）…",
    };
  }
  if (audience === "platform_internal") {
    return {
      badge: "平台内部",
      hint: "仅平台内部可见，商家与买家均不可见",
      className: "bg-violet-50 text-violet-800 ring-1 ring-violet-200",
      placeholder: "输入平台内部备注…",
    };
  }
  return {
    badge: "买家可见",
    hint: "发送后买家将在 APP 端看到此留言",
    className: "bg-slate-100 text-slate-700 ring-1 ring-slate-200",
    placeholder: "输入发送给买家与平台的留言…",
  };
}

type CollabMessage = AfterSaleMessage & { readonly audience?: AfterSaleCollabAudience };

function AfterSaleCollabDrawer({
  role,
  requestId,
  scope,
  canWrite = true,
}: {
  role: OperationRole;
  requestId: string;
  scope?: ApiRequestScope;
  canWrite?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [evidence, setEvidence] = useState<AfterSaleEvidence[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [attThumbs, setAttThumbs] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<CollabMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [audience, setAudience] = useState<AfterSaleCollabAudience>("participants");
  // A private draft must never follow a refresh or a case switch into the buyer conversation.
  const [drafts, setDrafts] = useState<Partial<Record<AfterSaleCollabAudience, string>>>({});
  const audiencePinned = useRef(false);
  const [sending, setSending] = useState(false);
  const thumbsRef = useRef<Record<string, string>>({});
  const attThumbsRef = useRef<Record<string, string>>({});
  const sendIntentRef = useRef<{ signature: string; key: string } | null>(null);

  const effectiveAudience: AfterSaleCollabAudience =
    role === "merchant" && audience === "platform_internal" ? "merchant_platform" : audience;
  const audienceOptions = role === "platform" ? PLATFORM_AUDIENCE_OPTIONS : MERCHANT_AUDIENCE_OPTIONS;
  const composerBanner = composerAudienceNotice(effectiveAudience);
  const draft = drafts[effectiveAudience] ?? "";

  useEffect(() => {
    thumbsRef.current = thumbs;
  }, [thumbs]);

  useEffect(() => {
    attThumbsRef.current = attThumbs;
  }, [attThumbs]);

  useEffect(() => () => {
    Object.values(thumbsRef.current).forEach(url => URL.revokeObjectURL(url));
    Object.values(attThumbsRef.current).forEach(url => URL.revokeObjectURL(url));
  }, []);

  useEffect(() => {
    setOpen(false);
    setLoadedOnce(false);
    setEvidence([]);
    setMessages([]);
    setNextCursor(null);
    setError("");
    setAudience("participants");
    audiencePinned.current = false;
    setDrafts({});
    sendIntentRef.current = null;
    setThumbs(prev => {
      Object.values(prev).forEach(url => URL.revokeObjectURL(url));
      return {};
    });
    setAttThumbs(prev => {
      Object.values(prev).forEach(url => URL.revokeObjectURL(url));
      return {};
    });
  }, [requestId, role]);

  useEffect(() => {
    if (!open || !scope || messages.length === 0) return;
    let active = true;
    const controller = new AbortController();
    const apiUrls = new Set<string>();
    for (const msg of messages) {
      if (!Array.isArray(msg.attachments)) continue;
      for (const att of msg.attachments) {
        const rawUrl = typeof att === "string" ? att : (att?.url ?? att?.image_url ?? "");
        if (/^\/api\//i.test(rawUrl)) apiUrls.add(rawUrl);
      }
    }
    for (const rawUrl of apiUrls) {
      void loadAfterSalePrivateImage(rawUrl, scope, controller.signal)
        .then(blobUrl => {
          if (active) {
            setAttThumbs(cur => {
              if (cur[rawUrl]) {
                URL.revokeObjectURL(blobUrl);
                return cur;
              }
              return { ...cur, [rawUrl]: blobUrl };
            });
          } else {
            URL.revokeObjectURL(blobUrl);
          }
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
      controller.abort();
    };
  }, [open, scope, messages]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const controller = new AbortController();
    const load = async () => {
      setLoadedOnce(false);
      setLoading(true);
      setError("");
      try {
        const [ev, page] = await Promise.all([
          listAfterSaleCollabEvidence(role, requestId),
          listAfterSaleCollabMessagePage(role, requestId),
        ]);
        if (!active) return;
        setEvidence(ev);
        // Backend returns newest-first; render chronologically oldest -> newest so new messages append cleanly at bottom.
        const chronological = [...page.items].reverse() as CollabMessage[];
        setMessages(chronological);
        const latestAudience = chronological.at(-1)?.audience;
        if (!audiencePinned.current) {
          setAudience(latestAudience === "merchant_platform" || (role === "platform" && latestAudience === "platform_internal")
            ? latestAudience : "participants");
        }
        setNextCursor(page.nextCursor);
        setLoadedOnce(true);
        if (scope && ev.length > 0) {
          for (const item of ev) {
            void loadAfterSaleEvidenceImage(role, requestId, item.id, scope, controller.signal)
              .then(url => {
                if (active) setThumbs(cur => ({ ...cur, [item.id]: url }));
                else URL.revokeObjectURL(url);
              })
              .catch(() => undefined);
          }
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "举证与留言读取失败");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [open, role, requestId, scope]);

  const loadOlderMessages = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const page = await listAfterSaleCollabMessagePage(role, requestId, { cursor: nextCursor });
      const olderAsc = [...page.items].reverse() as CollabMessage[];
      setMessages(cur => {
        const seen = new Set(cur.map(m => m.id));
        return [...olderAsc.filter(m => !seen.has(m.id)), ...cur];
      });
      setNextCursor(page.nextCursor);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载更早留言失败");
    } finally {
      setLoadingMore(false);
    }
  };

  const sendMessage = async () => {
    const trimmed = draft.trim();
    if (!trimmed || sending || !loadedOnce || !canWrite) return;
    setSending(true);
    setError("");
    try {
      const targetAudience = effectiveAudience;
      const signature = `${requestId}:${targetAudience}:${trimmed}`;
      if (sendIntentRef.current?.signature !== signature) {
        sendIntentRef.current = { signature, key: crypto.randomUUID() };
      }
      const created = await postAfterSaleCollabMessage(role, requestId, trimmed, sendIntentRef.current.key, targetAudience);
      sendIntentRef.current = null;
      setMessages(cur => (cur.some(m => m.id === created.id) ? cur : [...cur, created]));
      setDrafts(current => ({ ...current, [targetAudience]: "" }));
      audiencePinned.current = false;
    } catch (e) {
      setError(e instanceof Error ? e.message : "留言发送失败");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex w-full items-center justify-between text-left text-xs font-bold text-slate-800"
      >
        <span className="inline-flex items-center gap-1.5">
          <ImageIcon size={14} aria-hidden="true" className="text-slate-500" />
          举证图片与售后工单留言
          {loadedOnce && (
            <span className="rounded-md bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
              举证 {evidence.length} · 留言 {messages.length}
            </span>
          )}
        </span>
        <span className="text-indigo-700">{open ? "收起" : "展开查看"}</span>
      </button>

      {open && (
        <div className="mt-3 space-y-3 border-t border-slate-200/80 pt-3">
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
          {loading ? (
            <p className="text-xs text-slate-500">正在加载举证图片与工单留言…</p>
          ) : (
            <>
              <div>
                <p className="text-[11px] font-semibold text-slate-500">买家举证图片（{evidence.length}）</p>
                {evidence.length === 0 ? (
                  <p className="mt-1 text-xs text-slate-400">暂无上传图片举证</p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {evidence.map(item => (
                      <div key={item.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                        {thumbs[item.id] ? (
                          <a href={thumbs[item.id]} target="_blank" rel="noreferrer">
                            <img src={thumbs[item.id]} alt={item.file_name} className="h-16 w-16 object-cover" />
                          </a>
                        ) : (
                          <span className="flex h-16 w-16 items-center justify-center px-1 text-center text-[10px] text-slate-400">
                            {item.file_name}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p className="text-[11px] font-semibold text-slate-500">售后工单留言（{messages.length}）</p>
                <div className="mt-1.5 max-h-56 space-y-2 overflow-y-auto">
                  {nextCursor && (
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void loadOlderMessages()}
                      className="w-full rounded-lg border border-slate-200 bg-white py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {loadingMore ? "正在加载更早留言…" : "加载更早留言"}
                    </button>
                  )}
                  {messages.length === 0 ? (
                    <p className="text-xs text-slate-400">暂无工单留言</p>
                  ) : (
                    messages.map(msg => {
                      const badge = messageAudienceBadge(msg.audience);
                      return (
                        <div key={msg.id} className="rounded-lg bg-white px-3 py-2 text-xs ring-1 ring-slate-200/80">
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-400">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="font-semibold text-slate-700">
                                {msg.sender_role === "merchant" ? "商家" : msg.sender_role === "platform" ? "平台" : "买家"}
                              </span>
                              <span className={badge.className}>
                                {badge.label}
                              </span>
                            </span>
                            <span>{new Date(msg.created_at).toLocaleString("zh-CN")}</span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">{msg.body}</p>
                          {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {msg.attachments.map((att, attIdx) => {
                                const rawUrl = typeof att === "string" ? att : (att?.url ?? att?.image_url ?? "");
                                const isPrivateApi = /^\/api\//i.test(rawUrl);
                                const resolvedUrl = isPrivateApi ? (attThumbs[rawUrl] ?? "") : (/^https:\/\//i.test(rawUrl) ? rawUrl : "");
                                const label = typeof att === "string" ? `附件 ${attIdx + 1}` : (att?.file_name || att?.name || att?.label || `附件 ${attIdx + 1}`);
                                return resolvedUrl ? (
                                  <a
                                    key={`${msg.id}-att-${attIdx}`}
                                    href={resolvedUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 overflow-hidden rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
                                  >
                                    <img src={resolvedUrl} alt={label} className="h-8 w-8 rounded object-cover" />
                                    <span className="max-w-[120px] truncate">{label}</span>
                                  </a>
                                ) : (
                                  <span
                                    key={`${msg.id}-att-${attIdx}`}
                                    className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] text-slate-600"
                                  >
                                    {label}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
                {canWrite && (
                  <div className="mt-2 space-y-2">
                    <div role="group" aria-label="留言可见范围" className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-slate-500">可见范围：</span>
                      {audienceOptions.map(opt => (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={effectiveAudience === opt.value}
                          disabled={sending}
                          onClick={() => { audiencePinned.current = true; setAudience(opt.value); }}
                          className={`rounded-md px-2 py-0.5 font-semibold transition ${
                            effectiveAudience === opt.value ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <div className={`flex flex-wrap items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium ${composerBanner.className}`}>
                      <span className="font-bold">{composerBanner.badge}</span>
                      <span aria-hidden="true">·</span>
                      <span>{composerBanner.hint}</span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        aria-label="工单留言内容"
                        value={draft}
                        maxLength={1000}
                        disabled={sending}
                        onChange={e => {
                          const value = e.target.value;
                          audiencePinned.current = true;
                          setDrafts(current => ({ ...current, [effectiveAudience]: value }));
                        }}
                        placeholder={composerBanner.placeholder}
                        className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-slate-400"
                      />
                      <button
                        type="button"
                        disabled={!loadedOnce || sending || !draft.trim()}
                        onClick={() => void sendMessage()}
                        className="inline-flex h-9 items-center gap-1 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-40"
                      >
                        <Send size={12} aria-hidden="true" />
                        发送
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export type RefundChannel = "alipay" | "wechatpay";

/** Resolves the payment/refund channel on an after-sale item when provided by the backend. */
export function resolveAfterSalePaymentChannel(item: AfterSaleRequest): RefundChannel | null {
  const candidates = [
    item.refund_provider,
    item.payment_provider,
    item.payment_channel,
    ...(item.payment_refunds?.map(entry => entry.provider) ?? []),
  ];
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const value = raw.trim().toLowerCase();
    if (!value) continue;
    if (value.includes("wechat") || value === "wx" || value === "wxpay" || value.includes("微信")) {
      return "wechatpay";
    }
    if (value.includes("alipay") || value.includes("支付宝")) {
      return "alipay";
    }
  }
  return null;
}

interface AfterSalesQueueSectionProps {
  role: OperationRole;
  state: ReturnType<typeof useAfterSalesOperations>;
  scope?: ApiRequestScope;
  onOpenInbox?: (orderId: string) => void;
  storeReturnAddress?: Readonly<Record<string, unknown>> | null;
  canManage?: boolean;
  canFinanceManage?: boolean;
  onOpenRefundChannel?: (channel: RefundChannel, item: AfterSaleRequest) => void;
  onOpenAlipayRefunds?: () => void;
  locationSearch?: string;
}

function AfterSalesQueueSectionWithRouter(props: AfterSalesQueueSectionProps) {
  const { search } = useLocation();
  return <AfterSalesQueueSectionInner {...props} effectiveSearch={props.locationSearch ?? search} />;
}

export function AfterSalesQueueSection(props: AfterSalesQueueSectionProps) {
  const inRouter = useInRouterContext();
  if (props.locationSearch === undefined && inRouter) {
    return <AfterSalesQueueSectionWithRouter {...props} />;
  }
  const fallbackSearch = props.locationSearch ?? (typeof window !== "undefined" ? window.location.search : "");
  return <AfterSalesQueueSectionInner {...props} effectiveSearch={fallbackSearch} />;
}

function AfterSalesQueueSectionInner({
  role,
  state,
  scope,
  onOpenInbox,
  storeReturnAddress,
  canManage = true,
  canFinanceManage = true,
  onOpenRefundChannel,
  onOpenAlipayRefunds,
  effectiveSearch,
}: AfterSalesQueueSectionProps & { effectiveSearch: string }) {
  const { queue, controller, queueLocked: locked } = state;
  const reading = queue.loading || queue.pageBusy;
  const buckets = bucketsForRole(role);
  const [bucket, setBucket] = useState<StatusBucket>(() => resolveBucketFromSearch(effectiveSearch, role));
  const [orderFilter, setOrderFilter] = useState<string>(() => resolveOrderFilterFromSearch(effectiveSearch));
  const lastSearchRef = useRef(effectiveSearch);

  useEffect(() => {
    if (effectiveSearch === lastSearchRef.current) return;
    lastSearchRef.current = effectiveSearch;
    setBucket(resolveBucketFromSearch(effectiveSearch, role));
    setOrderFilter(resolveOrderFilterFromSearch(effectiveSearch));
  }, [effectiveSearch, role]);

  useEffect(() => {
    if (queue.loading || queue.selected) return;
    const targetId = new URLSearchParams(effectiveSearch).get("afterSale");
    if (!targetId) return;
    const match = queue.items.find(item => item.id === targetId);
    if (match) void controller.review(match, null);
  }, [controller, effectiveSearch, queue.items, queue.loading, queue.selected]);

  const activeBucket = buckets.find(item => item.id === bucket) ?? buckets[0]!;
  const normalizedOrderFilter = orderFilter.trim().toLowerCase();
  const orderMatchedItems = normalizedOrderFilter
    ? queue.items.filter(item =>
        (item.order_no ?? "").toLowerCase().includes(normalizedOrderFilter)
        || item.order_id.toLowerCase().includes(normalizedOrderFilter)
        || item.request_no.toLowerCase().includes(normalizedOrderFilter),
      )
    : queue.items;
  const visibleItems = orderMatchedItems.filter(item => activeBucket.matches(item.status));

  const permittedActions = (item: AfterSaleRequest) => operationActions(role, item).filter(action => {
    if (role === "merchant") return canManage;
    if (action === "prepare_refund" || action === "retry_refund") return canFinanceManage;
    return canManage;
  });

  const formatReturnAddress = (addr: Readonly<Record<string, unknown>> | null | undefined): string | null => {
    if (!addr) return null;
    const parts = [addr.recipient, addr.phone, [addr.province, addr.city, addr.district, addr.detail].filter(Boolean).join("")].filter(Boolean);
    return parts.length ? parts.join(" · ") : null;
  };

  return (
    <section aria-labelledby="after-sales-queue-heading" data-console-layout="flush" className="mt-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div>
          <h2 id="after-sales-queue-heading" className="text-base font-extrabold text-slate-950">售后处理队列</h2>
          <p className="mt-1 text-xs text-slate-500">
            第 {queue.history.length + 1} 页，本页 {queue.items.length} 条
            {role === "merchant"
              ? (() => {
                  const limit = queue.items.find(i => typeof i.direct_refund_limit === "number")?.direct_refund_limit ?? 2000;
                  return limit <= 0
                    ? " · 当前商家直退已关闭，商家同意后将统一转平台人工复核"
                    : ` · 未结算且 ≤ ¥${limit.toLocaleString("zh-CN")} 同意后自动进入原路直退队列，无需平台人工初审`;
                })()
              : ""}
          </p>
        </div>
        <button
          type="button"
          aria-label="刷新售后队列"
          disabled={locked || reading}
          onClick={() => void controller.refresh()}
          className={`${button} bg-white ring-1 ring-slate-200 hover:bg-slate-50`}
        >
          <RefreshCw size={15} aria-hidden="true" />
        </button>
      </div>

      {/* Primary Status Tabs + Secondary Reason Filter */}
      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="按售后状态筛选" className="flex flex-wrap gap-2">
            {buckets.map(tab => {
              const count = orderMatchedItems.filter(item => tab.matches(item.status)).length;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={bucket === tab.id}
                  onClick={() => setBucket(tab.id)}
                  className={`h-8 rounded-md px-3 text-xs font-semibold transition ${
                    bucket === tab.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {tab.label} ({count})
                </button>
              );
            })}
          </div>
          {orderFilter && (
            <div className="inline-flex items-center gap-1.5 rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-800 ring-1 ring-indigo-200">
              <span>订单筛选：{orderFilter}</span>
              <button
                type="button"
                aria-label="清除订单筛选"
                onClick={() => setOrderFilter("")}
                className="rounded p-0.5 hover:bg-indigo-100"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        <div role="group" aria-label="按售后原因筛选" className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
          <span className="mr-1 text-[11px] font-medium text-slate-400">原因：</span>
          {([[null, "全部原因"], ...Object.entries(reasonLabels)] as [string | null, string][]).map(([code, label]) => (
            <button
              key={code ?? "all"}
              type="button"
              aria-pressed={queue.reasonCode === code}
              disabled={locked || reading}
              onClick={() => void controller.filterReason(code)}
              className={`h-7 rounded-md px-2.5 text-[11px] font-semibold disabled:opacity-50 ${
                queue.reasonCode === code ? "bg-slate-950 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {queue.loading && <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><Loader2 size={18} className="animate-spin" aria-hidden="true" />正在读取权威售后队列</p>}
      {queue.error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{queue.error}</p>}
      {queue.reauthRequired && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <span>
            {role === "platform"
              ? "平台资金与售后操作需要完成二次验证后继续，请完成验证后重新提交。"
              : "同意售后、确认退货验收会涉及退款。为保护资金安全，距离上次登录超过 10 分钟时需要重新输入一次密码。"}
          </span>
          <button
            type="button"
            onClick={() => void (role === "platform" ? requestMfa?.() : reauthenticate?.())}
            className={`${button} bg-slate-900 text-white`}
          >
            {role === "platform" ? "完成二次验证" : "重新输入密码"}
          </button>
        </div>
      )}
      {queue.notice && <p role="status" aria-live="polite" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">{queue.notice}</p>}
      {queue.intent && (
        <section aria-label="未确认的售后操作" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <p>本次{operationLabels[queue.intent.command.action]}尚待核对，已锁定原内容。请保留当前页面；重新进入后先读取原售后详情。</p>
          <p className="break-all">操作编号：{queue.intent.key}</p>
          <button type="button" disabled={queue.busy} onClick={() => void controller.retry()} className={`${button} bg-white ring-1 ring-amber-300`}>
            {queue.busy ? "正在核对…" : queue.intent.receipt ? "仅重读售后结果" : "使用原操作重试"}
          </button>
        </section>
      )}

      <div className={queue.selected ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_440px] lg:items-start" : "space-y-3"}>
        <div className="space-y-3">
          {!queue.loading && !queue.error && visibleItems.length === 0 && (
            <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500 ring-1 ring-slate-200">
              {orderFilter
                ? `未在本页找到订单「${orderFilter}」关联的售后任务`
                : queue.reasonCode
                  ? `没有“${reasonLabels[queue.reasonCode] ?? queue.reasonCode}”的售后`
                  : "当前筛选下没有售后任务"}
            </p>
          )}
          {visibleItems.map(item => {
            const isSelected = queue.selected?.id === item.id;
            return (
              <article
                key={item.id}
                className={`rounded-2xl bg-white p-4 transition ${isSelected ? "ring-2 ring-slate-900" : "ring-1 ring-slate-200 hover:ring-slate-300"}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    {item.product_image ? (
                      <img src={item.product_image} alt="" className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover" />
                    ) : (
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400" aria-hidden="true">
                        <Package size={18} />
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="break-all text-sm text-slate-950">{item.request_no}</strong>
                        {role === "platform" && item.store_name && (
                          <SafeNavLink
                            to={`/manage/platform/stores?q=${encodeURIComponent(item.store_name)}`}
                            className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 hover:text-indigo-700 hover:underline"
                          >
                            {item.store_name}
                          </SafeNavLink>
                        )}
                        <RouteBadge item={item} role={role} />
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        {item.reason_code && (
                          <span className="rounded-md bg-amber-50 px-2 py-0.5 font-bold text-amber-800 ring-1 ring-amber-200">
                            {reasonLabels[item.reason_code] ?? item.reason_code}
                          </span>
                        )}
                        <span className="font-semibold text-slate-700">{typeLabels[item.request_type]}</span>
                        <span>· 申请 <strong className="tabular-nums text-slate-900">¥{item.requested_amount.toFixed(2)}</strong></span>
                        {item.buyer_name && <span>· 买家 {item.buyer_name}</span>}
                      </p>
                      {(item.product_name || item.order_no) && (
                        <p className="mt-1 truncate text-xs text-slate-500">
                          {item.product_name ? `${item.product_name}${item.order_no ? " · " : ""}` : ""}
                          {item.order_no && (
                            role === "platform" ? (
                              <>
                                订单{" "}
                                <SafeNavLink
                                  to={`/manage/platform/orders?q=${encodeURIComponent(item.order_no)}`}
                                  className="font-mono font-medium text-slate-700 hover:text-indigo-700 hover:underline"
                                >
                                  {item.order_no}
                                </SafeNavLink>
                              </>
                            ) : `订单 ${item.order_no}`
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className={`shrink-0 rounded-md px-3 py-1 text-xs font-bold ${statusTone[item.status] ?? "bg-slate-100 text-slate-700"}`}>
                    {statusLabels[item.status]}
                  </span>
                </div>

                <p className="mt-3 break-words rounded-lg bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-700">{item.reason}</p>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="button" disabled={locked || reading} onClick={() => void controller.review(item, null)} className={`${button} bg-slate-100 text-slate-800 hover:bg-slate-200`}>
                    查看当前详情
                  </button>
                  {permittedActions(item).map(action => (
                    <button
                      type="button"
                      key={action}
                      disabled={locked || reading}
                      onClick={() => void controller.review(item, action)}
                      className={`${button} ${
                        action === "reject" || action === "reject_inspection"
                          ? "bg-white text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
                          : "bg-slate-950 text-white hover:bg-slate-800"
                      }`}
                    >
                      {operationLabels[action]}
                    </button>
                  ))}
                  {role === "platform" && item.status === "refund_failed" && (onOpenRefundChannel || onOpenAlipayRefunds) && (() => {
                    const channel = resolveAfterSalePaymentChannel(item);
                    if (channel === "wechatpay" && onOpenRefundChannel) {
                      return (
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => onOpenRefundChannel("wechatpay", item)}
                          className={`${button} bg-amber-50 text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100`}
                        >
                          前往微信退款核查 →
                        </button>
                      );
                    }
                    if (channel === "alipay") {
                      return (
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => (onOpenRefundChannel ? onOpenRefundChannel("alipay", item) : onOpenAlipayRefunds?.())}
                          className={`${button} bg-amber-50 text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100`}
                        >
                          前往支付宝退款核查 →
                        </button>
                      );
                    }
                    if (onOpenRefundChannel) {
                      return (
                        <>
                          <button
                            type="button"
                            disabled={locked}
                            onClick={() => onOpenRefundChannel("alipay", item)}
                            className={`${button} bg-amber-50 text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100`}
                          >
                            支付宝退款核查 →
                          </button>
                          <button
                            type="button"
                            disabled={locked}
                            onClick={() => onOpenRefundChannel("wechatpay", item)}
                            className={`${button} bg-amber-50 text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100`}
                          >
                            微信退款核查 →
                          </button>
                        </>
                      );
                    }
                    return (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={onOpenAlipayRefunds}
                        className={`${button} bg-amber-50 text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100`}
                      >
                        前往支付宝退款核查 →
                      </button>
                    );
                  })()}
                  {role === "merchant" && onOpenInbox && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => onOpenInbox(item.order_id)}
                      className={`${button} ml-auto inline-flex items-center gap-1.5 bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50`}
                    >
                      <MessageCircle size={13} aria-hidden="true" />
                      联系买家
                    </button>
                  )}
                </div>
              </article>
            );
          })}

          {(queue.history.length > 0 || queue.nextCursor || queue.pageError) && (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
              <nav aria-label="售后队列翻页" className="flex items-center justify-between gap-3">
                <button type="button" aria-label="售后队列上一页" disabled={locked || reading || !queue.history.length} onClick={() => void controller.previous()} className={`${button} bg-white ring-1 ring-slate-200`}>上一页</button>
                <p role="status" className="text-sm">{queue.pageBusy ? "读取中" : `第 ${queue.history.length + 1} 页`}</p>
                <button type="button" aria-label="售后队列下一页" disabled={locked || reading || !queue.nextCursor} onClick={() => void controller.next()} className={`${button} bg-white ring-1 ring-slate-200`}>下一页</button>
              </nav>
              {queue.pageError && <p role="alert" className="mt-2 text-sm text-rose-700">{queue.pageError}</p>}
            </div>
          )}
        </div>

        {/* Right sticky detail & decision pane */}
        {(queue.selected || queue.detailBusy || (!queue.action && queue.detailError)) && (
          <div className="space-y-3 lg:sticky lg:top-24">
            {queue.detailBusy && <p role="status" className="rounded-xl bg-white p-4 text-sm text-slate-600 ring-1 ring-slate-200">正在核对当前售后详情…</p>}
            {!queue.action && queue.detailError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{queue.detailError}</p>}
            {queue.selected && (
              <section aria-label="当前售后详情" className="space-y-4 rounded-2xl bg-white p-5 ring-2 ring-indigo-200">
                <div className="space-y-1.5 border-b border-slate-100 pb-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="break-all text-base font-bold text-slate-950">{queue.selected.request_no}</h3>
                    <span className={`rounded-md px-2.5 py-0.5 text-[11px] font-bold ${statusTone[queue.selected.status] ?? "bg-slate-100 text-slate-700"}`}>
                      {statusLabels[queue.selected.status]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">当前状态：{statusLabels[queue.selected.status]} · 版本 {queue.selected.version}</p>
                  <p className="break-all text-xs text-slate-500">
                    订单：
                    {queue.selected.order_no ? (
                      role === "platform" ? (
                        <SafeNavLink
                          to={`/manage/platform/orders?q=${encodeURIComponent(queue.selected.order_no)}`}
                          className="font-mono font-semibold text-indigo-700 hover:underline"
                        >
                          {queue.selected.order_no}
                        </SafeNavLink>
                      ) : queue.selected.order_no
                    ) : queue.selected.order_id}
                    {queue.selected.order_no ? ` (${queue.selected.order_id})` : ""}
                    {role === "platform" && queue.selected.store_name && (
                      <>
                        {" · 店铺："}
                        <SafeNavLink
                          to={`/manage/platform/stores?q=${encodeURIComponent(queue.selected.store_name)}`}
                          className="font-semibold text-indigo-700 hover:underline"
                        >
                          {queue.selected.store_name}
                        </SafeNavLink>
                      </>
                    )}
                  </p>
                  {queue.selected.product_name && (
                    <p className="text-xs text-slate-600">商品：{queue.selected.product_name}{queue.selected.buyer_name ? ` · 买家：${queue.selected.buyer_name}` : ""}</p>
                  )}
                  <p className="text-sm font-medium text-slate-900">
                    申请金额 ¥{queue.selected.requested_amount.toFixed(2)} · 核准金额 {queue.selected.approved_amount === null ? "尚未核准" : `¥${queue.selected.approved_amount.toFixed(2)}`}
                  </p>
                  <p className="break-words text-xs leading-5 text-slate-600">申请原因：{queue.selected.reason}</p>
                  {queue.selected.merchant_response && (
                    <p className="rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-700">商家说明：{queue.selected.merchant_response}</p>
                  )}
                  {queue.selected.platform_decision && (
                    <p className="rounded-lg bg-violet-50 px-3 py-1.5 text-xs text-violet-900">平台裁决：{queue.selected.platform_decision}</p>
                  )}
                  {queue.selected.return_tracking_no && (
                    <p className="rounded-lg bg-blue-50 px-3 py-1.5 text-xs text-blue-900">
                      买家退货物流：{queue.selected.return_tracking_carrier || "快递"} · {queue.selected.return_tracking_no}
                    </p>
                  )}
                  {queue.selected.inspection_note && (
                    <p className="rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
                      验货记录：{queue.selected.inspection_note}
                    </p>
                  )}
                  {queue.selected.replacement_tracking_no && (
                    <p className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs text-emerald-900">
                      {queue.selected.request_type === "reship" ? "补发物流" : "换货物流"}：{queue.selected.replacement_tracking_carrier || "快递"} · {queue.selected.replacement_tracking_no}
                    </p>
                  )}
                  {formatReturnAddress(queue.selected.return_address) && (
                    <p className="rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
                      退货收件地址：{formatReturnAddress(queue.selected.return_address)}
                    </p>
                  )}
                </div>

                <AfterSaleCollabDrawer key={`${role}:${queue.selected.id}`} role={role} requestId={queue.selected.id} scope={scope} canWrite={canManage} />

                {queue.action ? (
                  <AfterSalesOperationForm
                    key={`${queue.selected.id}:${queue.action}:${queue.revision}`}
                    role={role}
                    row={queue.selected}
                    action={queue.action}
                    controller={controller}
                    locked={locked}
                    error={queue.detailError}
                    defaultReturnAddress={storeReturnAddress}
                    reauthRequired={queue.reauthRequired}
                  />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => { if (queue.selected) void controller.review(queue.selected, null); }}
                      className={`${button} bg-slate-100 text-slate-800`}
                    >
                      重读当前详情
                    </button>
                    {role === "merchant" && onOpenInbox && (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => onOpenInbox(queue.selected!.order_id)}
                        className={`${button} inline-flex items-center gap-1.5 bg-slate-900 text-white`}
                      >
                        <MessageSquare size={13} aria-hidden="true" />
                        在客服工作台联系买家
                      </button>
                    )}
                    <button type="button" disabled={locked} onClick={controller.close} className={`${button} bg-slate-100 text-slate-700`}>
                      关闭详情
                    </button>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
