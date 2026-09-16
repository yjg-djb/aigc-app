import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";
import type { CreateTemplate } from "./CreatePanels.tsx";
import { shopTemplatesFromProducts, shuffleShopTemplates } from "./shopTemplates.ts";

export function useShopTemplates(enabled: boolean) {
  const gate = useScreenRequestGate(enabled);
  const repository = useMemo(() => createPublicCatalogRepository(gate.client, { publicAssetOrigin:
    mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined }), [gate.client]);
  const [revision, setRevision] = useState(0);
  const owner = useRef<object | null>(null);
  const loading = useRef(false);
  const [state, setState] = useState({ items: [] as CreateTemplate[], nextCursor: null as string | null, loading: enabled, error: null as string | null });
  useLayoutEffect(() => {
    if (!gate.active) return;
    const current = {}; owner.current = current;
    loading.current = true;
    setState({ items: [], nextCursor: null, loading: true, error: null });
    void repository.listProductPage({ limit: 50 }).then(read => {
      if (owner.current === current) setState({ items: shuffleShopTemplates(shopTemplatesFromProducts(read.value.items)), nextCursor: read.value.nextCursor, loading: false, error: null });
    }).catch(() => {
      if (owner.current === current) setState({ items: [], nextCursor: null, loading: false, error: copy.error });
    }).finally(() => { if (owner.current === current) loading.current = false; });
    return () => { owner.current = null; };
  }, [gate.active, gate.revision, repository, revision]);
  const more = async () => {
    if (!gate.active || !owner.current || loading.current || !state.nextCursor) return;
    const current = owner.current; loading.current = true;
    setState(prior => ({ ...prior, loading: true, error: null }));
    try {
      const read = await repository.listProductPage({ limit: 50, cursor: state.nextCursor });
      if (owner.current === current) setState(prior => ({ items: [...prior.items, ...shuffleShopTemplates(shopTemplatesFromProducts(read.value.items)).filter(item => !prior.items.some(existing => existing.id === item.id))], nextCursor: read.value.nextCursor, loading: false, error: null }));
    } catch { if (owner.current === current) setState(prior => ({ ...prior, loading: false, error: copy.error })); }
    finally { if (owner.current === current) loading.current = false; }
  };
  return { ...state, more, retry: () => state.items.length && state.nextCursor ? void more() : setRevision(value => value + 1), shuffle: () => setState(prior => ({ ...prior, items: shuffleShopTemplates(prior.items) })) };
}
