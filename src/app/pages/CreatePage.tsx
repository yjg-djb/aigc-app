import { useEffect, useState } from "react";
import {
  Check,
  ChevronRight,
  CircleCheckBig,
  Eye,
  Image as ImageIcon,
  Layers,
  Plus,
  Sliders,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import {
  analyzeProductDesignIntent,
  applyProductDesignCandidate,
  ApiRequestError,
  cancelConstrainedProductDesign,
  createProductDesignSession,
  generateConstrainedProductDesign,
  generateProductDesignStrategies,
  getProductDesignContext,
  retryConstrainedProductDesign,
  type AiDesignConcept,
  type AiGuideMessage,
  type AiGuideResponse,
  type CompletedConstrainedDesignResult,
  type ManufacturingProfile,
  type ManufacturingValidation,
  type ProductTemplateIntelligence,
  type TemplateMatchResult,
} from "../services/api";
import { AiDesignConversation, type AiConversationItem } from "../components/AiDesignConversation";
import {
  buildCreativeTemplateCatalog,
  previewTemplateIntelligence,
  type CreativeTemplate,
} from "../data/createTemplates";
import { PRODUCTS, type ProductItem } from "../domain/catalog";
import type { CreatedProductPayload } from "../domain/creation";
import {
  DESIGN_PIPELINE_STAGES,
  deriveManufacturingProfile,
  matchIntentToTemplate,
  updatePipelineStage,
  type DesignPipelineStage,
} from "../domain/productDesign";
import {
  readScopedStored,
  removeScopedStored,
  STORAGE_KEYS,
  writeScopedStored,
  type StorageScope,
} from "../persistence/localStorage";
import { useDesignSessionRecovery } from "../hooks/useDesignSessionRecovery";
import { createClientId } from "../utils/clientId";
import { ACTION_GRADIENT as AG } from "../styles/tokens";

type SpeechRecognitionResultEvent = {
  results?: {
    [index: number]: {
      [index: number]: {
        transcript?: string;
      };
    };
  };
};

type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
};

type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
};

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

function ProductIcon({ type, size = 52 }: { type: string; size?: number }) {
  const ip = Math.round(size * 0.54);
  const r  = Math.round(size * 0.27);
  const bgs: Record<string, string> = {
    ring:"#EFF6FF", necklace:"#F5F3FF", bracelet:"#ECFEFF",
    earring:"#FFF7ED", pendant:"#ECFDF5", figure:"#F1F5F9",
    jacket:"#E0F2FE", snowboard:"#ECFDF5",
  };
  const bg = bgs[type] ?? "#EFF6FF";
  return (
    <div style={{ width:size, height:size, borderRadius:r, background:bg, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <svg width={ip} height={ip} viewBox="0 0 28 28" fill="none">{getProductPaths(type)}</svg>
    </div>
  );
}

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

type CreateDesignResult = {
  imageUrl: string;
  generationId: string;
  mode: "live" | "demo";
};

type CreateDesignVersion = CreateDesignResult & {
  id: string;
  createdAt: number;
  label: string;
};

export function CreatePage({
  onComplete,
  template,
  products,
  storageScope,
}: {
  onComplete: (payload: CreatedProductPayload) => void | Promise<void>;
  template?: ProductItem | null;
  products: ProductItem[];
  storageScope: StorageScope;
}) {
  const { incomingTemplate, baseTemplates, templates } = buildCreativeTemplateCatalog(template);

  const [savedDraft] = useState<CreateDraft | null>(() => (
    incomingTemplate
      ? null
      : readScopedStored<CreateDraft | null>(
          STORAGE_KEYS.createDraft,
          storageScope,
          null,
          { allowLegacyFallback: storageScope === "demo" || storageScope === "local" },
        )
  ));
  const defaultTemplate = incomingTemplate ?? templates.find(item => item.id === savedDraft?.templateId) ?? baseTemplates[0];
  const defaultTemplateIntelligence = previewTemplateIntelligence(defaultTemplate);
  const draftMatchesTemplate = savedDraft?.templateId === defaultTemplate.id;
  const [designMode] = useState<"custom"|"free">(savedDraft?.designMode ?? "custom");
  const [selectedTemplate, setSelectedTemplate] = useState<CreativeTemplate | null>(defaultTemplate);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templateTab, setTemplateTab] = useState<CreativeTemplate["category"]>("recommended");
  const [viewMode, setViewMode] = useState<"front"|"side"|"detail"|"tryon">("front");
  const [prompt, setPrompt] = useState(draftMatchesTemplate ? savedDraft?.prompt ?? "" : "");
  const [referenceName, setReferenceName] = useState(draftMatchesTemplate ? savedDraft?.referenceName ?? "" : "");
  const [referencePreview, setReferencePreview] = useState("");
  const [referenceError, setReferenceError] = useState("");
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [attrsOpen, setAttrsOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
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
    if (!selectedTemplate) return;
    const timer = window.setTimeout(() => {
      const draft: CreateDraft = {
        templateId: selectedTemplate.id,
        designMode,
        selectedTags: [],
        prompt,
        referenceName,
        material,
        size,
        tone,
        accentTone,
        position,
        engraving,
        updatedAt: Date.now(),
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
      };
      if (!writeScopedStored(STORAGE_KEYS.createDraft, storageScope, draft)) {
        setGenerationError("草稿自动保存失败，请检查浏览器存储权限");
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [selectedTemplate, designMode, prompt, referenceName, material, size, tone, accentTone, position, engraving, generatedDesign, aiConversation, appliedConversationId, selectedConceptId, designVersions, designSessionId, failedGenerationId, failedStrategyId, activeGenerationId, manufacturingValidation, pipelineStages, storageScope]);

  useEffect(() => {
    if (!draftNotice) return;
    const timer = window.setTimeout(() => setDraftNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [draftNotice]);

  useEffect(() => {
    const hasWork = Boolean(prompt.trim() || generatedDesign || aiConversation.length || engraving.trim() || referenceName);
    if (!hasWork) return;
    const preventAccidentalExit = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventAccidentalExit);
    return () => window.removeEventListener("beforeunload", preventAccidentalExit);
  }, [prompt, generatedDesign, aiConversation.length, engraving, referenceName]);

  const tabLabels: [CreativeTemplate["category"], string][] = [
    ["recommended", "推荐"],
    ["shop", "店铺"],
    ["creator", "我的作品"],
    ["saved", "我的收藏"],
  ];
  const viewLabels = [["front", "正面"], ["side", "侧面"], ["detail", "细节"], ["tryon", "佩戴"]] as const;
  const currentViewIndex = Math.max(0, viewLabels.findIndex(([id]) => id === viewMode));
  const currentViewLabel = viewLabels[currentViewIndex]?.[1] ?? "视角";
  const cycleViewMode = () => {
    const nextView = viewLabels[(currentViewIndex + 1) % viewLabels.length][0];
    setViewMode(nextView);
  };
  const shownTemplates = templates.filter(item => item.category === templateTab);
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
  const aiGuideStatus = manufacturingValidation?.producible
    ? "方案可以继续打样"
    : aiGuide?.mode === "live"
      ? "设计适配已完成"
      : aiGuide
        ? "设计方案已准备"
        : "AI 设计团队已就绪";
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
  };

  const handleVoiceInput = () => {
    const speechWindow = window as SpeechRecognitionWindow;
    const SpeechRecognitionCtor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) {
      setVoiceError("当前浏览器暂不支持语音识别，请使用文字输入");
      return;
    }

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = "zh-CN";
    recognition.continuous = false;
    recognition.interimResults = false;
    setVoiceListening(true);
    setVoiceError("");
    recognition.onresult = event => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? "";
      if (transcript) {
        setPrompt(prev => `${prev}${prev ? " " : ""}${transcript}`.slice(0, 240));
      }
    };
    recognition.onerror = () => setVoiceError("没有识别到语音，请检查麦克风权限后重试");
    recognition.onend = () => setVoiceListening(false);
    recognition.start();
  };

  const handleReferenceUpload = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setReferenceError("请选择图片文件");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setReferenceError("图片需小于 8MB");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setReferenceName(file.name);
      setReferencePreview(String(reader.result ?? ""));
      setReferenceError("");
    };
    reader.onerror = () => setReferenceError("图片读取失败，请重新选择");
    reader.readAsDataURL(file);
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
    const payload = buildCompletedPayload();
    if (!payload) {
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
      let activeSessionId = designSessionId;
      if (!activeSessionId) {
        const session = await createProductDesignSession(buildDesignRequest(requestPrompt));
        activeSessionId = session.sessionId;
        setDesignSessionId(session.sessionId);
        setTemplateIntelligence(session.template);
        setManufacturingProfile(session.manufacturingProfile);
      }

      setPipelineStages(current => updatePipelineStage(current, "intent_analysis", "正在提取风格、情绪、配色和使用场景"));
      const intentResponse = await analyzeProductDesignIntent(activeSessionId, {
        prompt: requestPrompt,
        attributes,
        history: aiHistory,
      });
      const clientMatch = matchIntentToTemplate(
        intentResponse.intent,
        intentResponse.template,
      );
      setTemplateMatch(clientMatch);
      setPipelineStages(current => updatePipelineStage(current, "template_matching", "正在校验设计方案的可实现性"));
      setPipelineStages(current => updatePipelineStage(current, "strategy_generation", "正在形成三个彼此不同的设计方向"));
      const strategyResponse = await generateProductDesignStrategies(activeSessionId);
      setTemplateIntelligence(strategyResponse.template);
      setManufacturingProfile(strategyResponse.manufacturingProfile);
      setTemplateMatch(strategyResponse.templateMatch);
      const guide: AiGuideResponse = {
        mode: strategyResponse.mode,
        status: "ready_to_generate",
        reply: strategyResponse.templateMatch.unsupported.length
          ? "我已根据当前商品可以实现的范围优化了你的想法，并整理出三个接近原意的设计方向。"
          : "我已完成设计适配，下面是三个可以继续深化的方向。",
        nextQuestion: "",
        missingFields: [],
        brief: {
          theme: intentResponse.intent.summary,
          style: intentResponse.intent.style,
          colors: intentResponse.intent.colors,
          personalization: intentResponse.intent.requestedChanges,
          useCase: intentResponse.intent.usage,
          constraints: strategyResponse.templateMatch.appliedConstraints,
          designElements: strategyResponse.strategies[0]?.designMoves,
        },
        concepts: strategyResponse.strategies,
        generationPrompt: "",
      };
      setAiGuide(guide);
      const assistantContent = [guide.reply, guide.nextQuestion].filter(Boolean).join(" ") || "我已经理解你的方向，可以继续细化或生成候选效果。";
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
    setManufacturingValidation(result.manufacturingValidation);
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
    let queued = false;
    try {
      const result = await generateConstrainedProductDesign(
        designSessionId,
        concept.id,
        referencePreview || undefined,
      );
      if (result.status === "completed") {
        presentGeneratedCandidate(concept, result);
      } else {
        queued = true;
        setActiveGenerationId(result.generationId);
        setPipelineStages(current => updatePipelineStage(
          current,
          "visual_generation",
          `「${concept.title}」已进入设计队列，可安全离开后返回`,
        ));
      }
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "视觉草案生成失败，请稍后重试");
      if (error instanceof ApiRequestError && error.retryable && error.generationId) {
        setFailedGenerationId(error.generationId);
        setFailedStrategyId(concept.id);
      } else {
        setSelectedConceptId("");
      }
      setPipelineStages(current => current.map(stage => (
        stage.status === "active"
          ? {...stage, status:"blocked", detail:"效果图生成失败，已保留方案，可重试生成"}
          : stage
      )));
    } finally {
      if (!queued) {
        setAiStage("idle");
        setGenerating(false);
      }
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

    setGenerating(true);
    setAiStage("generating");
    setGenerationError("");
    setPipelineStages(current => updatePipelineStage(
      current,
      "visual_generation",
      `正在安全重试「${concept.title}」商品效果`,
    ));
    let queued = false;
    try {
      const result = await retryConstrainedProductDesign(
        designSessionId,
        failedGenerationId,
      );
      if (result.status === "completed") {
        presentGeneratedCandidate(concept, result);
      } else {
        queued = true;
        setActiveGenerationId(result.generationId);
        setFailedGenerationId("");
        setFailedStrategyId("");
        setPipelineStages(current => updatePipelineStage(
          current,
          "visual_generation",
          `「${concept.title}」已重新排队，正在等待设计 Worker`,
        ));
      }
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "生成任务重试失败，请稍后再试");
      if (error instanceof ApiRequestError && error.generationId) {
        setFailedGenerationId(error.generationId);
      }
      setPipelineStages(current => current.map(stage => (
        stage.id === "visual_generation"
          ? {...stage, status:"blocked", detail:"重试未完成，任务记录已保留"}
          : stage
      )));
    } finally {
      if (!queued) {
        setAiStage("idle");
        setGenerating(false);
      }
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
    try {
      const result = await cancelConstrainedProductDesign(designSessionId);
      if (result.generationJob.status === "cancelled") {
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
      } else {
        setPipelineStages(current => updatePipelineStage(
          current,
          "visual_generation",
          "已发送取消请求，当前模型调用结束后将停止保存结果",
        ));
      }
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "取消生成失败，请稍后重试");
    }
  };

  const handleApplyCandidate = async (item: AiConversationItem) => {
    if (!selectedTemplate || !item.imageUrl || !item.generationId || !item.mode) return;
    if (!designSessionId) {
      setGenerationError("设计会话已失效，请重新生成方案");
      return;
    }

    setGenerationError("");
    try {
      const applied = await applyProductDesignCandidate(designSessionId, item.generationId);
      const currentVersion: CreateDesignVersion = generatedDesign
        ? {
            ...generatedDesign,
            id: createClientId("version"),
            createdAt: Date.now(),
            label: "上一版设计",
          }
        : {
            imageUrl: selectedTemplate.img,
            generationId: `template:${selectedTemplate.id}`,
            mode: "demo",
            id: createClientId("version"),
            createdAt: Date.now(),
            label: "初始模板",
          };

      setDesignVersions((previous) => [...previous.slice(-7), currentVersion]);
      setGeneratedDesign({
        imageUrl: applied.finalDesign.imageUrl,
        generationId: applied.finalDesign.generationId,
        mode: applied.finalDesign.mode,
      });
      setManufacturingValidation(applied.manufacturingValidation);
      setAppliedConversationId(item.id);
      setDraftNotice("方案已应用并保存，可随时回退");
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "应用设计版本失败，请稍后重试");
    }
  };

  const handleUndoDesign = async () => {
    const previous = designVersions[designVersions.length - 1];
    if (!previous) return;

    setGenerationError("");
    if (!previous.generationId.startsWith("template:")) {
      if (!designSessionId) {
        setGenerationError("设计会话已失效，无法同步回退版本");
        return;
      }

      try {
        const applied = await applyProductDesignCandidate(designSessionId, previous.generationId);
        const previousConversation = aiConversation.find(
          item => item.generationId === applied.finalDesign.generationId,
        );

        setDesignVersions((versions) => versions.slice(0, -1));
        setGeneratedDesign({
          imageUrl: applied.finalDesign.imageUrl,
          generationId: applied.finalDesign.generationId,
          mode: applied.finalDesign.mode,
        });
        setManufacturingValidation(applied.manufacturingValidation);
        setAppliedConversationId(previousConversation?.id ?? "");
        setDraftNotice("已回到上一版，服务端应用版本已同步");
      } catch (error) {
        setGenerationError(error instanceof Error ? error.message : "回退设计版本失败，请稍后重试");
      }
      return;
    }

    setDesignVersions((versions) => versions.slice(0, -1));
    setGeneratedDesign(null);
    setAppliedConversationId("");
    setDraftNotice("已回到初始模板");
  };

  const buildCompletedPayload = (): CreatedProductPayload | null => {
    if (!selectedTemplate) return null;
    const selectedConcept = aiConversation
      .flatMap(item => item.concepts ?? [])
      .find(concept => concept.id === selectedConceptId);
    const matchedProduct =
      (template && selectedTemplate.id === `incoming-${template.id}` ? template : null) ??
      products.find(product => product.title === selectedTemplate.title) ??
      products.find(product => product.type === selectedTemplate.productType && product.creator === selectedTemplate.source) ??
      products.find(product => product.type === selectedTemplate.productType) ??
      products[0] ??
      PRODUCTS[0];

    const fallbackPrice = selectedTemplate.kind === "gear" ? "¥1,680" : selectedTemplate.kind === "clothing" ? "¥899" : "¥680";
    const item = {
      ...matchedProduct,
      title: selectedTemplate.title,
      type: selectedTemplate.productType,
      creator: selectedTemplate.source,
      img: generatedDesign?.imageUrl || selectedTemplate.img,
      material: activeMaterial ?? matchedProduct.material,
      size: activeSize ?? matchedProduct.size,
      price: matchedProduct.price ?? fallbackPrice,
      tag: "AI定制",
      story: selectedConcept?.summary || aiGuide?.reply || prompt || matchedProduct.story,
    } as ProductItem;

    return {
      item,
      generationId: generatedDesign?.generationId,
      aiMode: generatedDesign?.mode,
      designSessionId: designSessionId || undefined,
      strategyId: selectedConcept?.id,
      manufacturingValidation: manufacturingValidation ?? undefined,
      attrs: {
        material: activeMaterial,
        color: activeTone?.[0],
        accent: activeAccent?.[0],
        size: activeSize,
        position: activePosition,
        engraving,
        view: currentViewLabel,
        prompt: selectedConcept?.generationPrompt || aiGuide?.generationPrompt || prompt,
        reference: referenceName || undefined,
      },
    };
  };

  const handleCompleteCreate = async () => {
    if (!generatedDesign) {
      setGenerationError("请先选择一个可制造方案并生成商品效果");
      return;
    }
    if (!manufacturingValidation?.producible) {
      setGenerationError("当前设计尚未通过制造复核，暂不能进入展示和生产流程");
      return;
    }
    const payload = buildCompletedPayload();
    if (!payload) {
      setTemplatePickerOpen(true);
      return;
    }
    try {
      await onComplete(payload);
      removeScopedStored(STORAGE_KEYS.createDraft, storageScope);
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : "作品保存失败，请稍后重试");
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
          <section data-testid="create-hero" className="flex h-[390px] flex-shrink-0 flex-col overflow-hidden rounded-[28px] bg-white shadow-[0_18px_48px_rgba(15,23,42,0.08)]">
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-[28px] bg-gradient-to-br from-slate-50 to-cyan-50">
              {!selectedTemplate ? (
                <div className="flex h-full flex-col items-center justify-center px-8 text-center">
                  <button
                    onClick={() => setTemplatePickerOpen(true)}
                    className="mb-4 flex h-20 w-20 items-center justify-center rounded-[26px] text-white shadow-[0_18px_34px_rgba(14,165,233,0.24)]"
                    style={{background:AG}}
                    aria-label="选择产品模板"
                  >
                    <Plus size={34} />
                  </button>
                  <h3 className="text-[23px] font-extrabold text-slate-950">选择产品模板</h3>
                  <p className="mt-1.5 text-[13px] leading-5 text-slate-500">从店铺或创作者模板开始创作</p>
                  <button
                    onClick={() => setTemplatePickerOpen(true)}
                    className="mt-5 h-11 rounded-full px-8 text-[14px] font-extrabold text-white shadow-[0_12px_26px_rgba(20,184,166,0.22)]"
                    style={{background:AG}}
                  >
                    选择模板
                  </button>
                </div>
              ) : (
                <>
                  <img src={generatedDesign?.imageUrl || selectedTemplate.img} alt={selectedTemplate.title} className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500" />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-slate-950/12 to-transparent" />
                  {generating && (
                    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/48 text-center text-white backdrop-blur-[3px]">
                      <div className="relative mb-4 flex h-20 w-20 items-center justify-center">
                        <span className="absolute inset-0 animate-ping rounded-full border border-white/35" />
                        <span className="absolute inset-2 animate-spin rounded-full border-2 border-white/25 border-t-white" />
                        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/16 shadow-xl backdrop-blur-md">
                          <Sparkles size={22} className="animate-pulse" />
                        </span>
                      </div>
                      <p className="text-[15px] font-extrabold">
                        {activePipelineStage?.label || (aiStage === "understanding" ? "正在理解设计需求" : "正在生成商品效果")}
                      </p>
                      <p className="mt-1 text-[11px] text-white/72">
                        {activePipelineStage?.detail || (aiStage === "understanding" ? "正在建立模板与制造约束" : "正在把已选方案转换为真实产品视觉")}
                      </p>
                    </div>
                  )}
                  <button
                    onClick={() => setTemplatePickerOpen(true)}
                    className="compact-icon-action compact-icon-tooltip-down-right absolute left-3 top-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-white/88 text-slate-700 shadow-sm backdrop-blur-md transition-transform active:scale-95"
                    aria-label="切换模板"
                    title="切换模板"
                    data-tooltip="切换模板"
                  >
                    <Layers size={14} />
                  </button>
                  <div className="absolute right-3 top-3 z-20 flex items-center">
                    <button
                      onClick={() => void handleCompleteCreate()}
                      className="compact-icon-action compact-icon-tooltip-down-left flex h-8 w-8 items-center justify-center rounded-full text-white shadow-[0_12px_24px_rgba(20,184,166,0.28)] ring-1 ring-white/35 backdrop-blur-md transition-transform active:scale-95"
                      style={{background:AG}}
                      aria-label="完成创作"
                      title="完成创作"
                      data-tooltip="完成创作"
                    >
                      <CircleCheckBig size={15} />
                    </button>
                  </div>
                  <button
                    onClick={cycleViewMode}
                    className="compact-icon-action compact-icon-tooltip-up-left absolute bottom-3 right-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow-sm backdrop-blur-md transition-transform active:scale-95"
                    aria-label={`切换产品视角，当前${currentViewLabel}`}
                    title={`切换视角：${currentViewLabel}`}
                    data-tooltip={`切换视角：${currentViewLabel}`}
                  >
                    <Eye size={14} />
                  </button>
              <div className="absolute bottom-3 left-3 z-30 flex items-center gap-1.5">
                <button
                  onClick={() => setAttrsOpen(true)}
                  className="compact-icon-action compact-icon-tooltip-up-right flex h-8 w-8 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-md"
                  aria-label="产品属性"
                  title="产品属性"
                  data-tooltip="产品属性"
                >
                  <Sliders size={14} className="text-[#0891B2]" />
                </button>
                {designVersions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleUndoDesign()}
                    aria-label="回到上一版"
                    title="回到上一版"
                    className="compact-icon-action compact-icon-tooltip-up-right flex h-8 w-8 items-center justify-center rounded-full bg-white/92 text-slate-800 shadow-sm backdrop-blur-md transition-transform active:scale-95"
                    data-tooltip="回到上一版"
                  >
                    <Undo2 size={14} />
                  </button>
                )}
              </div>
                </>
              )}
            </div>
          </section>

          <AiDesignConversation
            storageScope={storageScope}
            items={aiConversation}
            designerRole={aiDesignerRole}
            guideStatus={aiGuideStatus}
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
            onReferenceUpload={handleReferenceUpload}
            onClearReference={() => {
              setReferenceName("");
              setReferencePreview("");
              setReferenceError("");
            }}
            onVoiceInput={handleVoiceInput}
          />
        </main>
      </div>

      {templatePickerOpen && (
        <div className="absolute inset-0 z-40 bg-[#F7F8FB]">
          <div className="flex h-full flex-col px-4 pb-4 pt-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-[25px] font-extrabold text-slate-950">选择其他模板</h2>
                <p className="mt-0.5 text-[12px] text-slate-500">当前已推荐默认商品模板，也可以切换其他来源</p>
              </div>
              <button onClick={() => setTemplatePickerOpen(false)} className="flex h-10 w-10 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-slate-200">
                <X size={18} />
              </button>
            </div>
            <div className="mb-3 grid grid-cols-4 rounded-full bg-white p-1 shadow-sm ring-1 ring-slate-200">
              {tabLabels.map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setTemplateTab(id)}
                  className={`h-9 rounded-full text-[12px] font-extrabold ${templateTab === id ? "text-white" : "text-slate-500"}`}
                  style={templateTab === id ? {background:AG} : undefined}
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
                    onClick={() => selectTemplate(item)}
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
      )}

      {attrsOpen && selectedTemplate && (
        <div className="absolute inset-0 z-50 flex items-end bg-slate-950/24 backdrop-blur-[2px]">
          <button className="absolute inset-0 cursor-default" onClick={() => setAttrsOpen(false)} aria-label="关闭属性设置" />
          <div className="relative max-h-[78%] w-full overflow-y-auto rounded-t-[30px] bg-white px-4 pb-4 pt-3 shadow-[0_-18px_52px_rgba(15,23,42,0.18)] scrollbar-hide">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-200" />
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[18px] font-extrabold text-slate-950">属性设置</h3>
                <p className="mt-0.5 text-[11px] font-semibold text-slate-400">{selectedTemplate.title}</p>
                <p className="mt-1 text-[9px] font-bold text-cyan-700">
                  {[activeMaterial, activeTone?.[0], activeSize].filter(Boolean).join(" · ")}
                </p>
              </div>
              <button onClick={() => setAttrsOpen(false)} className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2.5">
              {materialOptions.length > 0 && (
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">材质</p>
                    <span className="text-[9px] font-bold text-slate-400">{activeMaterial}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {materialOptions.map(item => (
                      <button
                        key={item}
                        onClick={() => setMaterial(item)}
                        aria-pressed={activeMaterial === item}
                        className={`flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-extrabold transition-all ${
                          activeMaterial === item
                            ? "bg-slate-950 text-white shadow-[0_6px_14px_rgba(15,23,42,0.18)] ring-2 ring-cyan-300/80"
                            : "bg-white text-slate-600 ring-1 ring-slate-200"
                        }`}
                      >
                        {activeMaterial === item && <Check size={11} strokeWidth={3} />}
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {colorOptions.length > 0 && (
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">{selectedTemplate.kind === "clothing" || selectedTemplate.kind === "gear" ? "主色" : "颜色"}</p>
                    <span className="text-[9px] font-bold text-slate-400">{activeTone?.[0]}</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {colorOptions.map(([label, color]) => (
                      <button
                        key={label}
                        onClick={() => setTone(label)}
                        aria-pressed={activeTone?.[0] === label}
                        className={`relative min-w-0 rounded-[14px] p-2 text-left transition-all ${
                          activeTone?.[0] === label
                            ? "bg-white shadow-sm ring-2 ring-slate-950"
                            : "bg-white/75 ring-1 ring-slate-200"
                        }`}
                      >
                        <span className="mb-1.5 block h-6 w-6 rounded-full border-2 border-white shadow-[0_2px_7px_rgba(15,23,42,0.16)]" style={{background:color}} />
                        <span className="block truncate text-[10px] font-extrabold text-slate-700">{label}</span>
                        {activeTone?.[0] === label && (
                          <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-950 text-white">
                            <Check size={9} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedTemplate.attrs.accentColors && (
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">辅色</p>
                    <span className="text-[9px] font-bold text-slate-400">{activeAccent?.[0]}</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {selectedTemplate.attrs.accentColors.map(([label, color]) => (
                      <button
                        key={label}
                        onClick={() => setAccentTone(label)}
                        aria-pressed={activeAccent?.[0] === label}
                        className={`relative min-w-0 rounded-[14px] p-2 text-left transition-all ${
                          activeAccent?.[0] === label
                            ? "bg-white shadow-sm ring-2 ring-slate-950"
                            : "bg-white/75 ring-1 ring-slate-200"
                        }`}
                      >
                        <span className="mb-1.5 block h-6 w-6 rounded-full border-2 border-white shadow-[0_2px_7px_rgba(15,23,42,0.16)]" style={{background:color}} />
                        <span className="block truncate text-[10px] font-extrabold text-slate-700">{label}</span>
                        {activeAccent?.[0] === label && (
                          <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-950 text-white">
                            <Check size={9} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-[1fr_1.08fr] gap-2.5">
                {sizeOptions.length > 0 && (
                  <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-[11px] font-extrabold text-slate-700">{selectedTemplate.kind === "gear" ? "板长" : selectedTemplate.kind === "clothing" ? "尺码" : "尺寸"}</p>
                      <span className="text-[9px] font-bold text-slate-400">{activeSize}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {sizeOptions.map(item => (
                        <button
                          key={item}
                          onClick={() => setSize(item)}
                          aria-pressed={activeSize === item}
                          className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-[10px] font-extrabold transition-all ${
                            activeSize === item
                              ? "bg-slate-950 text-white shadow-sm ring-2 ring-cyan-300/80"
                              : "bg-white text-slate-600 ring-1 ring-slate-200"
                          }`}
                        >
                          {activeSize === item && <Check size={10} strokeWidth={3} />}
                          {item}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">{selectedTemplate.attrs.engraveLabel ?? "刻字"}</p>
                    <span className="text-[9px] font-bold text-slate-400">{engraving.length}/16</span>
                  </div>
                  <div className="rounded-[13px] bg-white px-2.5 py-2 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-cyan-200">
                    <input
                      value={engraving}
                      onChange={e => setEngraving(e.target.value.slice(0, 16))}
                      placeholder="名字 / 日期 / 暗号"
                      className="w-full bg-transparent text-[11px] outline-none placeholder:text-slate-400"
                    />
                  </div>
                </div>
              </div>

              {positionOptions.length > 0 && (
                <div className="rounded-[18px] bg-slate-50/90 p-3 ring-1 ring-slate-200/80">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-extrabold text-slate-700">{selectedTemplate.kind === "gear" ? "图案 / 贴纸位置" : "图案位置"}</p>
                    <span className="text-[9px] font-bold text-slate-400">{activePosition}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {positionOptions.map(item => (
                      <button
                        key={item}
                        onClick={() => setPosition(item)}
                        aria-pressed={activePosition === item}
                        className={`flex h-8 items-center gap-1 rounded-full px-3 text-[10px] font-extrabold transition-all ${
                          activePosition === item
                            ? "bg-slate-950 text-white shadow-sm ring-2 ring-cyan-300/80"
                            : "bg-white text-slate-600 ring-1 ring-slate-200"
                        }`}
                      >
                        {activePosition === item && <Check size={10} strokeWidth={3} />}
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button onClick={() => setAttrsOpen(false)} className="h-11 w-full rounded-[15px] text-[13px] font-extrabold text-white shadow-[0_9px_22px_rgba(15,23,42,0.18)]" style={{background:AG}}>
                应用属性
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
