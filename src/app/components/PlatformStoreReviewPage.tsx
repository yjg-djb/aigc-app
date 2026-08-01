import { useCallback, useRef, useState } from "react";
import { Ban, CheckCircle2, ChevronLeft, Clock3, Loader2, RotateCcw, ShieldCheck, Store, XCircle } from "lucide-react";
import {
  getStoreGovernanceDetail,
  listStoreGovernanceHistory,
  listStoreGovernanceQueue,
  reviewStoreApplication,
  type StoreApplication,
  type StoreApplicationStatus,
  type StoreGovernanceEvent,
  type StoreQualificationQueue,
  updateStoreQualification,
} from "../services/api";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { useAsyncLoad } from "../hooks/useAsyncLoad";

type Queue = "pending" | "active" | "expiring" | "expired" | "disabled" | "rejected";
type QualificationState = "current" | "expiring" | "expired" | "missing";

const STATUS_LABELS: Record<StoreApplicationStatus, string> = { draft:"草稿", pending:"待审核", active:"已通过", rejected:"已驳回", disabled:"已停用" };
const QUEUES: ReadonlyArray<{ id: Queue; label: string }> = [
  { id:"pending", label:"待审核" }, { id:"active", label:"营业中" }, { id:"expiring", label:"即将到期" },
  { id:"expired", label:"已过期" }, { id:"disabled", label:"已停用" }, { id:"rejected", label:"已驳回" },
];
const ACTION_LABELS: Record<StoreGovernanceEvent["action"], string> = {
  approve:"审核通过", reject:"驳回申请", disable:"停用店铺", restore:"恢复营业", qualification_update:"更新资质",
};

function isoInDays(days: number) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

const DEMO_STORES: StoreApplication[] = [
  { id:"demo-store-pending", name:"MORII 共创商店", slug:"morii", store_type:"creator", status:"pending", description:"面向独立设计师的模块化生活方式商品共创店铺。", application:{ entity_type:"company", entity_name:"森里创意设计有限公司", contact_name:"林澄", contact_phone:"13800001231", product_categories:["家居", "配饰"] }, qualification_type:"营业执照", qualification_number:"91310000MORII2026", qualification_expires_at:isoInDays(360), submitted_at:isoInDays(-1), updated_at:isoInDays(-1) },
  { id:"demo-store-current", name:"IDO LAB 店铺", slug:"ido-lab", store_type:"brand", status:"active", description:"提供可替换拼片、滚边和个人编号的定制服饰。", application:{ entity_type:"company", entity_name:"上海享你所想科技有限公司", contact_name:"陈屿", contact_phone:"13800001001", product_categories:["服饰", "配饰"] }, qualification_type:"营业执照", qualification_number:"91310000IDOLAB26", qualification_expires_at:isoInDays(210), submitted_at:isoInDays(-90), reviewed_at:isoInDays(-88), updated_at:isoInDays(-88) },
  { id:"demo-store-expiring", name:"NOVA 设计商店", slug:"nova", store_type:"creator", status:"active", description:"聚焦轻量结构与数字制造的设计师商品店铺。", application:{ entity_type:"individual", entity_name:"周宁设计工作室", contact_name:"周宁", contact_phone:"13800001002", product_categories:["箱包", "家居"] }, qualification_type:"个体工商户营业执照", qualification_number:"92310000NOVA2026", qualification_expires_at:isoInDays(18), submitted_at:isoInDays(-120), reviewed_at:isoInDays(-118), updated_at:isoInDays(-20) },
  { id:"demo-store-expired", name:"LUMEN 材料商店", slug:"lumen", store_type:"merchant", status:"active", description:"提供可追溯材料包与小批量定制服务。", application:{ entity_type:"company", entity_name:"广州流明材料有限公司", contact_name:"许言", contact_phone:"13800001004", product_categories:["材料", "家居"] }, qualification_type:"营业执照", qualification_number:"91440100LUMEN026", qualification_expires_at:isoInDays(-3), submitted_at:isoInDays(-180), reviewed_at:isoInDays(-178), updated_at:isoInDays(-3) },
  { id:"demo-store-disabled", name:"ARC 联名商店", slug:"arc", store_type:"brand", status:"disabled", description:"品牌联名和限量制造商品店铺。", application:{ entity_type:"company", entity_name:"弧线品牌管理有限公司", contact_name:"王弋", contact_phone:"13800001005", product_categories:["服饰"] }, qualification_type:"营业执照", qualification_number:"91310100ARC20260", qualification_expires_at:isoInDays(120), suspension_reason:"联名授权文件复核未通过", suspended_at:isoInDays(-5), updated_at:isoInDays(-5) },
];

const DEMO_HISTORY: Record<string,StoreGovernanceEvent[]> = {
  "demo-store-pending":[],
  "demo-store-current":[{ id:"demo-event-approve",store_id:"demo-store-current",action:"approve",from_status:"pending",to_status:"active",reason:"主体与经营资料核验通过",created_at:isoInDays(-88) }],
  "demo-store-expiring":[{ id:"demo-event-qual",store_id:"demo-store-expiring",action:"qualification_update",from_status:"active",to_status:"active",reason:"年度资质复核通过",created_at:isoInDays(-347) },{ id:"demo-event-approve-2",store_id:"demo-store-expiring",action:"approve",from_status:"pending",to_status:"active",reason:"经营资料核验通过",created_at:isoInDays(-118) }],
  "demo-store-expired":[{ id:"demo-event-approve-3",store_id:"demo-store-expired",action:"approve",from_status:"pending",to_status:"active",reason:"初次审核通过",created_at:isoInDays(-178) }],
  "demo-store-disabled":[{ id:"demo-event-disable",store_id:"demo-store-disabled",action:"disable",from_status:"active",to_status:"disabled",reason:"联名授权文件复核未通过",created_at:isoInDays(-5) }],
};

function formatDate(value?: string | null, withTime = true) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", withTime ? { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" } : { year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date(value));
}

function qualificationState(item: Pick<StoreApplication,"qualification_expires_at" | "qualification_state">): QualificationState {
  if (["current","expiring","expired","missing"].includes(String(item.qualification_state))) {
    return item.qualification_state as QualificationState;
  }
  const expiresAt = Date.parse(String(item.qualification_expires_at || ""));
  if (!Number.isFinite(expiresAt)) return "missing";
  if (expiresAt <= Date.now()) return "expired";
  if (expiresAt <= Date.now() + 30 * 24 * 60 * 60 * 1000) return "expiring";
  return "current";
}

function qualificationLabel(state: QualificationState) {
  return state === "current" ? "资质有效" : state === "expiring" ? "30 天内到期" : state === "expired" ? "资质已过期" : "待补资质";
}

function queueRequest(queue: Queue): { status: StoreApplicationStatus; qualification?: StoreQualificationQueue } {
  if (queue === "expiring" || queue === "expired") return { status:"active", qualification:queue };
  return { status:queue };
}

function demoRows(queue: Queue) {
  const request = queueRequest(queue);
  return DEMO_STORES.filter(item => item.status === request.status && (!request.qualification || qualificationState(item) === request.qualification));
}

export function PlatformStoreReviewPage({ onBack, presentationDemo = false }: { onBack: () => void; presentationDemo?: boolean }) {
  const [queue, setQueue] = useState<Queue>("pending");
  const [items, setItems] = useState<StoreApplication[]>([]);
  const [selected, setSelected] = useState<StoreApplication | null>(null);
  const [reason, setReason] = useState("");
  const [qualificationType, setQualificationType] = useState("");
  const [qualificationNumber, setQualificationNumber] = useState("");
  const [qualificationExpiresAt, setQualificationExpiresAt] = useState("");
  const [qualificationReason, setQualificationReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [historyItems, setHistoryItems] = useState<StoreGovernanceEvent[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [busy, setBusy] = useState(false);
  const [qualificationBusy, setQualificationBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const actionKeyRef = useRef<{ decision: "approve" | "reject" | "disable" | "restore"; key: string } | null>(null);
  const qualificationKeyRef = useRef<{ signature: string; key: string } | null>(null);
  const detailRequestRef = useRef(0);

  const populateQualificationForm = (item: StoreApplication) => {
    setQualificationType(item.qualification_type || "");
    setQualificationNumber(item.qualification_number || "");
    setQualificationExpiresAt(item.qualification_expires_at?.slice(0,10) || "");
    setQualificationReason("");
    qualificationKeyRef.current=null;
  };

  const syncQueueItem = (updated: StoreApplication) => {
    const request=queueRequest(queue);
    const matches=updated.status === request.status
      && (!request.qualification || qualificationState(updated) === request.qualification);
    setItems(current => matches
      ? current.map(item => item.id === updated.id ? {
        ...item,
        name:updated.name,
        slug:updated.slug,
        store_type:updated.store_type,
        logo_url:updated.logo_url,
        description:updated.description,
        status:updated.status,
        submitted_at:updated.submitted_at,
        qualification_expires_at:updated.qualification_expires_at,
        qualification_state:qualificationState(updated),
        updated_at:updated.updated_at,
      } : item)
      : current.filter(item => item.id !== updated.id));
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    setHasMore(false);
    setNextCursor(null);
    try {
      const request = queueRequest(queue);
      const page=presentationDemo
        ? { items:demoRows(queue),has_more:false,next_cursor:null }
        : await listStoreGovernanceQueue(request.status,request.qualification,{ limit:20 });
      setItems(page.items);
      setHasMore(page.has_more);
      setNextCursor(page.next_cursor);
    } catch (error) {
      setLoadError(formatApiErrorMessage(describeApiError(error, "无法读取商家治理队列")));
    } finally {
      setLoading(false);
    }
  }, [presentationDemo, queue]);

  useAsyncLoad(load);

  const loadMore = async () => {
    if (presentationDemo || loadingMore || !hasMore || !nextCursor) return;
    setLoadingMore(true);
    setLoadError("");
    try {
      const request=queueRequest(queue);
      const page=await listStoreGovernanceQueue(request.status,request.qualification,{ cursor:nextCursor,limit:20 });
      setItems(current => [...current,...page.items.filter(item => !current.some(existing => existing.id === item.id))]);
      setHasMore(page.has_more);
      setNextCursor(page.next_cursor);
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error,"无法继续读取商家治理队列")));
    } finally {
      setLoadingMore(false);
    }
  };

  const openStore = async (item: StoreApplication) => {
    const requestId=detailRequestRef.current + 1;
    detailRequestRef.current=requestId;
    setSelected(item);
    setReason("");
    setDetailError("");
    setHistoryError("");
    setHistoryItems([]);
    setHistoryCursor(null);
    setHistoryHasMore(false);
    if (presentationDemo) {
      setDetailLoading(false);
      setHistoryLoading(false);
      populateQualificationForm(item);
      setHistoryItems(DEMO_HISTORY[item.id] || []);
      return;
    }
    setDetailLoading(true);
    setHistoryLoading(true);
    const [detailResult,historyResult]=await Promise.allSettled([
        getStoreGovernanceDetail(item.id),
        listStoreGovernanceHistory(item.id,{ limit:20 }),
      ]);
    if (detailRequestRef.current !== requestId) return;
    if (detailResult.status === "fulfilled") {
      setSelected(detailResult.value);
      populateQualificationForm(detailResult.value);
    } else {
      setDetailError(formatApiErrorMessage(describeApiError(detailResult.reason,"无法读取商家治理详情")));
    }
    if (historyResult.status === "fulfilled") {
      setHistoryItems(historyResult.value.items);
      setHistoryCursor(historyResult.value.next_cursor);
      setHistoryHasMore(historyResult.value.has_more);
    } else {
      setHistoryError(formatApiErrorMessage(describeApiError(historyResult.reason,"治理历史暂时无法读取")));
    }
    setDetailLoading(false);
    setHistoryLoading(false);
  };

  const closeStore = () => {
    detailRequestRef.current += 1;
    setSelected(null);
    setDetailLoading(false);
    setDetailError("");
    setHistoryItems([]);
    setHistoryLoading(false);
    setHistoryError("");
  };

  const refreshHistory = async (storeId: string) => {
    if (presentationDemo) return;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const page=await listStoreGovernanceHistory(storeId,{ limit:20 });
      setHistoryItems(page.items);
      setHistoryCursor(page.next_cursor);
      setHistoryHasMore(page.has_more);
    } catch (error) {
      setHistoryError(formatApiErrorMessage(describeApiError(error,"治理历史刷新失败")));
    } finally {
      setHistoryLoading(false);
    }
  };

  const loadMoreHistory = async () => {
    if (!selected || presentationDemo || historyLoading || !historyHasMore || !historyCursor) return;
    const storeId=selected.id;
    const requestId=detailRequestRef.current;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const page=await listStoreGovernanceHistory(storeId,{ cursor:historyCursor,limit:20 });
      if (detailRequestRef.current !== requestId) return;
      setHistoryItems(current => [...current,...page.items.filter(item => !current.some(existing => existing.id === item.id))]);
      setHistoryCursor(page.next_cursor);
      setHistoryHasMore(page.has_more);
    } catch (error) {
      setHistoryError(formatApiErrorMessage(describeApiError(error,"无法继续读取治理历史")));
    } finally {
      setHistoryLoading(false);
    }
  };

  const review = async (decision: "approve" | "reject" | "disable" | "restore") => {
    if (!selected || busy) return;
    if (decision === "disable" && !window.confirm(`确定停用“${selected.name}”吗？停用后店铺商品将不再对外销售。`)) return;
    if (decision === "restore" && !window.confirm(`确定恢复“${selected.name}”营业吗？`)) return;
    const actionKey = actionKeyRef.current?.decision === decision ? actionKeyRef.current.key : crypto.randomUUID();
    actionKeyRef.current = { decision, key:actionKey };
    setBusy(true);
    setNotice("");
    try {
      const now=new Date().toISOString();
      const nextStatus: StoreApplicationStatus=decision === "approve" || decision === "restore" ? "active" : decision === "disable" ? "disabled" : "rejected";
      const updated=presentationDemo ? {
        ...selected,
        status:nextStatus,
        rejection_reason:decision === "reject" ? reason.trim() : null,
        suspension_reason:decision === "disable" ? reason.trim() : decision === "restore" ? null : selected.suspension_reason,
        updated_at:now,
      } : await reviewStoreApplication(selected.id,decision,reason.trim(),actionKey);
      if (presentationDemo) {
        const event: StoreGovernanceEvent={ id:crypto.randomUUID(),store_id:selected.id,action:decision,from_status:selected.status,to_status:nextStatus,reason:reason.trim(),created_at:now };
        setHistoryItems(current => [event,...current]);
      } else await refreshHistory(updated.id);
      setSelected(updated);
      syncQueueItem(updated);
      setNotice(decision === "approve" ? "店铺已审核通过并通知申请人" : decision === "reject" ? "修改意见已发送给申请人" : decision === "disable" ? "店铺已停用，治理记录已留痕" : "店铺已恢复营业，治理记录已留痕");
      setReason("");
      actionKeyRef.current = null;
    } catch (error) {
      const failure = describeApiError(error, "审核操作失败");
      setNotice(formatApiErrorMessage(failure));
      if (!failure.retryable) actionKeyRef.current = null;
      if (failure.recoveryAction === "refresh") {
        closeStore();
        await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const saveQualification = async () => {
    if (!selected || qualificationBusy) return;
    const input = { qualification_type:qualificationType.trim(), qualification_number:qualificationNumber.trim(), qualification_expires_at:new Date(`${qualificationExpiresAt}T23:59:59`).toISOString(), reason:qualificationReason.trim() };
    if (Date.parse(input.qualification_expires_at) <= Date.now()) {
      setNotice("资质到期日必须晚于今天");
      return;
    }
    const signature = JSON.stringify(input);
    const key = qualificationKeyRef.current?.signature === signature ? qualificationKeyRef.current.key : crypto.randomUUID();
    qualificationKeyRef.current = { signature, key };
    setQualificationBusy(true);
    setNotice("");
    try {
      let updated: StoreApplication;
      if (presentationDemo) {
        const now = new Date().toISOString();
        const event: StoreGovernanceEvent = { id:crypto.randomUUID(), store_id:selected.id, action:"qualification_update", from_status:selected.status, to_status:selected.status, reason:input.reason, created_at:now };
        updated = { ...selected, ...input, qualification_verified_at:now, updated_at:now };
        setHistoryItems(current => [event,...current]);
      } else updated = await updateStoreQualification(selected.id, input, key);
      if (!presentationDemo) await refreshHistory(updated.id);
      setSelected(updated);
      syncQueueItem(updated);
      setQualificationReason("");
      qualificationKeyRef.current = null;
      setNotice("资质信息已更新，治理历史已留痕");
    } catch (error) {
      const failure = describeApiError(error, "资质更新失败");
      setNotice(formatApiErrorMessage(failure));
      if (!failure.retryable) qualificationKeyRef.current = null;
    } finally {
      setQualificationBusy(false);
    }
  };

  const qualificationValid = qualificationType.trim().length >= 2 && qualificationNumber.trim().length >= 4 && qualificationReason.trim().length >= 4 && Boolean(qualificationExpiresAt);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FB]">
      <header className="flex flex-shrink-0 items-center justify-between px-5 pb-3 pt-11">
        <button onClick={selected ? closeStore : onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-slate-200" aria-label={selected ? "返回商家列表" : "返回平台总览"}><ChevronLeft size={18} /></button>
        <div className="text-center"><h1 className="text-[18px] font-extrabold text-slate-950">平台商家治理</h1><p className="text-[10px] text-slate-400">审核 · 资质 · 停用与恢复历史</p></div>
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-50 text-indigo-600"><ShieldCheck size={17} /></div>
      </header>

      <main className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-8 scrollbar-hide">
        {!selected && (
          <>
            <div className="flex gap-2 overflow-x-auto rounded-[16px] bg-white p-1 ring-1 ring-slate-100 scrollbar-hide">
              {QUEUES.map(item => <button key={item.id} onClick={() => { setQueue(item.id); actionKeyRef.current = null; }} className={`h-9 flex-shrink-0 rounded-[12px] px-3 text-[11px] font-extrabold ${queue === item.id ? "bg-slate-950 text-white" : "text-slate-500"}`}>{item.label}</button>)}
            </div>

            {loading ? <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取商家治理队列</div> : loadError ? (
              <div role="alert" className="rounded-[22px] bg-white px-5 py-12 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold leading-5 text-rose-700">{loadError}</p><button onClick={() => void load()} className="mt-4 h-10 rounded-[12px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重新加载</button></div>
            ) : items.length === 0 ? (
              <div className="rounded-[22px] bg-white py-16 text-center ring-1 ring-slate-100"><Store size={28} className="mx-auto mb-3 text-slate-300" /><p className="text-[13px] font-extrabold text-slate-700">{queue === "pending" ? "当前没有待审核申请" : `当前没有${QUEUES.find(item => item.id === queue)?.label}店铺`}</p></div>
            ) : (
              <div className="space-y-3">
                {items.map(item => {
                  const state = qualificationState(item);
                  return <button key={item.id} onClick={() => void openStore(item)} className="w-full rounded-[20px] bg-white p-4 text-left shadow-sm ring-1 ring-slate-100">
                    <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="truncate text-[14px] font-extrabold text-slate-950">{item.name}</h2><p className="mt-1 text-[10px] text-slate-400">{item.store_type === "brand" ? "品牌店铺" : item.store_type === "creator" ? "设计师店铺" : "综合店铺"} · {formatDate(item.submitted_at)}</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${state === "current" ? "bg-emerald-50 text-emerald-700" : state === "expiring" ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"}`}>{qualificationLabel(state)}</span></div>
                    <p className="mt-3 line-clamp-2 text-[11px] leading-5 text-slate-500">{item.description}</p>
                    <p className="mt-2 text-[10px] font-bold text-slate-400">{STATUS_LABELS[item.status]} · 有效期至 {formatDate(item.qualification_expires_at, false)}</p>
                  </button>;
                })}
                {hasMore && <button disabled={loadingMore} onClick={() => void loadMore()} aria-label={`加载更多商家（已显示 ${items.length}）`} className="flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-white text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{loadingMore && <Loader2 size={14} className="animate-spin" />}加载更多商家</button>}
              </div>
            )}
          </>
        )}

        {selected && detailLoading && <div className="flex items-center justify-center gap-2 py-20 text-[12px] font-bold text-slate-400"><Loader2 size={17} className="animate-spin" />正在读取单店审核资料与治理历史</div>}
        {selected && !detailLoading && detailError && <div role="alert" className="rounded-[22px] bg-white px-5 py-12 text-center ring-1 ring-rose-100"><p className="text-[12px] font-bold leading-5 text-rose-700">{detailError}</p><button onClick={() => void openStore(selected)} className="mt-4 h-10 rounded-[12px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">重新加载单店详情</button></div>}
        {selected && !detailLoading && !detailError && (
          <>
            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-center justify-between"><h2 className="text-[17px] font-extrabold text-slate-950">{selected.name}</h2><span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-extrabold text-amber-700">{STATUS_LABELS[selected.status]}</span></div>
              <p className="mt-3 text-[11px] leading-5 text-slate-600">{selected.description}</p>
              {qualificationState(selected) === "expired" && <p role="alert" className="mt-3 rounded-[13px] bg-red-50 px-3 py-2.5 text-[10px] leading-4 text-red-700">资质已过期：商家商品、模板、履约和新订单权限已由服务端暂停。更新有效资质后才能恢复经营。</p>}
              {selected.status === "rejected" && selected.rejection_reason && <p className="mt-3 rounded-[13px] bg-amber-50 px-3 py-2.5 text-[10px] leading-4 text-amber-800">最近驳回原因：{selected.rejection_reason}</p>}
            </section>
            <section className="rounded-[22px] bg-white p-4 text-[11px] leading-6 text-slate-600 shadow-sm ring-1 ring-slate-100">
              <h3 className="mb-2 text-[14px] font-extrabold text-slate-900">申请资料</h3>
              <p><strong>主体类型：</strong>{selected.application?.entity_type === "company" ? "企业" : "个人"}</p><p><strong>主体名称：</strong>{selected.application?.entity_name || "--"}</p><p><strong>联系人：</strong>{selected.application?.contact_name || "--"}</p><p><strong>联系电话：</strong>{selected.application?.contact_phone || "--"}</p><p><strong>主营品类：</strong>{selected.application?.product_categories?.join("、") || "--"}</p><p><strong>提交时间：</strong>{formatDate(selected.submitted_at)}</p>
            </section>

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-center justify-between"><div><h3 className="text-[14px] font-extrabold text-slate-900">资质生命周期</h3><p className="mt-1 text-[10px] text-slate-400">到期前 30 天进入提醒队列；过期后权限自动暂停</p></div><span className={`rounded-full px-2 py-1 text-[9px] font-extrabold ${qualificationState(selected) === "current" ? "bg-emerald-50 text-emerald-700" : qualificationState(selected) === "expiring" ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"}`}>{qualificationLabel(qualificationState(selected))}</span></div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <input value={qualificationType} onChange={event => { setQualificationType(event.target.value); qualificationKeyRef.current = null; }} placeholder="资质类型" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
                <input type="date" value={qualificationExpiresAt} onChange={event => { setQualificationExpiresAt(event.target.value); qualificationKeyRef.current = null; }} aria-label="资质到期日期" className="h-11 rounded-[14px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
              </div>
              <input value={qualificationNumber} onChange={event => { setQualificationNumber(event.target.value); qualificationKeyRef.current = null; }} placeholder="资质编号" className="mt-2 h-11 w-full rounded-[14px] bg-slate-50 px-3 text-[11px] outline-none ring-1 ring-slate-200" />
              <textarea value={qualificationReason} onChange={event => { setQualificationReason(event.target.value); qualificationKeyRef.current = null; }} placeholder="填写核验依据、续期材料或变更说明" className="mt-2 h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" />
              <button disabled={qualificationBusy || !qualificationValid} onClick={() => void saveQualification()} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[12px] font-extrabold text-white disabled:opacity-35">{qualificationBusy ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}核验并更新资质</button>
            </section>

            {selected.status === "pending" && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100"><h3 className="mb-2 text-[14px] font-extrabold text-slate-900">审核决定</h3><textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="驳回时必须填写需要修改的具体内容" className="h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" /><div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy || reason.trim().length < 4} onClick={() => void review("reject")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-red-50 text-[12px] font-extrabold text-red-700 disabled:opacity-35"><XCircle size={15} />退回修改</button><button disabled={busy} onClick={() => void review("approve")} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[12px] font-extrabold text-white disabled:opacity-40"><CheckCircle2 size={15} />审核通过</button></div></section>}

            {selected.status === "active" && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100"><h3 className="text-[14px] font-extrabold text-slate-900">经营治理</h3><p className="mt-1 text-[10px] leading-4 text-slate-400">停用属于关键操作，需要明确原因并再次确认；操作历史不可修改。</p><textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="填写停用原因、违规事实或资质问题" className="mt-3 h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" /><button disabled={busy || reason.trim().length < 4} onClick={() => void review("disable")} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-red-50 text-[12px] font-extrabold text-red-700 disabled:opacity-35"><Ban size={15} />停用店铺并记录原因</button></section>}

            {selected.status === "disabled" && <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100"><h3 className="text-[14px] font-extrabold text-slate-900">恢复营业</h3>{selected.suspension_reason && <p className="mt-2 rounded-[13px] bg-red-50 px-3 py-2.5 text-[10px] leading-4 text-red-700">停用原因：{selected.suspension_reason}</p>}<textarea value={reason} onChange={event => setReason(event.target.value)} placeholder="填写复核结果和恢复依据" className="mt-3 h-24 w-full resize-none rounded-[14px] bg-slate-50 p-3 text-[11px] leading-5 outline-none ring-1 ring-slate-200" /><button disabled={busy || reason.trim().length < 4} onClick={() => void review("restore")} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-emerald-600 text-[12px] font-extrabold text-white disabled:opacity-35"><RotateCcw size={15} />复核通过并恢复营业</button></section>}

            <section className="rounded-[22px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-center justify-between"><h3 className="text-[14px] font-extrabold text-slate-900">治理历史</h3><span className="text-[10px] font-bold text-slate-400">已加载 {historyItems.length} 条</span></div>
              {historyLoading && historyItems.length === 0 ? <div className="flex items-center justify-center gap-2 py-8 text-[10px] font-bold text-slate-400"><Loader2 size={14} className="animate-spin" />正在读取单店历史</div> : historyItems.length ? <div className="mt-3 space-y-3">{historyItems.map(event => <div key={event.id} className="flex gap-3 rounded-[14px] bg-slate-50 p-3"><Clock3 size={15} className="mt-1 flex-shrink-0 text-slate-400" /><div className="min-w-0"><p className="text-[11px] font-extrabold text-slate-800">{ACTION_LABELS[event.action]} · {formatDate(event.created_at)}</p><p className="mt-1 text-[10px] leading-4 text-slate-500">{event.from_status} → {event.to_status}{event.reason ? ` · ${event.reason}` : ""}</p></div></div>)}</div> : <p className="mt-3 text-[10px] text-slate-400">暂无治理事件，后续审核和资质变更会自动留痕。</p>}
              {historyError && <div role="alert" className="mt-3 rounded-[13px] bg-rose-50 px-3 py-2.5 text-[10px] leading-4 text-rose-700">{historyError}</div>}
              {historyHasMore && <button disabled={historyLoading} onClick={() => void loadMoreHistory()} aria-label={`加载更多治理历史（已显示 ${historyItems.length}）`} className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-[12px] bg-slate-50 text-[10px] font-extrabold text-slate-700 ring-1 ring-slate-200 disabled:opacity-50">{historyLoading && <Loader2 size={13} className="animate-spin" />}加载更早记录</button>}
            </section>
          </>
        )}

        {notice && <p className="rounded-[14px] bg-slate-900 px-3 py-2.5 text-center text-[11px] font-bold text-white">{notice}</p>}
      </main>
    </div>
  );
}
