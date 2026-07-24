export type AiMode = "live" | "demo";

export type GeneratedAsset = {
  generationId: string;
  imageUrl: string;
  mode: AiMode;
  status: "completed";
};

export type ProductStatus = "draft" | "pending_review" | "active" | "rejected" | "archived";
export type ProductReviewStatus = Extract<ProductStatus, "pending_review" | "active" | "rejected">;

export type MarketApiProduct = {
  id: string;
  store_id?: string | null;
  sku?: string | null;
  name: string;
  category: string;
  resource_type: "product" | "template" | "element";
  description?: string | null;
  cover_url?: string | null;
  gallery?: string[];
  base_price: number;
  currency?: string;
  customizable?: boolean;
  customization_schema?: Record<string, unknown>;
  status?: ProductStatus;
  metadata?: {
    material?: string;
    size?: string;
    source?: string;
    source_type?: "brand" | "creator" | "merchant";
    label?: string;
    custom_count?: number;
    rating?: number;
    reviews?: number;
    custom_score?: number;
    [key: string]: unknown;
  };
  created_at?: string;
  updated_at?: string;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  review_reason?: string | null;
  product_variants?: ProductVariant[];
  stores?: {
    id?: string;
    name?: string;
    store_type?: "brand" | "creator" | "merchant";
    status?: string;
    owner_id?: string | null;
  } | null;
};

export type ProductVariant = {
  id: string;
  product_id: string;
  name: string;
  sku?: string | null;
  attributes: Record<string, string>;
  price: number;
  stock: number;
  created_at?: string;
};

export type ProductVariantInput = Omit<ProductVariant, "id" | "product_id" | "created_at">;

export type MerchantStore = {
  id: string;
  name: string;
  slug: string;
  store_type: "brand" | "creator" | "merchant";
  logo_url?: string | null;
  description?: string | null;
  status: "active";
};

export type StoreApplicationStatus = "draft" | "pending" | "active" | "rejected" | "disabled";
export type StoreApplication = Omit<MerchantStore, "status"> & {
  owner_id?: string | null;
  status: StoreApplicationStatus;
  application?: {
    entity_type?: "individual" | "company";
    entity_name?: string;
    contact_name?: string;
    contact_phone?: string;
    product_categories?: string[];
    agreement_version?: string;
  };
  rejection_reason?: string | null;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type StoreApplicationInput = {
  name: string;
  store_type: "brand" | "creator" | "merchant";
  logo_url?: string;
  description: string;
  entity_type: "individual" | "company";
  entity_name: string;
  contact_name: string;
  contact_phone: string;
  product_categories: string[];
  accept_agreement: boolean;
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
  generationPrompt: string;
};

export type AiGuideResponse = {
  mode: AiMode;
  status: "needs_clarification" | "ready_to_generate";
  reply: string;
  nextQuestion: string;
  missingFields: string[];
  brief: AiDesignBrief;
  concepts: AiDesignConcept[];
  generationPrompt: string;
  responseId?: string;
};

export type GenerateProductInput = {
  templateId: string;
  title: string;
  productType: string;
  source: string;
  sourceImageUrl: string;
  referenceImage?: string;
  prompt: string;
  attributes: Record<string, string | undefined>;
};

type GuideProductInput = GenerateProductInput & { history: AiGuideMessage[] };

type GenerateSceneInput = {
  title: string;
  productType: string;
  sourceImageUrl: string;
  productImageUrls?: string[];
  referenceImage?: string;
  prompt?: string;
};

export type ApiFavorite = { product_id: string; created_at?: string };
export type ApiCartItem = {
  id: string;
  product_id: string;
  variant_id?: string | null;
  quantity: number;
  customization?: Record<string, unknown>;
  products?: MarketApiProduct;
  created_at?: string;
  updated_at?: string;
};
export type ApiAddress = {
  id: string;
  recipient: string;
  phone: string;
  province?: string;
  city?: string;
  district?: string;
  detail: string;
  is_default?: boolean;
};
export type ApiOrderItem = {
  id: string;
  product_id?: string | null;
  variant_id?: string | null;
  store_id?: string | null;
  fulfillment_id?: string | null;
  product_name: string;
  product_image?: string | null;
  sku?: string | null;
  unit_price: number;
  quantity: number;
  customization?: Record<string, unknown>;
  line_total: number;
  inventory_restored_at?: string | null;
};
export type OrderFulfillmentStatus = "pending_payment" | "paid" | "processing" | "shipped" | "completed" | "cancelled" | "refunded";
export type ApiOrderFulfillment = {
  id: string;
  order_id: string;
  store_id: string;
  store_name: string;
  status: OrderFulfillmentStatus;
  subtotal: number;
  tracking_carrier?: string | null;
  tracking_no?: string | null;
  merchant_note?: string | null;
  processing_at?: string | null;
  shipped_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  refunded_at?: string | null;
  status_updated_by?: string | null;
  created_at: string;
  updated_at?: string;
  order_items?: ApiOrderItem[];
  orders?: {
    id: string;
    order_no: string;
    user_id: string;
    note?: string;
    currency?: string;
    payment_status: "unpaid" | "paid" | "refunding" | "refunded" | "failed";
    created_at: string;
    addresses?: {
      recipient: string;
      phone: string;
      province?: string;
      city?: string;
      district?: string;
      detail: string;
    } | null;
  } | null;
};
export type ApiOrder = {
  id: string;
  order_no: string;
  user_id?: string;
  address_id?: string | null;
  status: "pending_payment" | "paid" | "processing" | "shipped" | "completed" | "cancelled" | "refunded";
  payment_status: "unpaid" | "paid" | "refunding" | "refunded" | "failed";
  subtotal: number;
  shipping_fee: number;
  discount: number;
  total: number;
  currency: string;
  note?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at?: string;
  paid_at?: string | null;
  processing_at?: string | null;
  shipped_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  refunded_at?: string | null;
  tracking_carrier?: string | null;
  tracking_no?: string | null;
  admin_note?: string | null;
  status_updated_by?: string | null;
  addresses?: {
    recipient: string;
    phone: string;
    province?: string;
    city?: string;
    district?: string;
    detail: string;
  } | null;
  order_items: ApiOrderItem[];
  order_fulfillments?: ApiOrderFulfillment[];
};
export type AdminOrderStatus = ApiOrder["status"] | "all";
export type AdminOrderAction = "confirm_payment" | "start_processing" | "ship" | "complete" | "cancel" | "refund";
export type MerchantOrderStatus = Exclude<OrderFulfillmentStatus, "pending_payment"> | "all";
export type MerchantOrderAction = "start_processing" | "ship" | "complete";
export type ApiNotification = {
  id: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
};

let accessTokenProvider: (() => string | null | Promise<string | null>) | null = null;

const configuredApiBaseUrl = String(import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
const presentationDemoRequest = typeof window !== "undefined"
  && new URLSearchParams(window.location.search).get("demo") === "1";
const localStaticPreviewApiBaseUrl = typeof window !== "undefined"
  && ["localhost", "127.0.0.1"].includes(window.location.hostname)
  && window.location.port === "5173"
  ? "http://127.0.0.1:8787"
  : "";
const apiBaseUrl = configuredApiBaseUrl || localStaticPreviewApiBaseUrl;

export function setApiAccessTokenProvider(provider: (() => string | null | Promise<string | null>) | null) {
  accessTokenProvider = provider;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const accessToken = await accessTokenProvider?.();
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(presentationDemoRequest ? { "X-Zdy-Presentation-Demo": "1" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || "服务暂时不可用，请稍后重试");
  }
  return payload as T;
}

export async function generateProductDesign(input: GenerateProductInput): Promise<GeneratedAsset> {
  try {
    return await apiRequest<GeneratedAsset>("/api/ai/orchestrate", {
      method: "POST",
      body: JSON.stringify({ task: "product-generation", input }),
    });
  } catch (error) {
    // Keep the demo usable while production credentials are being configured.
    if (input.sourceImageUrl) {
      return {
        generationId: `demo-${Date.now()}`,
        imageUrl: input.referenceImage || input.sourceImageUrl,
        mode: "demo",
        status: "completed",
      };
    }
    throw error;
  }
}

export async function guideProductDesign(input: GuideProductInput): Promise<AiGuideResponse> {
  try {
    return await apiRequest<AiGuideResponse>("/api/ai/orchestrate", {
      method: "POST",
      body: JSON.stringify({ task: "guide", input }),
    });
  } catch {
    const userIdeas = [
      ...input.history.filter(item => item.role === "user").map(item => item.content),
      input.prompt,
    ].map(item => item.trim()).filter(Boolean);
    const combinedPrompt = userIdeas.join(" ");
    const colors = ["黑白", "白蓝", "冰蓝", "银色", "金色", "玫瑰金", "红色", "绿色", "大地色", "低饱和", "高对比"]
      .filter(color => combinedPrompt.includes(color));
    const personalizations = ["名字", "缩写", "日期", "编号", "照片", "宠物", "故事", "纪念符号"]
      .filter(detail => combinedPrompt.includes(detail.replace("符号", "")));
    const useCase = /送|礼物/.test(combinedPrompt)
      ? "送给重要的人"
      : /纪念|故事|经历/.test(combinedPrompt)
        ? "纪念一段重要经历"
        : /滑雪|运动|户外/.test(combinedPrompt)
          ? "运动与户外使用"
          : /日常|通勤|每天/.test(combinedPrompt)
            ? "日常使用"
            : "";
    const styleMatches = ["极简", "复古", "机能", "温柔", "克制", "大胆", "有力量", "轻松", "有趣", "高级", "街头"]
      .filter(style => combinedPrompt.includes(style));
    const style = styleMatches.join("、");
    const designElements = /服装|滑雪服|滑雪裤/.test(input.productType)
      ? ["用廓形与比例表达人物气质", "以结构分割建立专属配色节奏", "把个人符号藏入袖口、领口或局部工艺"]
      : /戒指|项链|手链|耳饰|珠宝/.test(input.productType)
        ? ["用主石或核心轮廓承载故事象征", "通过金属表面与层次控制佩戴气质", "把专属信息转化为克制的结构细节"]
        : ["用整体图形语言建立远距离辨识度", "让个性化视觉顺应产品结构与功能区", "以材质对比和局部细节形成设计记忆点"];
    const conceptSeeds = /服装|滑雪服|滑雪裤/.test(input.productType)
      ? [
          { title:"结构签名", summary:"用不对称廓形与结构分割表达克制的力量感。", keywords:["立体剪裁","不对称分割","克制力量"], palette:colors.length ? colors : ["雪白","炭黑"], moves:["建立不对称斜向分割", "用压胶线强化身体动势", "以微收侧缝改善穿着比例"] },
          { title:"故事暗纹", summary:"把重要经历变成近看才发现的面料纹理与工艺细节。", keywords:["叙事纹样","同色层次","低调纪念"], palette:colors.length ? colors : ["雾白","岩灰","深墨黑"], moves:["将故事转译为抽象暗纹", "用同色异材质建立层次", "把纪念符号藏入内衬或袖口"] },
          { title:"功能图腾", summary:"让功能结构、识别色与个人符号组成完整的运动视觉系统。", keywords:["机能模块","动态识别","个人图腾"], palette:colors.length ? colors : ["炭黑","冰蓝","反光银"], moves:["围绕功能区组织模块化色块", "用反光细节建立动态识别", "把专属符号发展为连续视觉系统"] },
        ]
      : /戒指|项链|手链|耳饰|珠宝/.test(input.productType)
        ? [
            { title:"隐喻轮廓", summary:"把故事提炼成一眼可识别、但不直白的核心造型。", keywords:["抽象象征","雕塑轮廓","克制留白"], palette:colors.length ? colors : ["月光银","暖金"], moves:["以核心轮廓承载故事隐喻", "用负空间形成视觉记忆", "控制佩戴比例保持日常舒适"] },
            { title:"材质叙事", summary:"通过金属、宝石或表面肌理的关系表达情绪变化。", keywords:["材质对话","细腻层次","情绪光泽"], palette:colors.length ? colors : ["雾银","香槟金","夜蓝"], moves:["用两种表面工艺形成明暗对话", "以局部宝石色承载情绪重点", "让触感细节参与故事表达"] },
            { title:"私密印记", summary:"把名字、日期或共同记忆藏进结构，成为只有佩戴者知道的细节。", keywords:["隐藏信息","结构刻印","私人纪念"], palette:colors.length ? colors : ["黑银","玫瑰金"], moves:["将文字转译为结构节奏", "把日期藏入内圈或背面", "以可触摸细节强化私人连接"] },
          ]
        : [
            { title:"结构识别", summary:"用整体造型和结构比例建立第一眼辨识度。", keywords:["独特轮廓","结构秩序","精密感"], palette:colors.length ? colors : ["雾白","炭黑"], moves:["重组主次结构比例", "用连续线条统一外观", "在操作区域保留清晰层级"] },
            { title:"材质对比", summary:"通过软硬、哑光与光泽的材料关系形成高级个性。", keywords:["CMF设计","触感层次","高级克制"], palette:colors.length ? colors : ["岩灰","银色","深黑"], moves:["建立主辅材质对比", "用表面工艺划分功能层级", "控制高光区域形成视觉焦点"] },
            { title:"个人系统", summary:"把专属符号发展成贯穿产品的完整识别系统。", keywords:["专属符号","视觉系统","细节记忆"], palette:colors.length ? colors : ["深墨黑","冰蓝","亮银"], moves:["将个人符号模块化", "沿产品结构重复视觉节奏", "在关键交互点设置记忆细节"] },
          ];
    const concepts: AiDesignConcept[] = conceptSeeds.map((concept, index) => ({
      id:`direction-${index + 1}`,
      title:concept.title,
      summary:concept.summary,
      keywords:concept.keywords,
      palette:concept.palette,
      designMoves:concept.moves,
      generationPrompt:`以“${concept.title}”为设计方向，将用户关于“${combinedPrompt}”的想法转化为${input.title}。${concept.moves.join("；")}。保留真实功能与产品结构，形成完整、鲜明、可生产的专业设计语言，避免简单换色和贴图。`,
    }));
    const hasFeeling = Boolean(style || colors.length);
    const hasMeaning = Boolean(useCase || personalizations.length || combinedPrompt.length >= 28);
    const detailReady = userIdeas.length >= 2 || (hasFeeling && hasMeaning);
    const missingField = !useCase ? "use_case" : !hasFeeling ? "style" : "personalization";
    const lastIdea = userIdeas[userIdeas.length - 1] || "你的想法";
    const ideaSummary = lastIdea.length > 42 ? `${lastIdea.slice(0, 42)}…` : lastIdea;
    const nextQuestion = missingField === "use_case"
      ? "这件产品主要为谁而做，或者你希望在什么时刻使用它？"
      : missingField === "style"
        ? "如果把它当成一种气质，你希望它更温柔克制、轻松有趣，还是大胆有力量？"
        : "有没有一个名字、日期或只有你明白的符号，值得藏进设计里？";
    return {
      mode: "demo",
      status: detailReady ? "ready_to_generate" : "needs_clarification",
      reply: detailReady
        ? `我理解了：你想把“${ideaSummary}”变成一件真正属于你的「${input.title}」。我会保留它的实用结构，把故事和气质放进看得见的细节里。`
        : `我听见你最在意的是“${ideaSummary}”。先不急着谈专业参数，我们把它为什么重要说清楚，设计才会更像你。`,
      nextQuestion: detailReady ? "" : nextQuestion,
      missingFields: detailReady ? [] : [missingField],
      brief: {
        theme: ideaSummary,
        style: style || (detailReady ? "克制、耐看、有个人辨识度" : ""),
        colors,
        personalization: personalizations,
        useCase,
        constraints: ["保留产品基础功能", "个性化细节需要可生产"],
        designElements,
      },
      concepts: detailReady ? concepts : [],
      generationPrompt: detailReady
        ? `将用户关于“${combinedPrompt}”的想法转化为${input.title}的个性化产品设计。保留产品品类、基础结构与真实使用功能；把情感含义转译为配色、材质、纹样和可生产细节；视觉克制、材质真实、主体完整、精品定制质感。`
        : "",
    };
  }
}

export async function generateDisplayScene(input: GenerateSceneInput): Promise<GeneratedAsset> {
  return apiRequest<GeneratedAsset>("/api/ai/orchestrate", {
    method: "POST",
    body: JSON.stringify({ task: "display-generation", input }),
  });
}

export async function saveCreation(payload: unknown): Promise<void> {
  await apiRequest("/api/creations", { method: "POST", body: JSON.stringify({ payload }) });
}

export async function listCreations<T>(): Promise<T[]> {
  const response = await apiRequest<{ items: Array<{ payload: T }> }>("/api/creations");
  return response.items.map(item => item.payload).filter(Boolean);
}

export async function listProducts(): Promise<MarketApiProduct[]> {
  const response = await apiRequest<{ items: MarketApiProduct[] }>("/api/products");
  return response.items;
}

export async function getMerchantStore(): Promise<MerchantStore> {
  return (await apiRequest<{ store: MerchantStore }>("/api/merchant/store")).store;
}

export async function getStoreApplication(): Promise<StoreApplication | null> {
  return (await apiRequest<{ store: StoreApplication | null }>("/api/store-application")).store;
}

export async function submitStoreApplication(input: StoreApplicationInput): Promise<StoreApplication> {
  return apiRequest<StoreApplication>("/api/store-application", { method: "POST", body: JSON.stringify(input) });
}

export async function listStoreApplications(status?: StoreApplicationStatus): Promise<StoreApplication[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return (await apiRequest<{ items: StoreApplication[] }>(`/api/admin/store-applications${query}`)).items;
}

export async function reviewStoreApplication(storeId: string, decision: "approve" | "reject", reason?: string): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason }),
  });
}

export async function listProductReviews(status: ProductReviewStatus = "pending_review"): Promise<MarketApiProduct[]> {
  return (await apiRequest<{ items: MarketApiProduct[] }>(`/api/admin/product-reviews?status=${encodeURIComponent(status)}`)).items;
}

export async function reviewProduct(productId: string, decision: "approve" | "reject", reason?: string): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/admin/product-reviews/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason }),
  });
}

export async function listMerchantProducts(): Promise<MarketApiProduct[]> {
  return (await apiRequest<{ items: MarketApiProduct[] }>("/api/merchant/products")).items;
}

export async function listMerchantOrders(status: MerchantOrderStatus = "all"): Promise<ApiOrderFulfillment[]> {
  return (await apiRequest<{ items: ApiOrderFulfillment[] }>(`/api/merchant/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function updateMerchantOrder(fulfillmentId: string, input: {
  action: MerchantOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrderFulfillment> {
  return apiRequest<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function updateMerchantProduct(productId: string, patch: Partial<Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">>): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>(`/api/merchant/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function listMerchantProductVariants(productId: string): Promise<ProductVariant[]> {
  return (await apiRequest<{ items: ProductVariant[] }>(`/api/merchant/products/${encodeURIComponent(productId)}/variants`)).items;
}

export async function createMerchantProductVariant(productId: string, input: ProductVariantInput): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(`/api/merchant/products/${encodeURIComponent(productId)}/variants`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateMerchantProductVariant(productId: string, variantId: string, input: ProductVariantInput): Promise<ProductVariant> {
  return apiRequest<ProductVariant>(`/api/merchant/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function deleteMerchantProductVariant(productId: string, variantId: string): Promise<void> {
  await apiRequest(`/api/merchant/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, { method: "DELETE" });
}

export async function createProduct(product: Omit<MarketApiProduct, "id" | "created_at">): Promise<MarketApiProduct> {
  return apiRequest<MarketApiProduct>("/api/products", {
    method: "POST",
    body: JSON.stringify(product),
  });
}

export async function importProducts(products: Array<Omit<MarketApiProduct, "id" | "created_at">>): Promise<MarketApiProduct[]> {
  const response = await apiRequest<{ items: MarketApiProduct[]; count: number }>("/api/products/import", {
    method: "POST",
    body: JSON.stringify({ items: products }),
  });
  return response.items;
}

export async function uploadProductImage(file: File): Promise<{ path: string; url: string }> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("仅支持 JPG、PNG 或 WebP 图片");
  }
  if (!file.size || file.size > 6 * 1024 * 1024) {
    throw new Error("商品图片不能超过 6 MB");
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("无法读取图片文件"));
    reader.readAsDataURL(file);
  });
  const dataBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return apiRequest<{ path: string; url: string }>("/api/products/assets", {
    method: "POST",
    body: JSON.stringify({ fileName:file.name, contentType:file.type, dataBase64 }),
  });
}

export async function listFavorites(): Promise<ApiFavorite[]> {
  return (await apiRequest<{ items: ApiFavorite[] }>("/api/favorites")).items;
}

export async function addFavorite(productId: string): Promise<ApiFavorite> {
  return apiRequest<ApiFavorite>("/api/favorites", { method: "POST", body: JSON.stringify({ productId }) });
}

export async function removeFavorite(productId: string): Promise<void> {
  await apiRequest(`/api/favorites/${encodeURIComponent(productId)}`, { method: "DELETE" });
}

export async function listCart(): Promise<ApiCartItem[]> {
  return (await apiRequest<{ items: ApiCartItem[] }>("/api/cart")).items;
}

export async function addCartItem(input: { productId: string; variantId?: string; quantity?: number; customization?: Record<string, unknown> }): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>("/api/cart", { method: "POST", body: JSON.stringify(input) });
}

export async function updateCartItem(itemId: string, input: { quantity: number; customization?: Record<string, unknown> }): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>(`/api/cart/${encodeURIComponent(itemId)}`, { method: "PATCH", body: JSON.stringify(input) });
}

export async function removeCartItem(itemId: string): Promise<void> {
  await apiRequest(`/api/cart/${encodeURIComponent(itemId)}`, { method: "DELETE" });
}

export async function removeCartProduct(productId: string): Promise<void> {
  await apiRequest(`/api/cart/product/${encodeURIComponent(productId)}`, { method: "DELETE" });
}

export async function listAddresses(): Promise<ApiAddress[]> {
  return (await apiRequest<{ items: ApiAddress[] }>("/api/addresses")).items;
}

export async function createAddress(input: Omit<ApiAddress, "id">): Promise<ApiAddress> {
  return apiRequest<ApiAddress>("/api/addresses", { method: "POST", body: JSON.stringify({ ...input, isDefault: input.is_default }) });
}

export async function listOrders(): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>("/api/orders")).items;
}

export async function createOrder(input: { items: Array<{ product_id: string; variant_id?: string; quantity: number; customization?: Record<string, unknown> }>; addressId?: string; note?: string }): Promise<ApiOrder> {
  return apiRequest<ApiOrder>("/api/orders", { method: "POST", body: JSON.stringify(input) });
}

export async function listAdminOrders(status: AdminOrderStatus = "all"): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>(`/api/admin/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function updateAdminOrder(orderId: string, input: {
  action: AdminOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrder> {
  return apiRequest<ApiOrder>(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function listNotifications(): Promise<ApiNotification[]> {
  return (await apiRequest<{ items: ApiNotification[] }>("/api/notifications")).items;
}

export async function markNotificationsRead(ids?: string[]): Promise<void> {
  await apiRequest("/api/notifications/read", { method: "PATCH", body: JSON.stringify({ ids }) });
}
