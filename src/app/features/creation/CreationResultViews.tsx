import { useState } from "react";
import { Sparkles, Box, ShoppingBag, ShoppingCart, ChevronLeft, CheckCircle2, ChevronDown, ChevronUp, Check } from "lucide-react";
import type { ProductItem } from "../catalog/viewModel";
import { PRODUCTS } from "../../demo/fixtures/catalog";
import type { CreatedProductPayload, DesignSelection } from "./types";

const AG = "linear-gradient(135deg,#090909 0%,#242424 100%)";
const AGS = "linear-gradient(135deg,#FFFFFF 0%,#F2F2F2 100%)";
const SOFT_BORDER = "1px solid rgba(10,10,10,0.09)";
const SOFT_SHADOW = "0 10px 28px rgba(0,0,0,0.07)";

export function AIResultsView({ payload, onBack, onSelect }: { payload: CreatedProductPayload; onBack: () => void; onSelect: (selection: DesignSelection) => void }) {
  const [chosen, setChosen] = useState<number|null>(null);
  const [tab, setTab] = useState<number|null>(null);
  const isOutdoor = ["服装", "滑雪服", "滑雪板"].includes(payload.item.type);
  const isJewelry = ["戒指", "项链", "手链", "耳饰", "吊坠"].includes(payload.item.type);
  const relatedImages = PRODUCTS
    .filter(product => product.id !== payload.item.id && (
      isOutdoor
        ? ["服装", "滑雪服", "滑雪板"].includes(product.type)
        : isJewelry
          ? ["戒指", "项链", "手链", "耳饰", "吊坠"].includes(product.type)
          : product.type === payload.item.type
    ))
    .map(product => product.img);
  const styles = isOutdoor
    ? ["雪场主视觉", "高对比拼色", "极简机能"]
    : isJewelry
      ? ["极简纪念", "立体细节", "几何抽象"]
      : ["品牌极简", "个性图案", "礼物版本"];
  const descriptions = isOutdoor
    ? [
        "保留现有版型和运动性能，用清晰主色建立雪场识别度，适合动态拍摄。",
        "使用更醒目的拼色与编号系统，强化团队感和远距离辨识度。",
        "减少装饰元素，以材质、结构线和小面积标识呈现机能感。",
      ]
    : isJewelry
      ? [
          "保留当前轮廓，用轻量线条和专属符号表达纪念意义，适合日常佩戴。",
          "强化主石或主题元素的立体层次，让细节在近距离更有辨识度。",
          "将主题转化成几何语言，整体更现代，也方便继续加入名字或日期。",
        ]
      : [
          "保留产品结构，用更克制的配色和标识建立专属版本。",
          "增加主题图案与名字信息，让作品更具个人辨识度。",
          "围绕送礼场景调整配色与文字，兼顾展示效果和使用体验。",
        ];
  const options: DesignSelection[] = styles.map((style, index) => ({
    id: index + 1,
    label: `方案 ${String.fromCharCode(65 + index)}`,
    style,
    material: payload.attrs.material || payload.item.material,
    price: payload.item.price,
    score: [96, 92, 88][index],
    desc: descriptions[index],
    img: index === 0 ? payload.item.img : (relatedImages[index - 1] ?? payload.item.img),
  }));
  const chosenOption = options.find(d => d.id === chosen);
  const decisionStats = [
    ["3", "可选方案"],
    ["96%", "最高匹配"],
    ["7-14天", "制作周期"],
  ];
  const compactDetails = (option: DesignSelection) => isOutdoor
    ? [["材质", option.material], ["风格", option.style], ["可调整", "配色 / 图案"]]
    : isJewelry
      ? [["材质", option.material], ["预算", option.price], ["刻字", "支持"]]
      : [["材质", option.material], ["风格", option.style], ["文字", "支持"]];
  const expandedDetails = (option: DesignSelection) => isOutdoor
    ? [["基础模板", payload.item.title], ["建议风格", option.style], ["可调整内容", "配色 / 图案 / 标识"], ["预计价格", option.price], ["预计周期", "10–18 个工作日"]]
    : [["基础模板", payload.item.title], ["建议风格", option.style], ["材质", option.material], ["预计价格", option.price], ["预计周期", "7–14 个工作日"]];

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <div className="px-5 pt-12 pb-3 border-b border-border flex-shrink-0 bg-[#F6F7FB]/92 backdrop-blur-2xl">
        <button onClick={onBack} className="flex items-center gap-1 text-[13px] text-muted-foreground font-medium mb-2">
          <ChevronLeft size={15} /> 重新生成
        </button>
        <h1 className="text-[22px] font-extrabold" style={{fontFamily:"'Plus Jakarta Sans',sans-serif"}}>AI 设计方案</h1>
        <p className="text-[12px] text-muted-foreground mt-0.5">已为你生成 3 个专属设计方案，选择最满意的继续</p>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hide px-5 pt-4 pb-24">
        <div className="grid grid-cols-3 gap-2 mb-4">
          {decisionStats.map(([value, label]) => (
            <div key={label} className="rounded-[12px] bg-card px-3 py-2 text-center shadow-sm" style={{border:SOFT_BORDER}}>
              <p className="text-[15px] font-extrabold leading-none" style={{background:AG,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{value}</p>
              <p className="text-[9px] text-muted-foreground mt-1">{label}</p>
            </div>
          ))}
        </div>
        <div className="rounded-[14px] px-4 py-3 mb-4" style={{background:AGS,border:"1px solid rgba(20,184,166,0.18)"}}>
          <div className="flex items-start gap-2">
            <Sparkles size={14} className="text-teal-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-[12px] font-bold text-foreground">推荐先看方案 A</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed mt-0.5">它与当前模板和你的创作方向最匹配，也保留了继续调整的空间。</p>
            </div>
          </div>
        </div>
        <div className="space-y-4">
          {options.map(d => (
            <div key={d.id} onClick={() => setChosen(d.id)} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") setChosen(d.id); }}
              className={`w-full text-left rounded-[14px] border-2 overflow-hidden transition-all cursor-pointer ${chosen===d.id?"border-teal-500 shadow-lg":"border-border shadow-sm"} bg-card`}
              style={chosen===d.id ? {boxShadow:SOFT_SHADOW} : undefined}>
              <div className="relative h-52 bg-gray-100">
                <img src={d.img} alt={d.label} className="w-full h-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                <div className="absolute top-3 left-3 flex gap-2">
                  <span className="text-[12px] font-bold text-white bg-black/40 backdrop-blur-sm px-3 py-1 rounded-full">{d.label}</span>
                  <span className="text-[12px] font-bold text-white bg-black/40 backdrop-blur-sm px-3 py-1 rounded-full">{d.style}</span>
                </div>
                <div className="absolute bottom-3 left-3 right-3">
                  <div className="flex items-end justify-between">
                    <div>
                      <p className="text-[11px] text-white/70 font-medium">{d.material}</p>
                      <p className="text-[18px] font-extrabold text-white leading-tight">{d.price}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-white/70">方案匹配</p>
                      <p className={`text-[22px] font-extrabold leading-tight ${d.score>=95?"text-emerald-400":d.score>=85?"text-blue-300":"text-amber-400"}`}>{d.score}
                        <span className="text-[12px]">%</span>
                      </p>
                    </div>
                  </div>
                </div>
                {chosen===d.id && (
                  <div className="absolute top-3 right-3 w-7 h-7 rounded-full flex items-center justify-center" style={{background:AG}}>
                    <Check size={13} className="text-white" />
                  </div>
                )}
              </div>
              <div className="p-4">
                <p className="text-[13px] text-muted-foreground leading-relaxed">{d.desc}</p>
                <div className="grid grid-cols-3 gap-2 mt-3">
                  {compactDetails(d).map(([k,v]) => (
                    <div key={k} className="rounded-[10px] bg-muted/50 px-2 py-1.5">
                      <p className="text-[9px] text-muted-foreground">{k}</p>
                      <p className="text-[10px] font-bold text-foreground truncate">{v}</p>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2 mt-3">
                  <button onClick={e => {e.stopPropagation(); setTab(tab===d.id?null:d.id);}}
                    className="text-[11px] font-semibold text-teal-700 border border-teal-200 px-3 py-1.5 rounded-xl flex items-center gap-1">
                    查看详情 {tab===d.id ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                </div>
                {tab===d.id && (
                  <div className="mt-3 pt-3 border-t border-border space-y-1.5">
                    {expandedDetails(d).map(([k,v]) => (
                      <div key={k} className="flex justify-between text-[12px]">
                        <span className="text-muted-foreground">{k}</span>
                        <span className="font-semibold">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* sticky bottom CTA */}
      <div className="flex-shrink-0 px-5 pb-6 pt-3 bg-card border-t border-border">
        <button disabled={!chosenOption} onClick={() => chosenOption && onSelect(chosenOption)}
          className={`w-full py-4 rounded-[18px] text-white font-bold text-[14px] flex items-center justify-center gap-2 transition-all ${!chosen?"opacity-40 cursor-not-allowed":"active:scale-[0.99]"}`}
          style={{background:AG}}>
          <Sparkles size={15} /> 使用{chosenOption?.label ?? "方案"}生成作品
        </button>
        <p className="text-center text-[11px] text-muted-foreground mt-2">确认后可查看作品信息、购买或加入购物车</p>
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
