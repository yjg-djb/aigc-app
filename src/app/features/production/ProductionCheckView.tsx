import { useState } from "react";
import { Box, ChevronLeft, CheckCircle2, AlertTriangle, Sliders, Clock, Zap, BarChart2 } from "lucide-react";
import { PROD_CHECKS } from "../../demo/fixtures/productionChecks";

const AG = "linear-gradient(135deg,#090909 0%,#242424 100%)";

function ScoreBar({ score, ok }: { score: number; ok: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${ok ? "" : "bg-amber-400"}`}
          style={{ width: `${score}%`, ...(ok ? { background: AG } : {}) }} />
      </div>
      <span className={`text-[11px] font-bold w-7 text-right ${ok ? "text-blue-600" : "text-amber-600"}`}>{score}</span>
    </div>
  );
}

export function ProductionCheckView({ onBack, onContinue }: { onBack: () => void; onContinue: () => void }) {
  const [optimized, setOptimized] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  const checks = optimized
    ? PROD_CHECKS.map(c => c.ok ? c : { ...c, score:95, ok:true, note:"已自动优化：连接处加厚至 1.2mm，结构稳定性提升" })
    : PROD_CHECKS;

  const overall = Math.round(checks.reduce((a,c) => a+c.score, 0) / checks.length);

  const handleOptimize = () => {
    setOptimizing(true);
    setTimeout(() => { setOptimizing(false); setOptimized(true); setManualOpen(false); }, 1500);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background">
      <div className="px-5 pt-12 pb-3 border-b border-border flex-shrink-0 bg-[#F6F7FB]/92 backdrop-blur-2xl">
        <button onClick={onBack} className="flex items-center gap-1 text-[13px] text-muted-foreground font-medium mb-2">
          <ChevronLeft size={15} /> 返回方案选择
        </button>
        <h1 className="text-[22px] font-extrabold" style={{fontFamily:"'Plus Jakarta Sans',sans-serif"}}>AI 品质检测</h1>
        <p className="text-[12px] text-muted-foreground mt-0.5">猫爪银戒 · 方案 A · 极简线条</p>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hide px-5 pt-4 pb-24">
        {/* overall score */}
        <div className="rounded-2xl p-5 text-white text-center mb-4" style={{background:AG}}>
          <p className="text-[13px] font-semibold opacity-80 mb-1">AI 品质综合评分</p>
          <p className="text-[52px] font-extrabold leading-none mb-1">{overall}<span className="text-[22px]"> 分</span></p>
          <p className="text-[12px] opacity-75">{overall>=90?"设计优秀，可直接定制":overall>=75?"设计良好，建议优化后定制":"存在建议，可一键优化"}</p>
        </div>

        {/* dimension checks */}
        <div className="bg-card rounded-2xl border border-border p-4 mb-4">
          <h3 className="font-bold text-[14px] mb-4 flex items-center gap-2"><BarChart2 size={15} className="text-blue-500" />设计品质检测</h3>
          <div className="space-y-4">
            {checks.map((c,i) => (
              <div key={i}>
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-1.5">
                    {c.ok ? <CheckCircle2 size={13} className="text-emerald-500" /> : <AlertTriangle size={13} className="text-amber-500" />}
                    <span className="text-[13px] font-semibold">{c.label}</span>
                  </div>
                  <span className={`text-[11px] font-bold ${c.ok?"text-emerald-600":"text-amber-600"}`}>{c.score} 分</span>
                </div>
                <ScoreBar score={c.score} ok={c.ok} />
                <p className="text-[11px] text-muted-foreground mt-1">{c.note}</p>
              </div>
            ))}
          </div>
        </div>

        {/* warnings */}
        {!optimized && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-4">
            <div className="flex items-start gap-2 mb-3">
              <AlertTriangle size={15} className="text-amber-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-[13px] text-amber-800">发现 1 个品质建议</p>
                <p className="text-[12px] text-amber-700 mt-0.5 leading-relaxed">猫耳连接处细节可进一步优化，建议将连接处加粗至 1.2mm，提升整体精致感与耐用性。</p>
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={handleOptimize} disabled={optimizing}
                className={`flex-1 py-2.5 rounded-xl text-white font-bold text-[13px] flex items-center justify-center gap-1.5 ${optimizing?"opacity-70":""}`}
                style={{background:AG}}>
                {optimizing ? <><div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />优化中…</> : <><Zap size={13} />一键优化</>}
              </button>
              <button onClick={() => setManualOpen(v => !v)}
                className="flex-1 py-2.5 rounded-xl border border-amber-300 text-amber-700 font-bold text-[13px]">
                {manualOpen ? "收起调整" : "手动调整"}
              </button>
            </div>
          </div>
        )}

        {manualOpen && !optimized && (
          <div className="bg-card border border-border rounded-2xl p-4 mb-4 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <Sliders size={14} className="text-teal-600" />
              <p className="font-bold text-[13px]">细节调整</p>
            </div>
            <div className="space-y-3">
              {[
                ["连接处厚度", "0.7mm", "1.2mm"],
                ["浮雕深度", "0.35mm", "0.45mm"],
                ["边缘圆角", "轻微", "更圆润"],
              ].map(([label, before, after]) => (
                <div key={label} className="rounded-[12px] bg-muted/40 px-3 py-2.5">
                  <div className="flex justify-between text-[11px] mb-1.5">
                    <span className="font-semibold">{label}</span>
                    <span className="text-emerald-600 font-bold">{before} → {after}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white overflow-hidden">
                    <div className="h-full rounded-full" style={{width:"76%",background:AG}} />
                  </div>
                </div>
              ))}
            </div>
            <button onClick={handleOptimize}
              className="w-full mt-3 py-2.5 rounded-xl text-white font-bold text-[13px] flex items-center justify-center gap-1.5"
              style={{background:AG}}>
              <CheckCircle2 size={13} /> 应用这些调整
            </button>
          </div>
        )}

        {optimized && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 mb-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 size={15} className="text-emerald-500" />
              <p className="font-bold text-[13px] text-emerald-800">已完成优化，方案已就绪</p>
            </div>
          </div>
        )}

        {/* cost & timeline */}
        <div className="bg-card rounded-2xl border border-border p-4 mb-4">
          <h3 className="font-bold text-[14px] mb-3 flex items-center gap-2"><Clock size={14} className="text-blue-500" />制作费用与周期</h3>
          <div className="space-y-2">
            {[["材料费（925银 4g）","¥ 120"],["工艺费（蜡模精铸）","¥ 280"],["表面处理","¥ 80"],["包装 + 快递","¥ 35"]].map(([l,v]) => (
              <div key={l} className="flex justify-between text-[13px]">
                <span className="text-muted-foreground">{l}</span>
                <span className="font-semibold">{v}</span>
              </div>
            ))}
            <div className="flex justify-between text-[14px] font-bold pt-2.5 border-t border-border">
              <span>预计总成本</span>
              <span style={{background:AG,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>¥ 515</span>
            </div>
            <div className="flex justify-between text-[13px]">
              <span className="text-muted-foreground">预计制作周期</span>
              <span className="font-semibold text-blue-600">7–14 个工作日</span>
            </div>
          </div>
        </div>
      </div>

      <div className="flex-shrink-0 px-5 pb-6 pt-3 bg-card border-t border-border">
        <button onClick={onContinue}
          className="w-full py-4 rounded-2xl text-white font-bold text-[14px] flex items-center justify-center gap-2"
          style={{background:AG}}>
          <Box size={15} /> 进入 AI 展示台
        </button>
        <p className="text-center text-[11px] text-muted-foreground mt-2">可在工作室进一步调整尺寸、材质和细节</p>
      </div>
    </div>
  );
}
