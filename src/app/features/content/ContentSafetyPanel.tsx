import { useCallback, useEffect, useRef, useState } from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router";
import { ArrowLeft, MessageSquareText, ShieldAlert } from "lucide-react";

import { listContentSafetyCases, listContentSafetyEvents, moderateContentSafetyCase } from "./api";
import { ContentSafetyCaseDetail, ContentSafetyCaseList, ContentSafetyFilters } from "./ContentSafetySections";
import { OrderReviewModerationTab } from "./OrderReviewModerationTab";
import type { ContentCaseItem, ContentCaseQueue, ContentCaseResourceFilter, ContentModerationAction, ContentModerationEvent } from "./types";
import { ManagementSplitView } from "../management/ManagementSplitView";

type Notice = { kind: "status" | "error"; message: string };
type Intent = { signature: string; key: string };
type ContentWorkspaceTab = "cases" | "reviews";

function dedupe<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const map = new Map(current.map(item => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}

function resolveWorkspaceTab(search: string): ContentWorkspaceTab {
  return new URLSearchParams(search).get("tab") === "reviews" ? "reviews" : "cases";
}

export function ContentSafetyPanel({ canModerate }: { canModerate: boolean }) {
  const inRouter = useInRouterContext();
  return inRouter
    ? <ContentSafetyPanelInRouter canModerate={canModerate} />
    : <ContentSafetyPanelInner canModerate={canModerate} locationSearch={typeof window === "undefined" ? "" : window.location.search} />;
}

function ContentSafetyPanelInRouter({ canModerate }: { canModerate: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const syncUrlTab = useCallback((next: ContentWorkspaceTab) => {
    const params = new URLSearchParams(location.search);
    if (next === "reviews") params.set("tab", "reviews");
    else params.delete("tab");
    const searchStr = params.toString();
    navigate({ pathname: location.pathname, search: searchStr ? `?${searchStr}` : "", hash: location.hash }, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  return <ContentSafetyPanelInner canModerate={canModerate} locationSearch={location.search} onSyncUrlTab={syncUrlTab} />;
}

function ContentSafetyPanelInner({
  canModerate,
  locationSearch,
  onSyncUrlTab,
}: {
  canModerate: boolean;
  locationSearch: string;
  onSyncUrlTab?: (next: ContentWorkspaceTab) => void;
}) {
  const [workspaceTab, setWorkspaceTab] = useState<ContentWorkspaceTab>(() => resolveWorkspaceTab(locationSearch));
  const [prevSearch, setPrevSearch] = useState(locationSearch);
  if (prevSearch !== locationSearch) {
    setPrevSearch(locationSearch);
    setWorkspaceTab(resolveWorkspaceTab(locationSearch));
  }
  const [queue, setQueue] = useState<ContentCaseQueue>("reported");
  const [resourceType, setResourceType] = useState<ContentCaseResourceFilter>("all");
  const [items, setItems] = useState<ContentCaseItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [continuationError, setContinuationError] = useState("");
  const [selected, setSelected] = useState<ContentCaseItem | null>(null);
  const [events, setEvents] = useState<ContentModerationEvent[]>([]);
  const [eventCursor, setEventCursor] = useState<string | null>(null);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsLoadingMore, setEventsLoadingMore] = useState(false);
  const [eventError, setEventError] = useState("");
  const [eventContinuationError, setEventContinuationError] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const caseRevision = useRef(0);
  const eventRevision = useRef(0);
  const intentRef = useRef<Intent | null>(null);

  const loadCases = useCallback(async (nextCursor: string | null = null, append = false) => {
    const revision = ++caseRevision.current;
    if (append) {
      setLoadingMore(true);
      setContinuationError("");
    } else {
      setLoading(true);
      setError("");
      setContinuationError("");
    }
    try {
      const page = await listContentSafetyCases({ queue, type: resourceType, cursor: nextCursor || undefined, limit: 20 });
      if (revision !== caseRevision.current) return;
      setItems(current => (append ? dedupe(current, page.items) : page.items));
      setCursor(page.next_cursor);
    } catch (loadError) {
      if (revision !== caseRevision.current) return;
      const message = loadError instanceof Error ? loadError.message : "内容安全案件读取失败";
      if (append) setContinuationError(message);
      else {
        setItems([]);
        setCursor(null);
        setError(message);
      }
    } finally {
      if (revision === caseRevision.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [queue, resourceType]);

  const loadEvents = useCallback(async (item: ContentCaseItem, nextCursor: string | null = null, append = false) => {
    const revision = ++eventRevision.current;
    if (append) {
      setEventsLoadingMore(true);
      setEventContinuationError("");
    } else {
      setEventsLoading(true);
      setEventError("");
      setEventContinuationError("");
    }
    try {
      const page = await listContentSafetyEvents(item.resource_type, item.resource_id, { cursor: nextCursor || undefined, limit: 20 });
      if (revision !== eventRevision.current) return;
      setEvents(current => (append ? dedupe(current, page.items) : page.items));
      setEventCursor(page.next_cursor);
    } catch (loadError) {
      if (revision !== eventRevision.current) return;
      const message = loadError instanceof Error ? loadError.message : "内容治理事件读取失败";
      if (append) setEventContinuationError(message);
      else {
        setEvents([]);
        setEventCursor(null);
        setEventError(message);
      }
    } finally {
      if (revision === eventRevision.current) {
        setEventsLoading(false);
        setEventsLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    if (workspaceTab !== "cases") return;
    const timer = window.setTimeout(() => {
      setSelected(null);
      setEvents([]);
      setNotice(null);
      void loadCases();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCases, workspaceTab]);

  const choose = (item: ContentCaseItem) => {
    setSelected(item);
    setReason("");
    setNotice(null);
    setEvents([]);
    setEventCursor(null);
    void loadEvents(item);
  };

  const refreshAfterReceipt = async (item: ContentCaseItem) => {
    const nextCaseRevision = ++caseRevision.current;
    const nextEventRevision = ++eventRevision.current;
    setLoading(true);
    setEventsLoading(true);
    setError("");
    setEventError("");
    try {
      const [casePage, eventPage] = await Promise.all([
        listContentSafetyCases({ queue, type: resourceType, limit: 20 }),
        listContentSafetyEvents(item.resource_type, item.resource_id, { limit: 20 }),
      ]);
      if (nextCaseRevision !== caseRevision.current || nextEventRevision !== eventRevision.current) return false;
      setItems(casePage.items);
      setCursor(casePage.next_cursor);
      setEvents(eventPage.items);
      setEventCursor(eventPage.next_cursor);
      setSelected(casePage.items.find(row => row.id === item.id) || null);
      return true;
    } catch (refreshError) {
      if (nextCaseRevision === caseRevision.current && nextEventRevision === eventRevision.current) {
        setNotice({ kind: "error", message: `处理结果已保存，但刷新列表失败：${refreshError instanceof Error ? refreshError.message : "请稍后手动刷新"}` });
      }
      return false;
    } finally {
      if (nextCaseRevision === caseRevision.current) setLoading(false);
      if (nextEventRevision === eventRevision.current) setEventsLoading(false);
    }
  };

  const moderate = async (action: ContentModerationAction) => {
    if (!selected || !canModerate || busy || reason.trim().length < 4) return;
    if (action !== "start_review" && !window.confirm("确认提交这项内容治理决定吗？提交后将存档记录且无法撤销。")) return;
    const normalizedReason = reason.trim();
    const reportId = ["start_review", "hide", "dismiss"].includes(action) ? selected.id : null;
    const appealId = ["restore", "appeal_reject"].includes(action) ? selected.pending_appeal_id : null;
    const signature = JSON.stringify({ resourceType: selected.resource_type, resourceId: selected.resource_id, action, reason: normalizedReason, reportId, appealId });
    if (intentRef.current?.signature !== signature) intentRef.current = { signature, key: crypto.randomUUID() };
    const key = intentRef.current.key;
    setBusy(true);
    setNotice({ kind: "status", message: "正在提交内容治理决定" });
    try {
      await moderateContentSafetyCase(selected.resource_type, selected.resource_id, { action, reason: normalizedReason, report_id: reportId, appeal_id: appealId }, key);
      intentRef.current = null;
      const refreshed = await refreshAfterReceipt(selected);
      if (refreshed) {
        setReason("");
        setNotice({ kind: "status", message: "处理结果已保存，案件列表与处理记录已刷新" });
      }
    } catch (mutationError) {
      setNotice({ kind: "error", message: mutationError instanceof Error ? mutationError.message : "提交失败，请重试（相同操作重复提交不会重复执行）" });
    } finally {
      setBusy(false);
    }
  };

  const switchWorkspaceTab = (next: "cases" | "reviews") => {
    setWorkspaceTab(next);
    if (onSyncUrlTab) {
      onSyncUrlTab(next);
      return;
    }
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        if (next === "reviews") url.searchParams.set("tab", "reviews");
        else url.searchParams.delete("tab");
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      } catch { /* ignore history sync failure in non-standard environments */ }
    }
  };

  return (
    <div data-console-layout="flush" className="space-y-4" aria-busy={workspaceTab === "cases" && (loading || loadingMore || eventsLoading || eventsLoadingMore || busy)}>
      <div role="tablist" aria-label="内容治理工作区" className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === "cases"}
          onClick={() => switchWorkspaceTab("cases")}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-[13px] transition ${workspaceTab === "cases" ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
        >
          <ShieldAlert size={14} aria-hidden="true" />
          举报与申诉案件
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === "reviews"}
          onClick={() => switchWorkspaceTab("reviews")}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-[13px] transition ${workspaceTab === "reviews" ? "bg-slate-900 font-semibold text-white shadow-sm" : "font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
        >
          <MessageSquareText size={14} aria-hidden="true" />
          买家商品评价审核
        </button>
      </div>

      {workspaceTab === "reviews" ? (
        <OrderReviewModerationTab canModerate={canModerate} />
      ) : (
        <>
          <ContentSafetyFilters
            queue={queue}
            resourceType={resourceType}
            onQueueChange={value => {
              caseRevision.current++;
              setQueue(value);
            }}
            onTypeChange={value => {
              caseRevision.current++;
              setResourceType(value);
            }}
            onRefresh={() => void loadCases()}
          />
          <ManagementSplitView
            detailKey={selected?.id ?? null}
            detailTitle="案件详情与治理"
            onCloseDetail={() => {
              eventRevision.current++;
              setSelected(null);
              setNotice(null);
            }}
            notice={notice}
            list={
              <ContentSafetyCaseList
                queue={queue}
                items={items}
                selectedId={selected?.id ?? null}
                loading={loading}
                loadingMore={loadingMore}
                error={error}
                continuationError={continuationError}
                hasMore={Boolean(cursor)}
                onSelect={choose}
                onRetry={() => void loadCases()}
                onLoadMore={() => void loadCases(cursor, true)}
              />
            }
            detail={
              selected ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => {
                      eventRevision.current++;
                      setSelected(null);
                      setNotice(null);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
                  >
                    <ArrowLeft size={13} aria-hidden="true" />
                    返回案件队列
                  </button>
                  <ContentSafetyCaseDetail
                    item={selected}
                    events={events}
                    eventsLoading={eventsLoading}
                    eventsLoadingMore={eventsLoadingMore}
                    eventError={eventError}
                    eventContinuationError={eventContinuationError}
                    eventsHasMore={Boolean(eventCursor)}
                    reason={reason}
                    busy={busy}
                    canModerate={canModerate}
                    onReasonChange={value => {
                      setReason(value);
                      if (intentRef.current) intentRef.current = null;
                    }}
                    onAction={action => void moderate(action)}
                    onRetryEvents={() => void loadEvents(selected)}
                    onLoadMoreEvents={() => void loadEvents(selected, eventCursor, true)}
                  />
                </div>
              ) : null
            }
          />
        </>
      )}
    </div>
  );
}

