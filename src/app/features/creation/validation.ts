import { PRODUCT_ASSETS } from "../../data/productAssets";
import type { CreatedProductPayload } from "./types";

function hasReadableCreationText(value: unknown): boolean {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > 0 && !/^[?\uFFFD\s]+$/.test(text) && !text.includes("????");
}

function hasUsableImageSource(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const source = value.trim();
  return source.startsWith("/") || source.startsWith("https://") || source.startsWith("http://") || source.startsWith("data:image/");
}

export function isValidCreationPayload(value: unknown): value is CreatedProductPayload {
  const item = (value as CreatedProductPayload | null)?.item;
  return Boolean(
    item
    && item.id !== undefined
    && hasReadableCreationText(item.title)
    && hasReadableCreationText(item.type)
    && hasUsableImageSource(item.img),
  );
}

export function fallbackImageForType(type: unknown): string {
  const label = typeof type === "string" ? type : "";
  if (label.includes("帽")) return "/product-assets/fashion-collection/hat-fold-beanie.webp";
  if (label.includes("鞋")) return "/product-assets/fashion-collection/shoes-luminous-sneaker.webp";
  if (label.includes("睡衣")) return "/product-assets/fashion-collection/pajamas-moon-grey.webp";
  if (label.includes("裙")) return "/product-assets/fashion-collection/skirt-star-sand.webp";
  if (label.includes("裤")) return "/product-assets/fashion-collection/trousers-terracotta.webp";
  if (label.includes("T恤")) return "/product-assets/fashion-collection/tee-arc-white.webp";
  if (label.includes("长袖")) return "/product-assets/fashion-collection/longsleeve-lilac.webp";
  if (label.includes("滑雪服") || label.includes("滑雪")) return PRODUCT_ASSETS.ski[0];
  if (label.includes("服装")) return PRODUCT_ASSETS.apparel[0];
  if (label.includes("箱包") || label.includes("包")) return PRODUCT_ASSETS.bags[0];
  if (label.includes("汽车") || label.includes("车")) return PRODUCT_ASSETS.carAccessories[0];
  if (label.includes("电子") || label.includes("手机") || label.includes("耳机")) return PRODUCT_ASSETS.electronics[0];
  return PRODUCT_ASSETS.fashionAccessories[0];
}
