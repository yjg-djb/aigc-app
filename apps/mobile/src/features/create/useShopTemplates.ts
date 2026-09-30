import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { createDesignerWorkspaceClient, type TemplateMode } from "../../shared/ai/designerWorkspaceClient.ts";
import { normalizePublicAssetUrl } from "../../shared/api/publicAssetUrl.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";
import type { CreateTemplate } from "./CreatePanels.tsx";
import { shopTemplatesFromProducts, shuffleShopTemplates } from "./shopTemplates.ts";

export function useShopTemplates(enabled: boolean, binding?: string) {
  const gate = useScreenRequestGate(enabled);
  const origin = mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
  const repository = useMemo(() => createPublicCatalogRepository(gate.client, { publicAssetOrigin: origin }), [gate.client, origin]);
  const workspace = useMemo(() => createDesignerWorkspaceClient({ requestWithMetadata: (path, options) => gate.client.requestWithMetadata(path,
    { ...options, ...(options?.auth === "required" ? { expectedSessionBinding: binding } : {}) }) }), [gate.client, binding]);
  const [mode, setMode] = useState<TemplateMode>("recommended");
  const [query, setQuery] = useState(""), [search, setSearch] = useState("");
  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 300); return () => clearTimeout(timer); }, [query]);
  const [revision, setRevision] = useState(0), owner = useRef<object | null>(null), loading = useRef(false);
  const [state, setState] = useState({ items: [] as CreateTemplate[], nextCursor: null as string | null, loading: enabled, error: null as string | null });
  const requiresLogin = mode !== "recommended" && !binding;
  const read = useMemo(() => async (after?: string) => {
    if (!binding && mode === "recommended" && !search) {
      const page = await repository.listProductPage({ limit: 50, cursor: after });
      return { items: shuffleShopTemplates(shopTemplatesFromProducts(page.value.items)), nextCursor: page.value.nextCursor };
    }
    const page = await workspace.templates(mode, search, after);
    return { items: page.items.map((item): CreateTemplate => ({ id: item.id, productId: item.id, title: item.title, productType: item.productType,
      category: "recommended", source: item.storeName, sourceType: copy.recommendation, image: { uri: normalizePublicAssetUrl(item.coverUrl, origin ?? null)! } })), nextCursor: page.nextCursor };
  }, [binding, mode, search, repository, workspace, origin]);
  useLayoutEffect(() => {
    if (!gate.active) return;
    const current = {}; owner.current = current;
    loading.current = !requiresLogin;
    setState({ items: [], nextCursor: null, loading: !requiresLogin, error: null });
    if (!requiresLogin) void read().then(page => {
      if (owner.current === current) setState({ ...page, loading: false, error: null });
    }).catch(() => {
      if (owner.current === current) setState({ items: [], nextCursor: null, loading: false, error: copy.error });
    }).finally(() => { if (owner.current === current) loading.current = false; });
    return () => { owner.current = null; };
  }, [gate.active, gate.revision, read, requiresLogin, revision]);
  const more = async () => {
    if (!gate.active || !owner.current || loading.current || !state.nextCursor || requiresLogin) return;
    const current = owner.current; loading.current = true; setState(prior => ({ ...prior, loading: true, error: null }));
    try { const page = await read(state.nextCursor);
      if (owner.current === current) setState(prior => ({ items: [...prior.items, ...page.items.filter(item => !prior.items.some(existing => existing.id === item.id))], nextCursor: page.nextCursor, loading: false, error: null }));
    } catch { if (owner.current === current) setState(prior => ({ ...prior, loading: false, error: copy.error })); }
    finally { if (owner.current === current) loading.current = false; }
  };
  return { ...state, mode, setMode, query, setQuery, requiresLogin, more,
    retry: () => state.items.length && state.nextCursor ? void more() : setRevision(value => value + 1),
    shuffle: () => setState(prior => ({ ...prior, items: shuffleShopTemplates(prior.items) })) };
}
