import { ArrowRight, Box, Layers, Sparkles } from "lucide-react";

type ProductTemplateDetailIntroProps = {
  customizable: boolean;
  creationCount: number;
  options: string[];
  onStartCreate: () => void;
};

export function ProductTemplateDetailIntro({ customizable, creationCount, options, onStartCreate }: ProductTemplateDetailIntroProps) {
  if (!customizable) {
    return (
      <section className="rounded-[20px] bg-white p-4 shadow-sm ring-1 ring-black/[0.06]">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px] bg-slate-100 text-slate-700">
            <Box size={17} />
          </div>
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-400">成品设计</p>
            <h2 className="mt-1 text-[15px] font-extrabold text-slate-950">这款产品仅支持直接购买</h2>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">可以查看细节并选择规格；如需个性化创作，请返回市场选择带有“AI 可定制”标识的模板。</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-[22px] bg-slate-950 text-white shadow-[0_14px_34px_rgba(0,0,0,0.16)]">
      <div className="p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <Sparkles size={13} />
            <span className="text-[10px] font-extrabold tracking-[0.08em] text-white/72">AI 创作模板</span>
          </div>
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-bold text-white/65">已有 {creationCount} 次创作</span>
        </div>

        <h2 className="mt-3 text-[19px] font-extrabold leading-tight tracking-[-0.02em]">从这个模板，创造你的版本</h2>
        <p className="mt-1.5 text-[11px] leading-5 text-white/62">保留可生产的基础结构，用 AI 改变材质、配色、图案和专属细节。</p>

        <div className="mt-3 flex items-center rounded-[14px] bg-white/[0.07] px-3 py-2.5">
          <span className="text-[10px] font-extrabold">产品模板</span>
          <ArrowRight size={11} className="mx-2 text-white/32" />
          <span className="text-[10px] font-extrabold">AI 共创</span>
          <ArrowRight size={11} className="mx-2 text-white/32" />
          <span className="text-[10px] font-extrabold">个性化实物</span>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {options.slice(0, 5).map(option => (
            <span key={option} className="rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-bold text-white/68">{option}</span>
          ))}
        </div>
      </div>

      <button onClick={onStartCreate} className="flex h-12 w-full items-center justify-center gap-2 bg-white text-[13px] font-extrabold text-slate-950 transition-colors hover:bg-slate-100">
        <Layers size={14} />
        以此模板开始创作
        <ArrowRight size={14} />
      </button>
    </section>
  );
}
