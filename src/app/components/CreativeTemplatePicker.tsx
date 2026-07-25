import { useState } from "react";
import {
  ChevronRight,
  Image as ImageIcon,
  X,
} from "lucide-react";
import type { CreativeTemplate } from "../data/createTemplates";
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
  onClose,
  onSelect,
}: {
  open: boolean;
  templates: CreativeTemplate[];
  onClose: () => void;
  onSelect: (template: CreativeTemplate) => void;
}) {
  const [activeTab, setActiveTab] = useState<CreativeTemplate["category"]>("recommended");

  if (!open) return null;

  const shownTemplates = templates.filter(template => template.category === activeTab);

  return (
    <div data-testid="creative-template-picker" className="absolute inset-0 z-40 bg-[#F7F8FB]">
      <div className="flex h-full flex-col px-4 pb-4 pt-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-[25px] font-extrabold text-slate-950">选择其他模板</h2>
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

        <div className="mb-3 grid grid-cols-4 rounded-full bg-white p-1 shadow-sm ring-1 ring-slate-200">
          {TEMPLATE_TABS.map(([id, label]) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              aria-pressed={activeTab === id}
              className={`h-9 rounded-full text-[12px] font-extrabold ${activeTab === id ? "text-white" : "text-slate-500"}`}
              style={activeTab === id ? {background:AG} : undefined}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="grid gap-3">
            {shownTemplates.length ? shownTemplates.map(item => (
              <button
                key={item.id}
                onClick={() => onSelect(item)}
                className="flex gap-3 rounded-[24px] bg-white p-2 text-left shadow-[0_12px_34px_rgba(15,23,42,0.08)] ring-1 ring-slate-100"
              >
                <img src={item.img} alt={item.title} className="h-[122px] w-[128px] flex-shrink-0 rounded-[20px] object-cover" />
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
                <p className="text-[15px] font-extrabold text-slate-800">这里还没有模板</p>
                <p className="mt-1 text-[12px] text-slate-500">可以先从推荐模板开始</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
