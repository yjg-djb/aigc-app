/** Loading plan B, "首屏直出" (user-approved 2026-11-09): a product opened from any list shows its name and main
 * picture at once, as Taobao and JD do, while the detail is read and verified.
 *
 * Only public presentation is kept (name and cover URL, as every public list returns them); never a price, stock,
 * variant, order or account datum, which the detail page shows only after the server has confirmed them. In memory
 * only, bounded, never persisted. */
export type ProductPreview = { readonly name: string; readonly coverUrl: string | null };

const LIMIT = 300;
const previews = new Map<string, ProductPreview>();

export function rememberProductPreview(product: { readonly id: string; readonly name: string; readonly coverUrl: string | null }) {
  if (!product.id || !product.name) return;
  previews.delete(product.id);  // Most recent last, so the oldest is evicted first.
  previews.set(product.id, { name: product.name, coverUrl: product.coverUrl });
  while (previews.size > LIMIT) previews.delete(previews.keys().next().value!);
}

export function productPreview(id: string): ProductPreview | null {
  return previews.get(id) ?? null;
}

/** Tests only. */
export function clearProductPreviews() { previews.clear(); }
