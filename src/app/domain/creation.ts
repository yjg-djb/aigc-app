import type { ProductItem } from "./catalog";
import type { ManufacturingValidation } from "./productDesign";

export type CreatedProductPayload = {
  item: ProductItem;
  projectId?: string;
  generationId?: string;
  aiMode?: "live" | "demo";
  designSessionId?: string;
  strategyId?: string;
  manufacturingValidation?: ManufacturingValidation;
  attrs: {
    style?: string;
    material?: string;
    color?: string;
    accent?: string;
    size?: string;
    position?: string;
    engraving?: string;
    view?: string;
    prompt?: string;
    reference?: string;
  };
};

function hasReadableText(value: unknown): boolean {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > 0 && !/^[?\uFFFD\s]+$/.test(text) && !text.includes("????");
}

function hasUsableImageSource(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const source = value.trim();
  return source.startsWith("/")
    || source.startsWith("https://")
    || source.startsWith("http://")
    || source.startsWith("data:image/");
}

export function isValidCreationPayload(value: unknown): value is CreatedProductPayload {
  const item = (value as CreatedProductPayload | null)?.item;
  return Boolean(
    item
    && item.id !== undefined
    && hasReadableText(item.title)
    && hasReadableText(item.type)
    && hasUsableImageSource(item.img),
  );
}

export function requireValidCreationPayload(value: unknown): CreatedProductPayload {
  if (!isValidCreationPayload(value)) {
    throw new Error("服务器返回的作品数据不完整，请重试");
  }
  return value;
}
