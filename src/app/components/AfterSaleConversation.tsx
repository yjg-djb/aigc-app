import { useCallback, useId, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  LockKeyhole,
  MessageCircleMore,
  RefreshCw,
  Send,
} from "lucide-react";

import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import {
  listAfterSaleConversation,
  markAfterSaleConversationRead,
  sendAfterSaleMessage,
  type AfterSaleConversationRole,
  type ApiAfterSaleMessage,
} from "../services/api";
import {
  describeApiError,
  formatApiErrorMessage,
  isApiMutationOutcomeUncertain,
} from "../services/api/errors";

const ROLE_LABELS: Record<ApiAfterSaleMessage["sender_role"], string> = {
  consumer:"买家",
  merchant:"商家售后",
  platform:"平台支持",
};

function formatMessageTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    month:"short",
    day:"numeric",
    hour:"2-digit",
    minute:"2-digit",
  }).format(new Date(value));
}

function orderedMessages(items: ApiAfterSaleMessage[]) {
  return [...items].sort((left, right) => (
    String(left.created_at).localeCompare(String(right.created_at))
    || String(left.id).localeCompare(String(right.id))
  ));
}

export function AfterSaleConversation({
  requestId,
  viewerRole,
}: {
  requestId: string;
  viewerRole: AfterSaleConversationRole;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ApiAfterSaleMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempts] = useState(createActionIdempotencyStore);
  const generation = useRef(0);
  const conversationRegionId = useId();
  const composerHelpId = useId();

  const markRead = useCallback(async (messages: ApiAfterSaleMessage[]) => {
    const latest = orderedMessages(messages).at(-1);
    if (!latest) return;
    try {
      const result = await markAfterSaleConversationRead(requestId, viewerRole, latest.id);
      setUnreadCount(result.unread_count);
    } catch {
      setNotice("消息已显示，但已读状态暂未同步；稍后会自动恢复。");
    }
  }, [requestId, viewerRole]);

  const load = useCallback(async (cursor: string | null = null) => {
    const currentGeneration = ++generation.current;
    if (cursor) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      const page = await listAfterSaleConversation(requestId, viewerRole, { cursor, limit:30 });
      if (currentGeneration !== generation.current) return;
      setItems(current => {
        const merged = cursor
          ? [...current, ...page.items.filter(item => !current.some(existing => existing.id === item.id))]
          : page.items;
        return orderedMessages(merged);
      });
      setNextCursor(page.next_cursor || null);
      setUnreadCount(page.unread_count);
      if (!cursor) void markRead(page.items);
    } catch (loadError) {
      if (currentGeneration !== generation.current) return;
      setError(formatApiErrorMessage(describeApiError(loadError, "售后沟通暂时无法读取")));
    } finally {
      if (currentGeneration === generation.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [markRead, requestId, viewerRole]);

  const send = async () => {
    const messageBody = body.trim();
    if (!messageBody || sending) return;
    const input = { body:messageBody, audience:"participants" as const };
    const attempt = attempts.begin("after_sale_message", requestId, input);
    setSending(true);
    setNotice("");
    try {
      const created = await sendAfterSaleMessage(requestId, viewerRole, {
        ...input,
        idempotencyKey:attempt.idempotencyKey,
      });
      attempts.complete(attempt);
      setItems(current => orderedMessages([
        ...current.filter(item => item.id !== created.id),
        created,
      ]));
      setBody("");
      setNotice("消息已发送；重复点击或网络重试不会产生重复消息。");
      await markRead([created]);
    } catch (sendError) {
      const failure = describeApiError(sendError, "售后消息发送失败");
      const message = formatApiErrorMessage(failure);
      setNotice(
        isApiMutationOutcomeUncertain(failure) && failure.recoveryAction === "retry"
          ? `${message}；草稿已保留，再次发送会核对原消息`
          : message,
      );
    } finally {
      setSending(false);
    }
  };

  const visibleItems = useMemo(() => orderedMessages(items), [items]);

  return (
    <section className="mt-3 overflow-hidden rounded-[15px] bg-white ring-1 ring-slate-200" aria-label="售后沟通">
      <button
        type="button"
        onClick={() => {
          if (!open && !items.length && !loading) void load();
          setOpen(value => !value);
        }}
        aria-expanded={open}
        aria-controls={conversationRegionId}
        className="flex min-h-11 w-full items-center gap-2.5 px-3 text-left"
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[11px] bg-indigo-50 text-indigo-700">
          <MessageCircleMore size={15} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[10px] font-extrabold text-slate-800">
            售后沟通
            {unreadCount > 0 && (
              <span className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[8px] text-white">
                {unreadCount} 条未读
              </span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-1 text-[9px] font-medium text-slate-600">
            <LockKeyhole size={9} />仅售后参与方可见
          </span>
        </span>
        {open ? <ChevronUp size={14} className="text-slate-400" /> : <ChevronDown size={14} className="text-slate-400" />}
      </button>

      {open && (
        <div
          id={conversationRegionId}
          role="region"
          aria-label="售后沟通记录与回复"
          aria-busy={loading || loadingMore || sending}
          className="border-t border-slate-100 px-3 pb-3"
        >
          {loading ? (
            <div role="status" className="flex items-center justify-center gap-2 py-10 text-[10px] font-bold text-slate-400">
              <Loader2 size={14} className="animate-spin" />正在建立安全会话
            </div>
          ) : error ? (
            <div role="alert" className="mt-3 rounded-[12px] bg-rose-50 px-3 py-4 text-center text-[10px] font-bold text-rose-700">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-2 inline-flex h-8 items-center justify-center gap-2 rounded-[10px] bg-white px-3 ring-1 ring-rose-200"
              >
                <RefreshCw size={13} />重新读取会话
              </button>
            </div>
          ) : (
            <>
              {nextCursor && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void load(nextCursor)}
                  className="mt-2 flex h-8 w-full items-center justify-center gap-1.5 text-[9px] font-bold text-indigo-600 disabled:opacity-50"
                >
                  {loadingMore && <Loader2 size={11} className="animate-spin" />}查看更早消息
                </button>
              )}
              <div
                role="log"
                aria-live="polite"
                aria-relevant="additions text"
                aria-label="售后消息"
                className="relative max-h-52 space-y-3 overflow-y-auto py-3 pr-1 scrollbar-hide"
              >
                {visibleItems.length === 0 ? (
                  <div className="rounded-[12px] bg-slate-50 px-3 py-5 text-center text-[9px] leading-5 text-slate-500">
                    这里会保留买家、商家与平台公开回复。处理备注和支付渠道原始数据不会出现在会话中。
                  </div>
                ) : visibleItems.map(message => {
                  const own = message.sender_role === viewerRole;
                  return (
                    <article key={message.id} className="relative flex gap-2.5">
                      <span
                        className={`relative z-10 mt-1 h-2 w-2 flex-shrink-0 rounded-full ring-2 ring-white ${
                          message.sender_role === "consumer"
                            ? "bg-blue-600"
                            : message.sender_role === "merchant" ? "bg-indigo-600" : "bg-emerald-500"
                        }`}
                      />
                      <div className={`min-w-0 flex-1 rounded-[12px] px-3 py-2.5 ${own ? "bg-indigo-50" : "bg-slate-50"}`}>
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-[9px] text-slate-700">
                            {ROLE_LABELS[message.sender_role]}{own ? " · 我" : ""}
                          </strong>
                          <time className="text-[8px] font-medium text-slate-600">{formatMessageTime(message.created_at)}</time>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap break-words text-[10px] leading-5 text-slate-700">
                          {message.body}
                        </p>
                        {message.attachments.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {message.attachments.map((attachment, index) => (
                              <p key={`${attachment.file_name}-${index}`} className="rounded-[12px] bg-white px-2 py-1 text-[8px] text-slate-500">
                                图片证据 · {attachment.file_name} · 已安全归档
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
              <div className="rounded-[13px] bg-slate-50 p-2 ring-1 ring-slate-200">
                <textarea
                  value={body}
                  onChange={event => setBody(event.target.value)}
                  maxLength={1000}
                  aria-label={viewerRole === "consumer" ? "补充售后问题或询问处理进度" : "回复售后参与方"}
                  aria-describedby={composerHelpId}
                  placeholder={viewerRole === "consumer" ? "补充问题或询问处理进度" : "回复买家；内部处理信息请不要写在这里"}
                  className="h-16 w-full resize-none bg-transparent px-1 text-[10px] leading-5 text-slate-800 outline-none placeholder:text-slate-400"
                />
                <div className="flex items-center justify-between gap-2">
                  <span id={composerHelpId} className="text-[8px] font-medium text-slate-600">{body.length}/1000 · 公开给售后参与方</span>
                  <button
                    type="button"
                    disabled={sending || !body.trim()}
                    onClick={() => void send()}
                    className="flex h-8 items-center gap-1.5 rounded-[10px] bg-slate-950 px-3 text-[9px] font-extrabold text-white disabled:bg-slate-200 disabled:text-slate-400"
                  >
                    {sending ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                    发送
                  </button>
                </div>
              </div>
            </>
          )}
          {notice && (
            <p role="status" aria-live="polite" className="mt-2 rounded-[10px] bg-slate-100 px-2.5 py-2 text-[8px] leading-4 text-slate-600">
              {notice}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
