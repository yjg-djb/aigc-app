import { Eye, Heart, Sparkles } from "lucide-react";
import { OptimizedImage } from "./OptimizedImage";

export type MarketTemplateCardData = {
  id: number;
  image: string;
  fallbackImage: string;
  title: string;
  price: string;
  category: string;
  material: string;
  source: string;
  creationCount: number;
  customizable: boolean;
};

type SharedProps = {
  template: MarketTemplateCardData;
  saved: boolean;
  onToggleSave: () => void;
  onDetail: () => void;
  onCustomize: () => void;
  onBuy: () => void;
};

function CapabilityBadge({ customizable }: { customizable: boolean }) {
  return (
    <span
      className={`inline-flex h-8 w-8 items-center justify-center rounded-full shadow-sm backdrop-blur ${
        customizable
          ? "bg-slate-950 text-white ring-1 ring-white/35"
          : "bg-white/78 text-slate-600 ring-1 ring-slate-300"
      }`}
      aria-label={customizable ? "支持 AI 定制" : "仅支持直接购买"}
      title={customizable ? "支持 AI 定制" : "仅支持直接购买"}
    >
      <Sparkles size={14} strokeWidth={customizable ? 2.4 : 1.8} fill={customizable ? "currentColor" : "none"} />
    </span>
  );
}

export function FeaturedMarketTemplateCard({ template, saved, onToggleSave, onDetail, onCustomize, onBuy }: SharedProps) {
  return (
    <article className="deferred-render-card w-[282px] flex-shrink-0 overflow-hidden rounded-[24px] bg-white shadow-[0_12px_30px_rgba(15,23,42,0.08)] ring-1 ring-black/[0.06]">
      <div className="relative h-[174px] overflow-hidden">
        <button onClick={onDetail} className="block h-full w-full text-left" aria-label={`查看模板：${template.title}`}>
          <OptimizedImage
            src={template.image}
            fallbackSrc={template.fallbackImage}
            alt={template.title}
            width={282}
            height={174}
            className="h-full w-full object-cover transition-transform duration-500 hover:scale-[1.03]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/5 to-black/10" />
          <div className="absolute left-3 top-3">
            <CapabilityBadge customizable={template.customizable} />
          </div>
          <div className="absolute bottom-3 left-3 right-12 text-white">
            <p className="text-[17px] font-extrabold leading-tight tracking-tight">{template.title}</p>
            <p className="mt-1 text-[11px] font-semibold text-white/78">{template.creationCount > 0 ? `已有 ${template.creationCount} 次创作` : "等待你的第一次创造"}</p>
          </div>
        </button>
        <button onClick={onToggleSave} className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/92 text-slate-700 shadow-sm backdrop-blur" aria-label={saved ? "取消收藏" : "收藏模板"}>
          <Heart size={13} className={saved ? "fill-slate-950 text-slate-950" : "text-slate-600"} />
        </button>
      </div>

      <div className="p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-[11px] font-bold text-slate-500">来自 {template.source}</p>
            <p className="mt-1 text-[12px] font-extrabold text-slate-950">基础价格 {template.price}</p>
          </div>
          <span className="flex-shrink-0 rounded-full bg-slate-100 px-2 py-1 text-[9px] font-bold text-slate-500">{template.category}</span>
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          {template.customizable ? (
            <button onClick={onCustomize} className="flex h-9 items-center justify-center gap-1.5 rounded-[13px] bg-slate-950 text-[11px] font-extrabold text-white shadow-[0_8px_18px_rgba(0,0,0,0.16)]">
              <Sparkles size={12} /> 开始创作
            </button>
          ) : (
            <button onClick={onDetail} className="flex h-9 items-center justify-center gap-1.5 rounded-[13px] bg-slate-950 text-[11px] font-extrabold text-white">
              <Eye size={12} /> 查看模板
            </button>
          )}
          <button onClick={template.customizable ? onDetail : onBuy} className="h-9 rounded-[13px] bg-slate-100 text-[11px] font-extrabold text-slate-700 ring-1 ring-slate-200">
            {template.customizable ? "查看模板" : "立即购买"}
          </button>
        </div>
      </div>
    </article>
  );
}

export function MarketTemplateCard({ template, saved, onToggleSave, onDetail, onCustomize, onBuy }: SharedProps) {
  return (
    <article className="deferred-render-card min-w-0 overflow-hidden rounded-[20px] bg-white shadow-[0_8px_24px_rgba(15,23,42,0.065)] ring-1 ring-black/[0.055]">
      <div className="relative h-[190px] overflow-hidden">
        <button onClick={onDetail} className="block h-full w-full text-left" aria-label={`查看模板：${template.title}`}>
          <OptimizedImage
            src={template.image}
            fallbackSrc={template.fallbackImage}
            alt={template.title}
            width={190}
            height={190}
            className="h-full w-full object-cover transition-transform duration-500 hover:scale-[1.03]"
          />
          <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/38 to-transparent" />
          <div className="absolute left-2.5 top-2.5"><CapabilityBadge customizable={template.customizable} /></div>
        </button>
        <button onClick={onToggleSave} className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-white/92 text-slate-700 shadow-sm backdrop-blur" aria-label={saved ? "取消收藏" : "收藏模板"}>
          <Heart size={13} className={saved ? "fill-slate-950 text-slate-950" : "text-slate-600"} />
        </button>
      </div>

      <div className="p-3">
        <button onClick={onDetail} className="block w-full text-left">
          <h3 className="truncate text-[14px] font-extrabold text-slate-950">{template.title}</h3>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-[12px] font-extrabold text-slate-900">{template.price} 起</span>
            <span className="truncate text-[10px] font-semibold text-slate-400">{template.creationCount > 0 ? `${template.creationCount} 次创作` : "全新模板"}</span>
          </div>
          <p className="mt-1.5 truncate text-[11px] font-semibold text-slate-500">来自 {template.source}</p>
        </button>

        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          {template.customizable ? (
            <button onClick={onCustomize} className="flex h-9 items-center justify-center gap-1 rounded-[12px] bg-slate-950 text-[11px] font-extrabold text-white">
              <Sparkles size={11} /> 开始创作
            </button>
          ) : (
            <button onClick={onDetail} className="h-9 rounded-[12px] bg-slate-950 text-[11px] font-extrabold text-white">查看模板</button>
          )}
          <button onClick={template.customizable ? onDetail : onBuy} className="h-9 rounded-[12px] bg-slate-100 text-[11px] font-extrabold text-slate-600 ring-1 ring-slate-200">
            {template.customizable ? "查看模板" : "立即购买"}
          </button>
        </div>
      </div>
    </article>
  );
}
