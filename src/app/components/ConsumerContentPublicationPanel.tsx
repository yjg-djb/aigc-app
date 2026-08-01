import { useCallback, useRef, useState } from "react";
import { CheckCircle2, Loader2, Send, Trash2 } from "lucide-react";

import {
  createContentPublication,
  deleteContentPublication,
  listMyContentPublications,
  submitContentPublicationAppeal,
  updateContentPublication,
} from "../services/api/contentPublication";
import type {
  ContentPublicationStatus,
  PrivateContentPublication,
} from "../services/api/types";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import { useAsyncLoad } from "../hooks/useAsyncLoad";

const STATUS_LABELS:Record<ContentPublicationStatus,string> = {
  private:"未发布",
  pending_review:"等待平台复核",
  published:"公开展示中",
  rejected:"发布审核未通过",
  deleted:"已删除",
};

type Draft = {
  creationId:string;
  title:string;
  body:string;
  kind:"product" | "scene" | "video";
};

function draftFrom(item:PrivateContentPublication):Draft {
  return {
    creationId:item.id,
    title:item.title,
    body:item.body,
    kind:item.kind,
  };
}

export function ConsumerContentPublicationPanel({
  onCreate,
  onPublished,
}:{
  onCreate:()=>void;
  onPublished:()=>void;
}) {
  const [items,setItems]=useState<PrivateContentPublication[]>([]);
  const [draft,setDraft]=useState<Draft>({ creationId:"",title:"",body:"",kind:"product" });
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [appealReason,setAppealReason]=useState("");
  const actionRef=useRef<{signature:string;key:string} | null>(null);
  const selected=items.find(item => item.id === draft.creationId) || null;
  const currentAppeal=selected && selected.publication_appeal?.publication_version === selected.publication_version ? selected.publication_appeal : null;

  const load=useCallback(async () => {
    setLoading(true);setNotice("");
    try {
      const rows=(await listMyContentPublications()).filter(item =>
        item.publication_status !== "deleted"
        && ["completed","published"].includes(item.creation_status)
      );
      setItems(rows);
      setAppealReason("");
      setDraft(current => {
        const currentItem=rows.find(item => item.id === current.creationId);
        return currentItem ? draftFrom(currentItem) : rows[0] ? draftFrom(rows[0]) : current;
      });
    } catch (error) {
      setNotice(formatApiErrorMessage(describeApiError(error,"无法读取你的作品")));
    } finally { setLoading(false); }
  },[]);

  useAsyncLoad(load);

  const submit=async () => {
    if (!selected || busy || !draft.title.trim() || !draft.body.trim()) return;
    const input={ title:draft.title.trim(),body:draft.body.trim(),content_kind:draft.kind,expected_version:selected.publication_version };
    const signature=JSON.stringify({ action:"submit",creationId:selected.id,input });
    const key=actionRef.current?.signature === signature ? actionRef.current.key : crypto.randomUUID();
    actionRef.current={ signature,key };setBusy(true);setNotice("");
    try {
      const updated=selected.publication_version === 0
        ? await createContentPublication({ ...input,creation_id:selected.id },key)
        : await updateContentPublication(selected.id,input,key);
      setItems(current => current.map(item => item.id === updated.id ? updated : item));
      setDraft(draftFrom(updated));
      setAppealReason("");
      setNotice(updated.publication_status === "pending_review" ? "作品已提交，正在等待平台人工复核" : "作品已发布到真实内容流");
      actionRef.current=null;onPublished();
    } catch (error) {
      const failure=describeApiError(error,"作品发布失败");
      setNotice(formatApiErrorMessage(failure));
      if (!failure.retryable) actionRef.current=null;
      if (failure.recoveryAction === "refresh") await load();
    } finally { setBusy(false); }
  };

  const submitAppeal=async () => {
    if (!selected || selected.publication_status !== "rejected" || currentAppeal || busy || appealReason.trim().length < 4) return;
    const reason=appealReason.normalize("NFKC").trim();
    const signature=JSON.stringify({ action:"appeal",creationId:selected.id,version:selected.publication_version,reason });
    const key=actionRef.current?.signature === signature ? actionRef.current.key : crypto.randomUUID();
    actionRef.current={ signature,key };setBusy(true);setNotice("");
    try {
      const appeal=await submitContentPublicationAppeal(selected.id,selected.publication_version,reason,key);
      setItems(current => current.map(item => item.id === selected.id ? { ...item,publication_appeal:appeal } : item));
      setAppealReason("");setNotice("发布申诉已提交，平台裁决结果会通过消息通知你");actionRef.current=null;
    } catch (error) {
      const failure=describeApiError(error,"提交发布申诉失败");
      setNotice(formatApiErrorMessage(failure));
      if (!failure.retryable) actionRef.current=null;
      if (failure.recoveryAction === "refresh") await load();
    } finally { setBusy(false); }
  };

  const remove=async () => {
    if (!selected || selected.publication_version < 1 || busy) return;
    if (!window.confirm(`确定删除“${selected.title}”的公开内容吗？私人创作文件仍会保留。`)) return;
    const reason="作者主动删除公开作品";
    const signature=JSON.stringify({ action:"delete",creationId:selected.id,version:selected.publication_version,reason });
    const key=actionRef.current?.signature === signature ? actionRef.current.key : crypto.randomUUID();
    actionRef.current={ signature,key };setBusy(true);setNotice("");
    try {
      await deleteContentPublication(selected.id,selected.publication_version,reason,key);
      const remaining=items.filter(item => item.id !== selected.id);
      setItems(remaining);
      setDraft(remaining[0] ? draftFrom(remaining[0]) : { creationId:"",title:"",body:"",kind:"product" });
      setNotice("公开内容已删除，私人创作文件仍保留在你的作品中");
      actionRef.current=null;onPublished();
    } catch (error) {
      const failure=describeApiError(error,"删除公开内容失败");
      setNotice(formatApiErrorMessage(failure));
      if (!failure.retryable) actionRef.current=null;
      if (failure.recoveryAction === "refresh") await load();
    } finally { setBusy(false); }
  };

  if (loading) return <div className="flex items-center justify-center gap-2 py-12 text-[12px] font-bold text-muted-foreground"><Loader2 size={16} className="animate-spin" />正在读取你的作品</div>;
  if (!items.length) return <div className="rounded-[18px] bg-muted/45 px-5 py-8 text-center"><p className="text-[14px] font-extrabold">还没有可发布的作品</p><p className="mt-1 text-[11px] leading-5 text-muted-foreground">先完成并保存一件作品，再回来填写公开标题与说明。</p><button onClick={onCreate} className="mt-4 h-10 rounded-[13px] bg-slate-950 px-5 text-[11px] font-extrabold text-white">开始创作</button>{notice && <p role="alert" className="mt-3 text-[10px] font-bold text-rose-600">{notice}</p>}</div>;

  return <div className="space-y-3">
    <label className="block text-[10px] font-extrabold text-muted-foreground">选择私人作品
      <select value={draft.creationId} onChange={event => { const item=items.find(row => row.id === event.target.value);if (item) { setDraft(draftFrom(item));setAppealReason("");setNotice("");actionRef.current=null; } }} className="mt-1 h-11 w-full rounded-[14px] bg-muted/55 px-3 text-[12px] font-bold text-foreground outline-none ring-1 ring-border">
        {items.map(item => <option key={item.id} value={item.id}>{item.title} · {STATUS_LABELS[item.publication_status]}</option>)}
      </select>
    </label>
    {selected && <div className="flex items-center justify-between rounded-[13px] bg-indigo-50 px-3 py-2 text-[10px] font-bold text-indigo-700"><span>{STATUS_LABELS[selected.publication_status]}</span><span>版本 {selected.publication_version}</span></div>}
    <div className="grid grid-cols-3 gap-2">{(["product","scene","video"] as const).map(kind => <button key={kind} onClick={() => { setDraft(current => ({ ...current,kind }));actionRef.current=null; }} className={`h-9 rounded-[12px] text-[10px] font-extrabold ring-1 ${draft.kind === kind ? "bg-slate-950 text-white ring-slate-950" : "bg-background text-muted-foreground ring-border"}`}>{kind === "product" ? "设计作品" : kind === "scene" ? "场景图" : "视频"}</button>)}</div>
    <input value={draft.title} maxLength={120} onChange={event => { setDraft(current => ({ ...current,title:event.target.value }));actionRef.current=null; }} aria-label="公开作品标题" placeholder="公开作品标题" className="h-11 w-full rounded-[14px] bg-muted/55 px-3 text-[12px] outline-none ring-1 ring-border" />
    <textarea value={draft.body} maxLength={2000} onChange={event => { setDraft(current => ({ ...current,body:event.target.value }));actionRef.current=null; }} aria-label="公开作品说明" placeholder="介绍设计灵感、使用场景和真实细节" className="h-24 w-full resize-none rounded-[14px] bg-muted/55 p-3 text-[12px] leading-5 outline-none ring-1 ring-border" />
    <p className="text-[9px] leading-4 text-muted-foreground">仅公开以上标题、说明和展示素材；AI 提示词、制造参数及私人创作历史不会进入内容流。</p>
    {selected?.publication_status === "rejected" && <section className="rounded-[16px] bg-rose-50 p-3 ring-1 ring-rose-100">
      <p className="text-[10px] font-extrabold text-rose-800">驳回原因</p><p className="mt-1 text-[10px] leading-5 text-rose-700">{selected.review_note || "平台未补充审核说明"}</p>
      {currentAppeal ? <div className="mt-3 rounded-[12px] bg-white/80 p-3 text-[10px] leading-5 text-slate-600"><p className="font-extrabold text-slate-900">{currentAppeal.status === "pending" ? "发布申诉待裁决" : currentAppeal.status === "rejected" ? "本版本申诉未通过" : currentAppeal.status === "approved" ? "本版本申诉已通过" : "本版本申诉已失效"}</p><p className="mt-1">申诉理由：{currentAppeal.reason}</p>{currentAppeal.resolution_note && <p className="mt-1">裁决结论：{currentAppeal.resolution_note}</p>}{currentAppeal.status !== "pending" && <p className="mt-1 text-slate-400">如需再次申请，请修改作品后重新提交审核。</p>}</div> : <div className="mt-3"><textarea value={appealReason} maxLength={1000} onChange={event => { setAppealReason(event.target.value);actionRef.current=null; }} aria-label="发布申诉理由" placeholder="说明作品符合发布规则的依据，至少 4 个字符" className="h-20 w-full resize-none rounded-[12px] bg-white p-3 text-[11px] leading-5 outline-none ring-1 ring-rose-100" /><button onClick={() => void submitAppeal()} disabled={busy || appealReason.trim().length < 4} className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-[12px] bg-rose-600 text-[10px] font-extrabold text-white disabled:opacity-35"><Send size={14} />提交发布申诉</button></div>}
    </section>}
    <div className="grid grid-cols-[1fr_auto] gap-2">
      <button onClick={() => void submit()} disabled={busy || !draft.title.trim() || !draft.body.trim()} className="flex h-11 items-center justify-center gap-2 rounded-[14px] bg-slate-950 text-[11px] font-extrabold text-white disabled:opacity-35">{busy ? <Loader2 size={15} className="animate-spin" /> : selected?.publication_status === "published" ? <CheckCircle2 size={15} /> : <Send size={15} />}{selected?.publication_status === "published" ? "保存公开修改" : selected?.publication_status === "rejected" ? "修改后重新提交" : "提交发布"}</button>
      <button onClick={() => void remove()} disabled={busy || !selected || selected.publication_version < 1} aria-label="删除公开内容" className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-rose-50 text-rose-600 disabled:opacity-30"><Trash2 size={15} /></button>
    </div>
    {notice && <p role="status" className="rounded-[12px] bg-slate-950 px-3 py-2.5 text-center text-[10px] font-bold text-white">{notice}</p>}
  </div>;
}
