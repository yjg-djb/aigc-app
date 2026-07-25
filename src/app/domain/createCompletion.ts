import type { ProductItem } from "./catalog";
import type { CreatedProductPayload } from "./creation";
import type { ManufacturingValidation } from "./productDesign";

type CompletionTemplate = {
  id: string;
  kind: "jewelry" | "clothing" | "gear";
  title: string;
  productType: string;
  source: string;
  img: string;
  productId?: string;
};

type CompletionConcept = {
  id: string;
  summary: string;
  generationPrompt: string;
};

type CompletionDesign = {
  imageUrl: string;
  generationId: string;
  mode: "live" | "demo";
};

type BuildCompletionInput = {
  selectedTemplate: CompletionTemplate | null;
  incomingProduct?: ProductItem | null;
  products: ProductItem[];
  generatedDesign: CompletionDesign | null;
  designSessionId: string;
  manufacturingValidation: ManufacturingValidation | null;
  selectedConcept?: CompletionConcept;
  guideReply?: string;
  guideGenerationPrompt?: string;
  prompt: string;
  referenceName?: string;
  attributes: {
    material?: string;
    color?: string;
    accent?: string;
    size?: string;
    position?: string;
    engraving?: string;
    view?: string;
  };
};

export type BuildCompletionResult =
  | {
      ok: true;
      payload: CreatedProductPayload;
    }
  | {
      ok: false;
      reason:
        | "template_missing"
        | "session_missing"
        | "design_missing"
        | "manufacturing_blocked";
      message: string;
    };

function fallbackPriceFor(kind: CompletionTemplate["kind"]): string {
  if (kind === "gear") return "¥1,680";
  if (kind === "clothing") return "¥899";
  return "¥680";
}

function stableTemplateProductId(templateId: string): number {
  let hash = 0;
  for (const character of templateId) {
    hash = ((hash * 31) + character.charCodeAt(0)) >>> 0;
  }
  return -(100_000 + (hash % 899_999));
}

function matchedCatalogProduct(
  template: CompletionTemplate,
  incomingProduct: ProductItem | null | undefined,
  products: ProductItem[],
): ProductItem | null {
  if (
    incomingProduct
    && template.id === `incoming-${incomingProduct.id}`
  ) {
    return incomingProduct;
  }
  return products.find(product => (
    template.productId && product.remoteId === template.productId
  ))
    ?? products.find(product => product.title === template.title)
    ?? products.find(product => (
      product.type === template.productType
      && product.creator === template.source
    ))
    ?? null;
}

function baseProductFor(
  template: CompletionTemplate,
  matchedProduct: ProductItem | null,
  attributes: BuildCompletionInput["attributes"],
): ProductItem {
  if (matchedProduct) return matchedProduct;
  return {
    id: stableTemplateProductId(template.id),
    title: template.title,
    type: template.productType,
    creator: template.source,
    lvl: "AI",
    canProduce: true,
    custom: 100,
    price: fallbackPriceFor(template.kind),
    remixes: 0,
    rating: 0,
    reviews: 0,
    material: attributes.material || "待确认",
    size: attributes.size || "待确认",
    tag: "AI定制",
    story: "基于产品模板与制造能力完成的 AI 定制作品。",
    img: template.img,
  };
}

export function buildCompletedCreationPayload(
  input: BuildCompletionInput,
): BuildCompletionResult {
  const template = input.selectedTemplate;
  if (!template) {
    return {
      ok: false,
      reason: "template_missing",
      message: "请先选择一个产品模板",
    };
  }
  if (!input.designSessionId) {
    return {
      ok: false,
      reason: "session_missing",
      message: "设计会话已失效，请重新生成并应用方案",
    };
  }
  if (!input.generatedDesign) {
    return {
      ok: false,
      reason: "design_missing",
      message: "请先选择一个可制造方案并应用到产品",
    };
  }
  if (!input.manufacturingValidation?.producible) {
    return {
      ok: false,
      reason: "manufacturing_blocked",
      message: "当前设计尚未通过制造复核，暂不能进入展示和生产流程",
    };
  }

  const matchedProduct = matchedCatalogProduct(
    template,
    input.incomingProduct,
    input.products,
  );
  const baseProduct = baseProductFor(
    template,
    matchedProduct,
    input.attributes,
  );
  const item: ProductItem = {
    ...baseProduct,
    title: template.title,
    type: template.productType,
    creator: template.source,
    img: input.generatedDesign.imageUrl,
    material: input.attributes.material || baseProduct.material,
    size: input.attributes.size || baseProduct.size,
    price: baseProduct.price || fallbackPriceFor(template.kind),
    canProduce: true,
    tag: "AI定制",
    story: input.selectedConcept?.summary
      || input.guideReply
      || input.prompt
      || baseProduct.story,
  };

  return {
    ok: true,
    payload: {
      item,
      generationId: input.generatedDesign.generationId,
      aiMode: input.generatedDesign.mode,
      designSessionId: input.designSessionId,
      strategyId: input.selectedConcept?.id,
      manufacturingValidation: input.manufacturingValidation,
      attrs: {
        ...input.attributes,
        prompt: input.selectedConcept?.generationPrompt
          || input.guideGenerationPrompt
          || input.prompt,
        reference: input.referenceName || undefined,
      },
    },
  };
}
