import { useEffect, useRef, useState } from "react";
import { Check, Edit3, Heart, Image as ImageIcon, Lightbulb, MessageSquare, Mic, Palette, RefreshCw, Sparkles, Upload, Wand2, X } from "lucide-react";
import type {
  AiDesignConcept,
  DesignPipelineStage,
  ManufacturingValidation,
  TemplateMatchResult,
} from "../domain/productDesign";
import {
  readScopedStored,
  STORAGE_KEYS,
  writeScopedStored,
  type StorageScope,
} from "../persistence/localStorage";

export type AiConversationBrief = {
  theme: string;
  style: string;
  colors: string[];
  personalization: string[];
  useCase: string;
  constraints: string[];
  designElements?: string[];
};

export type AiConversationItem = {
  id: string;
  role: "user" | "assistant";
  content: string;
  quote?: string;
  imageUrl?: string;
  generationId?: string;
  mode?: "live" | "demo";
  choices?: string[];
  brief?: AiConversationBrief;
  concepts?: AiDesignConcept[];
  templateMatch?: TemplateMatchResult;
  manufacturingValidation?: ManufacturingValidation;
};

type Props = {
  storageScope: StorageScope;
  items: AiConversationItem[];
  designerRole: string;
  guideStatus: string;
  guideQuestion: string;
  guideLines: string[];
  prompt: string;
  placeholder: string;
  quotedItem: AiConversationItem | null;
  referenceName: string;
  referencePreview: string;
  error: string;
  voiceListening: boolean;
  generating: boolean;
  canRetryGeneration: boolean;
  canCancelGeneration: boolean;
  appliedItemId: string;
  selectedConceptId: string;
  pipelineStages: DesignPipelineStage[];
  onPromptChange: (value: string) => void;
  onSubmit: () => void;
  onChoose: (choice: string) => void;
  onQuote: (item: AiConversationItem) => void;
  onClearQuote: () => void;
  onApply: (item: AiConversationItem) => void;
  onSelectConcept: (concept: AiDesignConcept) => void;
  onRetryGeneration: () => void;
  onCancelGeneration: () => void;
  onReferenceUpload: (file?: File) => void;
  onClearReference: () => void;
  onVoiceInput: () => void;
};

export function AiDesignConversation({
  storageScope,
  items,
  designerRole,
  guideStatus,
  guideQuestion,
  guideLines,
  prompt,
  placeholder,
  quotedItem,
  referenceName,
  referencePreview,
  error,
  voiceListening,
  generating,
  canRetryGeneration,
  canCancelGeneration,
  appliedItemId,
  selectedConceptId,
  pipelineStages,
  onPromptChange,
  onSubmit,
  onChoose,
  onQuote,
  onClearQuote,
  onApply,
  onSelectConcept,
  onRetryGeneration,
  onCancelGeneration,
  onReferenceUpload,
  onClearReference,
  onVoiceInput,
}: Props) {
  const conversationRef = useRef<HTMLDivElement>(null);
  const designerAvatars = [
    "/try-on/models/model-female-bob.png",
    "/try-on/models/model-female-braids.png",
    "/try-on/models/model-male-east-asian.png",
    "/try-on/models/model-male-olive.png",
  ];
  const [designerIdentity, setDesignerIdentity] = useState<{ name: string; avatar: string }>(() => {
    const fallback = {name:"AI设计师", avatar:designerAvatars[0]};
    const stored = readScopedStored<Partial<typeof fallback> | null>(
      STORAGE_KEYS.aiDesignerIdentity,
      storageScope,
      null,
      { allowLegacyFallback: storageScope === "demo" || storageScope === "local" },
    );
    if (!stored || typeof stored !== "object") return fallback;
    return {
      name: typeof stored.name === "string" ? stored.name : fallback.name,
      avatar: typeof stored.avatar === "string" ? stored.avatar : fallback.avatar,
    };
  });
  const [identityOpen, setIdentityOpen] = useState(false);

  const persistDesignerIdentity = () => {
    const next = {...designerIdentity, name:designerIdentity.name.trim() || "AI设计师"};
    setDesignerIdentity(next);
    writeScopedStored(STORAGE_KEYS.aiDesignerIdentity, storageScope, next);
    setIdentityOpen(false);
  };

  const handleAvatarUpload = (file?: File) => {
    if (!file || !file.type.startsWith("image/") || file.size > 2 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setDesignerIdentity(current => ({...current, avatar:reader.result as string}));
      }
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    const container = conversationRef.current;
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  }, [items, generating]);

  const activePipelineStage = pipelineStages.find(stage => stage.status === "active");
  const blockedPipelineStage = pipelineStages.find(stage => stage.status === "blocked");
  const completedStageCount = pipelineStages.filter(stage => stage.status === "completed").length;
  const pipelineSummary = blockedPipelineStage
    ? `${blockedPipelineStage.label}需要处理`
    : activePipelineStage?.detail
      || (completedStageCount === pipelineStages.length ? "设计与制造复核已完成" : "模板与制造能力已连接");

  return (
    <section className="relative min-h-0 flex-1 overflow-hidden rounded-[26px] bg-white shadow-[0_18px_48px_rgba(15,23,42,0.07)]">
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-11 flex-shrink-0 items-center border-b border-slate-100 px-3">
          <button
            type="button"
            onClick={() => setIdentityOpen(true)}
            className="flex min-w-0 items-center gap-2 rounded-full pr-2 text-left transition-colors hover:bg-slate-50"
            aria-label="自定义 AI 设计师"
            data-testid="ai-designer-identity"
          >
            <img src={designerIdentity.avatar} alt="AI 设计师头像" className="h-7 w-7 flex-shrink-0 rounded-full object-cover ring-1 ring-slate-200" />
            <span className="truncate text-[11px] font-extrabold text-slate-900">{designerIdentity.name}</span>
            <Edit3 size={11} className="flex-shrink-0 text-slate-400" />
          </button>
        </div>
        <div
          data-testid="ai-design-pipeline"
          role="status"
          aria-live="polite"
          className="flex h-9 flex-shrink-0 items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-3"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-[9px] font-extrabold text-slate-700">
              {activePipelineStage?.label || blockedPipelineStage?.label || "AI 设计团队"}
            </p>
            <p className="truncate text-[8px] font-semibold text-slate-400">{pipelineSummary}</p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1" aria-label={`已完成 ${completedStageCount} 个设计阶段`}>
            {pipelineStages.map((stage, index) => (
              <span
                key={stage.id}
                title={`${index + 1}. ${stage.label}：${stage.detail}`}
                className={`h-1.5 rounded-full transition-all ${
                  stage.status === "active"
                    ? "w-4 bg-cyan-500"
                    : stage.status === "completed"
                      ? "w-1.5 bg-emerald-500"
                      : stage.status === "blocked"
                        ? "w-4 bg-amber-500"
                        : "w-1.5 bg-slate-200"
                }`}
              />
            ))}
          </div>
        </div>
        <div ref={conversationRef} className="min-h-0 flex-1 overflow-y-auto px-3 pb-2 pt-3">
          {items.length === 0 ? (
            <div className="flex gap-2.5">
              <img src={designerIdentity.avatar} alt="" className="h-8 w-8 flex-shrink-0 rounded-[12px] object-cover shadow-sm ring-1 ring-slate-200" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-extrabold text-slate-950">{designerIdentity.name}<span className="ml-1 text-[10px] font-bold text-slate-400">· {designerRole}</span></p>
                  <p className="text-[10px] font-bold text-slate-400">{guideStatus}</p>
                </div>
                <p className="mt-1 text-[12px] font-bold leading-5 text-slate-700">{guideQuestion}</p>
                {!prompt.trim() && (
                  <div data-testid="ai-quick-starts">
                    <p className="mt-2 text-[10px] font-bold text-slate-400">不知道怎么说？可以从一句接近你的话开始：</p>
                    <div className="mt-1.5 grid gap-1.5">
                      {guideLines.slice(0, 3).map(line => (
                        <button
                          key={line}
                          type="button"
                          onClick={() => onChoose(line)}
                          disabled={generating}
                          className="flex min-h-9 items-start gap-2 rounded-[12px] bg-slate-50 px-2.5 py-2 text-left text-[11px] font-bold leading-4 text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-50"
                        >
                          <Lightbulb size={12} className="mt-0.5 flex-shrink-0 text-cyan-600" />
                          <span>{line}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {items.map(item => {
                const isApplied = item.id === appliedItemId;
                if (item.role === "user") {
                  return (
                    <div key={item.id} className="ml-auto max-w-[84%] rounded-[16px] rounded-br-[5px] bg-slate-950 px-3 py-2 text-white">
                      {item.quote && <p className="mb-1 border-l-2 border-white/35 pl-2 text-[9px] leading-4 text-white/60">引用：{item.quote}</p>}
                      <p className="text-[11px] leading-[17px]">{item.content}</p>
                    </div>
                  );
                }
                return (
                  <div key={item.id} className="flex gap-2.5">
                    <img src={designerIdentity.avatar} alt="" className="h-7 w-7 flex-shrink-0 rounded-[10px] object-cover ring-1 ring-slate-200" />
                    <div className="min-w-0 flex-1 border-b border-slate-100 pb-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[10px] font-extrabold text-slate-950">{item.imageUrl ? "为你做的视觉草案" : "我对你的理解"}<span className="ml-1 font-bold text-slate-400">· {designerRole}</span></p>
                        {item.imageUrl && <span className="text-[9px] font-bold text-slate-400">{item.mode === "live" ? "实时生成" : "演示结果"}</span>}
                      </div>
                      <p className="mt-1 text-[11px] leading-[17px] text-slate-600">{item.content}</p>
                      {item.brief && (
                        <div className="mt-2.5 rounded-[15px] bg-gradient-to-br from-cyan-50 via-white to-amber-50 p-3 ring-1 ring-cyan-100/80">
                          <div className="flex items-center justify-between gap-2">
                            <p className="flex items-center gap-1 text-[10px] font-extrabold text-slate-900"><Heart size={12} className="text-rose-500" /> 当前设计理解</p>
                            <span className="text-[8px] font-bold text-slate-400">随时可以改</span>
                          </div>
                          {item.brief.theme && <p className="mt-2 text-[11px] font-bold leading-4 text-slate-800">“{item.brief.theme}”</p>}
                          <div className="mt-2 grid grid-cols-2 gap-1.5 text-[9px]">
                            {item.brief.useCase && (
                              <div className="rounded-[10px] bg-white/80 px-2 py-1.5">
                                <span className="block font-bold text-slate-400">为谁 / 在哪里</span>
                                <span className="mt-0.5 block font-extrabold text-slate-700">{item.brief.useCase}</span>
                              </div>
                            )}
                            {item.brief.style && (
                              <div className="rounded-[10px] bg-white/80 px-2 py-1.5">
                                <span className="block font-bold text-slate-400">希望的感觉</span>
                                <span className="mt-0.5 block font-extrabold text-slate-700">{item.brief.style}</span>
                              </div>
                            )}
                          </div>
                          {(item.brief.colors.length > 0 || item.brief.personalization.length > 0) && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {item.brief.colors.map(color => <span key={`color-${color}`} className="flex items-center gap-1 rounded-full bg-white px-2 py-1 text-[8px] font-extrabold text-slate-600"><Palette size={9} />{color}</span>)}
                              {item.brief.personalization.map(detail => <span key={`detail-${detail}`} className="rounded-full bg-slate-950 px-2 py-1 text-[8px] font-extrabold text-white">{detail}</span>)}
                            </div>
                          )}
                          {(item.brief.designElements?.length ?? 0) > 0 && (
                            <div className="mt-2 rounded-[11px] bg-slate-950 px-2.5 py-2 text-white">
                              <p className="flex items-center gap-1 text-[8px] font-extrabold text-cyan-200"><Wand2 size={9} /> 专业设计转译</p>
                              <div className="mt-1.5 space-y-1">
                                {item.brief.designElements!.slice(0, 3).map(element => (
                                  <p key={element} className="flex items-start gap-1.5 text-[8px] font-semibold leading-3 text-white/80">
                                    <span className="mt-1 h-1 w-1 flex-shrink-0 rounded-full bg-cyan-300" />
                                    <span>{element}</span>
                                  </p>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      {item.templateMatch && (
                        <div className={`mt-2 rounded-[13px] px-2.5 py-2 ring-1 ${item.templateMatch.unsupported.length ? "bg-amber-50 ring-amber-200" : "bg-emerald-50 ring-emerald-200"}`}>
                          <p className="text-[8px] font-extrabold text-slate-700">模板与制造边界</p>
                          <p className="mt-1 text-[8px] font-semibold leading-3 text-emerald-700">
                            可实现：{item.templateMatch.supported.join("、")}
                          </p>
                          {item.templateMatch.unsupported.length > 0 && (
                            <p className="mt-1 text-[8px] font-semibold leading-3 text-amber-700">
                              不可直接实现：{item.templateMatch.unsupported.join("、")}
                            </p>
                          )}
                        </div>
                      )}
                      {item.concepts && item.concepts.length > 0 && !item.imageUrl && (
                        <div className="mt-3">
                          <div className="flex items-end justify-between gap-3">
                            <div>
                              <p className="text-[11px] font-extrabold text-slate-950">选择一个设计方向</p>
                              <p className="mt-0.5 text-[8px] font-semibold text-slate-400">先定设计语言，再生成图片，避免盲目抽卡</p>
                            </div>
                            <span className="text-[9px] font-extrabold text-slate-400">{item.concepts.length} 个概念</span>
                          </div>
                          <div className="mt-2 space-y-2">
                            {item.concepts.map((concept, index) => {
                              const selected = selectedConceptId === concept.id;
                              return (
                                <button
                                  key={concept.id}
                                  type="button"
                                  onClick={() => onSelectConcept(concept)}
                                  disabled={generating}
                                  aria-pressed={selected}
                                  className={`w-full rounded-[16px] p-3 text-left transition-all disabled:cursor-wait disabled:opacity-60 ${selected ? "bg-slate-950 text-white ring-2 ring-cyan-300" : "bg-slate-50 text-slate-800 ring-1 ring-slate-200 hover:bg-slate-100"}`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-[9px] text-[9px] font-extrabold ${selected ? "bg-white text-slate-950" : "bg-slate-950 text-white"}`}>{String.fromCharCode(65 + index)}</span>
                                      <span className="truncate text-[11px] font-extrabold">{concept.title}</span>
                                    </div>
                                    <span className={`flex-shrink-0 rounded-full px-2 py-1 text-[8px] font-extrabold ${selected ? "bg-cyan-300 text-slate-950" : "bg-white text-slate-600"}`}>{selected ? generating ? "正在生成" : "已选择" : "选择并生成"}</span>
                                  </div>
                                  <p className={`mt-2 text-[9px] font-semibold leading-4 ${selected ? "text-white/75" : "text-slate-500"}`}>{concept.summary}</p>
                                  <div className="mt-2 flex flex-wrap gap-1">
                                    {concept.keywords.slice(0, 3).map(keyword => <span key={keyword} className={`rounded-full px-2 py-1 text-[8px] font-bold ${selected ? "bg-white/12 text-white/80" : "bg-white text-slate-500"}`}>{keyword}</span>)}
                                  </div>
                                  {concept.palette.length > 0 && (
                                    <p className={`mt-2 flex items-center gap-1.5 text-[8px] font-bold ${selected ? "text-cyan-100" : "text-slate-500"}`}>
                                      <Palette size={10} />
                                      配色：{concept.palette.slice(0, 4).join(" · ")}
                                    </p>
                                  )}
                                  <div className="mt-2 flex flex-wrap gap-1">
                                    {concept.processSuggestions.slice(0, 3).map(process => (
                                      <span key={process} className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${selected ? "bg-emerald-400/18 text-emerald-100" : "bg-emerald-50 text-emerald-700"}`}>
                                        {process}
                                      </span>
                                    ))}
                                    <span className={`rounded-full px-2 py-1 text-[8px] font-extrabold ${
                                      concept.feasibility.producible
                                        ? selected ? "bg-cyan-300 text-slate-950" : "bg-cyan-50 text-cyan-700"
                                        : "bg-amber-100 text-amber-700"
                                    }`}>
                                      {concept.feasibility.producible ? "可生产预检通过" : "需调整工艺"}
                                    </span>
                                  </div>
                                  <div className={`mt-2 border-t pt-2 ${selected ? "border-white/12" : "border-slate-200"}`}>
                                    {concept.designMoves.slice(0, 2).map(move => (
                                      <p key={move} className={`mt-1 flex items-start gap-1.5 text-[8px] font-semibold leading-3 first:mt-0 ${selected ? "text-white/70" : "text-slate-500"}`}>
                                        <span className="mt-1 h-1 w-1 flex-shrink-0 rounded-full bg-cyan-400" />
                                        <span>{move}</span>
                                      </p>
                                    ))}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      {item.imageUrl && (
                        <>
                          <img
                            src={item.imageUrl}
                            alt={item.brief?.theme ? `${item.brief.theme}视觉草案` : "AI 个性化产品视觉草案"}
                            className="mt-2.5 h-40 w-full rounded-[16px] object-cover ring-1 ring-slate-200"
                          />
                          {item.manufacturingValidation && (
                            <div className={`mt-2 rounded-[13px] px-2.5 py-2 ring-1 ${
                              item.manufacturingValidation.producible
                                ? "bg-emerald-50 ring-emerald-200"
                                : "bg-amber-50 ring-amber-200"
                            }`}>
                              <div className="flex items-center justify-between gap-2">
                                <p className="flex items-center gap-1 text-[9px] font-extrabold text-slate-800">
                                  <Check size={11} />
                                  制造复核
                                </p>
                                <span className={`text-[8px] font-extrabold ${item.manufacturingValidation.producible ? "text-emerald-700" : "text-amber-700"}`}>
                                  {item.manufacturingValidation.producible ? "可进入打样" : "暂不可生产"}
                                </span>
                              </div>
                              <p className="mt-1 text-[8px] font-semibold leading-3 text-slate-500">
                                {item.manufacturingValidation.passedChecks.slice(0, 3).join(" · ")}
                              </p>
                              {item.manufacturingValidation.requiredActions.length > 0 && (
                                <p className="mt-1 text-[8px] font-semibold leading-3 text-amber-700">
                                  量产前：{item.manufacturingValidation.requiredActions.join("、")}
                                </p>
                              )}
                            </div>
                          )}
                        </>
                      )}
                      {item.choices && item.choices.length > 0 && (
                        <div className="mt-2.5">
                          <p className="mb-1.5 text-[9px] font-bold text-slate-400">可以直接选，也可以用自己的话告诉我</p>
                          <div className="flex flex-wrap gap-1.5">
                          {item.choices.map(choice => (
                            <button
                              key={choice}
                              type="button"
                              onClick={() => onChoose(choice)}
                              disabled={generating}
                              className="h-7 rounded-full bg-slate-100 px-2.5 text-[10px] font-extrabold text-slate-700 transition-colors hover:bg-slate-200 disabled:opacity-50"
                            >
                              {choice}
                            </button>
                          ))}
                          </div>
                        </div>
                      )}
                      <div className="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onQuote(item)}
                          className="flex h-7 items-center gap-1 rounded-full px-2 text-[10px] font-extrabold text-slate-500 hover:bg-slate-100"
                        >
                          <MessageSquare size={11} />
                          {item.imageUrl ? "基于这版继续改" : "告诉 AI 哪里不对"}
                        </button>
                        {item.imageUrl && (
                          <button
                            type="button"
                            onClick={() => onApply(item)}
                            disabled={isApplied}
                            className={`ml-auto h-7 rounded-full px-3 text-[10px] font-extrabold ${isApplied ? "bg-emerald-50 text-emerald-600" : "bg-slate-950 text-white"}`}
                          >
                            {isApplied ? "已应用" : "应用到产品"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {generating && (
                <div role="status" aria-live="polite" className="flex items-center gap-2.5 text-[10px] font-bold text-slate-500">
                  <span className="flex h-7 w-7 items-center justify-center rounded-[10px] bg-slate-950 text-white">
                    <RefreshCw size={13} className="animate-spin" />
                  </span>
                  <span className="min-w-0 flex-1">
                    {activePipelineStage?.detail || "AI 设计团队正在协同处理..."}
                  </span>
                  {canCancelGeneration && (
                    <button
                      type="button"
                      onClick={onCancelGeneration}
                      className="flex h-7 flex-shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2.5 text-[9px] font-extrabold text-slate-600 hover:bg-slate-200"
                    >
                      <X size={10} />
                      取消生成
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex-shrink-0 border-t border-slate-200 px-3 pb-2.5 pt-2">
          {quotedItem && (
            <div className="mb-1.5 flex items-center gap-2 rounded-[10px] bg-slate-50 px-2.5 py-1.5 text-[9px] text-slate-500">
              <span className="min-w-0 flex-1 truncate">正在引用：{quotedItem.content}</span>
              <button type="button" onClick={onClearQuote} className="flex h-5 w-5 flex-shrink-0 items-center justify-center" aria-label="取消引用">
                <X size={11} />
              </button>
            </div>
          )}
          {referenceName && (
            <div className="mb-1.5 flex h-7 items-center gap-2 text-[10px] font-bold text-slate-600">
              {referencePreview ? <img src={referencePreview} alt="参考图预览" className="h-6 w-6 flex-shrink-0 rounded-[7px] object-cover" /> : <ImageIcon size={13} />}
              <span className="min-w-0 flex-1 truncate">{referenceName}</span>
              <button type="button" onClick={onClearReference} className="flex h-6 w-6 items-center justify-center" aria-label="移除参考图">
                <X size={12} />
              </button>
            </div>
          )}
          {error && (
            <div className="mb-1 flex items-center justify-between gap-2">
              <p className="min-w-0 text-[10px] font-bold text-rose-500">{error}</p>
              {canRetryGeneration && (
                <button
                  type="button"
                  onClick={onRetryGeneration}
                  disabled={generating}
                  className="flex h-6 flex-shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 text-[9px] font-extrabold text-rose-600 disabled:opacity-50"
                >
                  <RefreshCw size={10} className={generating ? "animate-spin" : ""} />
                  重试生成
                </button>
              )}
            </div>
          )}
          <div className="rounded-[18px] bg-slate-50/90 px-2.5 pb-2 pt-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] ring-1 ring-slate-200 transition-all focus-within:bg-white focus-within:ring-2 focus-within:ring-cyan-200">
            <textarea
              value={prompt}
              onChange={event => onPromptChange(event.target.value.slice(0, 240))}
              placeholder={quotedItem ? "不用说设计术语，直接告诉我哪里不像你、想怎样调整" : placeholder}
              aria-label="描述创作想法"
              className="h-[52px] min-h-[52px] w-full resize-none bg-transparent px-1 text-[11px] leading-[17px] text-slate-800 outline-none placeholder:text-slate-400"
            />
            <div className="mt-1 flex items-center justify-between gap-2 border-t border-slate-200/80 pt-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <label className="flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] font-extrabold text-slate-600 transition-colors hover:bg-white">
                  <ImageIcon size={12} />
                  参考图
                  <input type="file" accept="image/*" className="hidden" onChange={event => onReferenceUpload(event.currentTarget.files?.[0])} />
                </label>
                <button
                  type="button"
                  onClick={onVoiceInput}
                  disabled={voiceListening}
                  className={`flex h-7 items-center gap-1 rounded-full px-2 text-[10px] font-extrabold transition-colors ${voiceListening ? "bg-slate-950 text-white" : "text-slate-600 hover:bg-white"}`}
                >
                  <Mic size={12} />
                  {voiceListening ? "识别中" : "语音"}
                </button>
              </div>
              <div className="flex flex-shrink-0 items-center gap-1.5 text-[9px] font-semibold text-slate-400">
                <span>{prompt.length}/240</span>
                <button
                  type="button"
                  onClick={onSubmit}
                  disabled={generating || !prompt.trim()}
                  className="flex h-8 w-8 items-center justify-center rounded-[11px] bg-slate-950 text-white shadow-[0_7px_16px_rgba(15,23,42,0.2)] transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
                  aria-label="发送给 AI"
                >
                  {generating ? <RefreshCw size={15} className="animate-spin" /> : <Sparkles size={15} fill="currentColor" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
      {identityOpen && (
        <div className="absolute inset-0 z-[60] flex items-start justify-center bg-slate-950/28 px-3 pt-3 backdrop-blur-[2px]">
          <button type="button" className="absolute inset-0 cursor-default" onClick={() => setIdentityOpen(false)} aria-label="关闭 AI 设计师设置" />
          <div className="relative w-full rounded-[20px] bg-white p-4 shadow-[0_20px_60px_rgba(15,23,42,0.22)]">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-extrabold text-slate-950">自定义 AI 设计师</h3>
                <p className="mt-0.5 text-[9px] text-slate-400">名称与头像只改变你的创作空间</p>
              </div>
              <button type="button" onClick={() => setIdentityOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-600" aria-label="关闭">
                <X size={14} />
              </button>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <img src={designerIdentity.avatar} alt="当前 AI 设计师头像" className="h-12 w-12 flex-shrink-0 rounded-[15px] object-cover ring-1 ring-slate-200" />
              <label className="min-w-0 flex-1">
                <span className="mb-1 block text-[9px] font-bold text-slate-500">设计师名称</span>
                <input
                  value={designerIdentity.name}
                  onChange={event => setDesignerIdentity(current => ({...current, name:event.target.value.slice(0, 12)}))}
                  className="h-9 w-full rounded-[12px] border border-slate-200 bg-slate-50 px-3 text-[12px] font-bold text-slate-900 outline-none focus:border-slate-400"
                  aria-label="AI 设计师名称"
                />
              </label>
            </div>
            <div className="mt-3 grid grid-cols-5 gap-2">
              {designerAvatars.map(avatar => (
                <button
                  key={avatar}
                  type="button"
                  onClick={() => setDesignerIdentity(current => ({...current, avatar}))}
                  className={`relative aspect-square overflow-hidden rounded-[12px] ${designerIdentity.avatar === avatar ? "ring-2 ring-slate-950 ring-offset-1" : "ring-1 ring-slate-200"}`}
                  aria-label="选择 AI 设计师头像"
                >
                  <img src={avatar} alt="" className="h-full w-full object-cover" />
                  {designerIdentity.avatar === avatar && <span className="absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-slate-950 text-white"><Check size={10} /></span>}
                </button>
              ))}
              <label className="flex aspect-square cursor-pointer flex-col items-center justify-center rounded-[12px] border border-dashed border-slate-300 bg-slate-50 text-[8px] font-bold text-slate-500">
                <Upload size={13} className="mb-1" />
                上传
                <input type="file" accept="image/*" className="hidden" onChange={event => handleAvatarUpload(event.currentTarget.files?.[0])} />
              </label>
            </div>
            <button type="button" onClick={persistDesignerIdentity} className="mt-4 flex h-10 w-full items-center justify-center gap-1.5 rounded-[13px] bg-slate-950 text-[11px] font-extrabold text-white">
              <Check size={14} />
              保存设置
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
