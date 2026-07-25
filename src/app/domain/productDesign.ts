export type DesignBoundaryAttribute = {
  key: string;
  label: string;
  value?: string;
  options?: string[];
};

export type ManufacturingRules = {
  allowedProcesses: string[];
  forbiddenChanges: string[];
  requiredMaterials: string[];
  qualityChecks: string[];
};

export type ProductTemplateIntelligence = {
  id?: string;
  templateKey: string;
  title: string;
  category: string;
  baseModel: string;
  fixedAttributes: DesignBoundaryAttribute[];
  editableAttributes: DesignBoundaryAttribute[];
  manufacturingRules: ManufacturingRules;
  source: "database" | "catalog" | "platform_default";
};

export type ManufacturingProfile = {
  id?: string;
  shopId?: string;
  equipment: string[];
  materials: string[];
  process: string[];
  limitations: string[];
  source: "merchant" | "platform_default" | "missing";
};

export type DesignIntent = {
  style: string;
  colors: string[];
  emotion: string;
  usage: string;
  keywords: string[];
  requestedChanges: string[];
  summary: string;
};

export type TemplateMatchResult = {
  feasible: boolean;
  supported: string[];
  unsupported: string[];
  appliedConstraints: string[];
};

export type ManufacturingValidation = {
  producible: boolean;
  confidence: "high" | "medium" | "low";
  passedChecks: string[];
  risks: string[];
  requiredActions: string[];
  source: "rules" | "merchant_profile" | "ai_review";
};

export type AiGuideMessage = { role: "user" | "assistant"; content: string };

export type AiDesignBrief = {
  theme: string;
  style: string;
  colors: string[];
  personalization: string[];
  useCase: string;
  constraints: string[];
  designElements?: string[];
};

export type AiDesignConcept = {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  palette: string[];
  designMoves: string[];
  materialSuggestions: string[];
  processSuggestions: string[];
  generationPrompt: string;
  feasibility: ManufacturingValidation;
};

export type DesignPipelineStageId =
  | "template_analysis"
  | "intent_analysis"
  | "template_matching"
  | "strategy_generation"
  | "visual_generation"
  | "manufacturing_validation";

export type DesignPipelineStageStatus =
  | "pending"
  | "active"
  | "completed"
  | "blocked";

export type DesignPipelineStage = {
  id: DesignPipelineStageId;
  label: string;
  detail: string;
  status: DesignPipelineStageStatus;
};

export const DESIGN_PIPELINE_STAGES: DesignPipelineStage[] = [
  { id: "template_analysis", label: "分析模板", detail: "读取产品结构与可编辑范围", status: "pending" },
  { id: "intent_analysis", label: "理解需求", detail: "提取风格、情绪与使用场景", status: "pending" },
  { id: "template_matching", label: "匹配工艺", detail: "核对店铺材料与制造能力", status: "pending" },
  { id: "strategy_generation", label: "设计方向", detail: "形成三个可制造方案", status: "pending" },
  { id: "visual_generation", label: "生成效果", detail: "基于所选方案生成视觉草案", status: "pending" },
  { id: "manufacturing_validation", label: "生产复核", detail: "输出可生产结论与风险", status: "pending" },
];

const DESIGN_PIPELINE_COMPLETED_DETAILS: Record<DesignPipelineStageId, string> = {
  template_analysis: "已读取产品结构与可编辑范围",
  intent_analysis: "已提取风格、情绪与使用场景",
  template_matching: "已核对店铺材料与制造能力",
  strategy_generation: "已形成三个可制造方向",
  visual_generation: "已生成所选方案的商品效果",
  manufacturing_validation: "已输出可生产结论与风险",
};

type TemplateSeed = {
  templateKey: string;
  title: string;
  productType: string;
  materials?: Array<string | undefined>;
  sizes?: Array<string | undefined>;
  colors?: Array<string | undefined>;
  positions?: Array<string | undefined>;
  source?: ProductTemplateIntelligence["source"];
};

const unique = (values: Array<string | undefined>) =>
  Array.from(new Set(values.filter((value): value is string => Boolean(value?.trim()))));

function isSkiApparel(productType: string) {
  return /滑雪服|滑雪裤|雪服/.test(productType);
}

function isApparel(productType: string) {
  return /服装|滑雪服|滑雪裤|T恤|长袖|裤|裙|睡衣|外套|冲锋衣/.test(productType);
}

function isJewelry(productType: string) {
  return /戒指|项链|手链|耳饰|吊坠|珠宝/.test(productType);
}

export function deriveTemplateIntelligence(seed: TemplateSeed): ProductTemplateIntelligence {
  const materials = unique(seed.materials ?? []);
  const sizes = unique(seed.sizes ?? []);
  const colors = unique(seed.colors ?? []);
  const positions = unique(seed.positions ?? []);

  if (isSkiApparel(seed.productType)) {
    return {
      templateKey: seed.templateKey,
      title: seed.title,
      category: seed.productType,
      baseModel: "防水运动服装基础版型",
      fixedAttributes: [
        { key: "silhouette", label: "基础版型", value: "保留现有运动版型" },
        { key: "waterproof_structure", label: "防水结构", value: "保留压胶与防雪结构" },
        { key: "shell_material", label: "面料类型", value: materials[0] || "三层防水复合面料" },
        { key: "functional_structure", label: "功能结构", value: "保留透气、安全与活动功能区" },
        { key: "size_system", label: "尺寸体系", value: sizes.join(" / ") || "S / M / L / XL" },
      ],
      editableAttributes: [
        { key: "color", label: "颜色", options: colors.length ? colors : ["炭黑", "雪白", "冰蓝", "信号橙"] },
        { key: "pattern", label: "图案", options: ["几何切面", "低对比暗纹", "动态线条"] },
        { key: "logo", label: "LOGO", options: positions.length ? positions : ["胸前", "上臂", "后领"] },
        { key: "local_visual", label: "局部视觉元素", options: positions.length ? positions : ["胸前", "袖口", "后背", "下摆"] },
        { key: "decoration", label: "装饰细节", options: ["反光条", "织唛", "刺绣章"] },
      ],
      manufacturingRules: {
        allowedProcesses: ["数码印花", "激光切割", "刺绣", "反光热贴"],
        forbiddenChanges: ["改变整体版型", "改变核心结构", "取消防水结构", "遮挡安全功能区"],
        requiredMaterials: materials.length ? materials : ["三层防水复合面料"],
        qualityChecks: ["图案避开压胶线", "装饰不得遮挡透气与安全结构"],
      },
      source: seed.source ?? "platform_default",
    };
  }

  if (isApparel(seed.productType)) {
    return {
      templateKey: seed.templateKey,
      title: seed.title,
      category: seed.productType,
      baseModel: "标准服装基础版型",
      fixedAttributes: [
        { key: "silhouette", label: "基础版型", value: "保留现有廓形与结构线" },
        { key: "construction", label: "功能结构", value: "保留开合、口袋与穿着结构" },
        { key: "size_system", label: "尺寸体系", value: sizes.join(" / ") || "标准尺码体系" },
      ],
      editableAttributes: [
        { key: "color", label: "颜色", options: colors },
        { key: "pattern", label: "图案", options: ["定位印花", "满版纹样", "同色暗纹"] },
        { key: "local_visual", label: "局部视觉元素", options: positions },
        { key: "decoration", label: "装饰细节", options: ["刺绣", "织唛", "热贴"] },
      ],
      manufacturingRules: {
        allowedProcesses: ["数码印花", "刺绣", "热转印", "激光切割"],
        forbiddenChanges: ["改变整体版型", "改变核心结构", "改变尺码体系"],
        requiredMaterials: materials,
        qualityChecks: ["印花不跨越关键接缝", "装饰不影响穿着活动"],
      },
      source: seed.source ?? "platform_default",
    };
  }

  if (isJewelry(seed.productType)) {
    return {
      templateKey: seed.templateKey,
      title: seed.title,
      category: seed.productType,
      baseModel: "标准珠宝佩戴结构",
      fixedAttributes: [
        { key: "wearing_structure", label: "佩戴结构", value: "保留基础受力与佩戴结构" },
        { key: "material_safety", label: "材料标准", value: materials.join(" / ") || "饰品级安全材料" },
        { key: "size_system", label: "尺寸体系", value: sizes.join(" / ") || "标准珠宝尺寸" },
      ],
      editableAttributes: [
        { key: "color", label: "金属色", options: colors },
        { key: "surface", label: "表面纹理", options: ["镜面", "拉丝", "喷砂"] },
        { key: "engraving", label: "刻字", options: ["名字", "日期", "编号", "抽象符号"] },
        { key: "local_visual", label: "局部造型", options: positions },
      ],
      manufacturingRules: {
        allowedProcesses: ["激光刻字", "精密铸造", "珐琅", "表面拉丝"],
        forbiddenChanges: ["破坏佩戴受力结构", "使用未认证接触材料", "超出模具基础尺寸"],
        requiredMaterials: materials,
        qualityChecks: ["边缘圆滑无锐角", "刻字深度符合材料限制"],
      },
      source: seed.source ?? "platform_default",
    };
  }

  return {
    templateKey: seed.templateKey,
    title: seed.title,
    category: seed.productType,
    baseModel: "标准工业产品基础结构",
    fixedAttributes: [
      { key: "core_structure", label: "核心结构", value: "保留现有安全与功能结构" },
      { key: "fit", label: "适配体系", value: sizes.join(" / ") || "保留现有适配范围" },
      { key: "material", label: "基础材料", value: materials.join(" / ") || "原模板材料" },
    ],
    editableAttributes: [
      { key: "color", label: "颜色", options: colors },
      { key: "pattern", label: "图案", options: ["定位图形", "连续纹样", "编号系统"] },
      { key: "logo", label: "标识", options: positions },
      { key: "decoration", label: "装饰细节", options: ["铭牌", "贴花", "激光刻字"] },
    ],
    manufacturingRules: {
      allowedProcesses: ["UV数码印刷", "激光刻字", "贴花", "局部喷涂"],
      forbiddenChanges: ["改变核心结构", "改变安全结构", "改变适配尺寸"],
      requiredMaterials: materials,
      qualityChecks: ["视觉元素避开操作区", "装饰不干扰安全与装配"],
    },
    source: seed.source ?? "platform_default",
  };
}

export function deriveManufacturingProfile(
  template: ProductTemplateIntelligence,
): ManufacturingProfile {
  return {
    equipment: template.manufacturingRules.allowedProcesses.map(process => `${process}设备`),
    materials: template.manufacturingRules.requiredMaterials,
    process: template.manufacturingRules.allowedProcesses,
    limitations: template.manufacturingRules.forbiddenChanges,
    source: "platform_default",
  };
}

export function analyzeIntentFallback(prompt: string): DesignIntent {
  const normalized = prompt.trim();
  const styles = ["未来科技", "赛博", "极简", "机能", "复古", "街头", "自然", "浪漫"]
    .filter(style => normalized.includes(style.replace("未来", "")) || normalized.includes(style));
  const colors = ["黑色", "炭黑", "白色", "银色", "冰蓝", "红色", "绿色", "橙色", "紫色"]
    .filter(color => normalized.includes(color.replace("色", "")));
  if (!colors.length && /未来|科技|赛博/.test(normalized)) colors.push("炭黑", "银色");
  const emotion = /高级|克制|质感/.test(normalized)
    ? "高级克制"
    : /力量|酷|赛博|未来/.test(normalized)
      ? "先锋力量"
      : /温柔|浪漫/.test(normalized)
        ? "温柔细腻"
        : "鲜明且耐看";
  const usage = /滑雪|雪场|户外/.test(normalized)
    ? "城市户外与滑雪场景"
    : /通勤|日常/.test(normalized)
      ? "日常通勤"
      : /礼物|送给/.test(normalized)
        ? "纪念与赠礼"
        : "日常使用与展示";
  const requestedChanges = unique([
    /颜色|配色|黑|白|银|蓝|红|绿|橙|紫/.test(normalized) ? "调整颜色" : undefined,
    /图案|纹样|视觉|科技|未来|赛博/.test(normalized) ? "调整图案与视觉语言" : undefined,
    /logo|LOGO|标识|名字|编号/.test(normalized) ? "增加个性标识" : undefined,
    /版型|廓形/.test(normalized) ? "改变整体版型" : undefined,
    /结构|防水|口袋|拉链/.test(normalized) ? "改变核心结构" : undefined,
  ]);

  return {
    style: styles.join("、") || (/未来|科技/.test(normalized) ? "未来科技" : "现代个性化"),
    colors,
    emotion,
    usage,
    keywords: unique([...styles, ...colors, emotion]).slice(0, 6),
    requestedChanges,
    summary: normalized || "基于当前模板进行个性化设计",
  };
}

export function matchIntentToTemplate(
  intent: DesignIntent,
  template: ProductTemplateIntelligence,
): TemplateMatchResult {
  const unsupported = intent.requestedChanges.filter(change =>
    template.manufacturingRules.forbiddenChanges.some(rule =>
      change.includes(rule.replace("取消", ""))
      || rule.includes(change.replace("改变", "")),
    ),
  );
  const supported = intent.requestedChanges.filter(change => !unsupported.includes(change));
  if (!supported.length) {
    supported.push(...template.editableAttributes.slice(0, 3).map(item => `可调整${item.label}`));
  }

  return {
    feasible: unsupported.length === 0,
    supported,
    unsupported,
    appliedConstraints: [
      ...template.fixedAttributes.slice(0, 4).map(item => `保留${item.label}`),
      ...template.manufacturingRules.qualityChecks,
    ],
  };
}

export function validateStrategyFallback(
  designMoves: string[],
  processSuggestions: string[],
  template: ProductTemplateIntelligence,
  profile: ManufacturingProfile,
  materialSuggestions: string[] = [],
): ManufacturingValidation {
  const unsupportedProcesses = processSuggestions.filter(process => !profile.process.includes(process));
  const unsupportedMaterials = materialSuggestions.filter(material => !profile.materials.includes(material));
  const matchesRestrictedMove = (move: string, rule: string) => {
    if (/保留|不改变|不取消|不破坏|避开/.test(move)) return false;
    if (!/改变|取消|破坏|移除|删除|重构|改造|替换|扩大|缩小|拆除|增加|新增|使用/.test(move)) {
      return false;
    }
    const simplify = (value: string) => value
      .replace(/不可|不得|禁止|不能|改变|取消|破坏|移除|删除|重构|改造|替换|扩大|缩小|拆除|增加|新增|使用|整体|核心/g, "")
      .trim();
    const normalizedMove = simplify(move);
    const normalizedRule = simplify(rule);
    return Boolean(
      normalizedMove
      && normalizedRule
      && (
        normalizedMove.includes(normalizedRule)
        || normalizedRule.includes(normalizedMove)
      )
    );
  };
  const forbiddenMoves = designMoves.filter(move =>
    template.manufacturingRules.forbiddenChanges.some(rule =>
      matchesRestrictedMove(move, rule),
    ),
  );
  const profileForbiddenMoves = designMoves.filter(move =>
    profile.limitations.some(rule => matchesRestrictedMove(move, rule)),
  );
  const risks = unique([
    ...(profile.source === "missing" ? ["店铺尚未启用制造能力档案，无法确认量产可行性"] : []),
    ...unsupportedProcesses.map(process => `店铺工艺档案未声明支持：${process}`),
    ...unsupportedMaterials.map(material => `店铺材料档案未声明支持：${material}`),
    ...forbiddenMoves.map(move => `设计动作触碰固定边界：${move}`),
    ...profileForbiddenMoves.map(move => `设计动作触碰店铺生产限制：${move}`),
  ]);

  return {
    producible: risks.length === 0,
    confidence: profile.source === "missing"
      ? "low"
      : profile.source === "merchant" && risks.length === 0
        ? "high"
        : "medium",
    passedChecks: [
      "未改变模板基础品类",
      "保留固定功能与结构",
      ...processSuggestions
        .filter(process => profile.process.includes(process))
        .map(process => `已匹配${process}`),
    ],
    risks,
    requiredActions: profile.source === "merchant"
      ? []
      : profile.source === "missing"
        ? ["请店铺先维护并启用制造能力档案"]
        : ["量产前由商家确认材料库存、色差与最小起订量"],
    source: profile.source === "merchant" ? "merchant_profile" : "rules",
  };
}

export function createFallbackDesignConcepts(
  intent: DesignIntent,
  template: ProductTemplateIntelligence,
  profile: ManufacturingProfile,
): AiDesignConcept[] {
  const isSki = isSkiApparel(template.category);
  const seeds = isSki
    ? [
        {
          title: "Urban Future",
          summary: "以城市夜行装备为灵感，用克制反光结构建立高级科技感。",
          keywords: ["城市机能", "反光结构", "低饱和"],
          palette: intent.colors.length ? intent.colors : ["炭黑", "银灰", "冰蓝"],
          moves: ["保留原版型并建立斜向数码印花分区", "在安全可视区域增加反光热贴", "以上臂小面积刺绣形成个人标识"],
          processes: ["数码印花", "反光热贴", "刺绣"],
        },
        {
          title: "Cyber Alpine",
          summary: "把高山地形转译为赛博等高线，形成运动中的远距离辨识度。",
          keywords: ["赛博高山", "动态线条", "雪场识别"],
          palette: intent.colors.length ? intent.colors : ["夜幕黑", "电光蓝", "信号橙"],
          moves: ["用数码印花构建不跨压胶线的等高线纹样", "在袖口与后背设置连续动态线条", "用激光切割织章承载编号系统"],
          processes: ["数码印花", "激光切割", "刺绣"],
        },
        {
          title: "Minimal Tech",
          summary: "减少图形噪音，以同色材质层次和精密细节表现安静科技感。",
          keywords: ["极简科技", "同色层次", "精密细节"],
          palette: intent.colors.length ? intent.colors : ["石墨黑", "雾银", "雪白"],
          moves: ["保留原结构并用同色暗纹区分功能区域", "仅在胸前加入小尺度刺绣标识", "沿既有结构线设置低亮度反光热贴"],
          processes: ["数码印花", "刺绣", "反光热贴"],
        },
      ]
    : [
        {
          title: "结构识别",
          summary: "在模板边界内用局部结构节奏建立第一眼辨识度。",
          keywords: ["结构秩序", "局部识别", intent.emotion],
          palette: intent.colors.length ? intent.colors : ["炭黑", "雾白", "银色"],
          moves: ["保留固定结构并重组可编辑区域的视觉比例", "用局部色块建立主次节奏", "把个人符号放在不影响功能的位置"],
          processes: profile.process.slice(0, 2),
        },
        {
          title: "材质叙事",
          summary: "通过真实材料与表面工艺的对比表达用户希望呈现的情绪。",
          keywords: ["材质层次", "触感对比", intent.style],
          palette: intent.colors.length ? intent.colors : ["岩灰", "暖银", "深黑"],
          moves: ["只在模板允许区域建立材质对比", "用可量产表面工艺控制光泽", "让细节服务于真实使用场景"],
          processes: profile.process.slice(0, 3),
        },
        {
          title: "个人系统",
          summary: "把名字、故事或符号发展为贯穿产品的克制识别系统。",
          keywords: ["专属符号", "完整系统", "细节记忆"],
          palette: intent.colors.length ? intent.colors : ["深墨黑", "冰蓝", "亮银"],
          moves: ["将个人符号模块化而非直接贴图", "沿可编辑区域重复视觉节奏", "在关键细节设置近看可见的私人信息"],
          processes: profile.process.slice(0, 2),
        },
      ];

  return seeds.map((seed, index) => {
    const materialSuggestions = unique([
      ...template.manufacturingRules.requiredMaterials,
      ...profile.materials,
    ]).slice(0, 3);
    const feasibility = validateStrategyFallback(
      seed.moves,
      seed.processes,
      template,
      profile,
      materialSuggestions,
    );
    return {
      id: `direction-${index + 1}`,
      title: seed.title,
      summary: seed.summary,
      keywords: seed.keywords,
      palette: seed.palette,
      designMoves: seed.moves,
      materialSuggestions,
      processSuggestions: seed.processes,
      feasibility,
      generationPrompt: [
        `以“${seed.title}”为方向，为${template.title}生成真实商品效果图。`,
        `用户意图：${intent.summary}。`,
        `设计动作：${seed.moves.join("；")}。`,
        `材料：${materialSuggestions.join("、")}；工艺：${seed.processes.join("、")}。`,
        `必须保留：${template.fixedAttributes.map(item => item.label).join("、")}。`,
        `禁止：${template.manufacturingRules.forbiddenChanges.join("、")}。`,
        "呈现可制造的真实材料、完整产品和高级商品摄影，不添加水印与无关文字。",
      ].join(" "),
    };
  });
}

export function updatePipelineStage(
  stages: DesignPipelineStage[],
  activeId: DesignPipelineStageId,
  detail?: string,
): DesignPipelineStage[] {
  const activeIndex = stages.findIndex(stage => stage.id === activeId);
  return stages.map((stage, index) => ({
    ...stage,
    status: index < activeIndex ? "completed" : index === activeIndex ? "active" : "pending",
    detail: index < activeIndex
      ? DESIGN_PIPELINE_COMPLETED_DETAILS[stage.id]
      : stage.id === activeId && detail
        ? detail
        : stage.detail,
  }));
}
