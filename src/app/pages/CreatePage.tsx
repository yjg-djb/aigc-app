import { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import {
  getAiGenerationBudget,
  getProductDesignContext,
  getRecentCreativeTemplates,
  recordCreativeTemplateUsage,
  type AiDesignConcept,
  type AiGenerationBudget,
  type AiGuideMessage,
  type AiGuideResponse,
  type CompletedConstrainedDesignResult,
  type ManufacturingProfile,
  type ManufacturingValidation,
  type ProductTemplateIntelligence,
  type RecentCreativeTemplate,
  type TemplateMatchResult,
} from "../services/api";
import { AiDesignConversation, type AiConversationItem } from "../components/AiDesignConversation";
import { CreativeProductPreview } from "../components/CreativeProductPreview";
import { CreativeProductAttributesSheet } from "../components/CreativeProductAttributesSheet";
import { CreativeTemplatePicker } from "../components/CreativeTemplatePicker";
import {
  buildCreativeTemplateCatalog,
  findProductForDraftTemplate,
  previewTemplateIntelligence,
  type CreativeTemplate,
} from "../data/createTemplates";
import type { ProductItem } from "../domain/catalog";
import { createActionIdempotencyStore } from "../domain/actionIdempotency";
import { buildCompletedCreationPayload } from "../domain/createCompletion";
import type { CreatedProductPayload } from "../domain/creation";
import {
  DESIGN_PIPELINE_STAGES,
  deriveManufacturingProfile,
  updatePipelineStage,
  type DesignPipelineStage,
} from "../domain/productDesign";
import {
  removeScopedStored,
  STORAGE_KEYS,
  type StorageScope,
} from "../persistence/localStorage";
import {
  readInitialCreateDraft,
  useCreateDraftPersistence,
} from "../hooks/useCreateDraftPersistence";
import { useCreateMediaInput } from "../hooks/useCreateMediaInput";
import { useDesignSessionRecovery } from "../hooks/useDesignSessionRecovery";
import {
  executeCreateDesignGeneration,
  executeCreateDesignGenerationCancellation,
} from "../orchestration/createDesignGenerationLifecycle";
import { runCreateDesignStrategyPipeline } from "../orchestration/createDesignStrategyPipeline";
import { formatCreationSaveFailure } from "../orchestration/creationSaveRecovery";
import {
  applyCreateDesignCandidateVersion,
  formatCreateVersionControlFailure,
  undoCreateDesignVersion,
  type CreateDesignResult,
  type CreateDesignVersion,
} from "../orchestration/createDesignVersionControl";
import { createClientId } from "../utils/clientId";

type CreateDraft = {
  templateId?: string;
  designMode?: "custom" | "free";
  selectedTags?: string[];
  prompt?: string;
  referenceName?: string;
  material?: string;
  size?: string;
  tone?: string;
  accentTone?: string;
  position?: string;
  engraving?: string;
  updatedAt?: number;
  generatedDesign?: CreateDesignResult | null;
  aiConversation?: AiConversationItem[];
  appliedConversationId?: string;
  selectedConceptId?: string;
  designVersions?: CreateDesignVersion[];
  designSessionId?: string;
  failedGenerationId?: string;
  failedStrategyId?: string;
  activeGenerationId?: string;
  manufacturingValidation?: ManufacturingValidation | null;
  pipelineStages?: DesignPipelineStage[];
};

export function CreatePage({
  onComplete,
  template,
  products,
  storageScope,
  restoreDraft = true,
}: {
  onComplete: (payload: CreatedProductPayload) => void | Promise<void>;
  template?: ProductItem | null;
  products: ProductItem[];
  storageScope: StorageScope;
  restoreDraft?: boolean;
}) {
  const [savedDraft] = useState<CreateDraft | null>(() => (
    readInitialCreateDraft<CreateDraft>(storageScope, restoreDraft)
  ));
  const restoredDraftProduct = template
    ? null
    : findProductForDraftTemplate(products, savedDraft?.templateId);
  const { incomingTemplate, baseTemplates, templates } = buildCreativeTemplateCatalog(
    template ?? restoredDraftProduct,
  );
  const defaultTemplate = templates.find(item => item.id === savedDraft?.templateId)
    ?? incomingTemplate
    ?? baseTemplates[0];
  const defaultTemplateIntelligence = previewTemplateIntelligence(defaultTemplate);
  const draftMatchesTemplate = savedDraft?.templateId === defaultTemplate.id;
  const [designMode] = useState<"custom"|"free">(savedDraft?.designMode ?? "custom");
  const [selectedTemplate, setSelectedTemplate] = useState<CreativeTemplate | null>(defaultTemplate);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"front"|"side"|"detail"|"tryon">("front");
  const [prompt, setPrompt] = useState(draftMatchesTemplate ? savedDraft?.prompt ?? "" : "");
  const {
    referenceName,
    referencePreview,
    referenceError,
    voiceListening,
    voiceError,
    uploadReference,
    clearReference,
    startVoiceInput,
  } = useCreateMediaInput({
    discardedDraftReferenceName: draftMatchesTemplate
      ? savedDraft?.referenceName
      : undefined,
    onVoiceTranscript: transcript => {
      setPrompt(previous => (
        `${previous}${previous ? " " : ""}${transcript}`.slice(0, 240)
      ));
    },
  });
  const [attrsOpen, setAttrsOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [versionMutating, setVersionMutating] = useState(false);
  const [completionBusy, setCompletionBusy] = useState(false);
  const versionMutationLock = useRef(false);
  const completionLock = useRef(false);
  const [generationAttempts] = useState(createActionIdempotencyStore);
  const [generationError, setGenerationError] = useState("");
  const [generatedDesign, setGeneratedDesign] = useState<CreateDesignResult | null>(draftMatchesTemplate ? savedDraft?.generatedDesign ?? null : null);
  const [aiGuide, setAiGuide] = useState<AiGuideResponse | null>(null);
  const [designSessionId, setDesignSessionId] = useState(draftMatchesTemplate ? savedDraft?.designSessionId ?? "" : "");
  const [failedGenerationId, setFailedGenerationId] = useState(
    draftMatchesTemplate ? savedDraft?.failedGenerationId ?? "" : "",
  );
  const [failedStrategyId, setFailedStrategyId] = useState(
    draftMatchesTemplate ? savedDraft?.failedStrategyId ?? "" : "",
  );
  const [activeGenerationId, setActiveGenerationId] = useState(
    draftMatchesTemplate ? savedDraft?.activeGenerationId ?? "" : "",
  );
  const [, setTemplateIntelligence] = useState<ProductTemplateIntelligence>(defaultTemplateIntelligence);
  const [, setManufacturingProfile] = useState<ManufacturingProfile>(() => deriveManufacturingProfile(defaultTemplateIntelligence));
  const [, setTemplateMatch] = useState<TemplateMatchResult | null>(null);
  const [manufacturingValidation, setManufacturingValidation] = useState<ManufacturingValidation | null>(
    draftMatchesTemplate ? savedDraft?.manufacturingValidation ?? null : null,
  );
  const [pipelineStages, setPipelineStages] = useState<DesignPipelineStage[]>(
    () => draftMatchesTemplate && savedDraft?.pipelineStages?.length === DESIGN_PIPELINE_STAGES.length
      ? savedDraft.pipelineStages
      : DESIGN_PIPELINE_STAGES.map(stage => ({...stage})),
  );
  const [aiHistory, setAiHistory] = useState<AiGuideMessage[]>([]);
  const [aiConversation, setAiConversation] = useState<AiConversationItem[]>(draftMatchesTemplate ? savedDraft?.aiConversation ?? [] : []);
  const [quotedAiItem, setQuotedAiItem] = useState<AiConversationItem | null>(null);
  const [appliedConversationId, setAppliedConversationId] = useState(draftMatchesTemplate ? savedDraft?.appliedConversationId ?? "" : "");
  const [selectedConceptId, setSelectedConceptId] = useState(draftMatchesTemplate ? savedDraft?.selectedConceptId ?? "" : "");
  const [designVersions, setDesignVersions] = useState<CreateDesignVersion[]>(draftMatchesTemplate ? savedDraft?.designVersions ?? [] : []);
  const [draftNotice, setDraftNotice] = useState(draftMatchesTemplate && savedDraft?.updatedAt ? "已恢复上次未完成的创作" : "");
  const [aiStage, setAiStage] = useState<"idle" | "understanding" | "generating">("idle");
  const [material, setMaterial] = useState(draftMatchesTemplate ? savedDraft?.material ?? defaultTemplate.attrs.materials?.[0] ?? "" : defaultTemplate.attrs.materials?.[0] ?? "");
  const [size, setSize] = useState(draftMatchesTemplate ? savedDraft?.size ?? defaultTemplate.attrs.sizes?.[0] ?? "" : defaultTemplate.attrs.sizes?.[0] ?? "");
  const [tone, setTone] = useState(draftMatchesTemplate ? savedDraft?.tone ?? defaultTemplate.attrs.colors?.[0]?.[0] ?? defaultTemplate.attrs.mainColors?.[0]?.[0] ?? "" : defaultTemplate.attrs.colors?.[0]?.[0] ?? defaultTemplate.attrs.mainColors?.[0]?.[0] ?? "");
  const [accentTone, setAccentTone] = useState(draftMatchesTemplate ? savedDraft?.accentTone ?? defaultTemplate.attrs.accentColors?.[0]?.[0] ?? "" : defaultTemplate.attrs.accentColors?.[0]?.[0] ?? "");
  const [position, setPosition] = useState(draftMatchesTemplate ? savedDraft?.position ?? defaultTemplate.attrs.positions?.[0] ?? "" : defaultTemplate.attrs.positions?.[0] ?? "");
  const [engraving, setEngraving] = useState(draftMatchesTemplate ? savedDraft?.engraving ?? "" : "");
  const [generationBudget, setGenerationBudget] = useState<AiGenerationBudget | null>(null);
  const [generationBudgetLoading, setGenerationBudgetLoading] = useState(true);
  const [generationBudgetError, setGenerationBudgetError] = useState("");
  const [recentTemplates, setRecentTemplates] = useState<RecentCreativeTemplate[]>([]);
  const [recentTemplatesLoading, setRecentTemplatesLoading] = useState(true);

  const refreshGenerationBudget = useCallback(async () => {
    setGenerationBudgetLoading(true);
    setGenerationBudgetError("");
    try {
      const budget = await getAiGenerationBudget("product");
      setGenerationBudget(budget);
      return budget;
    } catch (error) {
      setGenerationBudgetError(
        error instanceof Error ? error.message : "暂时无法读取 AI 额度",
      );
      return null;
    } finally {
      setGenerationBudgetLoading(false);
    }
  }, []);

  const refreshRecentTemplates = useCallback(async () => {
    setRecentTemplatesLoading(true);
    try {
      setRecentTemplates(await getRecentCreativeTemplates(8));
    } catch {
      setRecentTemplates([]);
    } finally {
      setRecentTemplatesLoading(false);
    }
  }, []);

  useCreateDraftPersistence<CreateDraft>({
    storageScope,
    draft: selectedTemplate ? {
      templateId: selectedTemplate.id,
      designMode,
      selectedTags: [],
      prompt,
      material,
      size,
      tone,
      accentTone,
      position,
      engraving,
      generatedDesign,
      aiConversation,
      appliedConversationId,
      selectedConceptId,
      designVersions,
      designSessionId,
      failedGenerationId,
      failedStrategyId,
      activeGenerationId,
      manufacturingValidation,
      pipelineStages,
    } : null,
    hasUnsavedWork: Boolean(
      prompt.trim()
      || generatedDesign
      || aiConversation.length
      || engraving.trim()
      || referenceName,
    ),
    onSaveError: setGenerationError,
  });

  useDesignSessionRecovery({
    designSessionId,
    watchGenerationId: activeGenerationId,
    setTemplateIntelligence,
    setManufacturingProfile,
    setTemplateMatch,
    setAiConversation,
    setGenerating,
    setAiStage,
    setPipelineStages,
    setFailedGenerationId,
    setFailedStrategyId,
    setActiveGenerationId,
    setGenerationError,
    setManufacturingValidation,
    setGeneratedDesign,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshGenerationBudget();
      void refreshRecentTemplates();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshGenerationBudget, refreshRecentTemplates, storageScope]);

  useEffect(() => {
    if (!draftNotice) return;
    const timer = window.setTimeout(() => setDraftNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [draftNotice]);

  const viewLabels = [["front", "正面"], ["side", "侧面"], ["detail", "细节"], ["tryon", "佩戴"]] as const;
  const currentViewIndex = Math.max(0, viewLabels.findIndex(([id]) => id === viewMode));
  const currentViewLabel = viewLabels[currentViewIndex]?.[1] ?? "视角";
  const cycleViewMode = () => {
    const nextView = viewLabels[(currentViewIndex + 1) % viewLabels.length][0];
    setViewMode(nextView);
  };
  const colorOptions = selectedTemplate?.attrs.colors ?? selectedTemplate?.attrs.mainColors ?? [];
  const materialOptions = selectedTemplate?.attrs.materials ?? [];
  const sizeOptions = selectedTemplate?.attrs.sizes ?? [];
  const positionOptions = selectedTemplate?.attrs.positions ?? [];
  const activeMaterial = materialOptions.includes(material) ? material : materialOptions[0];
  const activeSize = sizeOptions.includes(size) ? size : sizeOptions[0];
  const activeTone = colorOptions.find(([label]) => label === tone) ?? colorOptions[0];
  const activeAccent = selectedTemplate?.attrs.accentColors?.find(([label]) => label === accentTone) ?? selectedTemplate?.attrs.accentColors?.[0];
  const activePosition = positionOptions.includes(position) ? position : positionOptions[0];
  const aiQuestion = selectedTemplate?.prompt ?? (designMode === "free" ? "先描述想法，AI 会推荐可定制模板。" : "请选择一个产品模板后开始定制。");
  const isSkiPantsTemplate = Boolean(selectedTemplate && (selectedTemplate.productType.includes("滑雪裤") || selectedTemplate.title.includes("滑雪裤")));
  const aiDesignerRole = selectedTemplate
    ? /服装|T恤|长袖|裤子|半身裙|睡衣|滑雪服|滑雪裤|帽子|鞋履/.test(selectedTemplate.productType)
      ? "服装设计师"
      : /戒指|项链|手链|耳饰|珠宝/.test(selectedTemplate.productType)
        ? "珠宝设计师"
        : /箱包/.test(selectedTemplate.productType)
          ? "箱包设计师"
          : /汽车/.test(selectedTemplate.productType)
            ? "汽车配饰设计师"
            : /滑雪板|滑雪头盔|运动/.test(selectedTemplate.productType)
              ? "运动装备设计师"
              : "产品设计师"
    : "产品设计师";
  const placeholder = selectedTemplate
    ? selectedTemplate.kind === "gear"
      ? "描述目标风格、使用场景或想保留的个人标识……"
      : selectedTemplate.kind === "clothing"
      ? isSkiPantsTemplate
        ? "描述滑行场景、风格、配色或个人编号……"
        : "描述穿着场景、目标风格、配色与个性元素……"
      : "描述产品风格、情绪、用途与希望加入的细节……"
    : designMode === "free"
      ? "先说一个故事、一种感觉或一个想留住的瞬间"
      : "选择模板后，我们一起把你的想法变成产品";
  const activePipelineStage = pipelineStages.find(stage => stage.status === "active");
  const aiGuideQuestion = aiGuide?.nextQuestion || aiGuide?.reply || (selectedTemplate
    ? `已准备好为「${selectedTemplate.title}」进行设计。告诉我你想要的风格或感受，我会整理三个可以继续深化的方向。`
    : aiQuestion);
  const aiGuideLines = selectedTemplate?.kind === "clothing"
    ? [
        "我想穿着它去一个特别的地方，希望照片里很有辨识度",
        "这是为我自己做的，希望日常耐看，但保留一点只属于我的细节",
        "我有一段经历想放进设计里，但还不知道该用什么图案表达",
      ]
    : selectedTemplate?.kind === "gear"
      ? [
          "我想让它代表一次难忘的旅行或运动经历",
          "我希望它看起来有速度感，但不要像普通运动装备",
          "我有喜欢的颜色和照片，想让它们变成产品上的视觉语言",
        ]
      : [
          "这是送给重要的人的礼物，我想把我们的故事留在上面",
          "我想纪念一个人或一段关系，但不希望设计太直白",
          "这是为我自己做的，希望日常能戴，又有只有我懂的细节",
        ];

  const guideChoicesFor = (guide: AiGuideResponse) => {
    if (guide.status !== "needs_clarification" || !selectedTemplate) return [];
    const missingContext = `${guide.missingFields.join(" ")} ${guide.nextQuestion}`;
    if (/use.?case|场景|为谁|送给|使用/.test(missingContext)) {
      return selectedTemplate.kind === "jewelry"
        ? ["送给重要的人", "纪念一段故事", "日常表达自己", "特别日子佩戴"]
        : ["日常使用", "旅行或运动", "送给重要的人", "拍照与展示"];
    }
    if (/color|颜色|配色/.test(missingContext)) return ["柔和低饱和", "黑白克制", "自然大地色", "高对比亮色"];
    if (/personal|名字|文字|符号|个性/.test(missingContext)) return ["藏入名字缩写", "变成抽象符号", "保留一个日期", "先不加文字"];
    if (/style|风格|感觉|气质/.test(missingContext)) return ["克制耐看", "温柔有故事", "大胆有力量", "轻松有趣"];
    return selectedTemplate.kind === "jewelry"
      ? ["温柔但不甜腻", "有纪念感但不直白", "日常耐看", "先给我三个方向"]
      : ["更像我一点", "简洁但有辨识度", "适合真实使用", "先给我三个方向"];
  };

  const selectTemplate = (item: CreativeTemplate) => {
    const intelligence = previewTemplateIntelligence(item);
    setSelectedTemplate(item);
    setMaterial(item.attrs.materials?.[0] ?? "");
    setSize(item.attrs.sizes?.[0] ?? "");
    setTone(item.attrs.colors?.[0]?.[0] ?? item.attrs.mainColors?.[0]?.[0] ?? "");
    setAccentTone(item.attrs.accentColors?.[0]?.[0] ?? "");
    setPosition(item.attrs.positions?.[0] ?? "");
    setViewMode("front");
    setGeneratedDesign(null);
    setAiGuide(null);
    setDesignSessionId("");
    setTemplateIntelligence(intelligence);
    setManufacturingProfile(deriveManufacturingProfile(intelligence));
    setTemplateMatch(null);
    setManufacturingValidation(null);
    setPipelineStages(DESIGN_PIPELINE_STAGES.map(stage => ({...stage})));
    setAiHistory([]);
    setAiConversation([]);
    setQuotedAiItem(null);
    setAppliedConversationId("");
    setSelectedConceptId("");
    setDesignVersions([]);
    setAiStage("idle");
    setPrompt("");
    setDraftNotice("已切换模板");
    setTemplatePickerOpen(false);
    void recordCreativeTemplateUsage({
      templateKey: item.id,
      templateTitle: item.title,
      productType: item.productType,
      sourceType: item.sourceType,
      previewUrl: item.img,
    }).then(record => {
      setRecentTemplates(current => [
        record,
        ...current.filter(recent => recent.templateKey !== record.templateKey),
      ].slice(0, 8));
    }).catch(() => undefined);
  };

  const buildDesignAttributes = () => ({
    material: activeMaterial,
    color: activeTone?.[0],
    accent: activeAccent?.[0],
    size: activeSize,
    position: activePosition,
    engraving,
    view: currentViewLabel,
  });

  const buildDesignRequest = (requestPrompt: string) => ({
    templateId: selectedTemplate!.id,
    title: selectedTemplate!.title,
    productType: selectedTemplate!.productType,
    source: selectedTemplate!.source,
    sourceImageUrl: selectedTemplate!.img,
    referenceImage: referencePreview || undefined,
    prompt: requestPrompt,
    attributes: buildDesignAttributes(),
    productId: selectedTemplate!.productId,
    storeId: selectedTemplate!.storeId,
    billingPriceVersion: generationBudget?.priceVersion,
  });

  useEffect(() => {
    if (!selectedTemplate) return;
    let current = true;
    void getProductDesignContext({
      templateId: selectedTemplate.id,
      title: selectedTemplate.title,
      productType: selectedTemplate.productType,
      source: selectedTemplate.source,
      sourceImageUrl: selectedTemplate.img,
      prompt: "",
      attributes: {
        material: selectedTemplate.attrs.materials?.[0],
        color: selectedTemplate.attrs.colors?.[0]?.[0] ?? selectedTemplate.attrs.mainColors?.[0]?.[0],
        accent: selectedTemplate.attrs.accentColors?.[0]?.[0],
        size: selectedTemplate.attrs.sizes?.[0],
        position: selectedTemplate.attrs.positions?.[0],
      },
      productId: selectedTemplate.productId,
      storeId: selectedTemplate.storeId,
    }).then(context => {
      if (!current) return;
      setTemplateIntelligence(context.template);
      setManufacturingProfile(context.manufacturingProfile);
    }).catch(() => {
      // This is a best-effort prefetch. The server revalidates the template and
      // merchant manufacturing profile before a design session can continue.
    });
    return () => {
      current = false;
    };
  }, [selectedTemplate]);

  const handleGenerate = async (promptOverride?: string) => {
    if (!selectedTemplate) {
      setTemplatePickerOpen(true);
      return;
    }
    const submittedPrompt = (promptOverride ?? prompt).trim();
    if (!submittedPrompt) {
      setGenerationError("先告诉 AI 你的设计想法");
      return;
    }
    const quoteContent = quotedAiItem?.content.trim() ?? "";
    if (quotedAiItem?.imageUrl) {
      setGenerationError("请先描述修改目标，AI 会重新给出三个可以继续深化的方向");
    }
    setSelectedConceptId("");
    const requestPrompt = quoteContent
      ? `基于你刚才的方案“${quoteContent}”，请按以下要求修改：${submittedPrompt}`
      : submittedPrompt;
    const userItem: AiConversationItem = {
      id: createClientId("user"),
      role: "user",
      content: submittedPrompt,
      quote: quoteContent || undefined,
    };
    setAiConversation(previous => [...previous, userItem].slice(-14));
    setPrompt("");
    setQuotedAiItem(null);
    setGenerating(true);
    setAiStage("understanding");
    setPipelineStages(current => updatePipelineStage(current, "template_analysis", "正在识别当前商品的可定制内容"));
    setGenerationError("");
    try {
      const attributes = buildDesignAttributes();
      const {
        strategyResponse,
        guide,
        assistantContent,
      } = await runCreateDesignStrategyPipeline({
        sessionId: designSessionId || undefined,
        sessionInput: buildDesignRequest(requestPrompt),
        prompt: requestPrompt,
        attributes,
        history: aiHistory,
        onSessionCreated: session => {
          setDesignSessionId(session.sessionId);
          setTemplateIntelligence(session.template);
          setManufacturingProfile(session.manufacturingProfile);
        },
        onStageChange: stage => {
          const detail = {
            intent_analysis: "正在提取风格、情绪、配色和使用场景",
            template_matching: "正在校验设计方案的可实现性",
            strategy_generation: "正在形成三个彼此不同的设计方向",
          }[stage];
          setPipelineStages(current => updatePipelineStage(current, stage, detail));
        },
        onIntentAnalyzed: (_response, templateMatch) => {
          setTemplateMatch(templateMatch);
        },
      });
      setTemplateIntelligence(strategyResponse.template);
      setManufacturingProfile(strategyResponse.manufacturingProfile);
      setTemplateMatch(strategyResponse.templateMatch);
      setAiGuide(guide);
      setAiHistory(previous => [
        ...previous,
        { role: "user", content: requestPrompt },
        { role: "assistant", content: assistantContent },
      ].slice(-10) as AiGuideMessage[]);
      setAiConversation(previous => [
        ...previous,
        {
          id: createClientId("assistant"),
          role: "assistant",
          content: assistantContent,
          choices: guideChoicesFor(guide),
          brief: guide.brief,
          concepts: guide.concepts,
          templateMatch: strategyResponse.templateMatch,
        } satisfies AiConversationItem,
      ].slice(-14));
      setPipelineStages(current => current.map(stage => (
        stage.id === "strategy_generation"
          ? {...stage, status:"completed", detail:"三个方案均已完成规则预检"}
          : stage
      )));
      setAiStage("idle");
      setGenerating(false);
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "AI 服务暂时不可用，请稍后重试");
      setAiStage("idle");
      setGenerating(false);
    }
  };

  const presentGeneratedCandidate = (
    concept: AiDesignConcept,
    result: CompletedConstrainedDesignResult,
  ) => {
    setPipelineStages(current => updatePipelineStage(current, "manufacturing_validation", "正在确认最终方案是否可以继续打样"));
    const candidateBrief = aiGuide
      ? {...aiGuide.brief, designElements:concept.designMoves}
      : undefined;
    setAiConversation(previous => {
      if (previous.some(item => item.generationId === result.generationId)) {
        return previous.map(item => (
          item.generationId === result.generationId
            ? {
                ...item,
                imageUrl: result.imageUrl,
                manufacturingValidation: result.manufacturingValidation,
              }
            : item
        ));
      }
      return [
        ...previous,
        {
          id:createClientId("candidate"),
          role:"assistant",
          content:result.manufacturingValidation.producible
            ? `这是「${concept.title}」方向的商品效果，重点落实了${concept.designMoves.slice(0, 2).join("、")}，并已确认可以继续打样。`
            : `这是「${concept.title}」方向的视觉草案，目前仍需调整后才能继续打样。`,
          imageUrl:result.imageUrl,
          generationId:result.generationId,
          mode:result.mode,
          brief:candidateBrief,
          manufacturingValidation:result.manufacturingValidation,
        } satisfies AiConversationItem,
      ].slice(-14);
    });
    setPipelineStages(current => current.map(stage => (
      stage.id === "manufacturing_validation"
        ? {
            ...stage,
            status:result.manufacturingValidation.producible ? "completed" : "blocked",
            detail:result.manufacturingValidation.producible ? "已确认可以继续打样" : "方案仍需调整",
          }
        : stage
    )));
    setFailedGenerationId("");
    setFailedStrategyId("");
    setActiveGenerationId("");
  };

  const handleSelectConcept = async (concept: AiDesignConcept) => {
    if (!selectedTemplate || generating) return;
    if (!designSessionId) {
      setGenerationError("设计会话已失效，请重新生成方案");
      return;
    }
    const billingQuote = await refreshGenerationBudget();
    if (!billingQuote?.canGenerate) {
      setGenerationError(
        billingQuote?.blockedReason === "AI_CREDITS_INSUFFICIENT"
          ? "本周期 AI 额度不足，暂时不能生成效果图"
          : billingQuote?.blockedReason === "AI_DAILY_QUOTA_EXCEEDED"
            ? "今日 AI 生成次数已用完，请明日再试"
            : billingQuote?.blockedReason === "AI_ACTIVE_LIMIT_EXCEEDED"
              ? "已有生成任务处理中，请等待完成后再试"
              : "暂时无法确认 AI 额度，请刷新后再试",
      );
      return;
    }
    const generationAttempt = generationAttempts.begin(
      "design_generation",
      designSessionId,
      {
        strategyId:concept.id,
        referenceImage:referencePreview || null,
      },
    );
    setSelectedConceptId(concept.id);
    setGenerating(true);
    setAiStage("generating");
    setPipelineStages(current => updatePipelineStage(current, "visual_generation", `正在生成「${concept.title}」商品效果`));
    setGenerationError("");
    setFailedGenerationId("");
    setFailedStrategyId("");
    setActiveGenerationId("");
    setAiConversation(previous => [
      ...previous,
      {
        id:createClientId("concept-choice"),
        role:"user",
        content:`我选择「${concept.title}」方向，请先做一版视觉草案。`,
      } satisfies AiConversationItem,
    ].slice(-14));
    setAiHistory(previous => [
      ...previous,
      {role:"user", content:`选择设计方向：${concept.title}。${concept.summary}`},
    ].slice(-10) as AiGuideMessage[]);
    const lifecycleState = await executeCreateDesignGeneration(
      {
        type: "start",
        sessionId: designSessionId,
        strategyId: concept.id,
        referenceImage: referencePreview || undefined,
        billingPriceVersion: billingQuote.priceVersion,
        idempotencyKey:generationAttempt.idempotencyKey,
      },
      {
        fallbackMessage: "视觉草案生成失败，请稍后重试",
        onCompleted: result => {
          generationAttempts.complete(generationAttempt);
          presentGeneratedCandidate(concept, result);
          window.setTimeout(() => void refreshGenerationBudget(), 600);
        },
        onQueued: generationId => {
          generationAttempts.complete(generationAttempt);
          setActiveGenerationId(generationId);
          void refreshGenerationBudget();
          setPipelineStages(current => updatePipelineStage(
            current,
            "visual_generation",
            `「${concept.title}」已进入设计队列，可安全离开后返回`,
          ));
        },
        onFailed: failure => {
          if (!failure.outcomeUncertain) {
            generationAttempts.complete(generationAttempt);
          }
          setGenerationError(
            failure.outcomeUncertain && !failure.generationId
              ? `${failure.message}；再次选择同一方案会核对原任务，不会重复扣额度`
              : failure.message,
          );
          window.setTimeout(() => void refreshGenerationBudget(), 600);
          if (failure.retryable && failure.generationId) {
            setFailedGenerationId(failure.generationId);
            setFailedStrategyId(concept.id);
          } else {
            setSelectedConceptId("");
          }
          setPipelineStages(current => current.map(stage => (
            stage.status === "active"
              ? {...stage, status:"blocked", detail:"效果图生成失败，已保留方案，可重试生成"}
              : stage
          )));
        },
      },
    );
    if (lifecycleState !== "queued") {
      setAiStage("idle");
      setGenerating(false);
    }
  };

  const handleRetryGeneration = async () => {
    if (!designSessionId || !failedGenerationId || generating) return;
    const concept = aiConversation
      .flatMap(item => item.concepts ?? [])
      .find(item => item.id === failedStrategyId);
    if (!concept) {
      setGenerationError("原设计方案已失效，请重新生成三个设计方向");
      return;
    }
    const billingQuote = await refreshGenerationBudget();
    if (!billingQuote?.canGenerate) {
      setGenerationError(
        billingQuote?.blockedReason === "AI_CREDITS_INSUFFICIENT"
          ? "当前额度不足，无法为重试任务预占额度"
          : "暂时无法为重试任务确认额度，请刷新后再试",
      );
      return;
    }

    setGenerating(true);
    setAiStage("generating");
    setGenerationError("");
    setPipelineStages(current => updatePipelineStage(
      current,
      "visual_generation",
      `正在安全重试「${concept.title}」商品效果`,
    ));
    const lifecycleState = await executeCreateDesignGeneration(
      {
        type: "retry",
        sessionId: designSessionId,
        generationId: failedGenerationId,
        billingPriceVersion: billingQuote.priceVersion,
      },
      {
        fallbackMessage: "生成任务重试失败，请稍后再试",
        onCompleted: result => {
          presentGeneratedCandidate(concept, result);
          window.setTimeout(() => void refreshGenerationBudget(), 600);
        },
        onQueued: generationId => {
          setActiveGenerationId(generationId);
          void refreshGenerationBudget();
          setFailedGenerationId("");
          setFailedStrategyId("");
          setPipelineStages(current => updatePipelineStage(
            current,
            "visual_generation",
            `「${concept.title}」已重新排队，正在等待设计 Worker`,
          ));
        },
        onFailed: failure => {
          setGenerationError(failure.message);
          window.setTimeout(() => void refreshGenerationBudget(), 600);
          if (failure.generationId) {
            setFailedGenerationId(failure.generationId);
          }
          setPipelineStages(current => current.map(stage => (
            stage.id === "visual_generation"
              ? {...stage, status:"blocked", detail:"重试未完成，任务记录已保留"}
              : stage
          )));
        },
      },
    );
    if (lifecycleState !== "queued") {
      setAiStage("idle");
      setGenerating(false);
    }
  };

  const handleCancelGeneration = async () => {
    if (!designSessionId || !activeGenerationId) return;
    setGenerationError("");
    setPipelineStages(current => updatePipelineStage(
      current,
      "visual_generation",
      "正在安全取消当前生成任务",
    ));
    await executeCreateDesignGenerationCancellation(
      designSessionId,
      {
        fallbackMessage: "取消生成失败，请稍后重试",
        onCancelled: () => {
          setActiveGenerationId("");
          setGenerating(false);
          setAiStage("idle");
          setSelectedConceptId("");
          setGenerationError("已取消本次效果图生成，设计方案仍然保留");
          setPipelineStages(current => current.map(stage => (
            stage.id === "visual_generation"
              ? {...stage, status:"pending", detail:"已取消，可重新选择方案生成"}
              : stage
          )));
          window.setTimeout(() => void refreshGenerationBudget(), 600);
        },
        onCancelRequested: () => {
          setPipelineStages(current => updatePipelineStage(
            current,
            "visual_generation",
            "已发送取消请求，当前模型调用结束后将停止保存结果",
          ));
        },
        onFailed: failure => setGenerationError(failure.message),
      },
    );
  };

  const handleApplyCandidate = async (item: AiConversationItem) => {
    if (!selectedTemplate || !item.imageUrl || !item.generationId || !item.mode) return;
    if (!designSessionId) {
      setGenerationError("设计会话已失效，请重新生成方案");
      return;
    }
    if (versionMutationLock.current) return;

    setGenerationError("");
    versionMutationLock.current = true;
    setVersionMutating(true);
    try {
      const applied = await applyCreateDesignCandidateVersion({
        sessionId: designSessionId,
        generationId: item.generationId,
        conversationId: item.id,
        currentDesign: generatedDesign,
        template: {
          id: selectedTemplate.id,
          imageUrl: selectedTemplate.img,
        },
      });
      setDesignVersions(previous => [
        ...previous.slice(-7),
        applied.previousVersion,
      ]);
      setGeneratedDesign(applied.design);
      setManufacturingValidation(applied.manufacturingValidation);
      setAppliedConversationId(applied.appliedConversationId);
      setDraftNotice(applied.notice);
    } catch (error) {
      setGenerationError(formatCreateVersionControlFailure(
        error,
        "应用设计版本失败，请稍后重试",
      ));
    } finally {
      versionMutationLock.current = false;
      setVersionMutating(false);
    }
  };

  const handleUndoDesign = async () => {
    const previous = designVersions[designVersions.length - 1];
    if (!previous) return;
    if (versionMutationLock.current) return;

    setGenerationError("");
    versionMutationLock.current = true;
    setVersionMutating(true);
    try {
      const undone = await undoCreateDesignVersion({
        sessionId: designSessionId || undefined,
        previousVersion: previous,
        conversationItems: aiConversation,
      });
      setDesignVersions(versions => versions.slice(0, -1));
      setGeneratedDesign(undone.design);
      setManufacturingValidation(undone.manufacturingValidation);
      setAppliedConversationId(undone.appliedConversationId);
      setDraftNotice(undone.notice);
    } catch (error) {
      setGenerationError(formatCreateVersionControlFailure(
        error,
        "回退设计版本失败，请稍后重试",
      ));
    } finally {
      versionMutationLock.current = false;
      setVersionMutating(false);
    }
  };

  const handleCompleteCreate = async () => {
    if (completionLock.current) return;
    const selectedConcept = aiConversation
      .flatMap(item => item.concepts ?? [])
      .find(concept => concept.id === selectedConceptId);
    const completion = buildCompletedCreationPayload({
      selectedTemplate,
      incomingProduct: template,
      products,
      generatedDesign,
      designSessionId,
      manufacturingValidation,
      selectedConcept,
      guideReply: aiGuide?.reply,
      guideGenerationPrompt: aiGuide?.generationPrompt,
      prompt,
      referenceName,
      attributes: {
        material: activeMaterial,
        color: activeTone?.[0],
        accent: activeAccent?.[0],
        size: activeSize,
        position: activePosition,
        engraving,
        view: currentViewLabel,
      },
    });
    if (!completion.ok) {
      if (completion.reason === "template_missing") {
        setTemplatePickerOpen(true);
      } else {
        setGenerationError(completion.message);
      }
      return;
    }
    completionLock.current = true;
    setCompletionBusy(true);
    setGenerationError("");
    try {
      await onComplete(completion.payload);
      removeScopedStored(STORAGE_KEYS.createDraft, storageScope);
    } catch (error) {
      setGenerationError(formatCreationSaveFailure(error));
    } finally {
      completionLock.current = false;
      setCompletionBusy(false);
    }
  };

  return (
    <div className="premium-create relative h-full overflow-hidden bg-[#F7F8FB]">
      {draftNotice && (
        <div
          role="status"
          className="pointer-events-none absolute left-1/2 top-2 z-[80] flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-slate-950/88 px-3 py-2 text-[11px] font-bold text-white shadow-lg backdrop-blur-md"
        >
          <Check size={13} />
          {draftNotice}
        </div>
      )}
      <div className="flex h-full flex-col px-4 pb-2 pt-3">
        <main className="flex min-h-0 flex-1 flex-col gap-1.5">
          <CreativeProductPreview
            template={selectedTemplate}
            generatedImageUrl={generatedDesign?.imageUrl}
            generating={generating}
            activePipelineStage={activePipelineStage}
            aiStage={aiStage}
            currentViewLabel={currentViewLabel}
            canUndo={designVersions.length > 0}
            completionBusy={completionBusy}
            versionMutating={versionMutating}
            onSelectTemplate={() => setTemplatePickerOpen(true)}
            onComplete={() => void handleCompleteCreate()}
            onCycleView={cycleViewMode}
            onOpenAttributes={() => setAttrsOpen(true)}
            onUndo={() => void handleUndoDesign()}
          />

          <AiDesignConversation
            storageScope={storageScope}
            items={aiConversation}
            designerRole={aiDesignerRole}
            guideQuestion={aiGuideQuestion}
            guideLines={aiGuideLines}
            prompt={prompt}
            placeholder={placeholder}
            quotedItem={quotedAiItem}
            referenceName={referenceName}
            referencePreview={referencePreview}
            error={referenceError || voiceError || generationError}
            voiceListening={voiceListening}
            generating={generating}
            generationBudget={generationBudget}
            generationBudgetLoading={generationBudgetLoading}
            generationBudgetError={generationBudgetError}
            versionMutating={versionMutating}
            canRetryGeneration={Boolean(failedGenerationId)}
            canCancelGeneration={Boolean(activeGenerationId)}
            appliedItemId={appliedConversationId}
            selectedConceptId={selectedConceptId}
            pipelineStages={pipelineStages}
            onPromptChange={setPrompt}
            onSubmit={() => void handleGenerate()}
            onChoose={choice => void handleGenerate(choice)}
            onQuote={item => {
              setQuotedAiItem(item);
              setGenerationError("");
            }}
            onClearQuote={() => setQuotedAiItem(null)}
            onApply={item => void handleApplyCandidate(item)}
            onSelectConcept={concept => void handleSelectConcept(concept)}
            onRetryGeneration={() => void handleRetryGeneration()}
            onCancelGeneration={() => void handleCancelGeneration()}
            onReferenceUpload={uploadReference}
            onClearReference={clearReference}
            onVoiceInput={startVoiceInput}
            onRefreshGenerationBudget={() => void refreshGenerationBudget()}
          />
        </main>
      </div>

      <CreativeTemplatePicker
        open={templatePickerOpen}
        templates={templates}
        recentTemplates={recentTemplates}
        recentLoading={recentTemplatesLoading}
        onClose={() => setTemplatePickerOpen(false)}
        onSelect={selectTemplate}
      />

      <CreativeProductAttributesSheet
        open={attrsOpen}
        template={selectedTemplate}
        materialOptions={materialOptions}
        colorOptions={colorOptions}
        sizeOptions={sizeOptions}
        positionOptions={positionOptions}
        activeMaterial={activeMaterial}
        activeTone={activeTone}
        activeAccent={activeAccent}
        activeSize={activeSize}
        activePosition={activePosition}
        engraving={engraving}
        onMaterialChange={setMaterial}
        onToneChange={setTone}
        onAccentChange={setAccentTone}
        onSizeChange={setSize}
        onPositionChange={setPosition}
        onEngravingChange={setEngraving}
        onClose={() => setAttrsOpen(false)}
      />
    </div>
  );
}
