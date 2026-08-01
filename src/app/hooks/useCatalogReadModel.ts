import { useCallback, useState } from "react";

import { PRODUCTS, type ProductItem } from "../domain/catalog";
import { readInitialCatalog } from "../persistence/appLocalState";
import {
  STORAGE_KEYS,
  writeScopedStored,
  type StorageScope,
} from "../persistence/localStorage";
import { listProducts } from "../services/api";
import { apiProductToItem } from "../services/api/catalogMapper";
import { useCachedQuery } from "./useCachedQuery";

type UseCatalogReadModelOptions = {
  cloudModeEnabled: boolean;
  enabled: boolean;
  presentationDemo: boolean;
  showNotice: (message: string) => void;
  storageScope: StorageScope;
};

export function useCatalogReadModel({
  cloudModeEnabled,
  enabled,
  presentationDemo,
  showNotice,
  storageScope,
}: UseCatalogReadModelOptions) {
  const [initialProducts] = useState<ProductItem[]>(() => (
    readInitialCatalog(
      presentationDemo || !cloudModeEnabled ? PRODUCTS : [],
      {
        scope: storageScope,
        includeDemoSeed: presentationDemo || !cloudModeEnabled,
        allowLegacyFallback: presentationDemo || !cloudModeEnabled,
      },
    )
  ));

  const handleError = useCallback(() => {
    if (cloudModeEnabled && !presentationDemo) {
      showNotice("商品目录加载失败，未使用演示商品替代");
    }
  }, [cloudModeEnabled, presentationDemo, showNotice]);

  const query = useCachedQuery<ProductItem[]>({
    enabled,
    initialData: initialProducts,
    key: `catalog:${storageScope}`,
    onError: handleError,
    queryFn: async () => {
      const products = (await listProducts()).map(apiProductToItem);
      writeScopedStored(STORAGE_KEYS.marketCatalog, storageScope, products);
      return products;
    },
    staleTimeMs: 60_000,
  });
  const refreshQuery = query.refresh;

  const refresh = useCallback(async () => {
    try {
      await refreshQuery();
    } catch {
      // The query retains the last trusted catalog and handleError explains the failure.
    }
  }, [refreshQuery]);

  return {
    products: query.data ?? initialProducts,
    loading: enabled
      && query.status !== "error"
      && (query.isFetching || query.updatedAt === 0),
    unavailable: query.status === "error",
    refresh,
  };
}
