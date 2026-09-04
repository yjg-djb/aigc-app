import { Sparkles, ShoppingBag, ChevronLeft, Share2, Play } from "lucide-react";
import type { ProductItem } from "../catalog/viewModel";
import type { ShareItem } from "./DiscoverPage";
import { PublicReadEvidenceList } from "../../components/PublicReadEvidenceList";
import { PublicReadFailureDetails } from "../../components/PublicReadFailureDetails";
import { usePublicContentDetail } from "../content/usePublicContentDetail";
import { usePublicContentInteractions } from "../content/usePublicContentInteractions";
import { PublicContentInteractionFeedback } from "./PublicContentInteractionFeedback";
import { getCreatorMeta } from "./creatorFixtures";
import { PRODUCTS } from "../../demo/fixtures/catalog";

const AG = "linear-gradient(135deg,#090909 0%,#242424 100%)";
const SOFT_BORDER = "1px solid rgba(10,10,10,0.09)";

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
          className="absolute left-4 top-12 flex h-11 w-11 items-center justify-center rounded-full bg-white/92 shadow-sm"
          aria-label="返回">
          <ChevronLeft size={18} />
        </button>
        <button type="button" disabled className="absolute right-4 top-12 flex h-11 w-11 items-center justify-center rounded-full bg-white/92 shadow-sm disabled:opacity-60" aria-label="作者分享暂未开放" title="作者分享暂未开放">
          <Share2 size={16} />
        </button>
        <div className="absolute bottom-5 left-5 right-5 flex items-end gap-3">
          <img src={creator.avatarImg} alt={creator.name} className="h-16 w-16 rounded-[20px] border-2 border-white object-cover shadow-sm" />
          <div className="min-w-0 flex-1 text-white">
            <p className="truncate text-[22px] font-extrabold leading-tight">{creator.name}</p>
            <p className="mt-1 text-[12px] text-white/78">生活方式定制创作者 · {creator.lvl}</p>
          </div>
          <button type="button" disabled className="min-h-11 rounded-full bg-slate-200/90 px-4 text-[12px] font-extrabold text-slate-600 shadow-sm disabled:opacity-80" aria-label="创作者关注暂未开放" title="创作者关注暂未开放">
            关注暂未开放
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
                      <button onClick={() => onProduct(product)} className="min-h-11 rounded-full bg-muted px-3 text-[10px] font-bold text-foreground">看同款</button>
                      <button onClick={() => onCustomize(product)} className="min-h-11 rounded-full px-3 text-[10px] font-bold text-white" style={{background:AG}}>定制同款</button>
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

export function ContentDetailView({ item, presentationDemo, readScope, onBack, onProduct, onCustomize, onBuy }: { item: ShareItem; presentationDemo:boolean;readScope:string;onBack: () => void; onProduct: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onBuy: (item: ProductItem) => void }) {
  const remote=/^[0-9a-f]{8}-[0-9a-f-]{27}$/iu.test(item.id)&&!presentationDemo;
  const read=usePublicContentDetail({contentId:item.id,enabled:remote,readScope});
  const interactions=usePublicContentInteractions({readScope:`${readScope}:content-detail:${item.id}`});
  const authority=remote?interactions.authorityFor(item.id)??read.item:null;
  const displayed=authority?{
    ...item,title:authority.title,desc:authority.body,cover:authority.cover_url||item.cover,
    creator:authority.author.name,creatorId:authority.author.id,avatarImg:authority.author.avatar_url||item.avatarImg,
    likes:authority.like_count,comments:authority.comment_count,videoUrl:authority.video_url||undefined,
  }:item;
  const followBusy=Boolean(authority&&interactions.isBusy("follow",authority.author.id));
  const following=authority?.viewer_following??false;
  const isVideo = displayed.kind === "video";
  const related = displayed.product;
  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <div className="relative flex-shrink-0" style={{height:330}}>
        <img src={displayed.cover} alt={displayed.title} className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/78 via-black/12 to-black/26" />
        <button onClick={onBack} aria-label="返回内容流"
          className="absolute left-4 top-12 flex h-11 w-11 items-center justify-center rounded-full bg-white/92 shadow-sm transition-transform active:scale-95">
          <ChevronLeft size={18} />
        </button>
        <button type="button" disabled aria-label="分享暂未开放" className="absolute right-4 top-12 flex h-11 w-11 items-center justify-center rounded-full bg-white/92 shadow-sm disabled:opacity-60">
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
          <h1 className="text-[24px] font-extrabold leading-tight text-white">{displayed.title}</h1>
          <p className="mt-2 text-[13px] leading-relaxed text-white/78">{displayed.desc}</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hide px-5 pt-4 pb-28">
        {remote&&read.loading&&<p className="mb-3 rounded-xl bg-muted/60 p-3 text-[12px] font-bold text-muted-foreground" aria-live="polite">正在核对真实作品详情…</p>}
        {remote&&read.failure&&<div className="mb-3 space-y-2 rounded-xl bg-rose-50 p-3 text-[11px] text-rose-800" role="alert"><PublicReadFailureDetails failure={read.failure}/><button type="button" onClick={read.reload} className="min-h-11 rounded-full bg-rose-900 px-4 font-extrabold text-white">重试详情读取</button></div>}
        {read.evidence&&<div className="mb-3"><PublicReadEvidenceList evidence={[read.evidence]} label="可选登录作品详情展示"/></div>}
        <div className="flex items-center gap-3 rounded-2xl bg-card border border-border p-3.5 shadow-sm">
          <img src={displayed.avatarImg} alt={displayed.creator} className="w-11 h-11 rounded-xl object-cover" />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-[14px]">{displayed.creator}</p>
            <p className="text-[11px] text-muted-foreground">{displayed.location ? `${displayed.location} · ` : ""}{displayed.likes} 喜欢 · {displayed.comments} 评论</p>
          </div>
          <button type="button" onClick={()=>{if(authority)void interactions.follow(authority.author.id,authority.id,!following);}} disabled={!remote||!authority||followBusy} aria-busy={followBusy} aria-pressed={following} aria-label={!remote?"关注暂未开放":followBusy?"正在确认关注状态":following?"取消关注作者":"关注作者"} className="min-h-11 rounded-xl px-4 text-[12px] font-bold text-white transition-transform active:scale-[0.98] disabled:opacity-60" style={{background:AG}}>{!remote?"关注暂未开放":followBusy?"确认中…":following?"已关注":"关注"}</button>
        </div>
        {remote&&interactions.latest&&<div className="mt-3"><PublicContentInteractionFeedback status={interactions.latest} onRetry={()=>{void interactions.retryLatest();}}/></div>}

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
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-[15px] bg-muted py-3.5 text-[13px] font-bold text-foreground transition-transform active:scale-[0.98]">
            <ShoppingBag size={14} /> 购买
          </button>
          <button onClick={() => onCustomize(related)}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-[15px] py-3.5 text-[13px] font-bold text-white transition-transform active:scale-[0.98]"
            style={{background:AG}}>
            <Sparkles size={14} /> 定制同款
          </button>
        </div>
      </div>
    </div>
  );
}
