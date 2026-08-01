import { useCallback,useEffect,useState } from "react";
import {
  Sparkles,
  Box,
  ShoppingBag,
  ShoppingCart,
  ChevronLeft,
  CheckCircle2,
  Share2,
  Play,
  Loader2,
  MessageCircleMore,
  RefreshCw,
} from "lucide-react";
import { PRODUCTS, type ProductItem } from "../domain/catalog";
import type { CreatedProductPayload } from "../domain/creation";
import { getCreatorMeta, type ShareItem } from "../domain/content";
import { ACTION_GRADIENT as AG, SOFT_BORDER } from "../styles/tokens";
import { listPublicContentComments } from "../services/api/contentInteractions";
import type { ContentComment } from "../services/api/types";
import { describeApiError,formatApiErrorMessage } from "../services/api/errors";

function ContentDetailComments({ creationId,focusCommentId }:{ creationId:string;focusCommentId?:string | null }) {
  const [comments,setComments]=useState<ContentComment[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const load=useCallback(async()=>{setLoading(true);setError("");try{setComments((await listPublicContentComments(creationId,null,20)).items);}catch(loadError){setError(formatApiErrorMessage(describeApiError(loadError,"评论暂时无法读取")));}finally{setLoading(false);}},[creationId]);
  useEffect(()=>{const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer);},[load]);
  const focused=focusCommentId ? comments.some(comment=>comment.id===focusCommentId) : true;
  return <section aria-label="作品评论" className="mt-4 rounded-2xl border border-border bg-card p-4 shadow-sm"><div className="mb-3 flex items-center justify-between"><h2 className="flex items-center gap-1.5 text-[15px] font-extrabold"><MessageCircleMore size={15} className="text-blue-600"/>评论</h2><span className="text-[10px] font-bold text-muted-foreground">{comments.length} 条近期评论</span></div>{loading?<div className="flex h-20 items-center justify-center gap-2 text-[10px] font-bold text-slate-400"><Loader2 size={13} className="animate-spin"/>正在定位评论</div>:error?<button type="button" onClick={()=>void load()} className="flex h-20 w-full items-center justify-center gap-2 rounded-[12px] bg-rose-50 px-3 text-[10px] font-bold text-rose-700"><RefreshCw size={13}/>{error} · 点击重试</button>:comments.length===0?<p className="rounded-[12px] bg-slate-50 px-3 py-4 text-center text-[10px] text-slate-500">还没有公开评论</p>:<div className="space-y-2">{focusCommentId&&!focused&&<p className="rounded-[12px] bg-amber-50 px-3 py-2 text-[9px] leading-4 text-amber-700">通知对应的评论可能已删除、被隐藏，或不在近期列表中。</p>}{comments.slice(0,6).map(comment=><article id={`comment-${comment.id}`} key={comment.id} className={`rounded-[13px] px-3 py-2.5 ${comment.id===focusCommentId?"bg-blue-50 ring-1 ring-blue-200":"bg-slate-50"}`}><div className="flex items-center justify-between gap-2"><p className="text-[10px] font-extrabold text-slate-800">{comment.author.name}</p>{comment.id===focusCommentId&&<span className="rounded-full bg-blue-600 px-2 py-0.5 text-[8px] font-extrabold text-white">通知定位</span>}</div>{comment.parent_author&&<p className="mt-1 text-[8px] font-bold text-blue-600">回复 @{comment.parent_author.name}</p>}<p className="mt-1 text-[10px] leading-5 text-slate-600">{comment.body}</p></article>)}</div>}</section>;
}

// ── Content Detail ───────────────────────────────────────────────────────────
export function CreatorDetailView({ item, onBack, onProduct, onContent, onCustomize }: { item: ShareItem; onBack: () => void; onProduct: (item: ProductItem) => void; onContent: (item: ShareItem) => void; onCustomize: (item: ProductItem) => void }) {
  const creator = getCreatorMeta(item.creator);
  const creatorProducts = PRODUCTS.filter(product => product.creator === item.creator);
  const shownProducts = creatorProducts.length > 0
    ? creatorProducts
    : [item.product, ...PRODUCTS.filter(product => product.id !== item.product.id).slice(0, 3)];
  const contentWorks: ShareItem[] = [
    item,
    { ...item, id:`${item.id}-wear`, kind:"scene", title:`${item.product.title}佩戴细节`, desc:"近距离看比例、光泽和日常搭配效果。", tag:"佩戴实拍", cover:item.product.img, duration:undefined },
    { ...item, id:`${item.id}-gift`, kind:"scene", title:"礼物场景记录", desc:"从包装、上手到搭配，呈现完整的使用氛围。", tag:"送礼场景", cover:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1100&fit=crop&auto=format", duration:undefined },
  ];

  return (
    <div className="h-full overflow-y-auto scrollbar-hide bg-background pb-8">
      <div className="relative h-[246px]">
        <img src={item.cover} alt={item.title} className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/74 via-black/12 to-black/28" />
        <button onClick={onBack}
          className="absolute left-4 top-12 flex h-9 w-9 items-center justify-center rounded-full bg-white/92 shadow-sm"
          aria-label="返回">
          <ChevronLeft size={18} />
        </button>
        <button className="absolute right-4 top-12 flex h-9 w-9 items-center justify-center rounded-full bg-white/92 shadow-sm" aria-label="分享作者">
          <Share2 size={16} />
        </button>
        <div className="absolute bottom-5 left-5 right-5 flex items-end gap-3">
          <img src={creator.avatarImg} alt={creator.name} className="h-16 w-16 rounded-[20px] border-2 border-white object-cover shadow-sm" />
          <div className="min-w-0 flex-1 text-white">
            <p className="truncate text-[22px] font-extrabold leading-tight">{creator.name}</p>
            <p className="mt-1 text-[12px] text-white/78">生活方式定制创作者 · {creator.lvl}</p>
          </div>
          <button className="rounded-full px-4 py-2 text-[12px] font-extrabold text-white shadow-sm" style={{background:AG}}>
            关注
          </button>
        </div>
      </div>

      <div className="px-5 pt-4">
        <div className="rounded-[20px] bg-card p-4 shadow-sm" style={{border:SOFT_BORDER}}>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            专注把纪念感、穿搭场景和可定制产品结合起来，作品更偏真实佩戴和送礼氛围。
          </p>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            {[
              ["作品", creator.works],
              ["粉丝", creator.fans],
              ["风格", item.category],
            ].map(([label, value]) => (
              <div key={label} className="rounded-[14px] bg-muted/55 px-2 py-3">
                <p className="truncate text-[14px] font-extrabold">{value}</p>
                <p className="mt-0.5 text-[10px] font-bold text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
        </div>

        <section className="mt-5">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 className="text-[16px] font-extrabold leading-tight">场景内容</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">佩戴、送礼和真实使用记录</p>
            </div>
            <span className="text-[11px] font-bold text-muted-foreground">{contentWorks.length} 条</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {contentWorks.map(work => (
              <button key={work.id} onClick={() => onContent(work)} className="overflow-hidden rounded-[18px] bg-card text-left shadow-sm" style={{border:SOFT_BORDER}}>
                <div className="relative h-[148px]">
                  <img src={work.cover} alt={work.title} className="h-full w-full object-cover" />
                  <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/62 to-transparent" />
                  <span className="absolute left-2 top-2 rounded-full bg-white/92 px-2 py-0.5 text-[9px] font-bold text-foreground">{work.tag}</span>
                  {work.kind === "video" && <Play size={18} fill="#fff" className="absolute bottom-2 left-2 text-white" />}
                </div>
                <div className="p-2.5">
                  <p className="line-clamp-1 text-[13px] font-extrabold">{work.title}</p>
                  <p className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-muted-foreground">{work.desc}</p>
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="mt-5">
          <div className="mb-3 flex items-end justify-between">
            <div>
              <h2 className="text-[16px] font-extrabold leading-tight">产品作品</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">可看同款，也可继续个性化定制</p>
            </div>
            <span className="text-[11px] font-bold text-muted-foreground">{shownProducts.length} 件</span>
          </div>
          <div className="space-y-2.5">
            {shownProducts.map(product => (
              <div key={`creator-${product.id}`} className="flex gap-3 rounded-[18px] bg-card p-3 shadow-sm" style={{border:SOFT_BORDER}}>
                <button onClick={() => onProduct(product)} className="h-[84px] w-[84px] flex-shrink-0 overflow-hidden rounded-[14px]">
                  <img src={product.img} alt={product.title} className="h-full w-full object-cover" />
                </button>
                <div className="min-w-0 flex-1">
                  <button onClick={() => onProduct(product)} className="block w-full text-left">
                    <p className="truncate text-[14px] font-extrabold">{product.title}</p>
                    <p className="mt-1 truncate text-[11px] text-muted-foreground">{product.material} · {product.type}</p>
                  </button>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-[15px] font-extrabold text-teal-600">{product.price}</span>
                    <div className="flex gap-1.5">
                      <button onClick={() => onProduct(product)} className="rounded-full bg-muted px-3 py-1.5 text-[10px] font-bold text-foreground">看同款</button>
                      <button onClick={() => onCustomize(product)} className="rounded-full px-3 py-1.5 text-[10px] font-bold text-white" style={{background:AG}}>定制同款</button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

export function ContentDetailView({ item, onBack, onProduct, onCustomize, onBuy }: { item: ShareItem; onBack: () => void; onProduct: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onBuy: (item: ProductItem) => void }) {
  const isVideo = item.kind === "video";
  const related = item.product;
  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <div className="relative flex-shrink-0" style={{height:330}}>
        <img src={item.cover} alt={item.title} className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/78 via-black/12 to-black/26" />
        <button onClick={onBack}
          className="absolute top-12 left-4 w-9 h-9 rounded-full bg-white/92 flex items-center justify-center shadow-sm">
          <ChevronLeft size={18} />
        </button>
        <button className="absolute top-12 right-4 w-9 h-9 rounded-full bg-white/92 flex items-center justify-center shadow-sm">
          <Share2 size={16} />
        </button>
        {isVideo && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="w-16 h-16 rounded-full bg-white/92 flex items-center justify-center shadow-sm">
              <Play size={26} fill="#0F172A" className="ml-1 text-slate-900" />
            </span>
          </div>
        )}
        <div className="absolute left-5 right-5 bottom-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="rounded-full bg-white/92 px-2.5 py-1 text-[10px] font-bold text-foreground">{isVideo ? "视频内容" : "场景分享"}</span>
            <span className="rounded-full px-2.5 py-1 text-[10px] font-bold text-white" style={{background:AG}}>{item.tag}</span>
            {item.duration && <span className="rounded-full bg-black/42 px-2.5 py-1 text-[10px] font-bold text-white">{item.duration}</span>}
          </div>
          <h1 className="text-[24px] font-extrabold leading-tight text-white">{item.title}</h1>
          <p className="mt-2 text-[13px] leading-relaxed text-white/78">{item.desc}</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hide px-5 pt-4 pb-28">
        <div className="flex items-center gap-3 rounded-2xl bg-card border border-border p-3.5 shadow-sm">
          <img src={item.avatarImg} alt={item.creator} className="w-11 h-11 rounded-xl object-cover" />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-[14px]">{item.creator}</p>
            <p className="text-[11px] text-muted-foreground">{item.location ? `${item.location} · ` : ""}{item.likes} 喜欢 · {item.comments} 评论</p>
          </div>
          <button className="rounded-xl px-4 py-2 text-[12px] font-bold text-white" style={{background:AG}}>关注</button>
        </div>

        <div className="mt-4 rounded-2xl bg-card border border-border p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-extrabold">关联产品</h2>
            <span className="text-[11px] font-bold text-muted-foreground">{related.type}</span>
          </div>
          <button onClick={() => onProduct(related)} className="flex w-full gap-3 text-left">
            <img src={related.img} alt={related.title} className="w-[92px] h-[92px] rounded-[16px] object-cover flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-extrabold leading-tight">{related.title}</p>
              <p className="mt-1 text-[11px] text-muted-foreground line-clamp-2">{related.story}</p>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[16px] font-extrabold text-teal-600">{related.price}</span>
                <span className="rounded-full bg-muted px-2.5 py-1 text-[10px] font-bold text-muted-foreground">查看详情</span>
              </div>
            </div>
          </button>
        </div>

        <ContentDetailComments creationId={item.id} focusCommentId={item.focusCommentId}/>

        <div className="mt-4 rounded-2xl bg-card border border-border p-4 shadow-sm">
          <h2 className="text-[15px] font-extrabold mb-2">{isVideo ? "动态展示亮点" : "场景搭配亮点"}</h2>
          <div className="grid grid-cols-3 gap-2">
            {[
              ["真实效果", isVideo ? "动作中看比例" : "生活场景实拍"],
              ["可承接", "关联同款产品"],
              ["可定制", "支持改材质尺寸"],
            ].map(([title, desc]) => (
              <div key={title} className="rounded-[14px] bg-muted/55 px-3 py-3">
                <p className="text-[11px] font-extrabold">{title}</p>
                <p className="mt-1 text-[9px] leading-snug text-muted-foreground">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="absolute bottom-0 left-0 right-0 bg-card/96 backdrop-blur-2xl border-t border-border px-5 pt-3 pb-6">
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => onBuy(related)}
            className="py-3.5 rounded-[15px] bg-muted text-[13px] font-bold text-foreground flex items-center justify-center gap-1.5">
            <ShoppingBag size={14} /> 购买
          </button>
          <button onClick={() => onCustomize(related)}
            className="py-3.5 rounded-[15px] text-[13px] font-bold text-white flex items-center justify-center gap-1.5"
            style={{background:AG}}>
            <Sparkles size={14} /> 定制同款
          </button>
        </div>
      </div>
    </div>
  );
}

export function CreatedProductView({ payload, onBack, onBuy, onStudio, onAddToCart, inCart }: { payload: CreatedProductPayload; onBack: () => void; onBuy: (item: ProductItem) => void; onStudio: () => void; onAddToCart: (item: ProductItem) => void; inCart: boolean }) {
  const { item, attrs } = payload;
  const attrRows = [
    ["设计方案", attrs.style],
    ["材质", attrs.material || item.material],
    ["颜色", attrs.color],
    ["点缀", attrs.accent],
    ["尺寸", attrs.size || item.size],
    ["位置", attrs.position],
    ["刻字", attrs.engraving],
    ["视角", attrs.view],
  ].filter(([, value]) => Boolean(value));

  return (
    <div className="flex h-full flex-col bg-[#F7F8FB]">
      <div className="flex-shrink-0 px-5 pb-3 pt-8">
        <div className="flex items-center justify-between">
          <button onClick={onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm ring-1 ring-slate-200" aria-label="返回创作">
            <ChevronLeft size={20} />
          </button>
          <div className="rounded-full bg-emerald-50 px-3 py-1.5 text-[11px] font-extrabold text-emerald-600 ring-1 ring-emerald-100">
            已生成
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 scrollbar-hide">
        <section className="overflow-hidden rounded-[30px] bg-white shadow-[0_18px_48px_rgba(15,23,42,0.1)] ring-1 ring-slate-100">
          <div className="relative h-[430px] overflow-hidden bg-slate-900">
            <img src={item.img} alt={item.title} className="h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/78 via-slate-950/12 to-transparent" />
            <div className="absolute left-4 top-4 rounded-full bg-white/86 px-3 py-1.5 text-[11px] font-extrabold text-slate-800 shadow-sm backdrop-blur-md">
              AI 定制作品
            </div>
            <div className="absolute bottom-4 left-4 right-4 text-white">
              <p className="text-[12px] font-bold text-white/78">{item.type} · {item.creator}</p>
              <h1 className="mt-1 text-[27px] font-extrabold leading-tight tracking-tight">{item.title}</h1>
              <p className="mt-2 line-clamp-2 text-[12px] leading-5 text-white/78">
                {attrs.prompt || item.story}
              </p>
            </div>
          </div>
        </section>

        <section className="mt-3 rounded-[26px] bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-extrabold text-slate-950">产品信息</h2>
              <p className="mt-1 text-[12px] text-slate-500">已自动保存到“我的创作”，可以先去虚拟试穿，也可以继续购买。</p>
            </div>
            <span className="flex-shrink-0 text-[23px] font-extrabold text-teal-600">{item.price}</span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            {attrRows.map(([label, value]) => (
              <div key={label} className="rounded-[18px] bg-slate-50 px-3 py-2.5">
                <p className="text-[10px] font-bold text-slate-400">{label}</p>
                <p className="mt-1 truncate text-[13px] font-extrabold text-slate-800">{value}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="flex-shrink-0 border-t border-slate-200 bg-white/95 px-5 pb-5 pt-3 backdrop-blur-xl">
        <div className="grid grid-cols-3 gap-2">
          <button onClick={() => onBuy(item)} className="flex h-12 items-center justify-center gap-1.5 rounded-[17px] text-[13px] font-extrabold text-white shadow-[0_12px_24px_rgba(14,165,233,0.2)]" style={{background:AG}}>
            <ShoppingBag size={15} />
            购买
          </button>
          <button onClick={() => onAddToCart(item)} className={`flex h-12 items-center justify-center gap-1.5 rounded-[17px] text-[13px] font-extrabold ${inCart ? "bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100" : "bg-slate-100 text-slate-700"}`}>
            {inCart ? <CheckCircle2 size={15} /> : <ShoppingCart size={15} />}
            {inCart ? "已加购" : "购物车"}
          </button>
          <button data-testid="created-product-studio" onClick={onStudio} className="flex h-12 items-center justify-center gap-1.5 rounded-[17px] border border-slate-200 bg-white text-[13px] font-extrabold text-slate-700">
            <Box size={15} />
            去试穿
          </button>
        </div>
      </div>
    </div>
  );
}
