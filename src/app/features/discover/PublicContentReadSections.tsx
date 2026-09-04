import { useRef,useState } from "react";
import { Heart,X } from "lucide-react";

import { PublicReadEvidenceList } from "../../components/PublicReadEvidenceList";
import { PublicReadFailureDetails } from "../../components/PublicReadFailureDetails";
import { createContentComment } from "../content/api";
import { usePublicContentComments } from "../content/usePublicContentComments";
import { publicReadFailure,type PublicReadFailure } from "../public-read/presentation";
import type { ContentFeedItem } from "../content/types";
import type { ShareItem } from "./DiscoverPage";

const AG="linear-gradient(135deg,#090909 0%,#242424 100%)";

type CommentSample={readonly name:string;readonly text:string;readonly likes:number};

export function PublicContentCommentsSheet({
  item,localComments,onClose,onLocalComment,onRemoteCreated,readScope,remote,commentSamples,
}:{
  readonly item:ShareItem;
  readonly localComments:readonly string[];
  readonly onClose:()=>void;
  readonly onLocalComment:(text:string)=>void;
  readonly onRemoteCreated:(content:ContentFeedItem)=>void;
  readonly readScope:string;
  readonly remote:boolean;
  readonly commentSamples:readonly CommentSample[];
}){
  const comments=usePublicContentComments({creationId:remote?item.id:null,enabled:remote,readScope});
  const [draft,setDraft]=useState(""),[submitBusy,setSubmitBusy]=useState(false),[submitFailure,setSubmitFailure]=useState<PublicReadFailure|null>(null);
  const intent=useRef<{readonly body:string;readonly key:string}|null>(null);
  const submit=async()=>{
    const body=draft.trim();
    if(!body||submitBusy)return;
    if(!remote){onLocalComment(body);setDraft("");return;}
    const current=intent.current?.body===body?intent.current:{body,key:crypto.randomUUID()};
    intent.current=current;setSubmitBusy(true);setSubmitFailure(null);
    try{
      const authority=await createContentComment(item.id,body,null,current.key);
      comments.acceptCreated(authority.comment);onRemoteCreated(authority.content);intent.current=null;setDraft("");
    }catch(cause){setSubmitFailure(publicReadFailure(cause,"CONTENT_COMMENT_CREATE_FAILED","评论提交失败，请使用相同内容重试"));}
    finally{setSubmitBusy(false);}
  };

  return <div className="absolute inset-0 z-50 flex items-end" style={{background:"linear-gradient(180deg, rgba(248,250,252,0.02) 0%, rgba(8,12,26,0.08) 46%, rgba(8,12,26,0.22) 100%)"}}>
    <section className="w-full rounded-t-[26px] bg-card/98 px-5 pb-6 pt-3 shadow-[0_-20px_52px_rgba(15,23,42,0.22)] ring-1 ring-white/70 backdrop-blur-2xl" aria-label={`${item.title}的评论`}>
      <span className="mx-auto mb-3 block h-1.5 w-11 rounded-full bg-slate-300" />
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="text-[17px] font-extrabold leading-tight">评论</h2><p className="mt-0.5 truncate text-[11px] text-muted-foreground">{item.title} · {item.comments+localComments.length} 条</p></div>
        <button type="button" onClick={onClose} className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-muted transition-transform active:scale-95" aria-label="关闭评论"><X size={14}/></button>
      </div>

      <div className="max-h-[250px] space-y-3 overflow-y-auto pr-1 scrollbar-hide" aria-live="polite">
        {remote&&comments.loading&&<p className="rounded-xl bg-muted/60 p-3 text-[12px] font-bold text-muted-foreground">正在读取真实评论…</p>}
        {remote&&comments.failure&&<div className="space-y-2 rounded-xl bg-rose-50 p-3 text-[11px] text-rose-800" role="alert"><PublicReadFailureDetails failure={comments.failure}/><button type="button" onClick={comments.reload} className="min-h-11 rounded-full bg-rose-900 px-4 font-extrabold text-white">重试评论首屏</button></div>}
        {!remote&&commentSamples.map(comment=><div key={`${comment.name}-${comment.text}`} className="flex gap-2.5"><div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-extrabold text-slate-600">{comment.name.slice(0,1)}</div><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><p className="text-[12px] font-extrabold">{comment.name}</p><span className="flex items-center gap-1 text-[10px] font-bold text-muted-foreground"><Heart size={11}/>{comment.likes}</span></div><p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{comment.text}</p></div></div>)}
        {remote&&!comments.loading&&!comments.failure&&comments.items.length===0&&<p className="rounded-xl bg-muted/60 p-3 text-center text-[12px] text-muted-foreground">还没有公开评论。</p>}
        {comments.items.map(comment=><article key={comment.id} className="flex gap-2.5"><div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-extrabold text-slate-600">{comment.author.name.slice(0,1)||"用"}</div><div className="min-w-0 flex-1"><p className="text-[12px] font-extrabold">{comment.author.name}</p><p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{comment.body}</p></div></article>)}
        {localComments.map((text,index)=><div key={`local-${index}-${text}`} className="flex gap-2.5"><div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold text-white" style={{background:AG}}>我</div><div className="min-w-0 flex-1"><p className="text-[12px] font-extrabold">我</p><p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{text}</p></div></div>)}
        {remote&&comments.pageFailure&&<div className="space-y-2 rounded-xl bg-rose-50 p-3 text-[11px] text-rose-800" role="alert"><PublicReadFailureDetails failure={comments.pageFailure}/><button type="button" onClick={()=>void comments.loadMore()} disabled={comments.pageBusy} className="min-h-11 rounded-full bg-rose-900 px-4 font-extrabold text-white disabled:opacity-50">重试当前评论续页</button></div>}
        {remote&&!comments.pageFailure&&comments.nextCursor&&<button type="button" onClick={()=>void comments.loadMore()} disabled={comments.pageBusy} aria-busy={comments.pageBusy} className="min-h-11 w-full rounded-full bg-muted px-4 text-[12px] font-extrabold disabled:opacity-50">{comments.pageBusy?"正在读取更多评论…":"加载更多真实评论"}</button>}
        {comments.capped&&<p className="rounded-xl bg-amber-50 p-3 text-[11px] text-amber-900" role="status">已达到 100 条评论保留上限。</p>}
        {remote&&comments.evidence.length>0&&<PublicReadEvidenceList evidence={comments.evidence} label="可选登录评论展示"/>}
      </div>

      {submitFailure&&<div className="mt-3 rounded-xl bg-rose-50 p-3 text-[11px] text-rose-800" role="alert"><PublicReadFailureDetails failure={submitFailure}/></div>}
      <div className="mt-4 flex items-center gap-2 rounded-[18px] bg-muted/60 p-2 shadow-inner">
        <label className="sr-only" htmlFor={`comment-${item.id}`}>评论内容</label>
        <input id={`comment-${item.id}`} value={draft} onChange={event=>{setDraft(event.target.value);setSubmitFailure(null);}} placeholder="说说你对这个场景的想法" className="min-h-11 min-w-0 flex-1 bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground/60" maxLength={1_000}/>
        <button type="button" onClick={()=>void submit()} className="min-h-11 rounded-full px-4 text-[12px] font-extrabold text-white disabled:opacity-40" style={{background:AG}} disabled={!draft.trim()||submitBusy} aria-busy={submitBusy}>{submitBusy?"发布中":"发布"}</button>
      </div>
    </section>
  </div>;
}
