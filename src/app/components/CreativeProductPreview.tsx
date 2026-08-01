import {
  CircleCheckBig,
  Eye,
  Layers,
  Plus,
  Sliders,
  Sparkles,
  Undo2,
} from "lucide-react";
import type { CreativeTemplate } from "../data/createTemplates";
import type { DesignPipelineStage } from "../domain/productDesign";
import { ACTION_GRADIENT as AG } from "../styles/tokens";

type CreativeProductPreviewProps = {
  template: CreativeTemplate | null;
  generatedImageUrl?: string;
  generating: boolean;
  activePipelineStage?: DesignPipelineStage;
  aiStage: "idle" | "understanding" | "generating";
  currentViewLabel: string;
  canUndo: boolean;
  completionBusy?: boolean;
  versionMutating?: boolean;
  onSelectTemplate: () => void;
  onComplete: () => void;
  onCycleView: () => void;
  onOpenAttributes: () => void;
  onUndo: () => void;
};

export function CreativeProductPreview({
  template,
  generatedImageUrl,
  generating,
  activePipelineStage,
  aiStage,
  currentViewLabel,
  canUndo,
  completionBusy = false,
  versionMutating = false,
  onSelectTemplate,
  onComplete,
  onCycleView,
  onOpenAttributes,
  onUndo,
}: CreativeProductPreviewProps) {
  return (
    <section
      data-testid="create-hero"
      className="flex h-[390px] flex-shrink-0 flex-col overflow-hidden rounded-[28px] bg-white shadow-[0_18px_48px_rgba(15,23,42,0.08)]"
    >
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-[28px] bg-gradient-to-br from-slate-50 to-cyan-50">
        {!template ? (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <button
              type="button"
              onClick={onSelectTemplate}
              className="mb-4 flex h-20 w-20 items-center justify-center rounded-[26px] text-white shadow-[0_18px_34px_rgba(14,165,233,0.24)]"
              style={{ background: AG }}
              aria-label="选择产品模板"
            >
              <Plus size={34} />
            </button>
            <h3 className="text-[23px] font-extrabold text-slate-950">选择产品模板</h3>
            <p className="mt-1.5 text-[13px] leading-5 text-slate-500">从店铺或创作者模板开始创作</p>
            <button
              type="button"
              onClick={onSelectTemplate}
              className="mt-5 h-11 rounded-full px-8 text-[14px] font-extrabold text-white shadow-[0_12px_26px_rgba(20,184,166,0.22)]"
              style={{ background: AG }}
            >
              选择模板
            </button>
          </div>
        ) : (
          <>
            <img
              src={generatedImageUrl || template.img}
              alt={template.title}
              className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-slate-950/12 to-transparent" />
            {generating && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/48 text-center text-white backdrop-blur-[3px]">
                <div
                  aria-hidden="true"
                  className="ai-refresh-scan"
                  data-testid="create-refresh-scan"
                />
                <div className="relative mb-4 flex h-20 w-20 items-center justify-center">
                  <span className="absolute inset-0 animate-ping rounded-full border border-white/35" />
                  <span className="absolute inset-2 animate-spin rounded-full border-2 border-white/25 border-t-white" />
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/16 shadow-xl backdrop-blur-md">
                    <Sparkles size={22} className="animate-pulse" />
                  </span>
                </div>
                <p className="text-[15px] font-extrabold">
                  {activePipelineStage?.label
                    || (aiStage === "understanding"
                      ? "正在理解设计需求"
                      : "正在生成商品效果")}
                </p>
                <p className="mt-1 text-[11px] text-white/72">
                  {activePipelineStage?.detail
                    || (aiStage === "understanding"
                      ? "正在建立模板与制造约束"
                      : "正在把已选方案转换为真实产品视觉")}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={onSelectTemplate}
              className="compact-icon-action compact-icon-tooltip-down-right absolute left-3 top-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-white/88 text-slate-700 shadow-sm backdrop-blur-md transition-transform active:scale-95"
              aria-label="切换模板"
              title="切换模板"
              data-tooltip="切换模板"
            >
              <Layers size={14} />
            </button>
            <div className="absolute right-3 top-3 z-20 flex items-center">
              <button
                type="button"
                onClick={onComplete}
                disabled={completionBusy}
                className="compact-icon-action compact-icon-tooltip-down-left flex h-8 w-8 items-center justify-center rounded-full text-white shadow-[0_12px_24px_rgba(20,184,166,0.28)] ring-1 ring-white/35 backdrop-blur-md transition-transform active:scale-95 disabled:cursor-wait disabled:opacity-60"
                style={{ background: AG }}
                aria-label={completionBusy ? "正在保存作品" : "完成创作"}
                title={completionBusy ? "正在保存作品" : "完成创作"}
                data-tooltip={completionBusy ? "正在保存作品" : "完成创作"}
              >
                <CircleCheckBig size={15} />
              </button>
            </div>
            <button
              type="button"
              onClick={onCycleView}
              className="compact-icon-action compact-icon-tooltip-up-left absolute bottom-3 right-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow-sm backdrop-blur-md transition-transform active:scale-95"
              aria-label={`切换产品视角，当前${currentViewLabel}`}
              title={`切换视角：${currentViewLabel}`}
              data-tooltip={`切换视角：${currentViewLabel}`}
            >
              <Eye size={14} />
            </button>
            <div className="absolute bottom-3 left-3 z-30 flex items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenAttributes}
                className="compact-icon-action compact-icon-tooltip-up-right flex h-8 w-8 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-md"
                aria-label="产品属性"
                title="产品属性"
                data-tooltip="产品属性"
              >
                <Sliders size={14} className="text-[#0891B2]" />
              </button>
              {canUndo && (
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={versionMutating}
                  aria-label={versionMutating ? "正在同步设计版本" : "回到上一版"}
                  title={versionMutating ? "正在同步设计版本" : "回到上一版"}
                  className="compact-icon-action compact-icon-tooltip-up-right flex h-8 w-8 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-md transition-transform active:scale-95 disabled:cursor-wait disabled:opacity-60"
                  data-tooltip={versionMutating ? "正在同步设计版本" : "回到上一版"}
                >
                  <Undo2 size={14} />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
