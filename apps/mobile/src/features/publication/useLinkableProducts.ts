import { useEffect, useMemo, useState } from "react";

import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { isMobileApiError } from "../../platform/network/apiError.ts";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createLinkableProducts, productIdFromText, type LinkableProduct, type LinkableSource } from "../../shared/content/linkableProducts.ts";

export type LinkableTab = LinkableSource | "search";
export type LinkableView =
  | { readonly status: "idle" | "loading" }
  | { readonly status: "ready"; readonly items: readonly LinkableProduct[] }
  | { readonly status: "error"; readonly code: string };

const origin = () => mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : null;

/** Reads the picker's current tab: the caller's purchases or saved products, or a market search (a pasted share link resolves to that product). */
export function useLinkableProducts(visible: boolean, tab: LinkableTab, query: string) {
  const { active, client, isActive } = useScreenRequestGate(visible);
  const linkable = useMemo(() => createLinkableProducts(client, origin()), [client]);
  const catalog = useMemo(() => createPublicCatalogRepository(client, { publicAssetOrigin: origin() ?? undefined }), [client]);
  const [view, setView] = useState<LinkableView>({ status: "idle" });
  const [attempt, setAttempt] = useState(0);
  const term = tab === "search" ? query.trim() : "";
  useEffect(() => {
    if (!active || !visible || (tab === "search" && !term)) { setView({ status: "idle" }); return; }
    let live = true;
    setView({ status: "loading" });
    const pastedId = tab === "search" ? productIdFromText(term) : null;
    const read = (): Promise<readonly LinkableProduct[]> => tab !== "search" ? linkable.list(tab)
      : pastedId ? catalog.getProductDetail(pastedId).then(({ value: { product } }) => [{ id: product.id, name: product.name, coverUrl: product.coverUrl, price: product.basePrice, currency: product.currency }])
        : catalog.search({ query: term, type: "product", limit: 20 }).then(({ value }) => value.items.filter(item => item.type === "product" && item.product)
          .map(item => ({ id: item.target.resourceId, name: item.title, coverUrl: item.imageUrl, price: item.product!.basePrice, currency: item.product!.currency })));
    // A search starts once typing pauses; the other tabs read at once.
    const timer = setTimeout(() => {
      void read().then(items => { if (live && isActive()) setView({ status: "ready", items }); },
        error => { if (live && isActive()) setView(pastedId && isMobileApiError(error) && error.status === 404 ? { status: "ready", items: [] } : { status: "error", code: isMobileApiError(error) ? error.code : "LINKABLE_PRODUCTS_READ_FAILED" }); });
    }, tab === "search" ? 400 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [active, visible, tab, term, attempt, linkable, catalog, isActive]);
  return { view, retry: () => setAttempt(value => value + 1) };
}

/** Names, prices and covers for the products an existing post already links; ones no longer on sale drop out. */
export function useLinkedProductDetails(ids: readonly string[]) {
  const { active, client, isActive } = useScreenRequestGate(ids.length > 0);
  const catalog = useMemo(() => createPublicCatalogRepository(client, { publicAssetOrigin: origin() ?? undefined }), [client]);
  const [items, setItems] = useState<readonly LinkableProduct[] | null>(ids.length ? null : []);
  const key = ids.join(",");
  useEffect(() => {
    if (!key) { setItems([]); return; }
    if (!active) return;
    let live = true;
    void Promise.all(key.split(",").map(id => catalog.getProductDetail(id).then(({ value: { product } }): LinkableProduct =>
      ({ id: product.id, name: product.name, coverUrl: product.coverUrl, price: product.basePrice, currency: product.currency }), () => null)))
      .then(found => { if (live && isActive()) setItems(found.filter((item): item is LinkableProduct => item !== null)); });
    return () => { live = false; };
  }, [active, key, catalog, isActive]);
  return items;
}
