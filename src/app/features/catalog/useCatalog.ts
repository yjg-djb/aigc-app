import { useCallback, useEffect, useState } from "react";
import { apiProductToItem, initialCatalog } from "../marketplace/model";
import { listProducts } from "./api";
import type { ProductItem } from "./viewModel";

type CatalogOptions = {
  catalogStorageKey: string;
  enabled: boolean;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
};

export function useCatalog({
  catalogStorageKey,
  enabled,
  onNotice,
  presentationDemo,
}: CatalogOptions) {
  const [products, setProducts] = useState<ProductItem[]>(() => initialCatalog(presentationDemo, catalogStorageKey));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const remoteProducts = (await listProducts()).map(apiProductToItem);
      setProducts(remoteProducts);
      if (!presentationDemo) window.localStorage.setItem(catalogStorageKey, JSON.stringify(remoteProducts));
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "商品目录加载失败";
      setError(message);
      if (!presentationDemo) onNotice("商品目录加载失败，未使用演示商品替代");
    } finally {
      setLoading(false);
    }
  }, [catalogStorageKey, onNotice, presentationDemo]);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  return { products, loading, error, load };
}
