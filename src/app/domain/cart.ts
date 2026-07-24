export type CartLineState = {
  key: string;
  productId: number;
  variantId?: string;
  quantity: number;
  remoteCartId?: string;
};

export function cartLineKey(productId: number, variantId?: string | null) {
  return `${productId}:${variantId || "base"}`;
}
