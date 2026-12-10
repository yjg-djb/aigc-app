import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Headset, MessageCircle, Package, RefreshCw, Search, Send, ShoppingBag, Star } from "lucide-react";
import {
  getStoreInboxThread,
  listStoreInboxConversations,
  markStoreInboxRead,
  sendStoreInboxReply,
  type StoreInboxConversation,
  type StoreInboxFilter,
  type StoreInboxThreadResponse,
} from "./api";
import { StoreReviewsTab } from "./StoreReviewsTab";

const FILTERS: readonly { id: StoreInboxFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "unread", label: "未读" },
  { id: "after_sale", label: "售后中" },
];

const QUICK_REPLIES = [
  "您好！已收到您的咨询，请问有什么可以帮您？",
  "定制商品预计 3–5 个工作日完成生产并发货，发出后您可在订单详情查看物流单号。",
  "如您希望取消或退款，可直接点击订单页「申请售后」，符合条件本店将为您直退原路到账。",
] as const;

const ORDER_STATUS_LABELS: Record<string, string> = {
  paid: "待处理",
  processing: "生产/备货中",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
  refunded: "已退款",
};

const AFTER_SALE_STATUS_LABELS: Record<string, string> = {
  pending_merchant: "待商家处理",
  awaiting_consumer: "待买家举证",
  merchant_rejected: "商家已拒绝",
  pending_platform: "待平台复核",
  awaiting_consumer_return: "待买家退货",
  return_in_transit: "退货运输中",
  inspecting_return: "待验收",
  approved_pending_refund: "已核准待退款",
  replacement_pending: "待寄出换/补发",
  replacement_shipped: "换/补发已发出",
  refund_processing: "退款处理中",
  refund_failed: "退款失败",
  refund_confirmed: "已退款",
  resolved: "已完成",
  rejected: "已驳回",
  withdrawn: "已撤回",
};

function shortTime(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function StoreInboxPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const initialTab = searchParams.get("tab") === "reviews" ? "reviews" : "inbox";
  const requestedConvId = searchParams.get("conversation");
  const [tab, setTab] = useState<"inbox" | "reviews">(initialTab);
  const [filter, setFilter] = useState<StoreInboxFilter>("all");
  const [query, setQuery] = useState("");
  const [conversations, setConversations] = useState<StoreInboxConversation[]>([]);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [schemaReady, setSchemaReady] = useState(true);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(requestedConvId);
  const [thread, setThread] = useState<StoreInboxThreadResponse | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [threadError, setThreadError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const feedEndRef = useRef<HTMLDivElement>(null);
  const sendIntentRef = useRef<{ signature: string; key: string } | null>(null);
  const draft = selectedId ? (drafts[selectedId] ?? "") : "";
  const setDraft = useCallback((value: string) => {
    if (!selectedId) return;
    setDrafts(cur => ({ ...cur, [selectedId]: value }));
  }, [selectedId]);

  const loadList = useCallback(async (nextFilter: StoreInboxFilter, nextQuery: string, silent = false) => {
    if (!silent) setListLoading(true);
    setListError("");
    try {
      const data = await listStoreInboxConversations({ filter: nextFilter, q: nextQuery, limit: 40 });
      setConversations(data.items);
      setUnreadTotal(data.unread_total);
      setSchemaReady(data.schema_ready);
      setSelectedId(cur => {
        // Never hijack the active conversation during a background poll (e.g. when unread filter hides a just-read thread).
        if (silent && cur) return cur;
        if (cur && data.items.some(item => item.id === cur)) return cur;
        if (requestedConvId && data.items.some(item => item.id === requestedConvId)) return requestedConvId;
        return data.items[0]?.id ?? cur;
      });
    } catch (e) {
      setListError(e instanceof Error ? e.message : "会话列表读取失败");
    } finally {
      if (!silent) setListLoading(false);
    }
  }, [requestedConvId]);

  const loadOlderThread = async () => {
    if (!selectedId || !thread?.next_before || loadingOlder) return;
    setLoadingOlder(true);
    setThreadError("");
    try {
      const older = await getStoreInboxThread(selectedId, thread.next_before);
      setThread(cur => {
        if (!cur || cur.conversation.id !== selectedId) return cur;
        const seen = new Set(cur.items.map(m => m.id));
        const prepended = older.items.filter(m => !seen.has(m.id));
        return { ...cur, items: [...prepended, ...cur.items], next_before: older.next_before };
      });
    } catch (e) {
      setThreadError(e instanceof Error ? e.message : "更早消息读取失败");
    } finally {
      setLoadingOlder(false);
    }
  };

  const loadThread = useCallback(async (convId: string, silent = false) => {
    if (!silent) setThreadLoading(true);
    setThreadError("");
    try {
      const data = await getStoreInboxThread(convId);
      setThread(data);
      if (data.conversation.unread_count > 0 && data.through_sequence > data.conversation.read_sequence) {
        void markStoreInboxRead(convId, data.through_sequence)
          .then(() => {
            setConversations(prev =>
              prev.map(item => (item.id === convId ? { ...item, unread_count: 0, read_sequence: data.through_sequence } : item)),
            );
            setUnreadTotal(prev => Math.max(0, prev - data.conversation.unread_count));
          })
          .catch(() => undefined);
      }
    } catch (e) {
      setThreadError(e instanceof Error ? e.message : "聊天记录读取失败");
    } finally {
      if (!silent) setThreadLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== "inbox") return;
    const handle = setTimeout(() => { void loadList(filter, query); }, query ? 220 : 0);
    return () => clearTimeout(handle);
  }, [tab, filter, query, loadList]);

  useEffect(() => {
    if (tab !== "inbox" || !selectedId) {
      if (!selectedId) setThread(null);
      return;
    }
    void loadThread(selectedId);
  }, [tab, selectedId, loadThread]);

  // Light polling every 12s while viewing inbox so incoming APP buyer messages appear live.
  useEffect(() => {
    if (tab !== "inbox") return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void loadList(filter, query, true);
      if (selectedId) void loadThread(selectedId, true);
    }, 12_000);
    return () => clearInterval(timer);
  }, [tab, filter, query, selectedId, loadList, loadThread]);

  const latestMessageId = thread?.items.at(-1)?.id ?? null;
  useEffect(() => {
    if (typeof feedEndRef.current?.scrollIntoView === "function") {
      feedEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [latestMessageId, selectedId]);

  const handleSend = async () => {
    if (!selectedId || !draft.trim() || sending) return;
    const targetConvId = selectedId;
    const text = draft.trim();
    const signature = `${targetConvId}:${text}`;
    if (sendIntentRef.current?.signature !== signature) {
      sendIntentRef.current = { signature, key: crypto.randomUUID() };
    }
    setSending(true);
    setThreadError("");
    try {
      const sent = await sendStoreInboxReply(targetConvId, text, sendIntentRef.current.key);
      sendIntentRef.current = null;
      setDrafts(cur => ({ ...cur, [targetConvId]: "" }));
      setThread(cur =>
        cur && cur.conversation.id === targetConvId
          ? {
              ...cur,
              items: cur.items.some(m => m.id === sent.id) ? cur.items : [...cur.items, sent],
              through_sequence: Math.max(cur.through_sequence, sent.sequence),
            }
          : cur,
      );
      setConversations(prev =>
        prev.map(item =>
          item.id === targetConvId
            ? { ...item, last_message: sent.body, updated_at: sent.created_at, unread_count: 0 }
            : item,
        ),
      );
    } catch (e) {
      setThreadError(e instanceof Error ? e.message : "消息发送失败，请重试");
    } finally {
      setSending(false);
    }
  };

  const switchTab = (next: "inbox" | "reviews") => {
    setTab(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", next);
    setSearchParams(nextParams, { replace: true });
  };

  return (
    <section data-console-layout="flush" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5">
        <div className="flex items-center gap-2" role="tablist" aria-label="客服与评价视图">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "inbox"}
            onClick={() => switchTab("inbox")}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-[13px] font-semibold transition ${
              tab === "inbox" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <MessageCircle size={15} aria-hidden="true" />
            买家客服会话
            {unreadTotal > 0 && (
              <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none ${tab === "inbox" ? "bg-rose-500 text-white" : "bg-rose-100 text-rose-700"}`}>
                {unreadTotal}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "reviews"}
            onClick={() => switchTab("reviews")}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-[13px] font-semibold transition ${
              tab === "reviews" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Star size={15} aria-hidden="true" />
            商品评价回复
          </button>
        </div>
        <p className="text-xs text-slate-500">
          与消费者 APP「消息中心」实时双向互通 · 回复立即推送至买家会话
        </p>
      </div>

      {tab === "reviews" ? (
        <StoreReviewsTab />
      ) : (
        <div className="grid min-h-[620px] overflow-hidden rounded-xl border border-slate-200 bg-white lg:grid-cols-[300px_minmax(0,1fr)_280px]">
          {/* Left column: conversation list */}
          <div className="flex flex-col border-b border-slate-200 lg:border-b-0 lg:border-r">
            <div className="space-y-2.5 border-b border-slate-100 p-3.5">
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="搜索买家、商品、订单号…"
                  aria-label="搜索客服会话"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-[13px] text-slate-900 outline-none focus:border-slate-400 focus:bg-white"
                />
              </div>
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex gap-1">
                  {FILTERS.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id)}
                      className={`h-7 rounded-md px-2.5 text-[12px] font-semibold transition ${
                        filter === item.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label="刷新会话列表"
                  onClick={() => void loadList(filter, query)}
                  className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50"
                >
                  <RefreshCw size={13} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {listError && <p role="alert" className="p-3 text-xs text-rose-700">{listError}</p>}
              {!schemaReady && (
                <p className="p-4 text-xs leading-5 text-amber-800 bg-amber-50">
                  消息中心数据表尚未在当前环境初始化，完成安装后即可自动接收 APP 买家消息。
                </p>
              )}
              {listLoading ? (
                <p role="status" className="p-6 text-center text-xs text-slate-400">正在读取买家会话…</p>
              ) : conversations.length === 0 ? (
                <p className="p-6 text-center text-xs leading-5 text-slate-400">
                  {filter === "unread" ? "当前没有未读买家消息" : "暂无买家咨询会话。买家在 APP 商品页或订单页点击「联系商家」后将自动出现在这里。"}
                </p>
              ) : (
                conversations.map(item => {
                  const active = item.id === selectedId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`flex w-full items-start gap-2.5 px-3.5 py-3 text-left transition ${
                        active ? "bg-slate-900/5" : "hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
                        {item.buyer_name.slice(0, 1)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-semibold text-slate-900">{item.buyer_name}</span>
                          <span className="shrink-0 text-[11px] text-slate-400">{shortTime(item.updated_at)}</span>
                        </div>
                        <p className="mt-0.5 truncate text-[12px] text-slate-500">{item.last_message}</p>
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            {item.context_title}
                          </span>
                          {item.after_sale_id && (
                            <span className="shrink-0 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">售后中</span>
                          )}
                          {item.unread_count > 0 && (
                            <span className="ml-auto shrink-0 rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                              {item.unread_count}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Center column: live chat stream */}
          <div className="flex min-h-[520px] flex-col border-b border-slate-200 bg-slate-50/50 lg:border-b-0 lg:border-r">
            {!selectedId ? (
              <div className="m-auto p-8 text-center text-sm text-slate-400">请在左侧选择一位买家会话开始接待</div>
            ) : threadLoading && !thread ? (
              <div role="status" className="m-auto p-8 text-sm text-slate-500">正在加载对话记录…</div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-bold text-slate-900">
                      {thread?.conversation.buyer_name ?? "买家"}
                    </p>
                    <p className="truncate text-[12px] text-slate-500">
                      咨询来源：{thread?.conversation.context_title ?? "—"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => selectedId && void loadThread(selectedId)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] text-slate-600 hover:bg-slate-50"
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    同步
                  </button>
                </div>

                {threadError && <p role="alert" className="m-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{threadError}</p>}

                <div className="flex-1 space-y-3 overflow-y-auto p-4">
                  {thread?.next_before != null && (
                    <div className="text-center">
                      <button
                        type="button"
                        disabled={loadingOlder}
                        onClick={() => void loadOlderThread()}
                        className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                      >
                        {loadingOlder ? "正在加载更早消息…" : "加载更早消息"}
                      </button>
                    </div>
                  )}
                  {thread && thread.items.length === 0 ? (
                    <p className="py-10 text-center text-xs text-slate-400">暂无聊天消息，可发送首条问候主动联系买家</p>
                  ) : (
                    thread?.items.map(msg => (
                      <div key={msg.id} className={`flex flex-col ${msg.mine ? "items-end" : "items-start"}`}>
                        <div
                          className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-6 shadow-xs ${
                            msg.mine
                              ? "rounded-br-sm bg-slate-900 text-white"
                              : "rounded-bl-sm border border-slate-200 bg-white text-slate-800"
                          }`}
                        >
                          <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                        </div>
                        <span className="mt-1 px-1 text-[10px] text-slate-400">
                          {msg.mine ? "本店客服" : thread.conversation.buyer_name} · {shortTime(msg.created_at)}
                        </span>
                      </div>
                    ))
                  )}
                  <div ref={feedEndRef} />
                </div>

                <div className="border-t border-slate-200 bg-white p-3 space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_REPLIES.map((tpl, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setDraft(tpl)}
                        className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100"
                      >
                        快捷短语 {idx + 1}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={e => {
                      e.preventDefault();
                      void handleSend();
                    }}
                    className="flex items-end gap-2"
                  >
                    <textarea
                      rows={2}
                      maxLength={1000}
                      disabled={sending || thread?.conversation.can_send === false}
                      value={draft}
                      onChange={e => setDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                      placeholder={
                        thread?.conversation.can_send === false
                          ? "对方账号当前不可接收消息"
                          : "输入回复内容（Enter 发送，Shift+Enter 换行）…"
                      }
                      aria-label="回复买家消息"
                      className="flex-1 resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-900 outline-none focus:border-slate-400 disabled:bg-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={sending || !draft.trim() || thread?.conversation.can_send === false}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-[13px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                    >
                      <Send size={14} aria-hidden="true" />
                      {sending ? "发送中" : "发送"}
                    </button>
                  </form>
                </div>
              </>
            )}
          </div>

          {/* Right column: live Order & After-Sales context */}
          <aside className="flex flex-col gap-3 bg-white p-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">关联业务上下文</h3>

            {thread?.after_sale_context && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-800">
                    <Headset size={13} aria-hidden="true" />
                    进行中售后
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                    {AFTER_SALE_STATUS_LABELS[thread.after_sale_context.status] ?? thread.after_sale_context.status}
                  </span>
                </div>
                <p className="text-xs font-semibold text-slate-900">{thread.after_sale_context.request_no}</p>
                <p className="text-xs text-slate-600">申请金额：¥{thread.after_sale_context.requested_amount.toFixed(2)}</p>
                <button
                  type="button"
                  onClick={() => navigate(`/manage/store/after-sales?afterSale=${encodeURIComponent(thread.after_sale_context!.id)}`)}
                  className="w-full rounded-lg bg-rose-600 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  前往售后工作台处理 →
                </button>
              </div>
            )}

            {thread?.order_context ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-800">
                    <ShoppingBag size={13} aria-hidden="true" />
                    关联订单
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200">
                    {ORDER_STATUS_LABELS[thread.order_context.fulfillment_status ?? ""] ?? thread.order_context.fulfillment_status ?? "已下单"}
                  </span>
                </div>
                <p className="text-xs font-semibold tabular-nums text-slate-900">{thread.order_context.order_no}</p>
                <p className="text-xs text-slate-600">实付小计：¥{thread.order_context.total_amount.toFixed(2)}</p>
                {thread.order_context.tracking_number && (
                  <p className="text-[11px] text-slate-500">
                    物流：{thread.order_context.tracking_company} {thread.order_context.tracking_number}
                  </p>
                )}
                <div className="space-y-1.5 border-t border-slate-200/80 pt-2">
                  {thread.order_context.items.map((item, idx) => (
                    <div key={idx} className="flex items-center gap-2 text-xs">
                      {item.product_image ? (
                        <img src={item.product_image} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
                      ) : (
                        <Package size={16} className="shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-slate-800">{item.product_name}</p>
                        <p className="text-[11px] text-slate-500">
                          ×{item.quantity} · ¥{item.line_total.toFixed(2)}
                          {item.has_customization && <span className="ml-1 rounded bg-indigo-50 px-1 text-[10px] text-indigo-700">AI 定制</span>}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/manage/store/orders?q=${encodeURIComponent(thread.order_context!.order_no)}`)}
                  className="w-full rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  前往订单与履约 →
                </button>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 p-4 text-xs leading-5 text-slate-400">
                {selectedId ? "该买家当前在本店暂无关联订单记录（售前商品咨询）。" : "选择会话后自动展示买家的最近订单、定制信息与进行中售后。"}
              </div>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
