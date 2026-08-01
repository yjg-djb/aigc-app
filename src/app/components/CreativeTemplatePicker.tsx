import { useState } from "react";
import {
  ChevronRight,
  Image as ImageIcon,
  Search,
  X,
} from "lucide-react";
import type { CreativeTemplate } from "../data/createTemplates";
import type { RecentCreativeTemplate } from "../services/api";
import { useDialogAccessibility } from "../hooks/useDialogAccessibility";
import { OptimizedImage } from "./OptimizedImage";
import { ACTION_GRADIENT as AG } from "../styles/tokens";

const TEMPLATE_TABS: [CreativeTemplate["category"], string][] = [
  ["recommended", "推荐"],
  ["shop", "店铺"],
  ["creator", "我的作品"],
  ["saved", "我的收藏"],
];

function getProductPaths(type: string) {
  switch (type) {
    case "necklace": return (
      <>
        <path d="M4 5 Q14 21 24 5" stroke="#8B5CF6" strokeWidth="2.4" strokeLinecap="round" fill="none"/>
        <line x1="14" y1="21" x2="14" y2="17" stroke="#8B5CF6" strokeWidth="2" strokeLinecap="round"/>
        <circle cx="14" cy="24" r="3.2" fill="#8B5CF6" opacity="0.85"/>
        <circle cx="14" cy="24" r="1.5" fill="#F5F3FF"/>
      </>
    );
    case "bracelet": return (
      <>
        <path d="M6 21 A10 10 0 1 1 22 21" stroke="#06B6D4" strokeWidth="2.6" strokeLinecap="round" fill="none"/>
        <circle cx="6" cy="21" r="2.2" fill="#06B6D4" opacity="0.7"/>
        <circle cx="22" cy="21" r="2.2" fill="#06B6D4" opacity="0.7"/>
        <circle cx="14" cy="4" r="1.4" fill="#06B6D4" opacity="0.4"/>
      </>
    );
    case "earring": return (
      <>
        <circle cx="14" cy="6" r="2.6" fill="#F97316" opacity="0.9"/>
        <line x1="14" y1="8.6" x2="14" y2="13" stroke="#F97316" strokeWidth="1.8" strokeLinecap="round"/>
        <path d="M8.5 13 L14 27 L19.5 13 Z" fill="#F97316" opacity="0.22"/>
        <path d="M8.5 13 L14 27 L19.5 13" stroke="#F97316" strokeWidth="2.2" strokeLinejoin="round" fill="none"/>
      </>
    );
    case "pendant": return (
      <>
        <line x1="14" y1="1" x2="14" y2="5" stroke="#10B981" strokeWidth="2" strokeLinecap="round"/>
        <path d="M14 5 L22 14 L14 26 L6 14 Z" stroke="#10B981" strokeWidth="2.2" strokeLinejoin="round" fill="#10B981" fillOpacity="0.12"/>
        <path d="M6 14 L14 5 L22 14 L14 17 Z" fill="#10B981" opacity="0.38"/>
      </>
    );
    case "figure": return (
      <>
        <path d="M7 21 L7 12 L14 7.5 L21 12 L21 21 L14 25.5 Z" stroke="#64748B" strokeWidth="2.1" strokeLinejoin="round" fill="#64748B" fillOpacity="0.08"/>
        <path d="M7 12 L14 16.5 L21 12" stroke="#64748B" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
        <line x1="14" y1="16.5" x2="14" y2="25.5" stroke="#64748B" strokeWidth="1.8" strokeLinecap="round"/>
      </>
    );
    case "jacket": return (
      <>
        <path d="M9 5 L14 8 L19 5 L23 10 L20 13 L20 25 L8 25 L8 13 L5 10 Z" stroke="#4A718A" strokeWidth="2.1" strokeLinejoin="round" fill="#4A718A" fillOpacity="0.12"/>
        <path d="M14 8 L14 25" stroke="#4A718A" strokeWidth="1.8" strokeLinecap="round"/>
        <path d="M9 5 Q11 10 14 10 Q17 10 19 5" stroke="#4A718A" strokeWidth="1.6" strokeLinecap="round" fill="none"/>
      </>
    );
    case "snowboard": return (
      <>
        <path d="M9 3 C15 2 21 5 23 11 C25 18 20 25 13 26 C8 27 4 25 5 21 C6 16 12 14 17 12 C20 11 21 8 18 6 C15 4 11 5 9 7 Z" stroke="#668D85" strokeWidth="2.1" strokeLinejoin="round" fill="#668D85" fillOpacity="0.12"/>
        <path d="M8 21 C12 19 15 17 19 14" stroke="#668D85" strokeWidth="1.7" strokeLinecap="round"/>
        <circle cx="14" cy="17" r="1.4" fill="#668D85" />
        <circle cx="18" cy="14" r="1.4" fill="#668D85" opacity="0.72"/>
      </>
    );
    default: return (
      <>
        <ellipse cx="14" cy="14" rx="10" ry="5.5" stroke="#4A718A" strokeWidth="2.6" strokeLinecap="round" fill="none"/>
        <path d="M4 14 L4 18 Q4 24 14 24 Q24 24 24 18 L24 14" stroke="#4A718A" strokeWidth="2.6" strokeLinecap="round" fill="none"/>
        <ellipse cx="14" cy="18" rx="10" ry="5.5" stroke="#4A718A" strokeWidth="2.6" strokeLinecap="round" fill="none" opacity="0.35"/>
      </>
    );
  }
}

function ProductIcon({
  type,
  size = 52,
}: {
  type: string;
  size?: number;
}) {
  const iconSize = Math.round(size * 0.54);
  const radius = Math.round(size * 0.27);
  const backgrounds: Record<string, string> = {
    ring:"#EFF6FF",
    necklace:"#F5F3FF",
    bracelet:"#ECFEFF",
    earring:"#FFF7ED",
    pendant:"#ECFDF5",
    figure:"#F1F5F9",
    jacket:"#E0F2FE",
    snowboard:"#ECFDF5",
  };
  const background = backgrounds[type] ?? "#EFF6FF";
  return (
    <div
      style={{
        width:size,
        height:size,
        borderRadius:radius,
        background,
        display:"flex",
        alignItems:"center",
        justifyContent:"center",
      }}
    >
      <svg width={iconSize} height={iconSize} viewBox="0 0 28 28" fill="none">
        {getProductPaths(type)}
      </svg>
    </div>
  );
}

export function CreativeTemplatePicker({
  open,
  templates,
  recentTemplates = [],
  recentLoading = false,
  onClose,
  onSelect,
}: {
  open: boolean;
  templates: CreativeTemplate[];
  recentTemplates?: RecentCreativeTemplate[];
  recentLoading?: boolean;
  onClose: () => void;
  onSelect: (template: CreativeTemplate) => void;
}) {
  const [activeTab, setActiveTab] = useState<CreativeTemplate["category"]>("recommended");
  const [search, setSearch] = useState("");
  const [productType, setProductType] = useState("全部");
  const [visibleLimit, setVisibleLimit] = useState(8);
  const dialogRef = useDialogAccessibility<HTMLDivElement>(open, onClose);

  if (!open) return null;

  const tabTemplates = templates.filter(template => template.category === activeTab);
  const productTypes = ["全部", ...new Set(tabTemplates.map(template => template.productType))];
  const query = search.trim().toLowerCase();
  const shownTemplates = tabTemplates.filter(template => (
    (productType === "全部" || template.productType === productType)
    && (!query || [template.title, template.productType, template.source, template.sourceType, ...template.tags]
      .some(value => value.toLowerCase().includes(query)))
  ));
  const renderedTemplates = shownTemplates.slice(0, visibleLimit);
  const remainingCount = Math.max(0, shownTemplates.length - renderedTemplates.length);
  const recentItems = recentTemplates
    .map(recent => ({
      recent,
      template: templates.find(item => item.id === recent.templateKey),
    }))
    .filter((item): item is {
      recent: RecentCreativeTemplate;
      template: CreativeTemplate;
    } => Boolean(item.template))
    .slice(0, 6);

  return (
    <div ref={dialogRef} data-testid="creative-template-picker" data-dialog-layer role="dialog" aria-modal="true" aria-labelledby="creative-template-picker-title" className="absolute inset-0 z-40 bg-[#F7F8FB]">
      <div className="flex h-full flex-col px-4 pb-4 pt-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 id="creative-template-picker-title" className="text-[25px] font-extrabold text-slate-950">选择其他模板</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">当前已推荐默认商品模板，也可以切换其他来源</p>
          </div>
          <button
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-slate-200"
            aria-label="关闭模板选择"
          >
            <X size={18} />
          </button>
        </div>

        {(recentLoading || recentItems.length > 0) && (
          <section aria-label="最近使用模板" className="mb-3">
            <div className="mb-1.5 flex items-center justify-between px-1">
              <p className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
                最近使用
              </p>
              <p className="text-[9px] font-bold text-slate-400">仅当前账号可见</p>
            </div>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 scrollbar-hide">
              {recentLoading && recentItems.length === 0
                ? [0, 1, 2].map(item => (
                    <div
                      key={item}
                      className="h-20 w-28 flex-shrink-0 animate-pulse rounded-2xl bg-slate-200"
                    />
                  ))
                : recentItems.map(({ recent, template }) => (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => onSelect(template)}
                      className="flex w-36 flex-shrink-0 items-center gap-2 rounded-2xl bg-white p-1.5 text-left shadow-sm ring-1 ring-slate-200"
                    >
                      <OptimizedImage
                        src={template.img}
                        alt=""
                        width={56}
                        height={64}
                        className="h-16 w-14 flex-shrink-0 rounded-xl object-cover"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-[11px] font-extrabold text-slate-900">
                          {template.title}
                        </span>
                        <span className="mt-1 block truncate text-[9px] font-bold text-slate-400">
                          {recent.useCount} 次使用
                        </span>
                      </span>
                    </button>
                  ))}
            </div>
          </section>
        )}

        <div className="mb-3 grid grid-cols-4 rounded-full bg-white p-1 shadow-sm ring-1 ring-slate-200">
          {TEMPLATE_TABS.map(([id, label]) => (
            <button
              key={id}
              onClick={() => {
                setActiveTab(id);
                setProductType("全部");
                setVisibleLimit(8);
              }}
              aria-pressed={activeTab === id}
              className={`h-9 rounded-full text-[12px] font-extrabold ${activeTab === id ? "text-white" : "text-slate-500"}`}
              style={activeTab === id ? {background:AG} : undefined}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mb-2.5 flex h-10 items-center gap-2 rounded-[14px] bg-white px-3 shadow-sm ring-1 ring-slate-200">
          <Search size={15} className="flex-shrink-0 text-slate-400" />
          <input
            value={search}
            onChange={event => { setSearch(event.target.value); setVisibleLimit(8); }}
            placeholder="搜索模板、品类、店铺或风格"
            aria-label="搜索创作模板"
            className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-slate-400"
          />
          {search && <button type="button" onClick={() => setSearch("")} aria-label="清空模板搜索" className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400"><X size={12} /></button>}
        </div>

        <div className="mb-2.5 -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 scrollbar-hide" aria-label="模板品类筛选">
          {productTypes.map(type => (
            <button
              key={type}
              type="button"
              onClick={() => { setProductType(type); setVisibleLimit(8); }}
              aria-pressed={productType === type}
              className={`h-7 flex-shrink-0 rounded-full px-2.5 text-[10px] font-extrabold ${productType === type ? "bg-slate-950 text-white" : "bg-white text-slate-500 ring-1 ring-slate-200"}`}
            >
              {type}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-bold text-slate-400">
            <span>{shownTemplates.length} 个匹配模板</span>
            {(query || productType !== "全部") && <button type="button" onClick={() => { setSearch(""); setProductType("全部"); setVisibleLimit(8); }} className="text-slate-600">清除筛选</button>}
          </div>
          <div className="grid gap-3">
            {renderedTemplates.length ? renderedTemplates.map(item => (
              <button
                key={item.id}
                onClick={() => onSelect(item)}
                className="flex gap-3 rounded-[24px] bg-white p-2 text-left shadow-[0_12px_34px_rgba(15,23,42,0.08)] ring-1 ring-slate-100"
              >
                <OptimizedImage src={item.img} alt={item.title} width={128} height={122} className="h-[122px] w-[128px] flex-shrink-0 rounded-[20px] object-cover" />
                <div className="flex min-w-0 flex-1 flex-col py-1 pr-1">
                  <div className="mb-2 flex items-center gap-2">
                    <ProductIcon type={item.icon} size={32} />
                    <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-extrabold text-slate-600">{item.sourceType}</span>
                  </div>
                  <h3 className="truncate text-[17px] font-extrabold text-slate-950">{item.title}</h3>
                  <p className="mt-1 text-[12px] font-medium text-slate-500">{item.productType} · {item.source}</p>
                  <div className="mt-auto flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-400">可定制属性 {Object.keys(item.attrs).length} 组</span>
                    <span className="flex items-center gap-1 text-[12px] font-extrabold text-[#0891B2]">
                      选择
                      <ChevronRight size={15} />
                    </span>
                  </div>
                </div>
              </button>
            )) : (
              <div className="flex h-56 flex-col items-center justify-center rounded-[24px] bg-white text-center shadow-sm">
                <ImageIcon size={34} className="mb-3 text-slate-300" />
                <p className="text-[15px] font-extrabold text-slate-800">{query || productType !== "全部" ? "没有匹配的模板" : "这里还没有模板"}</p>
                <p className="mt-1 text-[12px] text-slate-500">{query || productType !== "全部" ? "换个关键词或品类试试" : "可以先从推荐模板开始"}</p>
                {(query || productType !== "全部") && <button type="button" onClick={() => { setSearch(""); setProductType("全部"); }} className="mt-3 h-8 rounded-full bg-slate-950 px-4 text-[10px] font-extrabold text-white">查看当前来源全部模板</button>}
              </div>
            )}
            {remainingCount > 0 && (
              <button
                type="button"
                onClick={() => setVisibleLimit(limit => limit + 8)}
                className="h-11 rounded-[15px] bg-white text-[11px] font-extrabold text-slate-700 shadow-sm ring-1 ring-slate-200"
                aria-label={`加载更多模板，剩余 ${remainingCount} 个`}
              >
                加载更多模板 · 还有 {remainingCount} 个
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
