import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheckBig,
  Download,
  Flag,
  Gem,
  Heart,
  Image as ImageIcon,
  Images,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Plus,
  Reply,
  Search,
  Share2,
  Star,
  ShieldAlert,
  Trash2,
  Video,
  X,
} from "lucide-react";
import { HOME_VIDEO_STORIES } from "../data/homeVideoStories";
import { TRY_ON_SHARE_STORIES } from "../data/tryOnAssets";
import { PRODUCTS, productById, type ProductItem } from "../domain/catalog";
import { getCreatorMeta, type ShareItem } from "../domain/content";
import type { MainTab } from "../navigation/routes";
import { ACTION_GRADIENT as AG, SOFT_BORDER } from "../styles/tokens";
import { OptimizedImage } from "../components/OptimizedImage";
import { useDialogAccessibility } from "../hooks/useDialogAccessibility";
import { describeApiError, formatApiErrorMessage } from "../services/api/errors";
import {
  createContentComment,
  deleteContentComment,
  listPublicContentComments,
  recordContentShare,
  setContentFollow,
  setContentReaction,
} from "../services/api/contentInteractions";
import { submitContentReport } from "../services/api/contentSafety";
import type { ContentComment, ContentReportCategory, ContentShareChannel, DiscoverySearchResult, DiscoverySearchType } from "../services/api/types";

const ConsumerContentPublicationPanel = lazy(() => import("../components/ConsumerContentPublicationPanel").then(module => ({ default:module.ConsumerContentPublicationPanel })));
const DiscoverSearchPanel = lazy(() => import("../components/DiscoverSearchPanel").then(module => ({ default:module.DiscoverSearchPanel })));

type SheetState = "collapsed" | "half" | "full";

type CommentSample = { name: string; text: string; likes: number };

const COMMENT_REPORT_OPTIONS: Array<{ value:ContentReportCategory;label:string }> = [
  { value:"spam",label:"垃圾信息" },
  { value:"abuse",label:"辱骂攻击" },
  { value:"misleading",label:"虚假误导" },
  { value:"infringement",label:"侵权" },
  { value:"privacy",label:"泄露隐私" },
  { value:"other",label:"其他" },
];

export function matchesDiscoverSearch(item: ShareItem, value: string) {
  const query = value.trim().toLowerCase();
  if (!query) return true;
  return [item.title, item.desc, item.creator, item.tag, item.category, item.product.title]
    .some(field => String(field).toLowerCase().includes(query));
}

export function commentSamplesFor(story: ShareItem): CommentSample[] {
  const category = `${story.category} ${story.product.type}`;
  if (/滑雪|户外/.test(category)) {
    return [
      { name:"Yuki", text:"这套雪场配色辨识度很高，想看看背面编号和反光细节。", likes:18 },
      { name:"Northbound", text:"高速动作里版型依然很清楚，白黑和熔岩红两套都很适合继续定制。", likes:12 },
      { name:"Mina", text:"关联的两件滑雪模板很准确，希望增加雪况和保暖等级说明。", likes:7 },
    ];
  }
  if (/戒指|项链|手链|耳饰|吊坠|珠宝/.test(category)) {
    return [
      { name:"Yuki", text:"细节特写很清楚，刻字位置和金属颜色比单品图更容易理解。", likes:18 },
      { name:"Chen", text:"想看上身比例和不同长度的对比，送礼前会更好选择。", likes:9 },
      { name:"Mina", text:"定制入口和作品故事放在一起很自然。", likes:6 },
    ];
  }
  if (/汽车/.test(category)) {
    return [
      { name:"Drift", text:"安装位置和车内比例表达得很直观，适配车型再明确一些会更好。", likes:14 },
      { name:"Chen", text:"希望补一个夜间灯光下的材质效果。", likes:8 },
      { name:"Mina", text:"颜色和内饰搭配得很协调。", likes:5 },
    ];
  }
  if (/电子|手机|耳机/.test(category)) {
    return [
      { name:"Circuit", text:"设备型号和开孔位置展示得很清楚。", likes:13 },
      { name:"Chen", text:"想看磁吸和保护边框的细节特写。", likes:8 },
      { name:"Mina", text:"这套配色很适合日常使用。", likes:5 },
    ];
  }
  return [
    { name:"Yuki", text:"动态里能看清服装轮廓和面料垂坠，比静态单品图更有参考价值。", likes:18 },
    { name:"Chen", text:"想看看不同身高和尺码的上身效果。", likes:9 },
    { name:"Mina", text:"底部同款入口很自然，不会挡住主体。", likes:6 },
  ];
}

function CommentThreadItem({ comment,busy,onReply,onDeleteRequest,onReport }: {
  comment:ContentComment;
  busy:boolean;
  onReply:(comment:ContentComment)=>void;
  onDeleteRequest:(comment:ContentComment)=>void;
  onReport:(comment:ContentComment)=>void;
}) {
  const unavailable=comment.presentation_state === "hidden" || comment.presentation_state === "deleted";
  return (
    <div className={comment.parent_id ? "ml-5 pl-3" : ""} style={comment.parent_id ? {borderLeft:"2px solid rgba(99,102,241,0.24)"} : undefined}>
      <div className="flex gap-2.5">
        {comment.author.avatar_url && !unavailable ? (
          <OptimizedImage src={comment.author.avatar_url} alt={comment.author.name} className="h-8 w-8 flex-shrink-0 rounded-full object-cover" />
        ) : (
          <div className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-extrabold ${unavailable ? "text-slate-400" : "text-slate-600"}`}>
            {unavailable ? <ShieldAlert size={13} /> : comment.author.name.slice(0,1)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className={`text-[12px] font-extrabold ${unavailable ? "text-muted-foreground" : ""}`}>{comment.author.name}</p>
            {comment.moderation_status === "reviewing" && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-extrabold text-amber-700">审核中</span>}
          </div>
          {comment.parent_author && !unavailable && (
            <p className="mt-0.5 text-[10px] font-bold" style={{color:"#6366f1"}}>回复 @{comment.parent_author.name}</p>
          )}
          <p className={`mt-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed ${unavailable ? "text-slate-400" : "text-muted-foreground"}`}>{comment.body}</p>
          {!unavailable && comment.moderation_status === "active" && (
            <div className="mt-1.5 flex items-center gap-3 text-[10px] font-extrabold text-slate-400">
              <button type="button" onClick={() => onReply(comment)} className="flex items-center gap-1" aria-label={`回复 ${comment.author.name}`}>
                <Reply size={11} /> 回复
              </button>
              {comment.viewer_can_delete ? (
                <button type="button" onClick={() => onDeleteRequest(comment)} disabled={busy} className="flex items-center gap-1 disabled:opacity-50" aria-label={`删除 ${comment.author.name}的评论`}>
                  {busy ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />} 删除
                </button>
              ) : (
                <button type="button" onClick={() => onReport(comment)} disabled={busy} className="flex items-center gap-1 disabled:opacity-50" aria-label={`举报 ${comment.author.name}的评论`}>
                  <Flag size={11} /> 举报
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function nextSheetState(state: SheetState): SheetState {
  return state === "collapsed" ? "half" : state === "half" ? "full" : "half";
}

function previousSheetState(state: SheetState): SheetState {
  return state === "full" ? "half" : "collapsed";
}

type RelatedProductSheetProps = {
  state: SheetState;
  setState: (state: SheetState) => void;
  products: ProductItem[];
  variant?: "hero" | "compact";
  onDetail: (product: ProductItem) => void;
  onCustomize: (product: ProductItem) => void;
  onQuickBuy: (product: ProductItem) => void;
};

function RelatedProductSheet({
  state,
  setState,
  products,
  variant = "compact",
  onDetail,
  onCustomize,
  onQuickBuy,
}: RelatedProductSheetProps) {
    const [dragStartY, setDragStartY] = useState<number | null>(null);
    const [productIndex, setProductIndex] = useState(0);
    const [productDragStartX, setProductDragStartX] = useState<number | null>(null);
    const [productTurn, setProductTurn] = useState({ nonce:0, direction:1 as 1 | -1 });
    const isHero = variant === "hero";
    const heightMap = isHero
      ? { collapsed:82, half:352, full:352 }
      : { collapsed:60, half:154, full:230 };
    const sheetHeight = heightMap[state];
    const expanded = state !== "collapsed";
    const activeProduct = products[Math.min(productIndex, products.length - 1)] ?? products[0];
    const previewProducts = products
      .map((product, index) => ({ product, index }))
      .filter(item => item.index !== productIndex);
    const hint = state === "collapsed" ? "上滑查看同款" : isHero ? "左右滑动查看更多" : state === "half" ? "继续上滑展开" : "下滑收起隐藏";
    const openSheetState = isHero ? "half" : nextSheetState(state);
    const previousSheet = isHero ? "collapsed" : previousSheetState(state);
    const selectProduct = (nextIndex: number) => {
      if (products.length < 2) return;
      if (nextIndex === productIndex) return;
      const clockwise = nextIndex > productIndex || (productIndex === products.length - 1 && nextIndex === 0);
      setProductTurn(turn => ({ nonce:turn.nonce + 1, direction:clockwise ? 1 : -1 }));
      setProductIndex(nextIndex);
    };
    const moveProduct = (direction: 1 | -1) => {
      if (products.length < 2) return;
      const nextIndex = (productIndex + direction + products.length) % products.length;
      setProductTurn(turn => ({ nonce:turn.nonce + 1, direction }));
      setProductIndex(nextIndex);
    };
    const onPointerUp = (clientY: number) => {
      if (dragStartY === null) return;
      const delta = dragStartY - clientY;
      if (delta > 24) setState(openSheetState);
      if (delta < -24) setState(previousSheet);
      setDragStartY(null);
    };
    const onProductPointerUp = (clientX: number) => {
      if (productDragStartX === null) return;
      const delta = productDragStartX - clientX;
      if (delta > 24) moveProduct(1);
      if (delta < -24) moveProduct(-1);
      setProductDragStartX(null);
    };

    return (
      <div
        className="absolute bottom-0 left-0 right-0 z-20 overflow-hidden rounded-t-[28px] border-t border-white/45 bg-white/88 text-foreground shadow-[0_-10px_28px_rgba(15,23,42,0.08)] backdrop-blur-2xl transition-all duration-300"
        data-sheet-state={state}
        style={{height:sheetHeight}}
        onPointerDown={e => { e.stopPropagation(); setDragStartY(e.clientY); }}
        onPointerUp={e => { e.stopPropagation(); onPointerUp(e.clientY); }}
      >
        <button onClick={() => setState(state === "collapsed" ? openSheetState : previousSheet)} className="block w-full px-4 pt-2 text-left">
          <span className="mx-auto mb-2 block h-1.5 w-10 rounded-full bg-slate-300" />
          <span className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-[14px] font-extrabold leading-tight">本场景关联产品</span>
              <span className="mt-0.5 block text-[10px] font-semibold text-muted-foreground">{hint}</span>
            </span>
            <span className="flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-600">
              {products.length} 件 {state === "collapsed" ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </span>
          </span>
        </button>

        <div className={`px-4 pt-3 transition-opacity duration-200 ${expanded ? "opacity-100" : "pointer-events-none opacity-0"}`}>
          {isHero ? (
            <div
              className="relative h-[252px]"
              style={{perspective:"900px"}}
              onPointerDown={e => { e.stopPropagation(); setProductDragStartX(e.clientX); }}
              onPointerUp={e => { e.stopPropagation(); onProductPointerUp(e.clientX); }}
            >
              <div className="absolute right-0 top-8 h-[168px] w-[122px]">
                {previewProducts.map(({product, index}, order) => (
                  <button
                    key={`preview-${product.id}-${productTurn.nonce}`}
                    onClick={() => selectProduct(index)}
                    className="product-preview-card absolute overflow-hidden rounded-[18px] bg-white shadow-lg ring-1 ring-slate-200/80 transition-transform duration-300"
                    style={{
                      width:112,
                      height:150,
                      right: order * 12,
                      top: order * 10,
                      zIndex: 5 - order,
                      transform:`rotate(${order === 0 ? 4 : -3}deg) scale(${order === 0 ? 1 : 0.93})`,
                      opacity: order === 0 ? 0.96 : 0.82,
                      animationDelay:`${order * 42}ms`,
                    }}
                    aria-label={`切换到${product.title}`}
                  >
                    <OptimizedImage src={product.img} alt={product.title} className="h-full w-full object-cover" />
                    <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-2 pb-2 pt-8 text-left text-[10px] font-extrabold text-white">
                      {product.title}
                    </span>
                  </button>
                ))}
              </div>

              <div
                key={`active-${activeProduct.id}-${productTurn.nonce}`}
                className={`product-turn-card relative z-10 w-[256px] overflow-hidden rounded-[22px] bg-white shadow-sm ring-1 ring-slate-200/80 ${productTurn.direction === 1 ? "product-turn-next" : "product-turn-prev"}`}
              >
                <button onClick={() => onDetail(activeProduct)} className="block w-full text-left">
                  <OptimizedImage src={activeProduct.img} alt={activeProduct.title} className="h-[170px] w-full object-cover" />
                  <span className="block px-3 py-2">
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-extrabold">{activeProduct.title}</span>
                        <span className="mt-0.5 block truncate text-[10px] font-semibold text-muted-foreground">{activeProduct.material} · {activeProduct.type} · {activeProduct.size}</span>
                      </span>
                      <span className="text-[15px] font-extrabold text-teal-600">{activeProduct.price}</span>
                    </span>
                  </span>
                </button>
                <div className="grid grid-cols-2 gap-1.5 px-3 pb-2.5">
                  <button onClick={() => onQuickBuy(activeProduct)} className="min-h-9 rounded-full bg-slate-100 px-3 py-1.5 text-[11px] font-bold text-slate-700">购买</button>
                  <button onClick={() => onCustomize(activeProduct)} className="min-h-9 rounded-full px-3 py-1.5 text-[11px] font-bold text-white" style={{background:AG}}>定制同款</button>
                </div>
              </div>

              {products.length > 1 && (
                <div className="absolute bottom-0 left-0 flex items-center gap-1.5">
                  <button onClick={() => moveProduct(-1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition-transform active:scale-95" aria-label="上一个关联产品">
                    <ChevronLeft size={14} />
                  </button>
                  <div className="flex gap-1.5">
                    {products.map((product, index) => (
                      <button
                        key={`dot-${product.id}`}
                        onClick={() => selectProduct(index)}
                        className="flex h-9 w-9 items-center justify-center rounded-full transition-transform active:scale-95"
                        aria-label={`查看第${index + 1}个产品`}
                        aria-current={index === productIndex ? "true" : undefined}
                      >
                        <span className={`h-1.5 rounded-full transition-all ${index === productIndex ? "w-5 bg-teal-500" : "w-1.5 bg-slate-300"}`} />
                      </button>
                    ))}
                  </div>
                  <button onClick={() => moveProduct(1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition-transform active:scale-95" aria-label="下一个关联产品">
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {products.map(product => (
                <div key={`${variant}-${product.id}`} className="flex gap-2 rounded-[14px] bg-slate-50 p-2 ring-1 ring-slate-200/70">
                  <button onClick={() => onDetail(product)} className="flex flex-1 gap-2 text-left">
                    <OptimizedImage src={product.img} alt={product.title} className="h-14 w-14 flex-shrink-0 rounded-[10px] object-cover" />
                    <span className="block min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-extrabold">{product.title}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{product.material}</span>
                      <span className="mt-1 block text-[14px] font-extrabold text-slate-950">{product.price}</span>
                    </span>
                  </button>
                  <div className="flex w-[86px] flex-col gap-1.5">
                    <button onClick={() => onDetail(product)} className="rounded-full bg-white py-1.5 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200">看同款</button>
                    <button onClick={() => onCustomize(product)} className="rounded-full py-1.5 text-[10px] font-bold text-white" style={{background:AG}}>定制同款</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

export function DiscoverPage({ products, onNavigate, onDetail, onCustomize, onCreatorDetail,presentationDemo = false }: { products: ProductItem[]; onNavigate: (t: MainTab) => void; onDetail: (item: ProductItem) => void; onCustomize: (item: ProductItem) => void; onCreatorDetail: (item: ShareItem) => void; presentationDemo?:boolean }) {
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchContentIds,setSearchContentIds]=useState<Set<string> | null>(null);
  const [feed, setFeed] = useState<"recommend"|"following">("recommend");
  const [followed, setFollowed] = useState<Set<number | string>>(new Set([1, 3]));
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set(["scene-gift", "video-tryon"]));
  const [savedStoryIds, setSavedStoryIds] = useState<Set<string>>(new Set(["video-snow-kit"]));
  const [commentOpen, setCommentOpen] = useState<ShareItem | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [localComments, setLocalComments] = useState<Record<string, ContentComment[]>>({});
  const [shareOpen, setShareOpen] = useState<ShareItem | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [remoteComments,setRemoteComments]=useState<ContentComment[]>([]);
  const [remoteCommentsLoading,setRemoteCommentsLoading]=useState(false);
  const [remoteCommentsLoadingMore,setRemoteCommentsLoadingMore]=useState(false);
  const [remoteCommentsNextCursor,setRemoteCommentsNextCursor]=useState<string | null>(null);
  const [remoteCommentsError,setRemoteCommentsError]=useState("");
  const [commentSubmitting,setCommentSubmitting]=useState(false);
  const [replyingTo,setReplyingTo]=useState<ContentComment | null>(null);
  const [deleteTarget,setDeleteTarget]=useState<ContentComment | null>(null);
  const [reportTarget,setReportTarget]=useState<ContentComment | null>(null);
  const [reportCategory,setReportCategory]=useState<ContentReportCategory>("spam");
  const [reportDetails,setReportDetails]=useState("");
  const [reportSubmitting,setReportSubmitting]=useState(false);
  const [interactionBusy,setInteractionBusy]=useState<Set<string>>(new Set());
  const [interactionNotice,setInteractionNotice]=useState("");
  const [quickBuyItem, setQuickBuyItem] = useState<ProductItem | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [remoteFeed,setRemoteFeed]=useState<ShareItem[]>([]);
  const [remoteFeedLoading,setRemoteFeedLoading]=useState(!presentationDemo);
  const [remoteFeedLoadingMore,setRemoteFeedLoadingMore]=useState(false);
  const [remoteFeedNextCursor,setRemoteFeedNextCursor]=useState<string | null>(null);
  const [remoteFeedError,setRemoteFeedError]=useState("");
  const [remoteFeedReloadKey,setRemoteFeedReloadKey]=useState(0);
  const [heroSheetState, setHeroSheetState] = useState<SheetState>("collapsed");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [pausedStoryIds, setPausedStoryIds] = useState<Set<string>>(new Set());
  const [pageHidden, setPageHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  const [gestureStart, setGestureStart] = useState<{ x: number; y: number } | null>(null);
  const commentDialogRef = useDialogAccessibility<HTMLDivElement>(Boolean(commentOpen), () => setCommentOpen(null));
  const commentInputRef=useRef<HTMLInputElement | null>(null);
  const shareDialogRef = useDialogAccessibility<HTMLDivElement>(Boolean(shareOpen), () => {
    setShareOpen(null);
    setShareCopied(false);
  });
  const quickBuyDialogRef = useDialogAccessibility<HTMLDivElement>(Boolean(quickBuyItem), () => setQuickBuyItem(null));
  const publishDialogRef = useDialogAccessibility<HTMLDivElement>(publishOpen, () => setPublishOpen(false));
  const gestureMovedRef = useRef(false);
  const wheelLockRef = useRef(0);
  const storyVideoRef = useRef<HTMLVideoElement>(null);
  const interactionKeysRef=useRef(new Map<string,{ signature:string;key:string }>());
  const noticeTimerRef=useRef<number | null>(null);
  const toggleDemoFollow = (id: number | string) => setFollowed(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const toggleDemoLike = (id: string) => setLikedIds(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const toggleDemoStorySave = (id: string) => setSavedStoryIds(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  useEffect(() => {
    let cancelled=false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (presentationDemo) {
        setRemoteFeed([]);
        setRemoteFeedLoading(false);
        setRemoteFeedLoadingMore(false);
        setRemoteFeedNextCursor(null);
        setRemoteFeedError("");
        return;
      }
      setRemoteFeedLoading(true);
      setRemoteFeedError("");
      void import("../services/contentFeed").then(module => module.loadMappedContentFeed(products,null,20,feed))
        .then(page => {
          if (cancelled) return;
          setRemoteFeed(page.items);
          setRemoteFeedNextCursor(page.nextCursor);
        })
        .catch(error => {
          if (cancelled) return;
          setRemoteFeed([]);
          setRemoteFeedError(formatApiErrorMessage(describeApiError(error,"真实内容流暂时无法读取")));
        })
        .finally(() => { if (!cancelled) setRemoteFeedLoading(false); });
    });
    return () => { cancelled=true; };
  },[presentationDemo,products,remoteFeedReloadKey,feed]);

  const loadMoreRemoteFeed=async () => {
    if (presentationDemo || !remoteFeedNextCursor || remoteFeedLoadingMore) return false;
    setRemoteFeedLoadingMore(true);
    setRemoteFeedError("");
    try {
      const page=await import("../services/contentFeed").then(module => module.loadMappedContentFeed(products,remoteFeedNextCursor,20,feed));
      const mapped=page.items;
      setRemoteFeed(current => {
        const existing=new Set(current.map(item => item.id));
        return [...current,...mapped.filter(item => !existing.has(item.id))];
      });
      setRemoteFeedNextCursor(page.nextCursor);
      return mapped.length > 0;
    } catch (error) {
      setRemoteFeedError(formatApiErrorMessage(describeApiError(error,"更多内容暂时无法读取")));
      return false;
    } finally {
      setRemoteFeedLoadingMore(false);
    }
  };

  const standardTryOnShares: ShareItem[] = TRY_ON_SHARE_STORIES.flatMap(story => {
    const product = products.find(candidate => candidate.id === story.productId) ?? PRODUCTS.find(candidate => candidate.id === story.productId);
    if (!product) return [];
    const creator = getCreatorMeta(product.creator);
    return [{
      ...story,
      kind:"scene" as const,
      product,
      creator:product.creator,
      creatorId:creator.id,
      avatarImg:creator.avatarImg,
      cover:product.img,
      category:product.type,
      price:product.price,
    }];
  });

  const sceneShares: ShareItem[] = [
    ...standardTryOnShares,
    { id:"scene-snow", kind:"scene", product:productById(2), title:"雪场第一天", desc:"银色项链配白色滑雪服，阳光下很出片。", creator:"Li Ming", creatorId:2, avatarImg:getCreatorMeta("Li Ming").avatarImg, cover:"https://images.unsplash.com/photo-1551524559-8af4e6624178?w=900&h=1100&fit=crop&auto=format", tag:"户外场景", category:"项链", price:productById(2).price, likes:426, comments:52, height:276, location:"长白山雪场" },
    { id:"scene-gift", kind:"scene", product:productById(1), title:"纪念日礼物开箱", desc:"猫爪戒指放进礼盒里，比单看产品图更有温度。", creator:"Zhang Wei", creatorId:1, avatarImg:getCreatorMeta("Zhang Wei").avatarImg, cover:"https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900&h=1100&fit=crop&auto=format", tag:"送礼场景", category:"戒指", price:productById(1).price, likes:512, comments:86, height:248, location:"生日晚餐" },
    { id:"scene-outfit", kind:"scene", product:productById(4), title:"黑色西装的耳饰搭配", desc:"极简耳饰把轮廓提亮，不抢衣服但很显精致。", creator:"Chen Xiao", creatorId:4, avatarImg:getCreatorMeta("Chen Xiao").avatarImg, cover:"https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?w=900&h=1100&fit=crop&auto=format", tag:"穿搭场景", category:"耳饰", price:productById(4).price, likes:367, comments:44, height:266, location:"通勤穿搭" },
    { id:"scene-cafe", kind:"scene", product:productById(3), title:"周末咖啡店手链实拍", desc:"手腕活动时不硌手，拍照也有自然的线条感。", creator:"Wang Fang", creatorId:3, avatarImg:getCreatorMeta("Wang Fang").avatarImg, cover:"https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=900&h=1100&fit=crop&auto=format", tag:"使用场景", category:"手链", price:productById(3).price, likes:274, comments:31, height:240, location:"周末咖啡店" },
  ];

  const videoShares: ShareItem[] = HOME_VIDEO_STORIES.slice(1).map(story => {
    const product = productById(story.productId);
    const creator = getCreatorMeta(story.creatorMetaName);
    return {
      ...story,
      kind:"video" as const,
      product,
      creatorId:creator.id,
      avatarImg:creator.avatarImg,
      price:product.price,
    };
  });

  const spotlightProducts: ProductItem[] = [63]
    .map(id => products.find(product => product.id === id) ?? PRODUCTS.find(product => product.id === id))
    .filter((product): product is ProductItem => Boolean(product));
  const spotlightSource = HOME_VIDEO_STORIES[0];
  const spotlightCreator = getCreatorMeta(spotlightSource.creatorMetaName);
  const spotlightVideo: ShareItem = {
    ...spotlightSource,
    id:"video-snow-kit",
    kind:"video",
    product:spotlightProducts[0],
    creatorId:spotlightCreator.id,
    avatarImg:spotlightCreator.avatarImg,
    price:spotlightProducts[0].price,
    likes:1560,
    comments:168,
    height:520,
  };

  const buildRelatedProducts = (primary: ProductItem) => {
    const fashionTypes = ["服装", "T恤", "长袖", "裤子", "半身裙", "睡衣", "滑雪服", "帽子", "鞋履", "服装配饰", "箱包"];
    const relatedTypes = primary.type === "服装配饰"
      ? fashionTypes
      : primary.type === "汽车配饰"
        ? ["汽车配饰"]
        : primary.type === "电子饰品"
          ? ["电子饰品"]
          : primary.type === "箱包"
            ? ["箱包", "服装配饰", "服装"]
            : fashionTypes.includes(primary.type)
              ? fashionTypes
              : products.filter(product => ![...fashionTypes, "滑雪裤", "滑雪头盔", "滑雪板", "汽车配饰", "电子饰品"].includes(product.type)).map(product => product.type);
    const companions = products
      .filter(product => product.id !== primary.id)
      .filter(product => relatedTypes.includes(product.type))
      .slice(0, 2);
    return [primary, ...companions].slice(0, 3);
  };

  const standardTryOnStoryIds = new Set(standardTryOnShares.map(item => item.id));
  const demoFeedStories = [
    spotlightVideo,
    ...standardTryOnShares,
    ...videoShares,
    ...sceneShares.filter(item => !standardTryOnStoryIds.has(item.id)),
  ]
    .map(item => {
      const product = products.find(candidate => candidate.id === item.product.id) ?? item.product;
      return { ...item, product, price: product.price };
    });
  const feedStories = (presentationDemo ? demoFeedStories : remoteFeed)
    .filter(item => feed === "recommend" || (presentationDemo ? followed.has(item.creatorId) : item.viewerFollowing));
  const flowStories = searchContentIds
    ? feedStories.filter(item=>searchContentIds.has(item.id))
    : feedStories.filter(item => matchesDiscoverSearch(item, search));
  const safeIndex = flowStories.length ? Math.min(currentIndex, flowStories.length - 1) : 0;
  const currentStory = flowStories[safeIndex] ?? spotlightVideo;
  const mappedProducts = (currentStory.relatedProductIds ?? [])
    .map(id => products.find(product => product.id === id) ?? PRODUCTS.find(product => product.id === id))
    .filter((product): product is ProductItem => Boolean(product));
  const currentProducts = mappedProducts.length
    ? mappedProducts
    : currentStory.id === spotlightVideo.id
      ? spotlightProducts
      : buildRelatedProducts(currentStory.product);
  const isCurrentSaved = presentationDemo ? savedStoryIds.has(currentStory.id) : Boolean(currentStory.viewerSaved);
  const isCurrentLiked = presentationDemo ? likedIds.has(currentStory.id) : Boolean(currentStory.viewerLiked);
  const isFollowingCurrentCreator = presentationDemo ? followed.has(currentStory.creatorId) : Boolean(currentStory.viewerFollowing);
  const isCurrentPaused = pausedStoryIds.has(currentStory.id);
  const currentCommentCount = currentStory.comments + (presentationDemo ? (localComments[currentStory.id]?.filter(comment => comment.presentation_state === "active").length ?? 0) : 0);
  const hasFlowOverlay = Boolean(searchOpen || commentOpen || shareOpen || quickBuyItem || publishOpen || heroSheetState !== "collapsed");
  const commentOpenId=commentOpen?.id || null;
  useEffect(() => {
    const handleVisibilityChange = () => setPageHidden(document.hidden);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);
  useEffect(() => () => {
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
  },[]);
  useEffect(() => {
    let cancelled=false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!commentOpenId || presentationDemo) {
        setRemoteComments([]);
        setRemoteCommentsLoading(false);
        setRemoteCommentsLoadingMore(false);
        setRemoteCommentsNextCursor(null);
        setRemoteCommentsError("");
        return;
      }
      setRemoteCommentsLoading(true);
      setRemoteCommentsError("");
      void listPublicContentComments(commentOpenId,null,20)
        .then(page => {
          if (cancelled) return;
          setRemoteComments(page.items);
          setRemoteCommentsNextCursor(page.next_cursor || null);
        })
        .catch(error => {
          if (cancelled) return;
          setRemoteComments([]);
          setRemoteCommentsError(formatApiErrorMessage(describeApiError(error,"评论暂时无法读取")));
        })
        .finally(() => { if (!cancelled) setRemoteCommentsLoading(false); });
    });
    return () => { cancelled=true; };
  },[commentOpenId,presentationDemo]);
  useEffect(() => {
    queueMicrotask(() => {
      setReplyingTo(null);
      setDeleteTarget(null);
      setReportTarget(null);
      setReportCategory("spam");
      setReportDetails("");
    });
  },[commentOpenId]);
  useEffect(() => {
    const video = storyVideoRef.current;
    if (!video) return;
    if (isCurrentPaused || pageHidden || hasFlowOverlay) {
      video.pause();
      return;
    }
    video.play().catch(() => undefined);
  }, [currentStory.id, isCurrentPaused, pageHidden, hasFlowOverlay]);
  const toggleStoryPlayback = () => {
    if (gestureMovedRef.current) return;
    setPausedStoryIds(ids => {
      const next = new Set(ids);
      if (next.has(currentStory.id)) next.delete(currentStory.id);
      else next.add(currentStory.id);
      return next;
    });
  };

  const goNextStory = () => {
    if (!flowStories.length) return;
    setCommentOpen(null);
    setShareOpen(null);
    setHeroSheetState("collapsed");
    if (!presentationDemo && safeIndex === flowStories.length - 1 && remoteFeedNextCursor) {
      void loadMoreRemoteFeed().then(hasNew => {
        if (hasNew) setCurrentIndex(index => index + 1);
      });
      return;
    }
    if (flowStories.length < 2) return;
    setCurrentIndex(index => (index + 1) % flowStories.length);
  };

  const goPreviousStory = () => {
    if (flowStories.length < 2) return;
    setCommentOpen(null);
    setShareOpen(null);
    setHeroSheetState("collapsed");
    setCurrentIndex(index => (index - 1 + flowStories.length) % flowStories.length);
  };

  const handleFlowPointerUp = (clientX: number, clientY: number) => {
    if (!gestureStart || hasFlowOverlay) {
      setGestureStart(null);
      return;
    }
    const dx = gestureStart.x - clientX;
    const dy = gestureStart.y - clientY;
    const horizontal = Math.abs(dx);
    const vertical = Math.abs(dy);
    const didSwipe = horizontal > 56 || vertical > 44;
    if (didSwipe) {
      gestureMovedRef.current = true;
      window.setTimeout(() => { gestureMovedRef.current = false; }, 80);
    }
    if (horizontal > vertical && dx > 56) onCreatorDetail(currentStory);
    if (vertical > horizontal && dy > 44) goNextStory();
    if (vertical > horizontal && dy < -44) goPreviousStory();
    setGestureStart(null);
  };

  const handleFlowWheel = (deltaY: number) => {
    if (hasFlowOverlay) return;
    const now = Date.now();
    if (Math.abs(deltaY) < 36 || now - wheelLockRef.current < 620) return;
    wheelLockRef.current = now;
    gestureMovedRef.current = true;
    window.setTimeout(() => { gestureMovedRef.current = false; }, 120);
    if (deltaY > 0) goNextStory();
    else goPreviousStory();
  };
  const resetFilters = () => {
    setSearch("");
    setSearchContentIds(null);
    setSearchOpen(false);
  };
  const openSearch = () => {
    setSearchOpen(true);
  };
  const resolveSearchContent=async (contentId:string) => {
    const existing=feedStories.find(item=>item.id === contentId);
    if (existing || presentationDemo) return existing || null;
    return import("../services/contentFeed").then(module=>module.loadMappedContentItem(products,contentId));
  };
  const handleApplyDiscoverySearch=async (query:string,type:DiscoverySearchType,items:DiscoverySearchResult[]) => {
    if (!["all","content"].includes(type)) return;
    const contentIds=items.filter(item=>item.type === "content").map(item=>item.id);
    if (!contentIds.length) return;
    if (presentationDemo) {
      setSearch(query);
      setSearchContentIds(new Set(contentIds));
    } else {
      const mapped=(await Promise.all(contentIds.map(id=>resolveSearchContent(id).catch(()=>null))))
        .filter((item):item is ShareItem=>Boolean(item));
      if (!mapped.length) {
        showInteractionNotice("结果已找到，但关联商品暂时不可展示");
        return;
      }
      setRemoteFeed(mapped);
      setRemoteFeedNextCursor(null);
      setSearch(query);
      setSearchContentIds(new Set(mapped.map(item=>item.id)));
    }
    setCurrentIndex(0);
    setHeroSheetState("collapsed");
    setSearchOpen(false);
  };
  const handleDiscoveryResult=async (result:DiscoverySearchResult,query:string) => {
    if (result.type === "product") {
      const product=products.find(item=>item.remoteId === result.id || String(item.id) === result.id);
      setSearchOpen(false);
      if (product) onDetail(product);
      else onNavigate("market");
      return;
    }
    if (result.type === "store") {
      setSearchOpen(false);
      onNavigate("market");
      return;
    }
    const contentId=result.type === "content" ? result.id : result.content_id;
    const story=contentId
      ? await resolveSearchContent(contentId).catch(()=>null)
      : feedStories.find(item=>String(item.creatorId) === result.id) || null;
    if (!story) {
      showInteractionNotice("该结果暂时无法打开，请稍后重试");
      return;
    }
    setSearch(query);
    setSearchContentIds(new Set([story.id]));
    setCurrentIndex(0);
    setHeroSheetState("collapsed");
    setSearchOpen(false);
    if (!presentationDemo && !remoteFeed.some(item=>item.id === story.id)) {
      setRemoteFeed([story]);
      setRemoteFeedNextCursor(null);
    }
    if (result.type === "creator") onCreatorDetail(story);
  };
  const formatCount = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : String(n);
  const commentSamples = commentOpen ? commentSamplesFor(commentOpen) : [];
  const demoCommentRecords:ContentComment[]=commentOpen ? [
    ...commentSamples.map((comment,index) => ({
      id:`${commentOpen.id}-sample-${index}`,
      creation_id:commentOpen.id,
      parent_id:null,
      author:{ id:`demo-author-${index}`,name:comment.name,avatar_url:null },
      parent_author:null,
      body:comment.text,
      moderation_status:"active" as const,
      presentation_state:"active" as const,
      viewer_can_delete:false,
      created_at:`2026-07-30T0${Math.max(0,7-index)}:00:00.000Z`,
    })),
    ...(localComments[commentOpen.id] || []),
  ] : [];
  const displayedComments=presentationDemo ? demoCommentRecords : remoteComments;
  const activeCommentStory=commentOpen
    ? (presentationDemo ? commentOpen : remoteFeed.find(item => item.id === commentOpen.id) || commentOpen)
    : null;
  const showInteractionNotice=(message:string) => {
    setInteractionNotice(message);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current=window.setTimeout(() => setInteractionNotice(""),2200);
  };
  const interactionKey=(scope:string,signature:string) => {
    const existing=interactionKeysRef.current.get(scope);
    if (existing?.signature === signature) return existing.key;
    const key=crypto.randomUUID();
    interactionKeysRef.current.set(scope,{ signature,key });
    return key;
  };
  const clearInteractionKey=(scope:string) => interactionKeysRef.current.delete(scope);
  const setBusy=(scope:string,busy:boolean) => setInteractionBusy(current => {
    const next=new Set(current);
    if (busy) next.add(scope); else next.delete(scope);
    return next;
  });
  const patchRemoteStories=(predicate:(item:ShareItem)=>boolean,patch:(item:ShareItem)=>ShareItem) => {
    setRemoteFeed(current => current.map(item => predicate(item) ? patch(item) : item));
  };
  const handleToggleFollow=async () => {
    if (presentationDemo) return toggleDemoFollow(currentStory.creatorId);
    const creatorId=String(currentStory.creatorId);
    const active=!isFollowingCurrentCreator;
    const scope=`follow:${creatorId}`;
    if (interactionBusy.has(scope)) return;
    const signature=String(active);
    const key=interactionKey(scope,signature);
    setBusy(scope,true);
    patchRemoteStories(item => String(item.creatorId) === creatorId,item => ({ ...item,viewerFollowing:active }));
    try {
      await setContentFollow(creatorId,active,key);
      clearInteractionKey(scope);
      showInteractionNotice(active ? "已关注，后续作品会出现在关注流" : "已取消关注");
    } catch (error) {
      patchRemoteStories(item => String(item.creatorId) === creatorId,item => ({ ...item,viewerFollowing:!active }));
      showInteractionNotice(formatApiErrorMessage(describeApiError(error,"关注状态更新失败，已恢复原状态")));
    } finally { setBusy(scope,false); }
  };
  const handleToggleReaction=async (kind:"like" | "save") => {
    if (presentationDemo) return kind === "like" ? toggleDemoLike(currentStory.id) : toggleDemoStorySave(currentStory.id);
    const active=kind === "like" ? !isCurrentLiked : !isCurrentSaved;
    const scope=`${kind}:${currentStory.id}`;
    if (interactionBusy.has(scope)) return;
    const key=interactionKey(scope,String(active));
    setBusy(scope,true);
    patchRemoteStories(item => item.id === currentStory.id,item => kind === "like"
      ? { ...item,viewerLiked:active,likes:Math.max(0,item.likes + (active ? 1 : -1)) }
      : { ...item,viewerSaved:active });
    try {
      await setContentReaction(currentStory.id,kind,active,key);
      clearInteractionKey(scope);
      showInteractionNotice(kind === "like" ? (active ? "已点赞" : "已取消点赞") : (active ? "已收藏到当前账号" : "已取消收藏"));
    } catch (error) {
      patchRemoteStories(item => item.id === currentStory.id,item => kind === "like"
        ? { ...item,viewerLiked:!active,likes:Math.max(0,item.likes + (active ? -1 : 1)) }
        : { ...item,viewerSaved:!active });
      showInteractionNotice(formatApiErrorMessage(describeApiError(error,"互动失败，已恢复原状态")));
    } finally { setBusy(scope,false); }
  };
  const loadMoreComments=async () => {
    if (!commentOpen || !remoteCommentsNextCursor || remoteCommentsLoadingMore) return;
    setRemoteCommentsLoadingMore(true);
    try {
      const page=await listPublicContentComments(commentOpen.id,remoteCommentsNextCursor,20);
      setRemoteComments(current => {
        const ids=new Set(current.map(item => item.id));
        return [...current,...page.items.filter(item => !ids.has(item.id))];
      });
      setRemoteCommentsNextCursor(page.next_cursor || null);
    } catch (error) {
      setRemoteCommentsError(formatApiErrorMessage(describeApiError(error,"更多评论暂时无法读取")));
    } finally { setRemoteCommentsLoadingMore(false); }
  };
  const beginReply=(comment:ContentComment) => {
    setReplyingTo(comment);
    setDeleteTarget(null);
    setReportTarget(null);
    window.setTimeout(() => commentInputRef.current?.focus(),0);
  };
  const submitComment = async () => {
    const text = commentDraft.trim();
    if (!commentOpen || !text || commentSubmitting) return;
    const parentId=replyingTo?.id || null;
    const parentAuthor=replyingTo ? { id:replyingTo.author.id,name:replyingTo.author.name } : null;
    if (presentationDemo) {
      const created:ContentComment={
        id:`demo-comment-${crypto.randomUUID()}`,
        creation_id:commentOpen.id,
        parent_id:parentId,
        author:{ id:"current-user",name:"我",avatar_url:null },
        parent_author:parentAuthor,
        body:text,
        moderation_status:"active",
        presentation_state:"active",
        viewer_can_delete:true,
        created_at:new Date().toISOString(),
      };
      setLocalComments(comments => ({ ...comments,[commentOpen.id]:[...(comments[commentOpen.id] ?? []),created] }));
      setCommentDraft("");
      setReplyingTo(null);
      return;
    }
    const scope=`comment:${commentOpen.id}:${parentId || "root"}`;
    const key=interactionKey(scope,text);
    const temporaryId=`pending-${key}`;
    const optimistic:ContentComment={ id:temporaryId,creation_id:commentOpen.id,parent_id:parentId,author:{ id:"current-user",name:"我" },parent_author:parentAuthor,body:text,moderation_status:"active",presentation_state:"active",viewer_can_delete:true,created_at:new Date().toISOString() };
    setCommentSubmitting(true);
    setRemoteComments(current => [optimistic,...current]);
    patchRemoteStories(item => item.id === commentOpen.id,item => ({ ...item,comments:item.comments + 1 }));
    setCommentDraft("");
    try {
      const created=await createContentComment(commentOpen.id,text,parentId,key);
      clearInteractionKey(scope);
      setRemoteComments(current => current.map(item => item.id === temporaryId ? created : item));
      setReplyingTo(null);
      if (created.moderation_status === "reviewing") {
        patchRemoteStories(item => item.id === commentOpen.id,item => ({ ...item,comments:Math.max(0,item.comments - 1) }));
        showInteractionNotice("评论已提交，审核通过后公开");
      } else showInteractionNotice("评论已发布");
    } catch (error) {
      setRemoteComments(current => current.filter(item => item.id !== temporaryId));
      patchRemoteStories(item => item.id === commentOpen.id,item => ({ ...item,comments:Math.max(0,item.comments - 1) }));
      setCommentDraft(text);
      showInteractionNotice(formatApiErrorMessage(describeApiError(error,"评论发布失败，内容已保留")));
    } finally { setCommentSubmitting(false); }
  };
  const confirmDeleteComment=async () => {
    const target=deleteTarget;
    if (!commentOpen || !target) return;
    const scope=`comment-delete:${target.id}`;
    if (interactionBusy.has(scope)) return;
    if (presentationDemo) {
      setLocalComments(current => ({ ...current,[commentOpen.id]:(current[commentOpen.id] || []).map(comment => comment.id === target.id ? { ...comment,body:"该评论已删除",presentation_state:"deleted",viewer_can_delete:false } : comment) }));
      setDeleteTarget(null);
      showInteractionNotice("评论已删除");
      return;
    }
    const key=interactionKey(scope,"delete");
    const counted=target.presentation_state === "active";
    setBusy(scope,true);
    setRemoteComments(current => current.map(comment => comment.id === target.id ? { ...comment,author:{ id:"",name:"评论作者",avatar_url:null },body:"该评论已删除",presentation_state:"deleted",viewer_can_delete:false } : comment));
    if (counted) patchRemoteStories(item => item.id === commentOpen.id,item => ({ ...item,comments:Math.max(0,item.comments-1) }));
    try {
      await deleteContentComment(target.id,key);
      clearInteractionKey(scope);
      setDeleteTarget(null);
      if (replyingTo?.id === target.id) setReplyingTo(null);
      showInteractionNotice("评论已删除");
    } catch (error) {
      setRemoteComments(current => current.map(comment => comment.id === target.id ? target : comment));
      if (counted) patchRemoteStories(item => item.id === commentOpen.id,item => ({ ...item,comments:item.comments+1 }));
      showInteractionNotice(formatApiErrorMessage(describeApiError(error,"评论删除失败，已恢复原内容")));
    } finally { setBusy(scope,false); }
  };
  const beginReport=(comment:ContentComment) => {
    setReportTarget(comment);
    setReportCategory("spam");
    setReportDetails("");
    setDeleteTarget(null);
    setReplyingTo(null);
  };
  const submitCommentReport=async () => {
    if (!reportTarget || reportSubmitting) return;
    const details=reportDetails.trim();
    if (reportCategory === "other" && details.length < 4) return;
    if (presentationDemo) {
      setReportTarget(null);
      setReportDetails("");
      showInteractionNotice("举报已提交，平台会尽快处理");
      return;
    }
    const scope=`comment-report:${reportTarget.id}`;
    const signature=`${reportCategory}:${details}`;
    const key=interactionKey(scope,signature);
    setReportSubmitting(true);
    try {
      await submitContentReport({ resource_type:"comment",resource_id:reportTarget.id,category:reportCategory,details },key);
      clearInteractionKey(scope);
      setReportTarget(null);
      setReportDetails("");
      showInteractionNotice("举报已提交，平台会尽快处理");
    } catch (error) {
      showInteractionNotice(formatApiErrorMessage(describeApiError(error,"举报提交失败，请稍后重试")));
    } finally { setReportSubmitting(false); }
  };
  const handleShare=async (channel:ContentShareChannel) => {
    if (!shareOpen) return;
    if (presentationDemo) {
      if (channel === "link") {
        setShareCopied(true);
        window.setTimeout(() => setShareCopied(false),1600);
      }
      return;
    }
    const scope=`share:${shareOpen.id}:${channel}`;
    if (interactionBusy.has(scope)) return;
    const key=interactionKey(scope,channel);
    const incrementsCount=channel !== "download";
    setBusy(scope,true);
    if (incrementsCount) patchRemoteStories(item => item.id === shareOpen.id,item => ({ ...item,shares:(item.shares || 0) + 1 }));
    try {
      await recordContentShare(shareOpen.id,channel,key);
      clearInteractionKey(scope);
      if (channel === "link") {
        try {
          if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
          await navigator.clipboard.writeText(`${window.location.origin}/?tab=home&creation=${encodeURIComponent(shareOpen.id)}`);
          setShareCopied(true);
          window.setTimeout(() => setShareCopied(false),1600);
        } catch {
          showInteractionNotice("分享已记录，但浏览器未允许复制链接");
        }
      }
      else showInteractionNotice(channel === "download" ? "保存操作已记录" : "分享操作已记录");
    } catch (error) {
      if (incrementsCount) patchRemoteStories(item => item.id === shareOpen.id,item => ({ ...item,shares:Math.max(0,(item.shares || 0) - 1) }));
      showInteractionNotice(formatApiErrorMessage(describeApiError(error,"分享记录失败，已恢复原状态")));
    } finally { setBusy(scope,false); }
  };

  return (
    <div className="premium-discover relative flex h-full flex-col overflow-hidden bg-background">
      <div className="min-h-0 flex-1 overflow-hidden bg-slate-950">
        {flowStories.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-[24px] bg-card p-8 text-center shadow-sm" style={{border:SOFT_BORDER}}>
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              {remoteFeedLoading ? <Loader2 size={18} className="animate-spin text-muted-foreground" /> : <Search size={18} className="text-muted-foreground" />}
            </div>
            <p className="text-[15px] font-extrabold">{remoteFeedLoading ? "正在同步真实内容" : remoteFeedError ? "内容暂时无法加载" : search || feed === "following" ? "暂时没有匹配内容" : "还没有公开作品"}</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{remoteFeedLoading ? "正在读取经过发布与内容安全校验的作品。" : remoteFeedError || (search || feed === "following") ? remoteFeedError || "换一个关键词，或者回到推荐内容流。" : "完成创作后，你可以成为第一位发布者。"}</p>
            {!remoteFeedLoading && <button onClick={() => {
              if (remoteFeedError) setRemoteFeedReloadKey(value => value + 1);
              else if (search || feed === "following") { setFeed("recommend");resetFilters();setCurrentIndex(0); }
              else setPublishOpen(true);
            }}
              className="mt-4 rounded-full px-4 py-2 text-[12px] font-bold text-white"
              style={{background:AG}}>
              {remoteFeedError ? "重新加载" : search || feed === "following" ? "回到推荐" : "发布第一件作品"}
            </button>}
          </div>
        ) : (
          <section className="h-full">
            <div
              className="relative h-full overflow-hidden bg-slate-950 transition-all duration-300 ease-out"
              data-active-story={currentStory.id}
              style={{
                transform: commentOpen ? "translateY(-46px) scale(0.9)" : "translateY(0) scale(1)",
                transformOrigin: "top center",
                boxShadow: commentOpen ? "0 18px 52px rgba(15,23,42,0.22)" : "none",
              }}
              onPointerDown={e => { gestureMovedRef.current = false; setGestureStart({ x:e.clientX, y:e.clientY }); }}
              onPointerUp={e => handleFlowPointerUp(e.clientX, e.clientY)}
              onWheel={e => handleFlowWheel(e.deltaY)}
            >
              <button
                onClick={() => { if (currentStory.kind === "video") toggleStoryPlayback(); }}
                className="block h-full w-full text-left"
                aria-label={currentStory.kind === "video" ? (isCurrentPaused ? "播放视频" : "暂停视频") : "查看场景"}
              >
                {currentStory.kind === "video" && currentStory.videoUrl ? (
                  <video
                    key={currentStory.id}
                    ref={storyVideoRef}
                    src={currentStory.videoUrl}
                    poster={currentStory.cover}
                    muted
                    loop
                    playsInline
                    preload="metadata"
                    className="h-full w-full object-cover opacity-95"
                  />
                ) : (
                  <OptimizedImage priority src={currentStory.cover} alt={currentStory.title} className="h-full w-full object-cover opacity-95 transition-transform duration-500" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-black/18" />
                {currentStory.kind === "video" && isCurrentPaused && (
                  <span className="absolute left-1/2 top-[40%] flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 shadow-sm">
                    <Play size={26} fill="#0F172A" className="ml-1 text-slate-900" />
                  </span>
                )}
                {currentStory.kind === "video" && !isCurrentPaused && (
                  <span className="absolute left-1/2 top-[40%] flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/18 text-white opacity-0 backdrop-blur-sm transition-opacity active:opacity-100">
                    <Pause size={20} fill="#fff" />
                  </span>
                )}
              </button>

              <div className="pointer-events-none absolute left-0 right-0 top-0 z-30 px-5 pt-8">
                <div className="pointer-events-auto flex items-start justify-between gap-4">
                  <div className="flex items-end gap-4 drop-shadow-[0_3px_12px_rgba(0,0,0,0.34)]">
                    {(["recommend","following"] as const).map(tab => (
                      <button
                        key={tab}
                        onClick={() => { setFeed(tab); setSearch(""); setSearchContentIds(null); setSearchOpen(false); setCurrentIndex(0); setHeroSheetState("collapsed"); }}
                        className={`relative inline-flex min-h-11 items-center pb-1 text-[20px] font-extrabold leading-none tracking-tight transition-colors ${feed===tab ? "text-white" : "text-white/52"}`}
                        aria-pressed={feed === tab}
                      >
                        {tab === "recommend" ? "推荐" : "关注"}
                        {feed === tab && <span className="absolute bottom-0 left-0 h-0.5 w-7 rounded-full bg-cyan-300" />}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => searchOpen ? setSearchOpen(false) : openSearch()}
                      className={`relative flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-white shadow-[0_8px_24px_rgba(0,0,0,0.22)] ring-1 ring-white/20 backdrop-blur-xl transition-transform active:scale-95 ${searchOpen ? "bg-white/28" : "bg-black/28"}`}
                      aria-label="搜索内容"
                      aria-expanded={searchOpen}
                      aria-controls="discover-search-panel"
                    >
                      <Search size={18} />
                      {search && !searchOpen && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-cyan-300 ring-2 ring-slate-900/40" />}
                    </button>
                  </div>
                </div>
                {searchOpen && (
                  <Suspense fallback={<div className="pointer-events-auto mt-3 flex items-center justify-center gap-2 rounded-[24px] bg-white/96 py-8 text-[11px] font-bold text-slate-400 shadow-sm"><Loader2 size={16} className="animate-spin" />正在载入搜索</div>}>
                    <DiscoverSearchPanel
                      stories={feedStories}
                      products={products}
                      presentationDemo={presentationDemo}
                      initialQuery={search}
                      onClose={()=>setSearchOpen(false)}
                      onApply={handleApplyDiscoverySearch}
                      onSelect={handleDiscoveryResult}
                    />
                  </Suspense>
                )}
              </div>

              <div
                className="absolute right-4 z-10 flex flex-col items-center gap-3 text-white drop-shadow-[0_3px_12px_rgba(0,0,0,0.38)] transition-all duration-300 ease-out"
                style={{bottom: heroSheetState === "collapsed" ? 150 : 350}}
              >
                <div className="flex flex-col items-center">
                  <button onClick={() => onCreatorDetail(currentStory)} className="transition-transform active:scale-95" aria-label="进入作者主页">
                    <OptimizedImage src={currentStory.avatarImg} alt={currentStory.creator} className="h-11 w-11 rounded-full border-2 border-cyan-200 object-cover shadow-sm" />
                  </button>
                  <button
                    onClick={() => void handleToggleFollow()}
                    disabled={interactionBusy.has(`follow:${String(currentStory.creatorId)}`)}
                    className="-mt-3 flex h-11 w-11 items-center justify-center transition-transform active:scale-90"
                    aria-label={isFollowingCurrentCreator ? "取消关注作者" : "关注作者"}
                    aria-pressed={isFollowingCurrentCreator}
                  >
                    <span
                      className="flex h-5 w-5 items-center justify-center rounded-full border border-white/90 shadow-sm"
                      style={{background:isFollowingCurrentCreator ? "rgba(255,255,255,0.94)" : AG, color:isFollowingCurrentCreator ? "#0F172A" : "#FFFFFF"}}
                    >
                      {isFollowingCurrentCreator ? <Check size={12} strokeWidth={2.6} /> : <Plus size={13} strokeWidth={2.5} />}
                    </span>
                  </button>
                </div>
                <button onClick={() => void handleToggleReaction("like")} disabled={interactionBusy.has(`like:${currentStory.id}`)} className="flex min-w-11 flex-col items-center gap-1 text-[12px] font-extrabold transition-transform active:scale-95 disabled:opacity-60" aria-label={isCurrentLiked ? "取消点赞" : "点赞"} aria-pressed={isCurrentLiked}>
                  <Heart size={27} fill={isCurrentLiked ? "#F43F5E" : "#fff"} className={isCurrentLiked ? "text-rose-500" : "text-white"} />
                  {formatCount(presentationDemo && isCurrentLiked ? currentStory.likes + 1 : currentStory.likes)}
                </button>
                <button onClick={() => { setHeroSheetState("collapsed"); setCommentOpen(currentStory); }} className="flex min-w-11 flex-col items-center gap-1 text-[12px] font-extrabold transition-transform active:scale-95" aria-label="查看评论">
                  <MessageSquare size={26} fill="#fff" className="text-white" />
                  {currentCommentCount}
                </button>
                <button onClick={() => void handleToggleReaction("save")} disabled={interactionBusy.has(`save:${currentStory.id}`)} className="flex min-w-11 flex-col items-center gap-1 text-[12px] font-extrabold transition-transform active:scale-95 disabled:opacity-60" aria-label={isCurrentSaved ? "取消收藏内容" : "收藏内容"} aria-pressed={isCurrentSaved}>
                  <Star size={27} fill={isCurrentSaved ? "#FACC15" : "#fff"} className={isCurrentSaved ? "text-amber-300" : "text-white"} />
                  {isCurrentSaved ? "已收藏" : "收藏"}
                </button>
                <button
                  onClick={() => { setHeroSheetState("collapsed"); setShareOpen(currentStory); }}
                  className="flex min-w-11 flex-col items-center gap-1 text-[12px] font-extrabold transition-transform active:scale-95"
                  aria-label="分享视频"
                >
                  <Share2 size={25} className="text-white" />
                  {!presentationDemo && (currentStory.shares || 0) > 0 ? formatCount(currentStory.shares || 0) : "分享"}
                </button>
              </div>

              <div className="absolute left-0 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center">
                {flowStories.slice(0, 8).map((story, index) => (
                  <button
                    key={story.id}
                    onClick={() => { setCurrentIndex(index); setHeroSheetState("collapsed"); }}
                    className="flex h-10 w-10 items-center justify-center rounded-full transition-transform active:scale-95"
                    aria-label={`切换到${story.title}`}
                    aria-current={safeIndex === index ? "true" : undefined}
                  >
                    <span className={`rounded-full transition-all ${safeIndex === index ? "h-7 w-1.5 bg-white" : "h-1.5 w-1.5 bg-white/45"}`} />
                  </button>
                ))}
              </div>

              <div
                className="absolute left-5 right-20 z-10 max-w-[270px] text-white transition-all duration-300"
                style={{bottom: heroSheetState === "collapsed" ? 102 : 348}}
              >
                <button onClick={() => onCreatorDetail(currentStory)} className="mb-2 flex min-h-9 max-w-full items-center gap-2 rounded-full bg-white/16 px-2 py-1.5 text-left shadow-sm backdrop-blur-md transition-transform active:scale-95">
                  <OptimizedImage src={currentStory.avatarImg} alt={currentStory.creator} className="h-[22px] w-[22px] rounded-full border border-white/40 object-cover" />
                  <span className="truncate text-[11px] font-extrabold">{currentStory.creator}</span>
                  <span className="rounded-full bg-white/18 px-1.5 py-0.5 text-[9px] font-bold text-white/76">创作者</span>
                  <ChevronRight size={12} />
                </button>
                <h3 className="text-[22px] font-extrabold leading-[1.15] tracking-tight drop-shadow-[0_4px_14px_rgba(0,0,0,0.34)]">{currentStory.title}</h3>
                <p className="mt-1.5 max-w-[260px] text-[12px] leading-5 text-white/82 line-clamp-2">{currentStory.desc}</p>
              </div>

              <RelatedProductSheet
                state={heroSheetState}
                setState={setHeroSheetState}
                products={currentProducts}
                variant="hero"
                onDetail={onDetail}
                onCustomize={onCustomize}
                onQuickBuy={setQuickBuyItem}
              />
            </div>
          </section>
        )}
      </div>

      {interactionNotice && (
        <div role="status" aria-live="polite" className="pointer-events-none absolute left-1/2 top-20 z-[70] max-w-[82%] -translate-x-1/2 rounded-full border border-white/65 bg-slate-950/82 px-4 py-2 text-center text-[11px] font-extrabold text-white shadow-[0_12px_30px_rgba(15,23,42,0.24)] backdrop-blur-xl">
          {interactionNotice}
        </div>
      )}

      {commentOpen && (
        <div
          ref={commentDialogRef}
          data-dialog-layer
          className="absolute inset-0 z-50 flex items-end"
          style={{background:"linear-gradient(180deg, rgba(248,250,252,0.02) 0%, rgba(8,12,26,0.08) 46%, rgba(8,12,26,0.22) 100%)"}}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="discover-comments-title" className="w-full rounded-t-[26px] bg-card/98 px-5 pt-3 pb-6 shadow-[0_-20px_52px_rgba(15,23,42,0.22)] ring-1 ring-white/70 backdrop-blur-2xl">
            <span className="mx-auto mb-3 block h-1.5 w-11 rounded-full bg-slate-300" />
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p id="discover-comments-title" className="text-[17px] font-extrabold leading-tight">评论</p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {commentOpen.title} · {(activeCommentStory?.comments || 0) + (presentationDemo ? (localComments[commentOpen.id]?.filter(comment => comment.presentation_state === "active").length ?? 0) : 0)} 条
                </p>
              </div>
              <button onClick={() => setCommentOpen(null)} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-muted" aria-label="关闭评论">
                <X size={14} />
              </button>
            </div>

            <div className="max-h-[250px] space-y-3 overflow-y-auto scrollbar-hide pr-1">
              {!presentationDemo && remoteCommentsLoading && (
                <div className="flex items-center justify-center gap-2 py-8 text-[12px] font-bold text-muted-foreground">
                  <Loader2 size={15} className="animate-spin" /> 正在读取评论
                </div>
              )}
              {!presentationDemo && !remoteCommentsLoading && remoteCommentsError && (
                <div className="rounded-[14px] bg-rose-50 px-3 py-3 text-center text-[11px] font-bold text-rose-700">
                  {remoteCommentsError}
                </div>
              )}
              {!remoteCommentsLoading && !remoteCommentsError && displayedComments.length === 0 && (
                <div className="py-8 text-center text-[12px] font-bold text-muted-foreground">还没有评论，来说说你的想法</div>
              )}
              {displayedComments.map(comment => (
                <CommentThreadItem
                  key={comment.id}
                  comment={comment}
                  busy={interactionBusy.has(`comment-delete:${comment.id}`) || (reportSubmitting && reportTarget?.id === comment.id)}
                  onReply={beginReply}
                  onDeleteRequest={target => { setDeleteTarget(target);setReportTarget(null);setReplyingTo(null); }}
                  onReport={beginReport}
                />
              ))}
              {!presentationDemo && remoteCommentsNextCursor && (
                <button type="button" onClick={() => void loadMoreComments()} disabled={remoteCommentsLoadingMore} className="mx-auto flex items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 text-[10px] font-extrabold text-muted-foreground disabled:opacity-60">
                  {remoteCommentsLoadingMore && <Loader2 size={11} className="animate-spin" />} 加载更多
                </button>
              )}
            </div>

            {deleteTarget && (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-[16px] bg-rose-50 px-3 py-2.5">
                <p className="text-[11px] font-bold text-rose-700">删除后正文不可恢复，回复关系会保留占位。</p>
                <div className="flex flex-shrink-0 gap-1.5">
                  <button type="button" onClick={() => setDeleteTarget(null)} className="rounded-full bg-white px-3 py-1.5 text-[10px] font-extrabold text-slate-600">取消</button>
                  <button type="button" onClick={() => void confirmDeleteComment()} disabled={interactionBusy.has(`comment-delete:${deleteTarget.id}`)} className="rounded-full bg-rose-600 px-3 py-1.5 text-[10px] font-extrabold text-white disabled:opacity-50">确认删除</button>
                </div>
              </div>
            )}

            {reportTarget ? (
              <div className="mt-3 rounded-[18px] bg-amber-50 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[12px] font-extrabold text-slate-900">举报 @{reportTarget.author.name} 的评论</p>
                    <p className="mt-0.5 text-[10px] text-slate-500">平台只会收到举报理由，不会在事件日志复制评论正文。</p>
                  </div>
                  <button type="button" onClick={() => setReportTarget(null)} className="flex h-7 w-7 items-center justify-center rounded-full bg-white" aria-label="取消举报"><X size={12} /></button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {COMMENT_REPORT_OPTIONS.map(option => (
                    <button key={option.value} type="button" onClick={() => setReportCategory(option.value)} aria-pressed={reportCategory === option.value} className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold ${reportCategory === option.value ? "bg-slate-950 text-white" : "bg-white text-slate-600"}`}>
                      {option.label}
                    </button>
                  ))}
                </div>
                <textarea value={reportDetails} onChange={event => setReportDetails(event.target.value)} maxLength={1000} rows={2} placeholder={reportCategory === "other" ? "请至少说明 4 个字符" : "补充说明（选填）"} className="mt-2 w-full resize-none rounded-[12px] bg-white px-3 py-2 text-[11px] outline-none ring-1 ring-slate-200" />
                <button type="button" onClick={() => void submitCommentReport()} disabled={reportSubmitting || (reportCategory === "other" && reportDetails.trim().length < 4)} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full bg-slate-950 py-2 text-[11px] font-extrabold text-white disabled:opacity-40">
                  {reportSubmitting && <Loader2 size={12} className="animate-spin" />} 提交举报
                </button>
              </div>
            ) : (
              <>
                {replyingTo && (
                  <div className="mt-3 flex items-center justify-between rounded-[14px] bg-slate-50 px-3 py-2 text-[10px] font-extrabold" style={{color:"#4f46e5"}}>
                    <span className="truncate">正在回复 @{replyingTo.author.name}</span>
                    <button type="button" onClick={() => setReplyingTo(null)} className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-white" aria-label="取消回复"><X size={11} /></button>
                  </div>
                )}
                <div className="mt-3 flex items-center gap-2 rounded-[18px] bg-muted/60 p-2 shadow-inner">
                  <input
                    ref={commentInputRef}
                    value={commentDraft}
                    onChange={event => setCommentDraft(event.target.value)}
                    maxLength={1000}
                    placeholder={replyingTo ? `回复 @${replyingTo.author.name}` : "说说你对这个场景的想法"}
                    className="min-w-0 flex-1 bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground/60"
                  />
                  <button
                    onClick={() => void submitComment()}
                    className="rounded-full px-4 py-2 text-[12px] font-extrabold text-white disabled:opacity-40"
                    style={{background:AG}}
                    disabled={!commentDraft.trim() || commentSubmitting}
                  >
                    {commentSubmitting ? <Loader2 size={14} className="animate-spin" /> : replyingTo ? "回复" : "发布"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {shareOpen && (
        <div ref={shareDialogRef} data-dialog-layer className="absolute inset-0 z-50 flex items-end" style={{background:"rgba(8,12,26,0.24)"}}>
          <div role="dialog" aria-modal="true" aria-labelledby="discover-share-title" className="w-full rounded-t-[26px] bg-card/98 px-5 pt-3 pb-7 shadow-[0_-20px_52px_rgba(15,23,42,0.22)] ring-1 ring-white/70 backdrop-blur-2xl">
            <span className="mx-auto mb-3 block h-1.5 w-11 rounded-full bg-slate-300" />
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p id="discover-share-title" className="text-[17px] font-extrabold leading-tight">分享视频</p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{shareOpen.title} · 分享场景和同款产品</p>
              </div>
              <button onClick={() => { setShareOpen(null); setShareCopied(false); }} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-muted" aria-label="关闭分享">
                <X size={14} />
              </button>
            </div>

            <div className="mb-4 flex items-center gap-3 rounded-[18px] bg-muted/45 p-2.5">
              <OptimizedImage src={shareOpen.cover} alt={shareOpen.title} className="h-16 w-16 flex-shrink-0 rounded-[14px] object-cover" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-extrabold">{shareOpen.title}</p>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">{shareOpen.desc}</p>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[
                { label:"微信", desc:"分享给好友", Icon:Share2,channel:"wechat" as const },
                { label:"海报", desc:"生成场景卡", Icon:ImageIcon,channel:"poster" as const },
                { label:"链接", desc:"复制链接", Icon:ChevronRight,channel:"link" as const },
                { label:"保存", desc:"保存视频", Icon:Download,channel:"download" as const },
              ].map(({label, desc, Icon,channel}) => (
                <button
                  key={label}
                  onClick={() => void handleShare(channel)}
                  disabled={interactionBusy.has(`share:${shareOpen.id}:${channel}`)}
                  className="rounded-[16px] bg-background p-3 text-center shadow-sm ring-1 ring-slate-200/70 transition-transform active:scale-95 disabled:opacity-60"
                >
                  <span className="mx-auto flex h-9 w-9 items-center justify-center rounded-full text-white" style={{background:AG}}>
                    <Icon size={16} />
                  </span>
                  <span className="mt-2 block text-[12px] font-extrabold">{label}</span>
                  <span className="mt-0.5 block text-[9px] leading-tight text-muted-foreground">{desc}</span>
                </button>
              ))}
            </div>

            {shareCopied && (
              <div className="mt-3 rounded-full bg-emerald-50 px-3 py-2 text-center text-[11px] font-extrabold text-emerald-700">
                已复制分享链接
              </div>
            )}
          </div>
        </div>
      )}

      {quickBuyItem && (
        <div ref={quickBuyDialogRef} data-dialog-layer className="absolute inset-0 z-50 flex items-end" style={{background:"rgba(8,12,26,0.36)"}}>
          <div role="dialog" aria-modal="true" aria-labelledby="discover-buy-title" className="w-full bg-card rounded-t-[24px] px-5 pt-5 pb-7" style={{boxShadow:"0 -12px 40px rgba(8,12,26,0.18)"}}>
            <div className="flex items-start gap-3 mb-4">
              <OptimizedImage src={quickBuyItem.img} alt={quickBuyItem.title} className="w-14 h-14 rounded-[12px] object-cover border border-border" />
              <div className="flex-1 min-w-0">
                <p id="discover-buy-title" className="font-extrabold text-[16px] leading-tight">{quickBuyItem.title}</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">{quickBuyItem.material} · {quickBuyItem.size} · 现货同款</p>
              </div>
              <button onClick={() => setQuickBuyItem(null)} className="w-8 h-8 rounded-full bg-muted flex items-center justify-center" aria-label="关闭">
                <X size={14} />
              </button>
            </div>
            <div className="rounded-[14px] bg-muted/45 px-4 py-3 mb-4 space-y-2">
              {[["商品金额", quickBuyItem.price], ["定制服务", "¥0"], ["顺丰保价", "已包含"]].map(([k,v]) => (
                <div key={k} className="flex justify-between text-[12px]">
                  <span className="text-muted-foreground">{k}</span>
                  <span className="font-bold">{v}</span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => { const item = quickBuyItem; setQuickBuyItem(null); onDetail(item); }}
                className="py-3 rounded-[15px] border border-border text-[13px] font-bold text-foreground">
                查看详情
              </button>
              <button onClick={() => { setQuickBuyItem(null); onNavigate("profile"); }}
                className="py-3 rounded-[15px] text-[13px] font-bold text-white flex items-center justify-center gap-1.5"
                style={{background:AG}}>
                <CircleCheckBig size={14} /> 确认购买
              </button>
            </div>
          </div>
        </div>
      )}

      {publishOpen && (
        <div ref={publishDialogRef} data-dialog-layer className="absolute inset-0 z-50 flex items-end" style={{background:"rgba(8,12,26,0.36)"}}>
          <div role="dialog" aria-modal="true" aria-labelledby="discover-publish-title" className="max-h-[86vh] w-full overflow-y-auto rounded-t-[24px] bg-card px-5 pb-7 pt-5 scrollbar-hide" style={{boxShadow:"0 -12px 40px rgba(8,12,26,0.18)"}}>
            <div className="flex items-center justify-between mb-4">
              <div>
                <p id="discover-publish-title" className="text-[16px] font-extrabold">发布作品</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">{presentationDemo ? "选择你想分享的内容类型" : "从私人作品中提交真实公开内容"}</p>
              </div>
              <button onClick={() => setPublishOpen(false)} className="w-8 h-8 rounded-full bg-muted flex items-center justify-center" aria-label="关闭发布方式">
                <X size={14} />
              </button>
            </div>
            {presentationDemo ? <div className="space-y-2">
              {[
                { label:"发布产品", desc:"发布设计作品本身，适合购买和定制", Icon:Gem },
                { label:"发布场景图", desc:"分享佩戴、穿搭、使用或送礼场景", Icon:Images },
                { label:"发布视频", desc:"分享上手、穿搭、户外或开箱动态", Icon:Video },
              ].map(({label, desc, Icon}) => (
                <button key={label} onClick={() => { setPublishOpen(false); onNavigate("create"); }}
                  className="w-full flex items-center gap-3 rounded-[16px] border border-border bg-background p-3.5 text-left transition-transform active:scale-[0.99]">
                  <span className="w-11 h-11 rounded-[14px] flex items-center justify-center text-white flex-shrink-0" style={{background:AG}}>
                    <Icon size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-extrabold">{label}</span>
                    <span className="block text-[11px] text-muted-foreground mt-0.5">{desc}</span>
                  </span>
                  <ChevronRight size={16} className="text-muted-foreground" />
                </button>
              ))}
            </div> : <Suspense fallback={<div className="flex items-center justify-center gap-2 py-12 text-[12px] font-bold text-muted-foreground"><Loader2 size={16} className="animate-spin" />正在载入发布管理</div>}><ConsumerContentPublicationPanel onCreate={() => { setPublishOpen(false);onNavigate("create"); }} onPublished={() => setRemoteFeedReloadKey(value => value + 1)} /></Suspense>}
          </div>
        </div>
      )}
    </div>
  );
}
